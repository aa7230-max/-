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
