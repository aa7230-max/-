import test from 'node:test';
import assert from 'node:assert/strict';
import { extractJson, extractJsonSafe, SYSTEM } from '../lib/prompts.js';

test('코드 울타리(```json)를 벗기고 JSON을 꺼낸다', () => {
  assert.deepEqual(extractJson('설명 문장\n```json\n{"a":1}\n```\n뒷말'), { a: 1 });
  assert.deepEqual(extractJson('```\n{"a":2}\n```'), { a: 2 });
});

test('중괄호 균형 스캔: 문자열 속 { }와 뒤따르는 문장을 무시한다', () => {
  assert.deepEqual(extractJson('앞말 {"text":"a } b { c","n":{"x":1}} 뒷말 {"y":2}'), { text: 'a } b { c', n: { x: 1 } });
  assert.deepEqual(extractJson('{"s":"따옴표 \\" } 속 괄호"} trailing'), { s: '따옴표 " } 속 괄호' });
});

test('trailing comma를 복구하고, 실패하면 명확한 에러', () => {
  assert.deepEqual(extractJson('{"a":1,"b":[1,2,],}'), { a: 1, b: [1, 2] });
  assert.throws(() => extractJson('JSON이 없는 답'), /JSON 파싱 실패: 답에 JSON 객체가 없습니다/);
  assert.throws(() => extractJson('{"a":1'), /JSON 파싱 실패: 중괄호가 닫히지 않았습니다/);
  assert.throws(() => extractJson('{"a":}'), /JSON 파싱 실패/);
});

test('extractJsonSafe 래퍼: 성공/실패 모두 던지지 않는다', () => {
  assert.deepEqual(extractJsonSafe('{"pass":true}'), { ok: true, value: { pass: true } });
  const bad = extractJsonSafe('그냥 문장');
  assert.equal(bad.ok, false);
  assert.match(bad.error, /JSON 파싱 실패/);
});

test('SYSTEM 프롬프트(plan/record/review)에 간결 MD·길이 상한 지시가 있다', () => {
  assert.match(SYSTEM.plan, /간결/);
  assert.match(SYSTEM.review, /장황한 설명 금지/);
  assert.match(SYSTEM.record, /간결한 MD/);
  assert.match(SYSTEM.record, /500자 이내/);
  assert.match(SYSTEM.record, /표·箇条書き·짧은 문장/);
});
