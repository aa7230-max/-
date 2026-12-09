# 클로드 오피스 — 이 저장소에서 일하는 AI 규칙

- `main` 에 직접 push 하지 않는다. 브랜치 → PR. PR 전에 `npm test` 통과.
- 유료 API 키(ANTHROPIC_API_KEY 등)를 쓰는 코드를 넣지 않는다. Claude 는 맥의 Claude Code CLI(구독)로만 부른다.
- 보안 기본값을 약하게 바꾸지 않는다: 잠금 기본 켜짐(SETUP_KEY 없이는 PIN 설정 불가), 브릿지 명령 실행 기본 꺼짐, 서버가 명령어·경로를 브릿지에 보내지 않음, CORS 헤더 없음, CSP.
- 비밀 값(SETUP_KEY, BRIDGE_TOKEN, PIN)을 코드·로그·PR 에 쓰지 않는다.
- 배포(`npm run deploy`)는 대표(승룡님) 승인 뒤에만.
- 작업이 끝나면 `docs/HANDOFF.md` 의 "최근 기록" 맨 위에 날짜와 함께 한 일 / 남은 일 / 확인 방법을 적는다.
