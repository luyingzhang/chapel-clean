'use strict';
const { allMilestones, memberPoints } = require('../points');
const { isSuperMember } = require('../auth');

const ROLE_LABEL = { member: '組員', vice_leader: '副組長', leader: '組長' };

function titleOf(db, code) {
  if (!code) return null;
  const m = allMilestones(db).find(x => x.code === code);
  return m ? m.title : null;
}

function publicMember(db, m, full = false) {
  const out = {
    id: m.id, name: m.name, role: m.role, role_label: ROLE_LABEL[m.role] || '組員',
    title: titleOf(db, m.display_title), title_code: m.display_title || null,
    linked: !!m.google_sub, avatar: m.avatar || null, group_name: m.group_name,
  };
  if (full) {
    out.email = m.email; out.is_admin = m.is_admin === 1 || isSuperMember(m); out.is_super = isSuperMember(m);
    out.points = memberPoints(db, m.id); out.notify_email = m.notify_email;
  }
  return out;
}

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }

// 決定這次動作代表哪位成員：
// - 已登入成員：一律是自己（管理者可代他人操作）
// - 未登入：需指定 member_id；但若該成員已綁定 Google，必須登入才能代表他
function actingMember(req, db, requestedId) {
  const who = req.who;
  const id = requestedId ? Number(requestedId) : null;
  if (who.member && (!id || id === who.member.id)) return who.member;
  if (id && who.isAdmin) {
    const m = db.prepare('SELECT * FROM members WHERE id = ? AND active = 1').get(id);
    if (!m) throw new HttpError(404, '找不到這位成員');
    return m;
  }
  if (who.member) throw new HttpError(403, '你只能以自己的身分操作');
  if (!id) throw new HttpError(400, '請先選擇你的名字');
  const m = db.prepare('SELECT * FROM members WHERE id = ? AND active = 1').get(id);
  if (!m) throw new HttpError(404, '找不到這位成員');
  if (m.google_sub) throw new HttpError(403, `${m.name} 已綁定 Google 帳號，請先登入`);
  return m;
}

function viaOf(req, member) {
  if (req.who.member && req.who.member.id === member.id) return 'google';
  if (req.who.isAdmin) return 'admin';
  return 'anon';
}

const requireAdmin = (req, res, next) => (req.who.isAdmin ? next() : res.status(403).json({ error: '需要管理者權限' }));
const requireAnnounce = (req, res, next) => (req.who.canAnnounce ? next() : res.status(403).json({ error: '只有組長、副組長或管理者可以發公告' }));

// 包裝 async handler，錯誤交給 express 錯誤處理器
const wrap = fn => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);

module.exports = { publicMember, actingMember, viaOf, requireAdmin, requireAnnounce, wrap, HttpError, titleOf, ROLE_LABEL };
