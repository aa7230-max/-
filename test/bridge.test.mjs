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

test('개발 실패(isError)면 git add/commit을 하지 않는다', async () => {
  const cfg = config({ OFFICE_REPOS: 'clover=/tmp/clover' });
  const gitCalls = [];
  const deps = {
    worktree: async () => '/tmp/wt',
    git: async (_dir, ...args) => { gitCalls.push(args[0]); return args[0] === 'rev-parse' ? 'abc' : ''; },
    runClaude: async () => ({ isError: true, text: 'claude 오류', usage: { input_tokens: 5 } }),
  };
  const r = await runJob(cfg, { kind: 'dev', model: 'haiku', payload: { repo: 'clover', goal_id: 'g', card: { seq: 1, title: 't', done_when: 'd', files: [] } } }, deps);
  assert.equal(r.ok, false);
  assert.equal(r.error, 'claude 오류');
  assert.deepEqual(gitCalls, ['rev-parse'], '실패하면 add/commit 없음');
});

test('개발 성공 시에만 커밋한다', async () => {
  const cfg = config({ OFFICE_REPOS: 'clover=/tmp/clover' });
  const gitCalls = [];
  const deps = {
    worktree: async () => '/tmp/wt',
    git: async (_dir, ...args) => { gitCalls.push(args[0]); return args[0] === 'rev-parse' ? 'abc' : ' M a.js'; },
    runClaude: async () => ({ isError: false, text: '고침', usage: {} }),
  };
  const r = await runJob(cfg, { kind: 'dev', model: 'haiku', payload: { repo: 'clover', goal_id: 'g', card: { seq: 1, title: 't', done_when: 'd', files: [] } } }, deps);
  assert.equal(r.ok, true);
  assert.ok(gitCalls.includes('add') && gitCalls.includes('commit'));
  assert.match(r.result.handover_md, /인계 메모/);
});

test('JSON 파싱 실패는 크래시가 아니라 구조화된 실패', async () => {
  const cfg = config({ OFFICE_REPOS: 'clover=/tmp/clover' });
  const deps = {
    repoMap: async () => 'a.js · 1줄',
    runClaude: async () => ({ isError: false, text: '그냥 문장뿐, JSON 없음', usage: { input_tokens: 3 } }),
  };
  const r = await runJob(cfg, { kind: 'plan', model: 'haiku', payload: { repo: 'clover', goal: 'x' } }, deps);
  assert.equal(r.ok, false);
  assert.match(r.error, /JSON 파싱 실패/);
  assert.equal(r.usage.input_tokens, 3);

  const deps2 = {
    worktree: async () => '/tmp/wt',
    git: async () => '',
    runClaude: async () => ({ isError: false, text: '{"pass":', usage: {} }),
  };
  const r2 = await runJob(cfg, { kind: 'review', model: 'haiku', payload: { repo: 'clover', goal_id: 'g', card: { seq: 1, title: 't', done_when: 'd', files: [] }, test: { skipped: true } } }, deps2);
  assert.equal(r2.ok, false);
  assert.match(r2.error, /JSON 파싱 실패/);
});

test('publish 일: 브랜치를 push하고 PR 생성 URL을 돌려준다', async () => {
  const cfg = config({ OFFICE_REPOS: 'clover=/tmp/clover' });
  const gitCalls = [];
  const deps = {
    worktree: async () => '/tmp/wt',
    git: async (_dir, ...args) => { gitCalls.push(args.join(' ')); return ''; },
  };
  const r = await runJob(cfg, { kind: 'publish', payload: { repo: 'clover', goal_id: 'g_0123456789ab' } }, deps);
  assert.equal(r.ok, true);
  assert.equal(r.result.branch, 'office/g_0123456789ab');
  assert.equal(r.result.pushed, true);
  assert.equal(r.result.pr_url, 'https://github.com/aa7230-max/-/pull/new/office/g_0123456789ab');
  assert.ok(gitCalls.some((c) => c.startsWith('push')), 'push를 부른다');

  const depsFail = {
    worktree: async () => '/tmp/wt',
    git: async () => { throw new Error('remote 없음'); },
  };
  const r2 = await runJob(cfg, { kind: 'publish', payload: { repo: 'clover', goal_id: 'g_0123456789ab' } }, depsFail);
  assert.equal(r2.ok, false);
  assert.match(r2.error, /push 실패/);
});

test('토큰 예산에 cache_read가 포함된다 (메모리 저장소)', async () => {
  const { MemoryStore } = await import('../lib/store-memory.js');
  const s = new MemoryStore();
  await s.addLedger({ goal_id: 'g1', card_id: 'c1', kind: 'dev', model: 'haiku', input_tokens: 100, output_tokens: 50, cache_write: 10, cache_read: 9000, cost_usd: 0, duration_ms: 0 });
  assert.equal(await s.cardTokens('c1'), 9160);
  assert.equal(await s.kindTokensSince('dev', 0), 9160);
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
