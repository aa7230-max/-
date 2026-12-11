/**
 * 대표 브리핑 — 아이디어(스케치) → 기획·개발(웹 미리보기) → 대표 브리핑.
 * 글 보고서 대신 "직접 보고 만져볼 수 있는 웹 페이지"로 설득한다.
 * NND 오피스 lib/briefing.js의 briefingStages/briefingKeyLines/buildBriefingPreviewHTML을
 * 클로드 오피스 목표/카드/보고서 모델에 맞게 가져옴.
 *
 * 순수 함수(briefingStages, briefingKeyLines, buildBriefingPreviewHTML) + 페이지 동작.
 * import 시점에 document를 건드리지 않는다 (Node 테스트 가능).
 */

export const BRIEFING_STAGES = [
  { key: 'idea', label: '아이디어', hint: '펜 스케치' },
  { key: 'plan', label: '기획', hint: '카드 나누기' },
  { key: 'dev', label: '개발', hint: '웹 미리보기' },
  { key: 'briefing', label: '대표 브리핑', hint: '핵심 3줄 + 미리보기' },
];

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/** 목표·카드·보고서가 어느 단계까지 왔는지 — done/current 표시용 */
export function briefingStages({ goal = {}, cards = [], report = null, idea = null } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const hasIdea = Boolean(idea);
  const hasPlan = list.length > 0;
  const hasDev = list.some((c) => ['dev', 'test', 'review', 'done'].includes(c.status));
  const hasReport = Boolean(report);
  const doneMap = {
    idea: hasIdea || hasPlan || hasDev || hasReport,
    plan: hasPlan || hasDev || hasReport,
    dev: hasDev || hasReport,
    briefing: hasReport && ['review', 'done', 'rejected'].includes(goal.status || ''),
  };
  let currentKey = null;
  for (const st of BRIEFING_STAGES) {
    if (!doneMap[st.key]) { currentKey = st.key; break; }
  }
  return BRIEFING_STAGES.map((st) => ({ ...st, done: Boolean(doneMap[st.key]), current: st.key === currentKey }));
}

/** 대표에게 읽히는 핵심 3줄 — [무엇, 왜/어떻게, 결과] */
export function briefingKeyLines({ goal = {}, cards = [], report = null } = {}) {
  const list = Array.isArray(cards) ? cards : [];
  const r = report || {};
  const done = list.filter((c) => c.status === 'done').length;
  const headline = r.summary || goal.title || '제목 없음';
  const summary = r.changed || (list.length ? `카드 ${done}/${list.length}장 완료` : '요약이 아직 없습니다.');
  const result = [
    list.length ? `카드 ${done}/${list.length}장` : null,
    r.branch ? `브랜치 ${r.branch}` : null,
    r.how_to_check ? '확인 방법 있음' : null,
  ].filter(Boolean).join(' · ') || '진행 중';
  return [String(headline), String(summary), result];
}

/**
 * 브리핑 미리보기용 독립 HTML — iframe srcdoc 공용.
 * sketchSVG는 sketch.js의 strokesToSVG()가 만든 안전한 SVG 문자열(검증된 hex만 사용).
 */
export function buildBriefingPreviewHTML({ goal = {}, cards = [], report = null } = {}, sketchSVG = '', sketchPNG = '') {
  const lines = briefingKeyLines({ goal, cards, report });
  const r = report || {};
  const list = Array.isArray(cards) ? cards : [];
  const done = list.filter((c) => c.status === 'done').length;
  const pct = list.length ? Math.round((done / list.length) * 100) : 0;
  const png = typeof sketchPNG === 'string' && sketchPNG.startsWith('data:image/png;base64,') ? sketchPNG : '';
  const cardRows = list.slice(0, 8).map((c) => {
    const mark = c.status === 'done' ? '✅' : c.status === 'blocked' ? '⚠️' : '·';
    return `<div class="f"><span class="p">${mark} 카드 ${c.seq}. ${esc(c.title || '')}</span><span class="n">${esc(c.status || '')}</span></div>`;
  }).join('');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>브리핑 · ${esc(goal.title || '')}</title><style>
body{font-family:system-ui,-apple-system,'Noto Sans KR',sans-serif;margin:0;background:#fff8ec;color:#2b2620;padding:22px}
.hero{background:#fff;border:2px solid #e8dcc3;border-radius:18px;padding:20px;box-shadow:0 4px 0 #efe3c8}
.hero h1{font-size:22px;margin:0 0 6px}.hero p{color:#6b6257;margin:0;font-size:14px;line-height:1.6}
.badge{display:inline-block;background:#2b2620;color:#ffe6ab;border-radius:99px;padding:3px 10px;font-size:12px;margin-bottom:10px}
.prog{height:10px;background:#efe7d3;border-radius:99px;overflow:hidden;margin-top:14px}.prog i{display:block;height:100%;background:linear-gradient(90deg,#d97757,#e9b92f)}
.keys{display:grid;gap:10px;margin-top:14px}.key{background:#fff;border:1px solid #e8dcc3;border-radius:12px;padding:12px 14px;font-size:14px;line-height:1.6}
.key b{display:block;font-size:12px;color:#8a7f6a;margin-bottom:2px}
.sketch{margin-top:14px;background:#fdfbf5;border:1.5px dashed #d8c9a8;border-radius:12px;padding:12px}
.sketch .cap{font-size:12px;color:#8a7f6a;margin-bottom:6px}
.files{margin-top:14px;background:#fff;border:1px solid #e8dcc3;border-radius:12px;padding:12px 14px}
.f{display:flex;align-items:center;gap:8px;font-size:12px;padding:4px 0}.f .p{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.f .n{white-space:nowrap;color:#6b6257}
.demo{margin-top:14px;text-align:center}.demo button{padding:10px 20px;border-radius:99px;border:0;background:#2b2620;color:#ffe6ab;font-weight:700;font-size:14px;cursor:pointer}
.demo p{font-size:13px;color:#6b6257;min-height:18px}
.foot{margin-top:16px;text-align:center;font-size:11px;color:#a99d83}
</style></head><body>
<div class="hero"><span class="badge">📣 클로드 오피스 · 대표 브리핑 미리보기</span>
<h1>${esc(lines[0])}</h1><p>${esc(lines[1])}</p>
<div class="prog"><i style="width:${pct}%"></i></div><p style="font-size:12px;margin-top:6px">진행률 ${pct}% · ${esc(lines[2])}</p></div>
<div class="keys">
<div class="key"><b>① 무엇을</b>${esc(lines[0])}</div>
<div class="key"><b>② 왜 · 어떻게</b>${esc(lines[1])}</div>
<div class="key"><b>③ 결과</b>${esc(lines[2])}</div></div>
${sketchSVG ? `<div class="sketch"><div class="cap">✏️ 아이디어 밑그림 — 볼펜으로 그린 첫 스케치</div>${sketchSVG}</div>` : ''}
${png ? `<div class="sketch"><div class="cap">🖼️ 스케치 이미지 — 저장된 밑그림</div><img src="${esc(png)}" alt="스케치 이미지" style="width:100%;height:auto;border-radius:8px"></div>` : ''}
${cardRows ? `<div class="files"><b style="font-size:13px">작업 카드</b>${cardRows}</div>` : ''}
<div class="demo"><button onclick="document.getElementById('m').textContent='✅ 눌렸어요 — 이 미리보기는 살아 있는 웹 페이지입니다.'">미리보기 눌러보기</button><p id="m"></p></div>
<div class="foot">아이디어(스케치) → 기획·개발(웹 미리보기) → 대표 브리핑 · 클로드 오피스</div>
</body></html>`;
}

// ── 페이지 동작 (브라우저에서만) ──
if (typeof document !== 'undefined') {
  const $ = (id) => document.getElementById(id);
  const escHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const params = new URLSearchParams(location.search);
  const goalId = params.get('goal') || '';

  async function api(path, opts = {}) {
    const res = await fetch(path, { credentials: 'same-origin', headers: { 'content-type': 'application/json' }, ...opts });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `오류 ${res.status}`);
    return data;
  }

  async function load() {
    try {
      const [state, minutes] = await Promise.all([
        api(`/api/state${goalId ? `?goal=${encodeURIComponent(goalId)}` : ''}`),
        api('/api/meeting/latest').catch(() => ({ minutes: null })),
      ]);
      const ideaText = params.get('idea') || (state.ideas && state.ideas[0] ? state.ideas[0].text : '');
      const sketchId = params.get('sketch') || '';
      let sketchSVG = '';
      if (sketchId) {
        try {
          const sk = await api(`/api/sketches/${encodeURIComponent(sketchId)}`);
          const { strokesToSVG } = await import('./sketch.js');
          sketchSVG = strokesToSVG(sk.strokes || [], 640, 360);
        } catch { /* 스케치가 없어도 브리핑은 보여준다 */ }
      }
      const stages = briefingStages({ goal: state.goal || {}, cards: state.cards || [], report: state.report, idea: ideaText || null });
      $('briefing-stages').innerHTML = stages.map((s) => `<span class="bstage ${s.done ? 'done' : ''} ${s.current ? 'now' : ''}">${s.done ? '✅' : s.current ? '👉' : '·'} ${escHtml(s.label)} <small>${escHtml(s.hint)}</small></span>`).join('<span class="barrow">›</span>');
      const lines = briefingKeyLines({ goal: state.goal || {}, cards: state.cards || [], report: state.report });
      $('briefing-keys').innerHTML = `<div class="key"><b>① 무엇을</b>${escHtml(lines[0])}</div><div class="key"><b>② 왜 · 어떻게</b>${escHtml(lines[1])}</div><div class="key"><b>③ 결과</b>${escHtml(lines[2])}</div>`;
      $('briefing-preview').srcdoc = buildBriefingPreviewHTML({ goal: state.goal || {}, cards: state.cards || [], report: state.report }, sketchSVG);
      $('briefing-before').innerHTML = sketchSVG || '<p class="hint">밑그림이 없어요 — 스케치판에서 그린 밑그림이 여기 보여요.</p>';
      $('briefing-after').innerHTML = state.report
        ? `<p><b>${escHtml(state.report.summary || '')}</b></p><p class="hint">${escHtml(state.report.changed || '')}</p>`
        : '<p class="hint">아직 결과가 없어요 — 카드가 끝나면 보고서가 여기 보여요.</p>';
      $('briefing-minutes').textContent = minutes.minutes ? (minutes.minutes.md || '') : '오늘 스탠드업 회의록이 아직 없어요.';
      const g = state.goal;
      $('briefing-actions').innerHTML = g && g.status === 'review'
        ? `<button data-act="like">👍 좋아요</button> <button data-act="redo" class="warn">↩ 다시</button> <button data-act="reject" class="ghost">✋ 거절</button> <button data-act="hold" class="ghost">⏸ 보류 (업데이트 모드)</button>`
        : '<p class="hint">대표 확인 대기 상태가 되면 여기에 좋아요/다시/거절 버튼이 나와요.</p>';
      $('briefing-actions').dataset.goal = g ? g.id : '';
    } catch (err) {
      $('briefing-keys').innerHTML = `<p class="msg">${escHtml(err.message)} — 잠겨 있으면 먼저 오피스에서 PIN으로 들어가 주세요.</p>`;
    }
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    const gid = $('briefing-actions').dataset.goal;
    if (!gid) return;
    const act = b.dataset.act;
    try {
      if (act === 'hold') { await api('/api/hold', { method: 'POST', body: JSON.stringify({ on: true }) }); alert('보류했어요 — 브릿지가 새 일을 받지 않아요.'); return; }
      let body = {};
      if (act === 'redo' || act === 'reject') {
        const reason = prompt(act === 'redo' ? '다시 하는 이유를 적어 주세요 (매뉴얼로 쌓여요)' : '거절하는 이유를 적어 주세요');
        if (reason === null) return;
        body = { reason: reason || '' };
      }
      await api(`/api/goals/${gid}/${act}`, { method: 'POST', body: JSON.stringify(body) });
      alert(act === 'like' ? '좋아요! 완료했어요 🎉' : '반영했어요.');
      load();
    } catch (err) { alert(err.message); }
  });

  load();
}
