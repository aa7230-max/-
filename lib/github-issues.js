/**
 * GitHub 이슈 등록 — 서버에서만 GitHub API를 부른다 (NND 오피스의 live-status/deploy 이슈 패턴을
 * 클로드 오피스에 맞게 가져옴).
 *
 * - 토큰은 wrangler secret GITHUB_TOKEN으로만 받는다. 응답·로그에 토큰을 남기지 않는다.
 * - 같은 제목의 이슈가 이미 있으면 새로 만들지 않고 기존 이슈를 돌려준다 (created: false).
 * - repo 기본값은 클로드 오피스 저장소(aa7230-max/-). 짧은 이름(clover)이면 aa7230-max/<이름>으로,
 *   'owner/repo' 형태면 그대로 쓴다.
 * - 순수 함수 + fetch 주입 — 테스트에서는 가짜 fetch를 넣어 검증한다.
 */
import { OfficeError } from './orchestrator.js';

export const DEFAULT_ISSUE_REPO = 'aa7230-max/-';
const API = 'https://api.github.com';
const API_VERSION = '2022-11-28';

const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** 저장소 이름 정리: 비어 있으면 기본값, 짧은 이름이면 aa7230-max/ 접두, owner/repo면 그대로 */
export function resolveIssueRepo(repo) {
  const r = String(repo || '').trim();
  if (!r) return DEFAULT_ISSUE_REPO;
  if (r.includes('/')) {
    const [owner, name] = r.split('/');
    if (/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(owner || '') && /^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(name || '')) return `${owner}/${name}`;
    throw new OfficeError('저장소 이름이 올바르지 않습니다 (owner/repo 형태)');
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(r)) throw new OfficeError('저장소 이름이 올바르지 않습니다');
  return `aa7230-max/${r}`;
}

function headers(token) {
  return {
    authorization: `Bearer ${token}`,
    accept: 'application/vnd.github+json',
    'x-github-api-version': API_VERSION,
    'user-agent': 'claude-office',
    'content-type': 'application/json',
  };
}

async function gh(path, { token, method = 'GET', body, fetchImpl }) {
  const doFetch = fetchImpl || fetch;
  const res = await doFetch(`${API}${path}`, {
    method,
    headers: headers(token),
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = null; }
  return { res, data };
}

/**
 * 이슈 등록 (중복 제목이면 기존 이슈 반환).
 * @param {{ token: string, repo?: string, title: string, body?: string, labels?: string[], fetchImpl?: Function }} input
 */
export async function createGithubIssue({ token, repo, title, body = '', labels = [], fetchImpl } = {}) {
  if (!token || String(token).length < 10) {
    throw new OfficeError('GitHub 토큰(GITHUB_TOKEN)이 서버에 없습니다. `npx wrangler secret put GITHUB_TOKEN` 으로 등록한 뒤 다시 눌러 주세요.', 409);
  }
  const cleanTitle = clip(title, 200);
  if (!cleanTitle) throw new OfficeError('이슈 제목이 비어 있습니다');
  const fullRepo = resolveIssueRepo(repo);
  const cleanLabels = (Array.isArray(labels) ? labels : []).map((l) => String(l).trim()).filter(Boolean).slice(0, 10);

  // 중복 확인: 같은 저장소에서 제목이 정확히 같은 열린 이슈가 있는지 검색
  const q = `repo:${fullRepo} in:title "${cleanTitle.replace(/"/g, '')}"`;
  const found = await gh(`/search/issues?q=${encodeURIComponent(q)}&per_page=10`, { token, fetchImpl });
  if (found.res.ok && found.data && Array.isArray(found.data.items)) {
    const dup = found.data.items.find((it) => it && it.title === cleanTitle && it.state !== 'closed');
    if (dup) {
      return { number: dup.number, htmlUrl: dup.html_url, created: false, repo: fullRepo, title: cleanTitle };
    }
  }

  const created = await gh(`/repos/${fullRepo}/issues`, {
    token, method: 'POST', fetchImpl,
    body: { title: cleanTitle, body: clip(body, 8000), labels: cleanLabels },
  });
  if (created.res.status === 404) {
    throw new OfficeError(`저장소 ${fullRepo}를 찾을 수 없거나 토큰에 접근 권한이 없습니다`, 404);
  }
  if (created.res.status === 403) {
    throw new OfficeError('GitHub 토큰에 이슈 쓰기 권한이 없습니다. 토큰에 issues: 쓰기 권한을 넣어 주세요.', 403);
  }
  if (!created.res.ok || !created.data) {
    throw new OfficeError(`GitHub 이슈 등록 실패 (${created.res.status})`, 502);
  }
  return { number: created.data.number, htmlUrl: created.data.html_url, created: true, repo: fullRepo, title: cleanTitle };
}
