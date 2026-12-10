#!/usr/bin/env node
/**
 * 클로드 오피스 — 맥 브릿지
 *
 * 맥에서 실행하면 웹 오피스의 대기열에서 일을 하나씩 받아 Claude Code CLI(구독)로 처리하고 결과·토큰 사용량을 돌려준다.
 * 유료 API 키는 쓰지 않는다.
 *
 * 안전 장치
 *  - 서버는 명령어를 보낼 수 없다. 저장소도 "짧은 이름"만 받고, 실제 경로는 이 맥의 OFFICE_REPOS 에서만 찾는다.
 *  - 테스트 명령은 이 맥의 OFFICE_TEST_CMD 하나뿐이며 OFFICE_ALLOW_SHELL=1 일 때만 돈다(기본 꺼짐).
 *  - 개발 직원(Claude)은 Read/Edit/Write/Glob/Grep 만 쓸 수 있고 Bash 는 막는다.
 *  - 작업은 원본이 아니라 git worktree(작업용 사본)의 office/<목표id> 브랜치에서 한다. main 은 건드리지 않는다.
 *
 * 환경변수
 *  OFFICE_URL          웹 오피스 주소 (예: https://claude-office.<계정>.workers.dev)
 *  OFFICE_BRIDGE_TOKEN 워커의 BRIDGE_TOKEN 과 같은 값 (24자 이상)
 *  OFFICE_REPOS        짧은이름=경로, 쉼표 구분. 예: clover=/Users/me/clover,nnd=/Users/me/NND-s-office
 *  OFFICE_ALLOW_SHELL  1 이면 테스트 명령 실행 (기본 0)
 *  OFFICE_TEST_CMD     테스트 명령 (기본 "npm test"). 셸을 거치지 않고 실행
 *  OFFICE_CLAUDE       claude 실행 파일 (기본 "claude")
 *  OFFICE_NAME         이 맥 이름 (기본 hostname)
 */
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { SYSTEM, planPrompt, devPrompt, reviewPrompt, recordPrompt, lessonPrompt, tidyPrompt, chatPrompt, extractJsonSafe } from '../lib/prompts.js';
import { capText, ceoReportMd, devHandoverMd, planSummaryMd } from '../lib/docs-md.js';

const execFileP = promisify(execFile);

export function parseRepos(raw) {
  const map = {};
  for (const part of String(raw || '').split(',')) {
    const i = part.indexOf('=');
    if (i <= 0) continue;
    const key = part.slice(0, i).trim();
    const p = part.slice(i + 1).trim();
    if (/^[A-Za-z0-9._-]{1,64}$/.test(key) && path.isAbsolute(p)) map[key] = p;
  }
  return map;
}

export function config(env = process.env) {
  return {
    url: String(env.OFFICE_URL || 'http://localhost:8787').replace(/\/+$/, ''),
    token: env.OFFICE_BRIDGE_TOKEN || '',
    repos: parseRepos(env.OFFICE_REPOS),
    allowShell: env.OFFICE_ALLOW_SHELL === '1',
    testCmd: String(env.OFFICE_TEST_CMD || 'npm test').trim().split(/\s+/),
    claude: env.OFFICE_CLAUDE || 'claude',
    name: env.OFFICE_NAME || os.hostname(),
  };
}

const NO_TOOLS = 'Bash,Edit,Write,Read,Glob,Grep,WebFetch,WebSearch,Task,NotebookEdit,TodoWrite';

/**
 * claude CLI 인자. 역할마다 도구·턴 수를 좁힌다.
 * 역할 지시문 뒤에 업무 매뉴얼(세 층)을 붙인다. 매뉴얼은 자주 안 바뀌므로 앞부분 캐시가 그대로 먹는다.
 */
export function claudeArgs(kind, model, manual = '') {
  const system = manual ? `${SYSTEM[kind]}\n\n${manual}` : SYSTEM[kind];
  const base = ['-p', '--output-format', 'json', '--model', model, '--append-system-prompt', system];
  if (kind === 'dev') {
    return [...base, '--max-turns', '25', '--permission-mode', 'acceptEdits',
      '--allowedTools', 'Read,Edit,Write,Glob,Grep', '--disallowedTools', 'Bash,WebFetch,WebSearch,Task,NotebookEdit'];
  }
  return [...base, '--max-turns', '2', '--disallowedTools', NO_TOOLS];
}

/** claude --output-format json 결과를 { text, usage } 로 */
export function parseClaudeOutput(stdout) {
  const data = JSON.parse(String(stdout).trim().split('\n').filter(Boolean).pop());
  const u = data.usage || {};
  return {
    isError: !!data.is_error || (data.subtype && data.subtype !== 'success'),
    text: data.result || '',
    usage: {
      input_tokens: u.input_tokens || 0, output_tokens: u.output_tokens || 0,
      cache_creation_input_tokens: u.cache_creation_input_tokens || 0, cache_read_input_tokens: u.cache_read_input_tokens || 0,
      total_cost_usd: data.total_cost_usd || 0, duration_ms: data.duration_ms || 0,
    },
    subtype: data.subtype,
  };
}

function runClaude(cfg, { kind, model, prompt, cwd, manual }) {
  return new Promise((resolve, reject) => {
    const child = spawn(cfg.claude, claudeArgs(kind, model, manual), { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    const timer = setTimeout(() => child.kill('SIGTERM'), 20 * 60 * 1000);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      try { resolve(parseClaudeOutput(out)); } catch { reject(new Error(`claude 종료 코드 ${code}: ${(err || out).slice(-600)}`)); }
    });
    child.stdin.end(prompt);
  });
}

async function git(cwd, ...args) {
  const { stdout } = await execFileP('git', args, { cwd, maxBuffer: 20 * 1024 * 1024 });
  return stdout.trim();
}

/** 저장소 지도: git 이 아는 파일 목록 + 한 줄 설명. 파일 해시가 같으면 캐시를 그대로 쓴다(토큰 0). */
export async function repoMap(repoPath, maxFiles = 400) {
  const cacheFile = path.join(repoPath, '.git', 'claude-office-map.json');
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); } catch { /* 처음 */ }
  const lines = (await git(repoPath, 'ls-files', '-s')).split('\n').filter(Boolean);
  const next = {};
  const out = [];
  for (const line of lines.slice(0, maxFiles)) {
    const m = line.match(/^\d+ ([0-9a-f]+) \d+\t(.+)$/);
    if (!m) continue;
    const [, hash, file] = m;
    let entry = cache[file];
    if (!entry || entry.hash !== hash) {
      entry = { hash, desc: '', lines: 0 };
      if (!/\.(png|jpe?g|gif|webp|ico|pdf|zip|mp[34]|wav|woff2?|ttf|lock)$/i.test(file)) {
        try {
          const text = fs.readFileSync(path.join(repoPath, file), 'utf8');
          entry.lines = text.split('\n').length;
          const first = text.split('\n').map((l) => l.replace(/^[\s/*#<!>-]+/, '').trim()).find((l) => l.length > 3) || '';
          entry.desc = first.slice(0, 80);
        } catch { /* 읽기 실패는 설명 없이 */ }
      }
    }
    next[file] = entry;
    out.push(`${file} · ${entry.lines}줄${entry.desc ? ` · ${entry.desc}` : ''}`);
  }
  try { fs.writeFileSync(cacheFile, JSON.stringify(next)); } catch { /* 캐시 저장 실패는 무시 */ }
  if (lines.length > maxFiles) out.push(`… 외 ${lines.length - maxFiles}개 파일`);
  return out.join('\n');
}

/** 목표마다 작업용 사본(worktree) 하나. 브랜치 office/<목표id> */
async function worktree(repoPath, repoKey, goalId) {
  const dir = path.join(path.dirname(repoPath), '.claude-office-worktrees', `${repoKey}-${goalId}`);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    await git(repoPath, 'worktree', 'add', '-b', `office/${goalId}`, dir, 'HEAD');
  }
  return dir;
}

function tail(s, n = 60) { return String(s || '').split('\n').slice(-n).join('\n'); }

export async function runJob(cfg, job, deps = { runClaude, git, repoMap, worktree }) {
  const p = job.payload || {};
  const repoPath = p.repo ? cfg.repos[p.repo] : null;
  if (p.repo && !repoPath) throw new Error(`이 맥에 "${p.repo}" 저장소가 등록돼 있지 않습니다 (OFFICE_REPOS)`);

  if (job.kind === 'plan') {
    const map = await deps.repoMap(repoPath);
    const r = await deps.runClaude(cfg, { kind: 'plan', model: job.model, prompt: planPrompt({ goal: p.goal, repoMap: map }), cwd: repoPath, manual: p.manual });
    if (r.isError) return { ok: false, error: r.text || r.subtype, usage: r.usage };
    const parsed = extractJsonSafe(r.text);
    if (!parsed.ok) return { ok: false, error: `JSON 파싱 실패: ${parsed.error}`, usage: r.usage };
    const value = parsed.value;
    return { ok: true, result: { ...value, summary_md: planSummaryMd({ goal: p.goal, cards: value.cards || [], note: value.note || '' }) }, usage: r.usage };
  }
  if (job.kind === 'dev') {
    const dir = await deps.worktree(repoPath, p.repo, p.goal_id);
    const before = await deps.git(dir, 'rev-parse', 'HEAD');
    const r = await deps.runClaude(cfg, { kind: 'dev', model: job.model, prompt: devPrompt(p), cwd: dir, manual: p.manual });
    // Claude가 실패했으면 커밋하지 않는다 (실패한 변경은 worktree에 그대로 두고, 다음 시도가 이어서 고친다)
    if (r.isError) return { ok: false, error: r.text || r.subtype || '개발 실패', usage: r.usage };
    await deps.git(dir, 'add', '-A');
    const changed = await deps.git(dir, 'status', '--porcelain');
    if (changed) await deps.git(dir, 'commit', '-m', `office: 카드 ${p.card.seq} ${p.card.title}`);
    const after = await deps.git(dir, 'rev-parse', 'HEAD');
    return { ok: true, result: { note: r.text, sha_before: before, sha_after: after, handover_md: devHandoverMd({ card: p.card, note: r.text, sha_before: before, sha_after: after }) }, usage: r.usage };
  }
  if (job.kind === 'test') {
    if (!cfg.allowShell) return { ok: true, result: { skipped: true, output: '명령 실행 꺼짐 (OFFICE_ALLOW_SHELL=1 일 때만)' } };
    const dir = await deps.worktree(repoPath, p.repo, p.goal_id);
    try {
      const { stdout, stderr } = await execFileP(cfg.testCmd[0], cfg.testCmd.slice(1), { cwd: dir, timeout: 10 * 60 * 1000, maxBuffer: 20 * 1024 * 1024 });
      return { ok: true, result: { ok: true, output: tail(`${stdout}\n${stderr}`) } };
    } catch (e) {
      return { ok: true, result: { ok: false, output: tail(`${e.stdout || ''}\n${e.stderr || e.message}`) } };
    }
  }
  if (job.kind === 'review') {
    const dir = await deps.worktree(repoPath, p.repo, p.goal_id);
    let diff = '';
    if (p.sha_before && p.sha_after && p.sha_before !== p.sha_after) {
      diff = (await deps.git(dir, 'diff', '--stat', '--patch', p.sha_before, p.sha_after)).split('\n').slice(0, 600).join('\n');
    }
    const r = await deps.runClaude(cfg, { kind: 'review', model: job.model, prompt: reviewPrompt({ card: p.card, diff, test: p.test }), cwd: dir, manual: p.manual });
    if (r.isError) return { ok: false, error: r.text || r.subtype, usage: r.usage };
    const parsed = extractJsonSafe(r.text);
    if (!parsed.ok) return { ok: false, error: `JSON 파싱 실패: ${parsed.error}`, usage: r.usage };
    const v = parsed.value;
    return { ok: true, result: { pass: v.pass === true, reason: String(v.reason || '') }, usage: r.usage };
  }
  if (job.kind === 'chat') {
    const r = await deps.runClaude(cfg, { kind: 'chat', model: job.model, prompt: chatPrompt(p), cwd: os.homedir() });
    if (r.isError) return { ok: false, error: r.text || r.subtype, usage: r.usage };
    const parsed = extractJsonSafe(r.text);
    if (!parsed.ok) return { ok: false, error: `JSON 파싱 실패: ${parsed.error}`, usage: r.usage };
    return { ok: true, result: parsed.value, usage: r.usage };
  }
  if (job.kind === 'record') {
    const r = await deps.runClaude(cfg, { kind: 'record', model: job.model, prompt: recordPrompt(p), cwd: os.homedir(), manual: p.manual });
    if (r.isError) return { ok: false, error: r.text || r.subtype, usage: r.usage };
    const parsed = extractJsonSafe(r.text);
    // JSON이 아니면 글 그대로 쓰되, 길이 상한(500자 등)을 강제한다
    const rep = parsed.ok ? parsed.value : { summary: r.text };
    const capped = {
      summary: capText(rep.summary ?? '', 500),
      changed: rep.changed ? capText(rep.changed, 800) : undefined,
      how_to_check: rep.how_to_check ? capText(rep.how_to_check, 1200) : undefined,
      manual_ok: rep.manual_ok ? capText(rep.manual_ok, 400) : undefined,
    };
    const out = { ...rep, ...capped };
    out.report_md = ceoReportMd({ goal: p.goal || '', summary: out.summary || '', changed: out.changed || '', how_to_check: out.how_to_check || '', manual_ok: out.manual_ok || '', branch: `office/${p.goal_id || ''}` });
    return { ok: true, result: out, usage: r.usage };
  }
  if (job.kind === 'lesson' || job.kind === 'tidy') {
    // 비서 일: 저장소를 보지 않고 도구도 없이 짧게 (Haiku)
    const prompt = { lesson: lessonPrompt, tidy: tidyPrompt }[job.kind](p);
    const r = await deps.runClaude(cfg, { kind: job.kind, model: job.model, prompt, cwd: os.homedir(), manual: p.manual });
    if (r.isError) return { ok: false, error: r.text || r.subtype, usage: r.usage };
    const parsed = extractJsonSafe(r.text);
    if (!parsed.ok) return { ok: false, error: `JSON 파싱 실패: ${parsed.error}`, usage: r.usage };
    return { ok: true, result: parsed.value, usage: r.usage };
  }
  if (job.kind === 'publish') {
    // 작업 완료 후 GitHub 발행: 해당 worktree 브랜치 office/<goal>를 push하고 PR 생성 URL을 돌려준다.
    // gh CLI가 맥에 없을 수 있으니 push + PR 링크 반환까지만 한다 (PR 생성 자체는 사람이 링크에서 누른다).
    const dir = await deps.worktree(repoPath, p.repo, p.goal_id);
    const branch = `office/${p.goal_id}`;
    try {
      await deps.git(dir, 'push', '-u', 'origin', branch);
    } catch (e) {
      return { ok: false, error: `push 실패: ${e.message || e}`, usage: {} };
    }
    return { ok: true, result: { branch, pushed: true, pr_url: `https://github.com/aa7230-max/-/pull/new/${branch}` }, usage: {} };
  }
  throw new Error(`모르는 일 종류: ${job.kind}`);
}

async function call(cfg, route, data) {
  const res = await fetch(`${cfg.url}/api/bridge/${route}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${cfg.token}` },
    body: JSON.stringify(data),
  });
  if (!res.ok) throw new Error(`${route} ${res.status}: ${await res.text()}`);
  return res.json();
}

async function main() {
  const cfg = config();
  if (cfg.token.length < 24) { console.error('OFFICE_BRIDGE_TOKEN(24자 이상)을 넣어 주세요'); process.exit(1); }
  if (!Object.keys(cfg.repos).length) { console.error('OFFICE_REPOS 에 저장소를 하나 이상 등록해 주세요'); process.exit(1); }
  console.log(`[브릿지] ${cfg.name} → ${cfg.url} · 저장소 ${Object.keys(cfg.repos).join(', ')} · 명령 실행 ${cfg.allowShell ? '켜짐' : '꺼짐'}`);
  let idle = 2000;
  for (;;) {
    try {
      const { job } = await call(cfg, 'claim', { name: cfg.name, repos: Object.keys(cfg.repos), allowShell: cfg.allowShell });
      if (!job) { await new Promise((r) => setTimeout(r, idle)); idle = Math.min(idle * 1.5, 15000); continue; }
      idle = 2000;
      console.log(`[브릿지] ${job.kind} ${job.model || ''} 시작`);
      let report;
      try { report = await runJob(cfg, job); } catch (e) { report = { ok: false, error: e.message }; }
      await call(cfg, 'result', { jobId: job.id, ...report });
      console.log(`[브릿지] ${job.kind} ${report.ok ? '완료' : `실패: ${report.error}`}`);
    } catch (e) {
      console.error(`[브릿지] 연결 오류: ${e.message}`);
      await new Promise((r) => setTimeout(r, 10000));
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main();
