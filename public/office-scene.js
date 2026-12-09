// 입체(2.5D) 사무실 — 클로드 직원들이 일하고, 쉬고, 보고서를 들고 대표석으로 걸어간다.
// 모델을 부르지 않는다. 휴게실 잡담 대사도 여기 적힌 것만 쓴다(0토큰).

const W = 1000;
const H = 470;
const FLOOR_TOP = 170;
const FLOOR_H = 280;

// 바닥 좌표(x: 0~1000, d: 깊이 0~1) → 화면 좌표. 앞으로 올수록 크다.
function proj(x, d) {
  const s = 0.78 + 0.32 * d;
  return { x: W / 2 + (x - W / 2) * (0.86 + 0.14 * d), y: FLOOR_TOP + d * FLOOR_H, s };
}

export const SPOTS = {
  planner: { x: 190, d: 0.18, label: '기획 테이블' },
  developer: { x: 430, d: 0.16, label: '개발실' },
  reviewer: { x: 640, d: 0.18, label: '검수석' },
  recorder: { x: 840, d: 0.34, label: '기록석' },
  secretary: { x: 560, d: 0.62, label: '비서석' },
  ceo: { x: 850, d: 0.8, label: '대표석' },
};
const LOUNGE = [{ x: 80, d: 0.8 }, { x: 220, d: 0.98 }, { x: 380, d: 0.86 }, { x: 450, d: 1.0 }, { x: 340, d: 0.6 }];

export const STAFF = [
  { role: 'planner', name: '토리', kinds: ['plan'], acc: 'cap', tint: '#4d8ef7' },
  { role: 'developer', name: '모모', kinds: ['dev'], acc: 'phones', tint: '#2f9e6e' },
  { role: 'reviewer', name: '루미', kinds: ['review'], acc: 'glasses', tint: '#14b8a6' },
  { role: 'recorder', name: '도담', kinds: ['record'], acc: 'pencil', tint: '#e0a526' },
  { role: 'secretary', name: '하나', kinds: ['lesson', 'tidy', 'chat'], acc: 'bow', tint: '#e26d9a' },
];

const SMALL_TALK = [
  '커피 한 잔 더 할까요? ☕', '토큰 아끼는 중… 🤫', '어제 테스트 한 번에 통과했어요!', '대표님 오늘 표정 좋아 보여요',
  '다음엔 뭘 만들어 볼까요?', '메모는 200단어까지! 📝', '저 오늘 Haiku로도 잘했어요', '창밖 노을 예쁘다…',
  '매뉴얼 ★ 붙은 거 봤어요?', '버그 잡으러 갈 준비 완료 🐛', '쉬는 것도 일이에요 😌', '아이디어 회의 할 사람~?',
];

const BODY = '#d97757';
const BODY_DARK = '#b85d40';

function makeChar(st, i) {
  const home = LOUNGE[i % LOUNGE.length];
  return {
    ...st, x: home.x, d: home.d, tx: home.x, td: home.d, mode: 'idle', carry: false, face: 1,
    blinkAt: performance.now() + 1500 + Math.random() * 3000, blinkEnd: 0,
    bubble: '', bubbleUntil: 0, phase: Math.random() * 6, lounge: home, after: null,
  };
}

export class OfficeScene {
  constructor(canvas) {
    this.c = canvas;
    this.ctx = canvas.getContext('2d');
    this.chars = STAFF.map(makeChar);
    this.last = performance.now();
    this.nextTalk = this.last + 4000;
    this.ceoWaiting = false;
    this.resize();
    addEventListener('resize', () => this.resize());
    this.reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    requestAnimationFrame((t) => this.frame(t));
  }

  resize() {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    this.c.width = W * dpr;
    this.c.height = H * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  char(role) { return this.chars.find((c) => c.role === role); }

  say(role, text, ms = 6000) {
    const ch = this.char(role);
    if (!ch || !text) return;
    ch.bubble = text.length > 34 ? `${text.slice(0, 33)}…` : text;
    ch.bubbleUntil = performance.now() + ms;
  }

  /** 상태(직원별 할 일)를 받아 목적지를 정한다 */
  update({ jobs = [], cardTitle = () => '', ceoWaiting = false, askRole = null }) {
    this.ceoWaiting = ceoWaiting;
    for (const ch of this.chars) {
      if (ch.mode === 'deliver' || ch.mode === 'return') continue;
      const job = jobs.find((j) => ch.kinds.includes(j.kind));
      if (askRole === ch.role) {
        this.goTo(ch, SPOTS.ceo, 'ask', -60);
        if (!ch.bubble) this.say(ch.role, '🙋 모델 바꿔도 될까요?', 10000);
      } else if (job) {
        const spot = SPOTS[ch.role];
        this.goTo(ch, spot, job.status === 'claimed' ? 'work' : 'wait');
        ch.work = job.status === 'claimed' ? (cardTitle(job) || '일하는 중') : '차례 기다림';
      } else {
        ch.work = '';
        this.goTo(ch, ch.lounge, 'idle');
      }
    }
  }

  goTo(ch, spot, mode, dx = 0) {
    ch.tx = spot.x + dx;
    ch.td = spot.d + (mode === 'idle' ? 0 : 0.07);
    ch.mode = mode;
  }

  /** 보고서 전달: 기록 담당이 종이를 들고 대표석으로 갔다가 돌아온다 */
  deliver(role = 'recorder', text = '보고서 왔어요! 📄') {
    const ch = this.char(role);
    if (!ch) return;
    ch.carry = true;
    ch.mode = 'deliver';
    ch.tx = SPOTS.ceo.x - 70;
    ch.td = SPOTS.ceo.d + 0.05;
    ch.after = () => {
      this.say(role, text, 5000);
      setTimeout(() => { ch.carry = false; ch.mode = 'return'; ch.tx = ch.lounge.x; ch.td = ch.lounge.d; ch.after = () => { ch.mode = 'idle'; }; }, 2500);
    };
  }

  frame(t) {
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t;
    this.step(t, dt);
    this.draw(t);
    requestAnimationFrame((n) => this.frame(n));
  }

  step(t, dt) {
    for (const ch of this.chars) {
      const dx = ch.tx - ch.x;
      const dd = (ch.td - ch.d) * 600;
      const dist = Math.hypot(dx, dd);
      ch.walking = dist > 2;
      if (ch.walking) {
        const v = (this.reduce ? 400 : 110) * dt;
        const k = Math.min(1, v / dist);
        ch.x += dx * k;
        ch.d += (dd * k) / 600;
        if (Math.abs(dx) > 1) ch.face = dx > 0 ? 1 : -1;
      } else if (ch.after) {
        const f = ch.after;
        ch.after = null;
        f();
      }
      if (t > ch.blinkAt) { ch.blinkEnd = t + 140; ch.blinkAt = t + 2200 + Math.random() * 3800; }
    }
    // 쉬는 직원들끼리 정해진 대사로 수다 (모델 호출 없음)
    if (t > this.nextTalk) {
      this.nextTalk = t + 6000 + Math.random() * 6000;
      const idle = this.chars.filter((c) => c.mode === 'idle' && !c.walking && c.bubbleUntil < t);
      if (idle.length) {
        const ch = idle[Math.floor(Math.random() * idle.length)];
        this.say(ch.role, SMALL_TALK[Math.floor(Math.random() * SMALL_TALK.length)], 4500);
      }
    }
  }

  // ── 그리기 ──
  draw(t) {
    const g = this.ctx;
    const dark = matchMedia('(prefers-color-scheme: dark)').matches;
    g.clearRect(0, 0, W, H);
    // 뒷벽
    const wall = g.createLinearGradient(0, 0, 0, FLOOR_TOP);
    wall.addColorStop(0, dark ? '#2a2d33' : '#f6efe2');
    wall.addColorStop(1, dark ? '#30343b' : '#ece2cf');
    g.fillStyle = wall;
    g.fillRect(0, 0, W, FLOOR_TOP);
    // 창문 (노을)
    for (const wx of [300, 560]) {
      const sky = g.createLinearGradient(0, 40, 0, 130);
      sky.addColorStop(0, dark ? '#1d2a4a' : '#ffd8a8');
      sky.addColorStop(1, dark ? '#3b2f4f' : '#f7a07a');
      g.fillStyle = sky;
      g.fillRect(wx, 40, 140, 90);
      g.strokeStyle = dark ? '#555' : '#c8b593';
      g.lineWidth = 4;
      g.strokeRect(wx, 40, 140, 90);
      g.beginPath(); g.moveTo(wx + 70, 40); g.lineTo(wx + 70, 130); g.stroke();
    }
    // 간판
    g.fillStyle = BODY;
    g.font = '700 18px system-ui, sans-serif';
    g.textAlign = 'left';
    g.fillText('✳ CLAUDE OFFICE', 30, 60);
    // 바닥 (원근)
    const a = proj(0, 0); const b = proj(W, 0); const c = proj(W, 1); const d = proj(0, 1);
    g.fillStyle = dark ? '#262a30' : '#e8dcc4';
    g.beginPath(); g.moveTo(0, a.y); g.lineTo(W, b.y); g.lineTo(W, H); g.lineTo(0, H); g.fill();
    g.strokeStyle = dark ? '#2f343b' : '#dccfb3';
    g.lineWidth = 1;
    for (let i = 1; i < 8; i++) { const p = proj(0, i / 8); g.beginPath(); g.moveTo(0, p.y); g.lineTo(W, p.y); g.stroke(); }
    for (let x = -400; x <= 1400; x += 100) { const p0 = proj(x, 0); const p1 = proj(x, 1); g.beginPath(); g.moveTo(p0.x, p0.y); g.lineTo(p1.x, p1.y); g.stroke(); }
    void c; void d;
    // 휴게실 러그
    const r = proj(220, 0.8);
    g.fillStyle = dark ? '#3a3046' : '#f3c9b6';
    g.beginPath(); g.ellipse(r.x, r.y, 170 * r.s, 52 * r.s, 0, 0, Math.PI * 2); g.fill();

    // 그릴 것들을 깊이 순서로
    const items = [];
    for (const [role, sp] of Object.entries(SPOTS)) items.push({ d: sp.d, draw: () => this.desk(sp, role, dark) });
    items.push({ d: 0.66, draw: () => this.sofa(dark) });
    items.push({ d: 0.84, draw: () => this.coffee(dark) });
    items.push({ d: 0.5, draw: () => this.plant(960, 0.5) });
    items.push({ d: 0.1, draw: () => this.plant(40, 0.1) });
    for (const ch of this.chars) items.push({ d: ch.d + 0.001, draw: () => this.critter(ch, t, dark) });
    items.sort((x, y) => x.d - y.d).forEach((i) => i.draw());
    for (const ch of this.chars) this.bubble(ch, t, dark);
  }

  box(x, d, w, h, depth, top, front, side) {
    const g = this.ctx;
    const p = proj(x, d);
    const s = p.s;
    const W2 = (w * s) / 2; const Hh = h * s; const D = depth * s;
    // 윗면
    g.fillStyle = top;
    g.beginPath(); g.moveTo(p.x - W2, p.y - Hh); g.lineTo(p.x + W2, p.y - Hh); g.lineTo(p.x + W2 - D * 0.3, p.y - Hh - D); g.lineTo(p.x - W2 + D * 0.3, p.y - Hh - D); g.fill();
    // 앞면
    g.fillStyle = front;
    g.fillRect(p.x - W2, p.y - Hh, W2 * 2, Hh);
    if (side) { g.fillStyle = side; g.fillRect(p.x + W2 - 4 * s, p.y - Hh, 4 * s, Hh); }
    return p;
  }

  desk(sp, role, dark) {
    const g = this.ctx;
    const isCeo = role === 'ceo';
    const p = this.box(sp.x, sp.d, isCeo ? 170 : 130, 44, 36, dark ? '#6b5641' : '#c99a6b', dark ? '#4e3e2f' : '#a87a4f', dark ? '#3e3226' : '#8f6741');
    const s = p.s;
    if (role === 'developer' || role === 'reviewer' || role === 'secretary') {
      // 모니터
      g.fillStyle = dark ? '#111' : '#2b2f36';
      g.fillRect(p.x - 26 * s, p.y - 92 * s, 52 * s, 34 * s);
      g.fillStyle = role === 'developer' ? '#3fbf7f' : '#7fb2ff';
      g.fillRect(p.x - 22 * s, p.y - 88 * s, 44 * s, 26 * s);
      g.fillStyle = dark ? '#111' : '#2b2f36';
      g.fillRect(p.x - 3 * s, p.y - 58 * s, 6 * s, 10 * s);
    } else if (role === 'planner') {
      g.fillStyle = '#fff';
      g.fillRect(p.x - 40 * s, p.y - 58 * s, 26 * s, 18 * s);
      g.fillStyle = '#ffe58a';
      g.fillRect(p.x - 8 * s, p.y - 60 * s, 22 * s, 20 * s);
      g.fillStyle = '#9fd3ff';
      g.fillRect(p.x + 18 * s, p.y - 57 * s, 22 * s, 17 * s);
    } else if (isCeo) {
      g.fillStyle = BODY;
      g.fillRect(p.x - 40 * s, p.y - 58 * s, 80 * s, 12 * s);
      g.fillStyle = '#fff';
      g.font = `600 ${10 * s}px system-ui`;
      g.textAlign = 'center';
      g.fillText('👑 대표석', p.x, p.y - 49 * s);
      if (this.ceoWaiting) {
        g.fillStyle = '#fff8e6';
        g.fillRect(p.x + 30 * s, p.y - 62 * s, 22 * s, 16 * s);
        g.fillStyle = '#d64545';
        g.beginPath(); g.arc(p.x + 52 * s, p.y - 64 * s, 6 * s, 0, Math.PI * 2); g.fill();
      }
    } else if (role === 'recorder') {
      g.fillStyle = '#fff';
      for (let i = 0; i < 3; i++) g.fillRect(p.x - 20 * s + i * 3, p.y - 54 * s - i * 4, 30 * s, 6 * s);
    }
    g.fillStyle = dark ? '#c9c4bb' : '#6b6255';
    g.font = `600 ${11 * s}px system-ui, sans-serif`;
    g.textAlign = 'center';
    if (!isCeo) g.fillText(sp.label, p.x, p.y + 14 * s);
  }

  sofa(dark) {
    const p = this.box(170, 0.66, 190, 34, 30, dark ? '#5b4a72' : '#9b7fd1', dark ? '#4a3c5e' : '#7d63b5');
    const g = this.ctx;
    g.fillStyle = dark ? '#4a3c5e' : '#8a70c2';
    g.fillRect(p.x - 95 * p.s, p.y - 66 * p.s, 190 * p.s, 32 * p.s);
  }

  coffee(dark) {
    const p = this.box(260, 0.84, 70, 22, 26, dark ? '#7a6550' : '#d8b48c', dark ? '#5d4c3c' : '#b8936b');
    const g = this.ctx;
    g.fillStyle = '#fff';
    g.fillRect(p.x - 10 * p.s, p.y - 34 * p.s, 10 * p.s, 10 * p.s);
    g.fillStyle = BODY;
    g.fillRect(p.x + 6 * p.s, p.y - 33 * p.s, 9 * p.s, 9 * p.s);
  }

  plant(x, d) {
    const g = this.ctx;
    const p = this.box(x, d, 34, 26, 20, '#a0522d', '#8b4513');
    g.fillStyle = '#3f9e5a';
    for (const [ox, oy, rr] of [[0, -44, 16], [-12, -36, 12], [12, -36, 12]]) { g.beginPath(); g.arc(p.x + ox * p.s, p.y + oy * p.s, rr * p.s, 0, Math.PI * 2); g.fill(); }
  }

  /** 클로드 직원: 동글동글한 주황 몸, 깜빡이는 눈, 역할 소품 */
  critter(ch, t, dark) {
    const g = this.ctx;
    const p = proj(ch.x, ch.d);
    const s = p.s * 1.05;
    const working = ch.mode === 'work' && !ch.walking;
    const bob = this.reduce ? 0 : ch.walking ? Math.abs(Math.sin(t / 110 + ch.phase)) * 5 : Math.sin(t / (working ? 160 : 600) + ch.phase) * (working ? 2.5 : 1.5);
    const x = p.x;
    const y = p.y - 4 * s - bob * s;
    // 그림자
    g.fillStyle = 'rgba(0,0,0,.14)';
    g.beginPath(); g.ellipse(p.x, p.y, 22 * s, 6 * s, 0, 0, Math.PI * 2); g.fill();
    // 발
    const step = ch.walking && !this.reduce ? Math.sin(t / 90 + ch.phase) * 4 : 0;
    g.fillStyle = BODY_DARK;
    g.beginPath(); g.ellipse(x - 9 * s, p.y - 3 * s - Math.max(0, step) * s, 7 * s, 4 * s, 0, 0, Math.PI * 2); g.fill();
    g.beginPath(); g.ellipse(x + 9 * s, p.y - 3 * s - Math.max(0, -step) * s, 7 * s, 4 * s, 0, 0, Math.PI * 2); g.fill();
    // 몸
    const body = g.createRadialGradient(x - 8 * s, y - 40 * s, 4 * s, x, y - 26 * s, 32 * s);
    body.addColorStop(0, '#f0a080');
    body.addColorStop(1, BODY);
    g.fillStyle = body;
    g.beginPath(); g.ellipse(x, y - 26 * s, 25 * s, 26 * s, 0, 0, Math.PI * 2); g.fill();
    // 팔 (일할 땐 타닥타닥)
    const arm = working && !this.reduce ? Math.sin(t / 70 + ch.phase) * 3 : 0;
    g.strokeStyle = BODY_DARK;
    g.lineWidth = 5 * s;
    g.lineCap = 'round';
    g.beginPath(); g.moveTo(x - 22 * s, y - 22 * s); g.lineTo(x - 28 * s, y - (12 + arm) * s); g.stroke();
    g.beginPath(); g.moveTo(x + 22 * s, y - 22 * s); g.lineTo(x + 28 * s, y - (12 - arm) * s); g.stroke();
    // 배의 반짝이
    g.fillStyle = 'rgba(255,255,255,.55)';
    this.sparkle(x, y - 14 * s, 4.5 * s);
    // 눈 (깜빡임)
    const ex = ch.face * 2 * s;
    const blink = t < ch.blinkEnd;
    g.fillStyle = '#2a1f1a';
    for (const sx of [-9, 9]) {
      if (blink) { g.fillRect(x + sx * s + ex - 4 * s, y - 31 * s, 8 * s, 2 * s); continue; }
      g.beginPath(); g.ellipse(x + sx * s + ex, y - 30 * s, 3.6 * s, 4.6 * s, 0, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#fff';
      g.beginPath(); g.arc(x + sx * s + ex + 1.2 * s, y - 32 * s, 1.3 * s, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#2a1f1a';
    }
    // 볼
    g.fillStyle = 'rgba(255,120,120,.35)';
    g.beginPath(); g.ellipse(x - 15 * s, y - 23 * s, 4 * s, 2.5 * s, 0, 0, Math.PI * 2); g.ellipse(x + 15 * s, y - 23 * s, 4 * s, 2.5 * s, 0, 0, Math.PI * 2); g.fill();
    // 입
    g.strokeStyle = '#2a1f1a';
    g.lineWidth = 1.4 * s;
    g.beginPath(); g.arc(x + ex, y - 24 * s, 3 * s, 0.15 * Math.PI, 0.85 * Math.PI); g.stroke();
    this.accessory(ch, x, y, s);
    // 들고 가는 보고서
    if (ch.carry) {
      g.fillStyle = '#fff';
      g.strokeStyle = '#c9b48f';
      g.lineWidth = 1;
      g.fillRect(x + 18 * s, y - 30 * s, 18 * s, 22 * s);
      g.strokeRect(x + 18 * s, y - 30 * s, 18 * s, 22 * s);
      g.fillStyle = '#c9b48f';
      for (let i = 0; i < 3; i++) g.fillRect(x + 21 * s, y - (26 - i * 5) * s, 12 * s, 1.5 * s);
    }
    // 이름표
    g.fillStyle = dark ? '#e8e6e1' : '#3a3128';
    g.font = `600 ${11 * s}px system-ui, sans-serif`;
    g.textAlign = 'center';
    g.fillText(ch.name, x, p.y + 13 * s);
  }

  sparkle(x, y, r) {
    const g = this.ctx;
    g.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const rr = i % 2 ? r * 0.35 : r;
      g.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.closePath();
    g.fill();
  }

  accessory(ch, x, y, s) {
    const g = this.ctx;
    g.fillStyle = ch.tint;
    g.strokeStyle = ch.tint;
    if (ch.acc === 'cap') {
      g.beginPath(); g.ellipse(x, y - 49 * s, 16 * s, 7 * s, 0, Math.PI, 0); g.fill();
      g.fillRect(x + ch.face * 4 * s - 4 * s, y - 50 * s, 22 * s * ch.face, 3 * s);
    } else if (ch.acc === 'phones') {
      g.lineWidth = 3 * s;
      g.beginPath(); g.arc(x, y - 30 * s, 25 * s, Math.PI * 1.1, Math.PI * 1.9); g.stroke();
      g.fillRect(x - 28 * s, y - 36 * s, 7 * s, 12 * s); g.fillRect(x + 21 * s, y - 36 * s, 7 * s, 12 * s);
    } else if (ch.acc === 'glasses') {
      g.lineWidth = 1.8 * s;
      g.beginPath(); g.arc(x - 9 * s + ch.face * 2 * s, y - 30 * s, 6 * s, 0, Math.PI * 2); g.arc(x + 9 * s + ch.face * 2 * s, y - 30 * s, 6 * s, 0, Math.PI * 2); g.stroke();
    } else if (ch.acc === 'pencil') {
      g.save(); g.translate(x + 16 * s, y - 46 * s); g.rotate(-0.6);
      g.fillRect(0, 0, 18 * s, 4 * s); g.fillStyle = '#2a1f1a'; g.fillRect(18 * s, 1 * s, 3 * s, 2 * s); g.restore();
    } else if (ch.acc === 'bow') {
      g.beginPath(); g.moveTo(x + 10 * s, y - 48 * s); g.lineTo(x + 2 * s, y - 54 * s); g.lineTo(x + 2 * s, y - 42 * s); g.fill();
      g.beginPath(); g.moveTo(x + 10 * s, y - 48 * s); g.lineTo(x + 18 * s, y - 54 * s); g.lineTo(x + 18 * s, y - 42 * s); g.fill();
    }
  }

  bubble(ch, t, dark) {
    let text = '';
    if (ch.bubbleUntil > t) text = ch.bubble;
    else if (ch.work) text = `${ch.work}${ch.mode === 'work' ? '.'.repeat(1 + (Math.floor(t / 400) % 3)) : ''}`;
    if (!text) return;
    const g = this.ctx;
    const p = proj(ch.x, ch.d);
    const s = p.s;
    g.font = `${12 * Math.max(1, s)}px system-ui, sans-serif`;
    const w = Math.min(260, g.measureText(text).width + 18);
    const bx = Math.max(4, Math.min(W - w - 4, p.x - w / 2));
    const by = p.y - 98 * s;
    g.fillStyle = dark ? '#3a3f47' : '#fff';
    g.strokeStyle = ch.tint;
    g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(bx, by, w, 24, 10); g.fill(); g.stroke();
    g.beginPath(); g.moveTo(p.x - 5, by + 24); g.lineTo(p.x, by + 31); g.lineTo(p.x + 5, by + 24); g.fill();
    g.fillStyle = dark ? '#e8e6e1' : '#1f2328';
    g.textAlign = 'center';
    g.fillText(text, bx + w / 2, by + 16, w - 10);
  }
}
