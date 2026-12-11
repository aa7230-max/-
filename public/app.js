// 클로드 오피스 화면 — 프레임워크 없이, 2.5초마다 상태를 받아 다시 그린다.
import { OfficeScene, STAFF } from './office3d.js';
import { renderFlowMap } from './flowmap.js';
import { groupThreadMessages, threadsHTML } from './threads.js';
import { planMindMap, renderAiDraw } from './ai-draw.js';

export const APP_VERSION = '0.5.0'; // lib/version.js 와 같아야 함

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = (n) => Number(n || 0).toLocaleString('ko-KR');

const STATUS = {
  planning: '기획 중', awaiting_approval: '계획 승인 대기', running: '진행 중', asking: '🙋 허락 대기', paused: '멈춤 (확인 필요)',
  recording: '보고서 쓰는 중', review: '👑 대표 확인 대기', done: '완료', rejected: '거절', stopped: '중단', failed: '실패',
};
const COLS = [['todo', '할 일'], ['dev', '개발'], ['test', '시험'], ['review', '검수'], ['done', '완료'], ['blocked', '막힘']];
const WHO = { ceo: '👑 대표', planner: '🧭 토리(기획)', developer: '🛠️ 모모(개발)', tester: '🧪 테오(시험)', reviewer: '🔍 루미(검수)', recorder: '✍️ 도담(기록)', secretary: '📋 하나(비서)', muse: '✨ Muse(기획+개발)', system: '⚙️ 오피스' };
const ROLE_KIND = { planner: 'plan', developer: 'dev', reviewer: 'review', recorder: 'record' };

let state = null;
let selected = localStorage.getItem('goal') || '';
let prevStatus = {};
let celebrate = null; // { role, until } — 완료·보고서 도착 시 직원이 기뻐하기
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
  for (const t of ['office', 'manual', 'company', 'settings']) $(`tab-${t}`).classList.toggle('hidden', t !== b.dataset.tab);
});

// 더보기(흐름 네비)에서 탭으로 가기
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab-link]');
  if (!b) return;
  document.querySelector(`.tabs [data-tab="${b.dataset.tabLink}"]`)?.click();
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
// ── 프로젝트 전환 (배포 화면의 프로젝트 8개; 저장소가 확인된 것만 연결) ──
const PROJECTS = [
  { name: 'CLOVER (구름 앱)', repo: 'clover' },
  { name: 'GRUM HOME (구름 홈)', repo: 'grum-home' },
  { name: 'SWORD WORLD (소드 월드)', repo: 'Sward_world' },
  { name: 'SOURCE LAB', repo: '' },
  { name: 'VOICE ANATOMY STUDIO', repo: '' },
  { name: 'INTERVAL RUNNER', repo: '' },
  { name: 'SKYWORLD', repo: '' },
  { name: 'LUMI', repo: '' },
];
$('project-pick').innerHTML = '<option value="">프로젝트 선택 (선택 사항)</option>' + PROJECTS.map((p, i) => `<option value="${i}">${esc(p.name)}${p.repo ? '' : ' · 저장소 미연결'}</option>`).join('');
$('project-pick').addEventListener('change', (e) => {
  const p = PROJECTS[Number(e.target.value)];
  if (!p) { $('project-hint').textContent = ''; return; }
  if (p.repo) { $('goal-repo').value = p.repo; $('project-hint').textContent = `${p.name} → 저장소 ${p.repo}`; }
  else { $('goal-repo').value = ''; $('project-hint').textContent = `${p.name}은(는) 아직 저장소가 연결되지 않았어요. 저장소 이름을 직접 적어 주세요.`; $('goal-repo').focus(); }
});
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
  if (kind === 'handoff-pickle') {
    b.disabled = true;
    const reason = ($('ceo-reason') ? $('ceo-reason').value.trim() : '') || '무거운 디테일 수정이 필요합니다';
    if (await act(`/api/goals/${g.id}/handoff`, { to: 'pickle', reason }, msg)) toast('Pickle에게 인계했어요. 카드 한 장으로 붙었어요.');
    return;
  }
  if (kind === 'handoff-code') { toast('Claude Code는 오늘 저녁 토큰 복귀 후예요. 지금은 Pickle에게 인계하거나, 저녁 복귀 후 할 일 목록에 적어 두세요.'); return; }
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
    // 결과물 전달 보장: 전달 manifest가 있으면 브랜치·미리보기·빠진 것을 보여준다
    const d = state.delivery;
    if (d) {
      parts.push(`<div class="delivery"><b>📦 결과물 전달 ${d.delivered ? '완료' : '⚠️ 빠진 것 있음'}</b>
        <p class="hint">브랜치 <code>${esc(d.branch)}</code>${d.preview_url ? ` · <a href="${esc(d.preview_url)}" target="_blank" rel="noopener">미리보기 열기 ↗</a>` : ''}</p>
        ${d.missing.length ? `<p class="warn-text">⚠️ 전달 빠짐: ${esc(d.missing.join(' · '))} — 대표에게 가기 전에 채워 주세요.</p>` : '<p class="hint">브랜치·확인 방법·요약이 다 있어요.</p>'}</div>`);
    }
    parts.push(`<p><a href="/briefing.html?goal=${esc(g.id)}" target="_blank" rel="noopener">📣 브리핑으로 보기 ↗</a> <small class="hint">스케치 → 미리보기 → 핵심 3줄을 한 화면에</small></p>`);
    // 무거운 일 인계: Pickle은 지금, Claude Code는 오늘 저녁 토큰 복귀 후
    if (g.status === 'review') {
      parts.push(`<div class="row"><button data-ceo="handoff-pickle" class="ghost">🔀 Pickle에게 무거운 작업 인계</button><button data-ceo="handoff-code" class="ghost" title="오늘 저녁 토큰 복귀 후">⏳ Claude Code 인계 (오늘 저녁 이후)</button></div>
        <p class="hint">Muse는 빠른 초안·미리보기까지, 무거운 디테일은 Pickle이 이어받아요. Claude Code는 오늘 저녁 토큰이 돌아온 뒤에 인계할 수 있어요.</p>`);
    }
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
const CHAT_WHO = { ceo: '👑 대표', plan: WHO.planner, dev: WHO.developer, test: '🧪 테오(시험)', review: WHO.reviewer, record: WHO.recorder, secretary: WHO.secretary, muse: WHO.muse, system: WHO.system };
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
$('chat-standup').addEventListener('click', async () => {
  $('chat-msg').textContent = '';
  try { const r = await post('/api/meeting/standup', {}); toast(r.queued ? '스탠드업을 소집했어요 ☀️' : (r.reason || '오늘 스탠드업은 이미 했어요')); refresh(); } catch (err) { $('chat-msg').textContent = err.message; }
});
function renderStandup() {
  const box = $('standup-box');
  const m = state.standup;
  if (!m) { box.innerHTML = '<p class="hint">☀️ 스탠드업: 아직 오늘 회의록이 없어요. [스탠드업]을 누르면 막힌 일·승인 대기·진행 중인 일을 모아 회의하고 회의록을 남겨요. (하루 1번, 오전 8~10시에는 한가할 때 자동으로 소집돼요)</p>'; return; }
  const when = new Date(m.at).toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  box.innerHTML = `<details><summary>☀️ 오늘 스탠드업 회의록 <small class="hint">${esc(when)} · ${esc(m.topic || '')}</small></summary><pre class="pre">${esc(m.md || '')}</pre></details>`;
}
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
  // 토론 스레드로 묶어 보여준다 (질문→논의→다듬기→결정). 결정된 아이디어만 목표 후보 표시.
  const decidedIds = new Set((state.threads || []).filter((t) => t.decided).flatMap((t) => (t.decision && t.decision.what ? [t.decision.what] : [])));
  const groups = groupThreadMessages(log.slice(-40));
  const whoName = (a) => CHAT_WHO[a] || a;
  list.innerHTML = (off ? '<li class="offline">🔌 맥 브릿지가 꺼져 있어요. 맥에서 브릿지를 켜야 직원들이 대답해요.</li>' : '')
    + threadsHTML(groups, { who: whoName, decidedIds })
    + (typing ? `<li class="hint">✍️ ${typing} 입력 중…</li>` : (thinking ? '<li class="hint">직원들이 생각하는 중…</li>' : ''))
    || '<li class="hint">아직 조용해요. 말을 걸거나 [직원끼리 수다]를 눌러 보세요.</li>';
  if (atBottom) list.scrollTop = list.scrollHeight;
}

function renderIdeas() {
  const ideas = state.ideas || [];
  const decidedIds = new Set((state.threads || []).filter((t) => t.decided).flatMap((t) => (t.decision && t.decision.what ? [t.decision.what] : [])));
  $('ideas').innerHTML = ideas.map((m) => `<li><span>💡 ${esc(m.text)} <small class="hint">${CHAT_WHO[String(m.author).slice(5)] || ''}</small>${decidedIds.has(m.text) ? ' <span class="stage-chip decided">✅ 결정됨 — 목표 후보</span>' : ''}</span>
    <button class="mini" data-idea-text="${esc(m.text)}">목표로</button> <button class="mini ghost" data-aidraw="${esc(m.text)}">▶ AI가 그려주기</button></li>`).join('')
    || '<li class="hint">아직 없어요. 직원 회의에서 구체적인 일감이 나오면 여기와 사무실 칠판에 붙어요.</li>';
}
let aidrawCtl = null;
document.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-aidraw]');
  if (!b) return;
  const box = $('aidraw-box');
  if (aidrawCtl) aidrawCtl.destroy();
  const plan = planMindMap({ title: b.dataset.aidraw, description: b.dataset.aidraw, byName: 'Muse' });
  aidrawCtl = renderAiDraw(box, plan, { autoplay: true });
  box.scrollIntoView({ block: 'nearest' });
});

// ── 실시간 진행표 ──
// 8단계(기획·승인·개발·시험·검수·보고서·대표 확인·완료)를 4단계 큰 흐름으로 묶어 보여준다
const PHASES = ['기획', '개발', '시험·검수', '결과'];
const phaseOf = (step) => (step <= 1 ? 0 : step === 2 ? 1 : step <= 4 ? 2 : 3);
const TYPICAL = { plan: 90, dev: 240, test: 60, review: 45, record: 40, chat: 25, lesson: 20, tidy: 30 };
function thinkPct(job) {
  if (!job || job.status !== 'claimed' || !job.claimed_at) return null;
  return Math.min(95, Math.max(1, Math.round(((Date.now() - job.claimed_at) / 1000 / (TYPICAL[job.kind] || 60)) * 100)));
}
function renderPipeline() {
  const rows = state.pipeline || [];
  // 오늘 현황(실측): 파이프라인의 실제 카드 수로만 계산한다. 생각 %는 추정치와 구분한다.
  const done = rows.reduce((n, p) => n + (p.cardsDone || 0), 0);
  const total = rows.reduce((n, p) => n + (p.cardsTotal || 0), 0);
  const running = rows.filter((p) => ['running', 'asking', 'paused'].includes(p.status)).length;
  const waiting = total - done;
  $('today-strip').innerHTML = total
    ? `오늘 현황 <b>(실측 · 지금 기준)</b>: 완료 카드 ${fmt(done)}장 · 진행 중 ${running}건 · 대기 ${waiting}장`
    : '오늘 현황 <b>(실측)</b>: 아직 카드가 없어요. 위에서 일을 맡기면 숫자가 생겨요.';
  // 지도 보기: 켜져 있으면 지도를 그리고, 표는 그대로 둔다 (표가 기본값·대체 수단)
  if (flowmapOn) {
    if (flowmapCtl) flowmapCtl.destroy();
    flowmapCtl = renderFlowMap($('flowmap-box'), rows);
  }
  $('pipeline').innerHTML = rows.map((p) => {
    const ph = phaseOf(p.step);
    const steps = PHASES.map((n, i) => `<span class="step ${i < ph ? 'past' : ''} ${i === ph ? (p.stuck ? 'now stuck' : 'now') : ''}">${n}</span>`).join('<span class="arrow" aria-hidden="true">›</span>');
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
const STAFF_CHAT = { planner: 'plan', developer: 'dev', tester: 'test', reviewer: 'review', recorder: 'record', muse: 'plan' };
function ago(ms) { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`; }
function renderWho() {
  if (!state) return;
  const chatJob = state.active.find((j) => j.kind === 'chat');
  $('who').innerHTML = STAFF.map((st) => {
    const j = st.role === 'muse'
      ? state.active.find((x) => x.kind !== 'chat' && ['plan', 'dev'].includes(x.kind))
      : state.active.find((x) => x.kind !== 'chat' && st.kinds.includes(x.kind));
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

let flowmapOn = false;
let flowmapCtl = null;
$('pipeline-toggle').addEventListener('click', () => {
  flowmapOn = !flowmapOn;
  $('pipeline-toggle').setAttribute('aria-pressed', String(flowmapOn));
  $('pipeline-toggle').textContent = flowmapOn ? '📋 표로 보기' : '🗺️ 지도로 보기';
  $('flowmap-box').classList.toggle('hidden', !flowmapOn);
  if (flowmapOn && state) renderPipeline();
  else if (flowmapCtl) { flowmapCtl.destroy(); flowmapCtl = null; }
});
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
  applyManualFilter();
  $('conflicts').innerHTML = (m.conflicts || []).map((c) => `<div class="ask"><b>⚖️ 예전 기준과 부딪혀요. 하나를 골라 주세요.</b>
    <div class="row"><button class="ghost" data-m="keep" data-id="${esc(c.id)}" data-keep="old">예전: ${esc(c.old_text)}</button><button data-m="keep" data-id="${esc(c.id)}" data-keep="new">새로: ${esc(c.text)}</button></div></div>`).join('');
  const tidy = m.tidy && m.tidy.suggestions.filter((s) => !s.applied);
  $('tidy-list').innerHTML = tidy && tidy.length ? `<h3>정리 제안</h3><ul class="mlines">${m.tidy.suggestions.map((s, i) => (s.applied ? '' : `<li><span>${s.action === 'merge' ? `합치기 → "${esc(s.text)}"` : `빼기 (${s.ids.length}줄)`} <small class="hint">${esc(s.why)}</small></span><button class="mini" data-m="apply" data-i="${i}">반영</button></li>`)).join('')}</ul>` : '';
  const total = m.company.length + Object.values(m.roles).reduce((n, l) => n + l.length, 0);
  const stale = total >= 8 && Date.now() - (m.tidy_at || 0) > 7 * 864e5;
  $('tidy-remind').classList.toggle('hidden', !stale);
  $('manual-dot').classList.toggle('hidden', !(stale || (m.conflicts || []).length || (tidy && tidy.length)));
}

// ── 매뉴얼 검색: 입력하면 해당 줄만 보여준다 (새로고침 뒤에도 유지) ──
let manualQuery = '';
function applyManualFilter() {
  const q = manualQuery.trim();
  document.querySelectorAll('#manual .mlines li').forEach((li) => {
    li.classList.toggle('hidden', !!q && !(li.dataset.text || li.textContent || '').includes(q));
  });
}
$('manual-search').addEventListener('input', (e) => { manualQuery = e.target.value; applyManualFilter(); });
function renderCompany() {
  const m = state.manual;
  const workingKinds = new Set(state.active.filter((j) => j.status === 'claimed').map((j) => j.kind));
  const isWorking = (st) => st.role === 'muse'
    ? ['plan', 'dev'].some((k) => workingKinds.has(k))
    : st.kinds.some((k) => workingKinds.has(k));
  const workingCount = STAFF.filter(isWorking).length;
  const waiting = state.cards.filter((c) => ['todo', 'blocked', 'ask_model'].includes(c.status)).length;
  const doneCount = state.cards.filter((c) => c.status === 'done').length;
  $('live-board').innerHTML = `<div><b>지금 일하는 직원 ${workingCount}명</b><span class="hint">전체 ${STAFF.length}명</span></div><div><b>대기 카드 ${waiting}장</b></div><div><b>완료 카드 ${doneCount}장</b></div>`;
  $('company').innerHTML = STAFF.map((st) => {
    const kind = ROLE_KIND[st.role];
    const role = st.role === 'muse' ? (state.roles && state.roles.muse) : (kind ? state.roles[kind] : null);
    const n = (m.roles[st.role] || []).length;
    const name = st.role === 'muse' ? 'Muse · 기획+개발' : m.roleNames[st.role];
    return `<div class="staff-card"><div class="avatar ${st.role}${isWorking(st) ? ' working' : ''}" aria-hidden="true"></div><div><b>${esc(st.name)} · ${esc(name || st.role)}</b>
      <p class="hint">${role ? `기본 모델 ${esc(role.model)} · 받는 것: ${esc(role.reads)}` : '모델 haiku · 인터뷰·매뉴얼 정리·휴게실 담당 (인터뷰와 잡담 대사는 0토큰)'}</p>
      <p class="hint">매뉴얼 ③ ${n}줄 + 전사 ${m.company.length}줄 + 안전 ${m.safety.length}줄${isWorking(st) ? ' · 지금 일하는 중' : ''}</p></div></div>`;
  }).join('') + `<div class="staff-card"><div class="avatar test" aria-hidden="true"></div><div><b>🧪 시험대</b><p class="hint">모델이 아니라 맥의 프로그램이 테스트를 돌려요(0토큰). 맥에서 명령 실행을 켜야만 돌아요.</p></div></div>`;
  const iv = state.interview;
  $('proposal').classList.toggle('hidden', !iv);
  if (iv) $('proposal').textContent = `📋 비서 제안: ${iv.team.join(' · ')} — ${iv.why}`;
}

async function renderProviders() {
  const box = $('providers-list');
  if (!box) return;
  if ($('tab-settings').classList.contains('hidden')) return; // 설정 탭을 보고 있을 때만 상태를 새로 확인한다 (2.5초마다 부르지 않음)
  try {
    const { providers } = await api('/api/providers/status');
    box.innerHTML = providers.map((p) => `<li><b>${esc(p.name)}</b>
      <span class="conn-status ${p.status === 'connected' ? 'approved' : p.status === 'waiting' ? 'rejected' : 'pending'}">${esc(p.label)}</span>
      <small class="hint">${esc(p.detail || '')}</small>
      <button type="button" class="mini ghost" data-provider-reconnect="${esc(p.key)}">↻ 재연결</button></li>`).join('');
  } catch {
    box.innerHTML = '<li class="hint">연결 상태를 확인할 수 없어요.</li>';
  }
}
$('providers-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-provider-reconnect]');
  if (!b) return;
  b.disabled = true;
  try {
    const r = await post('/api/providers/reconnect', { key: b.dataset.providerReconnect });
    $('providers-msg').textContent = r.label || '';
    renderProviders();
  } catch (err) { $('providers-msg').textContent = err.message; }
  b.disabled = false;
});
$('providers-reconnect').addEventListener('click', async (e) => {
  e.target.disabled = true;
  try {
    const { providers } = await post('/api/providers/reconnect', {});
    const done = providers.filter((p) => p.ok).length;
    $('providers-msg').textContent = `전체 재연결: ${done}/${providers.length}개 실연결 확인됨. 나머지는 연결 대기예요.`;
    renderProviders();
  } catch (err) { $('providers-msg').textContent = err.message; }
  e.target.disabled = false;
});

// ── 설정: 서버 기준 URL + 링크 모음 ──
// /api/state 응답의 state.settings(base_url, links)를 읽고, 설정 API가 없으면
// 설정은 서버 settings 키에 저장한다. 서버에 닿지 않을 때만 이 브라우저에만 임시 저장한다.
let settingsCache = null;
function loadSettings() {
  const srv = state && state.settings;
  if (srv && (srv.base_url || Array.isArray(srv.links))) {
    settingsCache = {
      base_url: srv.base_url || '', links: Array.isArray(srv.links) ? srv.links : [],
      connectors: Array.isArray(srv.connectors) ? srv.connectors : [],
      notify: srv.notify && typeof srv.notify === 'object' ? srv.notify : { sound: true, browser: false, quiet: '22:00-07:00' },
      local: false,
    };
    return settingsCache;
  }
  try {
    const raw = JSON.parse(localStorage.getItem('claude-office-settings-v1') || 'null');
    if (raw) {
      settingsCache = {
        base_url: raw.base_url || '', links: Array.isArray(raw.links) ? raw.links : [],
        connectors: Array.isArray(raw.connectors) ? raw.connectors : [],
        notify: raw.notify && typeof raw.notify === 'object' ? raw.notify : { sound: true, browser: false, quiet: '22:00-07:00' },
        local: true,
      };
      return settingsCache;
    }
  } catch { /* 깨진 저장값은 무시하고 기본값 */ }
  settingsCache = { base_url: '', links: [], connectors: [], notify: { sound: true, browser: false, quiet: '22:00-07:00' }, local: true };
  return settingsCache;
}
function resolveLink(url) {
  const base = (settingsCache && settingsCache.base_url) || location.origin;
  try { return new URL(url, base).toString(); } catch { return url; }
}
async function saveSettings(s) {
  // 전체 교체 방식: links만 보내면 커넥터·알림이 기본값으로 돌아가니 전체를 함께 보낸다
  const body = { base_url: s.base_url, links: s.links, connectors: s.connectors || [], notify: s.notify || { sound: true, browser: false, quiet: '22:00-07:00' } };
  try {
    await post('/api/settings', body);
    s.local = false;
    $('settings-msg').textContent = '서버에 저장했어요';
  } catch {
    localStorage.setItem('claude-office-settings-v1', JSON.stringify(body));
    s.local = true;
    $('settings-msg').textContent = '서버 설정 API가 아직 없어서 이 브라우저에만 저장했어요';
  }
}
function renderSettings() {
  const form = $('settings-form');
  if (!form) return;
  const s = loadSettings();
  if (form.contains(document.activeElement)) return; // 입력 중이면 덮지 않기
  $('settings-base').value = s.base_url || '';
  $('settings-base-hint').textContent = s.base_url
    ? `기준 주소: ${s.base_url} — /showcase.html 같은 상대 주소는 이 주소를 기준으로 열려요.`
    : '서버 주소 미설정 — 배포 후 주소를 입력하세요. 상대 주소는 지금 이 화면 주소 기준으로 열려요.';
  $('settings-note').textContent = s.local
    ? '서버에 설정 API가 아직 없어서 이 브라우저(localStorage)에만 저장돼요. 서버 설정 API가 생기면 그쪽으로 옮겨요.'
    : '서버에 저장된 설정이에요.';
  $('links-list').innerHTML = s.links.map((l, i) => `<li><a href="${esc(resolveLink(l.url))}" target="_blank" rel="noopener">${esc(l.title || l.url)}</a> <small class="hint">${esc(l.url)}</small> <button type="button" class="mini ghost" data-link-edit="${i}">수정</button> <button type="button" class="mini ghost" data-link-del="${i}">삭제</button></li>`).join('')
    || '<li class="hint">아직 링크가 없어요. 아래에서 추가해 보세요.</li>';
  // 커넥터 승인 대기: 승인·거절하면 전체 설정을 함께 저장한다
  const conns = s.connectors || [];
  $('connectors-list').innerHTML = conns.map((c, i) => `<li><b>${esc(c.name)}</b> <small class="hint">${esc(c.note || '')}</small>
    <span class="conn-status ${esc(c.status)}">${c.status === 'approved' ? '✅ 연결됨' : c.status === 'rejected' ? '✋ 거절됨' : '⏳ 승인 대기'}</span>
    ${c.status === 'pending' ? `<button type="button" class="mini" data-conn="approved" data-i="${i}">승인</button><button type="button" class="mini ghost" data-conn="rejected" data-i="${i}">거절</button>` : ''}</li>`).join('')
    || '<li class="hint">승인 대기 중인 커넥터가 없어요.</li>';
  // 알림 설정 (입력 중이면 덮지 않기)
  const nf = $('notify-form');
  if (nf && !nf.contains(document.activeElement)) {
    $('notify-sound').checked = s.notify.sound !== false;
    $('notify-browser').checked = s.notify.browser === true;
    $('notify-quiet').value = s.notify.quiet || '22:00-07:00';
  }
}
$('connectors-list').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-conn]');
  if (!b) return;
  const s = loadSettings();
  const c = (s.connectors || [])[Number(b.dataset.i)];
  if (!c) return;
  c.status = b.dataset.conn;
  $('settings-msg').textContent = '';
  await saveSettings(s);
  renderSettings();
});
$('notify-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const s = loadSettings();
  s.notify = { sound: $('notify-sound').checked, browser: $('notify-browser').checked, quiet: $('notify-quiet').value.trim() || '22:00-07:00' };
  if ($('notify-browser').checked && 'Notification' in window && Notification.permission === 'default') {
    try { await Notification.requestPermission(); } catch { /* 거부해도 소리 설정은 저장 */ }
  }
  $('notify-msg').textContent = '';
  await saveSettings(s);
  $('notify-msg').textContent = '알림 설정을 저장했어요';
  renderSettings();
});
$('settings-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const s = loadSettings();
  s.base_url = $('settings-base').value.trim();
  $('settings-msg').textContent = '';
  if (!s.base_url) { $('settings-msg').textContent = '서버 주소 미설정 — 배포 후 주소를 입력하세요'; return; }
  await saveSettings(s);
  renderSettings();
});
$('link-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const s = loadSettings();
  const title = $('link-title').value.trim();
  const url = $('link-url').value.trim();
  if (!title || !url) return;
  s.links.push({ title, url });
  $('link-title').value = '';
  $('link-url').value = '';
  await saveSettings(s);
  renderSettings();
});
$('links-list').addEventListener('click', async (e) => {
  const s = loadSettings();
  const ed = e.target.closest('[data-link-edit]');
  const del = e.target.closest('[data-link-del]');
  if (ed) {
    const i = Number(ed.dataset.linkEdit);
    const l = s.links[i];
    if (!l) return;
    const title = prompt('제목', l.title);
    if (title === null) return;
    const url = prompt('주소 (https://… 또는 /showcase.html 같은 상대 주소)', l.url);
    if (url === null) return;
    if (title.trim() && url.trim()) { s.links[i] = { title: title.trim(), url: url.trim() }; await saveSettings(s); renderSettings(); }
  } else if (del) {
    const i = Number(del.dataset.linkDel);
    if (confirm('이 링크를 지울까요?')) { s.links.splice(i, 1); await saveSettings(s); renderSettings(); }
  }
});

// ── 목표·보드·메모·장부 ──
function bridgeOn() {
  const b = state && state.bridge;
  return !!(b && Date.now() - b.at < 60000);
}
// 브릿지 3단계: 마지막 확인 60초 이내 연결됨 / 5분 이내 응답 없음 / 5분 이상·없음 오프라인
function bridgeStage() {
  const b = state.bridge;
  if (!b || !b.at) return { cls: 'off', label: '브릿지 오프라인' };
  const ageMin = (Date.now() - b.at) / 60000;
  if (ageMin < 1) return { cls: 'on', label: '연결됨' };
  if (ageMin < 5) return { cls: 'warn', label: `응답 없음(마지막 확인 ${Math.max(1, Math.floor(ageMin))}분 전)` };
  return { cls: 'off', label: '브릿지 오프라인' };
}
function renderTop() {
  const b = state.bridge;
  const el = $('bridge');
  const st = bridgeStage();
  el.className = `pill ${st.cls}`;
  el.textContent = b ? `맥 ${b.name}: ${st.label} · 명령 실행 ${b.allowShell ? '켜짐' : '꺼짐'}` : '브릿지 오프라인';
  const t = state.totals.all;
  // 서버 장부(BILLABLE)와 같은 기준: 입력+출력+캐시 저장+캐시 재사용을 모두 센다
  const m = state.tokenMeter;
  $('totals').textContent = `토큰 ${fmt(t.input_tokens + t.output_tokens + t.cache_write + t.cache_read)} · ${fmt(t.calls)}번`
    + (m && m.avgPerCard ? ` · 카드당 평균 ${fmt(m.avgPerCard)}` : '')
    + (m && m.chatLimit ? ` · 오늘 수다 ${fmt(m.chatUsed)}/${fmt(m.chatLimit)}` : '');
  $('totals').title = (m && m.hint) ? m.hint : '토큰 장부 합계';
  $('repo-list').innerHTML = (b ? b.repos : []).map((r) => `<option value="${esc(r)}">`).join('');
  if (!$('goal-repo').value && b && b.repos.length === 1) $('goal-repo').value = b.repos[0];
}

// "지금 뭘 해야 하지?" — 다음 할 일 1개 + 진행 중인 일 + 받은 결과
function nextAction() {
  const g = state.goal;
  const ask = state.cards.find((c) => c.status === 'ask_model');
  if (ask) return { title: '🙋 모델 변경 허락이 필요해요', desc: `카드 ${ask.seq}가 두 번 막혔어요. 대표석에서 허락해 주세요.`, go: 'step-4', btn: '대표석으로 가기' };
  if (g && g.status === 'awaiting_approval') return { title: '✅ 계획을 승인해 주세요', desc: `토리가 카드 ${state.cards.length}장으로 나눴어요. 괜찮으면 승인해 주세요.`, go: 'step-4', btn: '대표석으로 가기' };
  if (g && g.status === 'review') return { title: '📄 결과를 확인해 주세요', desc: '보고서가 왔어요. 좋아요 / 다시 중 하나를 골라 주세요.', go: 'step-4', btn: '결과 보기' };
  if (g && ['paused', 'stopped'].includes(g.status)) return { title: '▶ 멈춘 일을 다시 시작할까요?', desc: '대표석에서 [다시 시작]을 누르면 돼요.', go: 'step-4', btn: '대표석으로 가기' };
  if (g && ['planning', 'running', 'recording', 'asking'].includes(g.status)) {
    const n = state.active.filter((j) => j.status === 'claimed').length;
    return { title: '⚙️ 진행 중이에요', desc: `지금 ${n}명이 일하고 있어요. 기다리면 돼요.`, go: 'step-2', btn: '진행 보기' };
  }
  if (g && g.status === 'done') return { title: '🎉 끝났어요! 다음 일을 맡겨 보세요', desc: '완료된 일이에요. 새로 하고 싶은 일이 있으면 한 줄 적어 주세요.', go: 'step-1', btn: '새 일 맡기기' };
  return { title: '✏️ 첫 요청을 적어 보세요', desc: '작고 눈에 보이는 것부터, 한 줄이면 돼요.', go: 'step-1', btn: '일 맡기기' };
}
function renderNext() {
  const a = nextAction();
  const doing = (state.pipeline || []).filter((p) => !['done', 'rejected', 'stopped', 'failed'].includes(p.status)).slice(0, 3);
  const results = (state.goals || []).filter((g) => ['review', 'done'].includes(g.status)).slice(0, 3);
  $('next-action').innerHTML = `<div class="next-main"><p class="next-kicker">지금 뭘 해야 하지?</p><h2>${esc(a.title)}</h2><p>${esc(a.desc)}</p><button data-go="${a.go}">${esc(a.btn)}</button></div>
    <div class="next-lists"><div><h3>진행 중인 일</h3><ul>${doing.map((p) => `<li>${esc(p.title.slice(0, 30))} · ${esc(p.stageLabel)} ${p.pct}%</li>`).join('') || '<li class="hint">없어요</li>'}</ul></div>
    <div><h3>받은 결과</h3><ul>${results.map((g) => `<li>${esc(g.title.slice(0, 30))} · ${g.status === 'done' ? '완료' : '확인 대기'}</li>`).join('') || '<li class="hint">아직 없어요</li>'}</ul></div></div>`;
}
$('next-action').addEventListener('click', (e) => {
  const b = e.target.closest('[data-go]');
  if (!b) return;
  const el = $(b.dataset.go);
  if (el) { el.scrollIntoView({ block: 'start' }); if (b.dataset.go === 'step-1') $('goal-title').focus(); }
});

function renderGoalBar() {
  $('goal-pick').innerHTML = state.goals.map((g) => `<option value="${esc(g.id)}" ${state.goal && g.id === state.goal.id ? 'selected' : ''}>${esc(g.title.slice(0, 50))} · ${STATUS[g.status] || g.status}</option>`).join('') || '<option>아직 목표가 없어요</option>';
  const g = state.goal;
  if (!g) { $('goal-head').innerHTML = ''; return; }
  const t = state.totals.goal;
  $('goal-head').innerHTML = `<span class="hint">${esc(g.repo)} · 토큰 ${fmt(t.input_tokens + t.output_tokens + t.cache_write + t.cache_read)} · ${fmt(t.calls)}번 호출</span>`;
}

function cardSpent(cardId) {
  // 서버 장부와 같은 기준: 입력+출력+캐시 저장+캐시 재사용
  return state.ledger.filter((r) => r.card_id === cardId).reduce((s, r) => s + r.input_tokens + r.output_tokens + r.cache_write + r.cache_read, 0);
}

const SUGGESTIONS = [
  '할 일을 다 체크하면 칭찬 한마디 보여 줘',
  '홈 화면에 오늘 날짜와 날씨를 보여 줘',
  '버튼을 누르면 소리가 나게 해 줘',
];
function renderBoard() {
  const board = $('board');
  const colOf = (c) => (c.status === 'ask_model' ? 'blocked' : c.status);
  // 대기 원인 한눈에: 왜 쌓였는지(막힘·허락 대기·할 일)를 수와 이유로 보여준다
  const stuck = state.cards.filter((c) => ['blocked', 'ask_model'].includes(c.status));
  const waiting = state.cards.filter((c) => c.status === 'todo').length;
  const doing = state.cards.filter((c) => ['dev', 'test', 'review'].includes(c.status)).length;
  const done = state.cards.filter((c) => c.status === 'done').length;
  const summary = state.cards.length
    ? `<p class="board-summary">대기 ${waiting}장 · 진행 ${doing}장 · 완료 ${done}장${stuck.length ? ` · <b>막힘 ${stuck.length}장</b>` : ''}</p>
      ${stuck.slice(0, 3).map((c) => `<p class="stuck-line">⚠️ 카드 ${c.seq} ${esc(c.title.slice(0, 30))} — ${c.status === 'ask_model' ? '더 큰 모델 허락 대기' : `막힌 이유: ${esc((c.feedback || '이유 없음').slice(0, 80))}`}</p>`).join('')}`
    : '';
  const empty = `<div class="empty-box"><p>아직 작업 카드가 없어요. 위 [일 맡기기]에서 한 줄 적으면 토리가 카드로 나눠요.</p>
    <p class="hint">처음엔 이런 것부터:</p><div class="row">${SUGGESTIONS.map((s) => `<button type="button" class="mini" data-suggest="${esc(s)}">${esc(s)}</button>`).join('')}</div></div>`;
  board.innerHTML = summary + (state.cards.length ? COLS.map(([key, label]) => `<div class="col"><h3>${label}</h3>${state.cards.filter((c) => colOf(c) === key).map((c) => {
    const spent = cardSpent(c.id);
    return `<div class="kcard"><b>${c.seq}. ${esc(c.title)}</b>
      <div class="meta">${esc(c.model)} · ${c.files.map(esc).join(', ') || '파일 지정 없음'}${c.attempts ? ` · 실패 ${c.attempts}` : ''}${c.status === 'ask_model' ? ' · 🙋 허락 대기' : ''}</div>
      <div class="meta">${fmt(spent)} / ${fmt(c.budget)} 토큰</div><div class="bar"><span data-pct="${Math.min(100, Math.round((spent / c.budget) * 100))}"></span></div>
      ${c.feedback ? `<div class="meta">↩ ${esc(c.feedback.slice(0, 140))}</div>` : ''}
      ${c.status === 'review' ? `<button type="button" class="mini ghost" data-requeue="${esc(c.id)}">🔍 검수 다시 요청</button>` : ''}
      ${['todo', 'blocked', 'ask_model'].includes(c.status) && c.files.length > 2 ? `<button type="button" class="mini ghost" data-split="${esc(c.id)}" title="파일이 많아서 작은 카드로 쪼개요">✂️ 작게 쪼개기</button>` : ''}
      <button type="button" class="mini ghost" data-issue="${esc(c.id)}" data-issue-title="${esc(`카드 ${c.seq}. ${c.title}`)}">📋 이슈로 등록</button></div>`;
  }).join('')}</div>`).join('') : empty);
  // CSP 때문에 style 속성 대신 CSSOM 으로 막대 길이를 정한다
  board.querySelectorAll('.bar span').forEach((s) => {
    const pct = Number(s.dataset.pct);
    s.style.width = `${pct}%`;
    if (pct >= 100) s.classList.add('over'); else if (pct >= 75) s.classList.add('hot');
  });
}
$('board').addEventListener('click', async (e) => {
  const sug = e.target.closest('[data-suggest]');
  if (sug) { $('goal-title').value = sug.dataset.suggest; $('goal-title').focus(); $('goal-title').scrollIntoView({ block: 'center' }); return; }
  const sp = e.target.closest('[data-split]');
  if (sp) {
    sp.disabled = true;
    try {
      const r = await post(`/api/cards/${sp.dataset.split}/split`, {});
      toast(r.ok ? `작은 카드 ${r.pieces}장으로 쪼갰어요` : (r.reason || '더 쪼갤 수 없어요'));
      refresh();
    } catch (err) { toast(err.message); sp.disabled = false; }
    return;
  }
  const is = e.target.closest('[data-issue]');
  if (is) {
    is.disabled = true;
    try {
      const r = await post('/api/github/issues', { repo: state.goal ? state.goal.repo : '', title: is.dataset.issueTitle, body: `클로드 오피스 카드 ${is.dataset.issue} — ${state.goal ? state.goal.title : ''}` });
      toast(r.created ? `이슈 #${r.number}를 만들었어요` : `이미 있는 이슈 #${r.number}예요`);
    } catch (err) { toast(err.message); is.disabled = false; }
    return;
  }
  const rq = e.target.closest('[data-requeue]');
  if (rq) {
    rq.disabled = true;
    try { await post(`/api/cards/${rq.dataset.requeue}/requeue-review`, {}); toast('검수 직원에게 다시 보냈어요'); refresh(); }
    catch (err) { toast(err.message); rq.disabled = false; }
  }
});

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
    celebrate,
  });
  for (const x of state.goals) {
    const before = prevStatus[x.id];
    if (before && before !== x.status) {
      if (x.status === 'review') { scene.deliver('recorder', '보고서 왔어요! 📄'); celebrate = { role: 'recorder', until: Date.now() + 6000 }; notifyResult('보고서가 왔어요', x.title); }
      if (x.status === 'done') { celebrate = { role: 'recorder', until: Date.now() + 6000 }; notifyResult('일이 끝났어요', x.title); }
      if (x.status === 'awaiting_approval') scene.deliver('planner', '계획 가져왔어요! 🗂️');
    }
    prevStatus[x.id] = x.status;
  }
}

// ── 알림: 결과 도착 시 소리·브라우저 알림 (조용한 시간에는 소리만 쉰다) ──
let interacted = false;
document.addEventListener('pointerdown', () => { interacted = true; }, { once: true });
function inQuietHours() {
  const s = loadSettings();
  const q = (s.notify && s.notify.quiet) || '22:00-07:00';
  const m = q.match(/^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/);
  if (!m) return false;
  const now = new Date();
  const mins = now.getHours() * 60 + now.getMinutes();
  const start = Number(m[1]) * 60 + Number(m[2]);
  const end = Number(m[3]) * 60 + Number(m[4]);
  return start <= end ? (mins >= start && mins < end) : (mins >= start || mins < end);
}
function notifyResult(title, body) {
  if (document.hidden) return;
  const s = loadSettings();
  const n = s.notify || {};
  if (n.sound !== false && !inQuietHours() && interacted) {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = 880; g.gain.value = 0.08;
      o.start(); o.stop(ctx.currentTime + 0.15);
      o.onended = () => ctx.close().catch(() => {});
    } catch { /* 소리가 안 나면 조용히 넘어간다 */ }
  }
  if (n.browser === true && 'Notification' in window && Notification.permission === 'granted') {
    try { new Notification(title, { body }); } catch { /* 알림 실패는 무시 */ }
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
  renderTop(); renderNext(); renderGoalBar(); renderCeo(); renderBoard(); renderNotes(); renderLedger(); renderStaff(); renderChat(); renderIdeas(); renderPipeline(); renderWho(); renderManual(); renderCompany(); renderSettings(); renderStandup(); renderProviders();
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
    받는 간격 ${sync.update ? '5초 (업데이트 확인)' : sync.slow || sync.fails ? '10초 (느려서 늦춤)' : isIdle() ? '10초 (할 일 없어서 늦춤)' : '2.5초'} · 화면 v${APP_VERSION} · 서버 ${sync.server ? `v${esc(sync.server)}` : '확인 전'}`;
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
// 토큰·서버 부담 줄이기: 할 일이 없을 때(진행 중인 목표·일이 없음)는 10초 간격으로 늦춘다
function isIdle() {
  if (!state) return false;
  if (state.active.length) return false;
  return !(state.goals || []).some((g) => ['planning', 'running', 'asking', 'recording'].includes(g.status));
}
function schedule(gap) {
  clearTimeout(timer);
  const wait = gap ?? (sync.update ? 5000 : (sync.slow || sync.fails ? 10000 : (isIdle() ? 10000 : 2500)));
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
