import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDERS, ROLE_PROVIDER, pickProvider, needsPaidApproval, FREE_FIRST } from '../lib/providers.js';

test('제공자 등록부: 오늘 배선된 것은 claude-cli 하나뿐', () => {
  assert.equal(PROVIDERS['claude-cli'].wired, true);
  for (const key of ['gemini', 'openai', 'openrouter', 'github-models']) {
    assert.equal(PROVIDERS[key].wired, false, `${key}는 아직 배선 안 됨`);
  }
});

test('pickProvider: 역할마다 claude-cli를 돌려주고, 안 된 제공자는 이유와 함께 거부', () => {
  for (const role of Object.keys(ROLE_PROVIDER)) {
    const r = pickProvider(role);
    assert.equal(r.ok, true, role);
    assert.equal(r.provider.key, 'claude-cli');
  }
  assert.equal(pickProvider('없는역할').ok, true, '모르는 역할은 기본값 claude-cli');
});

test('무료 우선 정책: 구독은 추가 과금 없음, API 종류는 대표 승인이 필요', () => {
  assert.match(FREE_FIRST, /무료 우선/);
  assert.equal(needsPaidApproval('claude-cli'), false);
  assert.equal(needsPaidApproval('openai'), true);
  assert.equal(needsPaidApproval('gemini'), true);
  assert.equal(needsPaidApproval('모르는제공자'), true);
});
