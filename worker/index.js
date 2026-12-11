/**
 * 클로드 오피스 — Cloudflare Workers 진입점
 *  - /api/auth/*    잠금 (첫 배포부터 잠김)
 *  - /api/bridge/*  맥 브릿지 전용 (BRIDGE_TOKEN)
 *  - /api/*         화면용 (로그인 쿠키 필요)
 *  - 그 밖         정적 화면 + 보안 헤더
 */
import { D1Store } from './store-d1.js';
import * as auth from '../lib/auth.js';
import {
  createGoal, approveGoal, stopGoal, resumeGoal, handleResult, OfficeError, OFFICE, prepareJob,
  likeGoal, redoGoal, rejectGoal, answerModel, getReport, loadManual, saveManual, requestTidy,
  submitInterview, STAFF_NAMES, requeueReview,
} from '../lib/orchestrator.js';
import { SAFETY, MANUAL_ROLES, addLine, editLine, removeLine, resetRole, applyTidy, resolveConflict } from '../lib/manual.js';
import { ROLES } from '../lib/roles.js';
import { startChatRound, chatState, maybeAutoChat, setAutoChat, pinIdea, setHold, isHeld, requeueIfBridgeGone } from '../lib/chat.js';
import { runStandup, maybeStandup, latestMinutes } from '../lib/meeting.js';
import { getDelivery, requestHeavyHandoff } from '../lib/delivery.js';
import { pipelineBoard } from '../lib/pipeline.js';
import { APP_VERSION } from '../lib/version.js';
import { createGithubIssue } from '../lib/github-issues.js';
import { providerStatus, reconnectProvider, reconnectAll } from '../lib/providers.js';
import { listSketches, loadSketch, saveSketch, deleteSketch } from '../lib/sketch-store.js';
import { splitCard } from '../lib/orchestrator.js';
import { listThreads } from '../lib/threads.js';
import { tokenMeter } from '../lib/token-meter.js';
import {
  TELEGRAM_WEBHOOK_PATH, TELEGRAM_SECRET_HEADER, verifyTelegramSecret,
  handleTelegramUpdate, handleTelegramCallback, sendTelegramMessage,
  answerTelegramCallback, editTelegramMessage, approvalKeyboard,
} from '../lib/telegram.js';

const SECURITY_HEADERS = {
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'X-Robots-Tag': 'noindex, nofollow',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

function withHeaders(res, extra = {}) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) out.headers.set(k, v);
  return out;
}

const json = (data, status = 200, headers = {}) =>
  withHeaders(new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } }));

async function body(req) {
  try { return await req.json(); } catch { return {}; }
}

function storeOf(env) { return env.__store || new D1Store(env.DB); }

async function isAuthed(store, req) {
  const secret = await store.getSetting('session_secret');
  return auth.checkSession(secret, auth.readCookie(req, auth.COOKIE));
}

async function handleAuth(store, req, env, path) {
  const pinHash = await store.getSetting('pin_hash');
  if (path === '/api/auth/status') {
    return json({ setup: !!pinHash, authed: !!pinHash && await isAuthed(store, req), setupKeyConfigured: !!env.SETUP_KEY });
  }
  if (req.method !== 'POST') return json({ error: 'POST 만 됩니다' }, 405);
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  const failKey = `fail:${ip}`;
  const fails = JSON.parse((await store.getSetting(failKey)) || '{"n":0,"until":0}');
  if (fails.until > Date.now()) return json({ error: '잠시 뒤에 다시 시도하세요 (15분 잠금)' }, 429);
  const noteFail = async () => {
    const n = fails.n + 1;
    await store.setSetting(failKey, JSON.stringify(n >= auth.MAX_FAILS ? { n: 0, until: Date.now() + auth.LOCK_MS } : { n, until: 0 }));
  };
  const b = await body(req);

  if (path === '/api/auth/setup') {
    if (pinHash) return json({ error: '이미 PIN 이 정해져 있습니다' }, 409);
    if (!env.SETUP_KEY || String(env.SETUP_KEY).length < 16) return json({ error: '서버에 SETUP_KEY 가 없습니다. wrangler secret put SETUP_KEY 로 먼저 넣어 주세요' }, 503);
    if (!auth.safeEqual(b.setupKey || '', env.SETUP_KEY)) { await noteFail(); return json({ error: '설정 키가 맞지 않습니다' }, 401); }
    if (!auth.PIN_RE.test(String(b.pin || ''))) return json({ error: 'PIN 은 숫자 6~12자리입니다' }, 400);
    const secret = auth.randomSecret();
    await store.setSetting('pin_hash', await auth.hashPin(String(b.pin)));
    await store.setSetting('session_secret', secret);
    return json({ ok: true }, 200, { 'set-cookie': auth.sessionCookie(await auth.makeSession(secret)) });
  }
  if (path === '/api/auth/login') {
    if (!pinHash) return json({ error: '먼저 PIN 을 정해 주세요' }, 409);
    if (!(await auth.verifyPin(String(b.pin || ''), pinHash))) { await noteFail(); return json({ error: 'PIN 이 맞지 않습니다' }, 401); }
    await store.deleteSetting(failKey);
    const secret = await store.getSetting('session_secret');
    return json({ ok: true }, 200, { 'set-cookie': auth.sessionCookie(await auth.makeSession(secret)) });
  }
  if (path === '/api/auth/logout') {
    return json({ ok: true }, 200, { 'set-cookie': auth.sessionCookie('', 0) });
  }
  return json({ error: '없는 주소' }, 404);
}

function bridgeAuthorized(req, env) {
  const token = env.BRIDGE_TOKEN;
  if (!token || String(token).length < 24) return false;
  const h = req.headers.get('authorization') || '';
  return auth.safeEqual(h, `Bearer ${token}`);
}

async function handleBridge(store, req, env, path) {
  if (!bridgeAuthorized(req, env)) return json({ error: '브릿지 토큰이 없거나 틀립니다' }, 401);
  if (req.method !== 'POST') return json({ error: 'POST 만 됩니다' }, 405);
  const b = await body(req);
  if (path === '/api/bridge/claim') {
    await store.setSetting('bridge', JSON.stringify({
      name: String(b.name || 'mac').slice(0, 40), at: Date.now(),
      repos: (Array.isArray(b.repos) ? b.repos : []).map(String).slice(0, 20), allowShell: !!b.allowShell,
    }));
    // 업데이트 모드면 새 일을 주지 않는다 (하던 일의 결과는 받는다)
    if (await isHeld(store)) return json({ job: null, hold: true });
    let job = await store.claimJob();
    if (!job) {
      // 한가하면 오전에 스탠드업 한 판, 아니면 아이디어 회의 한 판 (브릿지가 켜져 있을 때만 일어난다)
      const goals = await store.listGoals(1);
      const context = goals[0] ? `지금 회사의 최근 목표: ${goals[0].title} (${goals[0].status})` : '';
      if (await maybeStandup(store, {})) job = await store.claimJob();
      else if (await maybeAutoChat(store, { context })) job = await store.claimJob();
    }
    if (!job) return json({ job: null });
    const goal = job.goal_id === OFFICE ? { status: 'office' } : await store.getGoal(job.goal_id);
    if (!goal || goal.status === 'stopped') {
      await store.finishJob(job.id, 'cancelled', null);
      return json({ job: null });
    }
    const ready = await prepareJob(store, job);
    return json({ job: { id: ready.id, kind: ready.kind, model: ready.model, payload: ready.payload } });
  }
  if (path === '/api/bridge/result') {
    const job = await store.getJob(String(b.jobId || ''));
    const beforeGoal = job && job.goal_id && job.goal_id !== OFFICE ? await store.getGoal(job.goal_id) : null;
    await handleResult(store, job, { ok: !!b.ok, result: b.result, usage: b.usage, error: b.error });
    // 기획이 끝나 승인 대기가 되면 텔레그램으로 알린다 (실패해도 브릿지 응답은 그대로 간다)
    try { await notifyTelegramApproval(store, env, job, beforeGoal); } catch (e) { console.error('텔레그램 승인 알림 실패', e); }
    return json({ ok: true });
  }
  return json({ error: '없는 주소' }, 404);
}

/** 기획 결과가 나와 승인 대기가 됐으면 텔레그램에 버튼 달린 알림을 보낸다.
 *  이미 승인 대기였던 목표에는 다시 보내지 않는다. */
async function notifyTelegramApproval(store, env, job, beforeGoal) {
  if (!job || job.kind !== 'plan' || !job.goal_id || job.goal_id === OFFICE) return;
  if (beforeGoal && beforeGoal.status === 'awaiting_approval') return;
  const goal = await store.getGoal(job.goal_id);
  if (!goal || goal.status !== 'awaiting_approval') return;
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_ALLOWED_CHAT_ID;
  if (!token || String(token).length < 10 || !chatId || !String(chatId).trim()) return;
  const text = `계획이 나왔어요.\n“${String(goal.title || '').slice(0, 200)}” (저장소 ${goal.repo})\n아래 버튼으로 승인하거나 거절해 주세요.`;
  await sendTelegramMessage({ token, chatId: String(chatId), text, replyMarkup: approvalKeyboard(goal.id) });
}

async function handleTelegram(store, req, env, path) {
  if (path !== TELEGRAM_WEBHOOK_PATH) return json({ error: '없는 주소' }, 404);
  if (req.method !== 'POST') return json({ error: 'POST 만 됩니다' }, 405);
  // 1. 웹훅 비밀 검증 — 비밀이 없거나 맞지 않으면 fail closed (401)
  if (!verifyTelegramSecret(req.headers.get(TELEGRAM_SECRET_HEADER), env.TELEGRAM_WEBHOOK_SECRET)) {
    return json({ error: '텔레그램 웹훅 비밀이 맞지 않습니다' }, 401);
  }
  // 2. 봇 토큰 확인 — 없으면 답장 시도 없이 fail closed (500)
  const token = env.TELEGRAM_BOT_TOKEN;
  if (!token || String(token).length < 10) {
    return json({ error: '텔레그램 봇 토큰(TELEGRAM_BOT_TOKEN)이 서버에 없습니다. `npx wrangler secret put TELEGRAM_BOT_TOKEN` 으로 등록한 뒤 다시 보내 주세요.' }, 500);
  }
  // 3. 허용 채팅 확인 — 비어 있으면 전부 거부 (설정될 때까지)
  const allowedChatId = env.TELEGRAM_ALLOWED_CHAT_ID;
  if (!allowedChatId || !String(allowedChatId).trim()) {
    console.error('텔레그램 허용 채팅(TELEGRAM_ALLOWED_CHAT_ID)이 정해지지 않았습니다');
    return json({ ok: false, error: '허용된 채팅이 아직 정해지지 않았습니다' }, 200);
  }
  const update = await body(req);
  // 인라인 버튼 콜백: 메시지 처리와 같은 비밀·토큰·허용 채팅 검사를 이미 통과한 뒤에 온다
  if (update && typeof update === 'object' && update.callback_query) {
    const cb = await handleTelegramCallback({ store, update, allowedChatId });
    if (cb.ignored) return json({ ok: true });
    if (cb.answer != null) {
      await answerTelegramCallback({ token, callbackQueryId: cb.callbackQueryId, text: cb.answer });
    }
    if (cb.edit) {
      await editTelegramMessage({ token, chatId: cb.edit.chatId, messageId: cb.edit.messageId, text: cb.edit.text });
    }
    if (cb.confirm) {
      const sent = await sendTelegramMessage({ token, chatId: cb.confirmChatId, text: cb.confirm });
      if (!sent.ok) console.error('텔레그램 확인 답장 보내기 실패');
    }
    return json({ ok: true });
  }
  const { reply, replyMarkup } = await handleTelegramUpdate({ store, update, allowedChatId });
  if (reply) {
    // 답장 보내기가 실패해도 200을 돌려준다 (500이면 Telegram이 같은 업데이트를 다시 보내 목표가 두 번 만들어진다)
    const chatId = update && update.message && update.message.chat ? update.message.chat.id : null;
    if (chatId != null) {
      const sent = await sendTelegramMessage({ token, chatId, text: reply, replyMarkup });
      if (!sent.ok) console.error('텔레그램 답장 보내기 실패');
    }
  }
  return json({ ok: true });
}

// ───────────────────────── 설정(링크 모음용) ─────────────────────────
// settings 키 하나에 JSON으로 저장한다. settings KV 표가 이미 있어
// store-memory.js·store-d1.js·schema.sql를 바꿀 필요가 없다.
// 상대 URL(/...)은 base_url 기준으로 동작한다 (화면에서 new URL(url, base_url)로 합친다).
const DEFAULT_BASE_URL = 'https://claude-office.seacat.workers.dev';
const DEFAULT_LINKS = [
  { id: 'office', title: '클로드 오피스', url: '/' },
  { id: 'sketch', title: '스케치판', url: '/sketch.html' },
  { id: 'briefing', title: '대표 브리핑', url: '/briefing.html' },
  { id: 'showcase', title: '쇼케이스', url: '/showcase.html' },
  { id: 'lab', title: '시뮬레이션실', url: '/lab.html' },
  { id: 'github', title: 'GitHub 저장소', url: 'https://github.com/aa7230-max/-' },
  { id: 'personal', title: '개인 쇼케이스', url: 'https://muse.ai/s/geimgwa-aeb-syokeiseu-gj6xpxqaxq0xyma/vXxJls1XNGI6vaQ6Qan0tevfRXwEjBggloQrPtYx4vc' },
];
// 커넥터 승인 대기 (배포 화면에서 확인된 AI 제안 3건이 기본값. 승인·거절은 설정 화면에서)
const DEFAULT_CONNECTORS = [
  { id: 'notion', name: 'Notion', status: 'pending', note: 'AI 제안 — 문서를 오피스에 연결' },
  { id: 'airtable', name: 'Airtable', status: 'pending', note: 'AI 제안 — 표·목록을 오피스에 연결' },
  { id: 'gmail', name: 'Gmail', status: 'pending', note: 'AI 제안 — 메일을 오피스에 연결' },
];
const DEFAULT_NOTIFY = { sound: true, browser: false, quiet: '22:00-07:00' };
const DEFAULT_SETTINGS = { base_url: DEFAULT_BASE_URL, links: DEFAULT_LINKS, connectors: DEFAULT_CONNECTORS, notify: DEFAULT_NOTIFY };

/** URL 검증: https?:// 절대경로 또는 /로 시작하는 상대경로만 허용. */
export function isAllowedUrl(u) {
  return typeof u === 'string' && (/^https?:\/\/\S+$/.test(u) || (u.startsWith('/') && !u.startsWith('//') && !/\s/.test(u)));
}

export function validateSettings(input) {
  const b = input && typeof input === 'object' ? input : {};
  const base_url = String(b.base_url ?? DEFAULT_BASE_URL).trim();
  if (!/^https?:\/\/\S+$/.test(base_url)) throw new OfficeError('base_url은 http(s):// 로 시작해야 합니다');
  if (!Array.isArray(b.links)) throw new OfficeError('links는 배열이어야 합니다');
  if (b.links.length > 50) throw new OfficeError('링크는 50개까지만 됩니다');
  const links = b.links.map((l, i) => {
    const title = String((l && l.title) || '').trim();
    const url = String((l && l.url) || '').trim();
    if (!title || title.length > 100) throw new OfficeError(`링크 ${i + 1}의 제목이 비었거나 너무 깁니다`);
    if (!isAllowedUrl(url)) throw new OfficeError(`링크 ${i + 1}의 URL이 허용되지 않습니다 (https?:// 또는 /로 시작)`);
    return { id: String((l && l.id) || `link-${i + 1}`).slice(0, 64), title, url };
  });
  const connectors = Array.isArray(b.connectors) ? b.connectors.slice(0, 20).map((c, i) => {
    const name = String((c && c.name) || '').trim();
    const status = ['pending', 'approved', 'rejected'].includes(c && c.status) ? c.status : 'pending';
    if (!name || name.length > 100) throw new OfficeError(`커넥터 ${i + 1}의 이름이 비었거나 너무 깁니다`);
    return { id: String((c && c.id) || `connector-${i + 1}`).slice(0, 64), name, status, note: String((c && c.note) || '').slice(0, 200) };
  }) : structuredClone(DEFAULT_CONNECTORS);
  const n = b.notify && typeof b.notify === 'object' ? b.notify : {};
  const notify = {
    sound: n.sound !== false, browser: n.browser === true,
    quiet: /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(String(n.quiet || '')) ? String(n.quiet) : DEFAULT_NOTIFY.quiet,
  };
  return { base_url, links, connectors, notify };
}

export async function getSettings(store) {
  try {
    const raw = await store.getSetting('settings');
    if (!raw) return structuredClone(DEFAULT_SETTINGS);
    const parsed = JSON.parse(raw);
    // 저장된 값이 일부만 있어도 나머지는 기본값으로 채운다
    return validateSettings({
      base_url: parsed.base_url ?? DEFAULT_BASE_URL,
      links: Array.isArray(parsed.links) ? parsed.links : DEFAULT_LINKS,
      connectors: Array.isArray(parsed.connectors) ? parsed.connectors : DEFAULT_CONNECTORS,
      notify: parsed.notify && typeof parsed.notify === 'object' ? parsed.notify : DEFAULT_NOTIFY,
    });
  } catch {
    return structuredClone(DEFAULT_SETTINGS);
  }
}

async function handleApi(store, req, url, env) {
  const path = url.pathname;
  if (req.method === 'GET' && path === '/api/settings') {
    return json(await getSettings(store));
  }
  if (req.method === 'GET' && path === '/api/state') {
    const goals = await store.listGoals(20);
    const id = url.searchParams.get('goal') || (goals[0] && goals[0].id);
    const goal = id ? await store.getGoal(id) : null;
    const bridge = JSON.parse((await store.getSetting('bridge')) || 'null');
    const active = (await store.listActiveJobs()).map((j) => ({ id: j.id, goal_id: j.goal_id, card_id: j.card_id, kind: j.kind, model: j.model, status: j.status, claimed_at: j.claimed_at }));
    const cards = goal ? await store.listCards(goal.id) : [];
    const asks = {};
    for (const c of cards) if (c.status === 'ask_model') asks[c.id] = await store.getSetting(`ask:${c.id}`);
    return json({
      roles: ROLES, goals, goal, active, bridge, asks,
      report: goal && ['review', 'done', 'rejected'].includes(goal.status) ? await getReport(store, goal.id) : null,
      manual: { safety: SAFETY, roleNames: MANUAL_ROLES, ...(await loadManual(store)) },
      staffNames: STAFF_NAMES,
      interview: JSON.parse((await store.getSetting('interview')) || 'null'),
      cards,
      notes: goal ? await store.listNotes(goal.id, 60) : [],
      ledger: goal ? await store.ledgerRows(goal.id) : [],
      chat: await store.listChat(60),
      ideas: await store.listIdeas(12),
      threads: await listThreads(store),
      tokenMeter: tokenMeter({ goalTotals: goal ? await store.ledgerTotals(goal.id) : null, allTotals: await store.ledgerTotals(null), cards, chatBudget: await chatState(store) }),
      settings: await getSettings(store),
      delivery: goal ? await getDelivery(store, goal.id) : null,
      standup: await latestMinutes(store),
      pipeline: await pipelineBoard(store, goals, active),
      chatBudget: await chatState(store),
      hold: await isHeld(store),
      totals: { goal: goal ? await store.ledgerTotals(goal.id) : null, all: await store.ledgerTotals(null) },
    });
  }
  if (req.method === 'POST' && path === '/api/goals') {
    const b = await body(req);
    return json({ goal: await createGoal(store, { title: b.title, repo: b.repo, cardBudget: b.cardBudget }) });
  }
  if (req.method === 'POST' && path === '/api/chat') {
    const b = await body(req);
    const goals = await store.listGoals(1);
    const context = goals[0] ? `지금 회사의 최근 목표: ${goals[0].title} (${goals[0].status})` : '';
    return json(await startChatRound(store, { text: b.text, context }));
  }
  if (req.method === 'POST' && path === '/api/chat/meeting') {
    const b = await body(req);
    const goals = await store.listGoals(1);
    const context = goals[0] ? `지금 회사의 최근 목표: ${goals[0].title} (${goals[0].status})` : '';
    return json(await startChatRound(store, { topic: String(b.topic || '').trim() || '대표님 앱을 더 좋게 만들 아이디어', context }));
  }
  if (req.method === 'POST' && path === '/api/meeting/standup') {
    return json(await runStandup(store, {}));
  }
  if (req.method === 'GET' && path === '/api/meeting/latest') {
    return json({ minutes: await latestMinutes(store) });
  }
  if (req.method === 'GET' && path === '/api/providers/status') {
    return json({ providers: await providerStatus(store) });
  }
  if (req.method === 'POST' && path === '/api/providers/reconnect') {
    const b = await body(req);
    if (b.key) return json(await reconnectProvider(store, String(b.key)));
    return json({ providers: await reconnectAll(store) });
  }
  if (req.method === 'POST' && path === '/api/github/issues') {
    // PIN 잠금 뒤에서 대표가 직접 누르는 버튼이라 대표 승인은 버튼 자체에 들어 있다.
    // 토큰은 wrangler secret GITHUB_TOKEN으로만 받고, 응답·로그에 남기지 않는다.
    // live issues:write 권한은 머지 뒤 실제 버튼 눌러보기로만 확인할 수 있다.
    const b = await body(req);
    return json(await createGithubIssue({
      token: env.GITHUB_TOKEN, repo: b.repo, projectId: b.projectId, taskId: b.taskId,
      title: b.title, body: b.body, labels: b.labels,
    }));
  }
  if (req.method === 'GET' && path === '/api/sketches') {
    return json({ sketches: await listSketches(store) });
  }
  if (req.method === 'POST' && path === '/api/sketches') {
    const b = await body(req);
    try {
      return json(await saveSketch(store, { id: b.id, title: b.title, strokes: b.strokes }));
    } catch (e) { throw e instanceof OfficeError ? e : new OfficeError(e.message); }
  }
  const sk = path.match(/^\/api\/sketches\/([A-Za-z0-9_-]{1,64})$/);
  if (sk && req.method === 'GET') {
    const found = await loadSketch(store, sk[1]);
    if (!found) return json({ error: '스케치가 없습니다' }, 404);
    return json(found);
  }
  if (sk && req.method === 'DELETE') {
    return json(await deleteSketch(store, sk[1]));
  }
  const sp = path.match(/^\/api\/cards\/(c_[0-9a-f]{12})\/split$/);
  if (sp && req.method === 'POST') {
    const r = await splitCard(store, sp[1]);
    if (!r) return json({ ok: false, reason: '이미 충분히 작아서 더 쪼갤 수 없어요' });
    return json(r);
  }
  if (req.method === 'POST' && path === '/api/ideas') {
    const b = await body(req);
    return json(await pinIdea(store, { text: b.text, by: b.by }));
  }
  if (req.method === 'POST' && path === '/api/hold') {
    await setHold(store, !!(await body(req)).on);
    return json({ ok: true });
  }
  if (req.method === 'POST' && path === '/api/sync') {
    return json({ requeued: await requeueIfBridgeGone(store) });
  }
  if (req.method === 'POST' && path === '/api/chat/auto') {
    await setAutoChat(store, !!(await body(req)).on);
    return json({ ok: true });
  }
  if (req.method !== 'POST') return json({ error: '없는 주소' }, 404);
  if (path === '/api/settings') {
    const b = await body(req);
    const settings = validateSettings(b);
    await store.setSetting('settings', JSON.stringify(settings));
    return json({ ok: true, settings });
  }
  const pub = path.match(/^\/api\/goals\/(g_[0-9a-f]{12})\/publish$/);
  if (pub) {
    const goal = await store.getGoal(pub[1]);
    if (!goal) return json({ error: '목표가 없습니다' }, 404);
    // 브릿지가 받아서 해당 worktree 브랜치 office/<goal>를 push하고 PR 링크를 돌려준다
    const job = await store.enqueueJob({ goal_id: goal.id, kind: 'publish', model: null, payload: { repo: goal.repo, goal_id: goal.id } });
    return json({ ok: true, jobId: job.id });
  }
  const ho = path.match(/^\/api\/goals\/(g_[0-9a-f]{12})\/handoff$/);
  if (ho) {
    // 무거운 디테일 작업을 Pickle/Claude Code에게 인계 (카드 한 장으로 남긴다)
    const goal = await store.getGoal(ho[1]);
    if (!goal) return json({ error: '목표가 없습니다' }, 404);
    const b = await body(req);
    const r = await requestHeavyHandoff(store, { goalId: ho[1], cardId: b.cardId || null, reason: b.reason || '', to: b.to === 'claude-code' ? 'claude-code' : 'pickle' });
    return json({ ok: true, ...r });
  }
  const m = path.match(/^\/api\/goals\/(g_[0-9a-f]{12})\/(approve|stop|resume|like|redo|reject)$/);
  if (m) {
    const b = await body(req);
    const fn = { approve: approveGoal, stop: stopGoal, resume: resumeGoal, like: likeGoal, redo: redoGoal, reject: rejectGoal }[m[2]];
    await fn(store, m[1], b.reason);
    return json({ ok: true });
  }
  const mc = path.match(/^\/api\/cards\/(c_[0-9a-f]{12})\/model$/);
  if (mc) { await answerModel(store, mc[1], !!(await body(req)).allow); return json({ ok: true }); }
  const rr = path.match(/^\/api\/cards\/(c_[0-9a-f]{12})\/requeue-review$/);
  if (rr) { await requeueReview(store, rr[1]); return json({ ok: true }); }
  const b = await body(req);
  if (path.startsWith('/api/manual/')) {
    const op = path.slice('/api/manual/'.length);
    if (op === 'tidy') { await requestTidy(store); return json({ ok: true }); }
    const man = await loadManual(store);
    try {
      if (op === 'line') addLine(man, { layer: b.layer === 'company' ? 'company' : 'role', role: b.role, text: b.text, source: 'ceo' });
      else if (op === 'edit') editLine(man, String(b.id || ''), b.text);
      else if (op === 'remove') removeLine(man, String(b.id || ''));
      else if (op === 'reset') resetRole(man, String(b.role || ''));
      else if (op === 'tidy/apply') applyTidy(man, Number(b.index));
      else if (op === 'conflict') resolveConflict(man, String(b.id || ''), b.keep === 'new' ? 'new' : 'old');
      else return json({ error: '없는 주소' }, 404);
    } catch (e) { throw e instanceof OfficeError ? e : new OfficeError(e.message); }
    await saveManual(store, man);
    return json({ ok: true });
  }
  if (path === '/api/interview') return json({ proposal: await submitInterview(store, b) });
  return json({ error: '없는 주소' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    try {
      if (!path.startsWith('/api/')) {
        if (!env.ASSETS) return json({ error: 'not found' }, 404);
        return withHeaders(await env.ASSETS.fetch(req), { 'cache-control': 'no-cache' });
      }
      // 다른 사이트에서 보내는 쓰기 요청 차단 (CORS 헤더는 아예 내보내지 않는다)
      const origin = req.headers.get('origin');
      if (req.method !== 'GET' && origin && origin !== url.origin) return json({ error: '다른 출처의 요청은 받지 않습니다' }, 403);

      // 화면이 새 버전 배포를 알아채는 데 쓴다 (비밀 없음)
      if (path === '/api/version') return json({ version: APP_VERSION });
      const store = storeOf(env);
      if (path.startsWith('/api/auth/')) return await handleAuth(store, req, env, path);
      if (path.startsWith('/api/bridge/')) return await handleBridge(store, req, env, path);
      if (path.startsWith('/api/telegram/')) return await handleTelegram(store, req, env, path);
      if (!(await store.getSetting('pin_hash')) || !(await isAuthed(store, req))) return json({ error: '잠겨 있습니다' }, 401);
      return await handleApi(store, req, url, env);
    } catch (e) {
      if (e instanceof OfficeError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: '서버 오류' }, 500);
    }
  },
};
