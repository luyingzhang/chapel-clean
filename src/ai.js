'use strict';
// Claude API 包裝：記錄每次呼叫的 token 用量與費用，並套用每日預算與每人次數上限
const { todayStr } = require('./dates');

const MODEL = process.env.AI_MODEL || 'claude-opus-5-5';

// 每百萬 token 美元價格（Anthropic 官方第一方定價，2026-11 快取資料）
const PRICING = {
  'claude-opus-5-5': { input: 4, output: 20, cache_read: 0.2, cache_write: 5 },
  'claude-opus-5': { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
  'claude-opus-4-8': { input: 5, output: 25, cache_read: 0.5, cache_write: 6.25 },
  'claude-sonnet-5-5': { input: 2, output: 10, cache_read: 0.1, cache_write: 2.5 },
  'claude-sonnet-5': { input: 2, output: 10, cache_read: 0.2, cache_write: 2.5 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5, cache_read: 0.01, cache_write: 0.125 },
};

function priceFor(model) {
  if (!model) return PRICING[MODEL] || PRICING['claude-opus-5-5'];
  const key = Object.keys(PRICING).find(k => model === k || model.startsWith(k + '-'));
  return PRICING[key] || PRICING['claude-opus-5-5'];
}

function costOf(model, u) {
  const p = priceFor(model);
  return ((u.input_tokens || 0) * p.input + (u.output_tokens || 0) * p.output +
    (u.cache_read_input_tokens || 0) * p.cache_read + (u.cache_creation_input_tokens || 0) * p.cache_write) / 1e6;
}

function credentialsAvailable(env = process.env) {
  if (env.ANTHROPIC_API_KEY || env.ANTHROPIC_AUTH_TOKEN || env.ANTHROPIC_PROFILE) return true;
  return !!(env.ANTHROPIC_FEDERATION_RULE_ID && env.ANTHROPIC_ORGANIZATION_ID &&
    (env.ANTHROPIC_IDENTITY_TOKEN_FILE || env.ANTHROPIC_IDENTITY_TOKEN));
}

class AiService {
  constructor(db, getSetting, client) {
    this.db = db; this.getSetting = getSetting; this._client = client || null;
  }
  get enabled() {
    return this.getSetting('ai_enabled') === '1' && (!!this._client || credentialsAvailable());
  }
  client() {
    if (!this._client) {
      const Anthropic = require('@anthropic-ai/sdk');
      // 零參數建構：自動使用 ANTHROPIC_API_KEY 或 Workload Identity Federation 環境變數
      this._client = new Anthropic({ timeout: 60000 });
    }
    return this._client;
  }
  todayCost() {
    const d = todayStr();
    // api_usage.created_at 為 UTC，台北日期 = UTC + 8 小時
    return this.db.prepare("SELECT COALESCE(SUM(cost_usd),0) c FROM api_usage WHERE date(created_at, '+8 hours') = ?").get(d).c;
  }
  memberTodayCalls(memberId) {
    return this.db.prepare("SELECT COUNT(*) n FROM api_usage WHERE member_id = ? AND date(created_at, '+8 hours') = ?").get(memberId, todayStr()).n;
  }
  checkBudget(memberId) {
    if (!this.enabled) return '目前未啟用 AI 功能';
    const budget = parseFloat(this.getSetting('ai_daily_budget_usd') || '1');
    if (this.todayCost() >= budget) return '今日 AI 預算已用完，明天再試';
    if (memberId) {
      const lim = parseInt(this.getSetting('ai_member_daily_limit') || '5', 10);
      if (this.memberTodayCalls(memberId) >= lim) return `每人每天最多使用 ${lim} 次 AI 功能`;
    }
    return null;
  }
  log(row) {
    this.db.prepare(`INSERT INTO api_usage(member_id, actor, feature, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, ok, error)
      VALUES (?,?,?,?,?,?,?,?,?,?,?)`).run(row.member_id ?? null, row.actor || null, row.feature, row.model || null,
      row.input_tokens || 0, row.output_tokens || 0, row.cache_read_tokens || 0, row.cache_write_tokens || 0,
      row.cost_usd || 0, row.ok ? 1 : 0, row.error || null);
  }
  // 回傳 { text } 或丟出錯誤（錯誤訊息已適合顯示給使用者）
  async complete({ feature, system, prompt, memberId, actor, maxTokens = 2000 }) {
    const blocked = this.checkBudget(memberId);
    if (blocked) { const e = new Error(blocked); e.status = 429; throw e; }
    let res;
    try {
      res = await this.client().beta.messages.create({
        model: MODEL,
        max_tokens: maxTokens,
        output_config: { effort: 'low' },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        system,
        messages: [{ role: 'user', content: prompt }],
      });
    } catch (err) {
      this.log({ member_id: memberId, actor, feature, model: MODEL, ok: false, error: String(err && err.message || err).slice(0, 300) });
      const e = new Error('AI 服務暫時無法使用，請稍後再試'); e.status = 502; e.cause = err; throw e;
    }
    const u = res.usage || {};
    const model = res.model || MODEL;
    this.log({
      member_id: memberId, actor, feature, model,
      input_tokens: u.input_tokens, output_tokens: u.output_tokens,
      cache_read_tokens: u.cache_read_input_tokens, cache_write_tokens: u.cache_creation_input_tokens,
      cost_usd: costOf(model, u), ok: res.stop_reason !== 'refusal',
      error: res.stop_reason === 'refusal' ? 'refusal' : null,
    });
    if (res.stop_reason === 'refusal') { const e = new Error('AI 無法處理這個請求'); e.status = 422; throw e; }
    const text = (res.content || []).filter(b => b.type === 'text').map(b => b.text).join('').trim();
    return { text, model };
  }
}

module.exports = { AiService, PRICING, costOf, priceFor, credentialsAvailable, MODEL };
