'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const { openDb } = require('./db');
const { SqliteStore, resolveWho } = require('./auth');
const { AiService } = require('./ai');
const { ipHash, rateLimiter } = require('./security');

function createApp(opts = {}) {
  const dataDir = opts.dataDir || process.env.DATA_DIR || path.join(__dirname, '..', 'data');
  const dbFile = opts.dbFile || path.join(dataDir, 'chapel-clean.db');
  const uploadDir = path.join(dataDir, 'uploads');
  fs.mkdirSync(uploadDir, { recursive: true });
  const db = opts.db || openDb(dbFile);
  const secret = process.env.SESSION_SECRET || opts.sessionSecret || loadOrCreateSecret(dataDir);
  const baseUrl = (process.env.BASE_URL || 'http://localhost:12201').replace(/\/$/, '');

  const getSetting = k => { const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(k); return r ? r.value : null; };
  const setSetting = (k, v) => db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(k, String(v));
  const ai = new AiService(db, getSetting, opts.aiClient);

  const ctx = {
    db, getSetting, setSetting, ai, baseUrl, uploadDir, secret,
    fetch: opts.fetch || fetch,
    currentPeriod: () => db.prepare('SELECT * FROM periods WHERE is_current = 1 ORDER BY id DESC LIMIT 1').get()
      || db.prepare('SELECT * FROM periods ORDER BY id DESC LIMIT 1').get(),
    audit(req, action, detail) {
      const who = req.who || {};
      const actor = who.localAdmin ? `admin:${who.localAdmin}` : who.member ? `member:${who.member.id}:${who.member.name}` : 'anon';
      db.prepare('INSERT INTO audit_log(actor, action, detail, ip_hash) VALUES (?,?,?,?)')
        .run(actor, action, typeof detail === 'string' ? detail : JSON.stringify(detail || {}), ipHash(req.ip, secret));
    },
    limit: {
      write: rateLimiter({ windowMs: 60e3, max: 40 }),
      login: rateLimiter({ windowMs: 10 * 60e3, max: 10 }),
      upload: rateLimiter({ windowMs: 60e3, max: 10 }),
    },
  };

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        imgSrc: ["'self'", 'data:', 'https://lh3.googleusercontent.com'],
        scriptSrc: ["'self'"], scriptSrcAttr: ["'none'"], styleSrc: ["'self'"], styleSrcAttr: ["'unsafe-inline'"], connectSrc: ["'self'"],
        formAction: ["'self'", 'https://accounts.google.com'],
        upgradeInsecureRequests: baseUrl.startsWith('https') ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: baseUrl.startsWith('https'),
  }));
  app.use(express.json({ limit: '200kb' }));
  app.use(session({
    store: new SqliteStore(db), secret, name: 'cc.sid', resave: false, saveUninitialized: false, rolling: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: baseUrl.startsWith('https') ? 'auto' : false, maxAge: 60 * 86400e3 },
  }));
  app.use((req, res, next) => { req.who = resolveWho(db, req.session); next(); });

  // CSRF 防護：所有變更型請求需帶自訂標頭（跨站表單無法加），且 Origin 必須同源
  app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    if (req.get('X-Requested-With') !== 'fetch') return res.status(403).json({ error: '請求來源無效' });
    const origin = req.get('Origin');
    if (origin) {
      const host = req.get('X-Forwarded-Host') || req.get('Host');
      try { if (new URL(origin).host !== host) return res.status(403).json({ error: '請求來源無效' }); } catch { return res.status(403).json({ error: '請求來源無效' }); }
    }
    next();
  });

  app.get('/healthz', (req, res) => {
    db.prepare('SELECT 1').get();
    res.json({ ok: true, name: '打掃忍者', time: new Date().toISOString() });
  });

  require('./routes/auth-routes')(app, ctx);
  require('./routes/public')(app, ctx);
  require('./routes/admin')(app, ctx);

  app.use('/uploads', express.static(uploadDir, { maxAge: '7d', fallthrough: false }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h', extensions: ['html'] }));
  app.use('/api', (req, res) => res.status(404).json({ error: '找不到這個 API' }));
  app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    const status = err.status || err.statusCode || 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? '伺服器發生錯誤' : err.message });
  });

  app.locals.ctx = ctx;
  return app;
}

function loadOrCreateSecret(dataDir) {
  const f = path.join(dataDir, '.session-secret');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch { /* 尚未建立 */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(f, s, { mode: 0o600 });
  return s;
}

module.exports = { createApp };
