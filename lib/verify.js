/**
 * 완료 전 검증 — 요구사항 체크리스트 (NND 오피스 lib/verify.js를 클로드 오피스 카드/목표 모델에 맞게 가져옴).
 *
 * 검수 직원이 "통과"라고 하기 전에, 카드가 정말 끝났는지 7가지를 확인한다.
 * 하나라도 'fail'(치명)이면 대표 보고로 넘어가지 않고 개발 단계로 되돌린다.
 * 'warn'은 보고는 하되 위험 요소로 남긴다.
 *
 * 순수 함수만 둔다 (Worker 번들 · Node 테스트 공용).
 */

/** 코드/설정을 실제로 바꾸는 민감 경로 — 검수 없이 넘기면 안 되는 곳 */
export const SENSITIVE_PATHS = [
  'worker/index.js', 'wrangler.toml', '.github/', 'lib/auth.js', 'bridge/', '.env',
];

const TEXT_MAX = 90;
const clip = (v, n = TEXT_MAX) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

function changedFiles(card) {
  const files = Array.isArray(card && card.files) ? card.files : [];
  return [...new Set(files.map((f) => String(f || '')).filter(Boolean))];
}

/**
 * 카드 → 체크리스트.
 * @param {{ card: object, goal?: object, review?: { pass?: boolean, reason?: string }, testSkipped?: boolean }} input
 * status: 'ok' | 'warn' | 'fail'
 */
export function buildChecklist({ card = {}, goal = {}, review = null } = {}) {
  const items = [];
  const push = (key, label, status, note = '') => items.push({ key, label, status, note: clip(note, 120) });

  // 1) 완료 조건이 문장으로 적혔는가
  const doneWhen = clip(card.done_when || '', 400);
  const title = clip(card.title || '', 120);
  push('requirement', '완료 조건이 문장으로 정리됨', doneWhen ? 'ok' : 'fail',
    doneWhen ? doneWhen.slice(0, 70) : 'done_when이 비어 있어 무엇을 만족해야 하는지 알 수 없음');

  // 2) 산출물이 있는가 (바뀐 파일 목록 또는 개발 전후 커밋)
  const files = changedFiles(card);
  const hasSha = Boolean(card.sha_after);
  if (files.length || hasSha) {
    push('deliverable', '산출물(바뀐 파일)이 있음', 'ok', files.length ? `${files.length}개 파일` : `커밋 ${String(card.sha_after).slice(0, 7)}`);
  } else {
    push('deliverable', '산출물(바뀐 파일)이 있음', 'warn', '바뀐 파일이 기록되지 않음 (문서 작업일 수 있음)');
  }

  // 3) 테스트 결과가 있는가
  if (card.test_ok === 0) {
    push('tests', '테스트 통과', 'fail', `테스트 실패 — ${clip(card.test_tail || '', 50)}`);
  } else if (card.test_ok === 1) {
    push('tests', '테스트 통과', 'ok', '테스트 통과');
  } else {
    push('tests', '테스트 통과', 'warn', '테스트를 돌리지 않음 (맥에서 명령 실행 꺼짐일 수 있음 — 수동 확인 필요)');
  }

  // 4) 교차 검수(검수 직원)를 거쳤는가
  if (!review) {
    push('review', '교차 검수 통과', 'warn', '검수 결과 기록이 없음');
  } else if (review.pass === true) {
    push('review', '교차 검수 통과', 'ok', review.reason || '검수 통과');
  } else {
    push('review', '교차 검수 통과', 'fail', review.reason || '검수 반려');
  }

  // 5) 실제 반영 경로(브랜치)가 있는가
  const branch = goal && goal.id ? `office/${goal.id}` : '';
  if (branch && hasSha) push('github', '작업 브랜치에 반영됨', 'ok', branch);
  else if (branch) push('github', '작업 브랜치에 반영됨', 'warn', `${branch} — 커밋 기록 없음 (문서 작업일 수 있음)`);
  else push('github', '작업 브랜치에 반영됨', 'warn', '목표 정보 없음');

  // 6) 민감 경로를 건드리지 않았는가
  const risky = files.filter((p) => SENSITIVE_PATHS.some((s) => (s.endsWith('/') ? p.startsWith(s) : p === s)));
  if (risky.length) push('safety', '민감 경로 변경 검토', 'warn', risky.join(', '));
  else push('safety', '민감 경로 변경 검토', 'ok', '민감 경로 변경 없음');

  // 7) 실제 작업인가 (시뮬레이션 산출물을 완료라고 하지 않기)
  const realMode = Boolean(hasSha || card.test_ok !== null);
  push('live', '실제 작업 기록', realMode ? 'ok' : 'warn', realMode ? '개발·테스트 기록 있음' : '기록만 있고 실제 작업 흔적이 없음');

  const fails = items.filter((i) => i.status === 'fail');
  const warns = items.filter((i) => i.status === 'warn');
  return {
    items,
    status: fails.length ? 'fail' : warns.length ? 'warn' : 'pass',
    fails,
    warns,
    summary: fails.length
      ? `완료 전 검증 실패 ${fails.length}건 — ${fails.map((f) => f.label).join(', ')}`
      : warns.length
        ? `검증 통과(주의 ${warns.length}건) — ${warns.map((w) => w.label).join(', ')}`
        : '검증 통과 — 모든 요구사항 확인',
    title,
  };
}

/** 카드가 review→done으로 넘어가도 되는지. fail이면 되돌릴 이유를 돌려준다. */
export function verifyCardForDone(input) {
  const checklist = buildChecklist(input);
  if (checklist.status === 'fail') {
    return { ok: false, checklist, reason: checklist.summary };
  }
  return { ok: true, checklist, reason: checklist.summary };
}
