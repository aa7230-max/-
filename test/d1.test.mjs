/**
 * 실제 D1(workerd, Miniflare)에서 같은 흐름을 돌려 SQL 을 확인한다.
 * miniflare 가 설치돼 있지 않으면 건너뛴다.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { D1Store } from '../worker/store-d1.js';
import { createGoal, approveGoal, handleResult } from '../lib/orchestrator.js';

let Miniflare = null;
let convert = (o) => o;
try {
  const m = await import('miniflare');
  Miniflare = m.Miniflare;
  if (m.convertV4MiniflareOptions) convert = m.convertV4MiniflareOptions; // miniflare 5 는 설정 형식이 바뀜
} catch { /* 없음 */ }

test('D1 저장소로 전체 흐름', { skip: !Miniflare && 'miniflare 없음' }, async () => {
  const mf = new Miniflare(convert({ modules: true, compatibilityDate: '2026-11-01', script: 'export default { fetch() { return new Response("") } }', d1Databases: ['DB'] }));
  try {
    const db = await mf.getD1Database('DB');
    const schema = fs.readFileSync(new URL('../worker/schema.sql', import.meta.url), 'utf8')
      .split(';').map((s) => s.replace(/--.*$/gm, '').trim()).filter(Boolean);
    for (const stmt of schema) await db.prepare(stmt).run();
    const s = new D1Store(db);

    await s.setSetting('k', 'v1');
    await s.setSetting('k', 'v2');
    assert.equal(await s.getSetting('k'), 'v2');

    const goal = await createGoal(s, { title: '목표', repo: 'clover', cardBudget: 50000 });
    let job = await s.claimJob();
    assert.equal(job.kind, 'plan');
    assert.equal(job.payload.repo, 'clover');
    assert.equal(await s.claimJob(), null, '같은 일을 두 번 받지 않음');
    await handleResult(s, job, { ok: true, result: { cards: [{ title: 'a', files: ['x.js', 'y.js'], model: 'haiku' }] }, usage: { input_tokens: 100, output_tokens: 10 } });
    const cards = await s.listCards(goal.id);
    assert.deepEqual(cards[0].files, ['x.js', 'y.js']);
    await approveGoal(s, goal.id);

    job = await s.claimJob();
    assert.equal(job.kind, 'dev');
    await handleResult(s, job, { ok: true, result: { note: 'n', sha_before: 'a1', sha_after: 'b2' }, usage: { input_tokens: 500, output_tokens: 50, cache_read_input_tokens: 9000 } });
    job = await s.claimJob();
    await handleResult(s, job, { ok: true, result: { ok: true, output: 'ok' } });
    job = await s.claimJob();
    assert.equal(job.payload.sha_after, 'b2');
    await handleResult(s, job, { ok: true, result: { pass: true, reason: 'ok' }, usage: { input_tokens: 50 } });
    job = await s.claimJob();
    assert.equal(job.kind, 'record');
    await handleResult(s, job, { ok: true, result: { summary: '끝' }, usage: {} });

    assert.equal((await s.getGoal(goal.id)).status, 'review', '기록이 끝나면 대표 확인 대기');
    const t = await s.ledgerTotals(goal.id);
    assert.equal(t.calls, 4);
    assert.equal(t.cache_read, 9000);
    assert.equal(await s.cardTokens(cards[0].id), 9600); // 개발 500+50+9000(cache_read) + 검수 50
    const notes = await s.listNotes(goal.id);
    assert.equal(notes.at(-1).from_role, 'recorder');
    assert.equal((await s.listGoals()).length, 1);
  } finally {
    await mf.dispose();
  }
});
