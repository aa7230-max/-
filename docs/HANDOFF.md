# 인계 기록

## 최근 기록

### 2026-12-09 — MVP 첫 버전 (클로드)
- 한 일: 웹(Cloudflare Workers + D1) + 맥 브릿지(Claude Code CLI) 구조, 잠금(기본 켜짐), 카드 쪼개기 → 승인 → 개발·시험·검수·기록 흐름, 토큰 장부·카드 예산, 사무실 화면·칸반·인계 메모.
- 확인: `npm test` 20개 통과(메모리 저장소 + 실제 D1(Miniflare) + 워커 라우트 + 브릿지). `wrangler dev` 로 화면을 띄워 PIN 설정 → 목표 → 가짜 브릿지로 기획·개발·시험까지 돌려 확인.
- 아직 안 한 것: 맥에서 실제 `claude` CLI 로 돌려 보기(클라우드 환경에는 CLI 가 없음). 특히 `--allowedTools` `--disallowedTools` `--permission-mode` `--append-system-prompt` 옵션이 설치된 버전에서 그대로 먹는지 확인 필요. Cloudflare 배포는 하지 않음(승인 대기).
- 남은 일: 실제 작은 일로 "한 번에 통째로" 대 "카드로 쪼개서" 토큰 비교, 파일 요약 캐시, 여러 직원 동시 작업, 브랜치 push·PR 버튼.
