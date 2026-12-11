// 아이소메트릭(입체) 사무실 — 직육면체(상자)만으로 바닥·벽·가구·캐릭터를 그린다.
// 외부 라이브러리 없이 canvas 2D. 좌표 단위: 바닥 한 칸 = 1. x 는 오른쪽 아래, y 는 왼쪽 아래로 뻗는다.

const TW = 46; // 한 칸의 화면 너비
const TH = 23; // 한 칸의 화면 높이
const ZH = 30; // 높이 1 의 화면 픽셀
const ROOM = { w: 24, d: 14, h: 3.2 };

// o: 'x' = 책상이 벽과 나란히(직원은 +y 쪽, 화면 앞을 봄) · 'y' = 옆으로 돌린 책상(직원은 +x 쪽)
export const DESKS = [
  { kind: 'plan', x: 2.2, y: 1.6, o: 'x' },
  { kind: 'dev', x: 7.6, y: 1.3, o: 'x' },
  { kind: 'test', x: 13.4, y: 2.3, o: 'x' },
  { kind: 'review', x: 1.0, y: 7.2, o: 'y' },
  { kind: 'record', x: 19.0, y: 6.0, o: 'y' },
  { kind: 'secretary', x: 4.0, y: 9.8, o: 'x' },
  { kind: 'muse', x: 17.0, y: 2.0, o: 'x' },
];
const CEO = { x: 10.4, y: 11.0, w: 3.0, d: 1.4 }; // 대표석 — 보고서가 날아오는 곳

// 화면에 쓰는 직원 이름(앱 다른 곳과 같은 이름)
export const STAFF = [
  { role: 'planner', name: '토리', desk: 'plan', kinds: ['plan'], label: '🧭 토리 · 기획' },
  { role: 'developer', name: '모모', desk: 'dev', kinds: ['dev'], label: '🛠️ 모모 · 개발' },
  { role: 'tester', name: '테오', desk: 'test', kinds: ['test'], label: '🧪 테오 · 시험' },
  { role: 'reviewer', name: '루미', desk: 'review', kinds: ['review'], label: '🔍 루미 · 검수' },
  { role: 'recorder', name: '도담', desk: 'record', kinds: ['record'], label: '✍️ 도담 · 기록' },
  { role: 'secretary', name: '하나', desk: 'secretary', kinds: ['lesson', 'tidy'], label: '📋 하나 · 비서' },
  { role: 'muse', name: 'Muse', desk: 'muse', kinds: ['plan', 'dev'], label: '✨ Muse · 기획+개발' },
];
const BY_DESK = Object.fromEntries(STAFF.map((st) => [st.desk, st]));
const deskOfRole = (role) => (STAFF.find((st) => st.role === role || st.desk === role) || {}).desk;
const MEETING = { x: 8.2, y: 6.6, w: 4.2, d: 2.2 };

// 소통방에서 말하는 직원 → 회의 테이블 의자 자리 (뒷줄 3 · 앞줄 2)
const CHATTERS = ['plan', 'dev', 'test', 'review', 'record', 'muse'];
const MEET_SPOTS = [[8.63, 5.78], [9.93, 5.78], [11.23, 5.78], [8.63, 8.88], [9.93, 8.88], [11.23, 8.88]]
  .map(([x, y]) => ({ x, y, face: 'x', sit: true, seat: 0.42, at: 'meeting' }));
// 한가할 때 가는 곳
const IDLE_SPOTS = [
  { key: 'coffee', x: 1.1, y: 10.5, face: 'y', at: 'coffee' },
  { key: 'water', x: 1.0, y: 12.4, face: 'y', at: 'water' },
  { key: 'board', x: 0.9, y: 3.3, face: 'y', at: 'board' },
  { key: 'bean', x: 21.6, y: 10.85, face: 'x', sit: true, seat: 0.55, at: 'lounge' },
  { key: 'lounge1', x: 17.2, y: 9.7, face: 'x', at: 'lounge' },
  { key: 'lounge2', x: 19.3, y: 9.8, face: 'x', at: 'lounge' },
  { key: 'books', x: 17.6, y: 0.9, face: 'x', at: 'books' },
  { key: 'window', x: 11.2, y: 0.5, face: 'x', at: 'window' },
];
// 0토큰 혼잣말 (모델 호출 없음)
const BANTER = {
  desk: ['음… 다음 카드 뭐였더라', '모니터 각도 좋다 😌', '키보드 소리 좋아', '메모 정리 중~', '오늘 할 일 확인!'],
  coffee: ['커피 한 잔 ☕', '라떼 vs 아메리카노…', '카페인 충전 중'],
  water: ['물 마시자 💧', '수분 보충!'],
  board: ['칠판 아이디어 좋은데?', '이거 목표로 하면 좋겠다', '🤔 이건 어떻게 만들지'],
  lounge: ['잠깐 쉬어요 🛋️', '빈백 최고…', '다음 회의 언제지?'],
  books: ['이 책 재밌겠다 📚', '설계 책 좀 볼까'],
  window: ['날씨 좋네 ☀️', '밖에 구름 예쁘다'],
};
const BANTER_OFF = ['맥 브릿지 꺼져서 쉬는 중…', '대표님 맥이 켜지면 일할게요', '🔌 연결 기다리는 중', 'zZ…'];
// 일 종류별 보통 걸리는 시간(초) — 생각 % 추정에 씀
const TYPICAL = { plan: 90, dev: 240, test: 60, review: 45, record: 40, chat: 25, lesson: 20, tidy: 30 };

// 직원마다 조금씩 다른 모습 — 몸은 모두 클로드 주황 블록
const LOOK = {
  plan: { hat: 'cap', hatC: '#2d3f66', pants: '#34466b', eyes: 'bars' },
  dev: { hat: 'beanie', hatC: '#3f7d4e', pants: '#3b4a3c', eyes: 'square' },
  test: { hat: 'helmet', hatC: '#e9b92f', pants: '#7a6a4f', eyes: 'worried' },
  review: { hat: null, hatC: null, pants: '#4a4a52', eyes: 'glasses' },
  record: { hat: 'beret', hatC: '#c2413b', pants: '#6b3d4f', eyes: 'happy' },
  secretary: { hat: 'bow', hatC: '#e26d9a', pants: '#5a4a6b', eyes: 'bars' },
  muse: { hat: 'cap', hatC: '#7c5cff', pants: '#5a4a6b', eyes: 'happy' },
};
const ORANGE = '#d97757';
const INK = '#1f1a17';

function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(v * f)));
  return `#${[ch(n >> 16), ch((n >> 8) & 255), ch(n & 255)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

export function createOffice(canvas, getState) {
  const ctx = canvas.getContext('2d');
  let ox = 0;
  let oy = 0;
  const iso = (x, y, z) => [ox + (x - y) * (TW / 2), oy + (x + y) * (TH / 2) - z * ZH];

  const LW = 1000; // 논리 크기 (화면 밀도에 맞춰 실제 픽셀은 더 크게)
  const LH = 560;
  const S = Math.min(2, Math.max(1, Math.round(globalThis.devicePixelRatio || 1)));
  canvas.width = LW * S;
  canvas.height = LH * S;
  const reduce = globalThis.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  const flights = []; // 서류가 날아가는 애니메이션
  let lastBusy = null;
  let ceoPile = 0; // 대표석에 쌓인 서류
  const talk = {}; // 책상 종류 → { text, until }

  function poly(pts, fill, stroke, lw = 1) {
    ctx.beginPath();
    pts.forEach(([x, y, z], i) => { const [sx, sy] = iso(x, y, z); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
    ctx.closePath();
    if (fill) { ctx.fillStyle = fill; ctx.fill(); }
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
  }
  const flat = (x, y, w, d, c, z = 0.002) => poly([[x, y, z], [x + w, y, z], [x + w, y + d, z], [x, y + d, z]], c);

  // 상자 하나: 보이는 세 면(위·앞왼쪽·앞오른쪽)만 칠한다
  function box(b) {
    const { x, y, z, w, d, h, c } = b;
    const edge = b.edge === undefined ? 'rgba(0,0,0,.12)' : b.edge;
    poly([[x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]], shade(c, 0.86), edge);
    poly([[x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]], shade(c, 0.7), edge);
    poly([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], shade(c, 1.08), edge);
    if (b.after) b.after();
  }

  // ── 클로드 직원 ──
  // 의자에 앉은 주황 블록. face: 'x' 면 +y 쪽 면에, 'y' 면 +x 쪽 면에 얼굴이 있다.
  // pose: 'busy'(앉아서 일함) · 'sit'(앉아 쉼) · 'stand'(서 있음) · 'walk'(걷는 중). seat 는 앉는 높이.
  function chair(list, cx, cy, face) {
    const W = 0.58;
    const D = 0.58;
    const seat = 0.38;
    list.push({ x: cx + W / 2 - 0.06, y: cy + D / 2 - 0.06, z: 0, w: 0.12, d: 0.12, h: seat, c: '#3a3f47', edge: null });
    list.push({ x: cx - 0.06, y: cy - 0.06, z: seat, w: W + 0.12, d: D + 0.12, h: 0.08, c: '#4b5563' });
    if (face === 'x') list.push({ x: cx - 0.06, y: cy - 0.2, z: seat, w: W + 0.12, d: 0.1, h: 0.72, c: '#4b5563' });
    else list.push({ x: cx - 0.2, y: cy - 0.06, z: seat, w: 0.1, d: D + 0.12, h: 0.72, c: '#4b5563' });
  }

  // 작고 둥글둥글한 캐릭터: 몸 0.72 → 0.56칸, 큰 눈·볼터치·기분별 입.
  // pose: 'busy'(타자) · 'sit' · 'stand' · 'walk' · 'celebrate'(기뻐하기)
  // mood: 'idle' · 'busy' · 'wait' · 'celebrate' — 표정·입 모양이 바뀐다.
  function claude(list, cx, cy, kind, face, pose, t, seat = 0.38, mood = 'idle') {
    const L = LOOK[kind];
    const W = 0.56;
    const D = 0.56;
    const busy = pose === 'busy';
    const sitting = busy || pose === 'sit';
    const walking = pose === 'walk';
    const step = walking ? Math.sin(t / 110) : 0;
    let bz;
    if (sitting) {
      const lift = busy ? Math.abs(Math.sin(t / 160)) * 0.07 : Math.sin(t / 900 + cx * 3) * 0.05; // 숨쉬기: 가만히 있어도 몸이 천천히 오르내린다
      bz = seat + 0.08 + lift;
      // 다리(바지 색) — 의자에서 앞으로 내려온다
      const legs = face === 'x'
        ? [[cx + 0.1, cy + D - 0.1], [cx + W - 0.28, cy + D - 0.1]]
        : [[cx + W - 0.1, cy + 0.1], [cx + W - 0.1, cy + D - 0.28]];
      for (const [lx, ly] of legs) list.push({ x: lx, y: ly, z: 0, w: 0.18, d: 0.18, h: seat + 0.02, c: L.pants, edge: null });
    } else {
      const legH = 0.32;
      bz = legH + (walking ? Math.abs(step) * 0.04 : 0);
      const legs = face === 'x'
        ? [[cx + 0.12, cy + 0.27], [cx + W - 0.3, cy + 0.27]]
        : [[cx + 0.27, cy + 0.12], [cx + 0.27, cy + D - 0.3]];
      legs.forEach(([lx, ly], i) => {
        const up = walking ? Math.max(0, (i ? -step : step)) * 0.1 : 0;
        list.push({ x: lx, y: ly, z: up, w: 0.18, d: 0.18, h: legH - up + 0.02, c: L.pants, edge: null });
      });
    }

    // 바지 띠 + 몸통
    if (pose === 'celebrate') bz += Math.abs(Math.sin(t / 130)) * 0.22; // 기뻐서 통통 튐 (완료 축하)
    list.push({ x: cx, y: cy, z: bz, w: W, d: D, h: 0.12, c: L.pants });
    const tz = bz + 0.12;
    const TH_ = 0.42;
    const swing = pose === 'celebrate' ? 0 : busy ? Math.sin(t / 70) * 0.09 : (walking ? step * 0.08 : 0);
    if (pose === 'celebrate') {
      // 만세! 두 팔을 위로
      if (face === 'x') {
        list.push({ x: cx - 0.05, y: cy + 0.18, z: tz + 0.42, w: 0.11, d: 0.16, h: 0.2, c: ORANGE, edge: null });
        list.push({ x: cx + W - 0.06, y: cy + 0.18, z: tz + 0.42, w: 0.11, d: 0.16, h: 0.2, c: ORANGE, edge: null });
      } else {
        list.push({ x: cx + 0.18, y: cy - 0.05, z: tz + 0.42, w: 0.16, d: 0.11, h: 0.2, c: ORANGE, edge: null });
        list.push({ x: cx + 0.18, y: cy + D - 0.06, z: tz + 0.42, w: 0.16, d: 0.11, h: 0.2, c: ORANGE, edge: null });
      }
    } else if (face === 'x') {
      list.push({ x: cx - 0.11, y: cy + 0.2, z: tz + 0.1 + swing, w: 0.11, d: 0.16, h: 0.12, c: ORANGE, edge: null });
      list.push({ x: cx + W, y: cy + 0.2, z: tz + 0.1 - swing, w: 0.11, d: 0.16, h: 0.12, c: ORANGE, edge: null });
    } else {
      list.push({ x: cx + 0.2, y: cy - 0.11, z: tz + 0.1 + swing, w: 0.16, d: 0.11, h: 0.12, c: ORANGE, edge: null });
      list.push({ x: cx + 0.2, y: cy + D, z: tz + 0.1 - swing, w: 0.16, d: 0.11, h: 0.12, c: ORANGE, edge: null });
    }

    // 얼굴 면 위의 점: u 는 왼→오(0~1), v 는 몸통 바닥에서 높이
    const fp = (u, v) => (face === 'x' ? [cx + u * W, cy + D + 0.003, tz + v] : [cx + W + 0.003, cy + D - u * D, tz + v]);
    const rect = (u0, u1, v0, v1, c, s) => poly([fp(u0, v0), fp(u1, v0), fp(u1, v1), fp(u0, v1)], c, s, 1.5);
    const blink = Math.floor((t + cx * 700) / 2600) % 6 === 0 && (t % 2600) < 140;

    list.push({
      x: cx, y: cy, z: tz, w: W, d: D, h: TH_, c: ORANGE, edge: 'rgba(0,0,0,.18)',
      after: () => {
        const e = L.eyes;
        if (blink && e !== 'happy') { rect(0.24, 0.38, 0.27, 0.3, INK); rect(0.62, 0.76, 0.27, 0.3, INK); return; }
        if (e === 'bars') { rect(0.2, 0.4, 0.14, 0.4, INK); rect(0.6, 0.8, 0.14, 0.4, INK); rect(0.28, 0.34, 0.32, 0.38, '#fff'); rect(0.68, 0.74, 0.32, 0.38, '#fff'); }
        if (e === 'square') { rect(0.18, 0.42, 0.16, 0.38, INK); rect(0.58, 0.82, 0.16, 0.38, INK); rect(0.24, 0.32, 0.28, 0.36, '#fff'); rect(0.64, 0.72, 0.28, 0.36, '#fff'); }
        if (e === 'worried') {
          rect(0.24, 0.38, 0.16, 0.36, INK); rect(0.62, 0.76, 0.16, 0.36, INK);
          poly([fp(0.22, 0.38), fp(0.4, 0.34), fp(0.4, 0.37), fp(0.22, 0.41)], INK);
          poly([fp(0.6, 0.34), fp(0.78, 0.38), fp(0.78, 0.41), fp(0.6, 0.37)], INK);
        }
        if (e === 'glasses') {
          rect(0.26, 0.34, 0.2, 0.3, INK); rect(0.66, 0.74, 0.2, 0.3, INK);
          rect(0.14, 0.46, 0.14, 0.38, null, '#2b2b2b'); rect(0.54, 0.86, 0.14, 0.38, null, '#2b2b2b');
          rect(0.46, 0.54, 0.28, 0.3, '#2b2b2b');
        }
        if (e === 'happy') {
          poly([fp(0.22, 0.22), fp(0.3, 0.32), fp(0.38, 0.22), fp(0.35, 0.21), fp(0.3, 0.28), fp(0.25, 0.21)], INK);
          poly([fp(0.62, 0.22), fp(0.7, 0.32), fp(0.78, 0.22), fp(0.75, 0.21), fp(0.7, 0.28), fp(0.65, 0.21)], INK);
          rect(0.1, 0.2, 0.12, 0.17, '#ef8f8f'); rect(0.8, 0.9, 0.12, 0.17, '#ef8f8f');
        }
        // 볼터치 + 기분별 입 (작은 캐릭터의 포인트)
        rect(0.06, 0.17, 0.07, 0.12, '#f2a0a0'); rect(0.83, 0.94, 0.07, 0.12, '#f2a0a0');
        if (mood === 'celebrate') rect(0.36, 0.64, 0.05, 0.14, '#7a3b2e');
        else if (mood === 'wait') rect(0.43, 0.57, 0.05, 0.11, INK);
        else if (mood === 'busy') rect(0.38, 0.62, 0.08, 0.11, INK);
        else rect(0.36, 0.64, 0.09, 0.12, INK);
      },
    });

    // 모자
    const top = tz + TH_;
    let hatTop = top;
    if (L.hat === 'cap') {
      list.push({ x: cx - 0.02, y: cy - 0.02, z: top, w: W + 0.04, d: D + 0.04, h: 0.12, c: L.hatC });
      if (face === 'x') list.push({ x: cx + 0.1, y: cy + D + 0.02, z: top, w: W - 0.2, d: 0.2, h: 0.04, c: shade(L.hatC, 0.85), edge: null });
      else list.push({ x: cx + W + 0.02, y: cy + 0.1, z: top, w: 0.2, d: D - 0.2, h: 0.04, c: shade(L.hatC, 0.85), edge: null });
      hatTop = top + 0.12;
    } else if (L.hat === 'beanie') {
      list.push({ x: cx + 0.02, y: cy + 0.02, z: top, w: W - 0.04, d: D - 0.04, h: 0.2, c: L.hatC });
      list.push({ x: cx + W / 2 - 0.08, y: cy + D / 2 - 0.08, z: top + 0.2, w: 0.16, d: 0.16, h: 0.12, c: '#e8efe9', edge: null });
      hatTop = top + 0.32;
    } else if (L.hat === 'helmet') {
      list.push({ x: cx - 0.04, y: cy - 0.04, z: top, w: W + 0.08, d: D + 0.08, h: 0.16, c: L.hatC });
      list.push({ x: cx + W / 2 - 0.05, y: cy - 0.02, z: top + 0.16, w: 0.1, d: D + 0.04, h: 0.05, c: shade(L.hatC, 1.1), edge: null });
      hatTop = top + 0.21;
    } else if (L.hat === 'bow') {
      list.push({ x: cx + W / 2 - 0.26, y: cy + D / 2 - 0.08, z: top, w: 0.2, d: 0.16, h: 0.16, c: L.hatC, edge: null });
      list.push({ x: cx + W / 2 + 0.06, y: cy + D / 2 - 0.08, z: top, w: 0.2, d: 0.16, h: 0.16, c: L.hatC, edge: null });
      list.push({ x: cx + W / 2 - 0.06, y: cy + D / 2 - 0.06, z: top, w: 0.12, d: 0.12, h: 0.12, c: shade(L.hatC, 0.8), edge: null });
      hatTop = top + 0.16;
    } else if (L.hat === 'beret') {
      list.push({ x: cx - 0.07, y: cy - 0.07, z: top, w: W + 0.14, d: D + 0.14, h: 0.08, c: L.hatC });
      list.push({ x: cx + W / 2 - 0.04, y: cy + D / 2 - 0.04, z: top + 0.08, w: 0.08, d: 0.08, h: 0.07, c: shade(L.hatC, 0.8), edge: null });
      hatTop = top + 0.15;
    }
    return { head: [cx + W / 2, cy + D / 2, hatTop + 0.2], foot: [cx + W / 2, cy + D / 2] };
  }

  // ── 가구 ──
  function desk(list, d, busy, t, dark) {
    const wood = dark ? '#6b5440' : '#c8a27a';
    const leg = dark ? '#4a3c30' : '#9c7a58';
    const X = d.o === 'x';
    const w = X ? 2.4 : 1.2;
    const dd = X ? 1.2 : 2.4;
    for (const [lx, ly] of [[0.05, 0.05], [w - 0.15, 0.05], [0.05, dd - 0.15], [w - 0.15, dd - 0.15]]) list.push({ x: d.x + lx, y: d.y + ly, z: 0, w: 0.1, d: 0.1, h: 0.8, c: leg, edge: null });
    list.push({ x: d.x, y: d.y, z: 0.8, w, d: dd, h: 0.1, c: wood });
    const top = 0.9;
    // 머그컵 · 서류 · 작은 화분
    if (X) {
      list.push({ x: d.x + 1.95, y: d.y + 0.25, z: top, w: 0.3, d: 0.4, h: 0.06, c: '#f4f1ea', edge: 'rgba(0,0,0,.15)' });
      list.push({ x: d.x + 0.15, y: d.y + 0.75, z: top, w: 0.14, d: 0.14, h: 0.16, c: '#e9e4da', edge: 'rgba(0,0,0,.2)' });
    } else {
      list.push({ x: d.x + 0.25, y: d.y + 1.95, z: top, w: 0.4, d: 0.3, h: 0.06, c: '#f4f1ea', edge: 'rgba(0,0,0,.15)' });
      list.push({ x: d.x + 0.75, y: d.y + 0.15, z: top, w: 0.14, d: 0.14, h: 0.16, c: '#e9e4da', edge: 'rgba(0,0,0,.2)' });
    }
    // 모니터: 받침 + 화면(보는 사람 쪽 면)
    const mz = 1.08;
    const glow = busy ? '#ffe2d3' : (dark ? '#2f3540' : '#5a6270');
    const lines = (pt) => {
      if (!busy) return;
      const off = (t / 220) % 1;
      for (let i = 0; i < 4; i++) {
        const z = mz + 0.5 - ((i + off) * 0.11) % 0.44;
        const len = 0.25 + ((i * 37) % 7) / 12;
        poly([pt(0.12, z), pt(0.12 + len, z), pt(0.12 + len, z + 0.035), pt(0.12, z + 0.035)], i % 2 ? ORANGE : '#8a6a5c');
      }
    };
    if (X) {
      list.push({ x: d.x + 1.05, y: d.y + 0.22, z: top, w: 0.25, d: 0.18, h: 0.2, c: '#2a2d33', edge: null });
      const mx = d.x + 0.6;
      const my = d.y + 0.15;
      list.push({
        x: mx, y: my, z: mz, w: 1.15, d: 0.1, h: 0.64, c: '#23262c',
        after: () => {
          const fy = my + 0.1 + 0.002;
          const pt = (u, z) => [mx + u, fy, z];
          poly([pt(0.06, mz + 0.06), pt(1.09, mz + 0.06), pt(1.09, mz + 0.58), pt(0.06, mz + 0.58)], glow);
          lines(pt);
        },
      });
    } else {
      list.push({ x: d.x + 0.22, y: d.y + 1.05, z: top, w: 0.18, d: 0.25, h: 0.2, c: '#2a2d33', edge: null });
      const mx = d.x + 0.15;
      const my = d.y + 0.6;
      list.push({
        x: mx, y: my, z: mz, w: 0.1, d: 1.15, h: 0.64, c: '#23262c',
        after: () => {
          const fx = mx + 0.1 + 0.002;
          const pt = (u, z) => [fx, my + 1.15 - u, z];
          poly([pt(0.06, mz + 0.06), pt(1.09, mz + 0.06), pt(1.09, mz + 0.58), pt(0.06, mz + 0.58)], glow);
          lines(pt);
        },
      });
    }
  }

  function plant(list, px, py, s, dark) {
    list.push({ x: px, y: py, z: 0, w: 0.5 * s, d: 0.5 * s, h: 0.45 * s, c: dark ? '#6b5440' : '#b5835a' });
    list.push({ x: px - 0.06 * s, y: py - 0.06 * s, z: 0.45 * s, w: 0.62 * s, d: 0.62 * s, h: 0.5 * s, c: '#5f9e5b' });
    list.push({ x: px + 0.08 * s, y: py + 0.08 * s, z: 0.95 * s, w: 0.34 * s, d: 0.34 * s, h: 0.35 * s, c: '#6fb26a' });
  }

  function furniture(list, dark) {
    // 회의 테이블(소통방) + 의자 6개
    const m = MEETING;
    // 큰 상판은 가운데 기준 정렬이 틀리므로 정렬 값(k)을 직접 준다: 뒤 의자 < 다리 < 상판 < 앞 의자
    const k = m.x + m.y + 1.2;
    for (const [lx, ly] of [[0.2, 0.2], [m.w - 0.35, 0.2], [0.2, m.d - 0.35], [m.w - 0.35, m.d - 0.35]]) list.push({ x: m.x + lx, y: m.y + ly, z: 0, w: 0.15, d: 0.15, h: 0.72, c: '#5b4a3a', edge: null, k: k - 0.1 });
    list.push({ x: m.x, y: m.y, z: 0.72, w: m.w, d: m.d, h: 0.1, c: dark ? '#7a6450' : '#e3cfb2', k });
    list.push({ x: m.x + 1.6, y: m.y + 0.8, z: 0.82, w: 0.5, d: 0.6, h: 0.05, c: '#f4f1ea', edge: 'rgba(0,0,0,.15)', k: k + 0.1 });
    list.push({ x: m.x + 2.5, y: m.y + 0.9, z: 0.82, w: 0.16, d: 0.16, h: 0.18, c: ORANGE, edge: null, k: k + 0.1 });
    const chair = (x, y) => {
      list.push({ x: x + 0.24, y: y + 0.24, z: 0, w: 0.1, d: 0.1, h: 0.42, c: '#3a3f47', edge: null });
      list.push({ x, y, z: 0.42, w: 0.58, d: 0.58, h: 0.08, c: '#7c8796' });
    };
    for (const cx of [m.x + 0.5, m.x + 1.8, m.x + 3.1]) { chair(cx, m.y - 0.75); chair(cx, m.y + m.d + 0.15); }

    // 대표석: 넓은 책상 + 큰 의자 + 명패
    const c = CEO;
    const cw = dark ? '#5a4030' : '#8a5a3c';
    list.push({ x: c.x, y: c.y, z: 0, w: c.w, d: c.d, h: 0.85, c: cw });
    list.push({ x: c.x - 0.05, y: c.y - 0.05, z: 0.85, w: c.w + 0.1, d: c.d + 0.1, h: 0.08, c: shade(cw, 1.15) });
    list.push({ x: c.x + 1.1, y: c.y + 0.9, z: 0.93, w: 0.8, d: 0.22, h: 0.16, c: '#e9b92f' });
    list.push({ x: c.x + 0.3, y: c.y + 0.2, z: 0.93, w: 0.5, d: 0.6, h: 0.04 + Math.min(ceoPile, 6) * 0.03, c: '#f4f1ea', edge: 'rgba(0,0,0,.15)' });
    list.push({ x: c.x + 1.0, y: c.y - 0.9, z: 0, w: 1.0, d: 0.8, h: 0.5, c: '#2a2d33' });
    list.push({ x: c.x + 1.0, y: c.y - 1.05, z: 0.5, w: 1.0, d: 0.15, h: 1.0, c: '#2a2d33' });

    // 책장(뒷벽) + 책
    const bx = 16.6;
    list.push({
      x: bx, y: 0.1, z: 0, w: 2.8, d: 0.5, h: 2.1, c: dark ? '#5a4838' : '#a9825e',
      after: () => {
        const cols = ['#d97757', '#4a6fa5', '#e9b92f', '#5f9e5b', '#8e5a9b', '#c2413b', '#2d3f66'];
        for (let r = 0; r < 3; r++) {
          let x = bx + 0.12;
          let i = r * 3;
          while (x < bx + 2.6) {
            const w = 0.12 + ((i * 7) % 4) * 0.03;
            const h = 0.42 + ((i * 5) % 3) * 0.06;
            const z = 0.2 + r * 0.66;
            poly([[x, 0.602, z], [x + w, 0.602, z], [x + w, 0.602, z + h], [x, 0.602, z + h]], cols[i % cols.length], 'rgba(0,0,0,.2)');
            x += w + 0.02;
            i++;
          }
        }
      },
    });

    // 탕비 코너(왼쪽 벽): 카운터 · 커피 머신 · 정수기
    list.push({ x: 0.1, y: 10.2, z: 0, w: 0.8, d: 2.0, h: 0.9, c: dark ? '#4b5563' : '#e6e1d8' });
    list.push({ x: 0.2, y: 10.4, z: 0.9, w: 0.5, d: 0.5, h: 0.55, c: '#2a2d33' });
    list.push({ x: 0.3, y: 10.95, z: 0.9, w: 0.2, d: 0.2, h: 0.14, c: '#f4f1ea', edge: null });
    list.push({ x: 0.2, y: 12.6, z: 0, w: 0.6, d: 0.6, h: 1.0, c: '#dfe6ee' });
    list.push({ x: 0.28, y: 12.68, z: 1.0, w: 0.44, d: 0.44, h: 0.5, c: '#9cc7ea' });

    // 휴게실: 소파 · 낮은 탁자 · 빈백
    const sc = '#4a6fa5';
    list.push({ x: 16.2, y: 12.4, z: 0, w: 3.6, d: 1.0, h: 0.45, c: sc });
    list.push({ x: 16.2, y: 13.1, z: 0.45, w: 3.6, d: 0.3, h: 0.55, c: shade(sc, 0.9) });
    list.push({ x: 15.9, y: 12.4, z: 0, w: 0.3, d: 1.0, h: 0.75, c: shade(sc, 0.9) });
    list.push({ x: 19.8, y: 12.4, z: 0, w: 0.3, d: 1.0, h: 0.75, c: shade(sc, 0.9) });
    list.push({ x: 17.0, y: 10.7, z: 0, w: 2.0, d: 0.9, h: 0.38, c: dark ? '#6b5440' : '#c8a27a' });
    list.push({ x: 17.4, y: 10.9, z: 0.38, w: 0.18, d: 0.18, h: 0.16, c: '#f4f1ea', edge: null });
    list.push({ x: 21.3, y: 10.6, z: 0, w: 1.1, d: 1.1, h: 0.5, c: '#e9b92f' });
    list.push({ x: 21.45, y: 10.75, z: 0.5, w: 0.8, d: 0.8, h: 0.18, c: shade('#e9b92f', 1.05), edge: null });

    // 화분 여러 개
    plant(list, 23.0, 0.4, 1.3, dark);
    plant(list, 0.35, 4.6, 1.1, dark);
    plant(list, 6.2, 0.35, 0.9, dark);
    plant(list, 15.3, 7.2, 1.0, dark);
    plant(list, 22.9, 13.0, 1.2, dark);
    plant(list, 4.8, 12.8, 1.0, dark);
  }

  function room(dark, ideas) {
    // 나무 바닥(긴 널빤지)
    const p1 = dark ? '#2b2f36' : '#eadbc0';
    const p2 = dark ? '#282b31' : '#e3d2b4';
    for (let y = 0; y < ROOM.d; y += 0.5) flat(0, y, ROOM.w, 0.5, (y * 2) % 2 ? p1 : p2, 0);
    for (let y = 0; y < ROOM.d; y += 0.5) {
      const shift = ((y * 2) % 3) * 1.3;
      for (let x = shift; x < ROOM.w; x += 4) poly([[x, y, 0], [x, y + 0.5, 0]], null, dark ? '#22252a' : '#d6c3a2');
    }
    // 햇살: 창문에서 바닥으로 비치는 따뜻한 빛 (시간대에 따라 위치·세기 변경)
    const hour = new Date().getHours();
    const sunA = hour >= 7 && hour < 18 ? 0.10 + 0.05 * Math.sin(((hour - 7) / 11) * Math.PI) : 0.04;
    const sunShift = ((hour - 7) / 11) * 6;
    poly([[3.0 + sunShift, 0.2, 0.01], [6.4 + sunShift, 0.2, 0.01], [8.2 + sunShift, 4.2, 0.01], [4.8 + sunShift, 4.2, 0.01]], `rgba(255, 214, 130, ${sunA.toFixed(2)})`);
    poly([[9.0 + sunShift, 0.2, 0.01], [12.0 + sunShift, 0.2, 0.01], [13.6 + sunShift, 4.0, 0.01], [10.6 + sunShift, 4.0, 0.01]], `rgba(255, 214, 130, ${(sunA * 0.8).toFixed(2)})`);
    // 러그: 회의실 · 휴게실
    flat(MEETING.x - 1, MEETING.y - 1.4, MEETING.w + 2, MEETING.d + 2.6, dark ? '#2f3d36' : '#cfe0d2');
    flat(15.4, 10.0, 7.4, 3.8, dark ? '#3a3040' : '#f0d7c9');
    flat(15.7, 10.3, 6.8, 3.2, dark ? '#43374a' : '#f6e2d6');

    const wall = dark ? '#353a42' : '#f6efe2';
    const wallSide = dark ? '#2f343b' : '#eadfca';
    poly([[0, 0, 0], [ROOM.w, 0, 0], [ROOM.w, 0, ROOM.h], [0, 0, ROOM.h]], wall);
    poly([[0, 0, 0], [0, ROOM.d, 0], [0, ROOM.d, ROOM.h], [0, 0, ROOM.h]], wallSide);
    poly([[0, 0, 0], [ROOM.w, 0, 0], [ROOM.w, 0, 0.12], [0, 0, 0.12]], dark ? '#4a4036' : '#c8a27a');
    poly([[0, 0, 0], [0, ROOM.d, 0], [0, ROOM.d, 0.12], [0, 0, 0.12]], dark ? '#4a4036' : '#c8a27a');
    // 창문(뒷벽)
    for (const wx of [3.0, 8.4, 12.2]) {
      poly([[wx, 0.001, 1.25], [wx + 2.8, 0.001, 1.25], [wx + 2.8, 0.001, 2.75], [wx, 0.001, 2.75]], dark ? '#1d2a3a' : '#cfe3f3');
      poly([[wx + 1.38, 0.002, 1.25], [wx + 1.42, 0.002, 1.25], [wx + 1.42, 0.002, 2.75], [wx + 1.38, 0.002, 2.75]], dark ? '#4a4036' : '#ffffff');
    }
    // 회사 간판(뒷벽 오른쪽)
    poly([[19.7, 0.001, 1.75], [23.7, 0.001, 1.75], [23.7, 0.001, 2.55], [19.7, 0.001, 2.55]], ORANGE);
    const [sx, sy] = iso(21.7, 0, 2.15);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.transform(1, 0.5, 0, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.font = '700 12px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CLAUDE OFFICE', 0, 5);
    ctx.restore();
    // 화이트보드(왼쪽 벽)
    poly([[0.001, 1.4, 1.0], [0.001, 6.4, 1.0], [0.001, 6.4, 2.75], [0.001, 1.4, 2.75]], '#fbfbf8', '#9aa0a8', 2);
    whiteboard(ideas);
    // 탕비 코너 표시
    poly([[0.001, 10.2, 1.7], [0.001, 12.2, 1.7], [0.001, 12.2, 2.3], [0.001, 10.2, 2.3]], dark ? '#4a4036' : '#c8a27a');
  }

  // 왼쪽 벽 칠판에 회의에서 나온 아이디어를 적는다 (최근 4개)
  function whiteboard(list) {
    const [sx, sy] = iso(0, 6.15, 2.45);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.transform(1, -0.5, 0, 1, 0, 0);
    ctx.textAlign = 'left';
    ctx.fillStyle = ORANGE;
    ctx.font = '700 11px system-ui, sans-serif';
    ctx.fillText('💡 아이디어 칠판', 0, 0);
    ctx.font = '600 10px system-ui, sans-serif';
    const cols = ['#2d3f66', '#3f7d4e', '#8e5a9b', '#c2413b'];
    if (!list.length) { ctx.fillStyle = '#9aa0a8'; ctx.fillText('회의에서 나오면 여기 붙어요', 0, 15); }
    list.slice(0, 4).forEach((m, i) => {
      ctx.fillStyle = cols[i % cols.length];
      ctx.fillText(`• ${clip(m.text, 11)}`, 0, 15 + i * 12);
    });
    ctx.restore();
  }

  function label(x, y, text, dark, size = 12) {
    const [lx, ly] = iso(x, y, 0);
    ctx.font = `600 ${size}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.lineWidth = 3;
    ctx.strokeStyle = dark ? 'rgba(22,24,28,.8)' : 'rgba(255,253,248,.85)';
    ctx.strokeText(text, lx, ly);
    ctx.fillStyle = dark ? '#e8e6e1' : '#3b2f28';
    ctx.fillText(text, lx, ly);
  }

  function bubble(x, y, z, text, color, dark, pct = null) {
    const [sx, sy] = iso(x, y, z);
    ctx.font = '600 12px system-ui, sans-serif';
    const w = Math.max(60, ctx.measureText(text).width + 16);
    const extra = pct === null ? 0 : 8;
    ctx.fillStyle = dark ? '#3a3f47' : '#ffffff';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(sx - w / 2, sy - 30 - extra, w, 22 + extra, 8);
    ctx.fill();
    ctx.stroke();
    if (pct !== null) {
      // 생각 진행 막대 (추정)
      ctx.fillStyle = dark ? '#555c66' : '#efe7df';
      ctx.fillRect(sx - w / 2 + 8, sy - 14, w - 16, 4);
      ctx.fillStyle = color;
      ctx.fillRect(sx - w / 2 + 8, sy - 14, (w - 16) * pct / 100, 4);
      ctx.fillStyle = dark ? '#3a3f47' : '#ffffff';
    }
    ctx.beginPath();
    ctx.moveTo(sx - 5, sy - 8); ctx.lineTo(sx, sy - 2); ctx.lineTo(sx + 5, sy - 8);
    ctx.fill();
    ctx.fillStyle = dark ? '#e8e6e1' : '#1f2328';
    ctx.textAlign = 'center';
    ctx.fillText(text, sx, sy - 15 - extra);
  }

  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  function seatOf(d) {
    return d.o === 'x' ? [d.x + 0.85, d.y + 1.55] : [d.x + 1.55, d.y + 0.85];
  }

  // ── 직원 움직임 ──
  const agents = {};
  const lastTalk = {}; // 책상 종류 → 마지막으로 말한 때 (회의 테이블로 모이는 기준)
  let lastT = performance.now();
  let nextBanter = performance.now() + 3000;
  function agentOf(d) {
    if (!agents[d.kind]) { const [x, y] = seatOf(d); agents[d.kind] = { x, y, face: d.o }; }
    return agents[d.kind];
  }
  function pickIdle(kind) {
    const taken = new Set(Object.entries(agents).filter(([k]) => k !== kind).map(([, a]) => a.idle && a.idle.key));
    const free = IDLE_SPOTS.filter((sp) => !taken.has(sp.key));
    return free[Math.floor(Math.random() * free.length)] || IDLE_SPOTS[0];
  }
  // 생각 % — 일을 잡은 뒤 지난 시간 ÷ 그 일의 보통 걸리는 시간 (추정, 최대 95%)
  function thinkPct(job) {
    if (!job || !job.claimed_at) return 0;
    const typical = TYPICAL[job.kind] || 60;
    return Math.min(95, Math.max(1, Math.round(((Date.now() - Number(job.claimed_at)) / 1000 / typical) * 100)));
  }

  function frame(t) {
    const state = getState() || {};
    const now0 = performance.now();
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    if (reduce) t = 0; // 움직임 줄이기 설정이면 멈춘 그림
    ctx.setTransform(S, 0, 0, S, 0, 0);
    ctx.clearRect(0, 0, LW, LH);
    ox = LW / 2 - ((ROOM.w - ROOM.d) * TW) / 4;
    oy = ROOM.h * ZH + 14;
    ceoPile = state.ceoWaiting ? 3 : 0;

    room(dark, state.ideas || []);

    const active = state.active || [];
    const work = active.filter((j) => j.kind !== 'chat');
    const deskOfJob = (j) => (STAFF.find((st) => st.kinds.includes(j.kind)) || {}).desk;
    const busyJob = work.find((j) => j.status === 'claimed');
    const busyDesk = busyJob ? deskOfJob(busyJob) : null;
    if (busyDesk && busyDesk !== lastBusy && lastBusy) {
      const a = DESKS.find((d) => d.kind === lastBusy);
      const b = DESKS.find((d) => d.kind === busyDesk);
      if (a && b) flights.push({ a: seatOf(a), b: seatOf(b), t0: performance.now() });
    }
    if (busyDesk) lastBusy = busyDesk;

    const boxes = [];
    const people = [];
    const dt = Math.min(0.1, (now0 - lastT) / 1000);
    lastT = now0;
    const chatJob = active.find((j) => j.kind === 'chat');
    const meeting = !!chatJob || Object.values(lastTalk).some((at) => now0 - at < 20000);
    for (const d of DESKS) {
      const job = work.find((j) => deskOfJob(j) === d.kind);
      const busy = !!(job && job.status === 'claimed');
      desk(boxes, d, busy, t, dark);
      const [sx, sy] = seatOf(d);
      chair(boxes, sx, sy, d.o);
      const a = agentOf(d);
      // 어디로 갈까: 일이 있으면 내 책상, 회의 중이면 회의 테이블, 아니면 가끔 돌아다님
      let spot;
      if (job) spot = { x: sx, y: sy, face: d.o, sit: true, at: 'desk' };
      else if (meeting && CHATTERS.includes(d.kind)) spot = MEET_SPOTS[CHATTERS.indexOf(d.kind)];
      else {
        if (!a.idle || a.idleUntil < now0 || a.idle.at === 'meeting') {
          const r = Math.random();
          a.idle = r < 0.25 || reduce ? { x: sx, y: sy, face: d.o, sit: true, at: 'desk' } : pickIdle(d.kind); // 순찰: 한가하면 라운지·커피·칠판으로 자주 걸어간다
          a.idleUntil = now0 + 15000 + Math.random() * 25000;
        }
        spot = a.idle;
      }
      a.spot = spot;
      const dx = spot.x - a.x;
      const dy = spot.y - a.y;
      const dist = Math.hypot(dx, dy);
      const stepLen = reduce ? dist : 1.9 * dt;
      let moving = false;
      if (dist > 0.02) {
        // 먼저 x 로, 그다음 y 로 (복도를 따라 걷는 느낌)
        moving = true;
        if (Math.abs(dx) > 0.02) { a.x += Math.sign(dx) * Math.min(Math.abs(dx), stepLen); a.face = 'y'; }
        else { a.y += Math.sign(dy) * Math.min(Math.abs(dy), stepLen); a.face = 'x'; }
      } else { a.x = spot.x; a.y = spot.y; a.face = spot.face; }
      const celebrating = !!(state.celebrate && state.celebrate.role && deskOfRole(state.celebrate.role) === d.kind && now0 < state.celebrate.until);
      const pose = celebrating ? 'celebrate' : moving ? 'walk' : (spot.sit ? (busy ? 'busy' : 'sit') : 'stand');
      const mood = celebrating ? 'celebrate' : busy ? 'busy' : job ? 'wait' : 'idle';
      const h = claude(boxes, a.x, a.y, d.kind, a.face, pose, t, spot.seat || 0.38, mood);
      people.push({ d, job, busy, moving, at: spot.at, ...h });
    }
    furniture(boxes, dark);
    const now = performance.now();
    for (let i = flights.length - 1; i >= 0; i--) {
      const f = flights[i];
      const p = reduce ? 1 : Math.min(1, (now - f.t0) / 1400);
      const x = f.a[0] + (f.b[0] - f.a[0]) * p;
      const y = f.a[1] + (f.b[1] - f.a[1]) * p;
      const z = 1.3 + Math.sin(p * Math.PI) * 1.8;
      boxes.push({ x, y, z, w: 0.4, d: 0.5, h: 0.05, c: '#ffffff', edge: 'rgba(0,0,0,.25)' });
      if (p >= 1) flights.splice(i, 1);
    }
    // 뒤에 있는 것부터 그린다
    const key = (b) => (b.k !== undefined ? b.k : b.x + b.w / 2 + b.y + b.d / 2);
    boxes.sort((m, n) => key(m) - key(n) || m.z - n.z);
    boxes.forEach(box);

    label(MEETING.x + MEETING.w / 2, MEETING.y + MEETING.d + 1.3, '💬 회의 테이블 (소통방)', dark);
    label(CEO.x + CEO.w / 2 + 0.6, CEO.y + CEO.d + 0.6, '👑 대표석', dark);
    label(19.0, 14.3, '🛋️ 휴게실', dark);

    const dots = '.'.repeat(1 + (Math.floor(now / 400) % 3));

    // 0토큰 잡담: 한가한 직원이 가끔 혼잣말 (모델 호출 없음)
    if (!reduce && now > nextBanter) {
      nextBanter = now + 6000 + Math.random() * 7000;
      const idle = people.filter((p) => !p.job && !p.moving && !(talk[p.d.kind] && talk[p.d.kind].until > now));
      if (idle.length) {
        const p = idle[Math.floor(Math.random() * idle.length)];
        const pool = state.bridgeOn === false ? BANTER_OFF : (BANTER[p.at] || BANTER.desk);
        talk[p.d.kind] = { text: pool[Math.floor(Math.random() * pool.length)], until: now + 4500, small: true };
      }
    }

    people.forEach(({ d, job, busy, head, foot }, pi) => {
      const st = BY_DESK[d.kind];
      // 이름표 겹침 수정: 옆 사람과 번갈아 위·아래로 어긋나게 붙인다
      label(foot[0] + 0.55 + (pi % 2 ? 0.25 : -0.25), foot[1] + 0.55 + (pi % 2 ? 0.4 : 0), st ? st.label : d.kind, dark, 11);
      // 타이핑 점: 일하는 직원 머리 위에 점 3개가 순서대로 깜빡인다
      if (busy) {
        const [hx, hy] = iso(head[0], head[1], head[2] + 0.55);
        for (let di = 0; di < 3; di++) {
          const on = Math.floor(now / 300 + di) % 3 === 0;
          ctx.beginPath();
          ctx.arc(hx - 12 + di * 10, hy, on ? 3.2 : 2.2, 0, Math.PI * 2);
          ctx.fillStyle = on ? ORANGE : (dark ? '#8a8f98' : '#b9a99a');
          ctx.fill();
        }
      }
      const tk = talk[d.kind];
      if (tk && tk.until > now) bubble(...head, clip(tk.text, 22), tk.small ? '#b9a99a' : '#2f9e8e', dark);
      else if (busy) {
        const title = state.cardTitle ? state.cardTitle(job) : '';
        const pct = thinkPct(job);
        bubble(...head, `${title || '일하는 중'} · 생각 ${pct}%`, ORANGE, dark, pct);
      } else if (state.askRole && deskOfRole(state.askRole) === d.kind) {
        bubble(...head, '🙋 모델 올려도 될까요?', '#d99a26', dark);
      } else if (job) {
        bubble(...head, '차례 기다림', '#b9a99a', dark);
      }
    });
    if (chatJob && chatJob.status === 'claimed') {
      const pct = thinkPct(chatJob);
      bubble(MEETING.x + MEETING.w / 2, MEETING.y + MEETING.d / 2, 1.6, `💬 회의 중 · 생각 ${pct}%`, '#2f9e8e', dark, pct);
    } else if (chatJob) {
      bubble(MEETING.x + MEETING.w / 2, MEETING.y + MEETING.d / 2, 1.6, `회의 모이는 중${dots}`, '#2f9e8e', dark);
    }
    if (state.ceoWaiting) bubble(CEO.x + 0.6, CEO.y + 0.5, 1.6, '📄 대표님 확인 기다려요', '#e9b92f', dark);
    if (state.bridgeOn === false) bubble(MEETING.x + MEETING.w / 2, MEETING.y - 2.2, 2.2, '🔌 맥 브릿지가 꺼져 있어요 — 직원들이 대답할 수 없어요', '#c2413b', dark);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  return {
    say(role, text, ms = 6000, meet = false) {
      const k = deskOfRole(role);
      if (!k) return;
      talk[k] = { text, until: performance.now() + ms };
      if (meet) lastTalk[k] = performance.now();
    },
    deliver(role, text) {
      const d = DESKS.find((x) => x.kind === deskOfRole(role));
      if (!d) return;
      flights.push({ a: seatOf(d), b: [CEO.x + 0.5, CEO.y + 0.4], t0: performance.now() });
      if (text) this.say(role, text, 5000);
    },
  };
}

/** 예전 장면과 같은 사용법: update · say · deliver · char */
export class OfficeScene {
  constructor(canvas) {
    this.view = { active: [] };
    this.ctl = createOffice(canvas, () => this.view);
  }
  update({ jobs = [], cardTitle = null, ceoWaiting = false, askRole = null, ideas = [], bridgeOn = null, celebrate = null }) {
    this.view = { active: jobs, cardTitle, ceoWaiting, askRole, ideas, bridgeOn, celebrate };
  }
  say(role, text, ms, meet) { this.ctl.say(role, text, ms, meet); }
  deliver(role, text) { this.ctl.deliver(role, text); }
  char(role) { return STAFF.find((st) => st.role === role) || { kinds: [] }; }
}
