import test from 'node:test';
import assert from 'node:assert/strict';
import { SELF, ASK_CEO, classifyAction, askCeoNote, AUTONOMY_TEXT } from '../lib/autonomy.js';

test('자율 규칙: 스스로 할 일과 대표 승인 필요한 일이 겹치지 않는다', () => {
  const self = new Set(SELF.map((x) => x.action));
  const ask = new Set(ASK_CEO.map((x) => x.action));
  for (const a of self) assert.ok(!ask.has(a), `${a}가 양쪽에 있음`);
  assert.ok(self.has('dev_card'));
  assert.ok(ask.has('publish_merge'));
  assert.ok(ask.has('escalate_model'));
});

test('classifyAction: 카드 범위 일은 스스로, 합치기·외부 전송은 대표 승인', () => {
  assert.equal(classifyAction('dev_card'), 'self');
  assert.equal(classifyAction('propose_idea'), 'self');
  assert.equal(classifyAction('ask_question'), 'self');
  assert.equal(classifyAction('publish_merge'), 'ask');
  assert.equal(classifyAction('send_external'), 'ask');
  assert.equal(classifyAction('over_budget'), 'ask');
  assert.equal(classifyAction('delete_work'), 'ask');
  assert.equal(classifyAction('모르는 행동'), 'self');
});

test('askCeoNote: 승인 필요한 일은 안내 문장을 돌려준다', () => {
  assert.match(askCeoNote('escalate_model'), /대표 승인/);
  assert.equal(askCeoNote('dev_card'), '');
});

test('AUTONOMY_TEXT: 프롬프트에 실을 짧은 규칙 (비어 있지 않음)', () => {
  assert.ok(AUTONOMY_TEXT.length > 20);
  assert.match(AUTONOMY_TEXT, /스스로/);
  assert.match(AUTONOMY_TEXT, /대표 승인/);
});
