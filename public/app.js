// 클로드 오피스 화면 — 프레임워크 없이, 2.5초마다 상태를 받아 다시 그린다.
import { createOffice, DESKS } from './office3d.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');

const STATUS = { planning: '기획 중', awaiting_approval: '승인 대기', running: '진행 중', paused: '멈춤 (확인 필요)', recording: '기록 중', done: '완료', stopped: '중단', failed: '실패' };
const COLS = [['todo', '할 일'], ['dev', '개발'], ['test', '시험'], ['review', '검수'], ['done', '완료'], ['blocked', '막힘']];
const WHO = { ceo: '👑 대표', planner: '🧭 기획 팀장', developer: '🛠️ 개발 직원', reviewer: '🔍 검수 직원', recorder: '✍️ 기록 담당', system: '⚙️ 오피스' };

const CHAT_WHO = { ceo: '👑 승룡님', system: '⚙️ 오피스' };

let state = null;
let chatSeen = '';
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

// ── 소통방 ──
function renderChat() {
  const list = state.chat || [];
  const key = list.length ? list[list.length - 1].id : '';
  const b = state.chatBudget;
  $('chat-budget').textContent = b ? `오늘 수다 토큰 ${fmt(b.used)} / ${fmt(b.limit)}` : '';
  const thinking = state.active.some((j) => j.kind === 'chat');
  $('chat-idle').disabled = thinking;
  if (key === chatSeen && !thinking === !$('chat').dataset.thinking) return;
  chatSeen = key;
  $('chat').dataset.thinking = thinking ? '1' : '';
  const name = (a) => CHAT_WHO[a] || (state.roles[a] ? `${state.roles[a].emoji} ${state.roles[a].name}` : esc(a));
  $('chat').innerHTML = list.map((m) => `<li class="${m.author === 'ceo' ? 'me' : m.author === 'system' ? 'sys' : ''}">
    <span class="who">${name(m.author)}</span><span class="text">${esc(m.text)}</span>
    ${m.author !== 'ceo' && m.author !== 'system' ? `<button type="button" class="ghost idea" data-idea="${esc(m.id)}">💡 목표로</button>` : ''}</li>`).join('')
    + (thinking ? '<li class="sys"><span class="text">직원들이 생각하는 중…</span></li>' : '')
    || '<li class="hint">아직 조용합니다. 먼저 말을 걸어 보세요.</li>';
  $('chat').scrollTop = $('chat').scrollHeight;
}
async function sendChat(text) {
  $('chat-msg').textContent = '';
  try { await post('/api/chat', text ? { text } : {}); refresh(); } catch (err) { $('chat-msg').textContent = err.message; }
}
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chat-text').value.trim();
  if (!text) return;
  $('chat-text').value = '';
  sendChat(text);
});
$('chat-idle').addEventListener('click', () => sendChat(''));
$('chat').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-idea]');
  if (!btn) return;
  const m = (state.chat || []).find((x) => x.id === btn.dataset.idea);
  if (!m) return;
  $('goal-title').value = m.text.slice(0, 500);
  $('goal-title').focus();
  $('goal-title').scrollIntoView({ block: 'center' });
});

// ── 사무실 그림 (입체) ──
function activeFor(kind) {
  return state && state.active.find((j) => j.kind === kind);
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
  renderTop(); renderGoals(); renderGoalHead(); renderBoard(); renderNotes(); renderLedger(); renderStaff(); renderChat();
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

createOffice($('office'), () => state);
start();
