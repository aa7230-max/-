# 인계 기록

## 최근 기록

### 2026-12-12 — v0.5.0 텔레그램으로 오피스 부르기 (Muse, 브랜치 `claude-telegram`, PR 미머지)
- 한 일: `lib/telegram.js` 신규 + `POST /api/telegram/webhook` (PIN 잠금·브릿지 주소와 같은 자리, 잠금 전에 처리). 일반 메시지가 오피스 명령 입력과 같은 모양으로 목표가 된다(createGoal: 제목 + 저장소 짧은 이름). `[저장소]` 앞머리로 저장소를 정하거나, 없으면 최근 목표의 저장소, 둘 다 없으면 저장소를 물어보고 목표를 만들지 않는다. `/start`·`/help` 도움말, `/status` 최근 일 한 줄(제목·저장소·상태, 승인 대기는 화면 승인 안내). 답장은 Telegram Bot API sendMessage.
- 보안: 웹훅 비밀 `X-Telegram-Bot-Api-Secret-Token` ↔ 워커 Secret `TELEGRAM_WEBHOOK_SECRET` timing-safe 비교, 없거나 틀리면 401 fail closed. 봇 토큰은 워커 Secret `TELEGRAM_BOT_TOKEN`으로만 받고 응답·로그에 남기지 않으며, 없으면 500 fail closed로 답장 시도 없음. 대표 한 명만 — 워커 Secret `TELEGRAM_ALLOWED_CHAT_ID` 채팅만 받고 비어 있으면 전부 거부, 다른 채팅·그룹은 조용히 무시(200). 속도 제한 채팅당 60초 20개(settings 키 `telegram:rl:<chatId>`, 스키마 변경 없음). 답장 보내기 실패에도 웹훅은 200(500이면 Telegram 재시도로 목표가 두 번 만들어진다).
- 설정: `docs/TELEGRAM.md` — 봇 만들기, getUpdates로 채팅 id 확인, Secret 3개 등록, setWebhook curl, getWebhookInfo 확인, 끊는 법까지. 봇 토큰은 어디에도 적지 않았다.
- 안 넣은 것: 텔레그램에서 승인·거절 버튼(인라인 키보드) — PIN 잠금 없는 채팅에서 승인하면 안 되므로 일부러 제외.
- 확인: `npm test` 129개 중 128개 통과, 1개 스킵(D1 테스트, 기준과 동일). 새로 추가한 테스트 `test/telegram.test.mjs` 14개(올바른 업데이트·저장소 기본값·저장소 없음·비밀 틀림·비밀 없음·토큰 없음·허용 채팅 없음·남의 채팅 무시·/start·/status·메시지 아닌 업데이트·GET 405·속도 제한·PIN 잠금 우회). `node --check` 전체 JS 통과.
- 남은 일 / 정직한 한계:
  - 머지·배포 뒤 실제 텔레그램 메시지로 끝까지 확인해야 한다 (웹훅 수신 → 목표 생성 → 답장). Secret 3개 등록 + setWebhook은 대표가 직접 해야 한다.
  - 승인은 텔레그램에서 못 하고 오피스 화면에서 해야 한다. 브릿지가 꺼져 있으면 일은 대기열에만 쌓인다.

### 2026-12-12 — v0.4.0 NND 좋은 점 흡수 + 일 세분화·토큰 절약 (Muse, 브랜치 `claude-nnd-port`, PR 미머지)
- 소스: NND 오피스 v3.0.0(main, ae966257) — `public/ai-draw.js`·`public/sketch.js`·`public/briefing.js`·`lib/verify.js`·`lib/progress.js`의 핵심을 가져와 클로드 오피스 모델·직원·브랜딩에 맞게 고쳤다. `office-scene.js`는 통째로 복사하지 않고 움직임 아이디어만 `office3d.js`에 확장했다. NND 직원 이름(Pickle·Claude·GPT·Gemini·구름)·브랜딩은 가져오지 않았다.
- 한 일 (10개 + 세분화 추가):
  1. 살아 있는 사무실 — `office3d.js` 확장: 숨쉬기 진폭↑, 일하는 직원 머리 위 타이핑 점 3개, 완료 축하 통통 튐↑, 한가할 때 순찰 확률↑(책상 대기 45%→25%), 시간대별 창문 햇살, 이름표 번갈아 어긋나게.
  2. 워크플로 지도 — `public/flowmap.js` 신규: 기획→개발→검수→기록→대표석 SVG 지도 + 움직이는 카드 + 코드 타이핑 미니 창. 진행표에 표/지도 토글, 표가 기본값·대체 수단.
  3. 스케치판 — `public/sketch.html`·`sketch.js` 신규: 펜·형광펜·손글씨 메모·화살표·지우개·폰 틀 도장, 되돌리기/다시, PNG 받기, settings 키 `sketch:<id>` 저장/불러오기(스키마 변경 없음), [💡 아이디어로 저장]은 칠판 패턴.
  4. AI 그리기 — `public/ai-draw.js`: 결정적 planMindMap(0토큰) + Vivus식 재생(▶/⏸/↺/1x·2x/구간 점프, 움직임 줄이기면 정적 완성본). 아이디어 카드·스케치판에서 연다.
  5. 대표 브리핑 — `public/briefing.html`·`briefing.js`: 단계 띠·Before↔After·샌드박스 iframe 미리보기·오늘 스탠드업 회의록·좋아요/다시/거절/보류. 대표석 보고서에 [📣 브리핑으로 보기] 링크.
  6. 토론 스레드 — `lib/chat.js`·`lib/threads.js`·`public/threads.js`: 한 판 = 하나의 스레드(질문→논의→다듬기→결정), 프롬프트가 선택지(누가·무엇을·언제까지)와 결정을 요구. 결정된 일만 목표 후보로 표시. 스레드 기록은 settings 키 `threads`(chat 표 스키마 변경 없음).
  7. 검증 + 3줄 메모 — `lib/verify.js`·`lib/progress.js`: 검수→완료 전 7가지 체크, 치명 실패면 개발로 되돌림. 완료되면 "한 일/남은 일/주의할 점" 메모를 인계 메모에 남김.
  8. GitHub 이슈 — `lib/github-issues.js` + `POST /api/github/issues`: 토큰은 Secret `GITHUB_TOKEN`으로만, 중복 제목이면 기존 이슈 반환, 기본 저장소 `aa7230-max/-`. 카드·아이디어에 [📋 이슈로 등록] 버튼. PIN 잠금 뒤 대표가 직접 눌러서 승인 자체가 버튼에 있음.
  9. AI 연결 재연결 — `lib/providers.js`: 정직한 상태(실연결 vs 연결 대기), [↻ 재연결]·[🔄 전체 재연결], 실패 시 30초 쿨다운.
  10. 세분화·효율·토큰 절약 — `lib/decompose.js`·`lib/token-meter.js`: 기획은 파일 2개 이하·최대 12장의 작은 카드로 자동 쪼개기, 2번째 실패면 모델 올리기 전에 카드 먼저 쪼개기, 카드 [✂️ 작게 쪼개기] 버튼, 상단 토큰 미터(전체·이 목표·카드당 평균·오늘 수다). `lib/roles.js` LIMITS: maxCards 8→12, maxFilesPerCard 4→2.
  - NND 흔적 정리: 기본 서버 주소를 확인된 클로드 오피스 배포 주소 `https://claude-office.seacat.workers.dev`로 바꿈(설정에서 변경 가능). "NND 오피스" 표기·`nnd-settings-v1`·`nnd-lab-saves-v1`·"NND Lab 앱"을 클로드 오피스 표기로 교체. 아래 오래된 기록에 남아 있는 `https://nnd-office.seacat.workers.dev` 기본값 언급은 당시 기록 그대로 두고, 현재 기본값은 이 항목이 정정한다.
  - 안 가져온 것: NND 9단계 엔진 + 실제 GitHub PR 파이프라인(깊게 엮임), 폰 Termux 터미널(구름 서버 필요), 인턴 성장 시스템(엔진 종속).
- 확인: `npm test` 115개 중 114개 통과, 1개 스킵(D1 테스트, 이 환경에 miniflare 미설치로 기준과 동일하게 스킵). 새로 추가한 테스트: `test/verify-progress.test.mjs`·`test/threads.test.mjs`·`test/decompose.test.mjs`·`test/ported.test.mjs`·`test/routes-ported.test.mjs`. `node --check` 전체 JS 통과. 워커 진입점 import 확인. 미리보기: `~/workspace/claude-office-preview/` 6개 화면(HTML + PNG).
- 남은 일 / 정직한 한계:
  - 실제 화면에서 살아 있는 움직임(걷기·타이핑·축하)을 눈으로 확인해야 한다 — 정적 미리보기만으로는 안 된다.
  - GitHub 이슈 `issues:write` 권한은 머지 뒤 버튼을 직접 눌러봐야 확인된다. `npx wrangler secret put GITHUB_TOKEN`으로 토큰을 먼저 넣어 둘 것.
  - wrangler dry-run 번들 성공: `wrangler deploy --dry-run` — assets 15개 파일, 121 KiB, D1·ASSETS 바인딩 확인.
  - 병렬: 브릿지가 한 번에 한 일만 가져가므로 진짜 병렬은 아니다. 소통방·매뉴얼 정리 일은 목표 일과 겹치지 않게 큐에 들어간다.
  - 배포는 대표 승인 뒤에만 (PR은 머지하지 않음).

### 2026-12-10 00시 50분 — 맥 버전 장점 합치기 (대표 결정: 클라우드 버전 기준) (클로드)
- 맥 세션이 따로 만든 버전(맥에만 있는 e806e87·56e775d, push 안 됨)에서 좋은 점만 다시 구현: 📡 직원별 "지금 누가 뭐 하나" 표(1초마다, 생각 % 막대·흐른 시간), 🧠 주제 넣고 여는 회의(`POST /api/chat/meeting`), 소통방 말 📌 칠판 붙이기(`POST /api/ideas`), 업데이트 모드 중 브릿지에 새 일 안 줌(`POST /api/hold`, 2시간 뒤 저절로 풀림), [지금 동기화] 때 브릿지가 2분 넘게 안 보이면 잡힌 일 다시 줄 세우기(`POST /api/sync`).
- 확인: `npm test` 38개 통과, 미리보기 캡처.

### 2026-12-10 00시 40분 — 왼쪽 위 동기화·업데이트 모드 (클로드)
- 한 일: 헤더 왼쪽 위 [🔄 동기화] 버튼과 창. 상태(정상·느림·끊김·새 버전·업데이트 중), 마지막 동기화·응답 시간·화면/서버 버전 표시. [지금 동기화], [화면 새로 받기], [새 버전 적용].
  - 자동: 응답 3초 넘거나 실패하면 받는 간격 2.5초 → 10초로 늦춤, 돌아오면 원래대로. 요청마다 8~10초 시간 제한.
  - 업데이트 모드: 입력·버튼 잠금, 5초마다 `GET /api/version`(잠금 없이 버전만) 확인 → 버전이 바뀌거나 끊겼던 서버가 돌아오면 자동 새로고침 후 모드 해제.
  - 버전은 `lib/version.js` 와 `public/app.js` 의 APP_VERSION 두 곳. 배포할 때 함께 올릴 것(테스트가 같은지 확인).
- 확인: `npm test` 36개 통과, 미리보기에서 창·업데이트 모드 캡처.

### 2026-12-10 01시 — v0.3 살아 있는 사무실: 아이디어 회의·칠판·실시간 진행표·생각 %·걷는 직원 (클로드)
- 왜: 대표 "직원들이 대답이 없고, 어디서 어디로 진행되는지 안 보인다". 대답이 없던 진짜 까닭은 맥 브릿지가 안 켜져 있던 것(코드 문제 아님).
- 한 일:
  - 자동 아이디어 회의(`lib/chat.js` maybeAutoChat): 브릿지가 할 일 없이 들를 때만, 한국 시간 8시~자정, 다른 일이 없을 때, 마지막 말에서 20분 지나면 haiku 한 판. 하루 15만 토큰 상한 그대로. 소통방의 [20분마다 아이디어 회의] 체크로 끔/켬(`POST /api/chat/auto`).
  - 한 판에 직원 3~5명. 답에 `idea` 가 있으면 chat 표에 author `idea:<직원>` 로 저장 → 아이디어 보드 + 사무실 왼쪽 벽 칠판. 같은 문장은 두 번 안 붙음. 스키마 변경 없음.
  - 화면은 한 판의 말을 3~6초 간격으로 하나씩 보여 주고 "○○ 입력 중…" 표시. 브릿지 꺼짐이면 소통방·사무실에 빨간 안내.
  - 실시간 진행표(`lib/pipeline.js`): 기획→승인→개발→시험→검수→보고서→대표 확인→완료, 지금 카드, 누가 무엇을, 진척 %. 행 누르면 그 목표 선택.
  - 생각 %: 일을 잡은 뒤 지난 시간 ÷ 일 종류별 보통 시간(최대 95%, 추정이라고 표시).
  - 직원이 걸어 다님: 일이 있으면 책상, 회의 중이면 회의 테이블 의자, 한가하면 커피·정수기·칠판·빈백·책장·창가로. 한가한 직원은 0토큰 혼잣말. 동작 줄이기 설정이면 걷지 않음.
  - 고침: 대표 말이 이미 한 판에 들어갔는데 같은 밀리초 문제로 한 판이 더 도는 경우 막음.
- 확인: `npm test` 35개 통과. 메모리 저장소 미리보기 + 가짜 브릿지로 회의 모임 → 차례로 말하기 → 칠판·보드 반영 캡처, 콘솔 오류 없음.
- 남은 일: 배포(대표 승인 뒤), 맥 브릿지 재시작(새 프롬프트 반영), 실제 Claude 답에 idea 가 잘 나오는지 보기.

### 2026-12-10 — 두 버전 합치기: MVP+소통방+입체 사무실 기준에 v0.2 얹기 (클로드)
- 한 일: 같은 MVP에서 갈라진 두 버전을 합침(대표 결정: 소통방·입체 사무실 쪽 기준). v0.2의 대표석 보고서(좋아요/다시/거절), 매뉴얼 3층·정리, 모델 올리기 전 허락, 첫 인터뷰, 회사 탭은 그대로. 휴게실(직원 1명·하루 20번)과 아이디어 카드는 빼고 **직원 소통방**(한 판 = haiku 1번, 하루 15만 토큰)으로 바꿈. "앞으로 ~"는 소통방에서도 비서 매뉴얼 정리로 감. 비서 알림도 소통방(chat 표)에 남음. 사무실 그림은 `office3d.js` 하나로(비서 하나 책상·대표석·보고서 날아가기·허락 말풍선 추가, `OfficeScene` 사용법 유지), `office-scene.js` 삭제.
- 확인: `npm test` 32개 통과. 로컬 `wrangler dev` + 가짜 브릿지로 인터뷰 → 소통방 대화 → "앞으로 ~" 매뉴얼 흐름 캡처(데스크톱·모바일, 콘솔 오류 없음).
- 남은 일: 맥에서 실제 `claude` CLI 로 돌려 보기. 저장소에 main 이 없어 PR 기준 브랜치 정하기. 배포는 승인 뒤.

### 2026-12-09 — v0.2 대표석·매뉴얼·휴게실·입체 사무실 (클로드)
- 한 일: 대표석 보고서(좋아요/다시/거절), [다시] 이유 → 매뉴얼 한 줄(★·충돌·정리), 매뉴얼 3층과 매뉴얼 탭, 모델 올리기 전 대표 허락, 첫 면접 → 팀 제안, 휴게실 수다(하루 20번)·아이디어 카드, 2.5D 사무실 캔버스(눈 깜빡임·걷기·보고서 배달·잡담 말풍선, 동작 줄이기 설정 존중).
- 확인 방법: `npm test` 29개 통과. `wrangler dev` + 가짜 브릿지로 면접 → 목표 → 기획 승인 → 개발·검수 → 보고서 → [다시] → 매뉴얼 반영 → 휴게실 대화까지 화면 캡처로 확인(데스크톱·모바일).
- 남은 일: 맥에서 실제 `claude` CLI 로 돌려 보기(옵션 이름 확인), 배포(승인 대기), 실사용 토큰 비교, 직원 동시 작업.

### 2026-12-09 — MVP 첫 버전 (클로드)
- 한 일: 웹(Cloudflare Workers + D1) + 맥 브릿지(Claude Code CLI) 구조, 잠금(기본 켜짐), 카드 쪼개기 → 승인 → 개발·시험·검수·기록 흐름, 토큰 장부·카드 예산, 사무실 화면·칸반·인계 메모.
- 확인: `npm test` 20개 통과(메모리 저장소 + 실제 D1(Miniflare) + 워커 라우트 + 브릿지). `wrangler dev` 로 화면을 띄워 PIN 설정 → 목표 → 가짜 브릿지로 기획·개발·시험까지 돌려 확인.
- 아직 안 한 것: 맥에서 실제 `claude` CLI 로 돌려 보기(클라우드 환경에는 CLI 가 없음). 특히 `--allowedTools` `--disallowedTools` `--permission-mode` `--append-system-prompt` 옵션이 설치된 버전에서 그대로 먹는지 확인 필요. Cloudflare 배포는 하지 않음(승인 대기).
- 남은 일: 실제 작은 일로 "한 번에 통째로" 대 "카드로 쪼개서" 토큰 비교, 파일 요약 캐시, 여러 직원 동시 작업, 브랜치 push·PR 버튼.

### 2026-12-10 — 백엔드 개선: JSON 파싱 강화·간결 MD 서류·발행·토큰 예산·설정 API (백엔드 담당)
- 한 일 (버전 0.3.0 유지, 커밋·푸시 안 함 — 워킹트리 변경만):
  - `lib/prompts.js`: `extractJson()` 강화 — ```json 울타리 제거, 문자열·이스케이프를 고려한 중괄호 균형 스캔으로 JSON 범위 찾기, trailing comma(`, }`/` , ]`) 복구, 실패 시 원인을 담은 에러("JSON 파싱 실패: …"). `extractJsonSafe()` 래퍼 추가(성공 `{ok:true,value}` / 실패 `{ok:false,error}`, 던지지 않음). SYSTEM 프롬프트 plan/record/review에 간결 지시 추가 — plan: 긴 문장 금지, note 1~2문장; review: 장황한 설명 금지; record: "답은 간결한 MD만, 표·箇条書き·짧은 문장 위주, 장황한 문장 금지, summary 500자 이내".
  - `lib/docs-md.js` (신규): 간결 MD 템플릿 — `planSummaryMd`(기획 요약), `devHandoverMd`(개발 인계 메모), `testResultMd`(시험 결과), `reviewVerdictMd`(검수 판정), `ceoReportMd`(대표석 보고서: 표 한 장 + 결정 사항 3줄 이내, 전체 500자 상한), `handoverDocMd`(파일 목록 + 변경점 + 남은 일만), `meetingNotesMd`(회의록). 길이 상한은 `capText()`로 코드에서 강제(초과 시 자르고 "…(이하 생략)"). 브릿지 plan 결과에 `summary_md`, dev 결과에 `handover_md`, record 결과에 `report_md`를 함께 붙인다(0토큰, 모델을 부르지 않음). record 결과 필드도 브릿지에서 상한을 강제한다(summary 500자, changed 800자, how_to_check 1200자, manual_ok 400자).
  - `bridge/office-bridge.mjs`: dev 단계에서 Claude 실패(isError) 시 git add/commit을 하지 않고 실패를 그대로 반환(성공 시에만 커밋). plan/review/chat/lesson/tidy에서 JSON 파싱 실패 시 크래시가 아니라 `{ok:false, error:"JSON 파싱 실패: …", usage}` 구조화된 실패 반환. publish 일 처리 추가: worktree 브랜치 `office/<goal>`를 `git push -u origin` 하고 PR 생성 URL `https://github.com/aa7230-max/-/pull/new/office/<goal>`을 결과로 반환. gh CLI는 쓰지 않음(push + 링크까지만).
  - `worker/index.js`: `POST /api/goals/:id/publish` 라우트 — 대표석에서 발행하면 publish 일을 줄 세우고 브릿지가 push한다. 설정 API: `GET /api/settings` → `{base_url, links:[{id,title,url}]}`, `POST /api/settings`(로그인 세션 인증 필요)로 저장. URL 검증: `https?://` 또는 `/`로 시작하는 상대경로만 허용(`//`·`javascript:` 등 거부). 기본값: base_url `https://nnd-office.seacat.workers.dev`, links [NND 오피스 `/`, 쇼케이스 `/showcase.html`, 시뮬레이션실 `/lab.html`, GitHub 저장소 `https://github.com/aa7230-max/-`, 개인 쇼케이스 `https://muse.ai/s/...`]. `/api/state` 응답에 `settings:{base_url,links}` 포함. 상대 URL은 base_url 기준으로 동작한다(화면에서 `new URL(url, base_url)`로 합친다). 영속화는 기존 settings KV 키(`settings`)에 JSON으로 저장 — settings 표가 이미 있어 `store-memory.js`·`store-d1.js`·`schema.sql` 변경 불필요.
  - 토큰 예산 일원화(cache_read 포함): `lib/store-memory.js`의 BILLABLE을 `input+output+cache_write+cache_read`로, `worker/store-d1.js`의 `cardTokens`·`kindTokensSince` 합계 쿼리를 `SUM(input_tokens+output_tokens+cache_write+cache_read)`로 맞춤. 장부 표시 문구와 `public/app.js`의 `cardSpent`는 건드리지 않음(UI 담당). `test/d1.test.mjs`의 cardTokens 기대값 600 → 9600으로 수정(개발 500+50+9000 + 검수 50).
- 확인: `node --test test/*.test.mjs` — 57개 중 56개 통과, 1개 스킵(D1 테스트, 이 환경에 miniflare 미설치로 기준과 동일하게 스킵 — D1 쪽 cache_read 쿼리 변경은 실제 D1 실행으로 검증되지 않음). 새로 추가한 테스트: `test/prompts.test.mjs`(울타리·균형 스캔·trailing comma·Safe 래퍼·프롬프트 문구), `test/docs-md.test.mjs`(500자 상한·표·결정 3줄), `test/settings.test.mjs`(기본값·URL 검증·state 포함·publish 라우트), `test/bridge.test.mjs`(dev 실패 시 커밋 금지·성공 시 커밋·JSON 파싱 실패 구조화·publish push+PR URL·cache_read 예산).
- 수동 발행 명령 (gh CLI 없이, 맥에서 브릿지 worktree 기준):
  ```
  cd <worktree 경로: ~/.claude-office-worktrees/<repo>-<goalId> 또는 저장소>
  git push -u origin office/<goalId>
  # PR 만들기: https://github.com/aa7230-max/-/pull/new/office/<goalId> 를 브라우저에서 연다
  ```
  주의: 원격(remote origin)이 `https://github.com/aa7230-max/-` 저장소를 가리켜야 한다. 브릿지 publish 일은 이 push까지만 하고 PR 생성은 사람이 링크에서 누른다.
- 남은 일: D1이 있는 환경에서 `test/d1.test.mjs`를 실제로 돌려 cache_read 포함 합계 확인, 대표석 화면에 발행 버튼·설정 링크 모음 연결(UI 담당), record `report_md`를 대표석 화면에 표시(UI 담당).

### 2026-12-10 — 에이전트식 운영·전달 보장·10가지 추가 개선 (Muse 직접)
- 한 일 (버전 0.3.0 유지, 커밋·푸시 안 함 — 로컬 `nnd-improvements` 브랜치):
  - 에이전트식 운영: `lib/autonomy.js` (신규, 스스로 할 일 vs 대표 승인 필요한 일 분류 + 프롬프트용 `AUTONOMY_TEXT`), `lib/providers.js` (신규, 제공자 등록부 — 오늘 배선된 것은 claude-cli 하나뿐, 나머지는 연결 대기; 무료 우선·유료 자동 전환 안 함), `lib/meeting.js` (신규, 데일리 스탠드업 — 안건은 파이프라인에서 모델 없이 모으고, 회의는 소통방 chat 한 판(haiku 1번), 회의록은 `meetingNotesMd`로 MD 자동 생성, 결정 사항은 아이디어 칠판에; 하루 1번, 오전 8~10시·한가할 때 자동 소집). 프롬프트 plan/dev/review/chat에 자율 규칙을 붙이고, chat에 스탠드업 안건·decisions(3줄 이내)를 넣었다. 워커 라우트 `POST /api/meeting/standup`, `GET /api/meeting/latest`, `/api/state`에 `standup` 포함. 설계 문서 `docs/AGENT-MODE.md`.
  - 결과물 전달 보장: `lib/delivery.js` (신규) — 기록 단계가 끝나면 전달 manifest(브랜치·확인 방법·요약·미리보기 주소)를 붙이고, 빠진 게 있으면 대표석에 "⚠️ 전달 빠짐"으로 알린다. `/api/state`에 `delivery` 포함, 대표석에 전달 박스 표시. 무거운 일 인계 `POST /api/goals/:id/handoff` — Pickle은 카드 한 장(`[Pickle 인계]`, opus)으로 바로 인계. **Claude Code는 오늘 저녁까지 토큰을 기다려야 해서 보류**: 인계하면 카드를 만들지 않고 저녁 복귀 후 할 일 목록(`handoff:deferred` 설정)에 적어 둔다. 대표석에 "Claude Code 인계 (오늘 저녁 이후)" 버튼을 두고 이유를 안내한다.
  - 토큰 절약 시스템화: `docs/TOKEN-RULES.md` — 단계별 출력 길이 상한표, 짧은 프롬프트·캐시 규칙, 폴링·자동 회의 상한, 작업 단위 작게 쪼개기. 화면 폴링은 할 일 없을 때 10초로 늦춘다 (`public/app.js` isIdle).
  - 10가지 추가 개선 (배포 화면 기준 + 로컬 코드 기준):
    1. 대기 원인 표시 — 보드 위에 대기·진행·완료 수 + 막힌 카드 최대 3건의 이유.
    2. 검수 대기 처리 — 검수 단계 카드에 [🔍 검수 다시 요청] (`POST /api/cards/:id/requeue-review`, 처리 중이면 거부).
    3. 대표 승인 1건 동선 — 다음 할 일 카드가 승인 대기를 최우선으로 올린다 (이미 있던 구조 확인·유지).
    4. 커넥터 승인 대기 — 설정 화면에 Notion·Airtable·Gmail 승인/거절 큐 (설정 API에 `connectors` 확장, 전체 교체 저장이라 links만 보내면 커넥터가 기본값으로 돌아가지 않게 `saveSettings`를 전체 객체로 바꿈).
    5. 시뮬레이션 수치 구분 — 진행표 위에 "오늘 현황 (실측 · 지금 기준)"을 실제 카드 수로만 표시. 생각 %는 "추정치" 문구를 유지.
    6. 모바일 가독성 — 720px 이하: 한 열 레이아웃, 탭 타깃 2.6rem 이상, 보드 한 열, 상단 바깥 링크 숨김.
    7. 알림/소리 설정 정리 — 설정 화면에 소리·브라우저 알림·조용한 시간(기본 22:00-07:00). 결과 도착 시 소리(WebAudio, 첫 클릭 이후에만)·브라우저 알림, 조용한 시간에는 소리만 쉰다.
    8. 프로젝트 전환 — 일 맡기기 폼에 프로젝트 8개 선택 (CLOVER→clover, GRUM HOME→grum-home, SWORD WORLD→Sward_world만 연결, 나머지 5개는 "저장소 미연결" 표시).
    9. 매뉴얼 접근성 — 매뉴얼 검색 입력(새로고침 뒤에도 유지) + 일 맡기기 폼에 매뉴얼 바로가기 버튼.
    10. 빈 상태 안내 — 카드가 없을 때 빈 박스 + 첫 작업 제안 3개(누르면 요청 칸에 채워짐).
  - 토큰 예산 표시 일원화 마무리: `public/app.js`의 `cardSpent`와 상단·목표별 토큰 합계에도 cache_read를 포함 (서버 BILLABLE과 같은 기준).
- 확인: `node --test test/*.test.mjs` — (아래 최종 실행 결과 참조). 새로 추가한 테스트: `test/autonomy.test.mjs`, `test/providers.test.mjs`, `test/meeting-delivery.test.mjs` (스탠드업 안건·하루 1번·회의록·결정 중복 방지·전달 manifest·Pickle 즉시 인계/Claude Code 보류).
- 남은 일 / 주의:
  - **배포된 앱과 로컬 코드가 다르다.** 배포판(NND · MULTI AI OFFICE, 하단 메뉴 9개, 직원 6명 Pickle/Claude/GPT/Gemini/AI Studio/구름, 프로젝트 8개, 스튜디오·AI 연결 화면)은 로컬 `aa7230-max/-` v0.3 코드(상단 탭 4개, 직원 7명 Muse 포함)와 다른 갈래다. 이번 개선은 로컬 코드 기준이며, 배포본에 반영하려면 배포 코드와의 동기화가 필요하다. 배포 코드베이스 위치는 미확인.
  - D1이 있는 환경에서 `test/d1.test.mjs`를 실제로 돌려 cache_read 포함 합계 확인 (이 환경은 miniflare 미설치로 스킵).
  - 맥에서 실제 `claude` CLI로 한 바퀴 돌려보기 (옵션 이름 확인) — 여전히 미검증.
  - 스탠드업 자동 소집은 브릿지가 켜져 있을 때만 일어난다. 브릿지가 꺼져 있으면 수동 [☀️ 스탠드업] 버튼으로 소집한다.
  - Claude Code 저녁 복귀 후 할 일: `handoff:deferred` 목록에 쌓인 인계(있으면)를 카드로 만들어 인계하고, 무거운 디테일 작업을 Claude Code에게 넘기는 흐름을 다시 켠다.
