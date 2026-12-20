'use strict';
// Session 儲存、身分解析、Google OAuth（不依賴 passport，直接走 OAuth 2.0 授權碼流程）
const crypto = require('crypto');
const session = require('express-session');

class SqliteStore extends session.Store {
  constructor(db) {
    super();
    this.db = db;
    this.timer = setInterval(() => { try { db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now()); } catch { /* 關閉時忽略 */ } }, 3600e3);
    this.timer.unref();
  }
  get(sid, cb) {
    try {
      const r = this.db.prepare('SELECT sess, expires FROM sessions WHERE sid = ?').get(sid);
      if (!r || r.expires < Date.now()) return cb(null, null);
      cb(null, JSON.parse(r.sess));
    } catch (e) { cb(e); }
  }
  set(sid, sess, cb) {
    try {
      const exp = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 30 * 86400e3;
      this.db.prepare('INSERT INTO sessions(sid, sess, expires) VALUES (?,?,?) ON CONFLICT(sid) DO UPDATE SET sess = excluded.sess, expires = excluded.expires')
        .run(sid, JSON.stringify(sess), exp);
      cb && cb(null);
    } catch (e) { cb && cb(e); }
  }
  destroy(sid, cb) {
    try { this.db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid); cb && cb(null); } catch (e) { cb && cb(e); }
  }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
}

// 永遠的最高權限 Google 帳號：原始碼只保存 Email 的 SHA-256（repo 為公開），也可用 SUPERADMIN_EMAIL 另外指定
const SUPERADMIN_EMAIL_SHA256 = 'a0a53e13404b96881a341aeb1ed6c01db22831e5b1fb60b92a341068002189f1';
const SUPERADMIN_EMAIL = (process.env.SUPERADMIN_EMAIL || '').toLowerCase();
const sha256 = s => crypto.createHash('sha256').update(s).digest('hex');
function isSuperEmail(email) {
  if (!email) return false;
  const e = String(email).toLowerCase();
  return (SUPERADMIN_EMAIL && e === SUPERADMIN_EMAIL) || sha256(e) === SUPERADMIN_EMAIL_SHA256;
}

function isSuperMember(m) {
  return !!(m && m.google_sub && isSuperEmail(m.email));
}

// 將 session 解析成目前身分
function resolveWho(db, sess) {
  const who = { member: null, localAdmin: null, isAdmin: false, isSuper: false, canAnnounce: false, pendingGoogle: null };
  if (sess && sess.memberId) {
    const m = db.prepare('SELECT * FROM members WHERE id = ? AND active = 1').get(sess.memberId);
    if (m) {
      who.member = m;
      who.isSuper = isSuperMember(m);
      who.isAdmin = who.isSuper || m.is_admin === 1;
      who.canAnnounce = who.isAdmin || m.role === 'leader' || m.role === 'vice_leader';
    }
  }
  if (sess && sess.localAdmin) {
    who.localAdmin = sess.localAdmin;
    who.isAdmin = true; who.canAnnounce = true;
  }
  if (sess && sess.pendingGoogle && !who.member) who.pendingGoogle = sess.pendingGoogle;
  return who;
}

function googleConfig(env = process.env) {
  if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return null;
  return {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    callback: env.GOOGLE_CALLBACK_URL || 'https://chapel-clean.pgninja.com/auth/google/callback',
  };
}

function googleAuthUrl(cfg, state) {
  const p = new URLSearchParams({
    client_id: cfg.clientId, redirect_uri: cfg.callback, response_type: 'code',
    scope: 'openid email profile', state, prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
}

async function googleExchange(cfg, code, fetchImpl = fetch) {
  const tokenRes = await fetchImpl('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: cfg.clientId, client_secret: cfg.clientSecret, redirect_uri: cfg.callback, grant_type: 'authorization_code' }),
  });
  if (!tokenRes.ok) throw new Error(`token exchange failed: ${tokenRes.status}`);
  const tok = await tokenRes.json();
  const infoRes = await fetchImpl('https://openidconnect.googleapis.com/v1/userinfo', { headers: { Authorization: `Bearer ${tok.access_token}` } });
  if (!infoRes.ok) throw new Error(`userinfo failed: ${infoRes.status}`);
  const info = await infoRes.json();
  if (!info.sub || !info.email || info.email_verified === false) throw new Error('Google 帳號 Email 未驗證');
  return { sub: String(info.sub), email: String(info.email).toLowerCase(), name: info.name || info.email.split('@')[0], picture: info.picture || null };
}

// Google 登入後的帳號綁定規則
function linkGoogleProfile(db, prof) {
  let m = db.prepare('SELECT * FROM members WHERE google_sub = ?').get(prof.sub);
  if (m) {
    db.prepare('UPDATE members SET avatar = ?, email = COALESCE(email, ?) WHERE id = ?').run(prof.picture, prof.email, m.id);
    return { member: db.prepare('SELECT * FROM members WHERE id = ?').get(m.id), how: 'existing' };
  }
  m = db.prepare('SELECT * FROM members WHERE lower(email) = ? AND google_sub IS NULL ORDER BY active DESC, id LIMIT 1').get(prof.email);
  if (m) {
    db.prepare('UPDATE members SET google_sub = ?, avatar = ?, active = 1 WHERE id = ?').run(prof.sub, prof.picture, m.id);
    return { member: db.prepare('SELECT * FROM members WHERE id = ?').get(m.id), how: 'email' };
  }
  if (isSuperEmail(prof.email)) {
    const r = db.prepare('INSERT INTO members(name, email, google_sub, avatar, is_admin, group_name) VALUES (?,?,?,?,1,?)')
      .run(prof.name, prof.email, prof.sub, prof.picture, '管理');
    return { member: db.prepare('SELECT * FROM members WHERE id = ?').get(r.lastInsertRowid), how: 'superadmin' };
  }
  return { member: null, how: 'pending' };
}

function newState() { return crypto.randomBytes(16).toString('hex'); }

module.exports = { SqliteStore, resolveWho, googleConfig, googleAuthUrl, googleExchange, linkGoogleProfile, newState, isSuperMember, isSuperEmail, SUPERADMIN_EMAIL };
