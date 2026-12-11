/**
 * D1 저장소 — lib/store-memory.js 와 같은 메서드.
 */
import { newId } from '../lib/ids.js';

const parseCard = (r) => (r ? { ...r, files: JSON.parse(r.files || '[]') } : null);
const parseJob = (r) => (r ? { ...r, payload: JSON.parse(r.payload || '{}') } : null);

export class D1Store {
  constructor(db) { this.db = db; }
  q(sql, ...args) { return this.db.prepare(sql).bind(...args); }

  async getSetting(k) { const r = await this.q('SELECT value FROM settings WHERE key=?', k).first(); return r ? r.value : null; }
  async setSetting(k, v) { await this.q('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, String(v)).run(); }
  async deleteSetting(k) { await this.q('DELETE FROM settings WHERE key=?', k).run(); }

  async createGoal({ title, repo, card_budget }) {
    const now = Date.now();
    const g = { id: newId('g'), title, repo, status: 'planning', card_budget, created_at: now, updated_at: now };
    await this.q('INSERT INTO goals(id,title,repo,status,card_budget,created_at,updated_at) VALUES(?,?,?,?,?,?,?)',
      g.id, g.title, g.repo, g.status, g.card_budget, now, now).run();
    return g;
  }
  async getGoal(id) { return (await this.q('SELECT * FROM goals WHERE id=?', id).first()) || null; }
  async listGoals(limit = 20) { return (await this.q('SELECT * FROM goals ORDER BY created_at DESC LIMIT ?', limit).all()).results; }
  async updateGoal(id, patch) { await this.patch('goals', id, { ...patch, updated_at: Date.now() }); }

  async patch(table, id, patch) {
    const keys = Object.keys(patch);
    if (!keys.length) return;
    const vals = keys.map((k) => (k === 'files' ? JSON.stringify(patch[k]) : patch[k]));
    await this.q(`UPDATE ${table} SET ${keys.map((k) => `${k}=?`).join(',')} WHERE id=?`, ...vals, id).run();
  }

  async insertCards(goalId, cards, startSeq = 1) {
    await this.db.batch(cards.map((c, i) => this.q(
      'INSERT INTO cards(id,goal_id,seq,title,done_when,files,model,budget,status,attempts) VALUES(?,?,?,?,?,?,?,?,?,0)',
      newId('c'), goalId, startSeq + i, c.title, c.done_when, JSON.stringify(c.files), c.model, c.budget, 'todo',
    )));
  }
  async listCards(goalId) { return (await this.q('SELECT * FROM cards WHERE goal_id=? ORDER BY seq', goalId).all()).results.map(parseCard); }
  async getCard(id) { return parseCard(await this.q('SELECT * FROM cards WHERE id=?', id).first()); }
  async updateCard(id, patch) { await this.patch('cards', id, patch); }

  async addNote({ goal_id, card_id = null, from_role, text }) {
    await this.q('INSERT INTO notes(id,goal_id,card_id,from_role,text,created_at) VALUES(?,?,?,?,?,?)',
      newId('n'), goal_id, card_id, from_role, text, Date.now()).run();
  }
  async listNotes(goalId, limit = 50) {
    const rows = (await this.q('SELECT * FROM notes WHERE goal_id=? ORDER BY created_at DESC, rowid DESC LIMIT ?', goalId, limit).all()).results;
    return rows.reverse();
  }

  async enqueueJob({ goal_id, card_id = null, kind, model = null, payload }) {
    const j = { id: newId('j'), goal_id, card_id, kind, model, payload, status: 'queued', created_at: Date.now() };
    await this.q('INSERT INTO jobs(id,goal_id,card_id,kind,model,payload,status,created_at) VALUES(?,?,?,?,?,?,?,?)',
      j.id, goal_id, card_id, kind, model, JSON.stringify(payload), 'queued', j.created_at).run();
    return j;
  }
  async claimJob(now = Date.now(), staleMs = 30 * 60 * 1000) {
    await this.q("UPDATE jobs SET status='queued' WHERE status='claimed' AND claimed_at < ?", now - staleMs).run();
    const next = await this.q("SELECT * FROM jobs WHERE status='queued' ORDER BY created_at, rowid LIMIT 1").first();
    if (!next) return null;
    const r = await this.q("UPDATE jobs SET status='claimed', claimed_at=? WHERE id=? AND status='queued'", now, next.id).run();
    if (!r.meta || r.meta.changes !== 1) return null;
    return parseJob({ ...next, status: 'claimed', claimed_at: now });
  }
  async getJob(id) { return parseJob(await this.q('SELECT * FROM jobs WHERE id=?', id).first()); }
  async finishJob(id, status, result) { await this.q('UPDATE jobs SET status=?, result=?, finished_at=? WHERE id=?', status, result, Date.now(), id).run(); }
  async cancelJobs(goalId) { await this.q("UPDATE jobs SET status='cancelled' WHERE goal_id=? AND status='queued'", goalId).run(); }
  async listActiveJobs() { return (await this.q("SELECT * FROM jobs WHERE status IN ('queued','claimed') ORDER BY created_at").all()).results.map(parseJob); }

  async addLedger(r) {
    await this.q('INSERT INTO ledger(id,goal_id,card_id,kind,model,input_tokens,output_tokens,cache_write,cache_read,cost_usd,duration_ms,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
      newId('l'), r.goal_id, r.card_id, r.kind, r.model, r.input_tokens, r.output_tokens, r.cache_write, r.cache_read, r.cost_usd, r.duration_ms, Date.now()).run();
  }
  async ledgerTotals(goalId = null) {
    const sql = `SELECT COUNT(*) calls, COALESCE(SUM(input_tokens),0) input_tokens, COALESCE(SUM(output_tokens),0) output_tokens,
      COALESCE(SUM(cache_write),0) cache_write, COALESCE(SUM(cache_read),0) cache_read, COALESCE(SUM(cost_usd),0) cost_usd FROM ledger`;
    return goalId ? this.q(`${sql} WHERE goal_id=?`, goalId).first() : this.q(sql).first();
  }
  async cardTokens(cardId) {
    const r = await this.q('SELECT COALESCE(SUM(input_tokens+output_tokens+cache_write+cache_read),0) t FROM ledger WHERE card_id=?', cardId).first();
    return r ? r.t : 0;
  }
  async addChat({ author, text, threadId = null, threadStage = null, thread = null }) {
    const m = { id: newId('m'), author, text, created_at: Date.now(), threadId, threadStage, thread };
    await this.q('INSERT INTO chat(id,author,text,created_at) VALUES(?,?,?,?)', m.id, author, text, m.created_at).run();
    return m;
  }
  async listChat(limit = 50) {
    return (await this.q('SELECT * FROM chat ORDER BY created_at DESC, rowid DESC LIMIT ?', limit).all()).results.reverse();
  }
  async requeueClaimed() {
    const r = await this.q("UPDATE jobs SET status='queued' WHERE status='claimed'").run();
    return (r.meta && r.meta.changes) || 0;
  }
  async listIdeas(limit = 12) {
    return (await this.q("SELECT * FROM chat WHERE author LIKE 'idea:%' ORDER BY created_at DESC, rowid DESC LIMIT ?", limit).all()).results;
  }
  async kindTokensSince(kind, since) {
    const r = await this.q('SELECT COALESCE(SUM(input_tokens+output_tokens+cache_write+cache_read),0) t FROM ledger WHERE kind=? AND created_at>=?', kind, since).first();
    return r ? r.t : 0;
  }
  async ledgerRows(goalId) { return (await this.q('SELECT * FROM ledger WHERE goal_id=? ORDER BY created_at', goalId).all()).results; }
}
