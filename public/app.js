// 클로드 오피스 화면 — 프레임워크 없이, 2.5초마다 상태를 받아 다시 그린다.
import { OfficeScene, STAFF } from './office3d.js';

export const APP_VERSION = '0.3.0'; // lib/version.js 와 같아야 함

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');

const STATUS = {
  planning: '기획 중', awaiting_approval: '계획 승인 대기', running: '진행 중', asking: '🙋 허락 대기', paused: '멈춤 (확인 필요)',
  recording: '보고서 쓰는 중', review: '👑 대표 확인 대기', done: '완료', rejected: '거절', stopped: '중단', failed: '실패',
};
const COLS = [['todo', '할 일'], ['dev', '개발'], ['test', '시험'], ['review', '검수'], ['done', '완료'], ['blocked', '막힘']];
const WHO = { ceo: '👑 대표', planner: '🧭 토리(기획)', developer: '🛠️ 모모(개발)', reviewer: '🔍 루미(검수)', recorder: '✍️ 도담(기록)', secretary: '📋 하나(비서)', system: '⚙️ 오피스' };
const ROLE_KIND = { planner: 'plan', developer: 'dev', reviewer: 'review', recorder: 'record' };

let state = null;
let selected = localStorage.getItem('goal') || '';
let prevStatus = {};
let chatSeen = '';
const SPEAK = ['plan', 'dev', 'test', 'review', 'record'];
const revealed = new Set(); // 화면에 이미 보여 준 소통방 말
const pending = []; // 한 판에 한꺼번에 온 직원 말을 몇 초 간격으로 하나씩 보여 준다
let chatPrimed = false;
const scene = new OfficeScene($('office'));

async function api(path, opts = {}) {
  const ctl = new AbortController();
  const cut = setTimeout(() => ctl.abort(), opts.timeout || 10000);
  const res = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, signal: ctl.signal, ...opts })
    .catch((e) => { throw new Error(e.name === 'AbortError' ? '서버가 너무 느려요' : '서버에 닿지 않아요'); })
    .finally(() => clearTimeout(cut));
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !path.startsWith('/api/auth/')) { showLock(); throw new Error('잠김'); }
  if (!res.ok) throw new Error(data.error || `오류 ${res.status}`);
  return data;
}
const post = (path, body = {}) => api(path, { method: 'POST', body: JSON.stringify(body) });
async function act(path, body, msgEl) {
  try { await post(path, body); await refresh(); return true; } catch (err) { if (msgEl) msgEl.textContent = err.message; else toast(err.message); return false; }
}
function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.setAttribute('role', 'status');
  el.textContent = msg;
  document.body.append(el);
  setTimeout(() => el.remove(), 4000);
}

// ── 잠금 ──
async function showLock() {
  $('app').classList.add('hidden');
  $('lock').classList.remove('hidden');
  const st = await api('/api/auth/status');
  $('setup-form').classList.toggle('hidden', st.setup);
  $('login-form').classList.toggle('hidden', !st.setup);
  if (!st.setup && !st.setupKeyConfigured) $('lock-msg').textContent = '서버에 SETUP_KEY 가 없어 아직 PIN 을 정할 수 없어요.';
  return st;
}
$('setup-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if ($('setup-pin').value !== $('setup-pin2').value) { $('lock-msg').textContent = 'PIN 두 칸이 달라요'; return; }
  try { await post('/api/auth/setup', { setupKey: $('setup-key').value, pin: $('setup-pin').value }); start(); } catch (err) { $('lock-msg').textContent = err.message; }
});
$('login-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { await post('/api/auth/login', { pin: $('login-pin').value }); $('login-pin').value = ''; start(); } catch (err) { $('lock-msg').textContent = err.message; }
});
$('logout').addEventListener('click', async () => { await post('/api/auth/logout'); showLock(); });

// ── 탭 ──
document.querySelector('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  document.querySelectorAll('.tabs [data-tab]').forEach((x) => x.setAttribute('aria-selected', String(x === b)));
  for (const t of ['office', 'manual', 'company']) $(`tab-${t}`).classList.toggle('hidden', t !== b.dataset.tab);
});

// ── 인터뷰 ──
$('iv-short').addEventListener('click', () => { $('iv-more').classList.add('hidden'); $('iv-short').classList.add('hidden'); });
$('iv-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const { proposal } = await post('/api/interview', { users: $('iv-users').value, never1: $('iv-never1').value, never2: $('iv-never2').value, tone: $('iv-tone').value });
    $('interview').close();
    scene.say('secretary', '팀이 출근해요! 🎉', 5000);
    toast(proposal.why);
    refresh();
  } catch (err) { toast(err.message); }
});

// ── 요청 ──
$('goal-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('goal-msg').textContent = '';
  try {
    const { goal } = await post('/api/goals', { title: $('goal-title').value, repo: $('goal-repo').value, cardBudget: Number($('goal-budget').value) });
    selected = goal.id; localStorage.setItem('goal', selected); localStorage.setItem('repo', $('goal-repo').value);
    $('goal-title').value = '';
    scene.say('planner', '접수! 코드 지도부터 볼게요 🧭');
    refresh();
  } catch (err) { $('goal-msg').textContent = err.message; }
});
$('goal-repo').value = localStorage.getItem('repo') || '';
$('goal-pick').addEventListener('change', () => { selected = $('goal-pick').value; localStorage.setItem('goal', selected); refresh(); });

// ── 대표석 ──
$('ceo').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-ceo]');
  if (!b) return;
  const g = state.goal;
  const kind = b.dataset.ceo;
  const msg = $('ceo-msg');
  if (kind === 'copy') {
    try { await navigator.clipboard.writeText($('merge-text').textContent); toast('복사했어요. 클로드 코드에 붙여 넣으세요'); } catch { toast('복사가 안 돼요. 글을 직접 골라 복사해 주세요'); }
    return;
  }
  if (kind === 'allow' || kind === 'deny') { b.disabled = true; await act(`/api/cards/${b.dataset.card}/model`, { allow: kind === 'allow' }, msg); return; }
  const reason = $('ceo-reason') ? $('ceo-reason').value.trim() : '';
  if (kind === 'redo' && !reason) { msg.textContent = '[다시]는 이유를 적어 주세요. 이유가 업무 매뉴얼로 쌓여요'; $('ceo-reason').focus(); return; }
  b.disabled = true;
  if (await act(`/api/goals/${g.id}/${kind}`, { reason }, msg)) {
    if (kind === 'like') scene.say('recorder', '야호! 🎉');
    if (kind === 'redo') scene.say('developer', '알겠어요, 다시 해 볼게요! 💪');
  }
});

function renderCeo() {
  const g = state.goal;
  const box = $('ceo');
  if (!g) { box.innerHTML = '<h2>👑 대표석</h2><p class="hint">위에 요청을 한 줄 적어 보세요. 처음엔 작고 눈에 보이는 것부터요.</p>'; return; }
  const parts = [`<h2>👑 대표석 <span class="status ${esc(g.status)}">${STATUS[g.status] || esc(g.status)}</span></h2>`];
  if (g.status === 'awaiting_approval') {
    parts.push(`<p>토리가 카드 ${state.cards.length}장으로 나눴어요. 아래 작업 카드를 보고 괜찮으면 승인해 주세요.</p>
      <div class="row"><button data-ceo="approve">계획 승인</button><button data-ceo="stop" class="ghost">그만</button></div>`);
  }
  for (const c of state.cards.filter((x) => x.status === 'ask_model')) {
    const want = state.asks[c.id] || '더 큰 모델';
    parts.push(`<div class="ask"><b>🙋 모모: 카드 ${c.seq}가 두 번 막혔어요.</b>
      <p>${esc(c.model)} 대신 <b>${esc(want)}</b>로 잠깐 바꿔도 될까요? 더 똑똑하지만 사용량을 더 써요.</p>
      <p class="hint">막힌 이유: ${esc((c.feedback || '').slice(0, 160))}</p>
      <div class="row"><button data-ceo="allow" data-card="${esc(c.id)}">${esc(want)}로 허락</button><button data-ceo="deny" data-card="${esc(c.id)}" class="ghost">${esc(c.model)} 그대로 한 번 더</button></div></div>`);
  }
  const r = state.report;
  if (r && ['review', 'done', 'rejected'].includes(g.status)) {
    parts.push(`<dl class="report">
      <dt>무엇이 달라졌나</dt><dd>${esc(r.changed || r.summary)}</dd>
      <dt>직접 확인하는 법</dt><dd class="pre">${esc(r.how_to_check || '(보고서에 없음)')}</dd>
      <dt>매뉴얼 지켰나</dt><dd>${esc(r.manual_ok || '(보고서에 없음)')}</dd></dl>`);
    if (g.status === 'review') {
      parts.push(`<label>이유 (다시·거절할 때. 매뉴얼로 쌓여요)<textarea id="ceo-reason" rows="2" maxlength="500" placeholder="예: 확인하는 법 설명이 어려워요"></textarea></label>
        <div class="row"><button data-ceo="like">👍 좋아요</button><button data-ceo="redo" class="warn">↩ 다시</button><button data-ceo="reject" class="ghost">✋ 거절</button></div>`);
    }
    parts.push(`<details><summary>내 원래 코드에 합치려면</summary><p class="hint">결과는 시험용 가지 <code>${esc(r.branch)}</code> 에만 있어요. 마음에 들면 아래 문장을 복사해 클로드 코드에 붙여 넣으세요.</p>
      <p id="merge-text" class="merge">${esc(r.branch)} 브랜치의 변경을 검토하고 main 에 합쳐 줘. 테스트가 통과하는지 먼저 확인해 줘.</p>
      <button data-ceo="copy" class="ghost">문장 복사</button></details>`);
  }
  if (['paused', 'stopped'].includes(g.status) && state.cards.length) parts.push('<div class="row"><button data-ceo="resume">다시 시작</button></div>');
  if (['planning', 'running', 'recording', 'asking'].includes(g.status)) parts.push('<div class="row"><button data-ceo="stop" class="ghost">그만</button></div>');
  parts.push('<p id="ceo-msg" class="msg" role="alert"></p>');
  const keep = $('ceo-reason') ? $('ceo-reason').value : '';
  const focused = document.activeElement && document.activeElement.id === 'ceo-reason';
  box.innerHTML = parts.join('');
  if ($('ceo-reason')) { $('ceo-reason').value = keep; if (focused) $('ceo-reason').focus(); }
}

// ── 직원 소통방 ──
const CHAT_WHO = { ceo: '👑 대표', plan: WHO.planner, dev: WHO.developer, test: '🧪 테오(시험)', review: WHO.reviewer, record: WHO.recorder, secretary: WHO.secretary, system: WHO.system };
async function sendChat(text) {
  $('chat-msg').textContent = '';
  try {
    const r = await post('/api/chat', text ? { text } : {});
    if (r.lesson) scene.say('secretary', '매뉴얼에 적을게요 📒');
    refresh();
  } catch (err) { $('chat-msg').textContent = err.message; }
}
$('chat-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = $('chat-text').value.trim();
  if (!text) return;
  $('chat-text').value = '';
  sendChat(text);
});
$('chat-idle').addEventListener('click', () => sendChat(''));
$('chat-meet').addEventListener('click', async () => {
  const topic = $('chat-text').value.trim();
  $('chat-text').value = '';
  $('chat-msg').textContent = '';
  try { await post('/api/chat/meeting', { topic }); scene.say('planner', '회의 테이블로 모여요! 🧠', 5000, true); refresh(); } catch (err) { $('chat-msg').textContent = err.message; }
});
$('chat').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-pin]');
  if (!b) return;
  const m = (state.chat || []).find((x) => x.id === b.dataset.pin);
  if (!m) return;
  try { const r = await post('/api/ideas', { text: m.text, by: m.author }); toast(r.dup ? '이미 칠판에 있어요' : '칠판에 붙였어요 📌'); refresh(); } catch (err) { toast(err.message); }
});
$('chat-auto').addEventListener('change', (e) => act('/api/chat/auto', { on: e.target.checked }, $('chat-msg')));
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-idea-text]');
  if (!b) return;
  $('goal-title').value = b.dataset.ideaText.slice(0, 500);
  $('goal-title').focus();
  $('goal-title').scrollIntoView({ block: 'center' });
});

function queueChat(log) {
  for (const m of log) {
    if (revealed.has(m.id) || pending.some((p) => p.id === m.id)) continue;
    if (!chatPrimed || !SPEAK.includes(m.author)) revealed.add(m.id);
    else pending.push(m);
  }
  chatPrimed = true;
}
let revealTimer = null;
let lastReveal = 0;
function pumpChat() {
  if (revealTimer || !pending.length) return;
  const delay = Date.now() - lastReveal > 9000 ? 400 : 3000 + Math.random() * 3500;
  revealTimer = setTimeout(() => {
    revealTimer = null;
    const m = pending.shift();
    if (m) {
      revealed.add(m.id);
      lastReveal = Date.now();
      scene.say(m.author, m.text, 7000, true);
      chatSeen = '';
      if (state) renderChat();
    }
    pumpChat();
  }, delay);
}
$('chat').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-idea]');
  if (!b) return;
  const m = (state.chat || []).find((x) => x.id === b.dataset.idea);
  if (!m) return;
  $('goal-title').value = m.text.slice(0, 500);
  $('goal-title').focus();
  $('goal-title').scrollIntoView({ block: 'center' });
});

function renderChat() {
  queueChat(state.chat || []);
  pumpChat();
  const log = (state.chat || []).filter((m) => revealed.has(m.id));
  const b = state.chatBudget;
  $('chat-budget').textContent = b ? `오늘 수다 토큰 ${fmt(b.used)} / ${fmt(b.limit)}` : '';
  const thinking = state.active.some((j) => j.kind === 'chat');
  $('chat-idle').disabled = thinking;
  $('chat-auto').checked = !!(b && b.auto);
  const typing = pending[0] ? CHAT_WHO[pending[0].author] : '';
  const off = !bridgeOn();
  const key = `${log.length ? log[log.length - 1].id : ''}:${thinking}:${typing}:${off}`;
  if (key === chatSeen) return;
  chatSeen = key;
  const list = $('chat');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  list.innerHTML = (off ? '<li class="offline">🔌 맥 브릿지가 꺼져 있어요. 맥에서 브릿지를 켜야 직원들이 대답해요.</li>' : '') + (log.slice(-40).map((m) => {
    const me = m.author === 'ceo';
    if (String(m.author).startsWith('idea:')) {
      const by = CHAT_WHO[m.author.slice(5)] || '';
      return `<li class="idea-line">💡 <b>${by}의 아이디어</b> ${esc(m.text)} <button class="mini" data-idea-text="${esc(m.text)}">목표로</button></li>`;
    }
    const staff = !me && m.author !== 'system' && m.author !== 'secretary';
    return `<li class="${me ? 'me' : ''}"><b>${CHAT_WHO[m.author] || esc(m.author)}</b> ${esc(m.text)}${staff ? ` <button class="mini ghost" data-idea="${esc(m.id)}" aria-label="이 말을 요청 칸으로">💡 목표로</button> <button class="mini ghost" data-pin="${esc(m.id)}" aria-label="이 말을 아이디어 칠판에 붙이기">📌</button>` : ''}</li>`;
  }).join('') + (typing ? `<li class="hint">✍️ ${typing} 입력 중…</li>` : (thinking ? '<li class="hint">직원들이 생각하는 중…</li>' : ''))
    || '<li class="hint">아직 조용해요. 말을 걸거나 [직원끼리 수다]를 눌러 보세요.</li>');
  if (atBottom) list.scrollTop = list.scrollHeight;
}

function renderIdeas() {
  const ideas = state.ideas || [];
  $('ideas').innerHTML = ideas.map((m) => `<li><span>💡 ${esc(m.text)} <small class="hint">${CHAT_WHO[String(m.author).slice(5)] || ''}</small></span>
    <button class="mini" data-idea-text="${esc(m.text)}">목표로</button></li>`).join('')
    || '<li class="hint">아직 없어요. 직원 회의에서 구체적인 일감이 나오면 여기와 사무실 칠판에 붙어요.</li>';
}

// ── 실시간 진행표 ──
const STAGE_NAMES = ['기획', '승인', '개발', '시험', '검수', '보고서', '대표 확인', '완료'];
const TYPICAL = { plan: 90, dev: 240, test: 60, review: 45, record: 40, chat: 25, lesson: 20, tidy: 30 };
function thinkPct(job) {
  if (!job || job.status !== 'claimed' || !job.claimed_at) return null;
  return Math.min(95, Math.max(1, Math.round(((Date.now() - job.claimed_at) / 1000 / (TYPICAL[job.kind] || 60)) * 100)));
}
function renderPipeline() {
  const rows = state.pipeline || [];
  $('pipeline').innerHTML = rows.map((p) => {
    const steps = STAGE_NAMES.map((n, i) => `<span class="step ${i < p.step ? 'past' : ''} ${i === p.step ? (p.stuck ? 'now stuck' : 'now') : ''}">${n}</span>`).join('<span class="arrow" aria-hidden="true">›</span>');
    const think = thinkPct(p.job);
    const doing = p.ended ? `⏹ ${p.ended}` : p.stuck ? '⚠️ 막힘 — 대표석 확인' : p.job ? (p.job.status === 'claimed' ? `${p.owner} 생각 중 ${think}% (추정)` : `${p.owner} 차례 기다림`) : (p.stage === 'approve' || p.stage === 'ceo' ? '👑 대표님 차례' : p.stage === 'done' ? '✅ 끝' : `${p.owner}`);
    return `<tr data-goal="${esc(p.id)}" class="${state.goal && state.goal.id === p.id ? 'sel' : ''}">
      <td class="ptitle">${esc(p.title.slice(0, 40))}</td>
      <td><div class="steps">${steps}</div></td>
      <td>${p.card ? `카드 ${p.card.seq}/${p.cardsTotal} · ${esc(p.card.title.slice(0, 24))}` : p.cardsTotal ? `카드 ${p.cardsDone}/${p.cardsTotal}` : '—'}</td>
      <td>${esc(doing)}</td>
      <td><div class="bar big"><span data-pct="${p.pct}"></span></div><small>${p.pct}%</small></td></tr>`;
  }).join('') || '<tr><td colspan="5" class="hint">아직 요청이 없어요. 위 [요청 한 줄]에 적으면 여기서 단계별로 움직이는 게 보여요.</td></tr>';
  $('pipeline').querySelectorAll('.bar span').forEach((s) => { s.style.width = `${s.dataset.pct}%`; });
}
// ── 지금 누가 뭐 하나 (1초마다) ──
const KIND_WORK = { plan: '카드 나누기', dev: '코드 고치기', test: '테스트 돌리기', review: '바뀐 곳 검수', record: '보고서 쓰기', lesson: '매뉴얼 정리', tidy: '매뉴얼 정리' };
const STAFF_CHAT = { planner: 'plan', developer: 'dev', tester: 'test', reviewer: 'review', recorder: 'record' };
function ago(ms) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`; }
function renderWho() {
  if (!state) return;
  const chatJob = state.active.find((j) => j.kind === 'chat');
  $('who').innerHTML = STAFF.map((st) => {
    const j = state.active.find((x) => x.kind !== 'chat' && st.kinds.includes(x.kind));
    const meet = chatJob && STAFF_CHAT[st.role];
    let status = '😌 쉬는 중';
    let work = '—';
    let pct = null;
    let since = '';
    if (j) {
      const c = j.card_id && state.cards.find((x) => x.id === j.card_id);
      work = `${KIND_WORK[j.kind] || j.kind}${c ? ` · 카드 ${c.seq} ${c.title.slice(0, 20)}` : ''}`;
      if (j.status === 'claimed') { status = '⚙️ 일하는 중'; pct = thinkPct(j); since = ago(Date.now() - j.claimed_at); } else status = '⏳ 차례 기다림';
    } else if (meet) {
      status = '💬 회의 중'; work = '아이디어 회의';
      if (chatJob.status === 'claimed') { pct = thinkPct(chatJob); since = ago(Date.now() - chatJob.claimed_at); }
    }
    return `<tr class="${pct !== null ? 'sel' : ''}"><td><b>${esc(st.label)}</b></td><td>${status}</td><td>${esc(work)}</td>
      <td>${pct === null ? '—' : `<div class="bar big"><span data-pct="${pct}"></span></div><small>${pct}%</small>`}</td><td>${since || '—'}</td></tr>`;
  }).join('');
  $('who').querySelectorAll('.bar span').forEach((s) => { s.style.width = `${s.dataset.pct}%`; });
}
setInterval(() => { if (!document.hidden) { renderWho(); if (state) renderPipeline(); } }, 1000);

$('pipeline').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-goal]');
  if (!tr) return;
  selected = tr.dataset.goal; localStorage.setItem('goal', selected); refresh();
});

// ── 매뉴얼 ──
$('tidy').addEventListener('click', async () => { if (await act('/api/manual/tidy')) toast('비서가 정리 제안을 만들고 있어요'); });
$('tab-manual').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-m]');
  if (!b) return;
  const op = b.dataset.m;
  if (op === 'edit') {
    const li = b.closest('li');
    const text = prompt('이렇게 고칠까요?', li.dataset.text);
    if (text && text.trim()) await act('/api/manual/edit', { id: b.dataset.id, text });
  } else if (op === 'remove') await act('/api/manual/remove', { id: b.dataset.id });
  else if (op === 'reset') { if (confirm('이 직원 매뉴얼을 기본으로 되돌릴까요?')) await act('/api/manual/reset', { role: b.dataset.role }); }
  else if (op === 'apply') await act('/api/manual/tidy/apply', { index: Number(b.dataset.i) });
  else if (op === 'keep') await act('/api/manual/conflict', { id: b.dataset.id, keep: b.dataset.keep });
});
$('tab-manual').addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-add]');
  if (!f) return;
  e.preventDefault();
  const input = f.querySelector('input');
  if (await act('/api/manual/line', { layer: f.dataset.add === 'company' ? 'company' : 'role', role: f.dataset.add, text: input.value })) input.value = '';
});

const SRC = { default: '기본', ceo: '대표', redo: '[다시]', interview: '인터뷰', tidy: '정리' };
function lines(list, editable = true) {
  return `<ul class="mlines">${list.map((l) => `<li data-text="${esc(l.text)}"><span>${esc(l.text)}${l.stars > 1 ? ` <b class="star" aria-label="${l.stars}번 말함">${'★'.repeat(Math.min(l.stars - 1, 3))}</b>` : ''}</span>
    <small class="hint">${SRC[l.source] || ''}</small>${editable ? `<button class="mini ghost" data-m="edit" data-id="${esc(l.id)}">고치기</button><button class="mini ghost" data-m="remove" data-id="${esc(l.id)}">빼기</button>` : ''}</li>`).join('') || '<li class="hint">아직 없어요</li>'}</ul>`;
}
const addForm = (key, ph) => `<form class="row" data-add="${key}"><input maxlength="200" aria-label="새 줄" placeholder="${esc(ph)}" required><button>넣기</button></form>`;

function renderManual() {
  const m = state.manual;
  const safety = `<div class="card-box layer"><h3>① 안전 규칙 <small class="hint">고정 · 아무도 못 바꿔요</small></h3><ul class="mlines">${m.safety.map((t) => `<li><span>🛡️ ${esc(t)}</span></li>`).join('')}</ul></div>`;
  const company = `<div class="card-box layer"><h3>② 전사 매뉴얼 <small class="hint">모든 직원이 봐요 · 누가 쓰는 앱인지, 말투, 하면 안 되는 것</small></h3>${lines(m.company)}${addForm('company', '예: 아이 화면에 무서운 말 쓰지 않기')}</div>`;
  const roles = Object.entries(m.roleNames).map(([r, name]) => `<div class="card-box layer" id="man-${r}"><div class="row between"><h3>③ ${esc(name)}</h3><button class="mini ghost" data-m="reset" data-role="${r}">기본으로 되돌리기</button></div>${lines(m.roles[r] || [])}${addForm(r, '이 직원이 일하는 법 한 줄')}</div>`).join('');
  $('manual').innerHTML = safety + company + roles;
  $('conflicts').innerHTML = (m.conflicts || []).map((c) => `<div class="ask"><b>⚖️ 예전 기준과 부딪혀요. 하나를 골라 주세요.</b>
    <div class="row"><button class="ghost" data-m="keep" data-id="${esc(c.id)}" data-keep="old">예전: ${esc(c.old_text)}</button><button data-m="keep" data-id="${esc(c.id)}" data-keep="new">새로: ${esc(c.text)}</button></div></div>`).join('');
  const tidy = m.tidy && m.tidy.suggestions.filter((s) => !s.applied);
  $('tidy-list').innerHTML = tidy && tidy.length ? `<h3>정리 제안</h3><ul class="mlines">${m.tidy.suggestions.map((s, i) => (s.applied ? '' : `<li><span>${s.action === 'merge' ? `합치기 → "${esc(s.text)}"` : `빼기 (${s.ids.length}줄)`} <small class="hint">${esc(s.why)}</small></span><button class="mini" data-m="apply" data-i="${i}">반영</button></li>`)).join('')}</ul>` : '';
  const total = m.company.length + Object.values(m.roles).reduce((n, l) => n + l.length, 0);
  const stale = total >= 8 && Date.now() - (m.tidy_at || 0) > 7 * 864e5;
  $('tidy-remind').classList.toggle('hidden', !stale);
  $('manual-dot').classList.toggle('hidden', !(stale || (m.conflicts || []).length || (tidy && tidy.length)));
}

// ── 회사 ──
function renderCompany() {
  const m = state.manual;
  $('company').innerHTML = STAFF.map((st) => {
    const kind = ROLE_KIND[st.role];
    const role = kind ? state.roles[kind] : null;
    const n = (m.roles[st.role] || []).length;
    return `<div class="staff-card"><div class="avatar ${st.role}" aria-hidden="true"></div><div><b>${esc(st.name)} · ${esc(m.roleNames[st.role])}</b>
      <p class="hint">${role ? `기본 모델 ${esc(role.model)} · 받는 것: ${esc(role.reads)}` : '모델 haiku · 인터뷰·매뉴얼 정리·휴게실 담당 (인터뷰와 잡담 대사는 0토큰)'}</p>
      <p class="hint">매뉴얼 ③ ${n}줄 + 전사 ${m.company.length}줄 + 안전 ${m.safety.length}줄</p></div></div>`;
  }).join('') + `<div class="staff-card"><div class="avatar test" aria-hidden="true"></div><div><b>🧪 시험대</b><p class="hint">모델이 아니라 맥의 프로그램이 테스트를 돌려요(0토큰). 맥에서 명령 실행을 켜야만 돌아요.</p></div></div>`;
  const iv = state.interview;
  $('proposal').classList.toggle('hidden', !iv);
  if (iv) $('proposal').textContent = `📋 비서 제안: ${iv.team.join(' · ')} — ${iv.why}`;
}

// ── 목표·보드·메모·장부 ──
function bridgeOn() {
  const b = state && state.bridge;
  return !!(b && Date.now() - b.at < 60000);
}
function renderTop() {
  const b = state.bridge;
  const el = $('bridge');
  const ago = b ? Math.round((Date.now() - b.at) / 1000) : null;
  const on = b && ago < 60;
  el.className = `pill ${on ? 'on' : 'off'}`;
  el.textContent = b ? `맥 ${b.name}: ${on ? '연결됨' : `${ago}초 전`} · 명령 실행 ${b.allowShell ? '켜짐' : '꺼짐'}` : '맥 브릿지 연결 안 됨';
  const t = state.totals.all;
  $('totals').textContent = `토큰 ${fmt(t.input_tokens + t.output_tokens + t.cache_write)} · 캐시 재사용 ${fmt(t.cache_read)} · ${fmt(t.calls)}번`;
  $('repo-list').innerHTML = (b ? b.repos : []).map((r) => `<option value="${esc(r)}">`).join('');
  if (!$('goal-repo').value && b && b.repos.length === 1) $('goal-repo').value = b.repos[0];
}

function renderGoalBar() {
  $('goal-pick').innerHTML = state.goals.map((g) => `<option value="${esc(g.id)}" ${state.goal && g.id === state.goal.id ? 'selected' : ''}>${esc(g.title.slice(0, 50))} · ${STATUS[g.status] || g.status}</option>`).join('') || '<option>아직 목표가 없어요</option>';
  const g = state.goal;
  if (!g) { $('goal-head').innerHTML = ''; return; }
  const t = state.totals.goal;
  $('goal-head').innerHTML = `<span class="hint">${esc(g.repo)} · 토큰 ${fmt(t.input_tokens + t.output_tokens + t.cache_write)} · 캐시 재사용 ${fmt(t.cache_read)} · ${fmt(t.calls)}번 호출</span>`;
}

function cardSpent(cardId) {
  return state.ledger.filter((r) => r.card_id === cardId).reduce((s, r) => s + r.input_tokens + r.output_tokens + r.cache_write, 0);
}

function renderBoard() {
  const board = $('board');
  const colOf = (c) => (c.status === 'ask_model' ? 'blocked' : c.status);
  board.innerHTML = COLS.map(([key, label]) => `<div class="col"><h3>${label}</h3>${state.cards.filter((c) => colOf(c) === key).map((c) => {
    const spent = cardSpent(c.id);
    return `<div class="kcard"><b>${c.seq}. ${esc(c.title)}</b>
      <div class="meta">${esc(c.model)} · ${c.files.map(esc).join(', ') || '파일 지정 없음'}${c.attempts ? ` · 실패 ${c.attempts}` : ''}${c.status === 'ask_model' ? ' · 🙋 허락 대기' : ''}</div>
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

function renderStaff() {
  // 그림을 못 보는 경우를 위한 글 목록
  $('staff').innerHTML = STAFF.map((st) => {
    const j = state.active.find((x) => scene.char(st.role).kinds.includes(x.kind));
    const what = j ? (j.status === 'claimed' ? '일하는 중' : '차례 기다림') : '쉬는 중';
    return `<li class="${j && j.status === 'claimed' ? 'busy' : ''}">${esc(st.name)} · ${what}</li>`;
  }).join('');
}

function syncScene() {
  const g = state.goal;
  const ask = state.cards.some((c) => c.status === 'ask_model');
  scene.update({
    jobs: state.active,
    cardTitle: (j) => { const c = j.card_id && state.cards.find((x) => x.id === j.card_id); return c ? `카드 ${c.seq}` : ({ plan: '카드 나누는 중', record: '보고서 쓰는 중', lesson: '매뉴얼 정리', tidy: '매뉴얼 정리', chat: '대답 생각 중' }[j.kind] || ''); },
    ceoWaiting: !!g && ['review', 'awaiting_approval', 'asking'].includes(g.status),
    askRole: ask ? 'developer' : null,
    ideas: state.ideas || [],
    bridgeOn: bridgeOn(),
  });
  for (const x of state.goals) {
    const before = prevStatus[x.id];
    if (before && before !== x.status) {
      if (x.status === 'review') scene.deliver('recorder', '보고서 왔어요! 📄');
      if (x.status === 'awaiting_approval') scene.deliver('planner', '계획 가져왔어요! 🗂️');
    }
    prevStatus[x.id] = x.status;
  }
}

// ── 동기화·업데이트 모드 ──
// 평소 2.5초마다 받아 온다. 느리거나 끊기면 10초 간격으로 늦추고(서버 부담 줄이기), 돌아오면 원래대로.
// 업데이트 모드: 배포하는 동안 버튼을 잠그고 5초마다 서버 버전을 확인, 새 버전이 뜨면 화면을 새로 받는다.
const sync = { sawDown: false, last: 0, ms: 0, fails: 0, slow: false, update: false, server: null, checked: 0, busy: false };
const SYNC_KEY = 'updateMode';

async function refresh() {
  if (sync.busy) return;
  sync.busy = true;
  const t0 = performance.now();
  try {
    state = await api(`/api/state${selected ? `?goal=${encodeURIComponent(selected)}` : ''}`, { timeout: 8000 });
    sync.ms = Math.round(performance.now() - t0);
    sync.last = Date.now();
    sync.fails = 0;
    sync.slow = sync.ms > 3000;
  } catch (err) {
    if (err.message === '잠김') { sync.busy = false; return; }
    sync.fails += 1;
    sync.slow = true;
    sync.busy = false;
    renderSync();
    return;
  }
  sync.busy = false;
  renderTop(); renderGoalBar(); renderCeo(); renderBoard(); renderNotes(); renderLedger(); renderStaff(); renderChat(); renderIdeas(); renderPipeline(); renderWho(); renderManual(); renderCompany();
  syncScene();
  renderSync();
  if (!state.interview && !$('interview').open && !sync.update) $('interview').showModal();
}

async function checkVersion() {
  try {
    const { version } = await api('/api/version', { timeout: 5000 });
    sync.server = version;
    sync.checked = Date.now();
    return version;
  } catch { return null; }
}

function setUpdateMode(on) {
  sync.update = on;
  post('/api/hold', { on }).catch(() => {}); // 서버가 살아 있으면 브릿지에 새 일을 주지 않게
  if (on) localStorage.setItem(SYNC_KEY, '1'); else localStorage.removeItem(SYNC_KEY);
  document.body.classList.toggle('updating', on);
  renderSync();
  schedule(0);
}

function hardReload() {
  // 화면 파일을 새로 받도록 주소에 표시를 붙여 다시 연다
  const u = new URL(location.href);
  u.searchParams.set('v', String(Date.now()));
  location.replace(u.toString());
}

function renderSync() {
  const btn = $('sync');
  const newer = sync.server && sync.server !== APP_VERSION;
  const down = sync.fails >= 2;
  const mode = sync.update ? 'update' : newer ? 'newer' : down ? 'down' : sync.slow ? 'slow' : 'ok';
  btn.dataset.mode = mode;
  btn.title = { ok: '동기화 정상', slow: '서버가 느려요', down: '서버에 닿지 않아요', newer: '새 버전이 있어요', update: '업데이트 모드' }[mode];
  $('sync-label').textContent = { ok: '동기화', slow: '느림', down: '끊김', newer: '새 버전', update: '업데이트 중' }[mode];
  const ago = sync.last ? Math.round((Date.now() - sync.last) / 1000) : null;
  $('sync-info').innerHTML = `마지막 동기화 ${ago === null ? '아직' : `${ago}초 전`} · 응답 ${sync.ms ? `${fmt(sync.ms)}ms` : '—'}${sync.fails ? ` · 실패 ${sync.fails}번` : ''}<br>
    받는 간격 ${sync.update ? '5초 (업데이트 확인)' : sync.slow || sync.fails ? '10초 (느려서 늦춤)' : '2.5초'} · 화면 v${APP_VERSION} · 서버 ${sync.server ? `v${esc(sync.server)}` : '확인 전'}`;
  $('sync-apply').classList.toggle('hidden', !newer);
  $('sync-mode').textContent = sync.update ? '업데이트 모드 끝내기' : '🛠 업데이트 모드 켜기';
  $('sync-banner').classList.toggle('hidden', !(sync.update || down));
  $('sync-banner-off').classList.toggle('hidden', !sync.update);
  $('sync-banner-text').textContent = sync.update
    ? '🛠 업데이트 모드: 버튼을 잠갔고, 브릿지는 하던 일만 마치고 새 일은 받지 않아요. 5초마다 서버를 확인하고 새 버전이 뜨면 자동으로 새로고침해요.'
    : '📡 서버에 닿지 않아요. 10초마다 다시 시도해요. 배포 중이면 [업데이트 모드]를 켜 두세요.';
}

$('sync').addEventListener('click', () => {
  const panel = $('sync-panel');
  const open = panel.classList.toggle('hidden') === false;
  $('sync').setAttribute('aria-expanded', String(open));
  if (open) { checkVersion().then(renderSync); renderSync(); }
});
$('sync-now').addEventListener('click', async () => {
  chatSeen = '';
  sync.fails = 0;
  const r = await post('/api/sync').catch(() => null);
  if (r && r.requeued) toast(`브릿지가 안 보여서 멈춘 일 ${r.requeued}건을 다시 줄 세웠어요`);
  await Promise.all([refresh(), checkVersion()]);
  renderSync();
  toast(sync.fails ? '아직 서버에 닿지 않아요' : '최신 상태로 맞췄어요');
  schedule();
});
$('sync-mode').addEventListener('click', () => setUpdateMode(!sync.update));
$('sync-banner-off').addEventListener('click', () => setUpdateMode(false));
$('sync-apply').addEventListener('click', hardReload);
$('sync-reload').addEventListener('click', hardReload);
document.addEventListener('click', (e) => {
  if (!e.target.closest('#sync, #sync-panel')) { $('sync-panel').classList.add('hidden'); $('sync').setAttribute('aria-expanded', 'false'); }
});

let timer = null;
function schedule(gap) {
  clearTimeout(timer);
  const wait = gap ?? (sync.update ? 5000 : (sync.slow || sync.fails ? 10000 : 2500));
  timer = setTimeout(tick, wait);
}
async function tick() {
  if (sync.update) {
    const v = await checkVersion();
    // 새 버전이 떴거나, 끊겼던 서버가 돌아왔으면(배포가 끝났다는 뜻) 화면을 새로 받는다
    if (v && (v !== APP_VERSION || sync.sawDown)) { hardReload(); return; }
    if (!v) sync.sawDown = true;
    else await refresh();
  } else if (!document.hidden) {
    await refresh();
    if (Date.now() - sync.checked > 60000) await checkVersion();
  }
  renderSync();
  schedule();
}

async function start() {
  const st = await api('/api/auth/status');
  if (!st.authed) { showLock(); return; }
  $('lock').classList.add('hidden');
  $('app').classList.remove('hidden');
  const first = await api(`/api/state${selected ? `?goal=${encodeURIComponent(selected)}` : ''}`).catch(() => null);
  if (first) { for (const g of first.goals) prevStatus[g.id] = g.status; }
  if (localStorage.getItem(SYNC_KEY)) { sync.update = true; document.body.classList.add('updating'); }
  await checkVersion();
  if (sync.update && new URL(location.href).searchParams.has('v')) {
    setUpdateMode(false);
    toast(`업데이트 끝! 화면 v${APP_VERSION} 로 다시 받았어요 ✨`);
  }
  await refresh();
  schedule();
}

start();
