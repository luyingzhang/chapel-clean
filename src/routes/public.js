'use strict';
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { tx } = require('../db');
const { clean } = require('../security');
const { todayStr, fullDate, shortDate, addDays } = require('../dates');
const { evaluateMember, completionPoints, memberPoints, allMilestones, memberStats, CATEGORY_LABEL } = require('../points');
const { publicMember, actingMember, viaOf, requireAnnounce, wrap, HttpError } = require('./helpers');
const { googleConfig } = require('../auth');

const IMG_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/heic': '.heic', 'image/heif': '.heif' };

module.exports = function publicRoutes(app, ctx) {
  const { db, getSetting } = ctx;
  const earlyDays = () => parseInt(getSetting('early_bird_days') || '2', 10);

  const upload = multer({
    storage: multer.diskStorage({
      destination: ctx.uploadDir,
      filename: (req, file, cb) => cb(null, crypto.randomBytes(12).toString('hex') + (IMG_EXT[file.mimetype] || '.img')),
    }),
    limits: { fileSize: 6 * 1024 * 1024, files: 1, fields: 10 },
    fileFilter: (req, file, cb) => cb(IMG_EXT[file.mimetype] ? null : new HttpError(400, '只能上傳 JPG、PNG、WebP 或 HEIC 照片'), !!IMG_EXT[file.mimetype]),
  });

  function writeGuard(req) {
    if (!ctx.limit.write(`w:${req.ip}`)) throw new HttpError(429, '操作太頻繁，請稍候再試');
  }

  function claimsFor(periodId) {
    return db.prepare(`SELECT c.*, m.name AS member_name, m.display_title FROM claims c JOIN members m ON m.id = c.member_id
      WHERE c.period_id = ? ORDER BY c.claimed_at`).all(periodId);
  }

  function claimView(c) {
    return {
      id: c.id, area_id: c.area_id, member_id: c.member_id, member_name: c.member_name,
      status: c.status, progress: c.progress, note: c.note, photo: c.photo ? `/uploads/${c.photo}` : null,
      points: c.points_awarded, cheer: c.cheer, claimed_at: c.claimed_at, done_at: c.done_at, via: c.via,
    };
  }

  function periodView(p) {
    const today = todayStr();
    return { ...p, deadline_full: fullDate(p.deadline), deadline_short: shortDate(p.deadline), days_left: Math.round((Date.parse(p.deadline) - Date.parse(today)) / 86400000) };
  }

  app.get('/api/bootstrap', (req, res) => {
    const period = ctx.currentPeriod();
    const areas = db.prepare('SELECT * FROM areas WHERE active = 1 ORDER BY priority, sort').all();
    const claims = claimsFor(period.id).map(claimView);
    const members = db.prepare('SELECT * FROM members WHERE active = 1 ORDER BY id').all().map(m => publicMember(db, m));
    const ann = db.prepare('SELECT id, author_name, title, body, pinned, created_at FROM announcements WHERE deleted = 0 ORDER BY pinned DESC, id DESC LIMIT 5').all();
    const doneAreas = new Set(claims.filter(c => c.status === 'done').map(c => c.area_id));
    res.json({
      site_name: getSetting('site_name'), supply_note: getSetting('supply_note'),
      period: periodView(period),
      areas: areas.map(a => ({ ...a, claims: claims.filter(c => c.area_id === a.id) })),
      members, announcements: ann,
      stats: { areas: areas.length, claimed: new Set(claims.map(c => c.area_id)).size, done: doneAreas.size },
      ai_enabled: ctx.ai.enabled, google_enabled: !!googleConfig(),
      categories: CATEGORY_LABEL,
    });
  });

  // 認領區域
  app.post('/api/claims', wrap((req, res) => {
    writeGuard(req);
    const period = ctx.currentPeriod();
    const area = db.prepare('SELECT * FROM areas WHERE id = ? AND active = 1').get(Number(req.body.area_id));
    if (!area) throw new HttpError(404, '找不到這個區域');
    const member = actingMember(req, db, req.body.member_id);
    const existing = db.prepare('SELECT * FROM claims WHERE period_id = ? AND area_id = ? AND member_id = ?').get(period.id, area.id, member.id);
    if (existing) throw new HttpError(409, '你已經認領過這個區域了');
    const n = db.prepare('SELECT COUNT(*) n FROM claims WHERE period_id = ? AND area_id = ?').get(period.id, area.id).n;
    if (n >= area.capacity && !req.body.force) throw new HttpError(409, `此區建議 ${area.capacity} 人，已經額滿。仍要加入協助嗎？`);
    const r = db.prepare('INSERT INTO claims(period_id, area_id, member_id, via) VALUES (?,?,?,?)').run(period.id, area.id, member.id, viaOf(req, member));
    ctx.audit(req, 'claim', { claim_id: Number(r.lastInsertRowid), area: area.name, member: member.name });
    res.json({ ok: true, claim_id: Number(r.lastInsertRowid) });
  }));

  function loadClaim(id) {
    const c = db.prepare('SELECT * FROM claims WHERE id = ?').get(Number(id));
    if (!c) throw new HttpError(404, '找不到這筆認領');
    return c;
  }

  function assertOwner(req, claim, requestedId) {
    const m = actingMember(req, db, requestedId || claim.member_id);
    if (m.id !== claim.member_id && !req.who.isAdmin) throw new HttpError(403, '只有認領人可以更新這筆紀錄');
    return m;
  }

  function undoCompletion(claim) {
    db.prepare('DELETE FROM point_ledger WHERE claim_id = ?').run(claim.id);
    db.prepare("UPDATE claims SET status = 'in_progress', done_at = NULL, points_awarded = 0 WHERE id = ?").run(claim.id);
    evaluateMember(db, claim.member_id, earlyDays());
  }

  // 回報進度（可附照片，multipart/form-data）
  app.post('/api/claims/:id/report', (req, res, next) => {
    if (!ctx.limit.upload(`u:${req.ip}`)) return res.status(429).json({ error: '上傳太頻繁，請稍候再試' });
    upload.single('photo')(req, res, err => (err ? next(err.code === 'LIMIT_FILE_SIZE' ? new HttpError(400, '照片不能超過 6MB') : err) : next()));
  }, wrap((req, res) => {
    const claim = loadClaim(req.params.id);
    const period = db.prepare('SELECT * FROM periods WHERE id = ?').get(claim.period_id);
    assertOwner(req, claim, req.body.member_id);
    const progress = Math.max(0, Math.min(100, parseInt(req.body.progress, 10) || 0));
    const note = req.body.note !== undefined ? clean(req.body.note, 300) : claim.note;
    const photo = req.file ? req.file.filename : claim.photo;
    let result = { ok: true, points: 0, items: [], unlocked: [] };
    tx(db, () => {
      if (claim.status === 'done' && progress < 100) undoCompletion(claim);
      const status = progress >= 100 ? 'done' : progress > 0 ? 'in_progress' : 'claimed';
      db.prepare('UPDATE claims SET progress = ?, note = ?, photo = ? WHERE id = ?').run(progress, note, photo, claim.id);
      if (status === 'done' && claim.status !== 'done') {
        const area = db.prepare('SELECT * FROM areas WHERE id = ?').get(claim.area_id);
        const doneDate = todayStr();
        const updated = { ...claim, photo };
        const items = completionPoints(db, updated, area, period, doneDate, earlyDays());
        const ins = db.prepare('INSERT INTO point_ledger(member_id, points, reason, claim_id) VALUES (?,?,?,?)');
        for (const it of items) ins.run(claim.member_id, it.points, it.reason, claim.id);
        const total = items.reduce((s, i) => s + i.points, 0);
        db.prepare("UPDATE claims SET status = 'done', done_at = datetime('now'), points_awarded = ? WHERE id = ?").run(total, claim.id);
        const unlocked = evaluateMember(db, claim.member_id, earlyDays());
        result = { ok: true, points: total, items, unlocked, total_points: memberPoints(db, claim.member_id) };
      } else if (status !== 'done') {
        db.prepare('UPDATE claims SET status = ? WHERE id = ?').run(status, claim.id);
      }
    });
    ctx.audit(req, 'report', { claim_id: claim.id, progress });
    res.json(result);
  }));

  // 放棄認領
  app.delete('/api/claims/:id', wrap((req, res) => {
    writeGuard(req);
    const claim = loadClaim(req.params.id);
    assertOwner(req, claim, req.query.member_id);
    if (claim.status === 'done' && !req.who.isAdmin) throw new HttpError(400, '已完成的紀錄只能由管理者撤銷');
    tx(db, () => {
      db.prepare('DELETE FROM point_ledger WHERE claim_id = ?').run(claim.id);
      db.prepare('DELETE FROM claims WHERE id = ?').run(claim.id);
      evaluateMember(db, claim.member_id, earlyDays());
    });
    ctx.audit(req, 'unclaim', { claim_id: claim.id });
    res.json({ ok: true });
  }));

  // AI 忍者鼓勵語（完成後才可產生，每筆一次，費用計入該成員）
  app.post('/api/claims/:id/cheer', wrap(async (req, res) => {
    writeGuard(req);
    const claim = loadClaim(req.params.id);
    if (claim.status !== 'done') throw new HttpError(400, '完成打掃後才能召喚 AI 忍者');
    if (claim.cheer) return res.json({ cheer: claim.cheer, cached: true });
    assertOwner(req, claim, req.body.member_id);
    const area = db.prepare('SELECT * FROM areas WHERE id = ?').get(claim.area_id);
    const member = db.prepare('SELECT * FROM members WHERE id = ?').get(claim.member_id);
    const { text } = await ctx.ai.complete({
      feature: 'cheer', memberId: member.id, actor: member.name, maxTokens: 600,
      system: `你是教會打掃小組平台「${getSetting('site_name')}」的吉祥物忍者。用繁體中文、溫暖幽默的語氣，寫 2 句以內（60 字內）的感謝與鼓勵。不使用 emoji、不使用表情符號、不提宗教以外的敏感話題。`,
      prompt: `${member.name} 剛完成了「${area.name}」的打掃（${area.description.slice(0, 80)}）。請給他一句忍者風格的感謝。`,
    });
    const cheer = text.replace(/\p{Extended_Pictographic}/gu, '').slice(0, 200);
    db.prepare('UPDATE claims SET cheer = ? WHERE id = ?').run(cheer, claim.id);
    res.json({ cheer });
  }));

  // 排行榜
  app.get('/api/leaderboard', (req, res) => {
    const period = ctx.currentPeriod();
    const rows = db.prepare(`SELECT m.*, COALESCE((SELECT SUM(points) FROM point_ledger l WHERE l.member_id = m.id), 0) AS points,
        (SELECT COUNT(*) FROM claims c WHERE c.member_id = m.id AND c.status = 'done') AS done_count,
        (SELECT COUNT(*) FROM achievements a WHERE a.member_id = m.id) AS badge_count,
        COALESCE((SELECT SUM(l.points) FROM point_ledger l JOIN claims c ON c.id = l.claim_id WHERE l.member_id = m.id AND c.period_id = ?), 0) AS period_points
      FROM members m WHERE m.active = 1 ORDER BY points DESC, done_count DESC, m.id`).all(period.id);
    res.json(rows.map(r => ({ ...publicMember(db, r), points: r.points, done_count: r.done_count, badge_count: r.badge_count, period_points: r.period_points })));
  });

  // 個人頁：點數、成就、紀錄
  app.get('/api/members/:id', (req, res) => {
    const m = db.prepare('SELECT * FROM members WHERE id = ?').get(Number(req.params.id));
    if (!m) return res.status(404).json({ error: '找不到成員' });
    const have = new Map(db.prepare('SELECT code, unlocked_at FROM achievements WHERE member_id = ?').all(m.id).map(r => [r.code, r.unlocked_at]));
    const s = memberStats(db, m.id, earlyDays());
    const milestones = allMilestones(db).map(x => ({ code: x.code, title: x.title, desc: x.desc, icon: x.icon, tier: x.tier, unlocked: have.has(x.code), unlocked_at: have.get(x.code) || null }));
    const ledger = db.prepare('SELECT points, reason, created_at FROM point_ledger WHERE member_id = ? ORDER BY id DESC LIMIT 30').all(m.id)
      .map(l => ({ ...l, reason: l.reason.startsWith('achievement:') ? `解鎖稱號「${(milestones.find(x => `achievement:${x.code}` === l.reason) || {}).title || ''}」` : l.reason }));
    const history = db.prepare(`SELECT c.id, c.status, c.progress, c.points_awarded, c.done_at, a.name AS area_name, p.title AS period_title
      FROM claims c JOIN areas a ON a.id = c.area_id JOIN periods p ON p.id = c.period_id WHERE c.member_id = ? ORDER BY c.id DESC LIMIT 50`).all(m.id);
    res.json({ member: { ...publicMember(db, m), points: memberPoints(db, m.id) }, stats: { total: s.total, distinct: s.distinct, streak: s.streak, early: s.early }, milestones, ledger, history });
  });

  app.put('/api/members/:id/title', wrap((req, res) => {
    const m = actingMember(req, db, req.params.id);
    const code = req.body.code ? String(req.body.code) : null;
    if (code && !db.prepare('SELECT 1 FROM achievements WHERE member_id = ? AND code = ?').get(m.id, code)) throw new HttpError(400, '還沒解鎖這個稱號');
    db.prepare('UPDATE members SET display_title = ? WHERE id = ?').run(code, m.id);
    res.json({ ok: true });
  }));

  // ---------- 留言 ----------
  function visibleMessagesSql(req) {
    const w = req.who;
    const conds = ["m.visibility = 'public'"];
    const args = [];
    if (w.member) { conds.push('(m.visibility = \'private\' AND (m.recipient_id = ? OR m.author_id = ?))'); args.push(w.member.id, w.member.id); }
    if (w.canAnnounce) conds.push("m.visibility = 'leaders'");
    else if (w.member) { conds.push("(m.visibility = 'leaders' AND m.author_id = ?)"); args.push(w.member.id); }
    return { where: `m.deleted = 0 AND (${conds.join(' OR ')})`, args };
  }

  app.get('/api/messages', (req, res) => {
    const { where, args } = visibleMessagesSql(req);
    let extra = ''; const extraArgs = [];
    if (req.query.area_id) { extra = ' AND m.area_id = ?'; extraArgs.push(Number(req.query.area_id)); }
    const rows = db.prepare(`SELECT m.*, a.name AS area_name, r.name AS recipient_name FROM messages m
      LEFT JOIN areas a ON a.id = m.area_id LEFT JOIN members r ON r.id = m.recipient_id
      WHERE ${where}${extra} ORDER BY m.id DESC LIMIT 150`).all(...args, ...extraArgs);
    const joins = db.prepare('SELECT j.message_id, mem.id, mem.name FROM meetup_joins j JOIN members mem ON mem.id = j.member_id').all();
    res.json(rows.map(r => ({
      id: r.id, author_id: r.author_id, author_name: r.author_name, visibility: r.visibility, kind: r.kind,
      recipient_id: r.recipient_id, recipient_name: r.recipient_name, area_id: r.area_id, area_name: r.area_name,
      meet_at: r.meet_at, body: r.body, resolved: r.resolved, created_at: r.created_at,
      joiners: joins.filter(j => j.message_id === r.id).map(j => ({ id: j.id, name: j.name })),
    })));
  });

  app.post('/api/messages', wrap((req, res) => {
    writeGuard(req);
    const body = clean(req.body.body, 500);
    if (!body) throw new HttpError(400, '請輸入留言內容');
    const visibility = ['public', 'private', 'leaders'].includes(req.body.visibility) ? req.body.visibility : 'public';
    const kind = ['note', 'meetup', 'supply'].includes(req.body.kind) ? req.body.kind : 'note';
    if (visibility !== 'public' && !req.who.member) throw new HttpError(401, '私下留言需要先用 Google 登入，對方才能安全地收到');
    const author = actingMember(req, db, req.body.member_id);
    let recipient = null;
    if (visibility === 'private') {
      recipient = db.prepare('SELECT * FROM members WHERE id = ? AND active = 1').get(Number(req.body.recipient_id));
      if (!recipient) throw new HttpError(400, '請選擇要私訊的對象');
    }
    let meetAt = null;
    if (kind === 'meetup') {
      meetAt = clean(req.body.meet_at, 20);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(meetAt)) throw new HttpError(400, '請選擇邀約時間');
    }
    const areaId = req.body.area_id ? Number(req.body.area_id) : null;
    const period = ctx.currentPeriod();
    const r = db.prepare('INSERT INTO messages(author_id, author_name, visibility, recipient_id, kind, area_id, period_id, meet_at, body) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(author.id, author.name, visibility, recipient ? recipient.id : null, kind, areaId, period.id, meetAt, body);
    if (kind === 'meetup') db.prepare('INSERT OR IGNORE INTO meetup_joins(message_id, member_id) VALUES (?, ?)').run(r.lastInsertRowid, author.id);
    const unlocked = evaluateMember(db, author.id, earlyDays());
    ctx.audit(req, 'message', { id: Number(r.lastInsertRowid), kind, visibility });
    res.json({ ok: true, id: Number(r.lastInsertRowid), unlocked });
  }));

  app.post('/api/messages/:id/join', wrap((req, res) => {
    writeGuard(req);
    const msg = db.prepare("SELECT * FROM messages WHERE id = ? AND kind = 'meetup' AND deleted = 0").get(Number(req.params.id));
    if (!msg) throw new HttpError(404, '找不到這個邀約');
    const m = actingMember(req, db, req.body.member_id);
    const had = db.prepare('SELECT 1 FROM meetup_joins WHERE message_id = ? AND member_id = ?').get(msg.id, m.id);
    if (had) db.prepare('DELETE FROM meetup_joins WHERE message_id = ? AND member_id = ?').run(msg.id, m.id);
    else db.prepare('INSERT INTO meetup_joins(message_id, member_id) VALUES (?, ?)').run(msg.id, m.id);
    res.json({ ok: true, joined: !had });
  }));

  app.post('/api/messages/:id/resolve', requireAnnounce, (req, res) => {
    db.prepare('UPDATE messages SET resolved = 1 - resolved WHERE id = ?').run(Number(req.params.id));
    res.json({ ok: true });
  });

  app.delete('/api/messages/:id', wrap((req, res) => {
    const msg = db.prepare('SELECT * FROM messages WHERE id = ?').get(Number(req.params.id));
    if (!msg) throw new HttpError(404, '找不到留言');
    const mine = req.who.member && req.who.member.id === msg.author_id;
    if (!mine && !req.who.canAnnounce) throw new HttpError(403, '只能刪除自己的留言');
    db.prepare('UPDATE messages SET deleted = 1 WHERE id = ?').run(msg.id);
    ctx.audit(req, 'message_delete', { id: msg.id });
    res.json({ ok: true });
  }));

  // ---------- 公告 ----------
  app.get('/api/announcements', (req, res) => {
    res.json(db.prepare('SELECT id, author_name, title, body, pinned, created_at FROM announcements WHERE deleted = 0 ORDER BY pinned DESC, id DESC LIMIT 50').all());
  });

  app.post('/api/announcements', requireAnnounce, wrap((req, res) => {
    const title = clean(req.body.title, 80); const body = clean(req.body.body, 2000);
    if (!title || !body) throw new HttpError(400, '請輸入標題與內容');
    const w = req.who;
    const name = w.member ? `${w.member.name}（${{ leader: '組長', vice_leader: '副組長' }[w.member.role] || '管理者'}）` : '管理者';
    const r = db.prepare('INSERT INTO announcements(author_id, author_name, title, body, pinned) VALUES (?,?,?,?,?)')
      .run(w.member ? w.member.id : null, name, title, body, req.body.pinned ? 1 : 0);
    ctx.audit(req, 'announce', { id: Number(r.lastInsertRowid), title });
    res.json({ ok: true, id: Number(r.lastInsertRowid) });
  }));

  app.put('/api/announcements/:id', requireAnnounce, (req, res) => {
    if (req.body.pinned !== undefined) db.prepare('UPDATE announcements SET pinned = ? WHERE id = ?').run(req.body.pinned ? 1 : 0, Number(req.params.id));
    res.json({ ok: true });
  });

  app.delete('/api/announcements/:id', requireAnnounce, (req, res) => {
    db.prepare('UPDATE announcements SET deleted = 1 WHERE id = ?').run(Number(req.params.id));
    ctx.audit(req, 'announce_delete', { id: Number(req.params.id) });
    res.json({ ok: true });
  });

  app.post('/api/announcements/ai-draft', requireAnnounce, wrap(async (req, res) => {
    const topic = clean(req.body.topic, 300) || '提醒大家本週打掃';
    const period = ctx.currentPeriod();
    const open = db.prepare(`SELECT a.name FROM areas a WHERE a.active = 1 AND (SELECT COUNT(*) FROM claims c WHERE c.area_id = a.id AND c.period_id = ?) < a.capacity`).all(period.id).map(r => r.name);
    const w = req.who;
    const { text } = await ctx.ai.complete({
      feature: 'announcement_draft', memberId: w.member ? w.member.id : null, actor: w.member ? w.member.name : `admin:${w.localAdmin}`, maxTokens: 1200,
      system: '你替教會打掃小組的組長擬公告。用繁體中文，親切、簡潔，150 字以內。第一行是標題（不加任何符號），之後是內文。不使用 emoji 或表情符號。',
      prompt: `主題：${topic}\n本期：${period.title}，截止 ${fullDate(period.deadline)}\n尚未認領：${open.join('、') || '無'}`,
    });
    const clean2 = text.replace(/\p{Extended_Pictographic}/gu, '');
    const [first, ...rest] = clean2.split('\n');
    res.json({ title: first.replace(/^[#\s*標題：:]+/, '').slice(0, 80), body: rest.join('\n').trim() });
  }));

  // 截止日行事曆檔（.ics），手機可一鍵加入行事曆
  app.get('/api/period.ics', (req, res) => {
    const p = ctx.currentPeriod();
    const d = p.deadline.replace(/-/g, '');
    const next = addDays(p.deadline, 1).replace(/-/g, '');
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//chapel-clean//ZH-TW', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
      `UID:period-${p.id}@chapel-clean.pgninja.com`, `DTSTAMP:${stamp}`, `DTSTART;VALUE=DATE:${d}`, `DTEND;VALUE=DATE:${next}`,
      `SUMMARY:${String(ctx.getSetting('site_name')).replace(/[\r\n,;\\]/g, ' ')}：${p.title} 截止`, `DESCRIPTION:記得完成認領的打掃區域並回報 ${ctx.baseUrl}`, `URL:${ctx.baseUrl}`,
      'BEGIN:VALARM', 'TRIGGER:-P1D', 'ACTION:DISPLAY', 'DESCRIPTION:明天是打掃截止日', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    res.set('Content-Type', 'text/calendar; charset=utf-8').set('Content-Disposition', `attachment; filename="chapel-clean-${p.deadline}.ics"`).send(ics);
  });

  // 給 LINE 群組貼上的文字摘要
  app.get('/api/share-text', (req, res) => {
    res.json({ text: shareText(ctx) });
  });

  app.locals.shareText = () => shareText(ctx);
};

function shareText(ctx) {
  const { db } = ctx;
  const p = ctx.currentPeriod();
  const areas = db.prepare('SELECT * FROM areas WHERE active = 1 ORDER BY priority, sort').all();
  const counts = db.prepare("SELECT area_id, COUNT(*) n, SUM(status = 'done') d FROM claims WHERE period_id = ? GROUP BY area_id").all(p.id);
  const by = Object.fromEntries(counts.map(c => [c.area_id, c]));
  const open = areas.filter(a => !by[a.id] || by[a.id].n < a.capacity).map(a => `・${a.name}${by[a.id] ? `（還差 ${a.capacity - by[a.id].n} 人）` : ''}`);
  const done = areas.filter(a => by[a.id] && by[a.id].d > 0).length;
  return [`【${ctx.getSetting('site_name')}】${p.title}`, `截止：${fullDate(p.deadline)}`, `進度：${done}/${areas.length} 區已完成`, '',
    open.length ? `還沒有人認領：\n${open.join('\n')}` : '所有區域都有人認領了，感謝大家！', '', `認領與回報：${ctx.baseUrl}`].join('\n');
}
