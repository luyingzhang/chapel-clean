'use strict';
const { googleConfig, googleAuthUrl, googleExchange, linkGoogleProfile, newState } = require('../auth');
const { verifyPassword, hashPassword, clean } = require('../security');
const { publicMember } = require('./helpers');

module.exports = function authRoutes(app, ctx) {
  const { db } = ctx;

  app.get('/auth/google', (req, res) => {
    const cfg = googleConfig();
    if (!cfg) return res.redirect('/?login=unavailable');
    const state = newState();
    req.session.oauthState = state;
    req.session.save(() => res.redirect(googleAuthUrl(cfg, state)));
  });

  app.get('/auth/google/callback', async (req, res) => {
    const cfg = googleConfig();
    if (!cfg) return res.redirect('/?login=unavailable');
    const { code, state } = req.query;
    if (!code || !state || state !== req.session.oauthState) return res.redirect('/?login=failed');
    delete req.session.oauthState;
    try {
      const prof = await googleExchange(cfg, String(code), ctx.fetch);
      const { member, how } = linkGoogleProfile(db, prof);
      req.session.regenerate(err => {
        if (err) return res.redirect('/?login=failed');
        if (member) {
          req.session.memberId = member.id;
          req.who = { member };
          ctx.audit(req, 'google_login', { how, member_id: member.id });
        } else {
          req.session.pendingGoogle = prof;
        }
        req.session.save(() => res.redirect(member ? '/?login=ok' : '/#/link'));
      });
    } catch (e) {
      console.error('Google 登入失敗', e.message);
      res.redirect('/?login=failed');
    }
  });

  // 新的 Google 帳號：綁定到尚未綁定的既有成員，或建立新成員
  app.post('/api/me/link', (req, res) => {
    const prof = req.session.pendingGoogle;
    if (!prof) return res.status(400).json({ error: '沒有待綁定的 Google 帳號' });
    let memberId;
    if (req.body.member_id) {
      const m = db.prepare('SELECT * FROM members WHERE id = ? AND active = 1').get(Number(req.body.member_id));
      if (!m) return res.status(404).json({ error: '找不到成員' });
      if (m.google_sub) return res.status(409).json({ error: '此成員已綁定其他 Google 帳號，請聯絡管理者' });
      if (m.email && m.email.toLowerCase() !== prof.email) return res.status(409).json({ error: '此成員登記的 Email 與你的 Google 帳號不同，請聯絡管理者' });
      db.prepare('UPDATE members SET google_sub = ?, email = ?, avatar = ? WHERE id = ?').run(prof.sub, prof.email, prof.picture, m.id);
      memberId = m.id;
    } else {
      const name = clean(req.body.name, 30) || prof.name;
      const r = db.prepare('INSERT INTO members(name, email, google_sub, avatar) VALUES (?,?,?,?)').run(name, prof.email, prof.sub, prof.picture);
      memberId = Number(r.lastInsertRowid);
    }
    delete req.session.pendingGoogle;
    req.session.memberId = memberId;
    req.who = { member: { id: memberId, name: '' } };
    ctx.audit(req, 'google_link', { member_id: memberId, email: prof.email });
    res.json({ ok: true, member_id: memberId });
  });

  app.post('/auth/logout', (req, res) => {
    req.session.destroy(() => { res.clearCookie('cc.sid'); res.json({ ok: true }); });
  });

  // 未登入者「我是誰」的選擇：除了瀏覽器 localStorage，也存在 session cookie（LINE 內建瀏覽器、iOS 常清掉 localStorage）
  // 這只是方便帶出名字，不提供任何額外權限；已綁定 Google 的成員不能用這種方式記住
  function rememberedMember(req) {
    const id = req.session && req.session.anonMemberId;
    if (!id || req.who.member) return null;
    const m = db.prepare('SELECT id, name, google_sub FROM members WHERE id = ? AND active = 1').get(id);
    return m && !m.google_sub ? { id: m.id, name: m.name } : null;
  }

  app.post('/api/me/identity', (req, res) => {
    if (req.who.member) return res.json({ ok: true, remembered: null });
    if (!req.body.member_id) { if (req.session) delete req.session.anonMemberId; return res.json({ ok: true, remembered: null }); }
    const m = db.prepare('SELECT * FROM members WHERE id = ? AND active = 1').get(Number(req.body.member_id));
    if (!m) return res.status(404).json({ error: '找不到這位成員' });
    if (m.google_sub) return res.status(403).json({ error: `${m.name} 已綁定 Google 帳號，請先登入` });
    req.session.anonMemberId = m.id;
    res.json({ ok: true, remembered: { id: m.id, name: m.name } });
  });

  app.get('/api/me', (req, res) => {
    const w = req.who;
    res.json({
      remembered: rememberedMember(req),
      member: w.member ? publicMember(db, w.member, true) : null,
      localAdmin: w.localAdmin, isAdmin: w.isAdmin, isSuper: w.isSuper, canAnnounce: w.canAnnounce,
      pendingGoogle: w.pendingGoogle ? { email: w.pendingGoogle.email, name: w.pendingGoogle.name } : null,
      googleEnabled: !!googleConfig(),
    });
  });

  app.post('/api/admin/login', (req, res) => {
    // 只累計失敗次數：10 分鐘內失敗 10 次就暫停
    if (!ctx.limit.login(`login:${req.ip}`, true)) return res.status(429).json({ error: '嘗試次數過多，請 10 分鐘後再試' });
    const username = clean(req.body.username, 50);
    const row = db.prepare('SELECT * FROM admin_accounts WHERE username = ?').get(username);
    if (!row || !verifyPassword(String(req.body.password || ''), row.pass_hash)) {
      ctx.limit.login(`login:${req.ip}`);
      ctx.audit(req, 'admin_login_failed', { username });
      return res.status(401).json({ error: '帳號或密碼錯誤' });
    }
    const keepMember = req.session.memberId;
    req.session.regenerate(err => {
      if (err) return res.status(500).json({ error: '登入失敗' });
      req.session.localAdmin = username;
      if (keepMember) req.session.memberId = keepMember;
      req.who = { localAdmin: username };
      ctx.audit(req, 'admin_login', { username });
      res.json({ ok: true });
    });
  });

  app.post('/api/admin/logout', (req, res) => {
    delete req.session.localAdmin;
    res.json({ ok: true });
  });

  app.put('/api/admin/password', (req, res) => {
    if (!req.who.localAdmin) return res.status(403).json({ error: '僅限本機管理帳號' });
    const row = db.prepare('SELECT * FROM admin_accounts WHERE username = ?').get(req.who.localAdmin);
    if (!verifyPassword(String(req.body.old_password || ''), row.pass_hash)) return res.status(400).json({ error: '舊密碼錯誤' });
    const np = String(req.body.new_password || '');
    if (np.length < 8) return res.status(400).json({ error: '新密碼至少 8 個字元' });
    db.prepare('UPDATE admin_accounts SET pass_hash = ? WHERE username = ?').run(hashPassword(np), row.username);
    ctx.audit(req, 'admin_password_changed', {});
    res.json({ ok: true });
  });
};
