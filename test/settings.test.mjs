import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { MemoryStore } from '../lib/store-memory.js';

const BASE = 'https://office.example';
const SETUP = 's'.repeat(20);
const BRIDGE = 'b'.repeat(32);

function env() { return { __store: new MemoryStore(), SETUP_KEY: SETUP, BRIDGE_TOKEN: BRIDGE }; }
const req = (path, opts = {}) => new Request(BASE + path, opts);
const post = (path, data, headers = {}) => req(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];

async function authed(e) {
  return cookieOf(await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e));
}

test('설정 API: 비어 있을 때 기본값, 저장은 로그인 세션만', async () => {
  const e = env();
  assert.equal((await worker.fetch(req('/api/settings'), e)).status, 401, '잠겨 있으면 설정도 못 봄');
  const cookie = await authed(e);
  const d = await (await worker.fetch(req('/api/settings', { headers: { cookie } }), e)).json();
  assert.equal(d.base_url, 'https://claude-office.seacat.workers.dev');
  assert.equal(d.links.length, 7);
  assert.deepEqual(d.links.map((l) => l.title), ['클로드 오피스', '스케치판', '대표 브리핑', '쇼케이스', '시뮬레이션실', 'GitHub 저장소', '개인 쇼케이스']);
  assert.equal(d.links[0].url, '/');
  assert.equal(d.links[5].url, 'https://github.com/aa7230-max/-');
});

test('설정 API: URL 검증 — https?:// 또는 / 상대경로만', async () => {
  const e = env();
  const cookie = await authed(e);
  const p = (data) => worker.fetch(post('/api/settings', data, { cookie }), e);
  assert.equal((await p({ base_url: 'https://x.example', links: [{ title: '나쁜', url: 'javascript:alert(1)' }] })).status, 400);
  assert.equal((await p({ base_url: 'https://x.example', links: [{ title: '나쁜', url: '//evil.example' }] })).status, 400);
  assert.equal((await p({ base_url: 'ftp://x.example', links: [] })).status, 400);
  assert.equal((await p({ base_url: 'https://x.example', links: [{ title: '', url: '/' }] })).status, 400);
  const ok = await p({ base_url: 'https://office.example', links: [{ id: 'a', title: '상대', url: '/lab.html' }, { title: '절대', url: 'http://x.example/a' }] });
  assert.equal(ok.status, 200);
  const saved = await (await worker.fetch(req('/api/settings', { headers: { cookie } }), e)).json();
  assert.equal(saved.base_url, 'https://office.example');
  assert.equal(saved.links.length, 2);
  assert.equal(saved.links[0].url, '/lab.html');
});

test('/api/state 응답에 settings가 포함된다', async () => {
  const e = env();
  const cookie = await authed(e);
  const st = await (await worker.fetch(req('/api/state', { headers: { cookie } }), e)).json();
  assert.equal(st.settings.base_url, 'https://claude-office.seacat.workers.dev');
  assert.equal(st.settings.links.length, 7);
});

test('발행 라우트: 목표가 없으면 404, 있으면 publish 일을 줄 세운다', async () => {
  const e = env();
  const cookie = await authed(e);
  assert.equal((await worker.fetch(post('/api/goals/g_000000000000/publish', {}, { cookie }), e)).status, 404);
  const created = await (await worker.fetch(post('/api/goals', { title: '목표', repo: 'clover' }, { cookie }), e)).json();
  const pub = await worker.fetch(post(`/api/goals/${created.goal.id}/publish`, {}, { cookie }), e);
  assert.equal(pub.status, 200);
  const { jobId } = await pub.json();
  assert.match(jobId, /^j_/);
  const st = await (await worker.fetch(req('/api/state', { headers: { cookie } }), e)).json();
  assert.ok(st.active.some((j) => j.id === jobId && j.kind === 'publish'));
});
