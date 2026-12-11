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
import { newThreadId, threadStageFor, recordThread, extractDecision } from './threads.js';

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
  if ((await store.getSetting('auto_chat')) === 'off' || (await isHeld(store, now))) return false;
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
    payload: { recent, ceo_spoke: false, meeting: true, ideas, context: clip(context, 400), thread: true, threadId: newThreadId() },
  });
  return true;
}

/** 대표가 말하거나(text 있음) 직원끼리 수다를 시킨다(text 없음). 직원 대화 한 판을 대기열에 넣는다. */
export async function startChatRound(store, { text, context = '', topic = '' } = {}) {
  const said = clip(text, 1000);
  const subject = clip(topic, 200);
  if (said) await store.addChat({ author: 'ceo', text: said });
  if (subject) await store.addChat({ author: 'ceo', text: `🧠 아이디어 회의 열어요. 주제: ${subject}` });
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
    payload: subject
      ? { recent, ceo_spoke: true, meeting: true, topic: subject, ideas: (await store.listIdeas(5)).map((m) => m.text), context: clip(context, 400), thread: true, threadId: newThreadId() }
      : { recent, ceo_spoke: !!said, context: clip(context, 400) },
  });
  return { queued: true };
}

/** 소통방 한 줄을 아이디어 칠판에 붙인다 (대표가 📌 누름, 모델 호출 없음). */
export async function pinIdea(store, { text, by }) {
  const title = clip(text, 120);
  if (!title) throw new OfficeError('붙일 말이 비어 있어요');
  const who = SPEAKERS.includes(by) ? by : 'ceo';
  if ((await store.listIdeas(20)).some((m) => m.text === title)) return { dup: true };
  await store.addChat({ author: `idea:${who}`, text: title });
  return { ok: true };
}

/** 업데이트 모드: 켜 두면 브릿지는 하던 일만 마치고 새 일을 받지 않는다. */
export async function setHold(store, on) {
  if (on) await store.setSetting('hold', String(Date.now())); else await store.deleteSetting('hold');
}
export async function isHeld(store, now = Date.now()) {
  const at = Number(await store.getSetting('hold')) || 0;
  return !!at && now - at < 2 * 3600e3; // 깜빡 잊어도 2시간 뒤에는 저절로 풀린다
}

/** 브릿지가 2분 넘게 안 보이는데 잡아 둔 일이 있으면 다시 줄 세운다. */
export async function requeueIfBridgeGone(store, now = Date.now()) {
  const b = JSON.parse((await store.getSetting('bridge')) || 'null');
  if (b && now - b.at < 2 * 60e3) return 0;
  return store.requeueClaimed();
}

/**
 * 브릿지가 돌려준 직원들 말을 방에 넣는다.
 * 한 판은 하나의 토론 스레드(threadId) — 메시지마다 단계(질문→논의→다듬기→결정)를 붙인다.
 * 결정(decision)이 있는 토론만 목표 후보가 된다: 결정 내용을 아이디어 칠판에 "결정됨"으로 붙인다.
 * 결정 없는 idea는 예전처럼 칠판에만 붙는다 (목표 후보 표시 없음).
 */
export async function saveChatReplies(store, result, job = null) {
  const list = Array.isArray(result && result.messages) ? result.messages : [];
  const threadId = (job && job.payload && job.payload.threadId) || (list.length ? newThreadId() : null);
  const topic = (job && job.payload && (job.payload.topic || job.payload.thread)) ? String(job.payload.topic || '아이디어 회의') : null;
  const saved = [];
  let n = 0;
  for (const [i, m] of list.slice(0, CHAT_LIMITS.maxReplies).entries()) {
    const who = SPEAKERS.includes(m && m.who) ? m.who : null;
    const text = clip(m && m.text, CHAT_LIMITS.maxChars);
    if (!who || !text) continue;
    const stage = threadStageFor(i, Math.min(list.length, CHAT_LIMITS.maxReplies));
    const savedMsg = await store.addChat({ author: who, text, threadId, threadStage: stage, thread: topic });
    saved.push(savedMsg);
    n++;
  }
  // 결정된 일만 목표 후보: decision이 있으면 결정 내용을 칠판에 붙인다
  const decision = extractDecision(result);
  if (decision) {
    const title = decision.what;
    const dup = (await store.listIdeas(20)).some((m) => m.text === title);
    if (!dup) {
      const ideaMsg = await store.addChat({ author: `idea:${decision.owner && SPEAKERS.includes(decision.owner) ? decision.owner : 'plan'}`, text: title, threadId, threadStage: '결정', thread: topic });
      saved.push(ideaMsg);
    }
    if (threadId) await recordThread(store, { id: threadId, topic, decided: true, decision, messageIds: saved.map((m) => m.id) });
  } else if (threadId && saved.length) {
    await recordThread(store, { id: threadId, topic, decided: false, messageIds: saved.map((m) => m.id) });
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
