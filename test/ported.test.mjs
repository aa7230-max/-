import test from 'node:test';
import assert from 'node:assert/strict';
import { planMindMap, extractBranches, aiDrawHTML, AIDRAW_VIEW } from '../public/ai-draw.js';
import { normalizeStrokes, strokesToSVG, roughPath, SKETCH_MAX_STROKES } from '../public/sketch.js';
import { MemoryStore } from '../lib/store-memory.js';
import { saveSketch, loadSketch, listSketches, deleteSketch } from '../lib/sketch-store.js';
import { briefingStages, briefingKeyLines, buildBriefingPreviewHTML } from '../public/briefing.js';
import { stageToNode, flowMapState, flowMapSVG, typingLines } from '../public/flowmap.js';

test('AI 그리기: 같은 아이디어는 항상 같은 지도 (결정적, 0토큰)', () => {
  const idea = { title: '홈 화면에 날씨 넣기', description: '날씨가 좋으면 밖에 나가고 싶어요. 비가 오면 우산을 챙겨요.' };
  const a = planMindMap(idea);
  const b = planMindMap(idea);
  assert.deepEqual(a, b, '결정적이어야 한다');
  assert.equal(a.steps[0].kind, 'center');
  assert.ok(a.steps.some((s) => s.kind === 'node'));
  assert.ok(a.totalMs > 0);
  assert.ok(a.steps.every((s) => s.end > s.start));
});

test('AI 그리기: 설명이 없으면 기본 가지 4개', () => {
  const branches = extractBranches({ title: '무언가', description: '' });
  assert.equal(branches.length, 4);
  assert.equal(branches[0].title, '목적');
  const plan = planMindMap({ title: '무언가', description: '' });
  assert.ok(plan.steps.length >= 6);
});

test('AI 그리기: 정적 HTML에는 제목과 내레이션이 들어간다', () => {
  const html = aiDrawHTML(planMindMap({ title: '홈 화면 날씨', description: '날씨를 보여줘요' }));
  assert.match(html, /홈 화면 날씨/);
  assert.match(html, /<svg/);
  assert.equal(AIDRAW_VIEW.w, 960);
});

test('스케치: 이상한 획은 버리고 깨끗한 획만 남긴다', () => {
  const clean = normalizeStrokes([
    { kind: 'pen', c: '#332f29', w: 2.5, p: [[0.1, 0.1], [0.2, 0.2]] },
    { kind: 'pen', c: 'red', w: 2.5, p: [[0.1, 0.1], [0.2, 0.2]] }, // 색이 hex가 아니면 기본색
    { kind: 'pen', c: '#332f29', w: 2.5, p: [[2, 2]] }, // 점 1개는 버림
    null, { kind: 'pen' },
    { kind: 'memo', text: '  메모  ', c: '#b5483c', w: 2.5, p: [[0.5, 0.5]] },
  ]);
  assert.equal(clean.length, 3);
  assert.equal(clean[1].c, '#332f29');
  assert.equal(clean[2].kind, 'memo');
  assert.equal(clean[2].text, '메모');
});

test('스케치: 획이 없으면 SVG는 빈 문자열, roughPath는 흔들리는 선', () => {
  assert.equal(strokesToSVG([]), '');
  const svg = strokesToSVG([{ kind: 'pen', c: '#332f29', w: 2.5, p: [[0.1, 0.1], [0.5, 0.5]] }]);
  assert.match(svg, /<svg/);
  assert.match(svg, /#332f29/);
  assert.match(roughPath([[0, 0], [0.5, 0.5]], 100, 100, 1), /^M/);
});

test('스케치 저장: 저장·목록·불러오기·삭제 (settings 키, 스키마 변경 없음)', async () => {
  const s = new MemoryStore();
  const strokes = [{ kind: 'pen', c: '#332f29', w: 2.5, p: [[0.1, 0.1], [0.2, 0.2]] }];
  const saved = await saveSketch(s, { title: '홈 밑그림', strokes });
  assert.ok(saved.id);
  assert.equal(saved.strokes, 1);
  assert.equal((await listSketches(s)).length, 1);
  const loaded = await loadSketch(s, saved.id);
  assert.equal(loaded.title, '홈 밑그림');
  assert.equal(loaded.strokes.length, 1);
  await deleteSketch(s, saved.id);
  assert.equal((await listSketches(s)).length, 0);
  assert.equal(await loadSketch(s, saved.id), null);
});

test('스케치 저장: 빈 스케치는 저장하지 않는다', async () => {
  const s = new MemoryStore();
  await assert.rejects(saveSketch(s, { title: '빈', strokes: [] }), /그릴 내용/);
  assert.ok(SKETCH_MAX_STROKES > 0);
});

test('브리핑: 단계·핵심 3줄·미리보기 HTML', () => {
  const stages = briefingStages({ goal: { status: 'review' }, cards: [{ status: 'done' }, { status: 'todo' }], report: { summary: '했어요' }, idea: '날씨' });
  assert.equal(stages.find((x) => x.key === 'briefing').done, true);
  const lines = briefingKeyLines({ goal: { title: '날씨 넣기' }, cards: [{ status: 'done' }, { status: 'todo' }], report: { summary: '날씨를 넣었어요', changed: '홈 화면', branch: 'office/g_1' } });
  assert.equal(lines.length, 3);
  assert.match(lines[0], /날씨를 넣었어요/);
  assert.match(lines[2], /카드 1\/2장/);
  const html = buildBriefingPreviewHTML({ goal: { title: '날씨 넣기' }, cards: [{ seq: 1, title: '날씨', status: 'done' }], report: { summary: '했어요' } }, '<svg></svg>');
  assert.match(html, /날씨 넣기/);
  assert.match(html, /밑그림/);
  assert.match(html, /클로드 오피스/);
  assert.doesNotMatch(html, /NND/);
});

test('워크플로 지도: stage→노드, 진행 중 목표의 현재 노드', () => {
  assert.equal(stageToNode('approve'), 'plan');
  assert.equal(stageToNode('test'), 'review');
  assert.equal(stageToNode('ceo'), 'ceo');
  const st = flowMapState([
    { id: 'g1', title: '날씨', status: 'running', stage: 'dev', pct: 40, cardsDone: 1, cardsTotal: 3, card: { seq: 2, title: '날씨' } },
  ]);
  assert.equal(st.current, 'dev');
  assert.equal(st.pct, 40);
  const svg = flowMapSVG([{ id: 'g1', title: '날씨', status: 'running', stage: 'dev', pct: 40, cardsDone: 1, cardsTotal: 3 }]);
  for (const label of ['기획', '개발', '검수', '기록', '대표석']) assert.ok(svg.includes(label), label);
  assert.ok(typingLines(st).length >= 2);
  assert.match(typingLines({ current: null }).join('\n'), /아직 맡긴 일/);
});
