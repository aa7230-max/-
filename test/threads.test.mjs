import test from 'node:test';
import assert from 'node:assert/strict';
import { MemoryStore } from '../lib/store-memory.js';
import { groupThreadMessages, threadStageFor, threadProgress, extractDecision, newThreadId, listThreads } from '../lib/threads.js';
import { groupThreadMessages as groupUI, threadsHTML } from '../public/threads.js';
import { saveChatReplies, startChatRound } from '../lib/chat.js';
import { handleResult } from '../lib/orchestrator.js';
import { chatPrompt } from '../lib/prompts.js';

test('스레드 단계: 첫 마디는 질문, 마지막은 결정', () => {
  assert.equal(threadStageFor(0, 4), '질문');
  assert.equal(threadStageFor(1, 4), '논의');
  assert.equal(threadStageFor(2, 4), '다듬기');
  assert.equal(threadStageFor(3, 4), '결정');
  assert.equal(threadStageFor(0, 1), '결정');
});

test('스레드 묶기: 같은 threadId 연속 메시지는 한 그룹, 없으면 1개씩', () => {
  const msgs = [
    { id: 'm1', author: 'ceo', text: '안녕' },
    { id: 'm2', author: 'plan', text: '질문?', threadId: 't_1' },
    { id: 'm3', author: 'dev', text: '선택지 A', threadId: 't_1' },
    { id: 'm4', author: 'dev', text: '결정!', threadId: 't_1', threadStage: '결정' },
    { id: 'm5', author: 'plan', text: '또 안녕' },
  ];
  const groups = groupThreadMessages(msgs);
  assert.equal(groups.length, 3);
  assert.equal(groups[1].messages.length, 3);
  assert.deepEqual(groups[1].stages, ['질문', '다듬기', '결정'], '3개면 질문·다듬기·결정 (NND 규칙 그대로)');
  assert.equal(threadProgress(groups[1]), 1);
  assert.equal(threadProgress(groups[0]), 0.2, '1개짜리 그룹은 1/5 진행');
  // 4개면 논의가 들어간다
  const four = groupThreadMessages([
    { id: 'a', author: 'plan', text: 'q', threadId: 't_9' },
    { id: 'b', author: 'dev', text: 'x', threadId: 't_9' },
    { id: 'c', author: 'test', text: 'y', threadId: 't_9' },
    { id: 'd', author: 'dev', text: 'z', threadId: 't_9' },
  ]);
  assert.deepEqual(four[0].stages, ['질문', '논의', '다듬기', '결정']);
  // 화면용 묶기도 같은 결과
  assert.equal(groupUI(msgs).length, 3);
});

test('결정 추출: decision이 없으면 null — 결정 없는 수다는 목표 후보가 안 된다', () => {
  assert.equal(extractDecision({}), null);
  assert.equal(extractDecision({ decision: { what: '' } }), null);
  assert.deepEqual(extractDecision({ decision: { owner: 'dev', what: '버튼 소리 넣기', deadline: '내일' } }),
    { owner: 'dev', what: '버튼 소리 넣기', deadline: '내일' });
});

test('토론 결과: 결정이 있으면 결정 내용을 칠판에 붙이고 스레드로 기록한다', async () => {
  const s = new MemoryStore();
  const job = { payload: { threadId: newThreadId(), topic: '홈 화면', thread: true } };
  await saveChatReplies(s, {
    messages: [
      { who: 'plan', text: '홈 화면에 뭘 넣을까요?' },
      { who: 'dev', text: '날씨와 날짜, 두 가지 선택지가 있어요' },
      { who: 'review', text: '날씨로 결정해요. 모모가 내일까지 넣어요' },
    ],
    decision: { owner: 'dev', what: '홈 화면에 날씨 넣기', deadline: '내일' },
  }, job);
  const ideas = await s.listIdeas();
  assert.equal(ideas.length, 1);
  assert.equal(ideas[0].text, '홈 화면에 날씨 넣기');
  assert.equal(ideas[0].threadStage, '결정');
  const threads = await listThreads(s);
  assert.equal(threads.length, 1);
  assert.equal(threads[0].decided, true);
  assert.equal(threads[0].decision.what, '홈 화면에 날씨 넣기');
  const chat = await s.listChat();
  assert.equal(chat[0].threadStage, '질문');
  assert.equal(chat[2].threadStage, '결정');
});

test('토론 결과: 결정이 없으면 칠판 idea는 그대로, 스레드는 미결정으로 기록', async () => {
  const s = new MemoryStore();
  await saveChatReplies(s, {
    messages: [{ who: 'plan', text: '좋은데요?' }, { who: 'dev', text: '저도요' }],
    idea: { by: 'dev', title: '다크 모드' },
  }, { payload: { threadId: newThreadId(), topic: '다크 모드', thread: true } });
  assert.equal((await s.listIdeas()).length, 1);
  const threads = await listThreads(s);
  assert.equal(threads[0].decided, false);
});

test('회의를 열면 스레드 프롬프트(질문→선택지→결정)가 일에 실린다', async () => {
  const s = new MemoryStore();
  await startChatRound(s, { topic: '홈 화면 개선' });
  const job = await s.claimJob();
  assert.ok(job.payload.thread, '스레드 표시');
  assert.ok(job.payload.threadId, '스레드 id');
  const prompt = chatPrompt(job.payload);
  assert.match(prompt, /질문 → 논의 → 다듬기 → 결정/);
  assert.match(prompt, /선택지/);
  assert.match(prompt, /decision/);
});

test('스레드 HTML: 단계 칩과 결정 표시가 나온다', () => {
  const groups = groupThreadMessages([
    { id: 'm1', author: 'plan', text: '질문?', threadId: 't_1' },
    { id: 'm2', author: 'dev', text: '결정!', threadId: 't_1', threadStage: '결정' },
  ]);
  const html = threadsHTML(groups, { who: (a) => a, decidedIds: new Set(['결정!']) });
  assert.match(html, /질문/);
  assert.match(html, /결정/);
  assert.match(html, /결정됨/);
});
