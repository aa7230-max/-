import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.js';
import { MemoryStore } from '../lib/store-memory.js';

const BASE = 'https://office.example';
const SETUP = 's'.repeat(20);
const req = (path, opts = {}) => new Request(BASE + path, opts);
const post = (path, data, headers = {}) => req(path, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(data) });

async function authed() {
  const store = new MemoryStore();
  const e = { __store: store, SETUP_KEY: SETUP, BRIDGE_TOKEN: 'b'.repeat(32) };
  const ok = await worker.fetch(post('/api/auth/setup', { setupKey: SETUP, pin: '123456' }), e);
  const cookie = (ok.headers.get('set-cookie') || '').split(';')[0];
  return { store, e, cookie };
}

test('스탠드업 라우트: 하루 1번만 소집, 회의록 조회는 비어 있으면 null', async () => {
  const { e, cookie } = await authed();
  const h = { cookie };
  const r1 = await (await worker.fetch(post('/api/meeting/standup', {}, h), e)).json();
  assert.equal(r1.queued, true);
  const r2 = await (await worker.fetch(post('/api/meeting/standup', {}, h), e)).json();
  assert.equal(r2.queued, false, '같은 날 두 번은 안 함');
  const latest = await (await worker.fetch(req('/api/meeting/latest', { headers: h }), e)).json();
  assert.equal(latest.minutes, null);
});

test('인계 라우트: Pickle은 카드로 바로 인계, Claude Code는 저녁 복귀 후 목록에', async () => {
  const { store, e, cookie } = await authed();
  const h = { cookie };
  const goal = await store.createGoal({ title: '큰 화면', repo: 'clover', card_budget: 200000 });
  const p = await (await worker.fetch(post(`/api/goals/${goal.id}/handoff`, { to: 'pickle', reason: '화면 전체 다시 그리기' }, h), e)).json();
  assert.equal(p.ok, true);
  assert.equal(p.to, 'Pickle');
  assert.equal((await store.listCards(goal.id)).length, 1);
  const c = await (await worker.fetch(post(`/api/goals/${goal.id}/handoff`, { to: 'claude-code', reason: '대규모 리팩터링' }, h), e)).json();
  assert.equal(c.deferred, true, 'Claude Code는 오늘 저녁까지 보류');
  assert.equal((await store.listCards(goal.id)).length, 1, '보류 인계는 카드를 만들지 않음');
  const bad = await worker.fetch(post('/api/goals/g_000000000000/handoff', { to: 'pickle' }, h), e);
  assert.equal(bad.status, 404, '없는 목표는 404');
});

test('검수 다시 요청 라우트: 검수 단계 카드만, 처리 중이면 거부', async () => {
  const { store, e, cookie } = await authed();
  const h = { cookie };
  const goal = await store.createGoal({ title: '버튼', repo: 'clover', card_budget: 200000 });
  await store.insertCards(goal.id, [{ title: '버튼 고치기', done_when: '버튼이 보인다', files: [], model: 'haiku', budget: 200000 }]);
  const card = (await store.listCards(goal.id))[0];
  const notReview = await worker.fetch(post(`/api/cards/${card.id}/requeue-review`, {}, h), e);
  assert.equal(notReview.status, 400, 'todo 카드는 검수 다시 요청 불가');
  await store.updateCard(card.id, { status: 'review', sha_before: 'a', sha_after: 'b', test_ok: 1, test_tail: '' });
  const ok = await worker.fetch(post(`/api/cards/${card.id}/requeue-review`, {}, h), e);
  assert.equal(ok.status, 200);
  const job = await store.claimJob();
  assert.equal(job.kind, 'review');
  const busy = await worker.fetch(post(`/api/cards/${card.id}/requeue-review`, {}, h), e);
  assert.equal(busy.status, 400, '처리 중인 카드는 다시 요청 불가');
});

test('설정 API: 커넥터·알림이 전체 객체로 저장되고 돌아온다', async () => {
  const { e, cookie } = await authed();
  const h = { cookie };
  const saved = await (await worker.fetch(post('/api/settings', {
    base_url: 'https://nnd-office.seacat.workers.dev',
    links: [{ id: 'office', title: 'NND 오피스', url: '/' }],
    connectors: [{ id: 'notion', name: 'Notion', status: 'approved', note: '' }],
    notify: { sound: false, browser: true, quiet: '23:00-07:00' },
  }, h), e)).json();
  assert.equal(saved.settings.connectors[0].status, 'approved');
  assert.equal(saved.settings.notify.sound, false);
  const got = await (await worker.fetch(req('/api/settings', { headers: h }), e)).json();
  assert.equal(got.connectors[0].name, 'Notion');
  assert.equal(got.notify.quiet, '23:00-07:00');
});
