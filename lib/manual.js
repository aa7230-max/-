/**
 * 업무 매뉴얼 — 세 층.
 *  ① 안전 규칙  : 코드에 고정. 아무도 못 바꾼다.
 *  ② 전사 매뉴얼: 이 앱(대상 저장소)의 기준. 모든 직원이 똑같이 본다. 대표가 바꾼다.
 *  ③ 직원별 매뉴얼: 그 직원이 자기 일을 하는 법. 역할마다 기본기가 깔려 있다. 대표가 바꾼다.
 *
 * 같은 말이 두 번 들어오면 새 줄을 만들지 않고 ★ 를 하나 더 붙인다.
 * 이 모듈은 순수 함수만 둔다(저장은 orchestrator 가 settings 의 "manual" 키로 한다).
 */
import { newId } from './ids.js';

export const SAFETY = [
  '대표가 허락하지 않은 배포·병합·DB 변경·파일 삭제는 하지 않는다',
  '운영 중인 서비스와 비밀 설정(키·토큰·비밀번호)은 건드리지 않는다',
  '모르는 것은 지어내지 않고 모른다고 적는다',
  '작업용 사본(office/ 브랜치)에서만 고치고 main 은 건드리지 않는다',
];

export const MANUAL_ROLES = {
  planner: '🧭 기획 팀장',
  developer: '🛠️ 개발 직원',
  reviewer: '🔍 검수 직원',
  recorder: '✍️ 기록 담당',
  secretary: '📋 비서',
};

/** 일 종류 → 매뉴얼을 받는 직원 */
export const ROLE_OF_KIND = { plan: 'planner', dev: 'developer', review: 'reviewer', record: 'recorder', lesson: 'secretary', tidy: 'secretary', chat: 'secretary' };

export const DEFAULT_ROLE_LINES = {
  planner: ['애매한 것만 묻고, 질문은 최대 2개까지', '카드는 한 사람이 한 번에 끝낼 크기로 나눈다'],
  developer: ['카드 범위 밖은 고치지 않는다', '인계 메모에 "직접 확인하는 법"을 코드 모르는 사람도 따라 할 수 있게 쓴다'],
  reviewer: ['diff 와 테스트 결과로만 판단하고, 추측으로 통과시키지 않는다'],
  recorder: ['쉬운 말로 짧게 쓴다'],
  secretary: ['대표의 시간을 아낀다. 짧게 말한다'],
};

const MAX_LINES = 30;
const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
export const normLine = (s) => clip(s, 300).replace(/[.!。~]+$/, '').toLowerCase();

const line = (text, source) => ({ id: newId('m'), text: clip(text, 200), stars: 1, source, at: Date.now() });

export function defaultManual() {
  const roles = {};
  for (const r of Object.keys(MANUAL_ROLES)) roles[r] = (DEFAULT_ROLE_LINES[r] || []).map((t) => line(t, 'default'));
  return { company: [], roles, conflicts: [], tidy: null, tidy_at: 0 };
}

/** 저장된 값(JSON 문자열)을 읽는다. 깨졌거나 비었으면 기본값. */
export function parseManual(raw) {
  const base = defaultManual();
  let m;
  try { m = JSON.parse(raw || 'null'); } catch { m = null; }
  if (!m || typeof m !== 'object') return base;
  const roles = { ...base.roles };
  for (const r of Object.keys(MANUAL_ROLES)) if (Array.isArray(m.roles?.[r])) roles[r] = m.roles[r];
  return {
    company: Array.isArray(m.company) ? m.company : [],
    roles,
    conflicts: Array.isArray(m.conflicts) ? m.conflicts : [],
    tidy: m.tidy && Array.isArray(m.tidy.suggestions) ? m.tidy : null,
    tidy_at: Number(m.tidy_at) || 0,
  };
}

function listOf(m, layer, role) {
  if (layer === 'company') return m.company;
  if (!MANUAL_ROLES[role]) throw new Error('모르는 직원입니다');
  return m.roles[role];
}

export function findLine(m, id) {
  for (const [layer, role, list] of [['company', null, m.company], ...Object.entries(m.roles).map(([r, l]) => ['role', r, l])]) {
    const i = list.findIndex((x) => x.id === id);
    if (i >= 0) return { layer, role, list, index: i, line: list[i] };
  }
  return null;
}

/** 한 줄 넣기. 같은 말이 이미 있으면 ★ 만 올린다. → { line, duplicate } */
export function addLine(m, { layer, role, text, source = 'ceo' }) {
  const t = clip(text, 200);
  if (!t) throw new Error('빈 줄은 넣을 수 없습니다');
  const list = listOf(m, layer, role);
  const same = list.find((x) => normLine(x.text) === normLine(t));
  if (same) { same.stars = (same.stars || 1) + 1; same.at = Date.now(); return { line: same, duplicate: true }; }
  if (list.length >= MAX_LINES) throw new Error(`한 층에 ${MAX_LINES}줄까지입니다. [정리하기]로 줄여 주세요`);
  const l = line(t, source);
  list.push(l);
  return { line: l, duplicate: false };
}

export function editLine(m, id, text) {
  const f = findLine(m, id);
  if (!f) throw new Error('없는 줄입니다');
  const t = clip(text, 200);
  if (!t) throw new Error('빈 줄은 넣을 수 없습니다');
  f.line.text = t;
  f.line.at = Date.now();
}

export function removeLine(m, id) {
  const f = findLine(m, id);
  if (!f) throw new Error('없는 줄입니다');
  f.list.splice(f.index, 1);
}

export function resetRole(m, role) {
  if (!MANUAL_ROLES[role]) throw new Error('모르는 직원입니다');
  m.roles[role] = (DEFAULT_ROLE_LINES[role] || []).map((t) => line(t, 'default'));
}

const bullet = (l) => `- ${l.text}${l.stars > 1 ? ` ${'★'.repeat(Math.min(l.stars - 1, 3))}` : ''}`;

/** 직원에게 넘길 매뉴얼 글. 안전 규칙이 맨 위, 내 매뉴얼이 맨 아래. ★ 는 대표가 여러 번 말한 것. */
export function manualText(m, role) {
  const parts = ['[업무 매뉴얼 — 반드시 따른다. ★ 는 대표가 여러 번 강조한 것]', '① 안전 규칙', ...SAFETY.map((t) => `- ${t}`)];
  if (m.company.length) parts.push('② 전사 매뉴얼', ...m.company.map(bullet));
  const mine = m.roles[role] || [];
  if (mine.length) parts.push(`③ ${MANUAL_ROLES[role] || role} 매뉴얼`, ...mine.map(bullet));
  return parts.join('\n');
}

/** 비서·기획이 매뉴얼을 고를 때 볼 목록 (id 포함, 짧게) */
export function manualIndex(m) {
  const rows = m.company.map((l) => `${l.id} [전사] ${l.text}`);
  for (const [r, list] of Object.entries(m.roles)) for (const l of list) rows.push(`${l.id} [${r}] ${l.text}`);
  return rows.join('\n');
}

/**
 * [다시]·[거절] 이유나 "앞으로 ~해" 말을 정리한 결과를 매뉴얼에 반영한다.
 * lesson = { layer: 'company'|'role'|'none', role, rule, conflicts_with }
 * → { added, duplicate, conflict, skipped }
 */
export function applyLesson(m, lesson, source) {
  const layer = lesson && lesson.layer;
  const rule = clip(lesson && lesson.rule, 200);
  if (!rule || !['company', 'role'].includes(layer)) return { skipped: true };
  const role = layer === 'role' ? (MANUAL_ROLES[lesson.role] ? lesson.role : 'developer') : null;
  const clash = lesson.conflicts_with && findLine(m, String(lesson.conflicts_with));
  if (clash && normLine(clash.line.text) !== normLine(rule)) {
    // 예전 기준과 부딪힘 → 대표가 고른다
    m.conflicts.push({ id: newId('x'), old_id: clash.line.id, old_text: clash.line.text, layer, role, text: rule, at: Date.now() });
    m.conflicts = m.conflicts.slice(-10);
    return { conflict: true };
  }
  const { line: l, duplicate } = addLine(m, { layer, role, text: rule, source });
  return { added: l, duplicate };
}

/** 부딪힌 줄 고르기: keep='new' 면 새 줄로 바꾸고, 'old' 면 예전 것을 둔다 */
export function resolveConflict(m, conflictId, keep) {
  const i = m.conflicts.findIndex((c) => c.id === conflictId);
  if (i < 0) throw new Error('없는 항목입니다');
  const c = m.conflicts[i];
  m.conflicts.splice(i, 1);
  if (keep !== 'new') return;
  const f = findLine(m, c.old_id);
  if (f) f.list.splice(f.index, 1);
  addLine(m, { layer: c.layer, role: c.role, text: c.text, source: 'redo' });
}

/** [정리하기] 제안 하나 반영 */
export function applyTidy(m, index) {
  const s = m.tidy && m.tidy.suggestions[index];
  if (!s || s.applied) throw new Error('없는 제안입니다');
  const ids = (Array.isArray(s.ids) ? s.ids : []).map(String);
  if (s.action === 'remove') {
    for (const id of ids) if (findLine(m, id)) removeLine(m, id);
  } else if (s.action === 'merge') {
    const first = ids.map((id) => findLine(m, id)).find(Boolean);
    if (!first) throw new Error('합칠 줄이 이미 없습니다');
    const stars = ids.reduce((n, id) => n + (findLine(m, id)?.line.stars || 0), 0);
    const { layer, role } = first;
    for (const id of ids) if (findLine(m, id)) removeLine(m, id);
    const { line: l } = addLine(m, { layer, role, text: s.text || first.line.text, source: 'tidy' });
    l.stars = Math.max(1, stars);
  } else throw new Error('모르는 제안입니다');
  s.applied = true;
}
