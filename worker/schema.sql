-- 클로드 오피스 D1 스키마. 상태를 JSON 한 덩어리로 두지 않고 표로 나눈다(크기 한도 문제 없음).
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS goals (
  id TEXT PRIMARY KEY, title TEXT NOT NULL, repo TEXT NOT NULL, status TEXT NOT NULL,
  card_budget INTEGER NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS cards (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, seq INTEGER NOT NULL, title TEXT NOT NULL,
  done_when TEXT NOT NULL, files TEXT NOT NULL, model TEXT NOT NULL, budget INTEGER NOT NULL,
  status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, feedback TEXT,
  sha_before TEXT, sha_after TEXT, test_ok INTEGER, test_tail TEXT
);
CREATE INDEX IF NOT EXISTS cards_goal ON cards(goal_id, seq);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, card_id TEXT, from_role TEXT NOT NULL,
  text TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS notes_goal ON notes(goal_id, created_at);
CREATE TABLE IF NOT EXISTS jobs (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, card_id TEXT, kind TEXT NOT NULL, model TEXT,
  payload TEXT NOT NULL, status TEXT NOT NULL, result TEXT, claimed_at INTEGER,
  created_at INTEGER NOT NULL, finished_at INTEGER
);
CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status, created_at);
CREATE TABLE IF NOT EXISTS ledger (
  id TEXT PRIMARY KEY, goal_id TEXT NOT NULL, card_id TEXT, kind TEXT NOT NULL, model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0, duration_ms INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ledger_goal ON ledger(goal_id);
CREATE TABLE IF NOT EXISTS chat (
  id TEXT PRIMARY KEY, author TEXT NOT NULL, text TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_time ON chat(created_at);
