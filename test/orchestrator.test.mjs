import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../lib/store-memory.js';
import {
  createGoal, approveGoal, stopGoal, resumeGoal, handleResult, normalizePlan,
  likeGoal, redoGoal, rejectGoal, answerModel, getReport, loadManual, submitInterview, loungeSay, loungeLog, listIdeas, requestTidy, CHAT_DAILY_LIMIT, prepareJob,
} from '../lib/orchestrator.js';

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
  const rec = await finish(s, 'record', { ok: true, result: { summary: '끝', changed: '버튼이 보임', how_to_check: '1. 앱 열기', manual_ok: '지킴' }, usage: usage(200) });
  assert.ok(rec.payload.notes.some((n) => n.includes('메모0')));
  assert.equal((await s.getGoal(goal.id)).status, 'review', '기록이 끝나면 대표석으로');
  const rep = await getReport(s, goal.id);
  assert.equal(rep.how_to_check, '1. 앱 열기');
  assert.equal(rep.branch, `office/${goal.id}`);
  await likeGoal(s, goal.id);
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

test('반려 2번이면 큰 모델을 허락받고 쓰고, 3번이면 멈춘다', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await finish(s, 'plan', { ok: true, result: plan, usage: usage() });
  await approveGoal(s, goal.id);
  const models = [];
  for (let i = 0; i < 3; i++) {
    if (i === 2) {
      const [c] = await s.listCards(goal.id);
      assert.equal(c.status, 'ask_model', '두 번 막히면 먼저 묻는다');
      assert.equal((await s.getGoal(goal.id)).status, 'asking');
      assert.equal(await s.claimJob(), null, '허락 전에는 아무것도 안 돈다');
      await answerModel(s, c.id, true);
    }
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

test('큰 모델을 거절하면 같은 모델로 한 번 더', async () => {
  const s = new MemoryStore();
  const goal = await createGoal(s, { title: 'x', repo: 'r' });
  await finish(s, 'plan', { ok: true, result: plan, usage: usage() });
  await approveGoal(s, goal.id);
  for (let i = 0; i < 2; i++) {
    await finish(s, 'dev', { ok: true, result: { note: 'n' }, usage: usage() });
    await finish(s, 'test', { ok: true, result: { skipped: true } });
    await finish(s, 'review', { ok: true, result: { pass: false, reason: 'a.js:3 틀림' }, usage: usage() });
  }
  const [c] = await s.listCards(goal.id);
  await answerModel(s, c.id, false);
  const dev = await s.claimJob();
  assert.equal(dev.model, 'haiku');
});

async function toReview(s, title = '버튼') {
  const goal = await createGoal(s, { title, repo: 'r' });
  await finish(s, 'plan', { ok: true, result: { cards: [plan.cards[0]] }, usage: usage() });
  await approveGoal(s, goal.id);
  await finish(s, 'dev', { ok: true, result: { note: 'n' }, usage: usage() });
  await finish(s, 'test', { ok: true, result: { skipped: true } });
  await finish(s, 'review', { ok: true, result: { pass: true, reason: 'ok' }, usage: usage() });
  await finish(s, 'record', { ok: true, result: { summary: '끝' }, usage: usage() });
  return goal;
}

test('[다시]: 이유가 매뉴얼로 가고, 반영 카드가 붙어 다시 돈다', async () => {
  const s = new MemoryStore();
  const goal = await toReview(s);
  await assert.rejects(redoGoal(s, goal.id, ''), /이유/);
  await redoGoal(s, goal.id, '아이 화면에 무서운 말 쓰지 마');
  const lesson = await s.claimJob();
  assert.equal(lesson.kind, 'lesson');
  assert.equal(lesson.model, 'haiku');
  assert.match(lesson.payload.index, /\[developer\]/, '지금 매뉴얼 목록을 함께 보낸다');
  await handleResult(s, lesson, { ok: true, result: { layer: 'company', rule: '아이 화면에 무서운 말을 쓰지 않는다', conflicts_with: '' }, usage: usage(100) });
  const m = await loadManual(s);
  assert.equal(m.company[0].text, '아이 화면에 무서운 말을 쓰지 않는다');

  const dev = await prepareJob(s, await s.claimJob());
  assert.equal(dev.kind, 'dev');
  assert.equal(dev.payload.card.seq, 2);
  assert.match(dev.payload.manual, /① 안전 규칙[\s\S]*② 전사 매뉴얼[\s\S]*무서운 말/, '다음 일부터 매뉴얼이 실린다');
  assert.equal((await s.getGoal(goal.id)).status, 'running');
});

test('같은 말 두 번이면 ★, 이번 일에만 해당하면 매뉴얼에 안 넣음, 부딪히면 대표가 고름', async () => {
  const s = new MemoryStore();
  const lesson = async (result) => {
    await loungeSay(s, '앞으로 버튼은 크게 해 줘');
    await handleResult(s, await s.claimJob(), { ok: true, result, usage: usage(50) });
  };
  await lesson({ layer: 'role', role: 'developer', rule: '버튼은 크게 만든다' });
  await lesson({ layer: 'role', role: 'developer', rule: '버튼은 크게 만든다.' });
  let m = await loadManual(s);
  const line = m.roles.developer.find((l) => l.text.startsWith('버튼은 크게'));
  assert.equal(line.stars, 2);
  await lesson({ layer: 'none', rule: '이 버튼만 왼쪽으로' });
  m = await loadManual(s);
  assert.ok(!JSON.stringify(m).includes('왼쪽으로'));
  await lesson({ layer: 'role', role: 'developer', rule: '버튼은 작게 만든다', conflicts_with: line.id });
  m = await loadManual(s);
  assert.equal(m.conflicts.length, 1);
  assert.ok((await loungeLog(s)).some((l) => l.who === 'secretary' && l.text.includes('부딪혀')));
});

test('[거절]은 목표를 닫고 이유를 매뉴얼로 보낸다', async () => {
  const s = new MemoryStore();
  const goal = await toReview(s);
  await rejectGoal(s, goal.id, '이런 기능은 필요 없어');
  assert.equal((await s.getGoal(goal.id)).status, 'rejected');
  assert.equal((await s.claimJob()).kind, 'lesson');
});

test('인터뷰는 0토큰: 전사 매뉴얼과 직원 구성 제안(아이 앱이면 아이 안전 검사)', async () => {
  const s = new MemoryStore();
  const p = await submitInterview(s, { users: '초등학생 아이들', never1: '광고 넣기', never2: '개인정보 저장' });
  assert.match(p.why, /아이 안전/);
  const m = await loadManual(s);
  assert.equal(m.company.length, 3);
  assert.ok(m.roles.reviewer.some((l) => l.text.includes('아이 화면')));
  assert.equal(await s.claimJob(), null, '모델 호출 없음');
});

test('휴게실: 수다는 Haiku, 하루 한도, 아이디어는 카드로', async () => {
  const s = new MemoryStore();
  await loungeSay(s, '오늘 뭐 재밌는 거 없어?');
  const chat = await s.claimJob();
  assert.equal(chat.kind, 'chat');
  assert.equal(chat.model, 'haiku');
  await handleResult(s, chat, { ok: true, result: { reply: '날씨 알림 기능 어때요?', idea: '아침 날씨 알림' }, usage: usage(80) });
  assert.equal((await listIdeas(s))[0].text, '아침 날씨 알림');
  assert.ok((await s.ledgerTotals(null)).calls === 1, '수다도 장부에 남는다');
  for (let i = 1; i < CHAT_DAILY_LIMIT; i++) { await loungeSay(s, 'ㅎㅎ'); await s.claimJob(); }
  const r = await loungeSay(s, '하나 더');
  assert.equal(r.limited, true);
  assert.equal(await s.claimJob(), null);
});

test('[정리하기]: 제안을 받아 하나씩 반영', async () => {
  const s = new MemoryStore();
  const { applyTidy } = await import('../lib/manual.js');
  await requestTidy(s);
  const job = await s.claimJob();
  assert.equal(job.kind, 'tidy');
  const m0 = await loadManual(s);
  const [a, b] = m0.roles.developer;
  await handleResult(s, job, { ok: true, result: { suggestions: [{ action: 'merge', ids: [a.id, b.id], text: '합친 줄', why: '비슷' }, { action: 'explode' }] }, usage: usage(60) });
  const m = await loadManual(s);
  assert.equal(m.tidy.suggestions.length, 1, '모르는 제안은 버림');
  applyTidy(m, 0);
  assert.deepEqual(m.roles.developer.map((l) => l.text), ['합친 줄']);
  assert.throws(() => applyTidy(m, 0), /없는 제안/);
});
