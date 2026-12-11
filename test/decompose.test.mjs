import test from 'node:test';
import assert from 'node:assert/strict';
import { splitPlanCards, splitDevCard, splittable, estimateTokens } from '../lib/decompose.js';
import { tokenMeter, tokenMeterText } from '../lib/token-meter.js';
import { MemoryStore } from '../lib/store-memory.js';
import { createGoal, splitCard, normalizePlan } from '../lib/orchestrator.js';

test('기획 쪼개기: 파일 5개 카드는 2개씩 3장으로, 전체 12장까지', () => {
  const out = splitPlanCards([
    { title: '큰 일', done_when: '된다', files: ['a', 'b', 'c', 'd', 'e'], model: 'sonnet', budget: 200000 },
    { title: '작은 일', done_when: '된다', files: ['x.js'], model: 'haiku', budget: 100000 },
  ]);
  assert.equal(out.length, 4);
  assert.deepEqual(out[0].files, ['a', 'b']);
  assert.deepEqual(out[2].files, ['e']);
  assert.match(out[0].title, /\(1\/3\)/);
  assert.equal(out[3].title, '작은 일', '작은 카드는 그대로');
  assert.ok(out.every((c) => c.files.length <= 2));
});

test('기획 쪼개기: 20장이 들어오면 앞 12장만', () => {
  const many = Array.from({ length: 20 }, (_, i) => ({ title: `t${i}`, done_when: '된다', files: ['a.js'], model: 'haiku', budget: 1000 }));
  assert.equal(splitPlanCards(many).length, 12);
});

test('dev 카드 쪼개기: 파일 3개 이상만 쪼갠다', () => {
  assert.equal(splittable({ files: ['a.js', 'b.js'] }), false, '파일 2개는 이미 작다');
  assert.equal(splittable({ files: ['a.js', 'b.js', 'c.js'] }), true);
  assert.equal(splitDevCard({ title: '버튼', done_when: '된다', files: ['a.js'], model: 'haiku', budget: 200000 }), null, '예산이 커도 파일이 적으면 안 쪼갠다');
  const pieces = splitDevCard({ title: '홈 화면', done_when: '된다', files: ['a.js', 'b.js', 'c.js', 'd.js'], model: 'sonnet', budget: 200000 });
  assert.equal(pieces.length, 2);
  assert.equal(pieces[0].budget, 100000, '예산도 나눈다');
});

test('normalizePlan: 파일 많은 기획 결과는 서버에서 자동으로 쪼갠다', () => {
  const cards = normalizePlan({ cards: [{ title: '큰 일', files: ['a', 'b', 'c', 'd'], model: 'sonnet' }] }, 200000);
  assert.equal(cards.length, 2);
  assert.ok(cards.every((c) => c.files.length <= 2));
});

test('splitCard: 큰 카드를 쪼개면 원래 자리에 첫 조각, 뒤에 나머지가 붙는다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await s.insertCards(goal.id, [
    { title: '큰 카드', done_when: '된다', files: ['a.js', 'b.js', 'c.js', 'd.js'], model: 'sonnet', budget: 200000 },
    { title: '다음 카드', done_when: '된다', files: ['e.js'], model: 'haiku', budget: 100000 },
  ]);
  const cards = await s.listCards(goal.id);
  const r = await splitCard(s, cards[0].id);
  assert.equal(r.pieces, 2);
  const after = await s.listCards(goal.id);
  assert.equal(after.length, 3);
  assert.deepEqual(after.map((c) => c.seq), [1, 2, 3]);
  assert.deepEqual(after[0].files, ['a.js', 'b.js']);
  assert.deepEqual(after[1].files, ['c.js', 'd.js']);
  assert.equal(after[2].title, '다음 카드', '뒤 카드는 순서가 밀린다');
  assert.equal(after[0].status, 'todo');
});

test('splitCard: 이미 작은 카드는 null', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await s.insertCards(goal.id, [{ title: '작은 카드', done_when: '된다', files: ['a.js'], model: 'haiku', budget: 100000 }]);
  const cards = await s.listCards(goal.id);
  assert.equal(await splitCard(s, cards[0].id), null);
});

test('토큰 추정치: 카드당 기본 + 파일당 가산', () => {
  const e = estimateTokens([{ files: ['a.js'] }, { files: ['a.js', 'b.js'] }]);
  assert.equal(e.total, (8000 + 4000) + (8000 + 8000));
  assert.equal(e.avgPerCard, 14000);
});

test('토큰 미터: 장부 합계·카드당 평균·수다 사용량을 작게 보여준다', () => {
  const m = tokenMeter({
    goalTotals: { calls: 3, input_tokens: 10000, output_tokens: 2000, cache_write: 0, cache_read: 3000, cost_usd: 0 },
    allTotals: { calls: 5, input_tokens: 20000, output_tokens: 4000, cache_write: 0, cache_read: 6000, cost_usd: 0 },
    cards: [{ status: 'done' }, { status: 'done' }, { status: 'todo' }],
    chatBudget: { used: 120000, limit: 150000 },
  });
  assert.equal(m.goalUsed, 15000);
  assert.equal(m.allUsed, 30000);
  assert.equal(m.avgPerCard, 7500, '완료 카드 2장으로 나눈다');
  assert.equal(m.chatPct, 80);
  assert.match(tokenMeterText(m), /카드당 평균/);
  assert.match(tokenMeterText(m), /오늘 수다/);
  // 카드당 평균이 크면 쪼개기 힌트
  const big = tokenMeter({ goalTotals: { calls: 1, input_tokens: 120000, output_tokens: 0, cache_write: 0, cache_read: 0 }, cards: [{ status: 'done' }] });
  assert.match(big.hint, /쪼개/);
});
