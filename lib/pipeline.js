/**
 * 진행 현황판 — 목표 하나가 지금 어느 단계에서 누구 손에 있는지 한 줄로 만든다.
 * 모델 호출 없음. 화면의 실시간 표와 사무실 그림이 이 값을 쓴다.
 */
export const STAGES = [
  { key: 'plan', label: '기획', who: '토리' },
  { key: 'approve', label: '승인', who: '대표' },
  { key: 'dev', label: '개발', who: '모모' },
  { key: 'test', label: '시험', who: '테오' },
  { key: 'review', label: '검수', who: '루미' },
  { key: 'record', label: '보고서', who: '도담' },
  { key: 'ceo', label: '대표 확인', who: '대표' },
  { key: 'done', label: '완료', who: '' },
];
const IDX = Object.fromEntries(STAGES.map((s, i) => [s.key, i]));
// 카드 하나 안에서 단계별 진척(개발 시작 20% → 시험 55% → 검수 80%)
const CARD_STEP = { todo: 0, dev: 0.2, test: 0.55, review: 0.8, ask_model: 0.2, blocked: 0.2, done: 1 };

const ENDED = { rejected: '거절', stopped: '중단', failed: '실패' };

export function goalPipeline(goal, cards = [], active = []) {
  const total = cards.length;
  const done = cards.filter((c) => c.status === 'done').length;
  const job = active.find((j) => j.goal_id === goal.id);
  let stage = 'plan';
  let card = null;
  let pct = 3;
  const st = goal.status;
  if (st === 'awaiting_approval') { stage = 'approve'; pct = 10; }
  else if (['running', 'asking', 'paused', 'stopped', 'failed'].includes(st) && total) {
    card = cards.find((c) => ['dev', 'test', 'review', 'ask_model', 'blocked'].includes(c.status)) || cards.find((c) => c.status !== 'done') || null;
    const cs = card ? card.status : 'done';
    stage = ['test', 'review'].includes(cs) ? cs : 'dev';
    const frac = card ? CARD_STEP[cs] || 0 : 0;
    pct = 12 + Math.round(((done + frac) / total) * 73);
  } else if (st === 'recording') { stage = 'record'; pct = 88; }
  else if (st === 'review' || st === 'rejected') { stage = 'ceo'; pct = 95; }
  else if (st === 'done') { stage = 'done'; pct = 100; }
  const s = STAGES[IDX[stage]];
  const stuck = st === 'paused' || st === 'asking' || (card && ['blocked', 'ask_model'].includes(card.status));
  return {
    id: goal.id, title: goal.title, status: goal.status, stage, step: IDX[stage], stageLabel: s.label,
    owner: st === 'asking' ? '대표' : s.who, pct: Math.min(100, Math.max(0, pct)),
    cardsDone: done, cardsTotal: total,
    card: card ? { seq: card.seq, title: card.title } : null,
    stuck: !!stuck, ended: ENDED[st] || null,
    job: job ? { kind: job.kind, status: job.status, claimed_at: job.claimed_at || null } : null,
  };
}

/** 최근 목표 몇 개의 현황 (끝난 지 오래된 것은 빼고) */
export async function pipelineBoard(store, goals, active, limit = 6) {
  const out = [];
  for (const g of goals.slice(0, limit)) out.push(goalPipeline(g, await store.listCards(g.id), active));
  return out;
}
