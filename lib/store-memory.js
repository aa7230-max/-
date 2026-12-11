/**
 * 메모리 저장소 — 테스트용. worker/store-d1.js 와 같은 메서드를 가진다.
 */
import { newId } from './ids.js';

const BILLABLE = (r) => r.input_tokens + r.output_tokens + r.cache_write + r.cache_read;

export class MemoryStore {
  constructor() {
    this.settings = new Map();
    this.goals = new Map();
    this.cards = new Map();
    this.notes = [];
    this.jobs = new Map();
    this.ledger = [];
    this.chat = [];
  }
  async getSetting(k) { return this.settings.has(k) ? this.settings.get(k) : null; }
  async setSetting(k, v) { this.settings.set(k, String(v)); }
  async deleteSetting(k) { this.settings.delete(k); }

  async createGoal({ title, repo, card_budget }) {
    const now = Date.now();
    const g = { id: newId('g'), title, repo, status: 'planning', card_budget, created_at: now, updated_at: now };
    this.goals.set(g.id, g);
    return { ...g };
  }
  async getGoal(id) { const g = this.goals.get(id); return g ? { ...g } : null; }
  async listGoals(limit = 20) {
    return [...this.goals.values()].sort((a, b) => b.created_at - a.created_at).slice(0, limit).map((g) => ({ ...g }));
  }
  async updateGoal(id, patch) { Object.assign(this.goals.get(id), patch, { updated_at: Date.now() }); }

  async insertCards(goalId, cards, startSeq = 1) {
    cards.forEach((c, i) => {
      const card = {
        id: newId('c'), goal_id: goalId, seq: startSeq + i, title: c.title, done_when: c.done_when,
        files: [...c.files], model: c.model, budget: c.budget, status: 'todo', attempts: 0,
        feedback: null, sha_before: null, sha_after: null, test_ok: null, test_tail: null,
      };
      this.cards.set(card.id, card);
    });
  }
  async listCards(goalId) {
    return [...this.cards.values()].filter((c) => c.goal_id === goalId).sort((a, b) => a.seq - b.seq).map((c) => ({ ...c, files: [...c.files] }));
  }
  async getCard(id) { const c = this.cards.get(id); return c ? { ...c, files: [...c.files] } : null; }
  async updateCard(id, patch) { Object.assign(this.cards.get(id), patch); }

  async addNote({ goal_id, card_id = null, from_role, text }) {
    this.notes.push({ id: newId('n'), goal_id, card_id, from_role, text, created_at: Date.now() + this.notes.length * 1e-3 });
  }
  async listNotes(goalId, limit = 50) {
    return this.notes.filter((n) => n.goal_id === goalId).slice(-limit).map((n) => ({ ...n }));
  }

  async enqueueJob({ goal_id, card_id = null, kind, model = null, payload }) {
    const j = { id: newId('j'), goal_id, card_id, kind, model, payload, status: 'queued', result: null, claimed_at: null, created_at: Date.now() + this.jobs.size * 1e-3, finished_at: null };
    this.jobs.set(j.id, j);
    return { ...j };
  }
  async claimJob(now = Date.now(), staleMs = 30 * 60 * 1000) {
    for (const j of this.jobs.values()) {
      if (j.status === 'claimed' && now - j.claimed_at > staleMs) j.status = 'queued';
    }
    const next = [...this.jobs.values()].filter((j) => j.status === 'queued').sort((a, b) => a.created_at - b.created_at)[0];
    if (!next) return null;
    next.status = 'claimed';
    next.claimed_at = now;
    return { ...next };
  }
  async getJob(id) { const j = this.jobs.get(id); return j ? { ...j } : null; }
  async finishJob(id, status, result) { Object.assign(this.jobs.get(id), { status, result, finished_at: Date.now() }); }
  async cancelJobs(goalId) {
    for (const j of this.jobs.values()) if (j.goal_id === goalId && j.status === 'queued') j.status = 'cancelled';
  }
  async listActiveJobs() {
    return [...this.jobs.values()].filter((j) => j.status === 'queued' || j.status === 'claimed').map((j) => ({ ...j }));
  }

  async addLedger(row) { this.ledger.push({ id: newId('l'), created_at: Date.now(), ...row }); }
  async ledgerTotals(goalId = null) {
    const rows = this.ledger.filter((r) => !goalId || r.goal_id === goalId);
    return rows.reduce((t, r) => ({
      calls: t.calls + 1, input_tokens: t.input_tokens + r.input_tokens, output_tokens: t.output_tokens + r.output_tokens,
      cache_write: t.cache_write + r.cache_write, cache_read: t.cache_read + r.cache_read, cost_usd: t.cost_usd + r.cost_usd,
    }), { calls: 0, input_tokens: 0, output_tokens: 0, cache_write: 0, cache_read: 0, cost_usd: 0 });
  }
  async cardTokens(cardId) {
    return this.ledger.filter((r) => r.card_id === cardId).reduce((s, r) => s + BILLABLE(r), 0);
  }
  async addChat({ author, text, threadId = null, threadStage = null, thread = null }) {
    const m = { id: newId('m'), author, text, created_at: Date.now() + this.chat.length * 1e-3, threadId, threadStage, thread };
    this.chat.push(m);
    return { ...m };
  }
  async listChat(limit = 50) { return this.chat.slice(-limit).map((m) => ({ ...m })); }
  async requeueClaimed() {
    let n = 0;
    for (const j of this.jobs.values()) if (j.status === 'claimed') { j.status = 'queued'; n++; }
    return n;
  }
  async listIdeas(limit = 12) { return this.chat.filter((m) => String(m.author).startsWith('idea:')).slice(-limit).reverse().map((m) => ({ ...m })); }
  async kindTokensSince(kind, since) {
    return this.ledger.filter((r) => r.kind === kind && r.created_at >= since).reduce((s, r) => s + BILLABLE(r), 0);
  }
  async ledgerRows(goalId) { return this.ledger.filter((r) => r.goal_id === goalId).map((r) => ({ ...r })); }
}
