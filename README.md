# 🏢 클로드 오피스

큰 일을 **작은 작업 카드**로 쪼개 Claude 직원들에게 하나씩 맡기고, 각 직원은 **자기 카드와 필요한 파일만** 읽은 뒤 **짧은 인계 메모**만 다음 사람에게 넘깁니다. 그 흐름을 사무실 화면과 **토큰 장부**로 실시간으로 보여 줍니다.

- 화면: Cloudflare Workers(무료) — 폰에서도 보임
- 일하는 곳: 맥의 **브릿지**가 Claude Code CLI(구독)로 처리 — 유료 API 키 없음
- 설계안: Claude Doc "클로드 오피스 설계안"

## 직원과 흐름

| 일 | 직원 | 기본 모델 | 읽는 것 |
|---|---|---|---|
| plan | 🧭 기획 팀장 | sonnet | 목표 + 저장소 지도(파일 목록·한 줄 설명, 해시 캐시) |
| dev | 🛠️ 개발 직원 | 카드마다(haiku/sonnet/opus) | 카드 + 카드 파일 + 앞 사람 메모 + 반려 이유 |
| test | 🧪 시험대 | 모델 없음 | 맥에 정해 둔 테스트 명령 결과 (기본 꺼짐) |
| review | 🔍 검수 직원 | haiku | diff + 완료 조건 + 테스트 결과 |
| record | ✍️ 기록 담당 | haiku | 단계별 메모 |

목표 → 기획(작은 카드 1~12장, 파일 1~2개씩) → **대표 승인** → 카드마다 개발 → 시험 → 검수 → … → 기록 → 완료.
반려 2번이면 먼저 **카드를 더 작게 쪼개서** 다시 해 보고(모델 올리기보다 쪼개기가 먼저), 그래도 안 되면 **대표에게 "좋은 모델로 잠깐 바꿔도 될까요?"를 묻고**(허락해야 올림), 3번이면 멈춥니다. 카드 토큰 예산을 넘어도 멈춥니다.

## v0.5.1 — 텔레그램 승인 버튼 (브랜치 `claude-telegram-approve`, PR 미머지)
- **승인·거절 버튼**: 기획이 끝나면 봇이 "계획이 나왔어요" 알림을 보내고 ✅ 승인 / ❌ 거절 인라인 버튼이 붙는다. `/status`로 본 최근 일이 승인 대기일 때도 같은 버튼이 붙는다. 버튼을 누르면 기존 오케스트레이터의 `approveGoal` / `rejectPlanGoal`(기획 단계 거절, 신규 — review 단계 거절인 `rejectGoal`과 별개)을 그대로 부른다. 누른 뒤 원래 메시지가 "진행 중" / "거절됨"으로 바뀌고 버튼이 사라지며, 확인 메시지가 따로 온다. 이미 처리된 일을 다시 누르면 "이미 처리된 일이에요."라고 답한다.
- **콜백 처리**: 같은 웹훅 `POST /api/telegram/webhook`에서 `callback_query`도 받는다. 비밀 헤더 + 허용 채팅 검사를 메시지 때와 똑같이 받고, 허용되지 않은 채팅의 콜백은 조용히 무시한다(200). 콜백 데이터는 `ap:<goalId>` / `rj:<goalId>`(17바이트, 64바이트 제한 안). 콜백은 멱등해서 속도 제한을 걸지 않는다.
- **보안**: PIN 잠금은 오피스 화면에 그대로 있다. 텔레그램 승인은 허용된 대표 채팅 한 곳에서만 되는 추가 경로이다. 봇 토큰·웹훅 비밀은 응답·로그에 남기지 않는다.
- **정직한 한계**: 실제 텔레그램에서 버튼을 눌러 보는 것은 머지·배포 뒤에 해야 한다. 브릿지가 꺼져 있으면 승인해도 일은 대기열에만 쌓인다.

## v0.5.0 — 텔레그램으로 오피스 부르기 (브랜치 `claude-telegram`, PR #5 머지됨)
- **텔레그램 봇**: `POST /api/telegram/webhook` — 일반 메시지가 오피스 명령 입력과 같은 모양으로 목표가 된다(제목 + 저장소 짧은 이름). `[clover] 버튼 색 바꿔줘`처럼 앞에 저장소를 붙이거나, 안 붙이면 최근 목표의 저장소를 쓴다. `/status`(최근 일 진행 상황), `/help`, `/start`. 답장은 Telegram Bot API sendMessage로 온다.
- **보안**: 웹훅 비밀(`X-Telegram-Bot-Api-Secret-Token` ↔ 워커 Secret `TELEGRAM_WEBHOOK_SECRET`, timing-safe 비교)이 없거나 틀리면 401 fail closed. 봇 토큰은 워커 Secret `TELEGRAM_BOT_TOKEN`으로만 받고 응답·로그에 남기지 않으며, 없으면 500 fail closed로 답장 시도 없음. 쓰는 사람은 대표 한 명뿐 — 워커 Secret `TELEGRAM_ALLOWED_CHAT_ID`에 들어 있는 채팅만 받고, 비어 있으면 전부 거부, 다른 채팅·그룹은 조용히 무시한다. 속도 제한은 채팅당 60초 20개.
- **정직한 한계**: v0.5.0에서는 승인이 텔레그램에서 안 되고 오피스 화면(PIN 잠금 뒤)에서 해야 했다 — v0.5.1에서 버튼이 생겼다. 브릿지가 꺼져 있으면 일은 대기열에만 쌓인다. 답장 보내기가 실패해도 웹훅은 200을 돌려준다(500이면 Telegram이 같은 업데이트를 다시 보내 목표가 두 번 만들어진다). 설정 방법은 `docs/TELEGRAM.md`.

## v0.4.0 — NND 좋은 점 흡수 + 일 세분화·토큰 절약 (브랜치 `claude-nnd-port`, PR 미머지)
- **살아 있는 사무실**: 숨쉬기·타이핑 점 3개·완료 축하 통통 튐 강화, 한가할 때 라운지·커피·칠판 순찰을 더 자주, 시간대별 창문 햇살, 이름표 겹침 수정. 기존 `office3d.js`를 확장했고 글 목록(`renderStaff`)은 그대로 둔다.
- **워크플로 지도**: 진행표를 표/지도 토글로 — 기획→개발→검수→기록→대표석 노드, 움직이는 카드, 코드 타이핑 미니 창. 표가 기본값이고 행 클릭 선택은 그대로.
- **스케치판** (`/sketch.html`): 펜·형광펜·손글씨 메모·화살표·지우개·폰 틀 도장, 점종이 + 손그림 테두리, 되돌리기/다시, PNG 받기, settings 키 `sketch:<id>`로 저장/불러오기(스키마 변경 없음), [💡 아이디어로 저장]은 칠판 `pinIdea` 패턴.
- **AI가 그려주기**: 아이디어 글만으로 마인드맵을 결정적으로 계획하고 Vivus식 선 그리기로 재생(▶/⏸/↺/1x·2x/구간 점프, 움직임 줄이기면 정적 완성본). 토큰 추가 소모 없음. 아이디어 카드와 스케치판에서 버튼으로 연다.
- **대표 브리핑** (`/briefing.html`): 단계 띠(스케치→기획·개발 미리보기→핵심 3줄), Before↔After(밑그림 vs 결과), 샌드박스 iframe 미리보기, 오늘 스탠드업 회의록, 좋아요/다시/거절/보류 버튼. 대표석 보고서에서도 [📣 브리핑으로 보기]로 연다.
- **구체적 토론 스레드**: 소통방 한 판이 하나의 스레드(질문→논의→다듬기→결정). 프롬프트가 선택지(누가·무엇을·언제까지)와 결정을 요구하고, **결정된 일만 목표 후보**로 표시한다. 화면은 스레드 카드 + 단계 칩으로 묶어 보여준다.
- **완료 전 검증 + 3줄 메모**: 카드가 검수→완료로 가기 전 7가지(완료 조건·산출물·테스트·검수·브랜치·민감 경로·실제 기록)를 확인하고, 치명 실패면 done이 아니라 개발로 되돌린다. 완료되면 "한 일/남은 일/주의할 점" 3줄 메모를 인계 메모에 남긴다.
- **GitHub 이슈 등록**: `POST /api/github/issues` — 토큰은 서버 Secret `GITHUB_TOKEN`으로만 받고 응답·로그에 남기지 않는다. 같은 제목이면 기존 이슈를 돌려준다. 카드·아이디어에 [📋 이슈로 등록] 버튼. PIN 잠금 뒤에서 대표가 직접 누르므로 승인 자체가 버튼에 들어 있다.
- **AI 연결 재연결**: 설정에 제공자별 정직한 상태(실연결 vs 연결 대기 — 배선 안 된 건 절대 "연결됨"이 아님) + [↻ 재연결] + [🔄 전체 재연결]. claude-cli는 브릿지 확인 시각으로 실연결을 가리고, 실패하면 30초 쿨다운.
- **일 세분화·토큰 절약**: 기획은 파일 2개 이하·최대 12장의 작은 카드로 자동 쪼개고, 2번째 실패면 모델 올리기 전에 카드를 먼저 쪼갠다. 카드마다 [✂️ 작게 쪼개기] 버튼. 상단에 토큰 미터(전체·이 목표·카드당 평균·오늘 수다)를 작게 보여준다.
- **NND 흔적 정리**: 기본 서버 주소를 확인된 클로드 오피스 배포 주소 `https://claude-office.seacat.workers.dev`로 바꾸고(설정에서 바꿀 수 있음), "NND 오피스" 표기·`nnd-settings-v1`·`nnd-lab-saves-v1`·"NND Lab 앱"을 클로드 오피스 표기로 바꿨다. NND 직원 이름·브랜딩은 가져오지 않았다.
- **안 가져온 것**: NND 9단계 엔진 + 실제 GitHub PR 파이프라인(너무 깊게 엮임), 폰 Termux 터미널(구름 서버 필요), 인턴 성장 시스템(엔진 종속).

## v0.2 — 대표석·매뉴얼·소통방
- **대표석 보고서**: 끝난 일은 "무엇이 달라졌나 · 직접 확인하는 법 · 매뉴얼 지켰나"로 올라오고 [좋아요]/[다시]/[거절]을 누릅니다. 기록 담당이 걸어와서 보고서를 건넵니다.
- **매뉴얼 3층**: ① 안전 규칙(고정) ② 전사 매뉴얼 ③ 직원별 매뉴얼. [다시]의 이유는 비서가 한 줄 규칙으로 바꿔 넣고(haiku), 같은 말이 또 나오면 ★, 부딪히면 대표가 고릅니다. 매뉴얼은 일을 맡길 때(claim) 붙습니다. [정리하기]는 합치기·지우기를 제안하고, 7일 넘게 안 고치고 8줄 이상이면 알려 줍니다.
- **첫 면접**: 비서가 쓰는 사람·절대 안 되는 것·말투를 묻고 팀을 제안합니다(아이용 앱이면 아이 안전 검수 규칙). 토큰 0.
- **소통방**: 아래 '직원 소통방' 참고. "앞으로 ~해" 는 수다 대신 비서가 매뉴얼로 정리합니다.

## 직원 소통방

- 대표가 한마디 하거나 [직원끼리 수다]를 누를 때만 직원들이 한 판 이야기합니다. 한 판 = 가벼운 모델(haiku) 1번 호출, 도구 없음, 최근 대화 12줄만 읽음.
- 혼자 끝없이 떠들지 않습니다. 하루(한국 시간) 수다 토큰 15만을 넘으면 쉬고, 화면에 오늘 쓴 양이 보입니다.
- 좋은 아이디어는 [💡 목표로]를 눌러 목표 입력칸에 옮긴 뒤 맡기면, 그때부터는 기획→승인→카드 흐름을 그대로 탑니다.

## 보안 기본값
- **처음부터 잠김.** PIN 이 없으면 화면도 API 도 열리지 않고, PIN 을 처음 정하려면 워커 Secret `SETUP_KEY` 를 알아야 합니다. PIN 은 숫자 6~12자리, 5번 틀리면 15분 잠금.
- 브릿지 전용 주소는 `BRIDGE_TOKEN`(24자 이상)이 있어야 합니다.
- 서버는 브릿지에 **명령어나 경로를 보내지 않습니다.** 저장소는 짧은 이름만 보내고, 실제 경로는 맥의 `OFFICE_REPOS` 에만 있습니다.
- 테스트 명령은 맥의 `OFFICE_TEST_CMD` 하나뿐이고 `OFFICE_ALLOW_SHELL=1` 일 때만 돕니다(기본 꺼짐).
- 개발 직원은 Read/Edit/Write/Glob/Grep 만, Bash 는 금지. 작업은 git worktree 의 `office/<목표id>` 브랜치에서만.
- CORS 헤더 없음, 다른 출처의 쓰기 요청 거부, CSP·`noindex`.

## 설치 (처음 한 번)

```bash
npm install
npx wrangler login
npx wrangler d1 create claude-office          # 나온 database_id 를 wrangler.toml 에 넣기
npm run db:init
npx wrangler secret put SETUP_KEY             # 16자 이상 아무 문자열 (PIN 처음 정할 때 한 번 씀)
npx wrangler secret put BRIDGE_TOKEN          # 24자 이상 무작위 문자열 (맥 브릿지와 같은 값)
npx wrangler secret put GITHUB_TOKEN          # GitHub 이슈 등록용 (선택, issues: 쓰기 권한 필요)
npx wrangler secret put TELEGRAM_BOT_TOKEN     # 텔레그램 봇 연결용 (선택, docs/TELEGRAM.md 참고)
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET  # 텔레그램 웹훅 비밀 24자 이상 (선택)
npx wrangler secret put TELEGRAM_ALLOWED_CHAT_ID # 텔레그램 대표 채팅 id (선택)
npm run deploy                                # 테스트 통과해야 배포됨
```

배포한 주소로 들어가 설정 키 + 새 PIN 을 입력하면 끝입니다.

## 맥 브릿지 실행

```bash
OFFICE_URL=https://claude-office.<계정>.workers.dev \
OFFICE_BRIDGE_TOKEN=<BRIDGE_TOKEN 과 같은 값> \
OFFICE_REPOS="clover=/Users/<나>/clover,nnd=/Users/<나>/NND-s-office" \
npm run bridge
# 테스트까지 돌리려면 OFFICE_ALLOW_SHELL=1 OFFICE_TEST_CMD="npm test" 추가
```

## 로컬에서 시험

```bash
printf 'SETUP_KEY=local-setup-key-1234567\nBRIDGE_TOKEN=local-bridge-token-abcdefghijklmnop\n' > .dev.vars
npx wrangler d1 execute claude-office --local --file worker/schema.sql
npx wrangler dev --local
```

## 정직한 한계
- 일을 쪼갠다고 토큰이 무조건 줄지는 않습니다. Claude Code 를 새로 부를 때마다 고정 시작 비용이 있어 너무 잘게 쪼개면 더 씁니다. 그래서 장부로 실제 숫자를 봅니다.
- 화면은 2.5초마다 새로 받아 그립니다(실시간 푸시 아님).
- 카드는 한 번에 하나씩 순서대로 처리합니다. 소통방·매뉴얼 정리 같은 사무실 일은 목표 일과 겹치지 않게 큐에 들어가지만, 브릿지가 한 번에 한 일만 가져가므로 진짜 병렬은 아닙니다.
- 클라우드 환경에 `claude` CLI 가 없어 실제 CLI 호출은 아직 맥에서 확인하지 않았습니다.
- 살아 있는 사무실 움직임은 실제 화면에서 눈으로 확인해야 합니다(정적 미리보기만으로는 걷기·타이핑·축하가 제대로 보이는지 알 수 없습니다).
- GitHub 이슈 등록의 실제 `issues:write` 권한은 머지 뒤 버튼을 직접 눌러봐야 확인됩니다.

## 파일
- `worker/index.js` 라우터·잠금·보안 헤더 · `worker/store-d1.js` D1 저장 · `worker/schema.sql`
- `lib/manual.js` 매뉴얼 3층·★·충돌·정리 · `lib/orchestrator.js` 흐름 상태 기계 · `lib/roles.js` 조직도·한도 · `lib/prompts.js` 역할 지시문 · `lib/auth.js` PIN·세션
- `lib/verify.js` 완료 전 7가지 검증 · `lib/progress.js` 3줄 인수인계 · `lib/threads.js` 토론 스레드 · `lib/decompose.js` 일 세분화 · `lib/token-meter.js` 토큰 미터 · `lib/github-issues.js` 이슈 등록 · `lib/sketch-store.js` 스케치 저장
- `bridge/office-bridge.mjs` 맥 브릿지
- `public/` 화면 (`office3d.js` 입체 사무실·직원 · `app.js` 대표석·소통방·매뉴얼·회사 탭 · `flowmap.js` 워크플로 지도 · `sketch.js`·`sketch.html` 스케치판 · `ai-draw.js` AI 그리기 · `briefing.js`·`briefing.html` 대표 브리핑 · `threads.js` 스레드 묶음)
- `test/` `npm test`
