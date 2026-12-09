// 클로드 오피스 화면 — 프레임워크 없이, 2.5초마다 상태를 받아 다시 그린다.
import { OfficeScene, STAFF } from './office-scene.js';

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
let seenLounge = 0;
const scene = new OfficeScene($('office'));

async function api(path, opts = {}) {
  const res = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...opts });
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

// ── 휴게실 ──
$('lounge-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const text = $('lounge-text').value.trim();
  if (!text) return;
  $('lounge-text').value = '';
  try {
    const r = await post('/api/lounge', { text });
    if (r.lesson) scene.say('secretary', '매뉴얼에 적을게요 📒');
    refresh();
  } catch (err) { toast(err.message); }
});
$('lounge').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-idea]');
  if (b) { b.disabled = true; await act('/api/ideas', { text: b.dataset.idea }); toast('아이디어 카드에 넣었어요'); }
});
$('ideas').addEventListener('click', async (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.use) { $('goal-title').value = b.dataset.use; $('goal-title').focus(); }
  if (b.dataset.del) await act('/api/ideas/remove', { id: b.dataset.del });
});

function renderLounge() {
  const names = state.staffNames || {};
  const log = state.lounge || [];
  const list = $('lounge');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 30;
  list.innerHTML = log.slice(-30).map((l) => {
    const me = l.who === 'ceo';
    return `<li class="${me ? 'me' : ''}"><b>${me ? '대표' : esc(names[l.who] || l.who)}</b> ${esc(l.text)}${!me && l.who !== 'secretary' ? ` <button class="mini" data-idea="${esc(l.text.slice(0, 200))}" aria-label="아이디어 카드로">💡</button>` : ''}</li>`;
  }).join('') || '<li class="hint">일이 없으면 직원들이 여기서 쉬어요. 말을 걸어 보세요.</li>';
  if (atBottom) list.scrollTop = list.scrollHeight;
  // 새로 온 말은 캐릭터 머리 위에도
  for (const l of log.filter((x) => x.at > seenLounge && x.who !== 'ceo')) scene.say(l.who, l.text);
  if (log.length) seenLounge = Math.max(seenLounge, log[log.length - 1].at);
  $('chat-left').textContent = `오늘 수다 ${state.chatLeft}번 남음`;
  const ideas = state.ideas || [];
  $('idea-count').textContent = ideas.length ? `(${ideas.length})` : '';
  $('ideas').innerHTML = ideas.map((i) => `<li>${esc(i.text)} <button class="mini" data-use="${esc(i.text)}">요청으로</button><button class="mini ghost" data-del="${esc(i.id)}" aria-label="빼기">✕</button></li>`).join('') || '<li class="hint">휴게실 대화에서 💡를 누르면 여기 모여요</li>';
}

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
    const what = j ? (j.status === 'claimed' ? '일하는 중' : '차례 기다림') : '휴게실';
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

async function refresh() {
  try {
    state = await api(`/api/state${selected ? `?goal=${encodeURIComponent(selected)}` : ''}`);
  } catch { return; }
  renderTop(); renderGoalBar(); renderCeo(); renderBoard(); renderNotes(); renderLedger(); renderStaff(); renderLounge(); renderManual(); renderCompany();
  syncScene();
  if (!state.interview && !$('interview').open) $('interview').showModal();
}

let timer = null;
async function start() {
  const st = await api('/api/auth/status');
  if (!st.authed) { showLock(); return; }
  $('lock').classList.add('hidden');
  $('app').classList.remove('hidden');
  const first = await api(`/api/state${selected ? `?goal=${encodeURIComponent(selected)}` : ''}`).catch(() => null);
  if (first) { for (const g of first.goals) prevStatus[g.id] = g.status; seenLounge = first.lounge.length ? first.lounge[first.lounge.length - 1].at : 0; }
  await refresh();
  clearInterval(timer);
  timer = setInterval(() => { if (!document.hidden) refresh(); }, 2500);
}

start();
