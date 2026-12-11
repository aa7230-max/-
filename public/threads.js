/**
 * 토론 스레드 화면 — 소통방 메시지를 스레드(토론) 단위로 묶어 보여준다.
 * NND 오피스 public/threads.js의 groupThreadMessages를 클로드 오피스 소통방에 맞게 가져옴.
 * 순수 함수(groupThreadMessages, threadStageFor, threadProgress) + DOM 렌더(renderThreads).
 * import 시점에 document를 건드리지 않는다.
 */

export const THREAD_STAGE_ORDER = ['질문', '논의', '다듬기', '결정'];

export function threadStageFor(index, total) {
  if (total <= 1) return '결정';
  if (index === 0) return '질문';
  if (index === total - 1) return '결정';
  if (index === total - 2) return '다듬기';
  return '논의';
}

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

export function threadProgress(group) {
  if (!group || !group.messages.length) return 0;
  const n = group.messages.length;
  const decided = group.messages.some((m) => m && m.threadStage === '결정');
  if (decided) return 1;
  return Math.min(1, n / 5);
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/**
 * 스레드 그룹을 HTML로 만든다 (app.js renderChat이 쓴다).
 * @param {Array} groups groupThreadMessages() 결과
 * @param {{ who: (author: string) => string, decidedIds?: Set<string> }} opts
 *   who: 작성자 표시 이름, decidedIds: 결정된 아이디어 텍스트 집합 (목표 후보 표시용)
 */
export function threadsHTML(groups, { who = (a) => a, decidedIds = new Set() } = {}) {
  return groups.map((g) => {
    const decided = g.stages.includes('결정');
    const topic = g.thread || (g.messages[0] && g.messages[0].thread) || '';
    const head = g.threadId
      ? `<div class="thread-head"><b>🧵 ${esc(topic || '토론')}</b> ${g.stages.map((s, i) => `<span class="stage-chip ${i === g.stages.length - 1 ? 'now' : ''}">${esc(s)}</span>`).join(' ')} ${decided ? '<span class="stage-chip decided">✅ 결정됨 — 목표 후보</span>' : ''}</div>`
      : '';
    const body = g.messages.map((m, i) => {
      const stage = g.stages[i];
      const me = m.author === 'ceo';
      if (String(m.author).startsWith('idea:')) {
        const isDecided = decidedIds.has(m.text) || stage === '결정';
        return `<li class="idea-line">💡 <b>${esc(who(m.author.slice(5)) || '')}의 아이디어</b> ${esc(m.text)} ${isDecided ? '<span class="stage-chip decided">✅ 결정됨</span>' : ''} <button class="mini" data-idea-text="${esc(m.text)}">목표로</button></li>`;
      }
      const staff = !me && m.author !== 'system' && m.author !== 'secretary';
      return `<li class="${me ? 'me' : ''}"><span class="thread-stage">${esc(stage)}</span> <b>${esc(who(m.author) || m.author)}</b> ${esc(m.text)}${staff ? ` <button class="mini ghost" data-idea="${esc(m.id)}" aria-label="이 말을 요청 칸으로">💡 목표로</button> <button class="mini ghost" data-pin="${esc(m.id)}" aria-label="이 말을 아이디어 칠판에 붙이기">📌</button>` : ''}</li>`;
    }).join('');
    return g.threadId
      ? `<li class="thread"><div class="thread-card">${head}<ol class="thread-msgs">${body}</ol></div></li>`
      : body;
  }).join('');
}
