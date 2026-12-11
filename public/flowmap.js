/**
 * 워크플로 지도 — 진행 현황표(파이프라인)를 노드-간선 SVG 지도로 그린다.
 * 기획 → 개발 → 검수 → 기록 → 대표석. 움직이는 카드(점)와 코드 타이핑 미니 창이
 * 지금 어디까지 왔는지 보여준다. 표가 기본값이고 지도는 토글 — 표를 못 보거나
 * 지도를 못 보는 경우에도 진행 상황은 표에서 그대로 확인한다.
 *
 * 순수 함수(flowMapSVG) + DOM 렌더(renderFlowMap). import 시점에 document를 건드리지 않는다.
 */

export const FLOW_NODES = [
  { key: 'plan', label: '기획', who: '토리' },
  { key: 'dev', label: '개발', who: '모모' },
  { key: 'review', label: '검수', who: '루미' },
  { key: 'record', label: '기록', who: '도담' },
  { key: 'ceo', label: '대표석', who: '대표' },
];
const NODE_X = { plan: 90, dev: 270, review: 450, record: 630, ceo: 810 };
const NODE_Y = 70;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** 파이프라인 stage를 지도 노드로 바꾼다 */
export function stageToNode(stage) {
  if (stage === 'plan' || stage === 'approve') return 'plan';
  if (stage === 'dev') return 'dev';
  if (stage === 'test' || stage === 'review') return 'review';
  if (stage === 'record') return 'record';
  if (stage === 'ceo' || stage === 'done') return 'ceo';
  return 'plan';
}

/** 지금 어느 노드에 카드가 있는지 — 진행 중인 목표 기준 */
export function flowMapState(pipeline = []) {
  const rows = Array.isArray(pipeline) ? pipeline : [];
  const running = rows.find((p) => ['running', 'asking', 'paused'].includes(p.status)) || rows[0] || null;
  if (!running) return { current: null, pct: 0, title: '', cardLabel: '' };
  return {
    current: stageToNode(running.stage),
    pct: Number(running.pct) || 0,
    title: running.title || '',
    cardLabel: running.card ? `카드 ${running.card.seq}/${running.cardsTotal}` : (running.cardsTotal ? `카드 ${running.cardsDone}/${running.cardsTotal}` : ''),
    stuck: !!running.stuck,
  };
}

/** 지도 SVG 문자열 (정적 — 움직임은 renderFlowMap이 붙인다) */
export function flowMapSVG(pipeline = []) {
  const st = flowMapState(pipeline);
  const curIdx = FLOW_NODES.findIndex((n) => n.key === st.current);
  const nodes = FLOW_NODES.map((n, i) => {
    const x = NODE_X[n.key];
    const active = i === curIdx;
    const done = curIdx > i;
    const fill = active ? '#d97757' : done ? '#4d8f63' : '#fffdf7';
    const stroke = active ? '#b5483c' : done ? '#3f7d4e' : '#c9bfa9';
    return `<g class="fnode${active ? ' active' : ''}${done ? ' done' : ''}" data-node="${n.key}">
      <rect x="${x - 62}" y="${NODE_Y - 26}" width="124" height="52" rx="12" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>
      <text x="${x}" y="${NODE_Y - 2}" text-anchor="middle" font-size="15" font-weight="700" fill="#2b2620">${esc(n.label)}</text>
      <text x="${x}" y="${NODE_Y + 16}" text-anchor="middle" font-size="11" fill="#6b6257">${esc(n.who)}</text>
      ${active ? `<text x="${x}" y="${NODE_Y + 40}" text-anchor="middle" font-size="11" font-weight="700" fill="#b5483c">● 지금 여기 ${st.pct}%</text>` : ''}
    </g>`;
  }).join('');
  const edges = FLOW_NODES.slice(0, -1).map((n, i) => {
    const x0 = NODE_X[n.key] + 62;
    const x1 = NODE_X[FLOW_NODES[i + 1].key] - 62;
    const passed = curIdx > i;
    return `<line x1="${x0}" y1="${NODE_Y}" x2="${x1}" y2="${NODE_Y}" stroke="${passed ? '#4d8f63' : '#c9bfa9'}" stroke-width="${passed ? 3 : 2}" stroke-dasharray="${passed ? '' : '6 5'}"/>
      <path d="M${x1 - 8} ${NODE_Y - 5} L${x1} ${NODE_Y} L${x1 - 8} ${NODE_Y + 5}" fill="none" stroke="${passed ? '#4d8f63' : '#c9bfa9'}" stroke-width="2"/>`;
  }).join('');
  const mover = curIdx >= 0
    ? `<circle class="fmover" r="8" fill="#d97757" stroke="#fff" stroke-width="2"><animateMotion dur="6s" repeatCount="indefinite" path="M${NODE_X.plan} ${NODE_Y - 34} L${NODE_X.ceo} ${NODE_Y - 34}"/></circle>`
    : '';
  return `<svg class="flowmap" viewBox="0 0 900 130" width="100%" role="img" aria-label="워크플로 지도 — 기획, 개발, 검수, 기록, 대표석" xmlns="http://www.w3.org/2000/svg">
    ${edges}${nodes}${mover}
    <text x="450" y="122" text-anchor="middle" font-size="12" fill="#6b6257">${st.title ? `${esc(st.title.slice(0, 40))} · ${esc(st.cardLabel)}${st.stuck ? ' · ⚠️ 막힘' : ''}` : '아직 목표가 없어요'}</text>
  </svg>`;
}

/** 코드 타이핑 미니 창에 쓸 줄들 (지금 단계별) */
export function typingLines(state) {
  if (!state || !state.current) return ['// 아직 맡긴 일이 없어요', '// 위 [일 맡기기]에서 한 줄 적으면', '// 여기서 코드가 써지는 게 보여요'];
  const map = {
    plan: ['// 토리가 카드를 나누는 중…', 'const cards = plan(goal);', '// 카드 1~8장으로 쪼개기'],
    dev: ['// 모모가 코드를 고치는 중…', 'function fix() {', '  return "카드 완료";', '}'],
    review: ['// 루미가 바뀐 곳을 검수하는 중…', 'if (diffLooksGood && testsPass) {', '  pass = true;', '}'],
    record: ['// 도담이 보고서를 쓰는 중…', 'report = {', '  summary: "한 일·남은 일",', '};'],
    ceo: ['// 대표석에서 확인하는 중…', '// 👍 좋아요 / ↩ 다시 / ✋ 거절', '// 대표님 차례예요'],
  };
  return map[state.current] || map.plan;
}

function reducedMotion() {
  try {
    return typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch { return false; }
}

/**
 * 지도 + 타이핑 창을 컨테이너에 그린다. 행 클릭 → 목표 선택은 onSelect(id)로 넘긴다.
 * @returns {{ destroy: Function }}
 */
export function renderFlowMap(container, pipeline = [], { onSelect } = {}) {
  if (!container || typeof document === 'undefined') throw new Error('지도를 그릴 화면이 필요해요.');
  const st = flowMapState(pipeline);
  const lines = typingLines(st);
  container.innerHTML = `<div class="flowmap-wrap" data-testid="flowmap">
    ${flowMapSVG(pipeline)}
    <div class="flowmap-code" aria-label="지금 쓰는 코드"><pre class="flowmap-typing"></pre><span class="flowmap-caret" aria-hidden="true">▌</span></div>
    <p class="hint">지도를 눌러도 목표가 바뀌지 않아요 — 목표를 고르려면 아래 표의 행을 눌러 주세요.</p>
  </div>`;
  const pre = container.querySelector('.flowmap-typing');
  const caret = container.querySelector('.flowmap-caret');
  let timer = null;
  let destroyed = false;
  if (reducedMotion()) {
    pre.textContent = lines.join('\n');
    if (caret) caret.style.display = 'none';
  } else {
    const full = lines.join('\n');
    let i = 0;
    const step = () => {
      if (destroyed) return;
      i = Math.min(full.length, i + 2);
      pre.textContent = full.slice(0, i);
      if (i < full.length) timer = setTimeout(step, 45);
      else timer = setTimeout(() => { if (!destroyed) { i = 0; step(); } }, 2500);
    };
    step();
  }
  const onClick = (e) => {
    const tr = e.target.closest && e.target.closest('tr[data-goal]');
    if (tr && typeof onSelect === 'function') onSelect(tr.dataset.goal);
  };
  container.addEventListener('click', onClick);
  return { destroy() { destroyed = true; if (timer) clearTimeout(timer); container.removeEventListener('click', onClick); } };
}
