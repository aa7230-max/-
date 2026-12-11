import test from 'node:test';
import assert from 'node:assert/strict';
import { buildChecklist, verifyCardForDone, SENSITIVE_PATHS } from '../lib/verify.js';
import { buildProgressNote, progressMarkdown, progressNoteText } from '../lib/progress.js';
import { MemoryStore } from '../lib/store-memory.js';
import { createGoal, approveGoal, handleResult } from '../lib/orchestrator.js';

const card = (over = {}) => ({
  title: '버튼 고치기', done_when: '버튼을 누르면 소리가 난다', files: ['a.js'], model: 'sonnet',
  budget: 200000, status: 'review', test_ok: 1, sha_after: 'abc1234', ...over,
});

test('검증: 7개 항목이 모두 ok면 통과', () => {
  const r = buildChecklist({ card: card(), goal: { id: 'g_0123456789ab' }, review: { pass: true, reason: '좋아요' } });
  assert.equal(r.status, 'pass');
  assert.equal(r.items.length, 7);
  assert.deepEqual(r.items.map((i) => i.key), ['requirement', 'deliverable', 'tests', 'review', 'github', 'safety', 'live']);
});

test('검증: 완료 조건이 없거나 테스트가 실패하면 치명(fail)', () => {
  assert.equal(buildChecklist({ card: card({ done_when: '' }), review: { pass: true } }).status, 'fail');
  assert.equal(buildChecklist({ card: card({ test_ok: 0, test_tail: 'boom' }), review: { pass: true } }).status, 'fail');
  assert.equal(buildChecklist({ card: card(), review: { pass: false, reason: '반려' } }).status, 'fail');
});

test('검증: 테스트를 못 돌렸거나 민감 경로면 주의(warn)이지 실패가 아니다', () => {
  const r = buildChecklist({ card: card({ test_ok: null, files: ['worker/index.js'] }), review: { pass: true } });
  assert.equal(r.status, 'warn');
  assert.ok(r.items.find((i) => i.key === 'safety').status === 'warn');
  assert.ok(SENSITIVE_PATHS.includes('worker/index.js'));
});

test('검증 게이트: 검수가 통과해도 치명 실패면 done이 아니라 개발로 되돌린다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  const planJob = await s.claimJob();
  await handleResult(s, planJob, { ok: true, result: { cards: [{ title: '버튼', files: ['a.js'] }] }, usage: {} });
  await approveGoal(s, goal.id);
  const c = (await s.listCards(goal.id))[0];
  await s.updateCard(c.id, { done_when: '' }); // 완료 조건을 지운다 — 검증 실패 케이스
  const devJob = await s.claimJob();
  await handleResult(s, devJob, { ok: true, result: { note: '했어요', sha_after: 'abc' }, usage: {} });
  const testJob = await s.claimJob();
  await handleResult(s, testJob, { ok: true, result: { ok: true, output: 'pass' }, usage: {} });
  const reviewJob = await s.claimJob();
  assert.equal(reviewJob.kind, 'review');
  await handleResult(s, reviewJob, { ok: true, result: { pass: true, reason: '좋아요' }, usage: {} });
  const after = await s.getCard(c.id);
  // failCard는 todo로 되돌린 뒤 advance()가 바로 dev 일을 다시 줄 세운다 — 다시 개발 중이어야 한다
  assert.equal(after.status, 'dev', '검증 실패면 개발로 되돌린다 (dev 일 다시 줄 섬)');
  const active = await s.listActiveJobs();
  assert.ok(active.some((j) => j.kind === 'dev' && j.card_id === c.id), 'dev 일이 다시 대기열에 있어야 한다');
  const notes = await s.listNotes(goal.id, 10);
  assert.ok(notes.some((n) => /검증 실패/.test(n.text)), '검증 실패 메모가 남아야 한다');
});

test('완료되면 3줄 인수인계 메모가 남는다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  const planJob = await s.claimJob();
  await handleResult(s, planJob, { ok: true, result: { cards: [{ title: '버튼', files: ['a.js'] }] }, usage: {} });
  await approveGoal(s, goal.id);
  const c = (await s.listCards(goal.id))[0];
  const devJob = await s.claimJob();
  await handleResult(s, devJob, { ok: true, result: { note: '했어요', sha_after: 'abc' }, usage: {} });
  const testJob = await s.claimJob();
  await handleResult(s, testJob, { ok: true, result: { ok: true, output: 'pass' }, usage: {} });
  const reviewJob = await s.claimJob();
  await handleResult(s, reviewJob, { ok: true, result: { pass: true, reason: '좋아요' }, usage: {} });
  assert.equal((await s.getCard(c.id)).status, 'done');
  const notes = await s.listNotes(goal.id, 10);
  const memo = notes.find((n) => n.text.includes('인수인계'));
  assert.ok(memo, '3줄 메모가 남아야 한다');
  assert.match(memo.text, /한 일:/);
  assert.match(memo.text, /남은 일:/);
  assert.match(memo.text, /주의할 점:/);
});

test('3줄 메모: 한 일·남은 일·주의할 점이 짧게 나온다', () => {
  const note = buildProgressNote({
    goal: { status: 'running' },
    cards: [
      { seq: 1, status: 'done', files: ['a.js'], attempts: 0, test_ok: 1 },
      { seq: 2, status: 'todo', title: '다음 일', files: ['b.js'], attempts: 0 },
      { seq: 3, status: 'blocked', files: [], attempts: 3 },
    ],
  });
  assert.match(note.did, /1\/3장 완료/);
  assert.match(note.left, /카드 2/);
  assert.match(note.careful, /막힌 카드/);
  assert.ok(note.did.length <= 160 && note.left.length <= 160 && note.careful.length <= 160);
  assert.match(progressMarkdown(note), /3줄 인수인계/);
  assert.match(progressNoteText(note), /한 일:/);
});

test('verifyCardForDone: fail이면 ok:false와 이유를 돌려준다', () => {
  assert.equal(verifyCardForDone({ card: card({ done_when: '' }), review: { pass: true } }).ok, false);
  assert.equal(verifyCardForDone({ card: card(), review: { pass: true } }).ok, true);
});
