import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../lib/store-memory.js';
import { standupAgenda, runStandup, maybeStandup, saveStandupMinutes, latestMinutes, STANDUP_TOPIC } from '../lib/meeting.js';
import { deliveryManifest, ensureDelivery, requestHeavyHandoff, listDeferredHandoffs } from '../lib/delivery.js';

const kstMorning = Date.UTC(2026, 11, 10, 0, 30); // KST 09:30

test('스탠드업 안건: 막힌 일·승인 대기·진행 중·완료 수를 모은다 (모델 호출 없음)', () => {
  const a = standupAgenda({
    goals: [{ id: 'g1', title: '버튼', status: 'running' }],
    cardsByGoal: {
      g1: [
        { seq: 1, title: '고치기', status: 'done' },
        { seq: 2, title: '막힌 것', status: 'blocked', feedback: '테스트 실패' },
        { seq: 3, title: '허락 대기', status: 'ask_model' },
      ],
    },
    active: [{ kind: 'dev' }],
    asks: [{ seq: 3, title: '허락 대기' }],
  });
  assert.equal(a.stuck, 2);
  assert.equal(a.approvals, 1);
  assert.equal(a.done, 1);
  assert.equal(a.waiting, 2);
  assert.ok(a.lines.some((l) => l.includes('테스트 실패')));
});

test('runStandup: 하루 1번만 소집하고 chat 일 한 판을 넣는다', async () => {
  const s = new MemoryStore();
  const r1 = await runStandup(s, { now: kstMorning });
  assert.equal(r1.queued, true);
  assert.equal(r1.agenda.lines.length > 0, true);
  const job = await s.claimJob();
  assert.equal(job.kind, 'chat');
  assert.equal(job.payload.standup, true);
  assert.equal(job.payload.topic, STANDUP_TOPIC);
  const r2 = await runStandup(s, { now: kstMorning });
  assert.equal(r2.queued, false, '같은 날 두 번은 안 함');
});

test('maybeStandup: 오전 8~10시·한가할 때만 자동으로 소집한다', async () => {
  const s = new MemoryStore();
  assert.equal(await maybeStandup(s, { now: Date.UTC(2026, 11, 10, 22, 0) }), false, 'KST 07시는 아직');
  assert.equal(await maybeStandup(s, { now: kstMorning }), true);
  assert.equal(await maybeStandup(s, { now: kstMorning }), false, '오늘 이미 함');
});

test('saveStandupMinutes: 회의록 MD를 저장하고 결정 사항은 아이디어 칠판에 올린다', async () => {
  const s = new MemoryStore();
  const r = await saveStandupMinutes(s, {
    messages: [{ who: 'dev', text: '막힌 카드는 오늘 다시 볼게요' }],
    decisions: ['막힌 카드는 오늘 안에 다시 시도한다', '모델 허락은 대표가 점심 전에 정한다'],
  });
  assert.match(r.minutes, /## 회의록/);
  assert.match(r.minutes, /결정 사항/);
  assert.equal(r.decisionsAdded, 2);
  const latest = await latestMinutes(s);
  assert.equal(latest.topic, STANDUP_TOPIC);
  assert.equal((await s.listIdeas(10)).length, 2);
  const r2 = await saveStandupMinutes(s, { messages: [], decisions: ['막힌 카드는 오늘 안에 다시 시도한다'] });
  assert.equal(r2.decisionsAdded, 0, '이미 칠판에 있는 결정은 중복으로 안 올림');
});

test('deliveryManifest: 브랜치·확인 방법·요약이 빠지면 missing으로 알린다', () => {
  const goal = { id: 'g1', title: '버튼' };
  const full = deliveryManifest({ goal, report: { branch: 'office/g1', how_to_check: '1. 버튼 누르기', summary: '고침' }, baseUrl: 'https://nnd-office.seacat.workers.dev' });
  assert.equal(full.delivered, true);
  assert.equal(full.preview_url, 'https://nnd-office.seacat.workers.dev/?goal=g1');
  const empty = deliveryManifest({ goal, report: {} });
  assert.equal(empty.delivered, false);
  assert.ok(empty.missing.includes('확인 방법'));
});

test('ensureDelivery: 빠진 게 있으면 "전달 빠짐" 메모를 남긴다', async () => {
  const s = new MemoryStore();
  const goal = await s.createGoal({ title: '버튼', repo: 'clover', card_budget: 200000 });
  const m = await ensureDelivery(s, goal, { branch: 'office/x' });
  assert.equal(m.delivered, false);
  const notes = await s.listNotes(goal.id, 10);
  assert.ok(notes.some((n) => n.text.includes('전달 빠짐')));
});

test('requestHeavyHandoff: Pickle은 바로 카드로 인계, Claude Code는 저녁 복귀 후 목록에', async () => {
  const s = new MemoryStore();
  const goal = await s.createGoal({ title: '큰 화면', repo: 'clover', card_budget: 200000 });
  const p = await requestHeavyHandoff(s, { goalId: goal.id, reason: '화면 전체를 다시 그려야 함', to: 'pickle' });
  assert.equal(p.to, 'Pickle');
  assert.equal((await s.listCards(goal.id)).length, 1);
  assert.match((await s.listCards(goal.id))[0].title, /Pickle 인계/);
  const c = await requestHeavyHandoff(s, { goalId: goal.id, reason: '대규모 리팩터링', to: 'claude-code' });
  assert.equal(c.deferred, true, 'Claude Code는 오늘 저녁까지 보류');
  assert.equal((await s.listCards(goal.id)).length, 1, '보류 인계는 카드를 만들지 않음');
  const deferred = await listDeferredHandoffs(s);
  assert.equal(deferred.length, 1);
  assert.match(deferred[0].note, /오늘 저녁/);
});
