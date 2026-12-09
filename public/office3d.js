// 아이소메트릭(입체) 사무실 — 직육면체(상자)만으로 바닥·벽·책상·모니터·캐릭터를 그린다.
// 외부 라이브러리 없이 canvas 2D. 좌표 단위: 바닥 한 칸 = 1.

const TW = 56; // 한 칸의 화면 너비
const TH = 28; // 한 칸의 화면 높이
const ZH = 34; // 높이 1 의 화면 픽셀

export const DESKS = [
  { kind: 'plan', x: 1.2, y: 1.6 },
  { kind: 'dev', x: 4.6, y: 1.6 },
  { kind: 'test', x: 8.0, y: 1.6 },
  { kind: 'review', x: 11.4, y: 1.6 },
  { kind: 'record', x: 14.8, y: 1.6 },
];
const ROOM = { w: 18, d: 6 };

// 클로드 주황 계열 — 역할마다 명도만 조금씩 다르게(모두 같은 회사 직원)
const BODY = { plan: '#d97757', dev: '#d97757', test: '#cf6b49', review: '#d97757', record: '#e08a67' };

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

  let flight = null; // 서류가 날아가는 애니메이션
  let lastBusy = null;

  function poly(pts, fill, stroke) {
    ctx.beginPath();
    pts.forEach(([x, y, z], i) => { const [sx, sy] = iso(x, y, z); if (i) ctx.lineTo(sx, sy); else ctx.moveTo(sx, sy); });
    ctx.closePath();
    ctx.fillStyle = fill;
    ctx.fill();
    if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
  }

  // 상자 하나: 보이는 세 면(위·앞왼쪽·앞오른쪽)만 칠한다
  function box(b) {
    const { x, y, z, w, d, h, c } = b;
    const edge = b.edge === undefined ? 'rgba(0,0,0,.12)' : b.edge;
    poly([[x, y + d, z], [x + w, y + d, z], [x + w, y + d, z + h], [x, y + d, z + h]], shade(c, 0.86), edge);
    poly([[x + w, y, z], [x + w, y + d, z], [x + w, y + d, z + h], [x + w, y, z + h]], shade(c, 0.7), edge);
    poly([[x, y, z + h], [x + w, y, z + h], [x + w, y + d, z + h], [x, y + d, z + h]], shade(c, 1.08), edge);
    if (b.after) b.after();
  }

  // 클로드 캐릭터: 주황 블록 몸통 + 세로 눈 두 개 + 옆으로 나온 팔 + 짧은 다리 네 개
  function claude(list, cx, cy, kind, busy, t) {
    const c = BODY[kind];
    const lift = busy ? Math.abs(Math.sin(t / 160)) * 0.12 : Math.sin(t / 900 + cx) * 0.03;
    const W = 1.1;
    const D = 0.7;
    const H = 0.75;
    const bz = 0.32 + lift;
    const legs = [[0.08, 0.08], [W - 0.26, 0.08], [0.08, D - 0.26], [W - 0.26, D - 0.26]];
    legs.forEach(([lx, ly], i) => {
      list.push({ x: cx + lx, y: cy + ly, z: 0, w: 0.18, d: 0.18, h: 0.32 + lift * (i % 2 ? 0.6 : 1), c: shade(c, 0.78), edge: null });
    });
    const swing = busy ? Math.sin(t / 90) * 0.1 : 0;
    // 팔(양옆 작은 상자). 일할 때는 위아래로 두드린다
    list.push({ x: cx - 0.2, y: cy + 0.22, z: bz + 0.25 + swing, w: 0.2, d: 0.26, h: 0.2, c, edge: null });
    list.push({ x: cx + W, y: cy + 0.22, z: bz + 0.25 - swing, w: 0.2, d: 0.26, h: 0.2, c, edge: null });
    // 몸통 + 눈(앞면에 그림)
    const blink = Math.floor((t + cx * 700) / 2600) % 6 === 0 && (t % 2600) < 140;
    list.push({
      x: cx, y: cy, z: bz, w: W, d: D, h: H, c, edge: 'rgba(0,0,0,.18)',
      after: () => {
        const eh = blink ? 0.04 : 0.24;
        const ez = bz + 0.4;
        for (const ex of [0.28, 0.72]) {
          poly([[cx + ex, cy + D + 0.001, ez], [cx + ex + 0.1, cy + D + 0.001, ez], [cx + ex + 0.1, cy + D + 0.001, ez + eh], [cx + ex, cy + D + 0.001, ez + eh]], '#1f1a17');
        }
      },
    });
    return { head: [cx + W / 2, cy + D / 2, bz + H + 0.15] };
  }

  function desk(list, dx, dy, busy, t, dark) {
    const wood = dark ? '#6b5440' : '#c8a27a';
    const leg = dark ? '#4a3c30' : '#9c7a58';
    // 다리 4개
    for (const [lx, ly] of [[0.05, 0.05], [2.25, 0.05], [0.05, 1.05], [2.25, 1.05]]) list.push({ x: dx + lx, y: dy + ly, z: 0, w: 0.1, d: 0.1, h: 0.85, c: leg, edge: null });
    // 상판
    list.push({ x: dx, y: dy, z: 0.85, w: 2.4, d: 1.2, h: 0.12, c: wood });
    // 키보드
    list.push({ x: dx + 0.7, y: dy + 0.75, z: 0.97, w: 0.9, d: 0.28, h: 0.04, c: dark ? '#2a2d33' : '#3a3f47', edge: null });
    // 모니터 받침 + 화면 (화면은 앞왼쪽 면 = 보는 사람 쪽)
    list.push({ x: dx + 1.05, y: dy + 0.25, z: 0.97, w: 0.3, d: 0.2, h: 0.25, c: '#2a2d33', edge: null });
    const mx = dx + 0.55;
    const my = dy + 0.15;
    const mz = 1.15;
    list.push({
      x: mx, y: my, z: mz, w: 1.3, d: 0.12, h: 0.78, c: '#23262c',
      after: () => {
        const fy = my + 0.12 + 0.002;
        const glow = busy ? '#ffe2d3' : (dark ? '#2f3540' : '#5a6270');
        poly([[mx + 0.07, fy, mz + 0.07], [mx + 1.23, fy, mz + 0.07], [mx + 1.23, fy, mz + 0.71], [mx + 0.07, fy, mz + 0.71]], glow);
        if (busy) {
          // 화면에 코드가 올라가는 줄
          const off = (t / 220) % 1;
          for (let i = 0; i < 5; i++) {
            const z = mz + 0.62 - ((i + off) * 0.11) % 0.55;
            const len = 0.3 + ((i * 37) % 7) / 10;
            poly([[mx + 0.15, fy, z], [mx + 0.15 + len, fy, z], [mx + 0.15 + len, fy, z + 0.04], [mx + 0.15, fy, z + 0.04]], i % 2 ? '#d97757' : '#8a6a5c');
          }
        }
      },
    });
    // 서류 더미
    list.push({ x: dx + 1.85, y: dy + 0.2, z: 0.97, w: 0.4, d: 0.5, h: 0.08, c: '#f4f1ea', edge: 'rgba(0,0,0,.15)' });
  }

  function room(dark) {
    const floorA = dark ? '#2b2f36' : '#efe4cf';
    const floorB = dark ? '#272a30' : '#e7dac0';
    for (let x = 0; x < ROOM.w; x++) {
      for (let y = 0; y < ROOM.d; y++) poly([[x, y, 0], [x + 1, y, 0], [x + 1, y + 1, 0], [x, y + 1, 0]], (x + y) % 2 ? floorA : floorB);
    }
    const wall = dark ? '#353a42' : '#f6efe2';
    const wallSide = dark ? '#2f343b' : '#eadfca';
    // 뒷벽(x 축) · 왼쪽 벽(y 축)
    poly([[0, 0, 0], [ROOM.w, 0, 0], [ROOM.w, 0, 3], [0, 0, 3]], wall);
    poly([[0, 0, 0], [0, ROOM.d, 0], [0, ROOM.d, 3], [0, 0, 3]], wallSide);
    // 걸레받이
    poly([[0, 0, 0], [ROOM.w, 0, 0], [ROOM.w, 0, 0.12], [0, 0, 0.12]], dark ? '#4a4036' : '#c8a27a');
    // 창문
    for (const wx of [2.2, 7.2, 12.2]) {
      poly([[wx, 0.001, 1.3], [wx + 3, 0.001, 1.3], [wx + 3, 0.001, 2.6], [wx, 0.001, 2.6]], dark ? '#1d2a3a' : '#cfe3f3');
      poly([[wx + 1.48, 0.002, 1.3], [wx + 1.52, 0.002, 1.3], [wx + 1.52, 0.002, 2.6], [wx + 1.48, 0.002, 2.6]], dark ? '#4a4036' : '#ffffff');
    }
    // 회사 간판
    poly([[0.001, 1.2, 1.6], [0.001, 4.4, 1.6], [0.001, 4.4, 2.5], [0.001, 1.2, 2.5]], '#d97757');
    const [sx, sy] = iso(0, 2.8, 2.05);
    ctx.save();
    ctx.translate(sx, sy);
    ctx.transform(1, -0.5, 0, 1, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.font = '700 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('CLAUDE OFFICE', 0, 5);
    ctx.restore();
  }

  function bubble(x, y, z, text, color, dark) {
    const [sx, sy] = iso(x, y, z);
    ctx.font = '600 12px system-ui, sans-serif';
    const w = Math.max(70, ctx.measureText(text).width + 18);
    ctx.fillStyle = dark ? '#3a3f47' : '#ffffff';
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(sx - w / 2, sy - 34, w, 24, 8);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(sx - 5, sy - 10); ctx.lineTo(sx, sy - 3); ctx.lineTo(sx + 5, sy - 10);
    ctx.fill();
    ctx.fillStyle = dark ? '#e8e6e1' : '#1f2328';
    ctx.textAlign = 'center';
    ctx.fillText(text, sx, sy - 18);
  }

  function frame(t) {
    const state = getState();
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ox = canvas.width / 2 - ((ROOM.w - ROOM.d) * TW) / 4;
    oy = 3.2 * ZH + 10;

    room(dark);

    const active = state ? state.active : [];
    const busyKind = (active.find((j) => j.status === 'claimed') || {}).kind || null;
    if (busyKind && busyKind !== lastBusy && lastBusy) {
      const a = DESKS.find((d) => d.kind === lastBusy);
      const b = DESKS.find((d) => d.kind === busyKind);
      if (a && b) flight = { a, b, t0: t };
    }
    if (busyKind) lastBusy = busyKind;

    const boxes = [];
    const heads = [];
    for (const d of DESKS) {
      const job = active.find((j) => j.kind === d.kind);
      const busy = !!(job && job.status === 'claimed');
      desk(boxes, d.x, d.y, busy, t, dark);
      const cx = d.x + 1.75;
      const cy = d.y + 1.55;
      const h = claude(boxes, cx, cy, d.kind, busy, t);
      heads.push({ d, job, busy, head: h.head, label: [cx + 0.55, cy + 1.25] });
    }
    // 화분 두 개
    for (const [px, py] of [[17.1, 0.3], [0.3, 4.9]]) {
      boxes.push({ x: px, y: py, z: 0, w: 0.6, d: 0.6, h: 0.5, c: dark ? '#6b5440' : '#b5835a' });
      boxes.push({ x: px - 0.05, y: py - 0.05, z: 0.5, w: 0.7, d: 0.7, h: 0.55, c: '#5f9e5b' });
      boxes.push({ x: px + 0.1, y: py + 0.1, z: 1.05, w: 0.4, d: 0.4, h: 0.35, c: '#6fb26a' });
    }
    if (flight) {
      const p = Math.min(1, (t - flight.t0) / 1300);
      const x = flight.a.x + 1.9 + (flight.b.x - flight.a.x) * p;
      const z = 1.1 + Math.sin(p * Math.PI) * 1.6;
      boxes.push({ x, y: flight.a.y + 0.3, z, w: 0.45, d: 0.55, h: 0.06, c: '#ffffff', edge: 'rgba(0,0,0,.25)' });
      if (p >= 1) flight = null;
    }
    // 뒤에 있는 것부터 그린다
    boxes.sort((m, n) => (m.x + m.w / 2 + m.y + m.d / 2) - (n.x + n.w / 2 + n.y + n.d / 2) || m.z - n.z);
    boxes.forEach(box);

    for (const { d, job, busy, head, label } of heads) {
      const role = state && state.roles ? state.roles[d.kind] : null;
      const [lx, ly] = iso(label[0], label[1], 0);
      ctx.font = '600 13px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = dark ? '#e8e6e1' : '#3b2f28';
      ctx.fillText(role ? `${role.emoji} ${role.name}` : d.kind, lx, ly + 14);
      if (busy) {
        const card = job.card_id && state.cards.find((c) => c.id === job.card_id);
        const dots = '.'.repeat(1 + (Math.floor(t / 400) % 3));
        bubble(...head, `${card ? `카드 ${card.seq}` : '일하는 중'}${dots}`, '#d97757', dark);
      } else if (job) {
        bubble(...head, '차례 기다림', '#b9a99a', dark);
      }
    }
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
