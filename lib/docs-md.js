/**
 * 간결 MD 서류 템플릿 — 토큰 절약용.
 *
 * 원칙: 답은 간결한 MD만. 표·箇条書き·짧은 문장 위주, 장황한 문장 금지.
 * 길이 상한은 여기서 강제한다 (초과 시 자르고 "…(이하 생략)" 표시).
 * 이 파일은 순수 함수만 둔다 (모델 호출·저장소 없음). 브릿지가 Claude 답을
 * 받은 뒤, 또는 모델을 부르지 않고(0토큰) 서류를 만들 때 쓴다.
 */

/** 대표석 보고서 전체 길이 상한 (자) */
export const REPORT_MAX_CHARS = 500;

export const MD_MAX = {
  report: 500,   // 대표석 보고서
  summary: 500,  // 기획 요약 note
  plan: 1500,    // 기획 요약 MD
  handover: 1500, // 개발 인계 메모
  review: 500,   // 검수 판정
  test: 800,     // 시험 결과
  meeting: 2000, // 회의록
};

/** 길이 상한 강제: 초과 시 자르고 "…(이하 생략)" 표시. */
export function capText(text, max = REPORT_MAX_CHARS) {
  const t = String(text ?? '').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, Math.max(0, max - 1))}…(이하 생략)`;
}

/** 한 줄씩, 빈 줄은 빼고, 최대 n줄까지만. */
export function bullets(items, max = 10) {
  return (Array.isArray(items) ? items : [items])
    .map((x) => String(x ?? '').trim())
    .filter(Boolean)
    .slice(0, max)
    .map((x) => `- ${x}`)
    .join('\n');
}

/** MD 표 한 장. */
export function mdTable(headers, rows) {
  const esc = (v) => String(v ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
  const head = `| ${headers.map(esc).join(' | ')} |`;
  const sep = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = rows.map((r) => `| ${r.map(esc).join(' | ')} |`).join('\n');
  return [head, sep, body].filter(Boolean).join('\n');
}

const oneLine = (s, max = 200) => capText(String(s ?? '').replace(/\s+/g, ' ').trim(), max);

/** 기획 요약: 목표 + 카드 표. */
export function planSummaryMd({ goal, cards = [], note = '' }) {
  const rows = cards.map((c, i) => [i + 1, oneLine(c.title, 60), oneLine(c.done_when, 60), c.model || '', (c.files || []).join(', ')]);
  const md = [
    `## 기획 요약: ${oneLine(goal, 120)}`,
    note ? oneLine(note, MD_MAX.summary) : '',
    rows.length ? mdTable(['#', '카드', '완료 조건', '모델', '파일'], rows) : '(카드 없음)',
  ].filter(Boolean).join('\n\n');
  return capText(md, MD_MAX.plan);
}

/** 개발 인계 메모: 바꾼 것 + 남은 일만. */
export function devHandoverMd({ card = {}, note = '', sha_before = '', sha_after = '' }) {
  const md = [
    `## 인계 메모: 카드 ${card.seq ?? ''} ${oneLine(card.title, 120)}`,
    `- 바꾼 것: ${oneLine(note, 600)}`,
    sha_before && sha_after && sha_before !== sha_after ? `- 커밋: ${sha_before.slice(0, 7)} → ${sha_after.slice(0, 7)}` : '',
    (card.files || []).length ? `- 파일: ${(card.files || []).join(', ')}` : '',
  ].filter(Boolean).join('\n');
  return capText(md, MD_MAX.handover);
}

/** 시험 결과: 통과/실패 + 꼬리만. */
export function testResultMd({ card = {}, test = {} }) {
  const md = [
    `## 시험 결과: 카드 ${card.seq ?? ''} ${oneLine(card.title, 120)}`,
    test.skipped ? '- 시험: 건너뜀 (명령 실행 꺼짐)' : `- 결과: ${test.ok ? '통과' : '실패'}`,
    test.tail ? `\`\`\`\n${capText(test.tail, 400)}\n\`\`\`` : '',
  ].filter(Boolean).join('\n');
  return capText(md, MD_MAX.test);
}

/** 검수 판정: 통과/반려 + 이유 한두 줄. */
export function reviewVerdictMd({ card = {}, pass, reason = '' }) {
  const md = [
    `## 검수 판정: 카드 ${card.seq ?? ''} ${oneLine(card.title, 120)}`,
    `- 판정: ${pass ? '통과' : '반려'}`,
    `- 이유: ${oneLine(reason, 300)}`,
  ].join('\n');
  return capText(md, MD_MAX.review);
}

/**
 * 대표석 보고서: 표 한 장 + 결정 사항 3줄 이내, 전체 500자 상한.
 * decisions가 3줄을 넘으면 앞에서 3줄만 쓴다.
 */
export function ceoReportMd({ goal = '', summary = '', changed = '', how_to_check = '', manual_ok = '', branch = '', decisions = [] }) {
  const rows = [
    ['목표', oneLine(goal, 100)],
    ['한 일', oneLine(summary, 150)],
    ['달라진 것', oneLine(changed, 150)],
    ['확인 방법', oneLine(how_to_check, 150)],
    ['매뉴얼', oneLine(manual_ok, 100)],
  ];
  if (branch) rows.push(['브랜치', branch]);
  const dec = (Array.isArray(decisions) ? decisions : []).map((d) => String(d).trim()).filter(Boolean).slice(0, 3);
  const md = [
    '## 대표석 보고서',
    mdTable(['항목', '내용'], rows),
    dec.length ? `\n### 결정 사항\n${bullets(dec, 3)}` : '',
  ].filter(Boolean).join('\n\n');
  return capText(md, REPORT_MAX_CHARS);
}

/** 인계 문서: 파일 목록 + 변경점 + 남은 일만. */
export function handoverDocMd({ files = [], changes = [], remaining = [] }) {
  const md = [
    '## 인계 문서',
    '### 파일',
    bullets(files, 30) || '- (없음)',
    '### 변경점',
    bullets(changes, 20) || '- (없음)',
    '### 남은 일',
    bullets(remaining, 20) || '- (없음)',
  ].join('\n\n');
  return capText(md, MD_MAX.handover);
}

/** 회의록: 주제 + 발언 요약 + 결정 사항(3줄 이내). */
export function meetingNotesMd({ topic = '', messages = [], decisions = [] }) {
  const lines = (Array.isArray(messages) ? messages : [])
    .map((m) => (typeof m === 'string' ? m : `- ${m.who || ''}: ${m.text || ''}`.trim()))
    .map((x) => String(x).trim())
    .filter(Boolean)
    .slice(0, 20);
  const dec = (Array.isArray(decisions) ? decisions : []).map((d) => String(d).trim()).filter(Boolean).slice(0, 3);
  const md = [
    `## 회의록: ${oneLine(topic, 120)}`,
    lines.length ? lines.join('\n') : '- (발언 없음)',
    dec.length ? `\n### 결정 사항\n${bullets(dec, 3)}` : '',
  ].filter(Boolean).join('\n\n');
  return capText(md, MD_MAX.meeting);
}
