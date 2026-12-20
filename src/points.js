'use strict';
// 點數與里程碑（搞笑稱號）引擎
const { diffDays, utcToTaipeiDate } = require('./dates');

const ACHIEVEMENT_BONUS = 5;
const CATEGORY_LABEL = {
  toilet_m: '男廁', toilet_f: '女廁', kitchen: '廚房', carpet: '地毯', hall: '康樂廳',
  stairs: '樓梯', entrance: '出入口', auditorium: '大會堂', classroom: '教室',
};

// tier: 1 銅 2 銀 3 金 4 彩虹
const MILESTONES = [
  { code: 'first', title: '初出茅廬小忍者', desc: '完成第一次打掃', icon: 'broom', tier: 1, test: s => s.total >= 1 },
  { code: 'total5', title: '掃帚見習生', desc: '累計完成 5 次打掃', icon: 'broom', tier: 2, test: s => s.total >= 5 },
  { code: 'total10', title: '抹布上忍', desc: '累計完成 10 次打掃', icon: 'shuriken', tier: 3, test: s => s.total >= 10 },
  { code: 'total25', title: '清潔影分身', desc: '累計完成 25 次打掃', icon: 'shuriken', tier: 4, test: s => s.total >= 25 },
  { code: 'total50', title: '打掃之影', desc: '累計完成 50 次打掃', icon: 'crown', tier: 4, test: s => s.total >= 50 },
  { code: 'mtoilet3', title: '男廁守門員', desc: '累計打掃男廁 3 次', icon: 'toilet-m', tier: 2, test: s => (s.cat.toilet_m || 0) >= 3 },
  { code: 'mtoilet10', title: '小便斗風之子', desc: '累計打掃男廁 10 次', icon: 'toilet-m', tier: 4, test: s => (s.cat.toilet_m || 0) >= 10 },
  { code: 'ftoilet3', title: '女廁玫瑰騎士', desc: '累計打掃女廁 3 次', icon: 'toilet-f', tier: 2, test: s => (s.cat.toilet_f || 0) >= 3 },
  { code: 'ftoilet10', title: '化妝室女王陛下', desc: '累計打掃女廁 10 次', icon: 'toilet-f', tier: 4, test: s => (s.cat.toilet_f || 0) >= 10 },
  { code: 'toilet5', title: '馬桶低語者', desc: '累計打掃任何廁所 5 次', icon: 'toilet-m', tier: 3, test: s => (s.cat.toilet_m || 0) + (s.cat.toilet_f || 0) >= 5 },
  { code: 'bothtoilets', title: '男女通吃清潔王', desc: '男廁、女廁都打掃過', icon: 'toilet-f', tier: 2, test: s => (s.cat.toilet_m || 0) >= 1 && (s.cat.toilet_f || 0) >= 1 },
  { code: 'kitchen5', title: '廚房結界師', desc: '累計打掃廚房 5 次', icon: 'kitchen', tier: 3, test: s => (s.cat.kitchen || 0) >= 5 },
  { code: 'stairs5', title: '樓梯無限城', desc: '累計打掃樓梯 5 次', icon: 'stairs', tier: 3, test: s => (s.cat.stairs || 0) >= 5 },
  { code: 'carpet5', title: '吸塵器之聲', desc: '累計吸地毯 5 次', icon: 'carpet', tier: 3, test: s => (s.cat.carpet || 0) >= 5 },
  { code: 'floors4', title: '全樓層通行證', desc: '在 4 個不同樓層打掃過', icon: 'map', tier: 3, test: s => s.floors >= 4 },
  { code: 'distinct8', title: '百變清潔忍者', desc: '打掃過 8 個不同區域', icon: 'shuriken', tier: 3, test: s => s.distinct >= 8 },
  { code: 'early3', title: '早鳥不怕蟲', desc: `提早完成打掃 3 次`, icon: 'sun', tier: 2, test: s => s.early >= 3 },
  { code: 'lastminute3', title: '死線衝刺王', desc: '在截止當天才完成 3 次', icon: 'clock', tier: 2, test: s => s.lastMinute >= 3 },
  { code: 'streak3', title: '不鏽鋼鐵人', desc: '連續 3 期都有完成打掃', icon: 'flame', tier: 3, test: s => s.streak >= 3 },
  { code: 'streak6', title: '人形永動機', desc: '連續 6 期都有完成打掃', icon: 'flame', tier: 4, test: s => s.streak >= 6 },
  { code: 'double', title: '加班魂燃燒中', desc: '同一期完成 2 個以上區域', icon: 'flame', tier: 2, test: s => s.maxPerPeriod >= 2 },
  { code: 'secondary3', title: '次要區域救火隊', desc: '完成次要打掃項目 3 次', icon: 'shield', tier: 2, test: s => s.secondary >= 3 },
  { code: 'photo3', title: '打掃攝影師', desc: '回報時附照片 3 次', icon: 'camera', tier: 1, test: s => s.photos >= 3 },
  { code: 'meetup3', title: '揪團小隊長', desc: '發起 3 次一起打掃的邀約', icon: 'users', tier: 2, test: s => s.meetups >= 3 },
  { code: 'notes5', title: '留言板情報員', desc: '留下 5 則留言', icon: 'chat', tier: 1, test: s => s.notes >= 5 },
];

function areaMilestones(db) {
  return db.prepare('SELECT id, name, icon, title3 FROM areas WHERE title3 IS NOT NULL AND title3 <> ?').all('').map(a => ({
    code: `area3:${a.id}`, title: a.title3, desc: `累計打掃「${a.name}」3 次`, icon: a.icon, tier: 3,
    test: s => (s.area[a.id] || 0) >= 3,
  }));
}

function allMilestones(db) { return [...MILESTONES, ...areaMilestones(db)]; }

function memberStats(db, memberId, earlyDays = 2) {
  const rows = db.prepare(`SELECT c.id, c.period_id, c.photo, c.done_at, a.id AS area_id, a.category, a.floor, a.priority, p.deadline
    FROM claims c JOIN areas a ON a.id = c.area_id JOIN periods p ON p.id = c.period_id
    WHERE c.member_id = ? AND c.status = 'done'`).all(memberId);
  const s = { total: rows.length, cat: {}, area: {}, distinct: 0, floors: 0, early: 0, lastMinute: 0, secondary: 0, photos: 0, streak: 0, maxPerPeriod: 0, meetups: 0, notes: 0 };
  const floors = new Set(); const perPeriod = {};
  for (const r of rows) {
    s.cat[r.category] = (s.cat[r.category] || 0) + 1;
    s.area[r.area_id] = (s.area[r.area_id] || 0) + 1;
    if (r.floor && r.floor !== '全') floors.add(r.floor);
    if (r.priority === 2) s.secondary++;
    if (r.photo) s.photos++;
    const doneDate = utcToTaipeiDate(r.done_at);
    if (doneDate) {
      const d = diffDays(r.deadline, doneDate);
      if (d >= earlyDays) s.early++;
      if (d === 0) s.lastMinute++;
    }
    perPeriod[r.period_id] = (perPeriod[r.period_id] || 0) + 1;
  }
  s.distinct = Object.keys(s.area).length;
  s.floors = floors.size;
  s.maxPerPeriod = Math.max(0, ...Object.values(perPeriod));
  // 連續期數：依截止日排序，計算最長連續有完成的期數
  const periods = db.prepare('SELECT id FROM periods ORDER BY deadline, id').all();
  let run = 0;
  for (const p of periods) { if (perPeriod[p.id]) { run++; s.streak = Math.max(s.streak, run); } else run = 0; }
  s.meetups = db.prepare("SELECT COUNT(*) n FROM messages WHERE author_id = ? AND kind = 'meetup' AND deleted = 0").get(memberId).n;
  s.notes = db.prepare('SELECT COUNT(*) n FROM messages WHERE author_id = ? AND deleted = 0').get(memberId).n;
  return s;
}

// 重新計算成員的成就：新增符合的、移除不再符合的（例如回報被撤銷），回傳新解鎖清單
function evaluateMember(db, memberId, earlyDays = 2) {
  const s = memberStats(db, memberId, earlyDays);
  const all = allMilestones(db);
  const have = new Set(db.prepare('SELECT code FROM achievements WHERE member_id = ?').all(memberId).map(r => r.code));
  const unlocked = [];
  for (const m of all) {
    const ok = m.test(s);
    if (ok && !have.has(m.code)) {
      db.prepare('INSERT INTO achievements(member_id, code) VALUES (?, ?)').run(memberId, m.code);
      db.prepare('INSERT INTO point_ledger(member_id, points, reason) VALUES (?, ?, ?)').run(memberId, ACHIEVEMENT_BONUS, `achievement:${m.code}`);
      unlocked.push({ code: m.code, title: m.title, desc: m.desc, icon: m.icon, tier: m.tier });
    } else if (!ok && have.has(m.code)) {
      db.prepare('DELETE FROM achievements WHERE member_id = ? AND code = ?').run(memberId, m.code);
      db.prepare('DELETE FROM point_ledger WHERE member_id = ? AND reason = ?').run(memberId, `achievement:${m.code}`);
      const mem = db.prepare('SELECT display_title FROM members WHERE id = ?').get(memberId);
      if (mem && mem.display_title === m.code) db.prepare('UPDATE members SET display_title = NULL WHERE id = ?').run(memberId);
    }
  }
  return unlocked;
}

// 完成打掃時的點數明細
function completionPoints(db, claim, area, period, doneDate, earlyDays = 2) {
  const items = [{ points: area.points, reason: `完成「${area.name}」` }];
  if (diffDays(period.deadline, doneDate) >= earlyDays) items.push({ points: 3, reason: '早鳥加碼' });
  if (claim.photo) items.push({ points: 2, reason: '附照片回報' });
  if (area.priority === 2) items.push({ points: 2, reason: '次要區域熱心加碼' });
  const prev = db.prepare("SELECT COUNT(*) n FROM claims WHERE member_id = ? AND status = 'done' AND id <> ?").get(claim.member_id, claim.id).n;
  if (prev === 0) items.push({ points: 5, reason: '首次打掃見面禮' });
  return items;
}

function memberPoints(db, memberId) {
  return db.prepare('SELECT COALESCE(SUM(points), 0) p FROM point_ledger WHERE member_id = ?').get(memberId).p;
}

module.exports = { MILESTONES, CATEGORY_LABEL, ACHIEVEMENT_BONUS, allMilestones, memberStats, evaluateMember, completionPoints, memberPoints };
