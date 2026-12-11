/**
 * 일 세분화 — 큰 일을 작은 단위로 쪼개서 토큰·시간·실패 범위를 줄인다.
 *
 * 원칙 (사용자 지시):
 * - 작은 단위일수록 각 호출이 짧아지고, 실패 시 다시 하는 범위도 작아지고, 전체 토큰도 줄어든다.
 * - 카드 1장 = 파일 1~2개, 한 번에 끝낼 작은 일. 최대 12장.
 * - 막힌 카드는 더 큰 모델로 올리기 전에 먼저 작게 쪼갠다 (모델 올리기는 사용량이 늘어서 대표 승인이 필요하지만,
 *   쪼개기는 카드 범위 안의 일이라 스스로 할 수 있다).
 *
 * 순수 함수만 둔다 (Worker 번들 · Node 테스트 공용).
 */

export const SMALL_CARD = {
  maxCards: 12,
  maxFilesPerCard: 2,
  maxTitleChars: 60,
  maxDoneWhenChars: 120,
};

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const baseName = (p) => String(p || '').split('/').pop() || p;

/**
 * 기획 결과를 작은 카드 규칙에 맞게 다듬는다.
 * - 파일이 3개 이상인 카드는 파일 2개씩으로 쪼갠다 (제목에 (1/2) 표시, 예산은 나눈다).
 * - 제목·완료 조건은 짧게 자른다 (긴 설명은 호출마다 다시 읽히므로).
 * - 전체 12장을 넘기면 앞 12장만 남긴다.
 */
export function splitPlanCards(cards, { maxCards = SMALL_CARD.maxCards, maxFiles = SMALL_CARD.maxFilesPerCard } = {}) {
  const out = [];
  for (const c of Array.isArray(cards) ? cards : []) {
    const files = Array.isArray(c.files) ? [...new Set(c.files.map(String).filter(Boolean))] : [];
    const budget = Number(c.budget) > 0 ? Number(c.budget) : 0;
    const title = clip(c.title, SMALL_CARD.maxTitleChars);
    const doneWhen = clip(c.done_when, SMALL_CARD.maxDoneWhenChars);
    if (!title) continue;
    if (files.length <= maxFiles) {
      out.push({ ...c, title, done_when: doneWhen, files, budget });
      continue;
    }
    const chunks = [];
    for (let i = 0; i < files.length; i += maxFiles) chunks.push(files.slice(i, i + maxFiles));
    chunks.forEach((chunk, i) => {
      out.push({
        ...c,
        title: clip(`${title} (${i + 1}/${chunks.length})`, SMALL_CARD.maxTitleChars),
        done_when: doneWhen,
        files: chunk,
        budget: budget ? Math.max(10000, Math.ceil(budget / chunks.length)) : 0,
      });
    });
  }
  return out.slice(0, maxCards);
}

/** 이 카드가 더 쪼갤 만한 크기인가 (파일 3개 이상인 경우만 — 파일이 곧 일의 크기다) */
export function splittable(card) {
  if (!card) return false;
  const files = Array.isArray(card.files) ? card.files : [];
  return files.length > SMALL_CARD.maxFilesPerCard;
}

/**
 * 큰 dev 카드 하나를 작은 하위 카드들로 나눈다 (파일 묶음 기준).
 * 쪼갤 만하지 않으면 null — 이미 충분히 작다.
 */
export function splitDevCard(card) {
  if (!splittable(card)) return null;
  const files = [...new Set((Array.isArray(card.files) ? card.files : []).map(String).filter(Boolean))];
  const budget = Number(card.budget) > 0 ? Number(card.budget) : 0;
  const chunks = [];
  for (let i = 0; i < files.length; i += SMALL_CARD.maxFilesPerCard) chunks.push(files.slice(i, i + SMALL_CARD.maxFilesPerCard));
  const n = chunks.length;
  return chunks.map((chunk, i) => ({
    title: clip(`${clip(card.title, 40)} — ${chunk.map(baseName).join(', ') || `단계 ${i + 1}/${n}`}`, SMALL_CARD.maxTitleChars),
    done_when: clip(card.done_when || '검수 직원이 완료라고 판단', SMALL_CARD.maxDoneWhenChars),
    files: chunk,
    model: card.model,
    budget: budget ? Math.max(10000, Math.ceil(budget / n)) : 0,
  }));
}

/**
 * 토큰 추정치 — 카드 1장당 기본 8,000 + 파일 1개당 4,000 토큰으로 어림잡는다.
 * 정확한 값이 아니라 "쪼개면 얼마나 아끼는지"를 보여주는 기준이다.
 */
export function estimateTokens(cards) {
  const list = Array.isArray(cards) ? cards : [];
  const perCard = list.map((c) => 8000 + (Array.isArray(c.files) ? c.files.length : 0) * 4000);
  return {
    perCard,
    total: perCard.reduce((a, b) => a + b, 0),
    avgPerCard: list.length ? Math.round(perCard.reduce((a, b) => a + b, 0) / list.length) : 0,
    cards: list.length,
  };
}

/** 쪼개기 전후 비교 — "이만큼 줄어요"를 보여준다 */
export function splitSaving(before, after) {
  const b = estimateTokens(before);
  const a = estimateTokens(after);
  return { before: b.total, after: a.total, saved: Math.max(0, b.total - a.total), beforeCards: b.cards, afterCards: a.cards };
}
