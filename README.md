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

목표 → 기획(카드 1~8장) → **대표 승인** → 카드마다 개발 → 시험 → 검수 → … → 기록 → 완료.
반려 2번이면 모델을 한 칸 올리고, 3번이면 멈춰서 대표를 기다립니다. 카드 토큰 예산을 넘어도 멈춥니다.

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
- 카드는 한 번에 하나씩 순서대로 처리합니다.
- 클라우드 환경에 `claude` CLI 가 없어 실제 CLI 호출은 아직 맥에서 확인하지 않았습니다.

## 파일
- `worker/index.js` 라우터·잠금·보안 헤더 · `worker/store-d1.js` D1 저장 · `worker/schema.sql`
- `lib/orchestrator.js` 흐름 상태 기계 · `lib/roles.js` 조직도·한도 · `lib/prompts.js` 역할 지시문 · `lib/auth.js` PIN·세션
- `bridge/office-bridge.mjs` 맥 브릿지
- `public/` 화면 (사무실 캔버스·칸반·메모·장부)
- `test/` `npm test`
