/**
 * 업무 흐름 상태 기계 — 저장소(store)만 알고, 모델은 모른다.
 *
 * 목표 → ① 기획(카드 쪼개기) → [대표 승인] → 카드마다 ② 개발 → ③ 시험 → ④ 검수 → ⑤ 기록 → 완료
 * 다음 단계는 "앞 단계의 짧은 메모"만 받는다(긴 대화 기록을 넘기지 않는다).
 */
import { ROLES, LIMITS, LADDER, stepUp } from './roles.js';

const clip = (s, n) => {
  const t = String(s ?? '').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export class OfficeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** 기획 결과를 검사해 안전한 카드 목록으로 바꾼다. 형식이 틀리면 throw. */
export function normalizePlan(raw, cardBudget) {
  const cards = raw && Array.isArray(raw.cards) ? raw.cards : null;
  if (!cards || cards.length === 0) throw new OfficeError('기획 결과에 카드가 없습니다');
  return cards.slice(0, LIMITS.maxCards).map((c, i) => {
    const title = clip(c && c.title, 120);
    if (!title) throw new OfficeError(`카드 ${i + 1}에 제목이 없습니다`);
    const files = (Array.isArray(c.files) ? c.files : [])
      .map((f) => String(f).trim())
      .filter((f) => f && !f.startsWith('/') && !f.split('/').includes('..'))
      .slice(0, LIMITS.maxFilesPerCard);
    const model = LADDER.includes(c.model) ? c.model : ROLES.dev.model;
    const asked = Number(c.budget);
    const budget = Number.isFinite(asked) && asked > 0 ? Math.min(asked, cardBudget) : cardBudget;
    return { title, done_when: clip(c.done_when || '검수 직원이 완료라고 판단', 400), files, model, budget };
  });
}

export async function createGoal(store, { title, repo, cardBudget }) {
  const t = clip(title, 500);
  const r = String(repo || '').trim();
  if (!t) throw new OfficeError('목표를 적어 주세요');
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(r)) throw new OfficeError('저장소 이름은 맥 브릿지에 등록한 짧은 이름이어야 합니다');
  const budget = Math.max(10000, Math.min(Number(cardBudget) || LIMITS.defaultCardBudget, 2000000));
  const goal = await store.createGoal({ title: t, repo: r, card_budget: budget });
  await store.enqueueJob({ goal_id: goal.id, kind: 'plan', model: ROLES.plan.model, payload: { goal: t, repo: r } });
  await store.addNote({ goal_id: goal.id, from_role: 'ceo', text: `목표 접수: ${t}` });
  return goal;
}

export async function approveGoal(store, goalId) {
  const goal = await store.getGoal(goalId);
  if (!goal) throw new OfficeError('목표가 없습니다', 404);
  if (goal.status !== 'awaiting_approval') throw new OfficeError('승인할 수 있는 상태가 아닙니다');
  await store.updateGoal(goalId, { status: 'running' });
  await store.addNote({ goal_id: goalId, from_role: 'ceo', text: '계획 승인' });
  await advance(store, goalId);
}

export async function stopGoal(store, goalId) {
  const goal = await store.getGoal(goalId);
  if (!goal) throw new OfficeError('목표가 없습니다', 404);
  await store.cancelJobs(goalId);
  await store.updateGoal(goalId, { status: 'stopped' });
  await store.addNote({ goal_id: goalId, from_role: 'ceo', text: '대표가 중단' });
}

/** 멈춘(paused) 목표를 다시 굴린다. 막힌 카드는 시도 횟수를 지우고 처음부터. */
export async function resumeGoal(store, goalId) {
  const goal = await store.getGoal(goalId);
  if (!goal) throw new OfficeError('목표가 없습니다', 404);
  if (!['paused', 'stopped'].includes(goal.status)) throw new OfficeError('다시 시작할 수 있는 상태가 아닙니다');
  const cards = await store.listCards(goalId);
  if (cards.length === 0) throw new OfficeError('카드가 없는 목표는 새로 만들어 주세요');
  for (const c of cards) if (c.status !== 'done') await store.updateCard(c.id, { status: 'todo', attempts: 0 });
  await store.updateGoal(goalId, { status: 'running' });
  await store.addNote({ goal_id: goalId, from_role: 'ceo', text: '다시 시작' });
  await advance(store, goalId);
}

/** 다음 할 일을 대기열에 넣는다. 카드는 한 번에 하나씩, 순서대로. */
export async function advance(store, goalId) {
  const goal = await store.getGoal(goalId);
  if (!goal || goal.status !== 'running') return;
  const cards = await store.listCards(goalId);
  if ((await store.listActiveJobs()).some((j) => j.goal_id === goalId)) return;
  const next = cards.find((c) => c.status !== 'done');
  if (!next) {
    const notes = await store.listNotes(goalId, 40);
    await store.updateGoal(goalId, { status: 'recording' });
    await store.enqueueJob({
      goal_id: goalId, kind: 'record', model: ROLES.record.model,
      payload: { goal: goal.title, notes: notes.filter((n) => n.from_role !== 'ceo').map((n) => `[${n.from_role}] ${n.text}`) },
    });
    return;
  }
  if (next.status === 'todo') await queueDev(store, goal, next);
}

async function lastNote(store, goalId) {
  const notes = (await store.listNotes(goalId, 10)).filter((n) => n.from_role === 'developer' || n.from_role === 'reviewer');
  return notes.length ? notes[notes.length - 1].text : '';
}

async function queueDev(store, goal, card) {
  await store.updateCard(card.id, { status: 'dev' });
  await store.enqueueJob({
    goal_id: goal.id, card_id: card.id, kind: 'dev', model: card.model,
    payload: {
      repo: goal.repo, goal_id: goal.id, card: { seq: card.seq, title: card.title, done_when: card.done_when, files: card.files },
      previous_note: await lastNote(store, goal.id), feedback: card.feedback || '',
    },
  });
}

/** 실패(반려·오류) 처리: 2번째부터 모델을 올리고, 3번이면 멈춘다. */
async function failCard(store, goal, card, reason) {
  const attempts = card.attempts + 1;
  const feedback = clip(reason, LIMITS.noteMaxChars);
  if (attempts >= LIMITS.maxAttempts) {
    await store.updateCard(card.id, { status: 'blocked', attempts, feedback });
    await store.updateGoal(goal.id, { status: 'paused' });
    await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'system', text: `카드 ${card.seq} 세 번 실패 — 멈추고 대표 확인 대기: ${feedback}` });
    return;
  }
  const model = attempts >= LIMITS.escalateAfter ? stepUp(card.model) : card.model;
  await store.updateCard(card.id, { status: 'todo', attempts, feedback, model });
  await store.addNote({
    goal_id: goal.id, card_id: card.id, from_role: 'system',
    text: `카드 ${card.seq} 다시 작업 (${attempts}번째 실패${model !== card.model ? `, ${model}로 올림` : ''})`,
  });
  await advance(store, goal.id);
}

/**
 * 브릿지가 일을 끝내고 결과를 보내면 호출된다.
 * @param {{ok:boolean, result?:object, usage?:object, error?:string}} report
 */
export async function handleResult(store, job, report) {
  if (!job || job.status !== 'claimed') throw new OfficeError('처리 중인 일이 아닙니다', 409);
  const ok = !!report.ok;
  const result = report.result && typeof report.result === 'object' ? report.result : {};
  await store.finishJob(job.id, ok ? 'done' : 'failed', JSON.stringify(ok ? result : { error: clip(report.error, 2000) }));

  const u = report.usage || {};
  const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : 0);
  if (job.kind !== 'test') {
    await store.addLedger({
      goal_id: job.goal_id, card_id: job.card_id, kind: job.kind, model: job.model,
      input_tokens: num(u.input_tokens), output_tokens: num(u.output_tokens),
      cache_write: num(u.cache_creation_input_tokens), cache_read: num(u.cache_read_input_tokens),
      cost_usd: Number(u.total_cost_usd) > 0 ? Number(u.total_cost_usd) : 0, duration_ms: num(u.duration_ms),
    });
  }

  if (job.kind === 'chat') {
    const { saveChatReplies, startChatRound } = await import('./chat.js');
    if (ok) await saveChatReplies(store, result);
    else await store.addChat({ author: 'system', text: `직원들이 대답하지 못했어요: ${clip(report.error, 200)}` });
    // 직원들이 말하는 사이에 대표가 새로 말했다면 한 판만 더 (그 말에 답하도록)
    const latestCeo = (await store.listChat(20)).filter((m) => m.author === 'ceo').pop();
    if (ok && latestCeo && latestCeo.created_at > job.created_at) await startChatRound(store, {});
    return;
  }

  const goal = await store.getGoal(job.goal_id);
  if (!goal || goal.status === 'stopped') return;

  if (job.kind === 'plan') {
    if (!ok) {
      await store.updateGoal(goal.id, { status: 'failed' });
      await store.addNote({ goal_id: goal.id, from_role: 'planner', text: `기획 실패: ${clip(report.error, 300)}` });
      return;
    }
    let cards;
    try { cards = normalizePlan(result, goal.card_budget); } catch (e) {
      await store.updateGoal(goal.id, { status: 'failed' });
      await store.addNote({ goal_id: goal.id, from_role: 'planner', text: `기획 결과 형식 오류: ${e.message}` });
      return;
    }
    await store.insertCards(goal.id, cards);
    await store.updateGoal(goal.id, { status: 'awaiting_approval' });
    await store.addNote({ goal_id: goal.id, from_role: 'planner', text: clip(result.note || `카드 ${cards.length}장으로 나눴습니다`, LIMITS.noteMaxChars) });
    return;
  }

  if (job.kind === 'record') {
    await store.updateGoal(goal.id, { status: 'done' });
    await store.addNote({ goal_id: goal.id, from_role: 'recorder', text: clip(ok ? result.summary : `기록 실패: ${report.error}`, LIMITS.noteMaxChars) });
    return;
  }

  const card = await store.getCard(job.card_id);
  if (!card) return;

  // 카드 예산 확인 — 넘으면 그 자리에서 멈춘다
  const spent = await store.cardTokens(card.id);
  if (spent > card.budget) {
    await store.updateCard(card.id, { status: 'blocked', feedback: `토큰 예산 초과 (${spent} > ${card.budget})` });
    await store.updateGoal(goal.id, { status: 'paused' });
    await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'system', text: `카드 ${card.seq} 예산 초과로 멈춤 (${spent.toLocaleString()} 토큰)` });
    return;
  }
  if (goal.status !== 'running') return;

  if (job.kind === 'dev') {
    if (!ok) return failCard(store, goal, card, report.error || '개발 실패');
    await store.updateCard(card.id, { status: 'test', sha_before: result.sha_before || null, sha_after: result.sha_after || null });
    await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'developer', text: clip(result.note || '(메모 없음)', LIMITS.noteMaxChars) });
    await store.enqueueJob({
      goal_id: goal.id, card_id: card.id, kind: 'test', model: null,
      payload: { repo: goal.repo, goal_id: goal.id },
    });
    return;
  }

  if (job.kind === 'test') {
    const testOk = ok && result.ok !== false;
    await store.updateCard(card.id, { status: 'review', test_ok: result.skipped ? null : (testOk ? 1 : 0), test_tail: clip(result.output || report.error || '', 3000) });
    const fresh = await store.getCard(card.id);
    await store.enqueueJob({
      goal_id: goal.id, card_id: card.id, kind: 'review', model: ROLES.review.model,
      payload: {
        repo: goal.repo, goal_id: goal.id, card: { seq: card.seq, title: card.title, done_when: card.done_when, files: card.files },
        sha_before: fresh.sha_before, sha_after: fresh.sha_after,
        test: result.skipped ? { skipped: true } : { ok: testOk, tail: clip(result.output || report.error || '', 3000) },
      },
    });
    return;
  }

  if (job.kind === 'review') {
    if (!ok) return failCard(store, goal, card, report.error || '검수 실패');
    if (result.pass === true && card.test_ok !== 0) {
      await store.updateCard(card.id, { status: 'done', feedback: null });
      await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'reviewer', text: clip(`카드 ${card.seq} 통과: ${result.reason || ''}`, LIMITS.noteMaxChars) });
      return advance(store, goal.id);
    }
    const why = card.test_ok === 0 ? `테스트 실패. ${result.reason || ''}` : (result.reason || '반려');
    await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'reviewer', text: clip(`카드 ${card.seq} 반려: ${why}`, LIMITS.noteMaxChars) });
    return failCard(store, goal, card, why);
  }
}
