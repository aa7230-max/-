import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { MemoryStore } from '../lib/store-memory.js';

const BASE = 'https://office.example';
const SECRET = 'w'.repeat(24);
const TOKEN = 't'.repeat(40);
const CHAT = '123456789';
const BRIDGE = 'b'.repeat(32);

// Telegram Bot API 호출을 가로채 기록한다 (실제 Telegram으로 나가지 않는다).
const calls = [];
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  calls.push({ url: String(url), body: JSON.parse(opts.body) });
  return { ok: true, status: 200, json: async () => ({ ok: true, result: {} }) };
};
test.after(() => { globalThis.fetch = realFetch; });

function env(extra = {}) {
  return {
    __store: new MemoryStore(),
    TELEGRAM_BOT_TOKEN: TOKEN,
    TELEGRAM_WEBHOOK_SECRET: SECRET,
    TELEGRAM_ALLOWED_CHAT_ID: CHAT,
    BRIDGE_TOKEN: BRIDGE,
    ...extra,
  };
}
const msgUpdate = (text, chatId = CHAT) => ({
  update_id: 1,
  message: {
    message_id: 1,
    from: { id: Number(chatId), is_bot: false, first_name: '대표' },
    chat: { id: Number(chatId), type: 'private' },
    date: 1, text,
  },
});
const callbackUpdate = (data, { chatId = CHAT, fromId = CHAT, messageId = 7 } = {}) => ({
  update_id: 2,
  callback_query: {
    id: 'q1',
    from: { id: Number(fromId), is_bot: false, first_name: '대표' },
    message: {
      message_id: messageId,
      chat: { id: Number(chatId), type: 'private' },
      date: 1, text: '최근 일: “버튼 일”\n저장소 clover · 대표 승인 대기',
    },
    data,
  },
});
const postUpdate = (u, headers = {}) => new Request(BASE + '/api/telegram/webhook', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': SECRET, ...headers },
  body: JSON.stringify(u),
});
const byMethod = (m) => calls.filter((c) => c.url.endsWith('/' + m));
const lastCall = (m) => byMethod(m)[byMethod(m).length - 1];

// 목표 하나를 만들고 승인 대기 상태로 만든다. 카드 1장을 넣어 두면 승인 뒤
// 진행 중(running)으로 남는다 (카드가 없으면 바로 기록 단계로 넘어간다).
async function makeAwaitingGoal(e) {
  await worker.fetch(postUpdate(msgUpdate('[clover] 버튼 일')), e);
  const goal = (await e.__store.listGoals(1))[0];
  await e.__store.insertCards(goal.id, [{ title: '카드 1', done_when: '완료되면 된다', files: [], model: 'sonnet', budget: 10000 }]);
  await e.__store.updateGoal(goal.id, { status: 'awaiting_approval' });
  return goal;
}

test('/status는 승인 대기 목표에 ✅ 승인 / ❌ 거절 버튼을 붙인다', async () => {
  const e = env();
  calls.length = 0;
  const goal = await makeAwaitingGoal(e);
  calls.length = 0;
  const res = await worker.fetch(postUpdate(msgUpdate('/status')), e);
  assert.equal(res.status, 200);
  assert.equal(byMethod('sendMessage').length, 1);
  const sent = lastCall('sendMessage').body;
  assert.match(sent.text, /승인하거나 거절/);
  assert.deepEqual(sent.reply_markup, {
    inline_keyboard: [[
      { text: '✅ 승인', callback_data: `ap:${goal.id}` },
      { text: '❌ 거절', callback_data: `rj:${goal.id}` },
    ]],
  });
});

test('일을 맡긴 직후 답장에는 버튼이 없다 (기획 중)', async () => {
  const e = env();
  calls.length = 0;
  await worker.fetch(postUpdate(msgUpdate('[clover] 버튼 없는 일')), e);
  assert.equal(byMethod('sendMessage').length, 1);
  assert.equal(lastCall('sendMessage').body.reply_markup, undefined);
});

test('승인 버튼을 누르면 목표가 진행 중이 되고 버튼이 사라진다', async () => {
  const e = env();
  calls.length = 0;
  const goal = await makeAwaitingGoal(e);
  calls.length = 0;
  const res = await worker.fetch(postUpdate(callbackUpdate(`ap:${goal.id}`)), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.getGoal(goal.id)).status, 'running');
  // 콜백 답장 + 원본 메시지 수정 + 확인 메시지
  assert.equal(byMethod('answerCallbackQuery').length, 1);
  assert.equal(lastCall('answerCallbackQuery').body.callback_query_id, 'q1');
  assert.match(lastCall('answerCallbackQuery').body.text, /승인했어요/);
  assert.equal(byMethod('editMessageText').length, 1);
  const edited = lastCall('editMessageText').body;
  assert.equal(edited.message_id, 7);
  assert.match(edited.text, /진행 중/);
  assert.deepEqual(edited.reply_markup, { inline_keyboard: [] });
  assert.equal(byMethod('sendMessage').length, 1);
  assert.match(lastCall('sendMessage').body.text, /승인했어요. 브릿지가/);
});

test('거절 버튼을 누르면 목표가 거절된다', async () => {
  const e = env();
  calls.length = 0;
  const goal = await makeAwaitingGoal(e);
  calls.length = 0;
  const res = await worker.fetch(postUpdate(callbackUpdate(`rj:${goal.id}`)), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.getGoal(goal.id)).status, 'rejected');
  assert.match(lastCall('answerCallbackQuery').body.text, /거절했어요/);
  assert.match(lastCall('editMessageText').body.text, /거절됨/);
  assert.match(lastCall('sendMessage').body.text, /거절했어요/);
});

test('이미 처리된 목표를 다시 누르면 이미 처리됐다고 답한다', async () => {
  const e = env();
  calls.length = 0;
  const goal = await makeAwaitingGoal(e);
  await worker.fetch(postUpdate(callbackUpdate(`ap:${goal.id}`)), e);
  calls.length = 0;
  const res = await worker.fetch(postUpdate(callbackUpdate(`ap:${goal.id}`)), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.getGoal(goal.id)).status, 'running');
  assert.equal(byMethod('answerCallbackQuery').length, 1);
  assert.match(lastCall('answerCallbackQuery').body.text, /이미 처리된 일이에요/);
  assert.match(lastCall('editMessageText').body.text, /진행 중/);
  assert.deepEqual(lastCall('editMessageText').body.reply_markup, { inline_keyboard: [] });
  assert.equal(byMethod('sendMessage').length, 0, '이미 처리됐으면 확인 메시지는 없다');
});

test('허용되지 않은 채팅의 콜백은 조용히 무시한다 (200, 상태 변화 없음)', async () => {
  const e = env();
  calls.length = 0;
  const goal = await makeAwaitingGoal(e);
  calls.length = 0;
  const res = await worker.fetch(postUpdate(callbackUpdate(`ap:${goal.id}`, { chatId: '987654321', fromId: '987654321' })), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.getGoal(goal.id)).status, 'awaiting_approval');
  assert.equal(calls.length, 0);
});

test('비밀 헤더가 틀리면 콜백은 401, 상태 변화 없음', async () => {
  const e = env();
  calls.length = 0;
  const goal = await makeAwaitingGoal(e);
  calls.length = 0;
  const res = await worker.fetch(postUpdate(callbackUpdate(`ap:${goal.id}`), { 'x-telegram-bot-api-secret-token': 'x'.repeat(24) }), e);
  assert.equal(res.status, 401);
  assert.equal((await e.__store.getGoal(goal.id)).status, 'awaiting_approval');
  assert.equal(calls.length, 0);
});

test('모르는 콜백 데이터는 조용히 무시한다', async () => {
  const e = env();
  calls.length = 0;
  const goal = await makeAwaitingGoal(e);
  calls.length = 0;
  const res = await worker.fetch(postUpdate(callbackUpdate('hello')), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.getGoal(goal.id)).status, 'awaiting_approval');
  assert.equal(calls.length, 0);
});

test('기획 결과가 나오면 텔레그램에 버튼 달린 승인 알림이 간다', async () => {
  const e = env();
  calls.length = 0;
  await worker.fetch(postUpdate(msgUpdate('[clover] 알림 볼 일')), e);
  const goal = (await e.__store.listGoals(1))[0];
  const job = await e.__store.claimJob();
  assert.equal(job.kind, 'plan');
  calls.length = 0;
  const res = await worker.fetch(new Request(BASE + '/api/bridge/result', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${BRIDGE}` },
    body: JSON.stringify({
      jobId: job.id, ok: true,
      result: { cards: [{ title: '카드 1', done_when: '완료되면 된다', files: [] }], note: '카드 1장' },
    }),
  }), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.getGoal(goal.id)).status, 'awaiting_approval');
  assert.equal(byMethod('sendMessage').length, 1);
  const sent = lastCall('sendMessage').body;
  assert.equal(sent.chat_id, CHAT);
  assert.match(sent.text, /계획이 나왔어요/);
  assert.deepEqual(sent.reply_markup, {
    inline_keyboard: [[
      { text: '✅ 승인', callback_data: `ap:${goal.id}` },
      { text: '❌ 거절', callback_data: `rj:${goal.id}` },
    ]],
  });
});

test('기획이 실패하면 승인 알림이 가지 않는다', async () => {
  const e = env();
  calls.length = 0;
  await worker.fetch(postUpdate(msgUpdate('[clover] 실패할 일')), e);
  const job = await e.__store.claimJob();
  calls.length = 0;
  const res = await worker.fetch(new Request(BASE + '/api/bridge/result', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${BRIDGE}` },
    body: JSON.stringify({ jobId: job.id, ok: false, error: '기획 오류' }),
  }), e);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
});
