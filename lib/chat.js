/**
 * 직원 소통방 — 대표와 직원(클로드)들이 자유롭게 이야기하는 방.
 *
 * 토큰을 지키는 규칙
 *  - 직원들은 스스로 끝없이 떠들지 않는다. 대표가 말하거나 [직원끼리 수다] 를 누를 때만 "한 판"이 돈다.
 *  - 한 판 = Claude 호출 1번(haiku, 도구 없음). 그 한 번에 직원 2~4명의 짧은 말을 함께 받는다.
 *  - 직원이 보는 것은 최근 대화 12줄뿐. 하루 수다 토큰 상한을 넘으면 멈춘다.
 *  - "앞으로 ~해" 같은 말은 수다 대신 비서가 업무 매뉴얼로 정리한다.
 *  - 좋은 아이디어는 화면의 [목표로 만들기] 로 일감이 된다(그때부터는 카드 흐름과 승인을 그대로 탄다).
 */
import { OfficeError, OFFICE, LESSON_RE, lessonFromChat } from './orchestrator.js';

export const CHAT_GOAL = OFFICE; // 목표가 아닌 사무실 몫의 일
export const SPEAKERS = ['plan', 'dev', 'test', 'review', 'record'];
export const CHAT_LIMITS = { context: 12, maxReplies: 4, maxChars: 280, dailyTokens: 150000, model: 'haiku' };

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function startOfDay(now = Date.now()) {
  // 한국 시간 자정 기준
  const kst = now + 9 * 3600e3;
  return now - (kst % 86400e3);
}

export async function chatState(store) {
  const used = await store.kindTokensSince('chat', startOfDay());
  return { used, limit: CHAT_LIMITS.dailyTokens };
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
  const recent = (await store.listChat(CHAT_LIMITS.context)).map((m) => `${m.author}: ${m.text}`);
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
  return n;
}
