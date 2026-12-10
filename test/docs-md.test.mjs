import test from 'node:test';
import assert from 'node:assert/strict';
import {
  capText, ceoReportMd, devHandoverMd, handoverDocMd, meetingNotesMd,
  planSummaryMd, reviewVerdictMd, testResultMd, REPORT_MAX_CHARS,
} from '../lib/docs-md.js';

test('capText: 상한을 넘으면 자르고 "…(이하 생략)" 표시', () => {
  assert.equal(capText('abc', 10), 'abc');
  const capped = capText('x'.repeat(600), 500);
  assert.ok(capped.endsWith('…(이하 생략)'));
  assert.ok(capped.length <= 500 + '…(이하 생략)'.length);
});

test('대표석 보고서: 표 한 장 + 결정 사항 3줄 이내 + 500자 상한', () => {
  const md = ceoReportMd({
    goal: '버튼 고치기', summary: '버튼이 보인다', changed: '색이 바뀜',
    how_to_check: '1. 앱 열기', manual_ok: '지킴', branch: 'office/g_1',
    decisions: ['a', 'b', 'c', 'd — 네 번째는 잘린다'],
  });
  assert.ok(md.length <= REPORT_MAX_CHARS + '…(이하 생략)'.length);
  assert.match(md, /^\| 항목 \| 내용 \|/m);
  assert.match(md, /### 결정 사항/);
  assert.ok(!md.includes('d — 네 번째는 잘린다'), '결정 사항은 3줄까지만');
  assert.match(md, /office\/g_1/);
});

test('대표석 보고서: 긴 입력은 500자로 잘린다', () => {
  const md = ceoReportMd({ goal: 'g', summary: '한 일 '.repeat(200), changed: 'x'.repeat(300), how_to_check: 'y'.repeat(300), manual_ok: '지킴' });
  assert.ok(md.endsWith('…(이하 생략)'));
  assert.ok(md.length <= REPORT_MAX_CHARS + '…(이하 생략)'.length);
});

test('기획 요약·인계 메모·시험 결과·검수 판정 템플릿', () => {
  const plan = planSummaryMd({ goal: '목표', note: '두 장', cards: [{ title: '버튼', done_when: '보인다', model: 'haiku', files: ['a.js'] }] });
  assert.match(plan, /## 기획 요약/);
  assert.match(plan, /\| # \| 카드 \| 완료 조건 \| 모델 \| 파일 \|/);
  assert.match(plan, /버튼/);
  const hand = devHandoverMd({ card: { seq: 1, title: '버튼', files: ['a.js'] }, note: '고침', sha_before: 'aaaaaaa1', sha_after: 'bbbbbbb2' });
  assert.match(hand, /## 인계 메모/);
  assert.match(hand, /aaaaaaa → bbbbbbb/);
  assert.equal(testResultMd({ card: { seq: 1, title: 't' }, test: { ok: false, tail: 'FAIL' } }).includes('실패'), true);
  assert.match(reviewVerdictMd({ card: { seq: 1, title: 't' }, pass: true, reason: '좋음' }), /통과/);
});

test('인계 문서·회의록: 파일 목록 + 변경점 + 남은 일 / 결정 사항 3줄', () => {
  const doc = handoverDocMd({ files: ['a.js', 'b.js'], changes: ['버튼 색'], remaining: ['테스트'] });
  assert.match(doc, /### 파일/);
  assert.match(doc, /### 변경점/);
  assert.match(doc, /### 남은 일/);
  const meet = meetingNotesMd({ topic: '다음 기능', messages: [{ who: 'dev', text: '버튼을 키우자' }], decisions: ['1', '2', '3', '4'] });
  assert.match(meet, /## 회의록: 다음 기능/);
  assert.ok(!meet.includes('\n- 4\n') && !meet.endsWith('- 4'));
});
