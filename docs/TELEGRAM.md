# 텔레그램으로 클로드 오피스 부르기

텔레그램 봇으로 오피스에 일을 맡기고 진행 상황을 확인할 수 있다. 봇은 대표 한 명의
채팅에서만 동작한다. **봇 토큰은 채팅·파일·PR 어디에도 적지 않는다.** 아래 명령은
머지·배포 뒤에 맥(또는 리눅스)에서 한 번만 실행한다.

## 0. 봇 만들기 (이미 만든 봇이 있으면 건너뛴다)

1. 텔레그램에서 **BotFather**를 찾아 `/newbot`을 보낸다.
2. 봇 이름과 아이디(끝에 `bot`)를 정한다.
3. BotFather가 주는 토큰을 안전한 곳에 따로 저장한다. 이 토큰은 비밀번호와 같다 —
   다른 사람에게 공유하지 않고, 깃·채팅 기록에 남기지 않는다.

## 1. 내 채팅 id 확인하기

봇을 만든 뒤, 그 봇 채팅에서 아무 말이나 한 번 보낸다(예: `/start`). 그 다음 맥에서:

```bash
BOT_TOKEN='BotFather가 준 토큰'
curl -s "https://api.telegram.org/bot${BOT_TOKEN}/getUpdates"
```

돌아온 JSON에서 `message.chat.id` 숫자를 찾는다. 개인 채팅이면 양수이다. 이 숫자가
아래 `TELEGRAM_ALLOWED_CHAT_ID`이다. (웹훅을 건 뒤에는 getUpdates가 비므로,
웹훅을 걸기 전에 확인한다.)

## 2. 워커 Secret 3개 등록하기

```bash
npx wrangler secret put TELEGRAM_BOT_TOKEN        # BotFather가 준 토큰
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET   # 24자 이상 무작위 문자열 (아래 setWebhook 때 같은 값)
npx wrangler secret put TELEGRAM_ALLOWED_CHAT_ID  # 1번에서 확인한 채팅 id 숫자
```

`TELEGRAM_WEBHOOK_SECRET`은 아무도 모르는 긴 문자열이면 된다. 예:

```bash
python3 -c "import secrets; print(secrets.token_urlsafe(24))"
```

## 3. 웹훅 걸기

```bash
BOT_TOKEN='BotFather가 준 토큰'
WEBHOOK_SECRET='2번에서 등록한 TELEGRAM_WEBHOOK_SECRET과 같은 값'
curl -s -X POST "https://api.telegram.org/bot${BOT_TOKEN}/setWebhook" \
  -H 'content-type: application/json' \
  -d "{\"url\": \"https://claude-office.seacat.workers.dev/api/telegram/webhook\", \"secret_token\": \"${WEBHOOK_SECRET}\"}"
```

`{"ok":true, ...}`가 나오면 끝이다. 확인:

```bash
curl -s "https://api.telegram.org/bot${BOT_TOKEN}/getWebhookInfo"
```

`url`이 위 웹훅 주소이고 `pending_update_count`가 0이면 정상이다.

## 쓰는 법

- 그냥 보내기: 일을 맡긴다. 예) `버튼 색을 파랗게 바꿔줘`
- 앞에 저장소를 붙이기: `[clover] 버튼 색을 파랗게 바꿔줘`
  (저장소를 안 붙이면 가장 최근 목표의 저장소를 쓴다. 둘 다 없으면 저장소를 물어본다)
- `/status`: 최근 일의 진행 상황
- `/help`: 도움말

## 승인 버튼 (v0.5.1)

- 기획이 끝나면 봇이 **"계획이 나왔어요"** 알림을 보내고, 그 메시지에
  **✅ 승인 / ❌ 거절** 버튼이 붙는다. `/status`로 본 최근 일이 승인 대기일 때도
  같은 버튼이 붙는다.
- ✅ 승인: 계획대로 진행한다. 브릿지가 켜져 있으면 바로 일이 시작된다.
- ❌ 거절: 목표가 거절됨 상태가 된다. 오피스 화면에서 다시 맡기면 된다.
- 버튼을 누르면 원래 메시지가 "진행 중" / "거절됨"으로 바뀌고 버튼이 사라진다.
  이미 처리된 일을 다시 누르면 "이미 처리된 일이에요."라고 답한다.
- 콜백도 웹훅 비밀 + 허용 채팅 검사를 똑같이 받는다. 허용되지 않은 채팅이 버튼을
  눌러도 조용히 무시한다. 승인은 텔레그램(허용된 대표 채팅 한 곳)과
  오피스 화면(PIN 잠금 뒤) 두 곳에서 모두 할 수 있다.

## 보안·한계 (정직하게)

- 웹훅은 `X-Telegram-Bot-Api-Secret-Token` 헤더가 워커 Secret과 맞을 때만 처리한다.
  비밀이 없으면 401로 fail closed. 콜백 쿼리도 같은 검사를 받는다.
- 봇 토큰이 서버에 없으면 500으로 fail closed이고 답장을 시도하지 않는다.
- 허용 채팅 id가 비어 있으면 전부 거부한다. 다른 채팅·그룹 메시지는 조용히 무시한다
  (답장도, 목표 생성도 없다). 콜백도 마찬가지이다.
- 속도 제한: 채팅당 60초에 20개까지. 넘으면 조용히 버린다. (버튼 콜백은 멱등해서
  속도 제한을 걸지 않는다 — 두 번 눌러도 두 번째는 "이미 처리된 일이에요."이다.)
- 브릿지(맥/리눅스)가 꺼져 있으면 일은 대기열에만 쌓이고 진행되지 않는다.
  `/status`로 상태를 확인하고, 브릿지를 켜면 진행된다.
- 웹훅을 끊으려면: `curl -s -X POST "https://api.telegram.org/bot${BOT_TOKEN}/deleteWebhook"`
  (Secret 3개를 지우려면 `npx wrangler secret delete TELEGRAM_BOT_TOKEN` 등으로
  하나씩 지운다.)
