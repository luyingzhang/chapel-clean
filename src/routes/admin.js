'use strict';
const { tx, DEFAULT_SETTINGS } = require('../db');
const { clean } = require('../security');
const { isValidDate, addDays, todayStr, nextSaturday, fullDate } = require('../dates');
const { evaluateMember, memberPoints } = require('../points');
const { buildReminder, smtpConfigured, sendingEnabled, sendMail } = require('../mail');
const { isSuperMember, SUPERADMIN_EMAIL } = require('../auth');
const { credentialsAvailable, PRICING, MODEL } = require('../ai');
const { requireAdmin, wrap, HttpError, ROLE_LABEL } = require('./helpers');

const EDITABLE_SETTINGS = Object.keys(DEFAULT_SETTINGS);
const ROLES = ['member', 'vice_leader', 'leader'];
const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

module.exports = function adminRoutes(app, ctx) {
  const { db, getSetting, setSetting } = ctx;
  const A = '/api/admin';
  const rate = () => parseFloat(getSetting('usd_twd_rate') || '32');

  app.use(A, (req, res, next) => (req.path === '/login' || req.path === '/logout' ? next() : requireAdmin(req, res, next)));

  app.get(`${A}/overview`, (req, res) => {
    const p = ctx.currentPeriod();
    const areas = db.prepare('SELECT COUNT(*) n FROM areas WHERE active = 1').get().n;
    const claimed = db.prepare('SELECT COUNT(DISTINCT area_id) n FROM claims WHERE period_id = ?').get(p.id).n;
    const done = db.prepare("SELECT COUNT(DISTINCT area_id) n FROM claims WHERE period_id = ? AND status = 'done'").get(p.id).n;
    const members = db.prepare('SELECT COUNT(*) n FROM members WHERE active = 1').get().n;
    const linked = db.prepare('SELECT COUNT(*) n FROM members WHERE active = 1 AND google_sub IS NOT NULL').get().n;
    const supply = db.prepare("SELECT COUNT(*) n FROM messages WHERE kind = 'supply' AND resolved = 0 AND deleted = 0").get().n;
    res.json({
      period: { ...p, deadline_full: fullDate(p.deadline) }, areas, claimed, done, members, linked, open_supply: supply,
      env: {
        ai_credentials: credentialsAvailable(), ai_enabled: ctx.ai.enabled, model: MODEL,
        smtp_configured: smtpConfigured(), email_sending_enabled: sendingEnabled(),
        google_configured: !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET),
        superadmin_email: SUPERADMIN_EMAIL || '（內建，以雜湊比對）',
      },
      me: { localAdmin: req.who.localAdmin, member: req.who.member ? req.who.member.name : null, isSuper: req.who.isSuper },
    });
  });

  // ---------- 成員與權限 ----------
  app.get(`${A}/members`, (req, res) => {
    const rows = db.prepare('SELECT * FROM members ORDER BY active DESC, id').all();
    res.json(rows.map(m => ({
      id: m.id, name: m.name, email: m.email, role: m.role, role_label: ROLE_LABEL[m.role], is_admin: m.is_admin === 1 || isSuperMember(m),
      is_super: isSuperMember(m), group_name: m.group_name, active: m.active, linked: !!m.google_sub, plan_fee: m.plan_fee,
      notify_email: m.notify_email, points: memberPoints(db, m.id), created_at: m.created_at,
    })));
  });

  function validateMemberInput(b, existing) {
    const out = {};
    if (b.name !== undefined) { out.name = clean(b.name, 30); if (!out.name) throw new HttpError(400, '請輸入姓名'); }
    if (b.email !== undefined) {
      out.email = clean(b.email, 120).toLowerCase() || null;
      if (out.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(out.email)) throw new HttpError(400, 'Email 格式不正確');
      if (existing && isSuperMember(existing) && out.email !== existing.email) throw new HttpError(403, '最高權限帳號的 Email 不能修改');
    }
    if (b.role !== undefined) { if (!ROLES.includes(b.role)) throw new HttpError(400, '角色不正確'); out.role = b.role; }
    if (b.group_name !== undefined) out.group_name = clean(b.group_name, 30) || '第四組';
    if (b.plan_fee !== undefined) { out.plan_fee = Math.max(0, parseInt(b.plan_fee, 10) || 0); }
    if (b.notify_email !== undefined) out.notify_email = b.notify_email ? 1 : 0;
    if (b.is_admin !== undefined) {
      if (existing && isSuperMember(existing) && !b.is_admin) throw new HttpError(403, '最高權限帳號永遠是管理者，不能移除');
      out.is_admin = b.is_admin ? 1 : 0;
    }
    if (b.active !== undefined) {
      if (existing && isSuperMember(existing) && !b.active) throw new HttpError(403, '最高權限帳號不能停用');
      out.active = b.active ? 1 : 0;
    }
    return out;
  }

  app.post(`${A}/members`, wrap((req, res) => {
    const v = validateMemberInput({ role: 'member', ...req.body, name: req.body.name ?? '' });
    if (v.email && db.prepare('SELECT 1 FROM members WHERE lower(email) = ?').get(v.email)) throw new HttpError(409, '這個 Email 已經有成員使用');
    const r = db.prepare('INSERT INTO members(name, email, role, group_name, is_admin, plan_fee) VALUES (?,?,?,?,?,?)')
      .run(v.name, v.email || null, v.role || 'member', v.group_name || '第四組', v.is_admin || 0, v.plan_fee || 0);
    ctx.audit(req, 'member_add', { id: Number(r.lastInsertRowid), name: v.name });
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  app.put(`${A}/members/:id`, wrap((req, res) => {
    const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
    if (!m) throw new HttpError(404, '找不到成員');
    const v = validateMemberInput(req.body, m);
    if (v.email && db.prepare('SELECT 1 FROM members WHERE lower(email) = ? AND id <> ?').get(v.email, m.id)) throw new HttpError(409, '這個 Email 已經有成員使用');
    if (v.is_admin === 0 && req.who.member && req.who.member.id === m.id && !req.who.isSuper) throw new HttpError(400, '不能移除自己的管理者權限');
    const keys = Object.keys(v);
    if (keys.length) db.prepare(`UPDATE members SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => v[k]), m.id);
    if (req.body.unlink_google) {
      if (isSuperMember(m)) throw new HttpError(403, '最高權限帳號不能解除綁定');
      db.prepare('UPDATE members SET google_sub = NULL, avatar = NULL WHERE id = ?').run(m.id);
      db.prepare('DELETE FROM sessions WHERE sess LIKE ?').run(`%"memberId":${m.id}%`);
    }
    ctx.audit(req, 'member_update', { id: m.id, changes: v, unlink: !!req.body.unlink_google });
    res.json({ ok: true });
  }));

  app.delete(`${A}/members/:id`, wrap((req, res) => {
    const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
    if (!m) throw new HttpError(404, '找不到成員');
    if (isSuperMember(m)) throw new HttpError(403, '最高權限帳號不能刪除');
    const used = db.prepare('SELECT COUNT(*) n FROM claims WHERE member_id = ?').get(m.id).n
      + db.prepare('SELECT COUNT(*) n FROM messages WHERE author_id = ?').get(m.id).n;
    if (used > 0 || req.query.soft === '1') {
      db.prepare('UPDATE members SET active = 0 WHERE id = ?').run(m.id);
      ctx.audit(req, 'member_deactivate', { id: m.id, name: m.name });
      return res.json({ ok: true, soft: true, message: '此成員已有紀錄，已改為停用（保留歷史資料）' });
    }
    db.prepare('DELETE FROM members WHERE id = ?').run(m.id);
    ctx.audit(req, 'member_delete', { id: m.id, name: m.name });
    res.json({ ok: true, soft: false });
  }));

  // ---------- 區域 ----------
  app.get(`${A}/areas`, (req, res) => res.json(db.prepare('SELECT * FROM areas ORDER BY active DESC, priority, sort').all()));

  function areaInput(b) {
    const o = {};
    const str = (k, n) => { if (b[k] !== undefined) o[k] = clean(b[k], n); };
    str('name', 40); str('short_name', 20); str('floor', 10); str('description', 1000); str('title3', 30);
    if (b.category !== undefined) o.category = clean(b.category, 20) || 'classroom';
    if (b.icon !== undefined) o.icon = /^[a-z0-9-]{2,20}$/.test(b.icon) ? b.icon : 'broom';
    for (const k of ['capacity', 'priority', 'sort', 'points', 'map_col']) if (b[k] !== undefined) o[k] = parseInt(b[k], 10) || 0;
    if (b.active !== undefined) o.active = b.active ? 1 : 0;
    if (o.capacity !== undefined) o.capacity = Math.max(1, Math.min(10, o.capacity));
    if (o.points !== undefined) o.points = Math.max(0, Math.min(100, o.points));
    if (o.priority !== undefined) o.priority = o.priority === 2 ? 2 : 1;
    if (o.map_col !== undefined) o.map_col = Math.max(0, Math.min(6, o.map_col));
    return o;
  }

  app.post(`${A}/areas`, wrap((req, res) => {
    const o = { capacity: 1, priority: 1, sort: 99, points: 10, map_col: 1, category: 'classroom', icon: 'broom', floor: '2F', description: '', ...areaInput(req.body) };
    if (!o.name) throw new HttpError(400, '請輸入區域名稱');
    o.short_name = o.short_name || o.name.slice(0, 8);
    const r = db.prepare(`INSERT INTO areas(name, short_name, floor, category, icon, capacity, priority, sort, points, description, title3, map_col)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(o.name, o.short_name, o.floor, o.category, o.icon, o.capacity, o.priority, o.sort, o.points, o.description, o.title3 || null, o.map_col);
    ctx.audit(req, 'area_add', { id: Number(r.lastInsertRowid), name: o.name });
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  app.put(`${A}/areas/:id`, wrap((req, res) => {
    const o = areaInput(req.body); const keys = Object.keys(o);
    if (!keys.length) throw new HttpError(400, '沒有要更新的欄位');
    db.prepare(`UPDATE areas SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map(k => o[k]), Number(req.params.id));
    ctx.audit(req, 'area_update', { id: Number(req.params.id), changes: o });
    res.json({ ok: true });
  }));

  // ---------- 期別與到期日 ----------
  app.get(`${A}/periods`, (req, res) => {
    res.json(db.prepare(`SELECT p.*, (SELECT COUNT(*) FROM claims c WHERE c.period_id = p.id) claims,
      (SELECT COUNT(*) FROM claims c WHERE c.period_id = p.id AND c.status = 'done') done FROM periods p ORDER BY p.id DESC LIMIT 30`).all());
  });

  app.put(`${A}/periods/current`, wrap((req, res) => {
    const p = ctx.currentPeriod();
    const title = req.body.title !== undefined ? clean(req.body.title, 60) : p.title;
    const start = req.body.start_date !== undefined ? req.body.start_date : p.start_date;
    const deadline = req.body.deadline !== undefined ? req.body.deadline : p.deadline;
    if (!isValidDate(start) || !isValidDate(deadline)) throw new HttpError(400, '日期格式不正確');
    if (deadline < start) throw new HttpError(400, '截止日不能早於開始日');
    db.prepare('UPDATE periods SET title = ?, start_date = ?, deadline = ?, reminder_sent_at = CASE WHEN deadline <> ? THEN NULL ELSE reminder_sent_at END WHERE id = ?')
      .run(title || p.title, start, deadline, deadline, p.id);
    ctx.audit(req, 'period_update', { id: p.id, title, start, deadline });
    res.json({ ok: true });
  }));

  app.post(`${A}/periods`, wrap((req, res) => {
    const cur = ctx.currentPeriod();
    const deadline = req.body.deadline || nextSaturday(addDays(cur.deadline, 1) > todayStr() ? addDays(cur.deadline, 1) : todayStr());
    if (!isValidDate(deadline)) throw new HttpError(400, '截止日格式不正確');
    const start = isValidDate(req.body.start_date) ? req.body.start_date : addDays(deadline, -6);
    const title = clean(req.body.title, 60) || `第四組打掃 ${start.replace(/-/g, '/')}～${deadline.slice(5).replace('-', '/')}`;
    const id = tx(db, () => {
      db.prepare('UPDATE periods SET is_current = 0').run();
      const r = db.prepare('INSERT INTO periods(title, start_date, deadline, is_current) VALUES (?,?,?,1)').run(title, start, deadline);
      const nid = Number(r.lastInsertRowid);
      if (req.body.copy_claims) {
        db.prepare("INSERT OR IGNORE INTO claims(period_id, area_id, member_id, via) SELECT ?, c.area_id, c.member_id, 'admin' FROM claims c JOIN members m ON m.id = c.member_id WHERE c.period_id = ? AND m.active = 1").run(nid, cur.id);
      }
      return nid;
    });
    ctx.audit(req, 'period_new', { id, title, deadline, copy: !!req.body.copy_claims });
    res.json({ ok: true, id });
  }));

  app.post(`${A}/periods/:id/activate`, (req, res) => {
    const p = db.prepare('SELECT * FROM periods WHERE id = ?').get(Number(req.params.id));
    if (!p) return res.status(404).json({ error: '找不到期別' });
    tx(db, () => { db.prepare('UPDATE periods SET is_current = 0').run(); db.prepare('UPDATE periods SET is_current = 1 WHERE id = ?').run(p.id); });
    ctx.audit(req, 'period_activate', { id: p.id });
    res.json({ ok: true });
  });

  // 撤銷一筆認領 / 回報（例如有人誤按或冒名）
  app.delete(`${A}/claims/:id`, (req, res) => {
    const c = db.prepare('SELECT * FROM claims WHERE id = ?').get(Number(req.params.id));
    if (!c) return res.status(404).json({ error: '找不到紀錄' });
    tx(db, () => {
      db.prepare('DELETE FROM point_ledger WHERE claim_id = ?').run(c.id);
      db.prepare('DELETE FROM claims WHERE id = ?').run(c.id);
      evaluateMember(db, c.member_id, parseInt(getSetting('early_bird_days') || '2', 10));
    });
    ctx.audit(req, 'claim_revert', { id: c.id, member_id: c.member_id, area_id: c.area_id });
    res.json({ ok: true });
  });

  app.post(`${A}/points`, wrap((req, res) => {
    const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.body.member_id));
    if (!m) throw new HttpError(404, '找不到成員');
    const pts = parseInt(req.body.points, 10);
    if (!pts || Math.abs(pts) > 500) throw new HttpError(400, '點數需介於 -500 到 500');
    const reason = clean(req.body.reason, 60) || '管理者調整';
    db.prepare('INSERT INTO point_ledger(member_id, points, reason) VALUES (?,?,?)').run(m.id, pts, `管理者調整：${reason}`);
    ctx.audit(req, 'points_adjust', { member_id: m.id, pts, reason });
    res.json({ ok: true, total: memberPoints(db, m.id) });
  }));

  // ---------- 設定 ----------
  app.get(`${A}/settings`, (req, res) => {
    const out = {}; for (const k of EDITABLE_SETTINGS) out[k] = getSetting(k);
    res.json(out);
  });
  app.put(`${A}/settings`, wrap((req, res) => {
    const changed = {};
    for (const [k, v] of Object.entries(req.body || {})) {
      if (!EDITABLE_SETTINGS.includes(k)) continue;
      let val = clean(v, 5000);
      if (['ai_daily_budget_usd', 'usd_twd_rate'].includes(k)) { const n = parseFloat(val); if (!(n >= 0)) throw new HttpError(400, `${k} 必須是數字`); val = String(n); }
      if (['ai_member_daily_limit', 'reminder_days_before', 'early_bird_days'].includes(k)) val = String(Math.max(0, parseInt(val, 10) || 0));
      if (['ai_enabled', 'reminder_auto_enabled'].includes(k)) val = val === '1' || val === 'true' ? '1' : '0';
      if (k === 'site_name') { val = val.replace(/[\r\n]/g, '').slice(0, 30); if (!val) throw new HttpError(400, '平台名稱不能空白'); }
      setSetting(k, val); changed[k] = k.startsWith('reminder_b') ? '(內容)' : val;
    }
    ctx.audit(req, 'settings_update', changed);
    res.json({ ok: true });
  }));

  // ---------- 提醒信 ----------
  function reminderTargets(ids) {
    const all = db.prepare('SELECT * FROM members WHERE active = 1 ORDER BY id').all();
    return ids && ids.length ? all.filter(m => ids.includes(m.id)) : all;
  }

  app.get(`${A}/reminders/preview`, (req, res) => {
    const p = ctx.currentPeriod();
    const m = req.query.member_id ? db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.query.member_id)) : db.prepare('SELECT * FROM members WHERE active = 1 ORDER BY id LIMIT 1').get();
    if (!m) return res.status(404).json({ error: '沒有成員' });
    const r = buildReminder(db, getSetting, p, m, ctx.baseUrl);
    res.json({ to: m.email, name: m.name, subject: r.subject, body: r.body, sending_enabled: sendingEnabled() });
  });

  app.post(`${A}/reminders/ai-draft`, wrap(async (req, res) => {
    const tone = clean(req.body.tone, 100) || '溫暖、幽默、簡短';
    const w = req.who;
    const { text } = await ctx.ai.complete({
      feature: 'reminder_draft', memberId: w.member ? w.member.id : null, actor: w.member ? w.member.name : `admin:${w.localAdmin}`, maxTokens: 1500,
      system: `你替教會打掃小組平台「${getSetting('site_name')}」撰寫提醒信範本。用繁體中文，不使用 emoji 或表情符號。提到平台名稱時一律寫成佔位符 {site_name}。必須保留這些佔位符（原樣輸出大括號）：{site_name} {name} {period} {deadline_full} {my_areas} {open_areas} {link} {supply_note}。第一行輸出主旨（以【{site_name}】開頭，可含 {deadline}），第二行留空，之後是內文，最後一行署名 {site_name} 敬上。總長 250 字內。`,
      prompt: `請用「${tone}」的語氣，寫一封提醒大家在本週六前完成打掃的信。`,
    });
    const t = text.replace(/\p{Extended_Pictographic}/gu, '');
    const lines = t.split('\n');
    const subject = lines[0].replace(/^(主旨|Subject)[：:]\s*/i, '').trim();
    res.json({ subject, body: lines.slice(1).join('\n').trim() });
  }));

  app.post(`${A}/reminders/queue`, wrap((req, res) => {
    const p = ctx.currentPeriod();
    const ids = Array.isArray(req.body.member_ids) ? req.body.member_ids.map(Number) : null;
    const onlyPending = !!req.body.only_pending;
    const ins = db.prepare('INSERT INTO email_outbox(period_id, member_id, to_email, subject, body, status, error) VALUES (?,?,?,?,?,?,?)');
    let queued = 0, skipped = 0;
    tx(db, () => {
      db.prepare("DELETE FROM email_outbox WHERE period_id = ? AND status IN ('draft','skipped')").run(p.id);
      for (const m of reminderTargets(ids)) {
        if (onlyPending) {
          const hasOpen = db.prepare("SELECT COUNT(*) n FROM claims WHERE period_id = ? AND member_id = ? AND status <> 'done'").get(p.id, m.id).n;
          const hasAny = db.prepare('SELECT COUNT(*) n FROM claims WHERE period_id = ? AND member_id = ?').get(p.id, m.id).n;
          if (hasAny && !hasOpen) continue; // 已全部完成的人不必提醒
        }
        const r = buildReminder(db, getSetting, p, m, ctx.baseUrl);
        if (!m.email || !m.notify_email) { ins.run(p.id, m.id, m.email, r.subject, r.body, 'skipped', m.email ? '成員選擇不收信' : '沒有 Email'); skipped++; }
        else { ins.run(p.id, m.id, m.email, r.subject, r.body, 'draft', null); queued++; }
      }
    });
    ctx.audit(req, 'reminder_queue', { queued, skipped });
    res.json({ ok: true, queued, skipped, sending_enabled: sendingEnabled() });
  }));

  app.get(`${A}/outbox`, (req, res) => {
    res.json({
      sending_enabled: sendingEnabled(), smtp_configured: smtpConfigured(),
      items: db.prepare('SELECT o.*, m.name FROM email_outbox o LEFT JOIN members m ON m.id = o.member_id ORDER BY o.id DESC LIMIT 200').all(),
    });
  });

  app.post(`${A}/outbox/send`, wrap(async (req, res) => {
    if (!sendingEnabled()) throw new HttpError(400, '寄信功能尚未啟用：請在 .env 設定 SMTP_USER、SMTP_PASS（Google 應用程式密碼），並設定 EMAIL_SEND_ENABLED=true 後重新啟動');
    if (req.body.confirm !== 'SEND') throw new HttpError(400, '請確認後再寄出');
    const result = await sendDrafts(req.body.ids);
    ctx.audit(req, 'reminder_send', result);
    res.json({ ok: true, ...result });
  }));

  async function sendDrafts(ids) {
    const rows = Array.isArray(ids) && ids.length
      ? db.prepare(`SELECT * FROM email_outbox WHERE status = 'draft' AND id IN (${ids.map(() => '?').join(',')})`).all(...ids.map(Number))
      : db.prepare("SELECT * FROM email_outbox WHERE status = 'draft'").all();
    let sent = 0, failed = 0;
    for (const r of rows) {
      try {
        await sendMail({ to: r.to_email, subject: r.subject, text: r.body, fromName: getSetting('site_name') });
        db.prepare("UPDATE email_outbox SET status = 'sent', sent_at = datetime('now'), error = NULL WHERE id = ?").run(r.id); sent++;
      } catch (e) {
        db.prepare("UPDATE email_outbox SET status = 'failed', error = ? WHERE id = ?").run(String(e.message).slice(0, 200), r.id); failed++;
      }
    }
    return { sent, failed };
  }

  // 自動提醒排程（預設關閉；需同時啟用寄信功能）
  app.locals.runReminderScheduler = async function runReminderScheduler(now = Date.now()) {
    if (getSetting('reminder_auto_enabled') !== '1' || !sendingEnabled()) return { skipped: true };
    const p = ctx.currentPeriod();
    if (p.reminder_sent_at) return { skipped: true };
    const today = todayStr(now);
    const hour = new Date(now + 8 * 3600e3).getUTCHours();
    const days = parseInt(getSetting('reminder_days_before') || '2', 10);
    if (today < addDays(p.deadline, -days) || today > p.deadline || hour < 9) return { skipped: true };
    const ins = db.prepare('INSERT INTO email_outbox(period_id, member_id, to_email, subject, body, status) VALUES (?,?,?,?,?,?)');
    for (const m of reminderTargets(null)) {
      if (!m.email || !m.notify_email) continue;
      const r = buildReminder(db, getSetting, p, m, ctx.baseUrl);
      ins.run(p.id, m.id, m.email, r.subject, r.body, 'draft');
    }
    db.prepare("UPDATE periods SET reminder_sent_at = datetime('now') WHERE id = ?").run(p.id);
    return sendDrafts(null);
  };

  app.get(`${A}/share-text`, (req, res) => res.json({ text: app.locals.shareText() }));

  // ---------- API 用量 ----------
  app.get(`${A}/usage`, (req, res) => {
    const days = Math.max(1, Math.min(365, parseInt(req.query.days, 10) || 30));
    const since = addDays(todayStr(), -(days - 1));
    const fx = rate();
    const total = db.prepare(`SELECT COUNT(*) calls, COALESCE(SUM(input_tokens),0) input, COALESCE(SUM(output_tokens),0) output,
      COALESCE(SUM(cache_read_tokens),0) cache_read, COALESCE(SUM(cache_write_tokens),0) cache_write, COALESCE(SUM(cost_usd),0) cost_usd,
      COALESCE(SUM(ok = 0),0) errors FROM api_usage`).get();
    const daily = db.prepare(`SELECT date(created_at, '+8 hours') d, COUNT(*) calls, SUM(input_tokens) input, SUM(output_tokens) output, SUM(cost_usd) cost_usd
      FROM api_usage WHERE date(created_at, '+8 hours') >= ? GROUP BY d ORDER BY d`).all(since);
    const byDay = Object.fromEntries(daily.map(r => [r.d, r]));
    const series = [];
    for (let i = 0; i < days; i++) {
      const d = addDays(since, i); const r = byDay[d] || {};
      series.push({ date: d, calls: r.calls || 0, input: r.input || 0, output: r.output || 0, cost_usd: r.cost_usd || 0, cost_twd: (r.cost_usd || 0) * fx });
    }
    const byFeature = db.prepare(`SELECT feature, COUNT(*) calls, SUM(input_tokens + output_tokens) tokens, SUM(cost_usd) cost_usd FROM api_usage GROUP BY feature ORDER BY cost_usd DESC`).all();
    const byModel = db.prepare(`SELECT model, COUNT(*) calls, SUM(cost_usd) cost_usd FROM api_usage GROUP BY model`).all();
    const recent = db.prepare('SELECT u.*, m.name FROM api_usage u LEFT JOIN members m ON m.id = u.member_id ORDER BY u.id DESC LIMIT 30').all();
    res.json({
      total: { ...total, tokens: total.input + total.output, cost_twd: total.cost_usd * fx },
      today: series[series.length - 1], period_days: days, daily: series, by_feature: byFeature, by_model: byModel, recent,
      budget_usd: parseFloat(getSetting('ai_daily_budget_usd') || '1'), today_cost_usd: ctx.ai.todayCost(), usd_twd_rate: fx,
      pricing: PRICING[MODEL] || null, model: MODEL,
    });
  });

  // ---------- 財務 ----------
  function monthRange(n) {
    const out = []; const [y, m] = todayStr().split('-').map(Number);
    for (let i = n - 1; i >= 0; i--) { const d = new Date(Date.UTC(y, m - 1 - i, 1)); out.push(d.toISOString().slice(0, 7)); }
    return out;
  }

  function financeReport(month) {
    const fx = rate();
    const members = db.prepare('SELECT * FROM members ORDER BY id').all();
    const rev = db.prepare('SELECT member_id, SUM(amount_twd) amt FROM revenue WHERE month = ? GROUP BY member_id').all(month);
    const revBy = Object.fromEntries(rev.map(r => [r.member_id ?? 0, r.amt]));
    const cost = db.prepare("SELECT member_id, COUNT(*) calls, SUM(input_tokens + output_tokens) tokens, SUM(cost_usd) usd FROM api_usage WHERE strftime('%Y-%m', created_at, '+8 hours') = ? GROUP BY member_id").all(month);
    const costBy = Object.fromEntries(cost.map(c => [c.member_id ?? 0, c]));
    const totalRevenue = rev.reduce((s, r) => s + r.amt, 0);
    const totalCostUsd = cost.reduce((s, c) => s + c.usd, 0);
    const rows = members.filter(m => m.active || revBy[m.id] || costBy[m.id]).map(m => {
      const c = costBy[m.id] || { calls: 0, tokens: 0, usd: 0 };
      const r = revBy[m.id] || 0;
      const costTwd = c.usd * fx;
      return {
        member_id: m.id, name: m.name, plan_fee: m.plan_fee, revenue_twd: r, calls: c.calls, tokens: c.tokens || 0,
        cost_usd: c.usd, cost_twd: costTwd,
        pct_of_own_revenue: r > 0 ? (costTwd / r) * 100 : null,
        pct_of_total_revenue: totalRevenue > 0 ? (costTwd / totalRevenue) * 100 : null,
        profit_twd: r - costTwd,
      };
    });
    const shared = costBy[0];
    if (shared) rows.push({ member_id: null, name: '管理者／系統（未歸屬個人）', plan_fee: 0, revenue_twd: revBy[0] || 0, calls: shared.calls, tokens: shared.tokens || 0, cost_usd: shared.usd, cost_twd: shared.usd * fx, pct_of_own_revenue: null, pct_of_total_revenue: totalRevenue > 0 ? (shared.usd * fx / totalRevenue) * 100 : null, profit_twd: (revBy[0] || 0) - shared.usd * fx });
    const totalCostTwd = totalCostUsd * fx;
    const expected = members.filter(m => m.active).reduce((s, m) => s + m.plan_fee, 0);
    return {
      month, usd_twd_rate: fx, rows,
      summary: {
        revenue_twd: totalRevenue, expected_revenue_twd: expected, api_cost_usd: totalCostUsd, api_cost_twd: totalCostTwd,
        gross_profit_twd: totalRevenue - totalCostTwd, margin_pct: totalRevenue > 0 ? ((totalRevenue - totalCostTwd) / totalRevenue) * 100 : null,
        cost_ratio_pct: totalRevenue > 0 ? (totalCostTwd / totalRevenue) * 100 : null,
        collection_rate_pct: expected > 0 ? (totalRevenue / expected) * 100 : null,
      },
    };
  }

  app.get(`${A}/finance`, (req, res) => {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : todayStr().slice(0, 7);
    const months = monthRange(12).map(mo => { const r = financeReport(mo).summary; return { month: mo, ...r }; });
    const ledger = db.prepare('SELECT r.*, m.name FROM revenue r LEFT JOIN members m ON m.id = r.member_id WHERE r.month = ? ORDER BY r.id DESC').all(month);
    res.json({ ...financeReport(month), months, ledger });
  });

  app.get(`${A}/finance.csv`, (req, res) => {
    const month = MONTH_RE.test(req.query.month || '') ? req.query.month : todayStr().slice(0, 7);
    const r = financeReport(month);
    const esc = v => { const s = v === null || v === undefined ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const lines = [['月份', '成員', '方案月費', '實收(TWD)', 'AI 呼叫次數', 'Token', 'API 費用(USD)', 'API 費用(TWD)', '佔本人收入%', '佔總收入%', '毛利(TWD)']];
    for (const x of r.rows) lines.push([month, x.name, x.plan_fee, x.revenue_twd, x.calls, x.tokens, x.cost_usd.toFixed(4), x.cost_twd.toFixed(2), x.pct_of_own_revenue === null ? '' : x.pct_of_own_revenue.toFixed(2), x.pct_of_total_revenue === null ? '' : x.pct_of_total_revenue.toFixed(2), x.profit_twd.toFixed(2)]);
    const s = r.summary;
    lines.push([]);
    lines.push(['合計', '', s.expected_revenue_twd, s.revenue_twd, '', '', s.api_cost_usd.toFixed(4), s.api_cost_twd.toFixed(2), '', s.cost_ratio_pct === null ? '' : s.cost_ratio_pct.toFixed(2), s.gross_profit_twd.toFixed(2)]);
    res.set('Content-Type', 'text/csv; charset=utf-8').set('Content-Disposition', `attachment; filename="chapel-clean-finance-${month}.csv"`)
      .send('\uFEFF' + lines.map(l => l.map(esc).join(',')).join('\r\n'));
  });

  app.post(`${A}/revenue`, wrap((req, res) => {
    const month = String(req.body.month || '');
    if (!MONTH_RE.test(month)) throw new HttpError(400, '月份格式應為 YYYY-MM');
    const amt = parseInt(req.body.amount_twd, 10);
    if (!Number.isFinite(amt) || amt < -1000000 || amt > 1000000) throw new HttpError(400, '金額不正確');
    const memberId = req.body.member_id ? Number(req.body.member_id) : null;
    if (memberId && !db.prepare('SELECT 1 FROM members WHERE id = ?').get(memberId)) throw new HttpError(404, '找不到成員');
    const r = db.prepare('INSERT INTO revenue(member_id, month, amount_twd, note) VALUES (?,?,?,?)').run(memberId, month, amt, clean(req.body.note, 100));
    ctx.audit(req, 'revenue_add', { id: Number(r.lastInsertRowid), member_id: memberId, month, amt });
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  // 依每位成員的方案月費，記錄本月「已收款」（只是記帳，不會向任何人扣款）
  app.post(`${A}/revenue/from-plans`, wrap((req, res) => {
    const month = String(req.body.month || '');
    if (!MONTH_RE.test(month)) throw new HttpError(400, '月份格式應為 YYYY-MM');
    let n = 0;
    tx(db, () => {
      for (const m of db.prepare('SELECT * FROM members WHERE active = 1 AND plan_fee > 0').all()) {
        if (db.prepare('SELECT 1 FROM revenue WHERE member_id = ? AND month = ?').get(m.id, month)) continue;
        db.prepare('INSERT INTO revenue(member_id, month, amount_twd, note) VALUES (?,?,?,?)').run(m.id, month, m.plan_fee, '依方案記錄收款');
        n++;
      }
    });
    ctx.audit(req, 'revenue_from_plans', { month, n });
    res.json({ ok: true, created: n });
  }));

  app.delete(`${A}/revenue/:id`, (req, res) => {
    db.prepare('DELETE FROM revenue WHERE id = ?').run(Number(req.params.id));
    ctx.audit(req, 'revenue_delete', { id: Number(req.params.id) });
    res.json({ ok: true });
  });

  app.get(`${A}/audit`, (req, res) => {
    res.json(db.prepare('SELECT * FROM audit_log ORDER BY id DESC LIMIT 300').all());
  });

  app.get(`${A}/claims`, (req, res) => {
    const pid = Number(req.query.period_id) || ctx.currentPeriod().id;
    res.json(db.prepare(`SELECT c.*, a.name area_name, m.name member_name FROM claims c JOIN areas a ON a.id = c.area_id JOIN members m ON m.id = c.member_id WHERE c.period_id = ? ORDER BY a.priority, a.sort`).all(pid));
  });
};
