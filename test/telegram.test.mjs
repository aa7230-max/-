import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { MemoryStore } from '../lib/store-memory.js';

const BASE = 'https://office.example';
const SECRET = 'w'.repeat(24);
const TOKEN = 't'.repeat(40);
const CHAT = '123456789';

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
    ...extra,
  };
}
const update = (text, chatId = CHAT) => ({
  update_id: 1,
  message: {
    message_id: 1,
    from: { id: Number(chatId), is_bot: false, first_name: '대표' },
    chat: { id: Number(chatId), type: 'private' },
    date: 1, text,
  },
});
const postUpdate = (u, headers = {}) => new Request(BASE + '/api/telegram/webhook', {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-telegram-bot-api-secret-token': SECRET, ...headers },
  body: JSON.stringify(u),
});
const lastReply = () => calls[calls.length - 1].body.text;

test('일반 메시지: [저장소]를 붙이면 목표가 되고 답장이 간다', async () => {
  const e = env();
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('[clover] 버튼 색을 파랗게 바꿔줘')), e);
  assert.equal(res.status, 200);
  const goals = await e.__store.listGoals(1);
  assert.equal(goals.length, 1);
  assert.equal(goals[0].title, '버튼 색을 파랗게 바꿔줘');
  assert.equal(goals[0].repo, 'clover');
  assert.equal(goals[0].status, 'planning');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.chat_id, Number(CHAT));
  assert.match(lastReply(), /일 맡겼어요/);
  assert.match(lastReply(), /clover/);
});

test('저장소를 안 붙이면 최근 목표의 저장소를 쓴다', async () => {
  const e = env();
  calls.length = 0;
  await worker.fetch(postUpdate(update('[clover] 첫 번째 일')), e);
  await worker.fetch(postUpdate(update('두 번째 일')), e);
  const goals = await e.__store.listGoals(2);
  assert.equal(goals.length, 2);
  assert.equal(goals[0].repo, 'clover');
  assert.equal(goals[0].title, '두 번째 일');
  assert.equal(calls.length, 2);
});

test('저장소를 알 수 없으면 물어보고 목표를 만들지 않는다', async () => {
  const e = env();
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('저장소 모르는 일')), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.listGoals(1)).length, 0);
  assert.equal(calls.length, 1);
  assert.match(lastReply(), /저장소를 정해 주세요/);
});

test('비밀 헤더가 틀리면 401, 목표도 답장도 없다', async () => {
  const e = env();
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('[clover] 비밀 틀린 일'), { 'x-telegram-bot-api-secret-token': 'x'.repeat(24) }), e);
  assert.equal(res.status, 401);
  assert.equal((await e.__store.listGoals(1)).length, 0);
  assert.equal(calls.length, 0);
});

test('웹훅 비밀이 서버에 없으면 401 (fail closed)', async () => {
  const e = env({ TELEGRAM_WEBHOOK_SECRET: undefined });
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('[clover] 일')), e);
  assert.equal(res.status, 401);
  assert.equal(calls.length, 0);
});

test('봇 토큰이 없으면 500, 답장 시도 없음 (fail closed)', async () => {
  const e = env({ TELEGRAM_BOT_TOKEN: undefined });
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('[clover] 일')), e);
  assert.equal(res.status, 500);
  assert.equal(calls.length, 0);
});

test('허용 채팅이 정해지지 않았으면 전부 거부한다', async () => {
  const e = env({ TELEGRAM_ALLOWED_CHAT_ID: undefined });
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('[clover] 일')), e);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: false, error: '허용된 채팅이 아직 정해지지 않았습니다' });
  assert.equal((await e.__store.listGoals(1)).length, 0);
  assert.equal(calls.length, 0);
});

test('허용되지 않은 채팅은 조용히 무시한다 (200, 답장 없음)', async () => {
  const e = env();
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('[clover] 남의 일', '987654321')), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.listGoals(1)).length, 0);
  assert.equal(calls.length, 0);
});

test('/start는 도움말 답장, 목표는 만들지 않는다', async () => {
  const e = env();
  calls.length = 0;
  const res = await worker.fetch(postUpdate(update('/start')), e);
  assert.equal(res.status, 200);
  assert.equal((await e.__store.listGoals(1)).length, 0);
  assert.equal(calls.length, 1);
  assert.match(lastReply(), /클로드 오피스 봇/);
});

test('/status는 최근 목표 상태를 알려준다', async () => {
  const e = env();
  calls.length = 0;
  await worker.fetch(postUpdate(update('[clover] 상태 볼 일')), e);
  await worker.fetch(postUpdate(update('/status')), e);
  assert.equal(calls.length, 2);
  assert.match(lastReply(), /상태 볼 일/);
  assert.match(lastReply(), /기획 중/);
  assert.match(lastReply(), /clover/);
});

test('메시지가 아닌 업데이트는 무시한다', async () => {
  const e = env();
  calls.length = 0;
  const res = await worker.fetch(postUpdate({ update_id: 2, callback_query: { id: 'q1', data: 'x' } }), e);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 0);
});

test('웹훅 GET은 405', async () => {
  const e = env();
  const res = await worker.fetch(new Request(BASE + '/api/telegram/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': SECRET },
  }), e);
  assert.equal(res.status, 405);
});

test('속도 제한: 60초에 20개까지, 넘으면 조용히 버린다', async () => {
  const e = env();
  calls.length = 0;
  for (let i = 0; i < 21; i++) {
    const res = await worker.fetch(postUpdate(update('/status')), e);
    assert.equal(res.status, 200);
  }
  assert.equal(calls.length, 20, '21번째는 답장이 없어야 한다');
});

test('텔레그램 웹훅은 PIN 잠금을 타지 않는다', async () => {
  const e = env();
  calls.length = 0;
  // PIN을 정하지 않은 상태에서도 웹훅은 동작한다 (브릿지 주소와 같은 자리)
  const res = await worker.fetch(postUpdate(update('/start')), e);
  assert.equal(res.status, 200);
  assert.equal(calls.length, 1);
});
