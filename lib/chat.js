/**
 * 직원 소통방 — 대표와 직원(클로드)들이 자유롭게 이야기하는 방.
 *
 * 토큰을 지키는 규칙
 *  - 직원들은 끝없이 떠들지 않는다. 대표가 말하거나 [직원끼리 수다] 를 누를 때, 그리고 맥 브릿지가 켜져 있고
 *    한가할 때 20분에 한 번 "아이디어 회의"가 한 판 돈다(끌 수 있음, 하루 상한 안에서만).
 *  - 한 판 = Claude 호출 1번(haiku, 도구 없음). 그 한 번에 직원 2~4명의 짧은 말을 함께 받는다.
 *  - 직원이 보는 것은 최근 대화 12줄뿐. 하루 수다 토큰 상한을 넘으면 멈춘다.
 *  - "앞으로 ~해" 같은 말은 수다 대신 비서가 업무 매뉴얼로 정리한다.
 *  - 좋은 아이디어는 화면의 [목표로 만들기] 로 일감이 된다(그때부터는 카드 흐름과 승인을 그대로 탄다).
 */
import { OfficeError, OFFICE, LESSON_RE, lessonFromChat } from './orchestrator.js';

export const CHAT_GOAL = OFFICE; // 목표가 아닌 사무실 몫의 일
export const SPEAKERS = ['plan', 'dev', 'test', 'review', 'record'];
export const CHAT_LIMITS = { context: 12, maxReplies: 5, maxChars: 280, dailyTokens: 150000, model: 'haiku' };

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function startOfDay(now = Date.now()) {
  // 한국 시간 자정 기준
  const kst = now + 9 * 3600e3;
  return now - (kst % 86400e3);
}

export const AUTO_CHAT = { gapMs: 20 * 60e3, fromHour: 8, toHour: 24 };

export async function chatState(store) {
  const used = await store.kindTokensSince('chat', startOfDay());
  return { used, limit: CHAT_LIMITS.dailyTokens, auto: (await store.getSetting('auto_chat')) !== 'off' };
}

export async function setAutoChat(store, on) {
  await store.setSetting('auto_chat', on ? 'on' : 'off');
}

/**
 * 브릿지가 할 일 없이 들렀을 때 부른다. 조건이 맞으면 아이디어 회의 한 판을 넣고 true.
 * 조건: 자동 회의 켜짐 · 한국 시간 8시~자정 · 다른 일이 없음 · 마지막 말/회의에서 20분 지남 · 하루 상한 안.
 */
export async function maybeAutoChat(store, { now = Date.now(), context = '' } = {}) {
  if ((await store.getSetting('auto_chat')) === 'off') return false;
  const hour = new Date(now + 9 * 3600e3).getUTCHours();
  if (hour < AUTO_CHAT.fromHour || hour >= AUTO_CHAT.toHour) return false;
  if ((await store.listActiveJobs()).length) return false;
  const last = (await store.listChat(1))[0];
  const lastAuto = Number(await store.getSetting('auto_chat_at')) || 0;
  if (now - Math.max(last ? Number(last.created_at) : 0, lastAuto) < AUTO_CHAT.gapMs) return false;
  const { used, limit } = await chatState(store);
  if (used >= limit) return false;
  await store.setSetting('auto_chat_at', String(now));
  const recent = (await store.listChat(CHAT_LIMITS.context)).filter((m) => !String(m.author).startsWith('idea')).map((m) => `${m.author}: ${m.text}`);
  const ideas = (await store.listIdeas(5)).map((m) => m.text);
  await store.enqueueJob({
    goal_id: CHAT_GOAL, kind: 'chat', model: CHAT_LIMITS.model,
    payload: { recent, ceo_spoke: false, meeting: true, ideas, context: clip(context, 400) },
  });
  return true;
}

/** 대표가 말하거나(text 있음) 직원끼리 수다를 시킨다(text 없음). 직원 대화 한 판을 대기열에 넣는다. */
export async function startChatRound(store, { text, context = '' } = {}) {
  const said = clip(text, 1000);
  if (said) await store.addChat({ author: 'ceo', text: said });
  if (said && LESSON_RE.test(said)) {
    await lessonFromChat(store, said);
    return { queued: false, lesson: true };
  }
  if ((await store.listActiveJobs()).some((j) => j.kind === 'chat')) {
    if (said) return { queued: false, reason: '직원들이 지금 답하는 중이라 이어서 읽습니다' };
    throw new OfficeError('직원들이 아직 말하는 중입니다');
  }
  const { used, limit } = await chatState(store);
  if (used >= limit) {
    await store.addChat({ author: 'system', text: `오늘 수다 토큰(${limit.toLocaleString()})을 다 써서 직원들이 쉬는 중입니다. 내일 다시 이야기해요.` });
    return { queued: false, reason: 'daily limit' };
  }
  const recent = (await store.listChat(CHAT_LIMITS.context)).filter((m) => !String(m.author).startsWith('idea')).map((m) => `${m.author}: ${m.text}`);
  await store.enqueueJob({
    goal_id: CHAT_GOAL, kind: 'chat', model: CHAT_LIMITS.model,
    payload: { recent, ceo_spoke: !!said, context: clip(context, 400) },
  });
  return { queued: true };
}

/** 브릿지가 돌려준 직원들 말을 방에 넣는다. */
export async function saveChatReplies(store, result) {
  const list = Array.isArray(result && result.messages) ? result.messages : [];
  let n = 0;
  for (const m of list.slice(0, CHAT_LIMITS.maxReplies)) {
    const who = SPEAKERS.includes(m && m.who) ? m.who : null;
    const text = clip(m && m.text, CHAT_LIMITS.maxChars);
    if (!who || !text) continue;
    await store.addChat({ author: who, text });
    n++;
  }
  // 회의에서 나온 아이디어 한 줄 → 아이디어 보드(칠판)
  const idea = result && result.idea;
  const by = idea && SPEAKERS.includes(idea.by) ? idea.by : null;
  const title = clip(idea && idea.title, 120);
  if (by && title) {
    const dup = (await store.listIdeas(20)).some((m) => m.text === title);
    if (!dup) await store.addChat({ author: `idea:${by}`, text: title });
  }
  return n;
}
