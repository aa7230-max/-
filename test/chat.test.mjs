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

test('한가하고 맥이 켜져 있으면 20분마다 아이디어 회의 한 판, 밤·꺼짐·일 중엔 안 함', async () => {
  const { maybeAutoChat, setAutoChat, AUTO_CHAT } = await import('../lib/chat.js');
  const noon = Date.UTC(2026, 11, 9, 3, 0); // 한국 낮 12시
  const night = Date.UTC(2026, 11, 9, 17, 0); // 한국 새벽 2시
  const s = new MemoryStore();
  assert.equal(await maybeAutoChat(s, { now: night }), false, '밤엔 쉼');
  assert.equal(await maybeAutoChat(s, { now: noon }), true);
  const job = await s.claimJob();
  assert.equal(job.kind, 'chat');
  assert.equal(job.payload.meeting, true);
  await handleResult(s, job, { ok: true, result: { messages: [{ who: 'plan', text: '칭찬 스티커 어때요?' }], idea: { by: 'plan', title: '할 일 다 하면 칭찬 스티커 붙이기' } } });
  assert.deepEqual((await s.listIdeas()).map((m) => m.text), ['할 일 다 하면 칭찬 스티커 붙이기']);
  assert.equal(await maybeAutoChat(s, { now: noon + 60e3 }), false, '20분 안에는 다시 안 함');
  await s.enqueueJob({ goal_id: 'g_x', kind: 'plan', payload: {} });
  assert.equal(await maybeAutoChat(s, { now: noon + AUTO_CHAT.gapMs + 1 }), false, '다른 일이 있으면 안 함');
  const s2 = new MemoryStore();
  await setAutoChat(s2, false);
  assert.equal(await maybeAutoChat(s2, { now: noon }), false, '끄면 안 함');
});

test('같은 아이디어는 칠판에 두 번 붙지 않고, 모르는 직원 이름은 무시', async () => {
  const s = new MemoryStore();
  const { saveChatReplies } = await import('../lib/chat.js');
  await saveChatReplies(s, { messages: [], idea: { by: 'dev', title: '다크 모드' } });
  await saveChatReplies(s, { messages: [], idea: { by: 'dev', title: '다크 모드' } });
  await saveChatReplies(s, { messages: [], idea: { by: 'boss', title: '해킹' } });
  assert.equal((await s.listIdeas()).length, 1);
});

test('진행 현황판: 단계·담당·진척률', async () => {
  const { goalPipeline } = await import('../lib/pipeline.js');
  const g = { id: 'g1', title: 't', status: 'running' };
  const cards = [{ seq: 1, title: 'a', status: 'done' }, { seq: 2, title: 'b', status: 'test' }, { seq: 3, title: 'c', status: 'todo' }];
  const p = goalPipeline(g, cards, [{ goal_id: 'g1', kind: 'test', status: 'claimed', claimed_at: 1 }]);
  assert.equal(p.stage, 'test');
  assert.equal(p.owner, '테오');
  assert.equal(p.card.seq, 2);
  assert.ok(p.pct > 12 && p.pct < 85);
  assert.equal(p.job.kind, 'test');
  assert.equal(goalPipeline({ ...g, status: 'awaiting_approval' }, cards).owner, '대표');
  assert.equal(goalPipeline({ ...g, status: 'done' }, cards).pct, 100);
  assert.equal(goalPipeline({ ...g, status: 'paused' }, cards).stuck, true);
});

test('주제 회의·📌 붙이기·업데이트 모드(새 일 안 줌)·멈춘 일 다시 줄 세우기', async () => {
  const { pinIdea, setHold, isHeld, requeueIfBridgeGone } = await import('../lib/chat.js');
  const { chatPrompt } = await import('../lib/prompts.js');
  const s = new MemoryStore();
  await startChatRound(s, { topic: '아이들 숙제 앱' });
  const job = await s.claimJob();
  assert.equal(job.payload.topic, '아이들 숙제 앱');
  assert.match(chatPrompt(job.payload), /주제: 아이들 숙제 앱/);
  assert.deepEqual(await pinIdea(s, { text: '숙제 끝나면 별 주기', by: 'dev' }), { ok: true });
  assert.deepEqual(await pinIdea(s, { text: '숙제 끝나면 별 주기', by: 'dev' }), { dup: true });
  assert.equal((await s.listIdeas())[0].author, 'idea:dev');
  await setHold(s, true);
  assert.equal(await isHeld(s), true);
  await setHold(s, false);
  assert.equal(await isHeld(s), false);
  assert.equal(await requeueIfBridgeGone(s), 1, '브릿지가 안 보이면 잡힌 일을 되돌림');
  assert.equal((await s.claimJob()).id, job.id);
});
