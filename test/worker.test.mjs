import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { MemoryStore } from '../lib/store-memory.js';

const BASE = 'https://office.example';
const BRIDGE = 'b'.repeat(32);
const SETUP = 's'.repeat(20);

function env(extra = {}) {
  return { __store: new MemoryStore(), SETUP_KEY: SETUP, BRIDGE_TOKEN: BRIDGE, ...extra };
}
const req = (path, opts = {}) => new Request(BASE + path, opts);
const post = (path, data, headers = {}) => req(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

test('첫 배포 직후: 아무것도 볼 수 없다', async () => {
  const e = env();
  const res = await worker.fetch(req('/api/state'), e);
  assert.equal(res.status, 401);
  const st = await (await worker.fetch(req('/api/auth/status'), e)).json();
  assert.deepEqual(st, { setup: false, authed: false, setupKeyConfigured: true });
});

test('PIN 첫 설정에는 SETUP_KEY 가 필요하다', async () => {
  const e = env();
  assert.equal((await worker.fetch(post('/api/auth/setup', { setupKey: 'wrong', pin: '123456' }), e)).status, 401);
  assert.equal((await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123' }), e)).status, 400);
  const ok = await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e);
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict/);
  assert.equal((await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '999999' }), e)).status, 409, '두 번째 설정 불가');
  const state = await worker.fetch(req('/api/state', { headers: { cookie: cookieOf(ok) } }), e);
  assert.equal(state.status, 200);
});

test('SETUP_KEY 가 없으면 아무도 PIN 을 정할 수 없다', async () => {
  const e = env({ SETUP_KEY: undefined });
  assert.equal((await worker.fetch(post('/api/auth/setup', { setupKey: '', pin: '123456' }), e)).status, 503);
});

test('PIN 5번 틀리면 15분 잠금, 위조 쿠키는 거부', async () => {
  const e = env();
  await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e);
  for (let i = 0; i < 5; i++) assert.equal((await worker.fetch(post('/api/auth/login', { pin: '000000' }), e)).status, 401);
  assert.equal((await worker.fetch(post('/api/auth/login', { pin: '123456' }), e)).status, 429);
  const forged = await worker.fetch(req('/api/state', { headers: { cookie: 'co_s=9999999999999.abc.def' } }), e);
  assert.equal(forged.status, 401);
});

test('다른 출처의 쓰기 요청은 막는다', async () => {
  const e = env();
  const res = await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }, { origin: 'https://evil.example' }), e);
  assert.equal(res.status, 403);
});

test('브릿지: 토큰 없으면 거부, 있으면 일을 받고 결과를 돌려준다', async () => {
  const e = env();
  const setup = await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e);
  const cookie = cookieOf(setup);
  assert.equal((await worker.fetch(post('/api/bridge/claim', {}), e)).status, 401);
  assert.equal((await worker.fetch(post('/api/bridge/claim', {}), { ...e, BRIDGE_TOKEN: 'short' })).status, 401, '짧은 토큰 설정은 무효');

  const created = await worker.fetch(post('/api/goals', { title: '테스트 목표', repo: 'clover' }, { cookie }), e);
  assert.equal(created.status, 200);
  const auth = { authorization: `Bearer ${BRIDGE}` };
  const { job } = await (await worker.fetch(post('/api/bridge/claim', { name: 'mac', repos: ['clover'] }, auth), e)).json();
  assert.equal(job.kind, 'plan');
  const r = await worker.fetch(post('/api/bridge/result', { jobId: job.id, ok: true, result: { cards: [{ title: 'a', files: ['x.js'] }] }, usage: { input_tokens: 10 } }, auth), e);
  assert.equal(r.status, 200);
  const state = await (await worker.fetch(req('/api/state', { headers: { cookie } }), e)).json();
  assert.equal(state.goal.status, 'awaiting_approval');
  assert.equal(state.cards.length, 1);
  assert.equal(state.bridge.name, 'mac');
  assert.equal(state.totals.goal.calls, 1);
  const again = await worker.fetch(post('/api/bridge/result', { jobId: job.id, ok: true }, auth), e);
  assert.equal(again.status, 409, '같은 결과 두 번 처리 불가');
});

test('정적 화면에도 보안 헤더(CSP·noindex)가 붙는다', async () => {
  const e = env({ ASSETS: { fetch: async () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }) } });
  const res = await worker.fetch(req('/'), e);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(res.headers.get('access-control-allow-origin'), null);
});

test('대표 화면: 인터뷰·매뉴얼 고치기·소통방', async () => {
  const e = env();
  const c = cookieOf(await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e));
  const p = (path, data) => worker.fetch(post(path, data, { cookie: c }), e);
  assert.equal((await p('/api/interview', { users: '우리 가족', never1: '광고' })).status, 200);
  assert.equal((await p('/api/manual/line', { layer: 'role', role: 'planner', text: '질문은 하나만' })).status, 200);
  assert.equal((await p('/api/manual/line', { layer: 'role', role: 'nobody', text: 'x' })).status, 400);
  let st = await (await worker.fetch(req('/api/state', { headers: { cookie: c } }), e)).json();
  assert.equal(st.manual.company.length, 2);
  assert.ok(st.manual.safety.length >= 3);
  const line = st.manual.roles.planner.find((l) => l.text === '질문은 하나만');
  assert.equal((await p('/api/manual/remove', { id: line.id })).status, 200);
  assert.equal((await p('/api/chat', { text: '안녕' })).status, 200);
  st = await (await worker.fetch(req('/api/state', { headers: { cookie: c } }), e)).json();
  assert.ok(!st.manual.roles.planner.some((l) => l.text === '질문은 하나만'));
  assert.ok(st.chat.some((l) => l.author === 'ceo' && l.text === '안녕'));
  // 수다 일은 목표 없이도 브릿지가 받아 간다
  const claim = await worker.fetch(post('/api/bridge/claim', { name: 'm' }, { authorization: `Bearer ${BRIDGE}` }), e);
  const { job } = await claim.json();
  assert.equal(job.kind, 'chat');
  assert.match(job.payload.manual, /안전 규칙/);
});

test('버전: 잠겨 있어도 버전만은 알려 주고, 화면 버전과 같다', async () => {
  const fs = await import('node:fs');
  const { APP_VERSION } = await import('../lib/version.js');
  const r = await worker.fetch(req('/api/version'), env());
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { version: APP_VERSION });
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, new RegExp(`APP_VERSION = '${APP_VERSION.replace(/\./g, '\\.')}'`));
});

test('업데이트 모드면 브릿지가 새 일을 받지 않는다', async () => {
  const e = env();
  const setup = await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e);
  const cookie = cookieOf(setup);
  await worker.fetch(post('/api/goals', { title: '목표', repo: 'clover' }, { cookie }), e);
  assert.equal((await worker.fetch(post('/api/hold', { on: true }, { cookie }), e)).status, 200);
  const auth = { authorization: `Bearer ${BRIDGE}` };
  const held = await (await worker.fetch(post('/api/bridge/claim', { name: 'mac' }, auth), e)).json();
  assert.deepEqual(held, { job: null, hold: true });
  await worker.fetch(post('/api/hold', { on: false }, { cookie }), e);
  const { job } = await (await worker.fetch(post('/api/bridge/claim', { name: 'mac' }, auth), e)).json();
  assert.equal(job.kind, 'plan');
});
