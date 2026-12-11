/**
 * 업무 흐름 상태 기계 — 저장소(store)만 알고, 모델은 모른다.
 *
 * 목표 → ① 기획(카드 쪼개기) → [대표 승인] → 카드마다 ② 개발 → ③ 시험 → ④ 검수 → ⑤ 기록 → 완료
 * 다음 단계는 "앞 단계의 짧은 메모"만 받는다(긴 대화 기록을 넘기지 않는다).
 */
import { ROLES, LIMITS, LADDER, stepUp } from './roles.js';
import { splitPlanCards, splitDevCard, splittable } from './decompose.js';
import { parseManual, manualText, manualIndex, applyLesson, ROLE_OF_KIND, addLine } from './manual.js';

/** 목표에 묶이지 않은 일(매뉴얼 정리·휴게실 수다)의 goal_id */
export const OFFICE = '-';

export async function loadManual(store) { return parseManual(await store.getSetting('manual')); }
export async function saveManual(store, m) { await store.setSetting('manual', JSON.stringify(m)); }

async function enqueue(store, job) { return store.enqueueJob(job); }

/**
 * 브릿지에 일을 내주기 직전에 그 직원의 매뉴얼(세 층)을 싣는다.
 * 넣을 때가 아니라 내줄 때 실어야 그 사이 [다시]로 바뀐 매뉴얼이 바로 반영된다.
 */
export async function prepareJob(store, job) {
  const role = ROLE_OF_KIND[job.kind];
  if (!role || job.kind === 'lesson' || job.kind === 'tidy') return job;
  return { ...job, payload: { ...job.payload, manual: manualText(await loadManual(store), role) } };
}

const clip = (s, n) => {
  const t = String(s ?? '').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

export class OfficeError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

/** 기획 결과를 검사해 안전한 카드 목록으로 바꾼다. 형식이 틀리면 throw. 작은 카드 규칙을 적용한다. */
export function normalizePlan(raw, cardBudget) {
  const cards = raw && Array.isArray(raw.cards) ? raw.cards : null;
  if (!cards || cards.length === 0) throw new OfficeError('기획 결과에 카드가 없습니다');
  const mapped = cards.slice(0, LIMITS.maxCards).map((c, i) => {
    const title = clip(c && c.title, 120);
    if (!title) throw new OfficeError(`카드 ${i + 1}에 제목이 없습니다`);
    const files = (Array.isArray(c.files) ? c.files : [])
      .map((f) => String(f).trim())
      .filter((f) => f && !f.startsWith('/') && !f.split('/').includes('..'))
      .slice(0, 8);
    const model = LADDER.includes(c.model) ? c.model : ROLES.dev.model;
    const asked = Number(c.budget);
    const budget = Number.isFinite(asked) && asked > 0 ? Math.min(asked, cardBudget) : cardBudget;
    return { title, done_when: clip(c.done_when || '검수 직원이 완료라고 판단', 400), files, model, budget };
  });
  // 작은 카드 규칙: 파일 2개 초과 카드는 쪼개고, 전체 12장까지만
  return splitPlanCards(mapped);
}

export async function createGoal(store, { title, repo, cardBudget }) {
  const t = clip(title, 500);
  const r = String(repo || '').trim();
  if (!t) throw new OfficeError('목표를 적어 주세요');
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(r)) throw new OfficeError('저장소 이름은 맥 브릿지에 등록한 짧은 이름이어야 합니다');
  const budget = Math.max(10000, Math.min(Number(cardBudget) || LIMITS.defaultCardBudget, 2000000));
  const goal = await store.createGoal({ title: t, repo: r, card_budget: budget });
  await enqueue(store, { goal_id: goal.id, kind: 'plan', model: ROLES.plan.model, payload: { goal: t, repo: r } });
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

/** [거절] 기획 단계(승인 대기) 목표를 거절한다. 텔레그램 승인 버튼의 거절이 여기로 온다.
 *  (review 단계의 거절은 아래 rejectGoal이 따로 맡는다.) */
export async function rejectPlanGoal(store, goalId) {
  const goal = await store.getGoal(goalId);
  if (!goal) throw new OfficeError('목표가 없습니다', 404);
  if (goal.status !== 'awaiting_approval') throw new OfficeError('거절할 수 있는 상태가 아닙니다');
  await store.updateGoal(goalId, { status: 'rejected' });
  await store.addNote({ goal_id: goalId, from_role: 'ceo', text: '✋ 계획 거절 (텔레그램)' });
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
    await enqueue(store, {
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
  await enqueue(store, {
    goal_id: goal.id, card_id: card.id, kind: 'dev', model: card.model,
    payload: {
      repo: goal.repo, goal_id: goal.id, card: { seq: card.seq, title: card.title, done_when: card.done_when, files: card.files },
      previous_note: await lastNote(store, goal.id), feedback: card.feedback || '',
    },
  });
}

/** 실패(반려·오류) 처리: 2번째부터는 모델을 올리기 전에 먼저 카드를 작게 쪼개고, 3번이면 멈춘다. */
async function failCard(store, goal, card, reason) {
  const attempts = card.attempts + 1;
  const feedback = clip(reason, LIMITS.noteMaxChars);
  if (attempts >= LIMITS.maxAttempts) {
    await store.updateCard(card.id, { status: 'blocked', attempts, feedback });
    await store.updateGoal(goal.id, { status: 'paused' });
    await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'system', text: `카드 ${card.seq} 세 번 실패 — 멈추고 대표 확인 대기: ${feedback}` });
    return;
  }
  // 2번째 실패: 더 큰 모델(사용량↑, 대표 승인 필요)로 가기 전에 먼저 작게 쪼갠다.
  // 쪼개기는 카드 범위 안의 일이라 스스로 할 수 있고, 작은 단위가 실패 범위를 줄인다.
  if (attempts >= LIMITS.escalateAfter && splittable(card)) {
    const split = await splitCard(store, card.id);
    if (split && split.pieces > 1) {
      await store.updateCard(card.id, { attempts, feedback });
      await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'system', text: `카드 ${card.seq}가 ${attempts}번 막혀서 ${split.pieces}장으로 작게 쪼갰어요. 더 큰 모델을 쓰기 전에 작은 단위부터 다시 해 봅니다.` });
      await store.updateGoal(goal.id, { status: 'running' });
      await advance(store, goal.id);
      return;
    }
  }
  const bigger = attempts >= LIMITS.escalateAfter ? stepUp(card.model) : card.model;
  if (bigger !== card.model) {
    // 더 큰 모델은 대표 허락을 받고 쓴다 (구독 사용량을 더 많이 쓰므로)
    await store.updateCard(card.id, { status: 'ask_model', attempts, feedback });
    await store.setSetting(`ask:${card.id}`, bigger);
    await store.updateGoal(goal.id, { status: 'asking' });
    await store.addNote({
      goal_id: goal.id, card_id: card.id, from_role: 'developer',
      text: `🙋 카드 ${card.seq}가 ${attempts}번 막혔어요. ${card.model} 대신 ${bigger}로 잠깐 바꿔도 될까요? (더 똑똑하지만 사용량을 더 써요)`,
    });
    return;
  }
  await store.updateCard(card.id, { status: 'todo', attempts, feedback });
  await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'system', text: `카드 ${card.seq} 다시 작업 (${attempts}번째 실패)` });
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

  if (['lesson', 'tidy'].includes(job.kind)) return officeResult(store, job, ok, result, report);
  if (job.kind === 'chat') {
    const { saveChatReplies, startChatRound } = await import('./chat.js');
    if (ok) await saveChatReplies(store, result, job);
    else await store.addChat({ author: 'system', text: `직원들이 대답하지 못했어요: ${clip(report.error, 200)}` });
    // 스탠드업 회의면 회의록 MD를 저장하고 결정 사항을 아이디어 칠판에 올린다
    if (ok && job.payload && job.payload.standup) {
      const { saveStandupMinutes } = await import('./meeting.js');
      await saveStandupMinutes(store, result, job.payload.topic || '데일리 스탠드업');
    }
    // 직원들이 말하는 사이에 대표가 새로 말했다면 한 판만 더 (그 말에 답하도록)
    const latestCeo = (await store.listChat(20)).filter((m) => m.author === 'ceo').pop();
    const seen = ((job.payload && job.payload.recent) || []).includes(`ceo: ${latestCeo && latestCeo.text}`);
    if (ok && latestCeo && latestCeo.created_at > job.created_at && !seen) await startChatRound(store, {});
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
    const rep = {
      summary: clip(ok ? result.summary : `기록 실패: ${report.error}`, LIMITS.noteMaxChars),
      changed: clip(result.changed, 800), how_to_check: clip(result.how_to_check, 1200), manual_ok: clip(result.manual_ok, 400),
      branch: `office/${goal.id}`, at: Date.now(),
    };
    await store.setSetting(`report:${goal.id}`, JSON.stringify(rep));
    // 결과물 전달 보장: 브랜치·확인 방법·미리보기 주소가 빠졌으면 "전달 빠짐"으로 알린다
    const { ensureDelivery } = await import('./delivery.js');
    let baseUrl = '';
    try { baseUrl = JSON.parse((await store.getSetting('settings')) || '{}').base_url || ''; } catch { /* 기본값 없음 */ }
    await ensureDelivery(store, goal, rep, baseUrl);
    await store.updateGoal(goal.id, { status: 'review' });
    await store.addNote({ goal_id: goal.id, from_role: 'recorder', text: `📄 보고서를 대표석에 올렸어요. ${rep.summary}` });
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
    await enqueue(store, {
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
    // 완료 전 검증 게이트: 치명 실패면 done이 아니라 개발로 되돌린다 (보고서로 넘어가지 않음)
    const { verifyCardForDone } = await import('./verify.js');
    const verification = verifyCardForDone({ card, goal, review: { pass: result.pass === true, reason: result.reason || '' } });
    if (result.pass === true && card.test_ok !== 0) {
      if (!verification.ok) {
        await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'reviewer', text: clip(`카드 ${card.seq} 검증 실패로 개발로 되돌림: ${verification.reason}`, LIMITS.noteMaxChars) });
        return failCard(store, goal, card, verification.reason);
      }
      await store.updateCard(card.id, { status: 'done', feedback: null });
      await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'reviewer', text: clip(`카드 ${card.seq} 통과: ${result.reason || ''}`, LIMITS.noteMaxChars) });
      // 3줄 인수인계 메모를 남긴다 (다음 사람이 이 3줄만 읽고 이어받는다)
      const { buildProgressNote, progressNoteText } = await import('./progress.js');
      const cards = await store.listCards(goal.id);
      await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'recorder', text: progressNoteText(buildProgressNote({ goal, cards, verification })) });
      return advance(store, goal.id);
    }
    const why = card.test_ok === 0 ? `테스트 실패. ${result.reason || ''}` : (result.reason || '반려');
    await store.addNote({ goal_id: goal.id, card_id: card.id, from_role: 'reviewer', text: clip(`카드 ${card.seq} 반려: ${why}`, LIMITS.noteMaxChars) });
    return failCard(store, goal, card, why);
  }
}

// ───────────────────────── 대표석: [좋아요] · [다시] · [거절] ─────────────────────────

async function reviewable(store, goalId) {
  const goal = await store.getGoal(goalId);
  if (!goal) throw new OfficeError('목표가 없습니다', 404);
  if (goal.status !== 'review') throw new OfficeError('대표 확인을 기다리는 목표가 아닙니다');
  return goal;
}

export async function getReport(store, goalId) {
  try { return JSON.parse((await store.getSetting(`report:${goalId}`)) || 'null'); } catch { return null; }
}

export async function likeGoal(store, goalId) {
  const goal = await reviewable(store, goalId);
  await store.updateGoal(goal.id, { status: 'done' });
  await store.addNote({ goal_id: goal.id, from_role: 'ceo', text: '👍 좋아요' });
}

/** [다시]: 이유를 매뉴얼로 정리하게 하고(비서), 이유를 반영할 카드를 하나 더 붙여 다시 굴린다. */
export async function redoGoal(store, goalId, reason) {
  const goal = await reviewable(store, goalId);
  const why = clip(reason, 500);
  if (!why) throw new OfficeError('다시 하는 이유를 적어 주세요. 이유는 업무 매뉴얼로 쌓여요');
  const cards = await store.listCards(goal.id);
  const last = cards[cards.length - 1];
  await store.insertCards(goal.id, [{
    title: clip(`대표 요청 반영: ${why}`, 120), done_when: clip(`대표가 말한 이유가 해결됨: ${why}`, 400),
    files: last ? last.files : [], model: last ? last.model : ROLES.dev.model, budget: goal.card_budget,
  }], (last ? last.seq : 0) + 1);
  await store.addNote({ goal_id: goal.id, from_role: 'ceo', text: `↩ 다시: ${why}` });
  await queueLesson(store, { reason: why, role: 'developer', context: `목표 "${goal.title}" 결과를 보고 [다시]를 누름`, goal_id: goal.id });
  await store.updateGoal(goal.id, { status: 'running' });
  await advance(store, goal.id);
}

export async function rejectGoal(store, goalId, reason) {
  const goal = await reviewable(store, goalId);
  const why = clip(reason, 500);
  await store.updateGoal(goal.id, { status: 'rejected' });
  await store.addNote({ goal_id: goal.id, from_role: 'ceo', text: `✋ 거절${why ? `: ${why}` : ''}` });
  if (why) await queueLesson(store, { reason: why, role: 'planner', context: `목표 "${goal.title}" 결과를 거절함`, goal_id: goal.id });
}

/** 큰 카드를 작은 카드들로 쪼갠다 (대표석 [작게 쪼개기] 또는 2번째 실패 시 자동).
 * 원래 카드는 첫 조각이 되고, 나머지 조각은 그 뒤에 새 카드로 붙는다. 시도 횟수는 0으로 초기화한다.
 * 쪼갤 만하지 않으면 null을 돌려준다. */
export async function splitCard(store, cardId) {
  const card = await store.getCard(cardId);
  if (!card) throw new OfficeError('카드가 없습니다', 404);
  if (!['todo', 'blocked', 'ask_model', 'dev', 'test', 'review'].includes(card.status)) throw new OfficeError('아직 시작하지 않은 카드만 쪼갤 수 있습니다');
  const pieces = splitDevCard(card);
  if (!pieces || pieces.length < 2) return null;
  const goal = await store.getGoal(card.goal_id);
  const cards = await store.listCards(card.goal_id);
  // 뒤 카드들의 순서를 뒤로 민다 (새 조각이 들어갈 자리)
  for (const c of cards.filter((x) => x.seq > card.seq).sort((a, b) => b.seq - a.seq)) {
    await store.updateCard(c.id, { seq: c.seq + pieces.length - 1 });
  }
  const [first, ...rest] = pieces;
  await store.updateCard(card.id, {
    title: first.title, done_when: first.done_when, files: first.files, model: first.model,
    budget: first.budget, status: 'todo', attempts: 0, feedback: null,
  });
  await store.insertCards(card.goal_id, rest, card.seq + 1);
  if (goal && ['paused', 'asking'].includes(goal.status)) await store.updateGoal(goal.id, { status: 'running' });
  await store.addNote({ goal_id: card.goal_id, card_id: card.id, from_role: 'system', text: `카드 ${card.seq}를 ${pieces.length}장으로 작게 쪼갰어요 (${pieces.map((p) => p.files.join(', ') || '단계').join(' · ')})` });
  return { ok: true, pieces: pieces.length };
}

/** 검수 다시 요청: 검수 단계에서 멈춘 카드를 검수 직원에게 다시 보낸다. */
export async function requeueReview(store, cardId) {
  const card = await store.getCard(cardId);
  if (!card) throw new OfficeError('카드가 없습니다', 404);
  if (!['review', 'blocked'].includes(card.status)) throw new OfficeError('검수 단계의 카드만 다시 요청할 수 있습니다');
  if ((await store.listActiveJobs()).some((j) => j.card_id === cardId)) throw new OfficeError('이 카드는 지금 처리 중입니다');
  const goal = await store.getGoal(card.goal_id);
  await store.updateCard(card.id, { status: 'review' });
  await store.enqueueJob({
    goal_id: card.goal_id, card_id: card.id, kind: 'review', model: ROLES.review.model,
    payload: {
      repo: goal.repo, goal_id: card.goal_id, card: { seq: card.seq, title: card.title, done_when: card.done_when, files: card.files },
      sha_before: card.sha_before, sha_after: card.sha_after,
      test: card.test_ok === null ? { skipped: true } : { ok: card.test_ok === 1, tail: card.test_tail || '' },
    },
  });
  await store.addNote({ goal_id: card.goal_id, card_id: card.id, from_role: 'ceo', text: `🔍 카드 ${card.seq} 검수 다시 요청` });
  return { ok: true };
}

/** 직원이 "더 큰 모델로 바꿔도 될까요?" 하고 물은 것에 답한다. */
export async function answerModel(store, cardId, allow) {
  const card = await store.getCard(cardId);
  if (!card || card.status !== 'ask_model') throw new OfficeError('허락을 기다리는 카드가 아닙니다', 404);
  const want = await store.getSetting(`ask:${card.id}`);
  await store.deleteSetting(`ask:${card.id}`);
  const model = allow && LADDER.includes(want) ? want : card.model;
  await store.updateCard(card.id, { status: 'todo', model });
  await store.updateGoal(card.goal_id, { status: 'running' });
  await store.addNote({ goal_id: card.goal_id, card_id: card.id, from_role: 'ceo', text: allow ? `허락: 카드 ${card.seq}는 ${model}로` : `카드 ${card.seq}는 ${card.model} 그대로 한 번 더` });
  await advance(store, card.goal_id);
}

// ───────────────────────── 비서: 매뉴얼 · 인터뷰 · 휴게실 ─────────────────────────

const LESSON_MODEL = 'haiku';

async function queueLesson(store, { reason, role, context, goal_id = OFFICE }) {
  const m = await loadManual(store);
  // 목표의 다음 일을 막지 않도록 비서 일은 사무실(OFFICE) 몫으로 넣고, 메모 남길 목표만 따로 적는다
  await enqueue(store, { goal_id: OFFICE, kind: 'lesson', model: LESSON_MODEL, payload: { reason, role, context, index: manualIndex(m), note_goal: goal_id === OFFICE ? null : goal_id } });
}

/** 매뉴얼 정리 제안 받기 */
export async function requestTidy(store) {
  const m = await loadManual(store);
  m.tidy_at = Date.now();
  await saveManual(store, m);
  await enqueue(store, { goal_id: OFFICE, kind: 'tidy', model: LESSON_MODEL, payload: { index: manualIndex(m) } });
}

/** 첫 인터뷰 — 모델을 부르지 않는다(0토큰). 답이 ② 전사 매뉴얼이 되고, 비서가 직원 구성을 제안한다. */
export async function submitInterview(store, { users, never1, never2, tone }) {
  const m = await loadManual(store);
  const u = clip(users, 150);
  if (u) addLine(m, { layer: 'company', text: `이 앱은 ${u}이(가) 쓴다`, source: 'interview' });
  for (const n of [never1, never2]) if (clip(n, 150)) addLine(m, { layer: 'company', text: `절대 하지 않는다: ${clip(n, 150)}`, source: 'interview' });
  if (clip(tone, 100)) addLine(m, { layer: 'company', text: `말투: ${clip(tone, 100)}`, source: 'interview' });
  const team = ['🧭 기획 팀장', '🛠️ 개발 직원', '🔍 검수 직원', '✍️ 기록 담당'];
  let why = '작은 앱이면 이 네 명이면 충분해요. 직원을 늘리면 빨라지지만 사용량도 빨리 줄어요.';
  if (/아이|어린이|아동|학생|키즈|유아/.test(u)) {
    addLine(m, { layer: 'role', role: 'reviewer', text: '아이 화면에 무섭거나 어려운 말, 개인정보 노출이 없는지 꼭 본다', source: 'interview' });
    team[2] = '🔍 검수 직원 (아이 안전 검사 겸함)';
    why = '아이가 쓰는 앱이라 검수 직원이 "아이 안전 검사"를 함께 하게 매뉴얼에 넣었어요.';
  }
  await saveManual(store, m);
  const proposal = { team, why, at: Date.now() };
  await store.setSetting('interview', JSON.stringify(proposal));
  await say(store, 'secretary', `인터뷰 고마워요! 제안하는 구성: ${team.join(' · ')}. ${why}`);
  return proposal;
}

export const STAFF_NAMES = { secretary: '하나', planner: '토리', developer: '모모', reviewer: '루미', recorder: '도담' };

// 비서·직원의 짧은 알림은 소통방(chat 표)에 남긴다
async function say(store, who, text) {
  await store.addChat({ author: who, text: clip(text, 400) });
}
export async function loungeLog(store) {
  return (await store.listChat(60)).map((m) => ({ who: m.author, text: m.text, at: m.created_at }));
}

export const LESSON_RE = /(앞으로|이제부터|다음부터|부터는|항상|절대)/;
/** 소통방에서 "앞으로 ~" 처럼 말하면 비서가 매뉴얼로 정리한다 (직원 수다 대신, 토큰 절약) */
export async function lessonFromChat(store, text) {
  await queueLesson(store, { reason: clip(text, 400), context: '대표가 소통방에서 말함' });
}

/** 비서 일(매뉴얼 정리·휴게실)의 결과 */
async function officeResult(store, job, ok, result, report) {
  const m = await loadManual(store);
  if (job.kind === 'tidy') {
    if (!ok) return;
    const list = Array.isArray(result.suggestions) ? result.suggestions : [];
    m.tidy = {
      at: Date.now(),
      suggestions: list.slice(0, 6).filter((x) => x && ['merge', 'remove'].includes(x.action)).map((x) => ({
        action: x.action, ids: (Array.isArray(x.ids) ? x.ids : []).map(String).slice(0, 6), text: clip(x.text, 200), why: clip(x.why, 200),
      })),
    };
    await saveManual(store, m);
    await say(store, 'secretary', m.tidy.suggestions.length ? `매뉴얼 정리 제안 ${m.tidy.suggestions.length}개를 올렸어요. 하나씩 골라 주세요.` : '매뉴얼이 깔끔해서 정리할 게 없어요.');
    return;
  }
  // lesson
  const where = (job.payload && job.payload.note_goal) || null;
  if (!ok) { if (where) await store.addNote({ goal_id: where, from_role: 'secretary', text: '이유를 매뉴얼로 정리하지 못했어요' }); return; }
  const r = applyLesson(m, result, where ? 'redo' : 'ceo');
  await saveManual(store, m);
  let msg;
  if (r.skipped) msg = '이번 일에만 해당하는 말이라 매뉴얼에는 넣지 않았어요.';
  else if (r.conflict) msg = `예전 기준과 부딪혀요. 매뉴얼 탭에서 하나를 골라 주세요: "${clip(result.rule, 100)}"`;
  else if (r.duplicate) msg = `같은 말을 또 하셨어요. ★ 를 하나 더 붙였어요: "${r.added.text}"`;
  else msg = `📒 매뉴얼에 넣었어요 (${result.layer === 'company' ? '전사' : STAFF_NAMES[result.role] || '직원'}): "${r.added.text}"`;
  if (where) await store.addNote({ goal_id: where, from_role: 'secretary', text: msg });
  await say(store, 'secretary', msg);
}
