import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../lib/store-memory.js';
import { createGoal, approveGoal, stopGoal, resumeGoal, handleResult, normalizePlan } from '../lib/orchestrator.js';

const usage = (n = 1000) => ({ input_tokens: n, output_tokens: 100, cache_creation_input_tokens: 0, cache_read_input_tokens: 5000, total_cost_usd: 0.01 });

async function finish(store, kind, report) {
  const job = await store.claimJob();
  assert.equal(job.kind, kind, `다음 일은 ${kind} 이어야 함 (실제 ${job.kind})`);
  await handleResult(store, job, report);
  return job;
}

const plan = { note: '두 장', cards: [
  { title: '버튼 고치기', done_when: '버튼이 보인다', files: ['a.js'], model: 'haiku' },
  { title: '문서', done_when: 'README 갱신', files: ['README.md', '../etc/passwd', '/abs'], model: 'weird' },
] };

test('목표 → 기획 → 승인 → 카드별 개발·시험·검수 → 기록 → 완료', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: '버튼 버그', repo: 'clover' });
  await finish(s, 'plan', { ok: true, result: plan, usage: usage() });
  assert.equal((await s.getGoal(goal.id)).status, 'awaiting_approval');
  const cards = await s.listCards(goal.id);
  assert.equal(cards.length, 2);
  assert.deepEqual(cards[1].files, ['README.md'], '위험한 경로는 걸러짐');
  assert.equal(cards[1].model, 'sonnet', '모르는 모델은 기본값');
  assert.equal(await s.claimJob(), null, '승인 전에는 개발이 시작되지 않음');

  await approveGoal(s, goal.id);
  for (let i = 0; i < 2; i++) {
    await finish(s, 'dev', { ok: true, result: { note: `메모${i}`, sha_before: 'a', sha_after: 'b' }, usage: usage() });
    await finish(s, 'test', { ok: true, result: { ok: true, output: 'pass' } });
    const review = await s.claimJob();
    assert.equal(review.kind, 'review');
    assert.equal(review.model, 'haiku');
    assert.equal(review.payload.test.ok, true);
    await handleResult(s, review, { ok: true, result: { pass: true, reason: '좋음' }, usage: usage(300) });
  }
  const rec = await finish(s, 'record', { ok: true, result: { summary: '끝' }, usage: usage(200) });
  assert.ok(rec.payload.notes.some((n) => n.includes('메모0')));
  assert.equal((await s.getGoal(goal.id)).status, 'done');
  const t = await s.ledgerTotals(goal.id);
  assert.equal(t.calls, 6, '기획1 + 개발2 + 검수2 + 기록1 (시험은 모델 호출 아님)');
  assert.equal(t.cache_read, 30000);
});

test('개발 직원은 앞 사람 메모만 받는다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await finish(s, 'plan', { ok: true, result: plan, usage: usage() });
  await approveGoal(s, goal.id);
  await finish(s, 'dev', { ok: true, result: { note: '첫 카드 끝, b.js 남음' }, usage: usage() });
  await finish(s, 'test', { ok: true, result: { skipped: true } });
  await finish(s, 'review', { ok: true, result: { pass: true, reason: 'ok' }, usage: usage() });
  const dev2 = await s.claimJob();
  assert.equal(dev2.kind, 'dev');
  assert.match(dev2.payload.previous_note, /통과|첫 카드/);
  assert.equal(dev2.payload.card.seq, 2);
});

test('반려 2번이면 모델을 올리고, 3번이면 멈춘다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await finish(s, 'plan', { ok: true, result: plan, usage: usage() });
  await approveGoal(s, goal.id);
  const models = [];
  for (let i = 0; i < 3; i++) {
    const dev = await finish(s, 'dev', { ok: true, result: { note: 'n' }, usage: usage() });
    models.push(dev.model);
    await finish(s, 'test', { ok: true, result: { ok: false, output: 'FAIL x' } });
    await finish(s, 'review', { ok: true, result: { pass: true, reason: 'ok' }, usage: usage() });
  }
  assert.deepEqual(models, ['haiku', 'haiku', 'sonnet'], '테스트 실패는 검수가 통과라 해도 반려');
  const [c1] = await s.listCards(goal.id);
  assert.equal(c1.status, 'blocked');
  assert.match(c1.feedback, /테스트 실패/);
  assert.equal((await s.getGoal(goal.id)).status, 'paused');
  assert.equal(await s.claimJob(), null);

  await resumeGoal(s, goal.id);
  const again = await s.claimJob();
  assert.equal(again.kind, 'dev');
  assert.match(again.payload.feedback, /테스트 실패/, '반려 이유가 다음 시도에 전달됨');
});

test('카드 예산을 넘으면 그 자리에서 멈춘다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r', cardBudget: 10000 });
  await finish(s, 'plan', { ok: true, result: plan, usage: usage() });
  await approveGoal(s, goal.id);
  await finish(s, 'dev', { ok: true, result: { note: 'n' }, usage: usage(20000) });
  assert.equal((await s.listCards(goal.id))[0].status, 'blocked');
  assert.equal((await s.getGoal(goal.id)).status, 'paused');
  assert.equal(await s.claimJob(), null);
});

test('중단하면 대기 중인 일이 취소된다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await stopGoal(s, goal.id);
  assert.equal(await s.claimJob(), null);
});

test('잘못된 입력과 기획 결과는 거부', async () => {
  const s = new MemoryStore();
  await assert.rejects(createGoal(s, { title: '', repo: 'r' }), /목표/);
  await assert.rejects(createGoal(s, { title: 'x', repo: '../etc' }), /저장소/);
  assert.throws(() => normalizePlan({ cards: [] }, 1000), /카드가 없/);
  assert.equal(normalizePlan({ cards: Array.from({ length: 20 }, (_, i) => ({ title: `t${i}`, files: ['a', 'b', 'c', 'd', 'e'] })) }, 1000).length, 8);
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await finish(s, 'plan', { ok: true, result: { nonsense: 1 }, usage: usage() });
  assert.equal((await s.getGoal(goal.id)).status, 'failed');
});
