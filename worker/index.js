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
  submitInterview, STAFF_NAMES,
} from '../lib/orchestrator.js';
import { SAFETY, MANUAL_ROLES, addLine, editLine, removeLine, resetRole, applyTidy, resolveConflict } from '../lib/manual.js';
import { ROLES } from '../lib/roles.js';
import { startChatRound, chatState, maybeAutoChat, setAutoChat, pinIdea, setHold, isHeld, requeueIfBridgeGone } from '../lib/chat.js';
import { pipelineBoard } from '../lib/pipeline.js';
import { APP_VERSION } from '../lib/version.js';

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
      // 한가하면 아이디어 회의 한 판 (브릿지가 켜져 있을 때만 일어난다)
      const goals = await store.listGoals(1);
      const context = goals[0] ? `지금 회사의 최근 목표: ${goals[0].title} (${goals[0].status})` : '';
      if (await maybeAutoChat(store, { context })) job = await store.claimJob();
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
    await handleResult(store, job, { ok: !!b.ok, result: b.result, usage: b.usage, error: b.error });
    return json({ ok: true });
  }
  return json({ error: '없는 주소' }, 404);
}

async function handleApi(store, req, url) {
  const path = url.pathname;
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
  const m = path.match(/^\/api\/goals\/(g_[0-9a-f]{12})\/(approve|stop|resume|like|redo|reject)$/);
  if (m) {
    const b = await body(req);
    const fn = { approve: approveGoal, stop: stopGoal, resume: resumeGoal, like: likeGoal, redo: redoGoal, reject: rejectGoal }[m[2]];
    await fn(store, m[1], b.reason);
    return json({ ok: true });
  }
  const mc = path.match(/^\/api\/cards\/(c_[0-9a-f]{12})\/model$/);
  if (mc) { await answerModel(store, mc[1], !!(await body(req)).allow); return json({ ok: true }); }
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
      if (!(await store.getSetting('pin_hash')) || !(await isAuthed(store, req))) return json({ error: '잠겨 있습니다' }, 401);
      return await handleApi(store, req, url);
    } catch (e) {
      if (e instanceof OfficeError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: '서버 오류' }, 500);
    }
  },
};
