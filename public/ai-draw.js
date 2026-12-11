/**
 * AI가 그려주는 마인드맵 — 화이트보드 애니메이션 (NND 오피스 public/ai-draw.js를 클로드 오피스에 맞게 가져옴).
 *
 * - 계획(planMindMap): 아이디어 글만으로 마인드맵 계획을 만든다 (토큰 추가 소모 없음,
 *   결정적 — 같은 아이디어는 항상 같은 지도). 중심 → 가지 → 잔가지 순으로 그린다.
 * - 재생(renderAiDraw): SVG 선이 스스로 그려지는 Vivus식 연출 + 옆에 설명문(내레이션)이
 *   한 줄씩 나온다. 재생·일시정지·다시 보기·배속·구간 이동이 된다.
 * - 손그림 느낌: sketch.js의 roughPath(흔들리는 선)를 그대로 쓴다.
 * - 움직임 줄이기 설정이면 완성된 지도를 정적으로 보여준다.
 *
 * 이 모듈은 import 시점에 document/window를 건드리지 않는다 (Node 테스트 가능).
 */

import { roughPath } from './sketch.js';

export const AIDRAW_VIEW = { w: 960, h: 600 };
export const AIDRAW_COLORS = ['#b5483c', '#3f6fae', '#4d8f63', '#b07a1e'];
const INK = '#332f29';
const MAX_BRANCHES = 4;
const MAX_CHILDREN = 2;

/** 단계별 그리기 시간(ms, 1배속) */
const DUR = { center: 1200, edge: 650, node: 850, note: 750, childEdge: 500, child: 650, finish: 900 };

function cleanText(v, max) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/** 0..1 공간의 점을 절대 좌표로 바꾼다 */
function px(p) {
  return [p[0] * AIDRAW_VIEW.w, p[1] * AIDRAW_VIEW.h];
}

/** 둥근 사각형 둘레를 따라 점을 찍는다 (0..1 공간) */
function rectPoints(cx, cy, w, h, r) {
  const x0 = cx - w / 2; const x1 = cx + w / 2;
  const y0 = cy - h / 2; const y1 = cy + h / 2;
  const pts = [];
  const steps = 5;
  for (let i = 0; i <= steps; i += 1) pts.push([x0 + r + ((x1 - r) - (x0 + r)) * (i / steps), y0]);
  for (let i = 1; i <= 3; i += 1) pts.push([x1, y0 + r + ((y1 - r) - (y0 + r)) * (i / 3)]);
  for (let i = 1; i <= steps; i += 1) pts.push([x1 - r - ((x1 - r) - (x0 + r)) * (i / steps), y1]);
  for (let i = 1; i <= 3; i += 1) pts.push([x0, y1 - r - ((y1 - r) - (y0 + r)) * (i / 3)]);
  return pts.map(([x, y]) => [x / AIDRAW_VIEW.w, y / AIDRAW_VIEW.h]);
}

/** 타원 둘레를 따라 점을 찍는다 — 손그림 얼룩(블롭)용 */
function ellipsePoints(cx, cy, rx, ry, seed) {
  const pts = [];
  const n = 24;
  for (let i = 0; i < n; i += 1) {
    const a = (i / n) * Math.PI * 2;
    const wob = 1 + Math.sin(i * 2.3 + seed * 1.7) * 0.03;
    pts.push([(cx + Math.cos(a) * rx * wob) / AIDRAW_VIEW.w, (cy + Math.sin(a) * ry * wob) / AIDRAW_VIEW.h]);
  }
  return pts;
}

/** 글자를 최대 글자 수 단위로 최대 2줄로 나눈다 (긴 제목이 노드 밖으로 안 삐져나가게) */
function wrapLines(text, maxPerLine) {
  const words = String(text).split(' ').filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) { cur = w; continue; }
    if ((cur + ' ' + w).length <= maxPerLine) cur += ` ${w}`;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  const out = [];
  for (const ln of lines) {
    for (let i = 0; i < ln.length; i += maxPerLine) out.push(ln.slice(i, i + maxPerLine));
  }
  return out.slice(0, 2);
}

/** 글자 길이에 맞춘 노드 너비 (한글은 글자당 글자 크기와 비슷하게 넓다) */
function nodeW(lines, fs, min = 120, max = 250) {
  const longest = Math.max(0, ...lines.map((l) => l.length));
  return clamp(Math.round(longest * fs * 0.95 + 44), min, max);
}

/** 설명문을 짧은 절들로 나눈다 */
export function splitClauses(text) {
  const src = String(text ?? '');
  if (!src.trim()) return [];
  // 줄바꿈을 공백으로 합치기 전에 먼저 나누어야 절이 살아남는다
  const parts = src.split(/[\n·•,，、;；。.!?？!]+/).map((s) => cleanText(s, 26)).filter(Boolean);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const t = p.length > 26 ? p.slice(0, 26) : p;
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
    if (out.length >= 8) break;
  }
  return out;
}

const GENERIC_BRANCHES = [
  { title: '목적', detail: '왜 필요한지' },
  { title: '방법', detail: '어떻게 할지' },
  { title: '기대 효과', detail: '되면 뭐가 좋아지는지' },
  { title: '다음 단계', detail: '바로 할 일' },
];

/** 아이디어 글에서 마인드맵 가지를 뽑는다 (결정적) */
export function extractBranches(idea) {
  const title = cleanText(idea && idea.title, 40);
  const clauses = splitClauses(idea && idea.description);
  if (clauses.length >= 2) {
    const branches = [];
    for (let i = 0; i < clauses.length && branches.length < MAX_BRANCHES; i += 2) {
      const head = clauses[i];
      const detail = clauses[i + 1] || '';
      branches.push({ title: head, detail });
    }
    if (branches.length) return branches;
  }
  if (clauses.length === 1) {
    return [
      { title: clauses[0], detail: '' },
      { title: '기대 효과', detail: title ? `“${title}”이 되면 뭐가 좋아지는지` : '되면 뭐가 좋아지는지' },
    ];
  }
  return GENERIC_BRANCHES.slice(0, MAX_BRANCHES).map((b) => ({ ...b }));
}

/**
 * 아이디어 → 마인드맵 그리기 계획 (순수 함수, 토큰 소모 없음)
 * @param {{ title?: string, description?: string, byName?: string }} idea
 * @returns {{ title: string, byName: string, steps: Array, totalMs: number }}
 */
export function planMindMap(idea) {
  const title = cleanText(idea && idea.title, 40) || '아이디어';
  const byName = cleanText(idea && idea.byName, 20) || 'AI';
  const branches = extractBranches({ title, description: idea && idea.description });
  const cx = AIDRAW_VIEW.w / 2;
  const cy = AIDRAW_VIEW.h / 2;
  const centerLines = wrapLines(title, 20);
  const rx = clamp(Math.round(Math.max(0, ...centerLines.map((l) => l.length)) * 10 + 76), 130, 215);
  const ry = centerLines.length > 1 ? 68 : 56;
  const steps = [];
  let t = 0;
  const push = (step) => {
    steps.push({ ...step, start: t, end: t + step.dur });
    t += step.dur;
  };

  push({
    kind: 'center', id: 'center', cx, cy, rx, ry, lines: centerLines,
    text: title,
    say: `핵심은 “${title}”예요. 이걸 중심으로 지도를 그려 볼게요.`,
    dur: DUR.center,
  });

  const n = branches.length;
  const angles = n === 1 ? [0] : n === 2 ? [-90, 90] : n === 3 ? [-90, 30, 150] : [-90, 0, 90, 180];
  branches.forEach((b, bi) => {
    const color = AIDRAW_COLORS[bi % AIDRAW_COLORS.length];
    const ang = (angles[bi] * Math.PI) / 180;
    const cos = Math.cos(ang);
    const sin = Math.sin(ang);
    const nx = cx + cos * 300;
    const ny = cy + sin * 185;
    const nodeLines = wrapLines(b.title, 12);
    const nw = nodeW(nodeLines, 15);
    const nh = nodeLines.length > 1 ? 64 : 46;
    const from = [cx + cos * rx * 0.92, cy + sin * ry * 0.92];
    const to = [nx - cos * (nw / 2 + 8), ny - sin * (nh / 2 + 8)];
    const edgeId = `edge-${bi}`;
    push({
      kind: 'edge', id: edgeId, from, to, color,
      say: `${b.title} 쪽으로 가지를 뻗어요.`,
      dur: DUR.edge,
    });
    push({
      kind: 'node', id: `node-${bi}`, cx: nx, cy: ny, w: nw, h: nh, color, lines: nodeLines,
      text: b.title,
      say: `“${b.title}” — 이 가지부터 볼게요.`,
      dur: DUR.node,
    });
    if (b.detail) {
      push({
        kind: 'note', id: `note-${bi}`, x: nx, y: ny + nh / 2 + 22,
        text: b.detail,
        say: b.detail,
        dur: DUR.note,
      });
    }
    // 잔가지: 설명 절을 덜어낸 게 아니라, 가지 제목을 구체화하는 한두 줄
    const kids = splitClauses(b.detail).filter((c) => c !== b.title).slice(0, MAX_CHILDREN);
    kids.forEach((kid, ki) => {
      const perp = [-sin, cos];
      const off = kids.length > 1 ? (ki === 0 ? -42 : 42) : 0;
      const kx = clamp(nx + cos * 158 + perp[0] * off, 80, AIDRAW_VIEW.w - 80);
      const ky = clamp(ny + sin * 102 + perp[1] * off, 56, AIDRAW_VIEW.h - 56);
      const childLines = wrapLines(kid, 11);
      const kw = nodeW(childLines, 13, 96, 210);
      const kh = childLines.length > 1 ? 52 : 36;
      push({
        kind: 'child-edge', id: `cedge-${bi}-${ki}`,
        from: [nx + cos * (nw / 2 + 4), ny + sin * (nh / 2 + 4)],
        to: [kx - cos * (kw / 2 + 6), ky - sin * (kh / 2 + 6)],
        color,
        say: '',
        dur: DUR.childEdge,
      });
      push({
        kind: 'child', id: `child-${bi}-${ki}`, cx: kx, cy: ky, w: kw, h: kh, color, lines: childLines,
        text: kid,
        say: `${kid} — 이렇게 이어져요.`,
        dur: DUR.child,
      });
    });
  });

  push({
    kind: 'finish', id: 'finish',
    say: `이렇게 “${title}” 마인드맵이 완성됐어요. ${n}개 갈래로 정리했어요.`,
    dur: DUR.finish,
  });

  return { title, byName, steps, totalMs: t };
}

/** 여러 줄 텍스트를 SVG tspan으로 만든다 */
function multiLineText(lines, cx, cy, fs) {
  const ls = lines && lines.length ? lines : [''];
  const startY = cy - ((ls.length - 1) * fs * 0.62) + fs * 0.36;
  return ls.map((ln, i) => (i === 0
    ? `<tspan x="${cx}" y="${startY.toFixed(1)}">${esc(ln)}</tspan>`
    : `<tspan x="${cx}" dy="${(fs * 1.24).toFixed(1)}">${esc(ln)}</tspan>`)).join('');
}

/** 한 단계를 SVG 조각으로 만든다 (정적 최종 상태용) */
function stepSVG(step, seed) {
  if (step.kind === 'center') {
    const d = `${roughPath(ellipsePoints(step.cx, step.cy, step.rx, step.ry, seed), AIDRAW_VIEW.w, AIDRAW_VIEW.h, seed)} Z`;
    return `<path d="${d}" fill="#fff8ea" fill-opacity="0.9" stroke="${INK}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<text x="${step.cx}" y="${step.cy}" text-anchor="middle" font-size="19" font-weight="700" fill="${INK}">${multiLineText(step.lines || [step.text], step.cx, step.cy, 19)}</text>`;
  }
  if (step.kind === 'edge' || step.kind === 'child-edge') {
    const mx = (step.from[0] + step.to[0]) / 2;
    const my = (step.from[1] + step.to[1]) / 2 - 6;
    const d = roughPath(
      [[step.from[0] / AIDRAW_VIEW.w, step.from[1] / AIDRAW_VIEW.h], [mx / AIDRAW_VIEW.w, my / AIDRAW_VIEW.h], [step.to[0] / AIDRAW_VIEW.w, step.to[1] / AIDRAW_VIEW.h]],
      AIDRAW_VIEW.w, AIDRAW_VIEW.h, seed,
    );
    return `<path d="${d}" fill="none" stroke="${step.color}" stroke-width="${step.kind === 'edge' ? 3 : 2.4}" stroke-linecap="round"/>`;
  }
  if (step.kind === 'node' || step.kind === 'child') {
    const d = `${roughPath(rectPoints(step.cx, step.cy, step.w, step.h, 12), AIDRAW_VIEW.w, AIDRAW_VIEW.h, seed)} Z`;
    const fs = step.kind === 'node' ? 15 : 13;
    return `<path d="${d}" fill="#fffdf7" fill-opacity="0.96" stroke="${step.color}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>`
      + `<text x="${step.cx}" y="${step.cy}" text-anchor="middle" font-size="${fs}" font-weight="${step.kind === 'node' ? 700 : 600}" fill="${INK}">${multiLineText(step.lines || [step.text], step.cx, step.cy, fs)}</text>`;
  }
  if (step.kind === 'note') {
    return `<text x="${step.x}" y="${step.y}" text-anchor="middle" font-size="13" font-style="italic" fill="#766c5c">${esc(step.text)}</text>`;
  }
  return '';
}

/** 계획 전체를 정적 최종 SVG + 내레이션 목록으로 만든다 (움직임 줄이기·미리보기·테스트용) */
export function aiDrawHTML(plan) {
  const p = plan && Array.isArray(plan.steps) ? plan : planMindMap(plan);
  const art = p.steps.filter((s) => s.kind !== 'finish').map((s, i) => stepSVG(s, i + 1)).join('');
  const lines = p.steps.filter((s) => s.say).map((s) => `<li>${esc(s.say)}</li>`).join('');
  return `<div class="aidraw aidraw-static" data-testid="aidraw-static">
    <svg class="aidraw-stage" viewBox="0 0 ${AIDRAW_VIEW.w} ${AIDRAW_VIEW.h}" width="100%" role="img" aria-label="AI가 그린 마인드맵 — ${esc(p.title)}" xmlns="http://www.w3.org/2000/svg">${art}</svg>
    <ol class="aidraw-script">${lines}</ol>
  </div>`;
}

/** 재생기: 한 단계를 진행률(0..1)에 따라 그린다 */
function applyStep(el, step, prog) {
  if (!el) return;
  const p = clamp(prog, 0, 1);
  const e = p < 1 ? 1 - (1 - p) * (1 - p) : 1; // ease-out
  if (step.kind === 'note') {
    el.style.opacity = String(p);
    el.style.transform = `translateY(${(1 - p) * 6}px)`;
    return;
  }
  if (step.kind === 'finish') return;
  const paths = el.querySelectorAll('path');
  paths.forEach((path) => {
    path.style.strokeDashoffset = String(1 - e);
  });
  const texts = el.querySelectorAll('text');
  texts.forEach((tx) => {
    tx.style.opacity = p > 0.55 ? String(clamp((p - 0.55) / 0.45, 0, 1)) : '0';
  });
}

function fmtMs(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

function prefersReducedMotion() {
  try {
    return typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/**
 * AI 그리기 재생기를 컨테이너에 붙인다.
 * @param {HTMLElement} container
 * @param {{ title: string, byName: string, steps: Array, totalMs: number }} plan
 * @param {{ autoplay?: boolean, static?: boolean }} opts
 * @returns {{ play, pause, replay, seek, setSpeed, destroy, el, plan }}
 */
export function renderAiDraw(container, plan, opts = {}) {
  if (!container || typeof document === 'undefined') throw new Error('AI 그리기에는 화면이 필요해요.');
  const p = plan && Array.isArray(plan.steps) ? plan : planMindMap(plan);
  const isStatic = opts.static === true || prefersReducedMotion();
  const saySteps = p.steps.filter((s) => s.say);

  container.innerHTML = `<div class="aidraw" data-testid="aidraw-player">
    <div class="aidraw-stage-wrap">
      <svg class="aidraw-stage" viewBox="0 0 ${AIDRAW_VIEW.w} ${AIDRAW_VIEW.h}" width="100%" role="img" aria-label="AI가 그린 마인드맵 — ${esc(p.title)}" xmlns="http://www.w3.org/2000/svg"></svg>
    </div>
    <div class="aidraw-narration" data-testid="aidraw-narration"><span class="aidraw-speaker">🎨 ${esc(p.byName)}</span><span class="aidraw-say"></span></div>
    ${isStatic ? `<ol class="aidraw-script">${saySteps.map((s) => `<li>${esc(s.say)}</li>`).join('')}</ol>` : ''}
    <div class="aidraw-controls">
      <button type="button" class="btn btn-sm btn-primary" data-aidraw="play">▶ 재생</button>
      <button type="button" class="btn btn-sm" data-aidraw="replay">↺ 다시 보기</button>
      <button type="button" class="btn btn-sm" data-aidraw="speed">1배속</button>
      <div class="aidraw-progress" role="slider" aria-label="그리기 진행" tabindex="0"><div class="aidraw-progress-fill"></div></div>
      <span class="aidraw-time tiny muted">0:00 / ${fmtMs(p.totalMs)}</span>
    </div>
    <div class="aidraw-dots" role="group" aria-label="그리기 구간">${p.steps.map((s, i) => `<button type="button" class="aidraw-dot" data-step="${i}" aria-label="${esc(s.kind)} 구간" title="${esc(s.say || s.kind)}"></button>`).join('')}</div>
  </div>`;

  const root = container.querySelector('.aidraw');
  const svg = root.querySelector('.aidraw-stage');
  const sayEl = root.querySelector('.aidraw-say');
  const playBtn = root.querySelector('[data-aidraw="play"]');
  const replayBtn = root.querySelector('[data-aidraw="replay"]');
  const speedBtn = root.querySelector('[data-aidraw="speed"]');
  const progressEl = root.querySelector('.aidraw-progress');
  const fillEl = root.querySelector('.aidraw-progress-fill');
  const timeEl = root.querySelector('.aidraw-time');

  // 단계별 <g>를 만들고 선은 pathLength=1 로 그리기 준비
  const stepEls = p.steps.map((s, i) => {
    const g = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    g.setAttribute('class', `aidraw-step aidraw-${s.kind}`);
    g.innerHTML = stepSVG(s, i + 1);
    g.querySelectorAll('path').forEach((path) => {
      path.setAttribute('pathLength', '1');
      path.style.strokeDasharray = '1';
      path.style.strokeDashoffset = '1';
    });
    g.querySelectorAll('text').forEach((tx) => { tx.style.opacity = '0'; });
    svg.appendChild(g);
    return g;
  });

  let raf = null;
  let lastTs = null;
  let t = 0;
  let speed = 1;
  let playing = false;
  let destroyed = false;

  function currentSay(now) {
    let say = '';
    for (const s of p.steps) {
      if (s.start <= now && s.say) say = s.say;
    }
    return say;
  }

  function apply(now) {
    p.steps.forEach((s, i) => {
      const prog = s.dur > 0 ? (now - s.start) / s.dur : 1;
      applyStep(stepEls[i], s, prog);
    });
    if (sayEl) sayEl.textContent = currentSay(now) || '그림을 준비하는 중…';
    if (fillEl) fillEl.style.width = `${clamp((now / Math.max(1, p.totalMs)) * 100, 0, 100)}%`;
    if (timeEl) timeEl.textContent = `${fmtMs(now)} / ${fmtMs(p.totalMs)}`;
    root.querySelectorAll('.aidraw-dot').forEach((d, i) => {
      const s = p.steps[i];
      d.classList.toggle('is-done', now >= s.end);
      d.classList.toggle('is-now', now >= s.start && now < s.end);
    });
    if (playBtn) playBtn.textContent = playing ? '⏸ 일시정지' : (now >= p.totalMs ? '↺ 다시 보기' : '▶ 재생');
  }

  function tick(ts) {
    if (!playing || destroyed) return;
    if (lastTs == null) lastTs = ts;
    t = Math.min(p.totalMs, t + (ts - lastTs) * speed);
    lastTs = ts;
    apply(t);
    if (t >= p.totalMs) {
      playing = false;
      apply(t);
      return;
    }
    raf = requestAnimationFrame(tick);
  }

  function play() {
    if (destroyed || isStatic) return;
    if (t >= p.totalMs) t = 0;
    playing = true;
    lastTs = null;
    apply(t);
    raf = requestAnimationFrame(tick);
  }

  function pause() {
    playing = false;
    if (raf != null) cancelAnimationFrame(raf);
    raf = null;
    lastTs = null;
    apply(t);
  }

  function seek(ms) {
    t = clamp(ms, 0, p.totalMs);
    lastTs = null;
    apply(t);
  }

  function setSpeed(next) {
    speed = next === 2 ? 2 : 1;
    if (speedBtn) speedBtn.textContent = `${speed}배속`;
  }

  playBtn.addEventListener('click', () => (playing ? pause() : play()));
  replayBtn.addEventListener('click', () => { seek(0); play(); });
  speedBtn.addEventListener('click', () => setSpeed(speed === 1 ? 2 : 1));
  progressEl.addEventListener('click', (ev) => {
    const r = progressEl.getBoundingClientRect();
    if (r.width > 0) seek(((ev.clientX - r.left) / r.width) * p.totalMs);
  });
  root.querySelectorAll('.aidraw-dot').forEach((d) => {
    d.addEventListener('click', () => {
      const i = Number(d.dataset.step);
      if (Number.isFinite(i) && p.steps[i]) { seek(p.steps[i].start); play(); }
    });
  });

  if (isStatic) {
    seek(p.totalMs);
  } else if (opts.autoplay !== false) {
    play();
  } else {
    apply(0);
  }

  return {
    el: root,
    plan: p,
    play,
    pause,
    replay() { seek(0); play(); },
    seek,
    setSpeed,
    get time() { return t; },
    get playing() { return playing; },
    destroy() {
      destroyed = true;
      playing = false;
      if (raf != null) cancelAnimationFrame(raf);
      raf = null;
    },
  };
}
