/**
 * 토큰 미터 — 지금 얼마나 썼는지, 어디에 썼는지 작게 보여준다.
 * 이미 있는 토큰 장부(ledger)를 합산만 한다 (새로 재는 것이 아니다).
 * 순수 함수만 둔다.
 */

/** 장부 합계 + 카드 목록 + 수다 예산 → 화면용 작은 미터 */
export function tokenMeter({ goalTotals = null, allTotals = null, cards = [], chatBudget = null } = {}) {
  const goalUsed = goalTotals
    ? (goalTotals.input_tokens || 0) + (goalTotals.output_tokens || 0) + (goalTotals.cache_write || 0) + (goalTotals.cache_read || 0)
    : 0;
  const goalCalls = goalTotals ? (goalTotals.calls || 0) : 0;
  const allUsed = allTotals
    ? (allTotals.input_tokens || 0) + (allTotals.output_tokens || 0) + (allTotals.cache_write || 0) + (allTotals.cache_read || 0)
    : 0;
  const doneCards = (Array.isArray(cards) ? cards : []).filter((c) => c.status === 'done').length;
  const avgPerCard = doneCards > 0 ? Math.round(goalUsed / Math.max(1, doneCards)) : 0;
  const chatUsed = chatBudget ? (chatBudget.used || 0) : 0;
  const chatLimit = chatBudget ? (chatBudget.limit || 0) : 0;
  const chatPct = chatLimit > 0 ? Math.min(100, Math.round((chatUsed / chatLimit) * 100)) : 0;
  // 카드당 평균이 100,000을 넘으면 "쪼개면 아낄 수 있다"는 힌트를 준다
  const hint = avgPerCard > 100000
    ? '카드당 평균이 커요 — 다음 목표는 카드를 더 작게 쪼개면 실패 시 다시 쓰는 토큰이 줄어요'
    : chatPct >= 80
      ? '오늘 수다 토큰이 거의 다 됐어요 — 내일 다시 이야기해요'
      : '';
  return { goalUsed, goalCalls, allUsed, doneCards, avgPerCard, chatUsed, chatLimit, chatPct, hint };
}

/** 미터 한 줄 텍스트 (화면 상단 토큰 표시용) */
export function tokenMeterText(m) {
  if (!m) return '';
  const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');
  const parts = [`토큰 ${fmt(m.allUsed)}`];
  if (m.goalUsed) parts.push(`이 목표 ${fmt(m.goalUsed)}`);
  if (m.avgPerCard) parts.push(`카드당 평균 ${fmt(m.avgPerCard)}`);
  if (m.chatLimit) parts.push(`오늘 수다 ${fmt(m.chatUsed)}/${fmt(m.chatLimit)}`);
  return parts.join(' · ');
}
