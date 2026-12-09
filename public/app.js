// 클로드 오피스 화면 — 프레임워크 없이, 2.5초마다 상태를 받아 다시 그린다.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');

const STATUS = { planning: '기획 중', awaiting_approval: '승인 대기', running: '진행 중', paused: '멈춤 (확인 필요)', recording: '기록 중', done: '완료', stopped: '중단', failed: '실패' };
const COLS = [['todo', '할 일'], ['dev', '개발'], ['test', '시험'], ['review', '검수'], ['done', '완료'], ['blocked', '막힘']];
const WHO = { ceo: '👑 대표', planner: '🧭 기획 팀장', developer: '🛠️ 개발 직원', reviewer: '🔍 검수 직원', recorder: '✍️ 기록 담당', system: '⚙️ 오피스' };

let state = null;
let selected = localStorage.getItem('goal') || '';

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...opts });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth/')) { showLock(); throw new Error('잠김'); }
  if (!res.ok) throw new Error(data.error || `오류 ${res.status}`);
  return data;
}
const post = (path, body = {}) => api(path, { method: 'POST', body: JSON.stringify(body) });

// ── 잠금 ──
async function showLock() {
  $('app').classList.add('hidden');
  $('lock').classList.remove('hidden');
  const st = await api('/api/auth/status');
  $('setup-form').classList.toggle('hidden', st.setup);
  $('login-form').classList.toggle('hidden', !st.setup);
  if (!st.setup && !st.setupKeyConfigured) $('lock-msg').textContent = '서버에 SETUP_KEY 가 없어 아직 PIN 을 정할 수 없습니다.';
  return st;
}
$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('setup-pin').value !== $('setup-pin2').value) { $('lock-msg').textContent = 'PIN 두 칸이 다릅니다'; return; }
  try { await post('/api/auth/setup', { setupKey: $('setup-key').value, pin: $('setup-pin').value }); start(); } catch (err) { $('lock-msg').textContent = err.message; }
});
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await post('/api/auth/login', { pin: $('login-pin').value }); $('login-pin').value = ''; start(); } catch (err) { $('lock-msg').textContent = err.message; }
});
$('logout').addEventListener('click', async () => { await post('/api/auth/logout'); showLock(); });

// ── 목표 ──
$('goal-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('goal-msg').textContent = '';
  try {
    const { goal } = await post('/api/goals', { title: $('goal-title').value, repo: $('goal-repo').value, cardBudget: Number($('goal-budget').value) });
    selected = goal.id; localStorage.setItem('goal', selected);
    $('goal-title').value = '';
    refresh();
  } catch (err) { $('goal-msg').textContent = err.message; }
});

async function act(kind) {
  try { await post(`/api/goals/${state.goal.id}/${kind}`); refresh(); } catch (err) { alertBox(err.message); }
}
function alertBox(msg) { $('goal-head').insertAdjacentHTML('beforeend', `<p class="msg">${esc(msg)}</p>`); }

// ── 그리기 ──
function renderTop() {
  const b = state.bridge;
  const el = $('bridge');
  const ago = b ? Math.round((Date.now() - b.at) / 1000) : null;
  const on = b && ago < 60;
  el.className = `pill ${on ? 'on' : 'off'}`;
  el.textContent = b ? `맥 브릿지 ${esc(b.name)}: ${on ? '연결됨' : `${ago}초 전 마지막`} · 명령 실행 ${b.allowShell ? '켜짐' : '꺼짐'}` : '맥 브릿지 아직 연결 안 됨';
  const t = state.totals.all;
  $('totals').textContent = `전체 ${fmt(t.calls)}번 호출 · 토큰 ${fmt(t.input_tokens + t.output_tokens + t.cache_write)} · 캐시 재사용 ${fmt(t.cache_read)}`;
  $('repo-list').innerHTML = (b ? b.repos : []).map((r) => `<option value="${esc(r)}">`).join('');
}

function renderGoals() {
  $('goals').innerHTML = state.goals.map((g) => `<li><button data-goal="${esc(g.id)}" aria-current="${state.goal && g.id === state.goal.id}">
    ${esc(g.title.slice(0, 60))}<small>${esc(g.repo)} · ${STATUS[g.status] || g.status}</small></button></li>`).join('') || '<li class="hint">아직 목표가 없습니다</li>';
}
$('goals').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-goal]');
  if (!btn) return;
  selected = btn.dataset.goal; localStorage.setItem('goal', selected); refresh();
});

function renderGoalHead() {
  const g = state.goal;
  const head = $('goal-head');
  if (!g) { head.innerHTML = '<span class="hint">왼쪽에서 목표를 맡겨 보세요.</span>'; return; }
  const t = state.totals.goal;
  const buttons = [];
  if (g.status === 'awaiting_approval') buttons.push('<button data-act="approve">계획 승인</button>');
  if (['planning', 'awaiting_approval', 'running', 'recording'].includes(g.status)) buttons.push('<button data-act="stop" class="ghost">중단</button>');
  if (['paused', 'stopped'].includes(g.status) && state.cards.length) buttons.push('<button data-act="resume">다시 시작</button>');
  head.innerHTML = `<span class="title">${esc(g.title)}</span><span class="status ${esc(g.status)}">${STATUS[g.status] || esc(g.status)}</span>
    <span class="hint">토큰 ${fmt(t.input_tokens + t.output_tokens + t.cache_write)} · 캐시 재사용 ${fmt(t.cache_read)} · ${fmt(t.calls)}번 호출</span>${buttons.join('')}`;
}
$('goal-head').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-act]');
  if (btn) { btn.disabled = true; act(btn.dataset.act); }
});

function cardSpent(cardId) {
  return state.ledger.filter((r) => r.card_id === cardId).reduce((s, r) => s + r.input_tokens + r.output_tokens + r.cache_write, 0);
}

function renderBoard() {
  const board = $('board');
  board.innerHTML = COLS.map(([key, label]) => `<div class="col"><h3>${label}</h3>${state.cards.filter((c) => c.status === key).map((c) => {
    const spent = cardSpent(c.id);
    return `<div class="kcard" data-card="${esc(c.id)}"><b>${c.seq}. ${esc(c.title)}</b>
      <div class="meta">${esc(c.model)} · ${c.files.map(esc).join(', ') || '파일 지정 없음'}${c.attempts ? ` · 실패 ${c.attempts}` : ''}</div>
      <div class="meta">${fmt(spent)} / ${fmt(c.budget)} 토큰</div><div class="bar"><span data-pct="${Math.min(100, Math.round((spent / c.budget) * 100))}"></span></div>
      ${c.feedback ? `<div class="meta">↩ ${esc(c.feedback.slice(0, 140))}</div>` : ''}</div>`;
  }).join('')}</div>`).join('');
  // CSP 때문에 style 속성 대신 CSSOM 으로 막대 길이를 정한다
  board.querySelectorAll('.bar span').forEach((s) => {
    const pct = Number(s.dataset.pct);
    s.style.width = `${pct}%`;
    if (pct >= 100) s.classList.add('over'); else if (pct >= 75) s.classList.add('hot');
  });
}

function renderNotes() {
  $('notes').innerHTML = state.notes.map((n) => `<li><span class="who">${WHO[n.from_role] || esc(n.from_role)}</span> ${esc(n.text)}</li>`).join('');
}

function renderLedger() {
  const seq = Object.fromEntries(state.cards.map((c) => [c.id, c.seq]));
  const rows = state.ledger.map((r) => `<tr><td>${r.card_id ? seq[r.card_id] || '' : '—'}</td><td>${esc(r.kind)}</td><td>${esc(r.model || '')}</td>
    <td>${fmt(r.input_tokens)}</td><td>${fmt(r.output_tokens)}</td><td>${fmt(r.cache_write)}</td><td>${fmt(r.cache_read)}</td></tr>`);
  $('ledger').innerHTML = rows.join('') || '<tr><td colspan="7" class="hint">아직 기록 없음</td></tr>';
}

// ── 사무실 그림 ──
const DESKS = [
  { kind: 'plan', x: 110 }, { kind: 'dev', x: 290 }, { kind: 'test', x: 470 }, { kind: 'review', x: 650 }, { kind: 'record', x: 830 },
];
const COLORS = { plan: '#4d8ef7', dev: '#d97757', test: '#8b5cf6', review: '#14b8a6', record: '#e0a526' };

function activeFor(kind) {
  return state && state.active.find((j) => j.kind === kind);
}

function draw(t) {
  const c = $('office');
  const ctx = c.getContext('2d');
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  ctx.clearRect(0, 0, c.width, c.height);
  ctx.fillStyle = dark ? '#23262c' : '#efe7d6';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.fillStyle = dark ? '#2c3037' : '#e2d6bd';
  ctx.fillRect(0, 210, c.width, 90);
  // 서류가 넘어가는 선
  ctx.strokeStyle = dark ? '#3a3f47' : '#cdbf9f';
  ctx.setLineDash([6, 8]);
  ctx.beginPath(); ctx.moveTo(110, 190); ctx.lineTo(830, 190); ctx.stroke();
  ctx.setLineDash([]);

  for (const d of DESKS) {
    const role = state ? state.roles[d.kind] : null;
    const job = activeFor(d.kind);
    const busy = job && job.status === 'claimed';
    const waiting = job && job.status === 'queued';
    const bob = busy ? Math.sin(t / 180 + d.x) * 4 : 0;
    // 책상
    ctx.fillStyle = dark ? '#4a4036' : '#b98b5e';
    ctx.fillRect(d.x - 55, 200, 110, 14);
    ctx.fillRect(d.x - 48, 214, 8, 40); ctx.fillRect(d.x + 40, 214, 8, 40);
    // 몸
    ctx.fillStyle = COLORS[d.kind];
    ctx.beginPath(); ctx.ellipse(d.x, 165 + bob, 34, 38, 0, 0, Math.PI * 2); ctx.fill();
    // 눈
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(d.x - 12, 155 + bob, 8, 0, Math.PI * 2); ctx.arc(d.x + 12, 155 + bob, 8, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1f2328';
    const look = busy ? Math.sin(t / 400) * 3 : 0;
    ctx.beginPath(); ctx.arc(d.x - 12 + look, 157 + bob, 3.5, 0, Math.PI * 2); ctx.arc(d.x + 12 + look, 157 + bob, 3.5, 0, Math.PI * 2); ctx.fill();
    // 이름
    ctx.font = '600 15px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = dark ? '#e8e6e1' : '#1f2328';
    ctx.fillText(role ? `${role.emoji} ${role.name}` : d.kind, d.x, 280);
    // 말풍선
    let bubble = null;
    if (busy) {
      const card = job.card_id && state.cards.find((x) => x.id === job.card_id);
      const dots = '.'.repeat(1 + (Math.floor(t / 400) % 3));
      bubble = `${card ? `카드 ${card.seq}` : '일하는 중'}${dots}`;
    } else if (waiting) bubble = '차례 기다림';
    if (bubble) {
      ctx.font = '13px system-ui, sans-serif';
      const w = Math.max(80, ctx.measureText(bubble).width + 20);
      ctx.fillStyle = dark ? '#3a3f47' : '#fff';
      ctx.strokeStyle = COLORS[d.kind];
      ctx.beginPath(); ctx.roundRect(d.x - w / 2, 70 + bob, w, 30, 10); ctx.fill(); ctx.stroke();
      ctx.fillStyle = dark ? '#e8e6e1' : '#1f2328';
      ctx.fillText(bubble, d.x, 90 + bob);
    }
  }
  requestAnimationFrame(draw);
}

function renderStaff() {
  // 그림을 못 보는 경우를 위한 글 목록
  $('staff').innerHTML = DESKS.map((d) => {
    const r = state.roles[d.kind];
    const j = activeFor(d.kind);
    const what = j ? (j.status === 'claimed' ? '일하는 중' : '차례 기다림') : '대기';
    return `<li class="${j && j.status === 'claimed' ? 'busy' : ''}" title="${esc(r.reads)}">${r.emoji} ${esc(r.name)} · ${what}${r.model ? ` · 기본 ${esc(r.model)}` : ''}</li>`;
  }).join('');
}

async function refresh() {
  try {
    state = await api(`/api/state${selected ? `?goal=${encodeURIComponent(selected)}` : ''}`);
  } catch { return; }
  renderTop(); renderGoals(); renderGoalHead(); renderBoard(); renderNotes(); renderLedger(); renderStaff();
}

let timer = null;
async function start() {
  const st = await api('/api/auth/status');
  if (!st.authed) { showLock(); return; }
  $('lock').classList.add('hidden');
  $('app').classList.remove('hidden');
  await refresh();
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, 2500);
}

requestAnimationFrame(draw);
start();
