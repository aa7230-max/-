/**
 * 에이전트식 운영 — 자율 규칙 (어디까지 스스로 하고, 어디서 대표에게 묻는지).
 *
 * 원칙: 직원은 호출받으면 지시만 기다리지 않고 카드 범위 안에서 스스로 판단해
 * 진행한다. 막히면 멈추지 않고 질문하거나 대안을 제시한다. 다만 아래 ASK_CEO
 * 항목은 대표 승인 없이 절대 하지 않는다 (돈·외부·합치기·삭제와 관련됨).
 * 이 규칙은 프롬프트(SYSTEM)에 짧게 실리고, 매뉴얼과 함께 직원에게 전달된다.
 */

/** 스스로 해도 되는 일 (카드·매뉴얼 범위 안) */
export const SELF = [
  { action: 'plan_split', label: '목표를 작은 카드 1~12장으로 나누기 (파일 1~2개씩)' },
  { action: 'split_card', label: '막힌 카드를 더 작은 카드로 쪼개기' },
  { action: 'dev_card', label: '카드 범위 안에서 코드 고치기' },
  { action: 'run_test', label: '정해진 테스트 돌리기' },
  { action: 'review_card', label: 'diff만 보고 검수 판정하기' },
  { action: 'write_record', label: '메모만으로 보고서 쓰기' },
  { action: 'propose_idea', label: '개선 아이디어를 아이디어 칠판에 올리기' },
  { action: 'ask_question', label: '막히면 질문하거나 대안 2개를 제시하기' },
  { action: 'retry_same', label: '같은 모델로 한 번 더 시도하기 (1회)' },
];

/** 대표 승인이 필요한 일 — 승인 없이 하지 않는다 */
export const ASK_CEO = [
  { action: 'escalate_model', label: '더 큰 모델로 바꾸기 (사용량이 늘어서)', needs: '대표석 [허락] 버튼' },
  { action: 'publish_merge', label: '브랜치를 main에 합치기·배포하기', needs: '대표석 보고서 [좋아요] 후 발행' },
  { action: 'send_external', label: '외부로 보내기 (이메일·댓글·게시·PR 코멘트)', needs: '대표가 직접 확인' },
  { action: 'change_manual', label: '업무 매뉴얼 바꾸기 (비서가 정리, 대표는 [다시] 이유로)', needs: '대표의 말·[다시] 이유' },
  { action: 'over_budget', label: '카드 토큰 예산을 넘겨서 계속하기', needs: '대표가 예산을 올려줌' },
  { action: 'new_repo', label: '새 저장소를 오피스에 등록하기', needs: '대표가 맥 OFFICE_REPOS에 등록' },
  { action: 'delete_work', label: '파일·카드·목표를 지우기', needs: '대표가 직접 지움' },
];

const ASK_SET = new Set(ASK_CEO.map((x) => x.action));

/** 행동이 스스로 할 일인지, 대표 승인이 필요한 일인지 분류한다. */
export function classifyAction(action) {
  if (ASK_SET.has(action)) return 'ask';
  return 'self';
}

/** 대표 승인이 필요한 일의 안내 문장 (직원이 대표에게 물을 때 쓴다). */
export function askCeoNote(action) {
  const item = ASK_CEO.find((x) => x.action === action);
  if (!item) return '';
  return `${item.label} — 대표 승인이 필요해요 (${item.needs})`;
}

/**
 * 프롬프트에 실을 짧은 자율 규칙 (앞부분 고정 지시문이라 캐시가 유지된다).
 * plan/dev/review/chat의 SYSTEM 지시문 끝에 붙인다.
 */
export const AUTONOMY_TEXT = `자율 운영: 호출받으면 지시만 기다리지 말고 카드 범위 안에서 스스로 판단해 진행한다. 막히면 멈추지 말고 질문하거나 대안 2개를 제시한다. 다만 더 큰 모델로 바꾸기, 합치기·배포하기, 외부로 보내기, 매뉴얼 바꾸기, 예산 넘기기, 새 저장소 등록, 지우기는 대표 승인이 필요하니 먼저 묻는다.`;
