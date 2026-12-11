/**
 * 직원 API 연결 — 제공자 등록부와 무료 우선 정책.
 *
 * 전제: 직원은 각자 API로 호출받아 일한다. 오늘 실제로 배선이 된 것은
 * 맥 브릿지의 Claude Code CLI(구독) 하나뿐이다. 나머지는 "연결 대기" 상태로
 * 등록만 해 두고, 배선되기 전에는 절대 호출하지 않는다.
 *
 * 정책 (배포 화면의 AI 연결 정책과 동일): 무료 우선 · 유료 자동 전환 안 함.
 * 유료 호출이 필요하면 직원이 스스로 결제하지 않고 대표에게 묻는다.
 */

export const FREE_FIRST = '무료 우선 · 유료 자동 전환 안 함';

export const PROVIDERS = {
  'claude-cli': {
    key: 'claude-cli', name: 'Claude Code CLI (맥 브릿지)', wired: true,
    kind: 'subscription', note: '구독으로 돌린다. 유료 API 키를 쓰지 않는다.',
  },
  gemini: {
    key: 'gemini', name: 'Gemini', wired: false,
    kind: 'api', note: '연결 대기 — AI 연결 화면에서 키를 등록하면 쓸 수 있다.',
  },
  openai: {
    key: 'openai', name: 'OpenAI', wired: false,
    kind: 'api', note: '연결 대기 — AI 연결 화면에서 키를 등록하면 쓸 수 있다.',
  },
  openrouter: {
    key: 'openrouter', name: 'OpenRouter', wired: false,
    kind: 'api', note: '연결 대기 — 무료 모델부터 쓴다.',
  },
  'github-models': {
    key: 'github-models', name: 'GitHub Models', wired: false,
    kind: 'api', note: '연결 대기 — 무료 한도 안에서만 쓴다.',
  },
};

/** 직원 역할별 기본 제공자. 오늘은 전부 claude-cli (브릿지 경유)이다. */
export const ROLE_PROVIDER = {
  plan: 'claude-cli',
  dev: 'claude-cli',
  review: 'claude-cli',
  record: 'claude-cli',
  lesson: 'claude-cli',
  tidy: 'claude-cli',
  chat: 'claude-cli',
};

/** 배선된 제공자만 돌려준다. 배선 안 된 제공자는 { ok:false, reason } */
export function pickProvider(role) {
  const key = ROLE_PROVIDER[role] || 'claude-cli';
  const p = PROVIDERS[key];
  if (!p) return { ok: false, reason: `모르는 제공자: ${key}` };
  if (!p.wired) return { ok: false, reason: `${p.name}은(는) 아직 연결 대기 상태입니다. AI 연결 화면에서 먼저 연결해 주세요.` };
  return { ok: true, provider: p };
}

/** 유료 호출이 필요한지 판단한다. 유료면 대표 승인이 필요하다. */
export function needsPaidApproval(providerKey) {
  const p = PROVIDERS[providerKey];
  if (!p) return true;
  if (p.kind === 'subscription') return false; // 구독 내 사용은 추가 과금 없음
  return true; // api 종류는 유료 가능성이 있어 대표에게 묻는다
}

// ───────────────────────── 연결 상태 · 재연결 (정직한 상태만 보여준다) ─────────────────────────
// NND 오피스의 lib/ai.js pickFallbackEngines/cooldown 개념을 가져오되, 클로드 오피스는
// 실제로 배선이 된 claude-cli(맥 브릿지)만 실연결로 판정한다. 배선 안 된 제공자는
// 절대 "연결됨"으로 표시하지 않는다 — "연결 대기"가 정직한 상태다.

/** 브릿지 마지막 확인 시각으로 claude-cli 실연결 여부를 가린다 (60초 이내면 실연결) */
export async function bridgeAlive(store, now = Date.now()) {
  try {
    const b = JSON.parse((await store.getSetting('bridge')) || 'null');
    return !!(b && b.at && now - b.at < 60000);
  } catch { return false; }
}

/**
 * 제공자별 정직한 상태.
 * - claude-cli: wired=true + 브릿지 살아 있으면 'connected'(실연결), 아니면 'waiting'(브릿지 꺼짐)
 * - 그 외: wired=false → 항상 'pending'(연결 대기). 키 등록만으로는 실연결이 아니다.
 */
export async function providerStatus(store, now = Date.now()) {
  const alive = await bridgeAlive(store, now);
  return Object.values(PROVIDERS).map((p) => {
    if (!p.wired) return { key: p.key, name: p.name, status: 'pending', label: '연결 대기', detail: p.note };
    return alive
      ? { key: p.key, name: p.name, status: 'connected', label: '실연결', detail: '맥 브릿지를 통해 연결됨' }
      : { key: p.key, name: p.name, status: 'waiting', label: '브릿지 꺼짐', detail: '맥 브릿지가 60초 안에 확인되지 않음 — 맥에서 브릿지를 켜 주세요' };
  });
}

/**
 * 한 제공자 재연결 — 실제로 확인할 수 있는 것만 다시 확인한다.
 * claude-cli는 브릿지 확인 시각을 다시 읽는다. 나머지는 배선이 없어 재연결할 것이 없다.
 * 실패하면 cooldown(다음 재시도까지 남은 시간)을 함께 돌려준다.
 */
export async function reconnectProvider(store, key, { now = Date.now() } = {}) {
  const p = PROVIDERS[key];
  if (!p) return { ok: false, key, status: 'unknown', label: '모르는 제공자', cooldownSec: 0 };
  const coolKey = `provider:cooldown:${key}`;
  const until = Number(await store.getSetting(coolKey)) || 0;
  if (until > now) return { ok: false, key, status: 'cooldown', label: `잠시 후 다시 시도 (${Math.ceil((until - now) / 1000)}초)`, cooldownSec: Math.ceil((until - now) / 1000) };
  if (!p.wired) {
    return { ok: false, key, status: 'pending', label: '연결 대기 — 아직 배선이 되지 않아 재연결할 것이 없습니다', cooldownSec: 0 };
  }
  const alive = await bridgeAlive(store, now);
  await store.setSetting(`provider:lastcheck:${key}`, String(now));
  if (alive) return { ok: true, key, status: 'connected', label: '실연결 확인됨', cooldownSec: 0 };
  // 실패하면 30초 쿨다운 (NND의 실패 분류·쿨다운 개념을 단순화)
  await store.setSetting(coolKey, String(now + 30 * 1000));
  return { ok: false, key, status: 'waiting', label: '브릿지가 아직 안 보여요 — 맥에서 브릿지를 켜 주세요', cooldownSec: 30 };
}

/** 전체 재연결: 배선된 제공자는 브릿지 상태를, 나머지는 대기 상태를 다시 확인한다 */
export async function reconnectAll(store, opts = {}) {
  const out = [];
  for (const p of Object.values(PROVIDERS)) out.push(await reconnectProvider(store, p.key, opts));
  return out;
}
