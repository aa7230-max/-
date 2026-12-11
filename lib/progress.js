/**
 * 3줄 인수인계 메모 (NND 오피스 lib/progress.js를 클로드 오피스 목표/카드 모델에 맞게 가져옴).
 *
 * 카드가 끝나거나 목표가 대표석에 오를 때, 다음 사람이 이 3줄만 읽고 이어받을 수 있게 한다.
 *   - 한 일   : 지금까지 실제로 끝난 카드·산출물
 *   - 남은 일 : 다음 카드, 대표 승인처럼 아직 안 끝난 것
 *   - 주의할 점: 실패·막힌 곳, 민감 경로, 테스트를 못 돌린 경우 같은 함정
 *
 * 순수 함수만 둔다 (Worker 번들 · Node 테스트 공용). 값은 전부 짧게 자른다 —
 * notes 표에 큰 글을 쌓지 않기 위해서다.
 */

const MAX = 160;

function oneLine(v, max = MAX) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/**
 * 목표 + 카드 목록 → 3줄 메모.
 * @param {{ goal?: object, cards?: Array, report?: object, verification?: object }} input
 * @returns {{ did: string, left: string, careful: string, stage: string }}
 */
export function buildProgressNote({ goal = {}, cards = [], report = null, verification = null } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const done = list.filter((c) => c.status === 'done');
  const next = list.find((c) => c.status !== 'done');
  const stuck = list.filter((c) => ['blocked', 'ask_model'].includes(c.status));

  // ── 한 일
  let did;
  if (done.length) {
    const tail = done.slice(-3).map((c) => `카드 ${c.seq}`).join(' → ');
    const bits = [`${done.length}/${list.length}장 완료 (${tail})`];
    const files = [...new Set(done.flatMap((c) => (Array.isArray(c.files) ? c.files : [])))];
    if (files.length) bits.push(`파일 ${files.length}개`);
    if (report && report.summary) bits.push('보고서 작성 완료');
    did = bits.join(' · ');
  } else if (report) {
    did = '보고서 작성 완료';
  } else {
    did = '아직 시작 전 — 요청 접수만 됨';
  }

  // ── 남은 일
  let left;
  if (goal.status === 'done') left = '없음 — 완료';
  else if (goal.status === 'review') left = '대표 승인 → 머지 → 배포/실기기 확인';
  else if (['paused', 'stopped'].includes(goal.status)) left = '멈춤 — 대표 확인 후 남은 카드부터 재개';
  else if (next) left = `카드 ${next.seq} ${oneLine(next.title, 60)}부터 · 남은 ${list.length - done.length}장`;
  else left = '대표 승인 대기';

  // ── 주의할 점
  const warn = [];
  if (stuck.length) warn.push(`막힌 카드 ${stuck.length}장 — ${stuck.slice(0, 2).map((c) => `카드 ${c.seq}`).join(', ')}`);
  const failed = list.filter((c) => (c.attempts || 0) >= 2);
  if (failed.length) warn.push(`실패 누적 ${failed.length}장`);
  const untested = done.filter((c) => c.test_ok !== 1);
  if (untested.length) warn.push(`테스트 미확인 ${untested.length}장 (맥 명령 실행 꺼짐일 수 있음)`);
  if (verification && verification.status === 'warn') warn.push(`완료 전 검증 주의 ${verification.warns.length}건`);
  const risky = [...new Set(list.flatMap((c) => (Array.isArray(c.files) ? c.files : [])))].filter((p) =>
    ['worker/index.js', 'wrangler.toml', '.github/', 'lib/auth.js', 'bridge/', '.env'].some((s) => (s.endsWith('/') ? p.startsWith(s) : p === s)));
  if (risky.length) warn.push(`민감 경로 변경 있음: ${risky.slice(0, 2).join(', ')}`);
  if (!warn.length) warn.push('없음');

  const stage = goal.status === 'done' ? '완료' : next ? `카드 ${next.seq} ${oneLine(next.title, 40)}` : (goal.status || '진행 중');
  return { did: oneLine(did), left: oneLine(left), careful: oneLine(warn.join(' · ')), stage };
}

/** 3줄 메모 → 마크다운 (보고서·인계 메모 공용) */
export function progressMarkdown(note, { heading = '###' } = {}) {
  const n = note || {};
  return [
    `${heading} 📝 3줄 인수인계`,
    `- **한 일**: ${oneLine(n.did) || '-'}`,
    `- **남은 일**: ${oneLine(n.left) || '-'}`,
    `- **주의할 점**: ${oneLine(n.careful) || '-'}`,
    n.stage ? `- _지금 단계: ${oneLine(n.stage, 60)}_` : '',
  ].filter(Boolean).join('\n');
}

/** 3줄 메모 → notes 표에 남길 한 줄 텍스트 */
export function progressNoteText(note) {
  const n = note || {};
  return `📝 인수인계 — 한 일: ${n.did || '-'} / 남은 일: ${n.left || '-'} / 주의할 점: ${n.careful || '-'}`;
}
