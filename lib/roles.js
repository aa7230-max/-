/**
 * 조직도 — 일의 종류(kind)마다 맡는 직원과 기본 모델.
 * 위로 갈수록 적게 읽고, 아래로 갈수록 좁게 읽는다.
 */
export const ROLES = {
  plan: { key: 'planner', name: '기획 팀장', emoji: '🧭', model: 'sonnet', reads: '목표 + 저장소 지도(파일 목록·한 줄 설명)' },
  dev: { key: 'developer', name: '개발 직원', emoji: '🛠️', model: 'sonnet', reads: '카드 + 카드의 파일 + 앞 사람 메모' },
  test: { key: 'tester', name: '시험대', emoji: '🧪', model: null, reads: '맥에 정해 둔 테스트 명령 결과 (모델 호출 없음)' },
  review: { key: 'reviewer', name: '검수 직원', emoji: '🔍', model: 'haiku', reads: '바뀐 부분(diff) + 완료 조건 + 테스트 결과' },
  chat: { key: 'chat', name: '소통방', emoji: '💬', model: 'haiku', reads: '최근 대화 12줄' },
  record: { key: 'recorder', name: '기록 담당', emoji: '✍️', model: 'haiku', reads: '각 단계의 짧은 메모' },
  // Muse — 기획+개발팀 직원(신분 표시용). 작업 종류(kind)가 아니므로
  // plan/dev 일은 계속 ROLES.plan / ROLES.dev(둘 다 sonnet)로 나가 서버 흐름이 안 바뀐다.
  muse: { key: 'muse', name: 'Muse · 기획+개발', emoji: '✨', model: 'sonnet', reads: '기획 카드 + 개발 카드 + 앞 사람 메모' },
};

/** 모델 사다리: 실패하면 한 칸 위로 */
export const LADDER = ['haiku', 'sonnet', 'opus'];
export function stepUp(model) {
  const i = LADDER.indexOf(model);
  return LADDER[Math.min(LADDER.length - 1, (i < 0 ? 1 : i) + 1)];
}

export const LIMITS = {
  maxCards: 12, // 작게 쪼개기: 카드 1장 = 파일 1~2개, 한 번에 끝낼 작은 일
  maxFilesPerCard: 2, // 파일이 많으면 기획 단계에서 자동으로 쪼갠다 (lib/decompose.js)
  maxAttempts: 3, // 3번 실패하면 멈추고 대표에게
  escalateAfter: 2, // 2번 반려되면 먼저 작게 쪼개고, 그래도 안 되면 한 단계 큰 모델
  noteMaxChars: 1200, // 인계 메모 상한 (약 200단어)
  defaultCardBudget: 200000, // 카드 하나 토큰 상한(캐시 재사용분 제외). 실제 장부를 보고 조정
};
