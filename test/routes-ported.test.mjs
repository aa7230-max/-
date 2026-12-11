import test from 'node:test';
import assert from 'node:assert/strict';
import { createGithubIssue, resolveIssueRepo, DEFAULT_ISSUE_REPO } from '../lib/github-issues.js';
import { providerStatus, reconnectProvider, reconnectAll, bridgeAlive } from '../lib/providers.js';
import { MemoryStore } from '../lib/store-memory.js';
import worker from '../worker/index.js';

const BASE = 'https://office.example';
const SETUP = 's'.repeat(20);
const BRIDGE = 'b'.repeat(32);
const TOKEN = 'ghp_testtoken1234567890';

function env(extra = {}) { return { __store: new MemoryStore(), SETUP_KEY: SETUP, BRIDGE_TOKEN: BRIDGE, ...extra }; }
const req = (path, opts = {}) => new Request(BASE + path, opts);
const post = (path, data, headers = {}) => req(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });
const cookieOf = (res) => (res.headers.get('set-cookie') || '').split(';')[0];
async function authed(e) { return cookieOf(await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e)); }

// 가짜 GitHub API: 검색은 빈 목록, 생성은 #42를 돌려준다
function fakeGithub({ searchItems = [], createStatus = 201 } = {}) {
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET' });
    if (url.includes('/search/issues')) {
      return { ok: true, status: 200, text: async () => JSON.stringify({ items: searchItems }) };
    }
    if (url.includes('/repos/') && url.endsWith('/issues')) {
      if (createStatus === 403) return { ok: false, status: 403, text: async () => JSON.stringify({ message: 'forbidden' }) };
      return { ok: true, status: 201, text: async () => JSON.stringify({ number: 42, html_url: 'https://github.com/aa7230-max/-/issues/42' }) };
    }
    return { ok: false, status: 404, text: async () => '{}' };
  };
  return { fetchImpl, calls };
}

test('이슈 저장소: 비어 있으면 클로드 오피스 기본값, 짧은 이름은 aa7230-max/ 접두', () => {
  assert.equal(resolveIssueRepo(''), DEFAULT_ISSUE_REPO);
  assert.equal(DEFAULT_ISSUE_REPO, 'aa7230-max/-');
  assert.equal(resolveIssueRepo('clover'), 'aa7230-max/clover');
  assert.equal(resolveIssueRepo('aa7230-max/clover'), 'aa7230-max/clover');
  assert.throws(() => resolveIssueRepo('../etc'), /저장소 이름/);
});

test('이슈 등록: 없으면 만들고, 같은 제목이 있으면 기존 이슈를 돌려준다 (created:false)', async () => {
  const fresh = fakeGithub();
  const created = await createGithubIssue({ token: TOKEN, title: '버튼 소리 넣기', body: '카드 1', fetchImpl: fresh.fetchImpl });
  assert.equal(created.number, 42);
  assert.equal(created.created, true);
  assert.equal(created.repo, 'aa7230-max/-');
  assert.ok(fresh.calls.some((c) => c.url.includes('/search/issues')), '만들기 전에 중복 검색');
  const dup = fakeGithub({ searchItems: [{ number: 7, title: '버튼 소리 넣기', state: 'open', html_url: 'https://github.com/aa7230-max/-/issues/7' }] });
  const existing = await createGithubIssue({ token: TOKEN, title: '버튼 소리 넣기', fetchImpl: dup.fetchImpl });
  assert.equal(existing.number, 7);
  assert.equal(existing.created, false);
  assert.ok(!dup.calls.some((c) => c.method === 'POST'), '중복이면 만들지 않는다');
});

test('이슈 등록: 토큰이 없으면 안내와 함께 409, 권한이 없으면 403 안내', async () => {
  await assert.rejects(createGithubIssue({ token: '', title: 'x', fetchImpl: fakeGithub().fetchImpl }), (e) => e.status === 409 && /GITHUB_TOKEN/.test(e.message));
  await assert.rejects(createGithubIssue({ token: 'short', title: 'x', fetchImpl: fakeGithub().fetchImpl }), /GITHUB_TOKEN/);
  await assert.rejects(
    createGithubIssue({ token: TOKEN, title: 'x', fetchImpl: fakeGithub({ createStatus: 403 }).fetchImpl }),
    (e) => e.status === 403 && /쓰기 권한/.test(e.message),
  );
  await assert.rejects(createGithubIssue({ token: TOKEN, title: '  ', fetchImpl: fakeGithub().fetchImpl }), /제목/);
});

test('이슈 라우트: 토큰이 없으면 409 안내, 토큰 값은 응답에 나오지 않는다', async () => {
  const e = env();
  const cookie = await authed(e);
  const res = await worker.fetch(post('/api/github/issues', { title: '버튼' }, { cookie }), e);
  assert.equal(res.status, 409);
  const body = await res.json();
  assert.match(body.error, /GITHUB_TOKEN/);
  assert.doesNotMatch(JSON.stringify(body), /ghp_/);
});

test('제공자 상태: 배선 안 된 제공자는 절대 "연결됨"이 아니다', async () => {
  const s = new MemoryStore();
  await s.setSetting('bridge', JSON.stringify({ name: 'mac', at: Date.now() }));
  const list = await providerStatus(s);
  assert.equal(list.find((p) => p.key === 'claude-cli').status, 'connected');
  assert.equal(list.find((p) => p.key === 'claude-cli').label, '실연결');
  for (const key of ['gemini', 'openai', 'openrouter', 'github-models']) {
    assert.equal(list.find((p) => p.key === key).status, 'pending');
  }
  // 브릿지가 60초 넘게 안 보이면 claude-cli도 실연결이 아니다
  const s2 = new MemoryStore();
  await s2.setSetting('bridge', JSON.stringify({ name: 'mac', at: Date.now() - 10 * 60e3 }));
  assert.equal((await providerStatus(s2)).find((p) => p.key === 'claude-cli').status, 'waiting');
  assert.equal(await bridgeAlive(s), true);
  assert.equal(await bridgeAlive(s2), false);
});

test('제공자 재연결: 배선 안 된 건 재연결할 것이 없고, 실패하면 쿨다운', async () => {
  const s = new MemoryStore();
  const gemini = await reconnectProvider(s, 'gemini');
  assert.equal(gemini.ok, false);
  assert.equal(gemini.status, 'pending');
  const s2 = new MemoryStore(); // 브릿지 없음
  const first = await reconnectProvider(s2, 'claude-cli');
  assert.equal(first.ok, false);
  assert.equal(first.cooldownSec, 30);
  const second = await reconnectProvider(s2, 'claude-cli');
  assert.equal(second.status, 'cooldown', '바로 다시 누르면 쿨다운');
  const all = await reconnectAll(s2);
  assert.equal(all.length, 5);
  assert.ok(all.every((p) => p.ok === false));
});

test('제공자 상태 라우트: 잠긴 상태에서는 못 보고, 열면 상태를 돌려준다', async () => {
  const e = env();
  assert.equal((await worker.fetch(req('/api/providers/status'), e)).status, 401);
  const cookie = await authed(e);
  const d = await (await worker.fetch(req('/api/providers/status', { headers: { cookie } }), e)).json();
  assert.equal(d.providers.find((p) => p.key === 'claude-cli').status, 'waiting', '브릿지가 없어서 대기');
  const r = await (await worker.fetch(post('/api/providers/reconnect', { key: 'gemini' }, { cookie }), e)).json();
  assert.equal(r.status, 'pending');
});

test('스케치 라우트: 저장·조회·목록·삭제', async () => {
  const e = env();
  const cookie = await authed(e);
  const strokes = [{ kind: 'pen', c: '#332f29', w: 2.5, p: [[0.1, 0.1], [0.2, 0.2]] }];
  const saved = await (await worker.fetch(post('/api/sketches', { title: '밑그림', strokes }, { cookie }), e)).json();
  assert.ok(saved.id);
  const one = await (await worker.fetch(req(`/api/sketches/${saved.id}`, { headers: { cookie } }), e)).json();
  assert.equal(one.title, '밑그림');
  assert.equal(one.strokes.length, 1);
  const list = await (await worker.fetch(req('/api/sketches', { headers: { cookie } }), e)).json();
  assert.equal(list.sketches.length, 1);
  assert.equal((await worker.fetch(req('/api/sketches/nope-not-here', { headers: { cookie } }), e)).status, 404);
  assert.equal((await worker.fetch(req(`/api/sketches/${saved.id}`, { method: 'DELETE', headers: { cookie } }), e)).status, 200);
  assert.equal((await (await worker.fetch(req('/api/sketches', { headers: { cookie } }), e)).json()).sketches.length, 0);
  // 빈 스케치는 400
  assert.equal((await worker.fetch(post('/api/sketches', { title: '빈', strokes: [] }, { cookie }), e)).status, 400);
});

test('카드 쪼개기 라우트: 파일 많은 카드를 쪼개고, 작은 카드는 그대로', async () => {
  const e = env();
  const cookie = await authed(e);
  const { MemoryStore: MS } = await import('../lib/store-memory.js');
  const store = e.__store;
  assert.ok(store instanceof MS);
  const { createGoal } = await import('../lib/orchestrator.js');
  const goal = await createGoal(store, { title: 'x', repo: 'r' });
  await store.insertCards(goal.id, [
    { title: '큰 카드', done_when: '된다', files: ['a.js', 'b.js', 'c.js'], model: 'sonnet', budget: 200000 },
    { title: '작은 카드', done_when: '된다', files: ['a.js'], model: 'haiku', budget: 100000 },
  ]);
  const cards = await store.listCards(goal.id);
  const split = await (await worker.fetch(post(`/api/cards/${cards[0].id}/split`, {}, { cookie }), e)).json();
  assert.equal(split.pieces, 2);
  const small = await (await worker.fetch(post(`/api/cards/${cards[1].id}/split`, {}, { cookie }), e)).json();
  assert.equal(small.ok, false);
  assert.match(small.reason, /작아서/);
});
