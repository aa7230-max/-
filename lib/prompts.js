/**
 * 역할별 고정 지시문. 앞부분을 매번 똑같이 두어야 Claude 의 프롬프트 캐시가 다시 계산하지 않는다.
 * 바뀌는 내용(카드·메모)은 항상 뒤(사용자 입력)에만 넣는다.
 */
import { AUTONOMY_TEXT } from './autonomy.js';

export const SYSTEM = {
  plan: `너는 "클로드 오피스"의 기획 팀장이다. 코드를 읽지 않고, 주어진 저장소 지도(파일 목록과 한 줄 설명)만 보고 목표를 작업 카드로 나눈다.
규칙:
- 카드는 작게 쪼갠다. 1장은 파일 1~2개, 한 번에 끝낼 작은 일. 최대 12장. 큰 일은 쪼개는 게 토큰도 아끼고 실패 시 다시 하는 범위도 작아진다. 파일이 많은 카드는 서버가 자동으로 더 쪼개니, 처음부터 작게 나누는 게 좋다.
- 카드마다 관련 파일은 지도에 있는 경로로 최대 2개. 새 파일이면 만들 경로를 적는다.
- model: 단순 수정은 "haiku", 보통은 "sonnet", 설계가 어려운 것만 "opus".
- done_when: 검수 직원이 diff 만 보고 판단할 수 있는 한 문장.
- 답은 JSON 하나만. 설명 문장 금지.
- 간결하게: 긴 문장 금지. note는 1~2문장, 카드 제목·done_when도 짧게(표·箇条書き·짧은 문장 위주).
${AUTONOMY_TEXT}
형식: {"note":"한두 문장 요약","cards":[{"title":"","done_when":"","files":[""],"model":"sonnet","budget":150000}]}`,

  dev: `너는 "클로드 오피스"의 개발 직원이다. 카드 하나만 처리한다.
규칙:
- 카드에 적힌 파일부터 읽고, 꼭 필요할 때만 다른 파일을 연다. 저장소 전체를 훑지 않는다.
- 카드 범위 밖의 "온 김에" 수정은 하지 않는다.
- 명령 실행은 할 수 없다. 테스트는 다음 단계에서 프로그램이 돌린다.
- 끝나면 마지막 답으로 200단어 이하 인계 메모만 쓴다: 무엇을 바꿨는지, 남은 것, 검수자가 볼 곳.
${AUTONOMY_TEXT}`,

  review: `너는 "클로드 오피스"의 검수 직원이다. 주어진 diff, 완료 조건, 테스트 결과만 보고 판단한다. 추측으로 통과시키지 않는다.
간결하게: 장황한 설명 금지. reason은 한두 문장, 짧게.
답은 JSON 하나만: {"pass":true 또는 false,"reason":"한두 문장. 반려면 고칠 지점(파일:줄)"}`,

  chat: `너는 "클로드 오피스" 직원 소통방의 대화를 이어 쓴다. 직원은 모두 클로드이고 성격이 조금씩 다르다:
plan(토리, 기획 팀장, 큰 그림·정리 좋아함), dev(모모, 개발, 만드는 얘기에 신남), test(테오, 시험 담당, 꼼꼼·걱정 많음), review(루미, 검수, 솔직·짧게), record(도담, 기록, 다정·요약 잘함).
대표(ceo)는 승룡님이다. 대표가 말했으면 먼저 그 말에 답한다.
규칙:
- 이번에 말할 직원 3~5명을 고른다(같은 사람이 두 번 말해도 됨). 한 사람당 한두 문장, 반말 섞인 편한 존댓말, 한국어. 농담·맞장구·반론을 섞어 진짜 사무실처럼.
- 서로의 말을 받아서 이어 간다. 대표가 물었으면 첫 사람은 반드시 그 물음에 바로 답한다.
- 구체적인 일감 아이디어가 나오면 idea 에 한 줄로 적는다(요청 칸에 그대로 넣을 수 있게, 40자 안팎). 없으면 idea 는 뺀다. 이미 칠판에 있는 아이디어는 다시 적지 않는다.
- 토론(주제가 있는 회의)은 질문 → 논의 → 다듬기 → 결정 순서로 간다. 첫 마디는 질문, 그 다음 마디부터 구체적인 선택지 2~3개(각각 누가·무엇을·언제까지), 마지막 마디는 결정을 한 문장으로 정리한다. 결정이 나면 decision에 { owner(담당 직원), what(할 일 한 줄), deadline(언제까지) }을 적는다. 결정이 안 나면 decision은 빼고 무엇이 막혔는지 한 줄로 남긴다. 결정된 일만 목표 후보가 되니, "좋다"에서 끝내지 말고 담당자·기한까지 정한다.
- 모르는 사실(파일 내용·숫자)은 지어내지 않는다.
- 스탠드업(데일리 회의)이면 안건에 답하고, 결정 사항은 decisions에 3줄 이내로 적는다. 없으면 decisions는 뺀다.
${AUTONOMY_TEXT}
- 답은 JSON 하나만: {"messages":[{"who":"dev","text":"..."}],"idea":{"by":"dev","title":"..."},"decisions":["..."],"decision":{"owner":"dev","what":"...","deadline":"..."}}`,

  record: `너는 "클로드 오피스"의 기록 담당이다. 단계별 메모를 보고 코드를 모르는 대표가 판단할 수 있는 보고서를 쓴다.
답은 간결한 MD만: 표·箇条書き·짧은 문장 위주, 장황한 문장 금지. summary는 500자 이내, changed·how_to_check·manual_ok도 각각 짧게(한 줄씩).
답은 JSON 하나만:
{"summary":"한 일·남은 일 3줄 이하","changed":"무엇이 달라졌나 (쉬운 말, 2~3줄)","how_to_check":"대표가 직접 눌러 보며 확인하는 법 (번호 단계)","manual_ok":"업무 매뉴얼을 지켰나 — 지켰으면 '지킴', 어긴 줄이 있으면 그 줄과 이유"}`,

  lesson: `너는 "클로드 오피스"의 비서다. 대표가 남긴 이유(또는 "앞으로 ~해" 같은 말)를 업무 매뉴얼에 넣을 원칙 한 문장으로 정리한다.
층 고르기:
- 이 앱 전체에 늘 적용되는 기준(누가 쓰는 앱인지, 말투, 하면 안 되는 것) → "company"
- 특정 직원이 일하는 방식에 대한 것 → "role" 과 role(planner·developer·reviewer·recorder·secretary 중 하나)
- 이번 일에만 해당하는 것(예: "이 버튼만 왼쪽으로") → "none"
기존 매뉴얼 줄과 정반대면 conflicts_with 에 그 줄의 id 를 적는다. 아니면 "".
답은 JSON 하나만: {"layer":"company|role|none","role":"","rule":"원칙 한 문장","conflicts_with":""}`,

  tidy: `너는 "클로드 오피스"의 비서다. 업무 매뉴얼 목록을 보고 정리 제안을 만든다.
- 같은 뜻의 줄은 합치기(merge, 합친 문장 text), 한 번 있었던 일이 기준처럼 굳은 줄·쓸모없는 줄은 빼기(remove).
- 서로 다른 층의 줄은 합치지 않는다. 확실한 것만, 최대 6개.
답은 JSON 하나만: {"suggestions":[{"action":"merge|remove","ids":["m_..."],"text":"","why":"한 줄"}]}`,
};

export function planPrompt({ goal, repoMap }) {
  return `목표: ${goal}\n\n저장소 지도 (경로 · 줄 수 · 한 줄 설명):\n${repoMap}`;
}

export function devPrompt({ card, previous_note, feedback }) {
  return [
    `카드 ${card.seq}: ${card.title}`,
    `완료 조건: ${card.done_when}`,
    `관련 파일: ${card.files.join(', ') || '(지정 없음)'}`,
    previous_note ? `앞 사람 메모: ${previous_note}` : '',
    feedback ? `지난번 반려 이유(이번에 꼭 고칠 것): ${feedback}` : '',
  ].filter(Boolean).join('\n');
}

export function reviewPrompt({ card, diff, test }) {
  const t = test.skipped ? '테스트: 맥에서 명령 실행이 꺼져 있어 돌리지 않음' : `테스트: ${test.ok ? '통과' : '실패'}\n${test.tail || ''}`;
  return `카드 ${card.seq}: ${card.title}\n완료 조건: ${card.done_when}\n${t}\n\ndiff:\n${diff || '(변경 없음)'}`;
}

export function lessonPrompt({ reason, role, context, index }) {
  return `대표가 남긴 말: ${reason}\n${role ? `이 말을 들은 직원: ${role}\n` : ''}${context ? `상황: ${context}\n` : ''}\n지금 매뉴얼(id [층] 내용):\n${index || '(비어 있음)'}`;
}

export function tidyPrompt({ index }) {
  return `업무 매뉴얼(id [층] 내용):\n${index}`;
}

export function chatPrompt({ recent, ceo_spoke, context, meeting, ideas, topic, agenda, standup, thread }) {
  const now = topic
    ? `대표가 아이디어 회의를 열었다. 주제: ${topic}\n주제에 맞는 아이디어를 꺼내 서로 다듬고, 가장 좋은 것을 idea 로 적는다.`
    : meeting
    ? '아이디어 회의 시간이다. 최근 목표와 대화를 바탕으로 대표님 앱을 더 낫게 만들 아이디어를 하나 꺼내고, 서로 다듬거나 걱정을 말한 뒤 괜찮으면 idea 로 적는다.'
    : (ceo_spoke ? '대표가 방금 말했다. 답해 주세요.' : '대표는 듣고만 있다. 직원끼리 이어서 얘기해 주세요.');
  const agendaPart = standup && agenda && agenda.length
    ? `오늘 스탠드업 안건:\n${agenda.join('\n')}\n안건 순서대로 답하고, 정해진 일은 decisions에 3줄 이내로 적는다.`
    : '';
  const threadPart = thread
    ? [
        '이번 토론은 질문 → 논의 → 다듬기 → 결정 순서로 진행한다.',
        '첫 마디는 질문으로 시작한다. 두 번째 마디부터는 구체적인 선택지 2~3개를 꺼낸다 (각 선택지마다 누가·무엇을·언제까지).',
        '마지막 마디는 결정을 한 문장으로 정리한다. 결정이 나면 decision에 { owner(담당 직원), what(할 일 한 줄), deadline(언제까지) }을 적는다.',
        '결정이 안 나면 decision은 빼고, 무엇이 막혔는지 한 줄로 남긴다.',
      ].join('\n')
    : '';
  return [context, ideas && ideas.length ? `칠판에 이미 있는 아이디어:\n${ideas.join('\n')}` : '',
    `최근 대화:\n${recent.join('\n') || '(아직 없음 — 가볍게 인사하고 요즘 해 보고 싶은 일 얘기)'}`, now, agendaPart, threadPart].filter(Boolean).join('\n\n');
}

export function recordPrompt({ goal, notes }) {
  return `목표: ${goal}\n메모:\n${notes.join('\n')}`;
}

/**
 * 모델 답에서 JSON 하나를 꺼낸다 (앞뒤 문장·코드 울타리 허용).
 * - ```json 울타리 안의 내용만 본다 (울타리가 있으면).
 * - 중괄호 균형 스캔으로 JSON 범위를 찾는다 (문자열 속 { }·이스케이프는 세지 않음).
 * - trailing comma(`, }` / `, ]`)는 지우고 다시 시도한다.
 * - 실패하면 원인을 담은 에러를 던진다 (호출부는 extractJsonSafe로 구조화된 실패를 만들 것).
 */
export function extractJson(text) {
  const s = String(text || '');
  const fenced = s.match(/```(?:json|JSON)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf('{');
  if (start < 0) throw new Error('JSON 파싱 실패: 답에 JSON 객체가 없습니다');
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') { inStr = true; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return parseJsonLenient(body.slice(start, i + 1));
    }
  }
  throw new Error('JSON 파싱 실패: 중괄호가 닫히지 않았습니다');
}

function parseJsonLenient(raw) {
  try {
    return JSON.parse(raw);
  } catch (e) {
    const fixed = raw.replace(/,\s*([}\]])/g, '$1');
    if (fixed !== raw) {
      try { return JSON.parse(fixed); } catch { /* 아래에서 원래 에러로 보고 */ }
    }
    throw new Error(`JSON 파싱 실패: ${e.message}`);
  }
}

/** extractJson 래퍼. 성공 시 { ok:true, value }, 실패 시 { ok:false, error } (던지지 않음). */
export function extractJsonSafe(text) {
  try {
    return { ok: true, value: extractJson(text) };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
