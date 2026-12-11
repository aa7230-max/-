/**
 * 토론 스레드 — 소통방의 한 차례 수다를 "하나의 토론" 단위로 묶는다 (NND 오피스 public/threads.js의
 * mechanics를 클로드 오피스 소통방에 맞게 가져옴).
 *
 * 한 차례(turn)의 메시지는 같은 threadId를 가진다. 단계는 질문 → 논의 → 다듬기 → 결정.
 * 결정 단계까지 간 토론에서만 idea가 목표 후보가 된다 — "좋아 보인다"에서 끝난 수다는
 * 칠판에만 남고, 담당자·내용·기한이 정해진 결정만 [💡 목표로] 후보가 된다.
 *
 * 순수 함수 + settings 키(`threads`)에 스레드 기록을 남기는 작은 저장 함수만 둔다.
 * chat 표 스키마는 바꾸지 않는다 (스레드 기록은 settings 키에 JSON으로 저장).
 */
import { newId } from './ids.js';

export const THREAD_STAGES = ['질문', '논의', '다듬기', '결정'];
export const THREAD_STAGE_ORDER = THREAD_STAGES;

/** 메시지 위치로 단계를 정한다 — 서버가 단계 없이 보내도 화면에서 계산한다 */
export function threadStageFor(index, total) {
  if (total <= 1) return '결정';
  if (index === 0) return '질문';
  if (index === total - 1) return '결정';
  if (index === total - 2) return '다듬기';
  return '논의';
}

/** 새 토론 id */
export function newThreadId() {
  return newId('t');
}

/**
 * 메시지를 렌더 단위로 묶는다.
 * - threadId가 있는 연속 메시지는 하나의 스레드 그룹이 된다.
 * - threadId가 없는 메시지는 1개짜리 그룹이 된다.
 * 반환: [{ threadId, thread, messages, stages: [단계...] }]
 */
export function groupThreadMessages(messages) {
  const groups = [];
  for (const m of messages || []) {
    const tid = m && m.threadId ? String(m.threadId) : null;
    const last = groups[groups.length - 1];
    if (tid && last && last.threadId === tid) {
      last.messages.push(m);
    } else {
      groups.push({ threadId: tid, thread: (m && m.thread) || null, messages: [m] });
    }
  }
  for (const g of groups) {
    g.stages = g.messages.map((m, i) => (m && m.threadStage) || threadStageFor(i, g.messages.length));
  }
  return groups;
}

/** 스레드 진행률 — 결정 단계까지 몇 마디 남았는지 (0..1) */
export function threadProgress(group) {
  if (!group || !group.messages.length) return 0;
  const n = group.messages.length;
  const decided = group.messages.some((m) => m && m.threadStage === '결정');
  if (decided) return 1;
  return Math.min(1, n / 5);
}

/**
 * 토론 프롬프트 지침 — chat 일의 payload에 실어 브릿지에 넘긴다.
 * 질문 → 구체적인 선택지(담당자·내용·기한) → 좁히기 → 결정 순서로 가게 한다.
 */
export function threadGuidance({ topic = '' } = {}) {
  return [
    '이번 토론은 질문 → 논의 → 다듬기 → 결정 순서로 진행한다.',
    '첫 마디는 질문으로 시작한다. 두 번째 마디부터는 구체적인 선택지 2~3개를 꺼낸다 (각 선택지마다 누가·무엇을·언제까지).',
    '마지막 마디는 결정을 한 문장으로 정리한다. 결정이 나면 decision에 { owner(담당 직원), what(할 일 한 줄), deadline(언제까지) }을 적는다.',
    '결정이 안 나면 decision은 빼고, 무엇이 막혔는지 한 줄로 남긴다.',
    topic ? `토론 주제: ${topic}` : '',
  ].filter(Boolean).join('\n');
}

/**
 * 토론 결과에서 결정을 뽑는다.
 * result: 브릿지가 돌려준 chat 결과 { messages, decision }.
 * 결정이 없으면 null — 그 토론의 아이디어는 목표 후보가 되지 않는다.
 */
export function extractDecision(result) {
  const d = result && result.decision;
  if (!d || typeof d !== 'object') return null;
  const what = String(d.what || '').trim().slice(0, 120);
  if (!what) return null;
  return {
    owner: String(d.owner || '').trim().slice(0, 20),
    what,
    deadline: String(d.deadline || '').trim().slice(0, 40),
  };
}

/** 스레드 기록 (settings 키 `threads`, 최근 20개만 유지) */
export async function recordThread(store, thread) {
  if (!thread || !thread.id) return [];
  let list = [];
  try { list = JSON.parse((await store.getSetting('threads')) || '[]'); } catch { list = []; }
  if (!Array.isArray(list)) list = [];
  list = list.filter((t) => t && t.id !== thread.id);
  list.push({ ...thread, at: Date.now() });
  list = list.slice(-20);
  await store.setSetting('threads', JSON.stringify(list));
  return list;
}

export async function listThreads(store) {
  try {
    const list = JSON.parse((await store.getSetting('threads')) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}
