/**
 * 결과물 전달 보장 + 무거운 일 인계.
 *
 * 원칙: "완료했는데 전달이 안 됨"이 없게 한다. 목표가 대표 확인 단계에
 * 오르면 전달 manifest(브랜치·확인 방법·미리보기 주소)가 반드시 있어야 하고,
 * 빠진 게 있으면 대표석에 "전달 빠짐"으로 알린다.
 *
 * 역할 분담: Muse(기획·개발팀)는 빠른 초안·구조·미리보기 결과물을 자주
 * 만든다. 무거운 디테일 수정·대규모 코딩은 Pickle/Claude Code에게 넘긴다.
 * 인계는 카드 한 장으로 남긴다 (그때부터 카드 흐름·승인을 그대로 탄다).
 */
import { ROLES } from './roles.js';

const clip = (s, n) => {
  const t = String(s ?? '').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/** 전달 manifest: 대표에게 가야 하는 최소 정보. */
export function deliveryManifest({ goal, report = {}, baseUrl = '' }) {
  const missing = [];
  if (!report.branch) missing.push('브랜치');
  if (!report.how_to_check) missing.push('확인 방법');
  if (!report.summary && !report.changed) missing.push('요약');
  const previewUrl = baseUrl ? `${String(baseUrl).replace(/\/+$/, '')}/?goal=${goal.id}` : '';
  return {
    goal_id: goal.id, title: goal.title, branch: report.branch || `office/${goal.id}`,
    preview_url: previewUrl, how_to_check: report.how_to_check || '', summary: report.summary || report.changed || '',
    missing, delivered: missing.length === 0, at: Date.now(),
  };
}

/**
 * 기록 단계가 끝난 목표에 전달 manifest를 붙인다.
 * 빠진 게 있으면 인계 메모에 "전달 빠짐"을 남겨 대표가 바로 알 수 있게 한다.
 */
export async function ensureDelivery(store, goal, report, baseUrl = '') {
  const manifest = deliveryManifest({ goal, report, baseUrl });
  await store.setSetting(`delivery:${goal.id}`, JSON.stringify(manifest));
  if (manifest.missing.length) {
    await store.addNote({
      goal_id: goal.id, from_role: 'system',
      text: `⚠️ 전달 빠짐: ${manifest.missing.join(' · ')}이(가) 없어요. 대표에게 가기 전에 채워 주세요.`,
    });
  }
  return manifest;
}

/** 저장된 전달 manifest 읽기 (없으면 null). */
export async function getDelivery(store, goalId) {
  try { return JSON.parse((await store.getSetting(`delivery:${goalId}`)) || 'null'); } catch { return null; }
}

/**
 * 무거운 디테일 작업을 Pickle/Claude Code에게 인계한다.
 * 카드 한 장을 새로 붙인다: 제목에 인계 대상을 적고, 큰 모델(opus)로,
 * 이유는 done_when에 남긴다. 대표는 계획 승인처럼 이 카드를 보고 판단한다.
 *
 * Claude Code는 오늘 저녁까지 토큰을 기다려야 해서 지금은 보류다.
 * Claude Code로 인계하면 바로 카드를 만들지 않고, 저녁 복귀 후 할 일
 * 목록('handoff:deferred')에 적어 둔다. Pickle 인계는 지금 바로 된다.
 */
export async function requestHeavyHandoff(store, { goalId, cardId = null, reason, to = 'pickle' }) {
  const goal = await store.getGoal(goalId);
  if (!goal) throw new Error('목표가 없습니다');
  const why = clip(reason, 300) || '무거운 디테일 수정이 필요합니다';
  if (to === 'claude-code') {
    let deferred = [];
    try { deferred = JSON.parse((await store.getSetting('handoff:deferred')) || '[]'); } catch { deferred = []; }
    if (!Array.isArray(deferred)) deferred = [];
    deferred.push({ goal_id: goalId, card_id: cardId, reason: why, to: 'claude-code', at: Date.now(), note: 'Claude Code 오늘 저녁 토큰 복귀 후 인계 예정' });
    await store.setSetting('handoff:deferred', JSON.stringify(deferred));
    await store.addNote({
      goal_id: goalId, card_id: cardId, from_role: 'system',
      text: `⏳ Claude Code 인계 보류: ${why} (Claude Code는 오늘 저녁 토큰 복귀 후. 저녁 복귀 후 할 일 목록에 적어 뒀습니다)`,
    });
    return { ok: true, to: 'Claude Code', deferred: true };
  }
  const who = 'Pickle';
  const cards = await store.listCards(goalId);
  const last = cards[cards.length - 1];
  await store.insertCards(goalId, [{
    title: clip(`[${who} 인계] ${why}`, 120),
    done_when: clip(`${who}에게 맡긴 무거운 작업이 끝남: ${why}`, 400),
    files: last ? last.files : [], model: 'opus', budget: goal.card_budget,
  }], (last ? last.seq : 0) + 1);
  await store.addNote({
    goal_id: goalId, card_id: cardId, from_role: 'system',
    text: `🔀 ${who}에게 인계: ${why} (Muse는 빠른 초안까지, 무거운 디테일은 ${who}가 이어받습니다)`,
  });
  return { ok: true, to: who };
}

/** 저녁 복귀 후 할 일 (Claude Code에게 미뤄 둔 인계 목록). */
export async function listDeferredHandoffs(store) {
  try {
    const list = JSON.parse((await store.getSetting('handoff:deferred')) || '[]');
    return Array.isArray(list) ? list : [];
  } catch { return []; }
}

/** Muse의 자리: 빠른 초안·구조·미리보기를 자주 만드는 기획·개발팀 직원. */
export const MUSE_ROLE = {
  key: 'muse', name: 'Muse', team: '기획과 개발팀',
  does: ['빠른 초안·구조 잡기', '미리보기 결과물 자주 만들기', '작은 단위로 쪼개서 자주 전달하기'],
  handsOff: ['무거운 디테일 수정·대규모 코딩 → Pickle/Claude Code에게 인계'],
  model: ROLES.dev.model,
};
