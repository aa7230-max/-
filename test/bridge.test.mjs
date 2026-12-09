import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRepos, config, claudeArgs, parseClaudeOutput, runJob } from '../bridge/office-bridge.mjs';
import { extractJson } from '../lib/prompts.js';

test('저장소 목록은 짧은 이름=절대 경로만 받는다', () => {
  assert.deepEqual(parseRepos('clover=/Users/me/clover, bad=rel/path, ../x=/y, nnd=/Users/me/nnd'), { clover: '/Users/me/clover', nnd: '/Users/me/nnd' });
});

test('명령 실행은 기본 꺼짐', () => {
  assert.equal(config({}).allowShell, false);
  assert.equal(config({ OFFICE_ALLOW_SHELL: '1' }).allowShell, true);
});

test('개발 직원은 Bash 금지, 다른 역할은 도구 없음', () => {
  const dev = claudeArgs('dev', 'sonnet');
  assert.ok(dev.includes('--disallowedTools'));
  assert.match(dev[dev.indexOf('--disallowedTools') + 1], /Bash/);
  assert.doesNotMatch(dev[dev.indexOf('--allowedTools') + 1], /Bash/);
  const review = claudeArgs('review', 'haiku');
  assert.match(review[review.indexOf('--disallowedTools') + 1], /Read/);
  assert.equal(review[review.indexOf('--max-turns') + 1], '2');
});

test('claude JSON 결과에서 토큰 사용량을 꺼낸다', () => {
  const out = JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '{"pass":true}', total_cost_usd: 0.02, duration_ms: 900,
    usage: { input_tokens: 12, output_tokens: 34, cache_creation_input_tokens: 56, cache_read_input_tokens: 78 } });
  const r = parseClaudeOutput(out);
  assert.equal(r.isError, false);
  assert.deepEqual(r.usage, { input_tokens: 12, output_tokens: 34, cache_creation_input_tokens: 56, cache_read_input_tokens: 78, total_cost_usd: 0.02, duration_ms: 900 });
  assert.deepEqual(extractJson('설명\n```json\n{"a":1}\n```'), { a: 1 });
});

test('등록되지 않은 저장소는 거부, 명령 실행 꺼짐이면 시험은 건너뜀', async () => {
  const cfg = config({ OFFICE_REPOS: 'clover=/tmp/clover' });
  await assert.rejects(runJob(cfg, { kind: 'plan', payload: { repo: 'other', goal: 'x' } }), /등록돼 있지 않습니다/);
  let ran = false;
  const deps = { worktree: async () => { ran = true; return '/tmp'; } };
  const r = await runJob(cfg, { kind: 'test', payload: { repo: 'clover', goal_id: 'g' } }, deps);
  assert.equal(r.result.skipped, true);
  assert.equal(ran, false);
});

test('검수는 diff 와 완료 조건만 받는다', async () => {
  const cfg = config({ OFFICE_REPOS: 'clover=/tmp/clover' });
  let prompt = '';
  const deps = {
    worktree: async () => '/tmp/wt',
    git: async (_dir, ...args) => (args[0] === 'diff' ? '+ 바뀐 줄' : ''),
    runClaude: async (_c, o) => { prompt = o.prompt; return { isError: false, text: '{"pass":false,"reason":"a.js:3 오타"}', usage: {} }; },
  };
  const r = await runJob(cfg, { kind: 'review', model: 'haiku', payload: { repo: 'clover', goal_id: 'g', card: { seq: 1, title: 't', done_when: 'd', files: [] }, sha_before: 'a', sha_after: 'b', test: { skipped: true } } }, deps);
  assert.deepEqual(r.result, { pass: false, reason: 'a.js:3 오타' });
  assert.match(prompt, /바뀐 줄/);
  assert.match(prompt, /명령 실행이 꺼져/);
});

test('매뉴얼은 역할 지시문 뒤에 붙고, 비서 일은 도구 없이 저장소 없이 돈다', async () => {
  const args = claudeArgs('dev', 'sonnet', '① 안전 규칙\n- x');
  assert.match(args[args.indexOf('--append-system-prompt') + 1], /개발 직원[\s\S]*① 안전 규칙/);
  const calls = [];
  const deps = { runClaude: async (_c, o) => { calls.push(o); return { text: '{"layer":"company","rule":"짧게"}', usage: { input_tokens: 9 } }; } };
  const r = await runJob(config({}), { kind: 'lesson', model: 'haiku', payload: { reason: '길어', index: '' } }, deps);
  assert.equal(r.ok, true);
  assert.equal(r.result.rule, '짧게');
  assert.equal(calls[0].kind, 'lesson');
  const lesson = claudeArgs('lesson', 'haiku');
  assert.match(lesson[lesson.indexOf('--disallowedTools') + 1], /Bash.*Edit/);
});
