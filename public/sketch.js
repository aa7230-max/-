/**
 * 스케치 — Excalidraw식 손그림 (NND 오피스 public/sketch.js의 핵심을 클로드 오피스에 맞게 가져옴).
 *
 * 획 형식: { c: '#332f29', w: 2.5, kind: 'pen', p: [[x, y], ...] } — 좌표는 0..1 정규화.
 * - pen: 자유곡선 · highlighter: 반투명 형광펜 · memo: 손글씨 메모 · arrow: 직선 화살표
 * - stamp: 도장(폰 화면 틀 / 카드·박스) · eraser: 닿은 획 지우기 (mountSketchPad에서 처리)
 * 이 모듈은 import 시점에 document/window를 건드리지 않는다 (Node 테스트 가능).
 */

export const SKETCH_COLORS = ['#332f29', '#b5483c', '#3f6fae', '#4d8f63', '#b07a1e'];
export const SKETCH_HIGHLIGHT_COLORS = ['#ffe45e', '#ffb3d9', '#a8e6a1', '#9fd8ff'];
export const SKETCH_WIDTHS = [1.5, 2.5, 4];
export const SKETCH_MAX_STROKES = 200;
export const SKETCH_MAX_POINTS = 800;
export const SKETCH_MEMO_MAX = 200;
export const SKETCH_PNG_MAX_BYTES = 700_000;
const SKETCH_KINDS = ['pen', 'highlighter', 'memo', 'arrow', 'stamp'];
/** stamp(도장) 모양 — 폰 화면 틀 / 카드·박스 (v3.0) */
export const SKETCH_STAMPS = ['phone', 'box'];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

function clampNum(v, lo, hi, fallback) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(lo, Math.min(hi, n));
}

function cleanText(v, max) {
  return String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** 서버·클라이언트 공용 검증 — 이상한 값은 버리고 깨끗한 획만 남긴다 */
export function normalizeStrokes(input) {
  if (!Array.isArray(input)) return [];
  const out = [];
  for (const s of input) {
    if (!s || typeof s !== 'object' || !Array.isArray(s.p)) continue;
    const kind = SKETCH_KINDS.includes(s.kind) ? s.kind : (s.arrow === true ? 'arrow' : 'pen');
    // 메모는 앵커 1점 + 글자
    if (kind === 'memo') {
      const text = cleanText(s.text, SKETCH_MEMO_MAX);
      if (!text) continue;
      const pt = s.p[0];
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = clampNum(pt[0], 0, 1, NaN);
      const y = clampNum(pt[1], 0, 1, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      out.push({
        kind: 'memo',
        text,
        c: typeof s.c === 'string' && HEX_RE.test(s.c) ? s.c.toLowerCase() : '#332f29',
        w: clampNum(s.w, 1, 8, 2.5),
        p: [[x, y]],
      });
      if (out.length >= SKETCH_MAX_STROKES) break;
      continue;
    }
    // 도장: 두 점(시작·끝)으로 크기를 정한다. 폰 틀은 세로로 긴 기본 비율을 지킨다.
    if (kind === 'stamp') {
      const shape = SKETCH_STAMPS.includes(s.shape) ? s.shape : 'box';
      const raw = (s.p || []).filter((pt) => Array.isArray(pt) && pt.length >= 2);
      const clampPt = (pt) => [clampNum(pt[0], 0, 1, NaN), clampNum(pt[1], 0, 1, NaN)];
      const a = raw.length ? clampPt(raw[0]) : [NaN, NaN];
      const b = raw.length > 1 ? clampPt(raw[raw.length - 1]) : a;
      if (!a.every(Number.isFinite) || !b.every(Number.isFinite)) continue;
      const p = [[Math.min(a[0], b[0]), Math.min(a[1], b[1])], [Math.max(a[0], b[0]), Math.max(a[1], b[1])]];
      // 너무 작으면 기본 크기로 (탭만 해도 하나 찍히게)
      const minW = shape === 'phone' ? 0.12 : 0.14;
      const minH = shape === 'phone' ? 0.24 : 0.09;
      if (p[1][0] - p[0][0] < minW) p[1][0] = Math.min(1, p[0][0] + minW);
      if (p[1][1] - p[0][1] < minH) p[1][1] = Math.min(1, p[0][1] + minH);
      out.push({
        kind: 'stamp',
        shape,
        c: typeof s.c === 'string' && HEX_RE.test(s.c) ? s.c.toLowerCase() : '#332f29',
        w: clampNum(s.w, 1, 8, 2.5),
        p,
      });
      if (out.length >= SKETCH_MAX_STROKES) break;
      continue;
    }
    const pts = [];
    for (const pt of s.p) {
      if (!Array.isArray(pt) || pt.length < 2) continue;
      const x = clampNum(pt[0], 0, 1, NaN);
      const y = clampNum(pt[1], 0, 1, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (pts.length && pts[pts.length - 1][0] === x && pts[pts.length - 1][1] === y) continue;
      pts.push([x, y]);
      if (pts.length >= SKETCH_MAX_POINTS) break;
    }
    if (pts.length < 2) continue;
    const isHi = kind === 'highlighter';
    const stroke = {
      kind,
      c: typeof s.c === 'string' && HEX_RE.test(s.c) ? s.c.toLowerCase() : (isHi ? '#ffe45e' : '#332f29'),
      w: isHi ? clampNum(s.w, 6, 24, 12) : clampNum(s.w, 1, 8, 2.5),
      p: pts,
    };
    // 화살표는 정확히 두 점(시작·끝)일 때만 유지 — 손그림 선은 자유곡선으로 둔다
    if (kind === 'arrow' && pts.length !== 2) stroke.kind = 'pen';
    out.push(stroke);
    if (out.length >= SKETCH_MAX_STROKES) break;
  }
  return out;
}

/** 획의 경계 상자 (0..1 좌표) — 썸네일 배치용 */
export function strokesBBox(strokes) {
  let x0 = 1; let y0 = 1; let x1 = 0; let y1 = 0; let found = false;
  for (const s of strokes || []) {
    for (const [x, y] of s.p || []) {
      found = true;
      if (x < x0) x0 = x;
      if (y < y0) y0 = y;
      if (x > x1) x1 = x;
      if (y > y1) y1 = y;
    }
  }
  return found ? { x0, y0, x1, y1 } : null;
}

/**
 * 영역(bbox) 안에 닿는 획만 뽑는다 — "스케치에서 업무 만들기"용.
 * bbox: { x0, y0, x1, y1 } (0..1). 메모는 앵커가 안에 있으면 포함.
 */
export function strokesInBBox(strokes, bbox) {
  if (!bbox) return [];
  const b = {
    x0: clampNum(bbox.x0, 0, 1, 0),
    y0: clampNum(bbox.y0, 0, 1, 0),
    x1: clampNum(bbox.x1, 0, 1, 1),
    y1: clampNum(bbox.y1, 0, 1, 1),
  };
  if (b.x1 < b.x0) [b.x0, b.x1] = [b.x1, b.x0];
  if (b.y1 < b.y0) [b.y0, b.y1] = [b.y1, b.y0];
  // 너무 작은 영역은 선택으로 보지 않는다
  if (b.x1 - b.x0 < 0.02 || b.y1 - b.y0 < 0.02) return [];
  return (normalizeStrokes(strokes) || []).filter((s) => (s.p || []).some(([x, y]) => x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1));
}

/** 손그림 느낌의 SVG 경로 — 점마다 작은 사인 흔들림을 준다 */
export function roughPath(points, w, h, seed = 0) {
  if (!points || points.length < 2) return '';
  const d = points.map(([x, y], i) => {
    const wob = Math.sin(i * 2.7 + seed * 1.3) * 0.9;
    const px = (x * w + wob).toFixed(1);
    const py = (y * h + Math.cos(i * 2.1 + seed) * 0.9).toFixed(1);
    return `${i === 0 ? 'M' : 'L'}${px} ${py}`;
  }).join(' ');
  return d;
}

/** 화살표 머리 — 끝점에서 뒤로 꺾인 두 짧은 선 (SVG 경로 조각) */
export function arrowHeadPath(x0, y0, x1, y1, headLen) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (!len) return '';
  const ang = Math.atan2(dy, dx);
  const h = Math.max(7, headLen || 10);
  const a1 = ang + 2.72; // ≈ 180° − 24°
  const a2 = ang - 2.72;
  const p1x = (x1 + Math.cos(a1) * h).toFixed(1);
  const p1y = (y1 + Math.sin(a1) * h).toFixed(1);
  const p2x = (x1 + Math.cos(a2) * h).toFixed(1);
  const p2y = (y1 + Math.sin(a2) * h).toFixed(1);
  return `M${p1x} ${p1y} L${x1.toFixed(1)} ${y1.toFixed(1)} L${p2x} ${p2y}`;
}

function escAttr(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** 메모 획 → SVG text + 밑줄 (손글씨 느낌) */
function memoSVG(s, w, h) {
  const [ax, ay] = s.p[0];
  const x = (ax * w).toFixed(1);
  const y = (ay * h).toFixed(1);
  const fs = Math.max(12, Math.round(s.w * 5.4));
  const tw = Math.min(w - Number(x) - 4, s.text.length * fs * 0.62);
  return `<text x="${x}" y="${y}" font-size="${fs}" fill="${s.c}" font-style="italic" font-family="'Segoe Print','Comic Sans MS',cursive" opacity="0.95">${escAttr(s.text)}</text>`
    + `<path d="M${x} ${Number(y) + 4} q ${Math.max(10, tw / 2)} 4 ${Math.max(10, tw)} 0" fill="none" stroke="${s.c}" stroke-width="1.4" stroke-linecap="round" opacity="0.6"/>`;
}

/** 도장(폰 화면 틀 · 카드/박스) → SVG — 손그림 느낌으로 둥근 모서리만 쓴다 */
function stampSVG(s, w, h) {
  const [a, b] = s.p;
  const x = a[0] * w;
  const y = a[1] * h;
  const bw = Math.max(6, (b[0] - a[0]) * w);
  const bh = Math.max(6, (b[1] - a[1]) * h);
  const r = Math.max(3, Math.min(bw, bh) * 0.12);
  const stroke = `fill="none" stroke="${s.c}" stroke-width="${s.w}" stroke-linejoin="round" opacity="0.92"`;
  let out = `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="${r.toFixed(1)}" ${stroke}/>`;
  if (s.shape === 'phone') {
    // 화면 안쪽 선 + 위쪽 스피커 홈 + 아래 홈 인디케이터
    const pad = Math.max(2, Math.min(bw, bh) * 0.05);
    out += `<rect x="${(x + pad).toFixed(1)}" y="${(y + pad * 2.4).toFixed(1)}" width="${(bw - pad * 2).toFixed(1)}" height="${(bh - pad * 3.2).toFixed(1)}" rx="${(r * 0.6).toFixed(1)}" fill="none" stroke="${s.c}" stroke-width="${Math.max(1, s.w * 0.6)}" opacity="0.5"/>`;
    out += `<line x1="${(x + bw * 0.4).toFixed(1)}" y1="${(y + pad * 1.3).toFixed(1)}" x2="${(x + bw * 0.6).toFixed(1)}" y2="${(y + pad * 1.3).toFixed(1)}" stroke="${s.c}" stroke-width="${Math.max(1, s.w * 0.7)}" opacity="0.7" stroke-linecap="round"/>`;
    out += `<line x1="${(x + bw * 0.38).toFixed(1)}" y1="${(y + bh - pad * 1.2).toFixed(1)}" x2="${(x + bw * 0.62).toFixed(1)}" y2="${(y + bh - pad * 1.2).toFixed(1)}" stroke="${s.c}" stroke-width="${Math.max(1, s.w * 0.7)}" opacity="0.7" stroke-linecap="round"/>`;
  } else {
    // 카드/박스: 머리글 줄 하나
    const head = y + Math.min(bh * 0.26, bh - 4);
    out += `<line x1="${(x + r * 0.6).toFixed(1)}" y1="${head.toFixed(1)}" x2="${(x + bw - r * 0.6).toFixed(1)}" y2="${head.toFixed(1)}" stroke="${s.c}" stroke-width="${Math.max(1, s.w * 0.6)}" opacity="0.45"/>`;
  }
  return out;
}

/** 획 배열 → 인라인 SVG 문자열 (아이디어 카드 썸네일용). 색은 검증된 hex만 쓴다. */
export function strokesToSVG(strokes, w = 320, h = 180) {
  const clean = normalizeStrokes(strokes);
  if (!clean.length) return '';
  const paths = clean.map((s, si) => {
    if (s.kind === 'memo') return memoSVG(s, w, h);
    if (s.kind === 'stamp') return stampSVG(s, w, h);
    const d = roughPath(s.p, w, h, si);
    if (!d) return '';
    if (s.kind === 'highlighter') {
      // 형광펜: 굵고 반투명한 한 겹
      return `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="${s.w}" stroke-linecap="round" stroke-linejoin="round" opacity="0.45"/>`;
    }
    // 두 겹 선: 본선 + 살짝 어긋난 옅은 선 = 손으로 그린 느낌
    let out = `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="${s.w}" stroke-linecap="round" stroke-linejoin="round" opacity="0.92"/>`
      + `<path d="${d}" fill="none" stroke="${s.c}" stroke-width="${s.w * 0.6}" stroke-linecap="round" stroke-linejoin="round" opacity="0.16" transform="translate(0.9 0.7)"/>`;
    if (s.kind === 'arrow') {
      const [ax, ay] = s.p[0];
      const [bx, by] = s.p[1];
      const head = arrowHeadPath(ax * w, ay * h, bx * w, by * h, s.w * 4);
      if (head) out += `<path d="${head}" fill="none" stroke="${s.c}" stroke-width="${s.w}" stroke-linecap="round" stroke-linejoin="round" opacity="0.92"/>`;
    }
    return out;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="auto" role="img" aria-label="아이디어 밑그림" xmlns="http://www.w3.org/2000/svg">${paths}</svg>`;
}

/** 캔버스에 획을 다시 그린다 (위젯 내부·썸네일 공용) — 자유곡선은 중간점 곡선으로 매끈하게 */
export function drawStrokes(ctx, strokes, w, h) {
  const clean = normalizeStrokes(strokes);
  ctx.clearRect(0, 0, w, h);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (let si = 0; si < clean.length; si += 1) {
    const s = clean[si];
    if (s.kind === 'memo') {
      const [ax, ay] = s.p[0];
      const fs = Math.max(12, Math.round(s.w * 5.4));
      ctx.save();
      ctx.font = `italic ${fs}px 'Segoe Print','Comic Sans MS',cursive`;
      ctx.fillStyle = s.c;
      ctx.globalAlpha = 0.95;
      ctx.fillText(s.text, ax * w, ay * h);
      ctx.globalAlpha = 0.6;
      ctx.strokeStyle = s.c;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(ax * w, ay * h + 4);
      ctx.quadraticCurveTo(ax * w + 20, ay * h + 8, ax * w + 44, ay * h + 4);
      ctx.stroke();
      ctx.restore();
      continue;
    }
    if (s.kind === 'stamp') {
      const [a, b] = s.p;
      const x = a[0] * w;
      const y = a[1] * h;
      const bw = Math.max(6, (b[0] - a[0]) * w);
      const bh = Math.max(6, (b[1] - a[1]) * h);
      const r = Math.max(3, Math.min(bw, bh) * 0.12);
      ctx.save();
      ctx.strokeStyle = s.c;
      ctx.globalAlpha = 0.92;
      ctx.lineWidth = s.w;
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') ctx.roundRect(x, y, bw, bh, r);
      else ctx.rect(x, y, bw, bh);
      ctx.stroke();
      if (s.shape === 'phone') {
        const pad = Math.max(2, Math.min(bw, bh) * 0.05);
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = Math.max(1, s.w * 0.6);
        ctx.beginPath();
        if (typeof ctx.roundRect === 'function') ctx.roundRect(x + pad, y + pad * 2.4, bw - pad * 2, bh - pad * 3.2, r * 0.6);
        else ctx.rect(x + pad, y + pad * 2.4, bw - pad * 2, bh - pad * 3.2);
        ctx.stroke();
        ctx.globalAlpha = 0.7;
        ctx.lineWidth = Math.max(1, s.w * 0.7);
        ctx.beginPath();
        ctx.moveTo(x + bw * 0.4, y + pad * 1.3);
        ctx.lineTo(x + bw * 0.6, y + pad * 1.3);
        ctx.moveTo(x + bw * 0.38, y + bh - pad * 1.2);
        ctx.lineTo(x + bw * 0.62, y + bh - pad * 1.2);
        ctx.stroke();
      } else {
        const head = y + Math.min(bh * 0.26, bh - 4);
        ctx.globalAlpha = 0.45;
        ctx.lineWidth = Math.max(1, s.w * 0.6);
        ctx.beginPath();
        ctx.moveTo(x + r * 0.6, head);
        ctx.lineTo(x + bw - r * 0.6, head);
        ctx.stroke();
      }
      ctx.restore();
      continue;
    }
    ctx.save();
    ctx.strokeStyle = s.c;
    ctx.globalAlpha = s.kind === 'highlighter' ? 0.4 : 0.92;
    ctx.lineWidth = s.w;
    ctx.beginPath();
    // 중간점 곡선: 점을 그대로 잇지 않고 부드럽게
    const pts = s.p.map(([x, y], i) => {
      const wob = Math.sin(i * 2.7 + si * 1.3) * 0.9;
      return [x * w + wob, y * h + Math.cos(i * 2.1 + si) * 0.9];
    });
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length - 1; i += 1) {
      const mx = (pts[i][0] + pts[i + 1][0]) / 2;
      const my = (pts[i][1] + pts[i + 1][1]) / 2;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    if (pts.length > 1) ctx.lineTo(pts[pts.length - 1][0], pts[pts.length - 1][1]);
    ctx.stroke();
    if (s.kind === 'highlighter') { ctx.restore(); continue; }
    // 두 겹 선의 옅은 그림자 선
    ctx.globalAlpha = 0.16;
    ctx.lineWidth = s.w * 0.6;
    ctx.save();
    ctx.translate(0.9, 0.7);
    ctx.stroke();
    ctx.restore();
    if (s.kind === 'arrow' && s.p.length === 2) {
      const [ax, ay] = s.p[0];
      const [bx, by] = s.p[1];
      const dx = bx - ax;
      const dy = by - ay;
      const len = Math.hypot(dx, dy);
      if (len) {
        const ang = Math.atan2(dy, dx);
        const hh = Math.max(7, s.w * 4);
        ctx.globalAlpha = 0.92;
        ctx.lineWidth = s.w;
        ctx.beginPath();
        ctx.moveTo(bx * w + Math.cos(ang + 2.72) * hh, by * h + Math.sin(ang + 2.72) * hh);
        ctx.lineTo(bx * w, by * h);
        ctx.lineTo(bx * w + Math.cos(ang - 2.72) * hh, by * h + Math.sin(ang - 2.72) * hh);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

/**
 * 스케치를 PNG 이미지(data URL)로 뽑는다 — 브리핑·보고서 첨부용.
 * Node(캔버스 없음)에서는 ''를 돌려준다. 너무 크면 줄여서 700KB 이내로 맞춘다.
 */
export function sketchToPNGDataURL(strokes, w = 960, h = 540) {
  if (typeof document === 'undefined') return '';
  const clean = normalizeStrokes(strokes);
  if (!clean.length) return '';
  let cw = Math.max(320, Math.min(1280, Math.round(w)));
  let ch = Math.max(180, Math.min(720, Math.round(h)));
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const cv = document.createElement('canvas');
    cv.width = cw;
    cv.height = ch;
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fffdf7';
    ctx.fillRect(0, 0, cw, ch);
    drawStrokes(ctx, clean, cw, ch);
    const url = cv.toDataURL('image/png');
    if (url.length <= SKETCH_PNG_MAX_BYTES || attempt === 2) return url;
    cw = Math.round(cw * 0.7);
    ch = Math.round(ch * 0.7);
  }
  return '';
}

/**
 * 스케치 패드 위젯 — 캔버스에 포인터로 자유롭게 그린다.
 * 도구: pen(자유곡선) · highlighter(형광펜) · memo(손글씨 메모) · arrow(직선 화살표) · eraser(지우개)
 * @param {HTMLCanvasElement} canvas
 * @param {{ color?: string, highlightColor?: string, width?: number, tool?: string, onChange?: (strokes) => void, onMemoRequest?: (point) => void, onSelect?: (bbox) => void }} opts
 * @returns {{ getStrokes, setStrokes, setColor, setHighlightColor, setWidth, setTool, getTool, setSelectMode, addMemo, undo, redo, clear, destroy }}
 */
export function mountSketchPad(canvas, opts = {}) {
  const ctx = canvas.getContext('2d');
  let strokes = [];
  let redoStack = [];
  let current = null;
  let color = SKETCH_COLORS.includes(opts.color) ? opts.color : SKETCH_COLORS[0];
  let highlightColor = SKETCH_HIGHLIGHT_COLORS.includes(opts.highlightColor) ? opts.highlightColor : SKETCH_HIGHLIGHT_COLORS[0];
  let width = clampNum(opts.width, 1, 8, 2.5);
  let tool = ['pen', 'highlighter', 'memo', 'arrow', 'eraser', 'stamp'].includes(opts.tool) ? opts.tool : 'pen';
  let stampShape = SKETCH_STAMPS.includes(opts.stampShape) ? opts.stampShape : 'phone';
  let selectMode = false;
  let selStart = null;
  let selRect = null;
  const onChange = typeof opts.onChange === 'function' ? opts.onChange : () => {};
  const onMemoRequest = typeof opts.onMemoRequest === 'function' ? opts.onMemoRequest : () => {};
  const onSelect = typeof opts.onSelect === 'function' ? opts.onSelect : () => {};

  function resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const rect = canvas.getBoundingClientRect();
    const w = Math.max(1, Math.round(rect.width * dpr));
    const h = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    redraw();
  }

  function point(ev) {
    const rect = canvas.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
      Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height)),
    ];
  }

  function drawSelection() {
    if (!selRect) return;
    const rect = canvas.getBoundingClientRect();
    ctx.save();
    ctx.strokeStyle = '#b5483c';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(selRect.x0 * rect.width, selRect.y0 * rect.height, (selRect.x1 - selRect.x0) * rect.width, (selRect.y1 - selRect.y0) * rect.height);
    ctx.setLineDash([]);
    ctx.restore();
  }

  function redraw() {
    const rect = canvas.getBoundingClientRect();
    drawStrokes(ctx, [...strokes, ...(current ? [current] : [])], rect.width, rect.height);
    drawSelection();
  }

  function commit() {
    redoStack = [];
    onChange(strokes);
  }

  /** 지우개 — 닿은 획을 통째로 지운다 (메모 포함) */
  function eraseAt(p) {
    const before = strokes.length;
    strokes = strokes.filter((s) => !(s.p || []).some(([x, y]) => Math.hypot(x - p[0], y - p[1]) < 0.028));
    if (strokes.length !== before) {
      redraw();
      return true;
    }
    return false;
  }

  function down(ev) {
    ev.preventDefault();
    canvas.setPointerCapture(ev.pointerId);
    const p = point(ev);
    if (selectMode) {
      selStart = p;
      selRect = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
      redraw();
      return;
    }
    if (tool === 'memo') {
      onMemoRequest(p);
      return;
    }
    if (tool === 'eraser') {
      if (eraseAt(p)) commit();
      current = { erasing: true, p: [p] };
      return;
    }
    if (tool === 'stamp') {
      current = { kind: 'stamp', shape: stampShape, c: color, w: width, p: [p] };
      return;
    }
    const kind = tool === 'highlighter' ? 'highlighter' : tool === 'arrow' ? 'arrow' : 'pen';
    current = {
      kind,
      c: kind === 'highlighter' ? highlightColor : color,
      w: kind === 'highlighter' ? 12 : width,
      p: [p],
    };
  }
  function move(ev) {
    if (selectMode && selStart) {
      ev.preventDefault();
      const p = point(ev);
      selRect = {
        x0: Math.min(selStart[0], p[0]), y0: Math.min(selStart[1], p[1]),
        x1: Math.max(selStart[0], p[0]), y1: Math.max(selStart[1], p[1]),
      };
      redraw();
      return;
    }
    if (!current) return;
    ev.preventDefault();
    const p = point(ev);
    if (current.erasing) {
      if (eraseAt(p)) commit();
      return;
    }
    const last = current.p[current.p.length - 1];
    if (last && last[0] === p[0] && last[1] === p[1]) return;
    current.p.push(p);
    if (current.p.length > SKETCH_MAX_POINTS) current.p.shift();
    redraw();
  }
  function up() {
    if (selectMode && selStart) {
      const r = selRect;
      selStart = null;
      if (r && r.x1 - r.x0 >= 0.02 && r.y1 - r.y0 >= 0.02) {
        selRect = null;
        redraw();
        onSelect({ x0: r.x0, y0: r.y0, x1: r.x1, y1: r.y1 });
      } else {
        selRect = null;
        redraw();
      }
      return;
    }
    if (!current) return;
    if (current.erasing) { current = null; return; }
    // 도장은 탭(한 점)만 해도 기본 크기로 하나 찍는다
    if (current.p.length >= 2 || (tool === 'stamp' && current.p.length >= 1)) {
      // 화살표 도구: 드래그한 시작·끝만 남기고 직선 화살표로 만든다
      if (tool === 'arrow') current = { kind: 'arrow', c: current.c, w: current.w, p: [current.p[0], current.p[current.p.length - 1]] };
      if (tool === 'stamp') current = { kind: 'stamp', shape: stampShape, c: current.c, w: current.w, p: [current.p[0], current.p[current.p.length - 1]] };
      strokes.push(current);
      if (strokes.length > SKETCH_MAX_STROKES) strokes.shift();
      commit();
    }
    current = null;
    redraw();
  }

  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  window.addEventListener('resize', resize);
  resize();

  return {
    getStrokes: () => strokes.map((s) => ({ ...s, p: s.p.map((p) => [...p]) })),
    setStrokes(next) {
      strokes = normalizeStrokes(next);
      redoStack = [];
      current = null;
      selRect = null;
      redraw();
      onChange(strokes);
    },
    setColor(c) { if (SKETCH_COLORS.includes(c)) color = c; },
    setHighlightColor(c) { if (SKETCH_HIGHLIGHT_COLORS.includes(c)) highlightColor = c; },
    setWidth(w) { width = clampNum(w, 1, 8, 2.5); },
    setTool(t) {
      if (['pen', 'highlighter', 'memo', 'arrow', 'eraser', 'stamp'].includes(t)) tool = t;
    },
    setStampShape(shape) {
      if (SKETCH_STAMPS.includes(shape)) stampShape = shape;
      tool = 'stamp';
    },
    getStampShape: () => stampShape,
    getTool: () => tool,
    setSelectMode(on) {
      selectMode = Boolean(on);
      selStart = null;
      selRect = null;
      redraw();
    },
    isSelectMode: () => selectMode,
    addMemo(p, text) {
      const clean = cleanText(text, SKETCH_MEMO_MAX);
      if (!clean || !Array.isArray(p) || p.length < 2) return false;
      const x = clampNum(p[0], 0, 1, NaN);
      const y = clampNum(p[1], 0, 1, NaN);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
      strokes.push({ kind: 'memo', text: clean, c: color, w: width, p: [[x, y]] });
      if (strokes.length > SKETCH_MAX_STROKES) strokes.shift();
      redraw();
      commit();
      return true;
    },
    undo() {
      const s = strokes.pop();
      if (s) { redoStack.push(s); redraw(); commit(); }
    },
    redo() {
      const s = redoStack.pop();
      if (s) { strokes.push(s); redraw(); commit(); }
    },
    clear() {
      strokes = [];
      redoStack = [];
      current = null;
      selRect = null;
      redraw();
      commit();
    },
    destroy() {
      canvas.removeEventListener('pointerdown', down);
      canvas.removeEventListener('pointermove', move);
      canvas.removeEventListener('pointerup', up);
      canvas.removeEventListener('pointercancel', up);
      window.removeEventListener('resize', resize);
    },
  };
}
