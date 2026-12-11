/**
 * 텔레그램 봇 연결 — 오피스를 텔레그램에서 부른다.
 *
 * - 웹훅은 POST /api/telegram/webhook. Telegram이 setWebhook 때 등록한 secret_token을
 *   X-Telegram-Bot-Api-Secret-Token 헤더로 보내고, 워커 Secret TELEGRAM_WEBHOOK_SECRET과
 *   맞을 때만 처리한다 (timing-safe 비교). 비밀이 없으면 fail closed(401).
 * - 봇 토큰은 워커 Secret TELEGRAM_BOT_TOKEN으로만 받는다. 응답·로그에 토큰을 남기지 않는다.
 *   토큰이 없으면 fail closed(500)이고 답장을 시도하지 않는다.
 * - 쓰는 사람은 대표 한 명뿐: 워커 Secret TELEGRAM_ALLOWED_CHAT_ID에 들어 있는 채팅 id만
 *   받는다. 비어 있으면 전부 거부한다(설정될 때까지). 다른 채팅·그룹은 조용히 무시한다
 *   (200을 돌려줘 Telegram 재시도를 막는다).
 * - 일반 메시지는 오피스 명령 입력과 같은 모양으로 목표가 된다 (POST /api/goals와 같은
 *   createGoal: 제목 + 저장소 짧은 이름). 저장소는 메시지 앞의 [저장소]로 정하거나,
 *   없으면 가장 최근 목표의 저장소를 쓴다. 둘 다 없으면 저장소를 물어보고 목표를 만들지 않는다.
 * - 승인 대기( awaiting_approval )인 목표에는 인라인 버튼 ✅ 승인 / ❌ 거절이 붙는다
 *   (/status 답장, 기획 완료 알림). 버튼을 누르면 콜백 쿼리로 오고, 기존 오케스트레이터의
 *   approveGoal / rejectPlanGoal을 그대로 부른다. 콜백도 웹훅 비밀 + 허용 채팅 검사를
 *   똑같이 받고, 허용되지 않은 채팅의 콜백은 조용히 무시한다(200). 이미 처리된 목표를
 *   다시 누르면 "이미 처리된 일이에요."라고 답한다. 콜백은 멱등해서 속도 제한을 걸지 않는다.
 * - 답장은 Telegram Bot API sendMessage로 보낸다. 답장 보내기가 실패해도 웹훅은 200을
 *   돌려준다 (500이면 Telegram이 같은 업데이트를 다시 보내 목표가 두 번 만들어진다).
 * - 속도 제한: 채팅당 60초에 20개까지. 넘으면 조용히 버린다. 기록은 settings 키
 *   telegram:rl:<chatId>에 둔다 (스키마 변경 없음).
 * - 순수 함수 + fetch 주입 — 테스트에서는 가짜 fetch를 넣어 검증한다.
 */
import { createGoal, approveGoal, rejectPlanGoal, OfficeError } from './orchestrator.js';
import { safeEqual } from './auth.js';

export const TELEGRAM_API = 'https://api.telegram.org';
export const TELEGRAM_WEBHOOK_PATH = '/api/telegram/webhook';
export const TELEGRAM_SECRET_HEADER = 'x-telegram-bot-api-secret-token';
export const TELEGRAM_RATE_WINDOW_MS = 60_000;
export const TELEGRAM_RATE_MAX = 20;
const MAX_REPLY_CHARS = 4000;

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export const GOAL_STATUS_KO = {
  planning: '기획 중',
  awaiting_approval: '대표 승인 대기',
  running: '진행 중',
  review: '검수 중',
  recording: '기록 중',
  done: '완료',
  rejected: '거절됨',
  stopped: '중단됨',
  paused: '잠시 멈춤',
};

export const TELEGRAM_HELP =
  '클로드 오피스 봇이에요. 말하면 오피스에 일을 맡겨요.\n\n' +
  '• 그냥 보내기: 일을 맡겨요. 예) 버튼 색을 파랗게 바꿔줘\n' +
  '• 앞에 저장소를 붙이기: [clover] 버튼 색을 파랗게 바꿔줘\n' +
  '• /status: 최근 일의 진행 상황\n' +
  '• /help: 이 도움말\n\n' +
  '승인은 아래 버튼이나 오피스 화면에서 해 주세요. 일은 브릿지가 켜져 있을 때 진행돼요.';

/** "[저장소] 제목" 앞머리를 뜯는다. 없으면 repo는 null. */
export function parseTelegramText(text) {
  const t = String(text || '').trim();
  const m = t.match(/^\[([A-Za-z0-9._-]{1,64})\]\s*(.+)$/s);
  if (m) return { repo: m[1], title: m[2].trim() };
  return { repo: null, title: t };
}

/** Telegram Bot API 호출 한 번. 실패해도 throw하지 않고 { ok: false }를 돌려준다. */
async function callTelegramApi({ token, method, body, fetchImpl } = {}) {
  const doFetch = fetchImpl || fetch;
  try {
    const res = await doFetch(`${TELEGRAM_API}/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok && !!(data && data.ok), status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

/** Telegram Bot API sendMessage. 실패해도 throw하지 않고 { ok: false }를 돌려준다. */
export async function sendTelegramMessage({ token, chatId, text, replyMarkup, fetchImpl } = {}) {
  const body = { chat_id: chatId, text: clip(text, MAX_REPLY_CHARS) };
  if (replyMarkup) body.reply_markup = replyMarkup;
  return callTelegramApi({ token, method: 'sendMessage', body, fetchImpl });
}

/** 콜백 쿼리에 답한다 (버튼 빙글빙글을 멈춘다). text는 토스트로 잠깐 보인다. */
export async function answerTelegramCallback({ token, callbackQueryId, text, fetchImpl } = {}) {
  const body = { callback_query_id: callbackQueryId };
  if (text) body.text = clip(text, 200);
  return callTelegramApi({ token, method: 'answerCallbackQuery', body, fetchImpl });
}

/** 보낸 메시지를 고친다. replyMarkup을 안 주면 빈 키보드로 바꿔 버튼을 지운다. */
export async function editTelegramMessage({ token, chatId, messageId, text, replyMarkup, fetchImpl } = {}) {
  const body = {
    chat_id: chatId, message_id: messageId, text: clip(text, MAX_REPLY_CHARS),
    reply_markup: replyMarkup || { inline_keyboard: [] },
  };
  return callTelegramApi({ token, method: 'editMessageText', body, fetchImpl });
}

/** 승인 대기 목표에 붙이는 인라인 버튼. callback_data는 64바이트 제한 안에 든다. */
export function approvalKeyboard(goalId) {
  return {
    inline_keyboard: [[
      { text: '✅ 승인', callback_data: `ap:${goalId}` },
      { text: '❌ 거절', callback_data: `rj:${goalId}` },
    ]],
  };
}

/** 콜백 데이터를 뜯는다. 모르면 null. */
export function parseTelegramCallback(data) {
  const m = /^(ap|rj):(g_[0-9a-f]{12})$/.exec(String(data || ''));
  if (!m) return null;
  return { action: m[1] === 'ap' ? 'approve' : 'reject', goalId: m[2] };
}

/** 목표 한 줄 (상태 확인·승인 알림·버튼 처리 뒤 메시지에서 같이 쓴다). */
export function goalStatusLine(goal) {
  const status = GOAL_STATUS_KO[goal.status] || goal.status;
  return `최근 일: “${clip(goal.title, 200)}”\n저장소 ${goal.repo} · ${status}`;
}

/** 채팅당 속도 제한 (60초 창, 최대 20개). 넘으면 false. */
export async function checkTelegramRateLimit(store, chatId, now = Date.now()) {
  const key = `telegram:rl:${chatId}`;
  let rec = { start: now, n: 0 };
  try { rec = JSON.parse((await store.getSetting(key)) || 'null') || rec; } catch { rec = { start: now, n: 0 }; }
  if (now - Number(rec.start || 0) >= TELEGRAM_RATE_WINDOW_MS) rec = { start: now, n: 0 };
  rec.n = Number(rec.n || 0) + 1;
  await store.setSetting(key, JSON.stringify(rec));
  return rec.n <= TELEGRAM_RATE_MAX;
}

/** 웹훅 비밀 검증. 비밀이 서버에 없으면 무조건 실패 (fail closed). */
export function verifyTelegramSecret(headerValue, secret) {
  if (!secret || String(secret).length < 16) return false;
  if (!headerValue) return false;
  return safeEqual(headerValue, secret);
}

/** 브릿지가 마지막으로 알린 저장소 목록 (없으면 빈 배열). */
async function bridgeRepos(store) {
  try {
    const b = JSON.parse((await store.getSetting('bridge')) || 'null');
    return Array.isArray(b && b.repos) ? b.repos.map(String).filter(Boolean) : [];
  } catch { return []; }
}

/** /status 답장: 가장 최근 목표 한 줄 + 승인 대기면 버튼. */
export async function telegramStatusReply(store) {
  const goals = await store.listGoals(1);
  if (!goals.length) return { text: '아직 맡긴 일이 없어요. 그냥 보내면 오피스에 일을 맡겨요.', replyMarkup: null };
  const g = goals[0];
  let text = goalStatusLine(g);
  let replyMarkup = null;
  if (g.status === 'awaiting_approval') {
    text += '\n아래 버튼으로 바로 승인하거나 거절할 수 있어요. 오피스 화면에서도 할 수 있어요.';
    replyMarkup = approvalKeyboard(g.id);
  }
  text += '\n자세한 진행은 오피스 화면에서 확인해 주세요.';
  return { text, replyMarkup };
}

/**
 * Telegram 업데이트 한 건을 처리한다. 답장할 말이 있으면 reply, 없으면 null을 돌려준다.
 * 토큰은 받지 않는다 (보내기는 호출하는 쪽이 한다). 허용되지 않은 채팅은 조용히 null.
 * replyMarkup이 있으면 답장에 인라인 버튼이 붙는다.
 */
export async function handleTelegramUpdate({ store, update, allowedChatId, now = Date.now() } = {}) {
  const msg = update && typeof update === 'object' ? update.message : null;
  if (!msg || typeof msg.text !== 'string') return { reply: null, ignored: true };
  if (msg.from && msg.from.is_bot) return { reply: null, ignored: true };
  const chatId = msg.chat && msg.chat.id != null ? String(msg.chat.id) : '';
  if (!chatId || chatId !== String(allowedChatId)) return { reply: null, ignored: true };
  if (!(await checkTelegramRateLimit(store, chatId, now))) return { reply: null, ignored: true };

  const text = msg.text.trim();
  if (text === '/start' || text === '/help') return { reply: TELEGRAM_HELP, ignored: false };
  if (text === '/status') {
    const s = await telegramStatusReply(store);
    return { reply: s.text, replyMarkup: s.replyMarkup, ignored: false };
  }
  if (text.startsWith('/')) return { reply: '모르는 명령이에요. /help를 봐 주세요.', ignored: false };

  const { repo: askedRepo, title } = parseTelegramText(text);
  if (!title) return { reply: '할 일을 적어 주세요.', ignored: false };
  let repo = askedRepo;
  if (!repo) {
    const goals = await store.listGoals(1);
    repo = goals[0] ? goals[0].repo : '';
  }
  if (!repo) {
    const repos = await bridgeRepos(store);
    const hint = repos.length
      ? `브릿지에 있는 저장소: ${repos.join(', ')}`
      : '저장소 짧은 이름은 맥 브릿지의 OFFICE_REPOS에 있는 이름이에요';
    return { reply: `저장소를 정해 주세요. 앞에 [저장소]를 붙여서 보내 주세요. 예) [clover] 버튼 색 바꿔줘\n${hint}`, ignored: false };
  }
  try {
    const goal = await createGoal(store, { title, repo });
    // 만든 직후에는 기획 중이라 버튼이 안 붙는다 (기획이 끝나면 알림에 버튼이 붙는다).
    const replyMarkup = goal.status === 'awaiting_approval' ? approvalKeyboard(goal.id) : null;
    return {
      reply: `받았어요. 일 맡겼어요.\n“${clip(goal.title, 200)}” (저장소 ${goal.repo})\n기획이 끝나면 아래 버튼이나 오피스 화면에서 승인해 주세요.`,
      replyMarkup,
      ignored: false,
    };
  } catch (e) {
    return { reply: e instanceof OfficeError ? e.message : '일을 맡기지 못했어요. 오피스 화면에서 다시 시도해 주세요.', ignored: false };
  }
}

/**
 * 인라인 버튼 콜백 한 건을 처리한다. 워커가 실제 Telegram API 호출을 한다.
 * 돌려주는 것: { ignored: true } 또는
 * { ignored: false, callbackQueryId, answer, edit, confirm, confirmChatId }.
 * edit가 있으면 원래 메시지를 고치고(버튼 제거), confirm이 있으면 새 메시지를 보낸다.
 * 허용되지 않은 채팅·모르는 콜백은 조용히 무시한다.
 */
export async function handleTelegramCallback({ store, update, allowedChatId } = {}) {
  const cb = update && typeof update === 'object' ? update.callback_query : null;
  if (!cb || typeof cb.data !== 'string' || !cb.id) return { ignored: true };
  const chatId = cb.message && cb.message.chat && cb.message.chat.id != null ? String(cb.message.chat.id) : '';
  const fromId = cb.from && cb.from.id != null ? String(cb.from.id) : '';
  if (!chatId || chatId !== String(allowedChatId)) return { ignored: true };
  if (fromId && fromId !== String(allowedChatId)) return { ignored: true };
  const parsed = parseTelegramCallback(cb.data);
  if (!parsed) return { ignored: true };
  const messageId = cb.message && cb.message.message_id != null ? cb.message.message_id : null;
  const editOf = (goal) => (messageId != null ? { chatId, messageId, text: goalStatusLine(goal) } : null);
  const decided = (goal) => ({
    ignored: false, callbackQueryId: cb.id, answer: '이미 처리된 일이에요.',
    edit: editOf(goal), confirm: null, confirmChatId: chatId,
  });

  const goal = await store.getGoal(parsed.goalId);
  if (!goal) {
    return {
      ignored: false, callbackQueryId: cb.id, answer: '목표가 없어요.',
      edit: messageId != null ? { chatId, messageId, text: '목표가 없어요. 오피스 화면에서 확인해 주세요.' } : null,
      confirm: null, confirmChatId: chatId,
    };
  }
  if (goal.status !== 'awaiting_approval') return decided(goal);
  try {
    if (parsed.action === 'approve') {
      await approveGoal(store, goal.id);
      const after = await store.getGoal(goal.id);
      return {
        ignored: false, callbackQueryId: cb.id, answer: '승인했어요.',
        edit: editOf(after), confirm: '승인했어요. 브릿지가 켜져 있으면 진행돼요.', confirmChatId: chatId,
      };
    }
    await rejectPlanGoal(store, goal.id);
    const after = await store.getGoal(goal.id);
    return {
      ignored: false, callbackQueryId: cb.id, answer: '거절했어요.',
      edit: editOf(after), confirm: '거절했어요.', confirmChatId: chatId,
    };
  } catch (e) {
    // 누르는 사이에 오피스 화면에서 이미 처리됐으면 "이미 처리"로 알린다
    if (e instanceof OfficeError) {
      const fresh = await store.getGoal(goal.id);
      return decided(fresh || goal);
    }
    return {
      ignored: false, callbackQueryId: cb.id, answer: '처리하지 못했어요. 오피스 화면에서 다시 시도해 주세요.',
      edit: null, confirm: null, confirmChatId: chatId,
    };
  }
}
