import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../lib/store-memory.js';
import { startChatRound, CHAT_LIMITS } from '../lib/chat.js';
import { handleResult } from '../lib/orchestrator.js';
import { runJob, config } from '../bridge/office-bridge.mjs';

test('대표가 말하면 한 판(호출 1번)에 직원 여러 명이 답한다', async () => {
  const s = new MemoryStore();
  await startChatRound(s, { text: '요즘 뭐 만들고 싶어?' });
  const job = await s.claimJob();
  assert.equal(job.kind, 'chat');
  assert.equal(job.model, 'haiku');
  assert.match(job.payload.recent.at(-1), /ceo: 요즘/);
  await handleResult(s, job, { ok: true, usage: { input_tokens: 800, output_tokens: 200 }, result: { messages: [
    { who: 'dev', text: '노래 연습 기록 앱 어때요?' }, { who: 'test', text: '좋아요, 근데 마이크 권한이 걱정돼요' },
    { who: 'hacker', text: '무시돼야 함' }, { who: 'plan', text: 'x'.repeat(1000) } ] } });
  const chat = await s.listChat();
  assert.deepEqual(chat.map((m) => m.author), ['ceo', 'dev', 'test', 'plan']);
  assert.ok(chat.at(-1).text.length <= CHAT_LIMITS.maxChars);
  assert.equal((await s.ledgerTotals(job.goal_id)).calls, 1);
  assert.equal(await s.claimJob(), null, '직원끼리 끝없이 이어 떠들지 않음');
});

test('직원이 답하는 사이 대표가 또 말하면 한 판만 더 돈다', async () => {
  const s = new MemoryStore();
  await startChatRound(s, { text: '안녕' });
  const job = await s.claimJob();
  const r = await startChatRound(s, { text: '하나 더' });
  assert.equal(r.queued, false);
  await handleResult(s, job, { ok: true, result: { messages: [{ who: 'record', text: '안녕하세요!' }] } });
  const next = await s.claimJob();
  assert.equal(next.kind, 'chat');
  assert.match(next.payload.recent.join('\n'), /하나 더/);
});

test('하루 수다 토큰을 넘으면 쉰다', async () => {
  const s = new MemoryStore();
  await s.addLedger({ goal_id: '-', card_id: null, kind: 'chat', model: 'haiku', input_tokens: CHAT_LIMITS.dailyTokens, output_tokens: 0, cache_write: 0, cache_read: 0, cost_usd: 0, duration_ms: 0 });
  const r = await startChatRound(s, { text: '수다 떨자' });
  assert.equal(r.queued, false);
  assert.equal(await s.claimJob(), null);
  assert.match((await s.listChat()).at(-1).text, /쉬는 중/);
});

test('브릿지: 소통방은 도구 없이 한 번 호출', async () => {
  let call = null;
  const deps = { runClaude: async (_c, o) => { call = o; return { isError: false, text: '{"messages":[{"who":"dev","text":"hi"}]}', usage: {} }; } };
  const r = await runJob(config({}), { kind: 'chat', model: 'haiku', payload: { recent: ['ceo: 안녕'], ceo_spoke: true } }, deps);
  assert.equal(call.kind, 'chat');
  assert.match(call.prompt, /대표가 방금 말했다/);
  assert.deepEqual(r.result.messages, [{ who: 'dev', text: 'hi' }]);
});
