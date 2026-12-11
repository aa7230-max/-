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
 * - 답장은 Telegram Bot API sendMessage로 보낸다. 답장 보내기가 실패해도 웹훅은 200을
 *   돌려준다 (500이면 Telegram이 같은 업데이트를 다시 보내 목표가 두 번 만들어진다).
 * - 속도 제한: 채팅당 60초에 20개까지. 넘으면 조용히 버린다. 기록은 settings 키
 *   telegram:rl:<chatId>에 둔다 (스키마 변경 없음).
 * - 순수 함수 + fetch 주입 — 테스트에서는 가짜 fetch를 넣어 검증한다.
 */
import { createGoal, OfficeError } from './orchestrator.js';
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
  '승인은 오피스 화면에서 해 주세요. 일은 브릿지가 켜져 있을 때 진행돼요.';

/** "[저장소] 제목" 앞머리를 뜯는다. 없으면 repo는 null. */
export function parseTelegramText(text) {
  const t = String(text || '').trim();
  const m = t.match(/^\[([A-Za-z0-9._-]{1,64})\]\s*(.+)$/s);
  if (m) return { repo: m[1], title: m[2].trim() };
  return { repo: null, title: t };
}

/** Telegram Bot API sendMessage. 실패해도 throw하지 않고 { ok: false }를 돌려준다. */
export async function sendTelegramMessage({ token, chatId, text, fetchImpl } = {}) {
  const doFetch = fetchImpl || fetch;
  try {
    const res = await doFetch(`${TELEGRAM_API}/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: clip(text, MAX_REPLY_CHARS) }),
    });
    const data = await res.json().catch(() => null);
    return { ok: res.ok && !!(data && data.ok), status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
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

/** /status 답장: 가장 최근 목표 한 줄. */
export async function telegramStatusReply(store) {
  const goals = await store.listGoals(1);
  if (!goals.length) return '아직 맡긴 일이 없어요. 그냥 보내면 오피스에 일을 맡겨요.';
  const g = goals[0];
  const status = GOAL_STATUS_KO[g.status] || g.status;
  let line = `최근 일: “${clip(g.title, 200)}”\n저장소 ${g.repo} · ${status}`;
  if (g.status === 'awaiting_approval') line += '\n오피스 화면에서 계획을 확인하고 승인해 주세요.';
  line += '\n자세한 진행은 오피스 화면에서 확인해 주세요.';
  return line;
}

/**
 * Telegram 업데이트 한 건을 처리한다. 답장할 말이 있으면 reply, 없으면 null을 돌려준다.
 * 토큰은 받지 않는다 (보내기는 호출하는 쪽이 한다). 허용되지 않은 채팅은 조용히 null.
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
  if (text === '/status') return { reply: await telegramStatusReply(store), ignored: false };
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
    return {
      reply: `받았어요. 일 맡겼어요.\n“${clip(goal.title, 200)}” (저장소 ${goal.repo})\n기획이 끝나면 오피스 화면에서 승인해 주세요.`,
      ignored: false,
    };
  } catch (e) {
    return { reply: e instanceof OfficeError ? e.message : '일을 맡기지 못했어요. 오피스 화면에서 다시 시도해 주세요.', ignored: false };
  }
}
