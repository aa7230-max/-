/**
 * 회의 — 데일리 스탠드업 (정기 회의).
 *
 * 기존 구조 위에 얹는다: 안건은 파이프라인·대기열에서 모으고(모델 호출 없음),
 * 회의 자체는 소통방 'chat' 일 한 판(haiku 1번)으로 돌린다. 회의록은
 * lib/docs-md.js의 meetingNotesMd로 MD 자동 생성하고, 결정 사항은
 * 아이디어 칠판으로 올린다 (그때부터 카드 흐름·승인을 그대로 탄다).
 * 하루 1번까지만 자동으로 소집한다 (한국 시간 8~10시, 한가할 때만).
 */
import { OFFICE } from './orchestrator.js';
import { meetingNotesMd } from './docs-md.js';

export const STANDUP_TOPIC = '데일리 스탠드업';
const STANDUP_MODEL = 'haiku';

const kstDate = (now = Date.now()) => new Date(now + 9 * 3600e3).toISOString().slice(0, 10);
const kstHour = (now = Date.now()) => new Date(now + 9 * 3600e3).getUTCHours();

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/**
 * 스탠드업 안건 만들기 (모델 호출 없음, 순수 함수).
 * goals: 목표 목록, cardsByGoal: { goalId: 카드 목록 }, active: 진행 중 일,
 * asks: 허락 대기 카드 목록.
 */
export function standupAgenda({ goals = [], cardsByGoal = {}, active = [], asks = [] }) {
  const stuck = [];
  const running = [];
  let done = 0;
  let waiting = 0;
  for (const g of goals) {
    const cards = cardsByGoal[g.id] || [];
    done += cards.filter((c) => c.status === 'done').length;
    waiting += cards.filter((c) => ['todo', 'blocked', 'ask_model'].includes(c.status)).length;
    for (const c of cards) {
      if (c.status === 'blocked') stuck.push(`카드 ${c.seq} ${c.title} — 막힘: ${clip(c.feedback, 80)}`);
      if (c.status === 'ask_model') stuck.push(`카드 ${c.seq} ${c.title} — 모델 허락 대기`);
    }
    if (['running', 'asking', 'paused'].includes(g.status)) {
      const cur = cards.find((c) => ['dev', 'test', 'review'].includes(c.status));
      running.push(`${g.title}${cur ? ` (카드 ${cur.seq} ${cur.title})` : ''}`);
    }
  }
  const lines = [
    `막힌 일 ${stuck.length}건`,
    ...stuck.slice(0, 5),
    `승인 대기 ${asks.length}건`,
    ...asks.slice(0, 3).map((c) => `카드 ${c.seq} ${c.title} — 더 큰 모델 허락 대기`),
    `진행 중 ${running.length}건`,
    ...running.slice(0, 5),
    `완료된 카드 ${done}장 · 대기 ${waiting}장`,
    active.length ? `지금 일하는 중: ${active.map((j) => j.kind).join(', ')}` : '지금 일하는 직원 없음',
  ];
  return { lines, stuck: stuck.length, approvals: asks.length, running: running.length, done, waiting };
}

/** 오늘 이미 스탠드업을 했는지 (한국 날짜 기준). */
export async function standupDoneToday(store, now = Date.now()) {
  return (await store.getSetting('standup:last')) === kstDate(now);
}

/**
 * 스탠드업을 소집한다 (수동 호출용). 하루 1번까지만.
 * 안건을 모아 소통방 'chat' 일 한 판을 대기열에 넣는다.
 */
export async function runStandup(store, { now = Date.now() } = {}) {
  if (await standupDoneToday(store, now)) return { queued: false, reason: '오늘 스탠드업은 이미 했습니다' };
  const goals = await store.listGoals(20);
  const cardsByGoal = {};
  for (const g of goals) cardsByGoal[g.id] = await store.listCards(g.id);
  const active = await store.listActiveJobs();
  const asks = Object.values(cardsByGoal).flat().filter((c) => c.status === 'ask_model');
  const agenda = standupAgenda({ goals, cardsByGoal, active, asks });
  const recent = (await store.listChat(12)).map((m) => `${m.author}: ${m.text}`);
  const ideas = (await store.listIdeas(5)).map((m) => m.text);
  await store.setSetting('standup:last', kstDate(now));
  await store.enqueueJob({
    goal_id: OFFICE, kind: 'chat', model: STANDUP_MODEL,
    payload: {
      recent, ceo_spoke: false, meeting: true, standup: true,
      topic: STANDUP_TOPIC, agenda: agenda.lines, ideas,
      context: '정기 회의(데일리 스탠드업) 시간이다. 안건에 답하고, 결정 사항은 decisions에 3줄 이내로 적는다.',
    },
  });
  return { queued: true, agenda };
}

/**
 * 한가할 때 하루 1번 자동으로 소집한다 (한국 시간 8~10시, 다른 일 없을 때만).
 * 브릿지가 일을 받으러 들렀을 때 부른다. 아이디어 회의(maybeAutoChat)보다 먼저 시도한다.
 */
export async function maybeStandup(store, { now = Date.now() } = {}) {
  const hour = kstHour(now);
  if (hour < 8 || hour >= 10) return false;
  if (await standupDoneToday(store, now)) return false;
  if ((await store.listActiveJobs()).length) return false;
  const r = await runStandup(store, { now });
  return r.queued;
}

/**
 * 스탠드업 회의 결과를 회의록 MD로 저장하고 결정 사항을 아이디어 칠판에 올린다.
 * result: 브릿지가 돌려준 chat 결과 { messages, idea, decisions }.
 */
export async function saveStandupMinutes(store, result, topic = STANDUP_TOPIC) {
  const messages = Array.isArray(result && result.messages) ? result.messages : [];
  const decisions = (Array.isArray(result && result.decisions) ? result.decisions : [])
    .map((d) => clip(d, 120)).filter(Boolean).slice(0, 3);
  const md = meetingNotesMd({ topic, messages, decisions });
  await store.setSetting('standup:minutes', JSON.stringify({ at: Date.now(), topic, md }));
  await store.addChat({ author: 'secretary', text: `📋 ${topic} 회의록:\n${md}`.slice(0, 1200) });
  const existing = new Set((await store.listIdeas(20)).map((m) => m.text));
  let added = 0;
  for (const d of decisions) {
    if (existing.has(d)) continue;
    await store.addChat({ author: 'idea:secretary', text: d });
    added++;
  }
  return { minutes: md, decisionsAdded: added };
}

/** 가장 최근 스탠드업 회의록 (없으면 null). */
export async function latestMinutes(store) {
  try { return JSON.parse((await store.getSetting('standup:minutes')) || 'null'); } catch { return null; }
}
