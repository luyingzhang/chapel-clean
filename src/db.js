'use strict';
// 資料庫：使用 Node 內建 node:sqlite（免原生編譯）
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { hashPassword } = require('./security');
const { nextSaturday, todayStr, addDays } = require('./dates');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT,
  google_sub TEXT UNIQUE,
  avatar TEXT,
  role TEXT NOT NULL DEFAULT 'member',          -- member | vice_leader | leader
  is_admin INTEGER NOT NULL DEFAULT 0,
  group_name TEXT NOT NULL DEFAULT '第四組',
  active INTEGER NOT NULL DEFAULT 1,
  display_title TEXT,
  plan_fee INTEGER NOT NULL DEFAULT 0,          -- 每月訂閱費（新台幣），僅作財務統計
  notify_email INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS admin_accounts (
  username TEXT PRIMARY KEY, pass_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS areas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  short_name TEXT NOT NULL,
  floor TEXT NOT NULL,
  category TEXT NOT NULL,
  icon TEXT NOT NULL,
  capacity INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 1,          -- 1 優先 / 2 次要
  sort INTEGER NOT NULL DEFAULT 0,
  points INTEGER NOT NULL DEFAULT 10,
  description TEXT NOT NULL DEFAULT '',
  title3 TEXT,                                  -- 此區累計 3 次的搞笑稱號
  map_col INTEGER NOT NULL DEFAULT 1,
  map_span INTEGER NOT NULL DEFAULT 1,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS periods (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  start_date TEXT NOT NULL,
  deadline TEXT NOT NULL,
  is_current INTEGER NOT NULL DEFAULT 0,
  reminder_sent_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_id INTEGER NOT NULL REFERENCES periods(id),
  area_id INTEGER NOT NULL REFERENCES areas(id),
  member_id INTEGER NOT NULL REFERENCES members(id),
  status TEXT NOT NULL DEFAULT 'claimed',       -- claimed | in_progress | done
  progress INTEGER NOT NULL DEFAULT 0,
  note TEXT,
  photo TEXT,
  via TEXT NOT NULL DEFAULT 'anon',
  points_awarded INTEGER NOT NULL DEFAULT 0,
  cheer TEXT,
  claimed_at TEXT NOT NULL DEFAULT (datetime('now')),
  done_at TEXT,
  UNIQUE(period_id, area_id, member_id)
);
CREATE TABLE IF NOT EXISTS point_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL, points INTEGER NOT NULL, reason TEXT NOT NULL,
  claim_id INTEGER, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS achievements (
  member_id INTEGER NOT NULL, code TEXT NOT NULL,
  unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(member_id, code)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id INTEGER, author_name TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'public',    -- public | private | leaders
  recipient_id INTEGER,
  kind TEXT NOT NULL DEFAULT 'note',            -- note | meetup | supply
  area_id INTEGER, period_id INTEGER,
  meet_at TEXT,
  body TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS meetup_joins (
  message_id INTEGER NOT NULL, member_id INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY(message_id, member_id)
);
CREATE TABLE IF NOT EXISTS announcements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id INTEGER, author_name TEXT NOT NULL,
  title TEXT NOT NULL, body TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 0,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS api_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER, actor TEXT, feature TEXT NOT NULL, model TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0, cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL NOT NULL DEFAULT 0, ok INTEGER NOT NULL DEFAULT 1, error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS revenue (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER, month TEXT NOT NULL, amount_twd INTEGER NOT NULL,
  note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS email_outbox (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_id INTEGER, member_id INTEGER, to_email TEXT,
  subject TEXT NOT NULL, body TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',         -- draft | sent | failed | skipped
  error TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now')), sent_at TEXT
);
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL, action TEXT NOT NULL, detail TEXT, ip_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS sessions (sid TEXT PRIMARY KEY, sess TEXT NOT NULL, expires INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_claims_period ON claims(period_id);
CREATE INDEX IF NOT EXISTS idx_usage_created ON api_usage(created_at);
CREATE INDEX IF NOT EXISTS idx_msg_created ON messages(created_at);
`;

// 參考試算表「第四組打掃區域分配認領表」
const TOILET_DESC = '清潔馬桶：擦拭馬桶墊圈、刷洗馬桶、沖水閥及沖水按鈕擦拭。\n廁間地板清潔：馬桶周圍地板尿漬汙垢清潔、清掃廊道屑屑垃圾髒污、必要時拖地板去除髒汙。\n消毒：手把、門把、水龍頭。\n維護：維持洗手台、鏡面及窗台整潔，補充衛生紙及洗手乳等消耗品。\n最後請將垃圾集中至 2 樓打掃間，供協助丟垃圾的弟兄姊妹將垃圾帶走。';
const STAIR_DESC = '掃及拖樓梯、扶手消毒、每層樓的門把消毒並檢查環境。';

// map_col: 簡圖表格中的欄位（1~5 為樓層區域，0 = 前樓梯直欄，6 = 後樓梯直欄）
const AREAS = [
  // name, short, floor, category, icon, capacity, priority, sort, points, map_col, title3, desc
  ['2樓男廁', '2F 男廁', '2F', 'toilet_m', 'toilet-m', 1, 1, 1, 15, 1, '二樓男廁地縛靈', TOILET_DESC],
  ['2樓女廁', '2F 女廁', '2F', 'toilet_f', 'toilet-f', 1, 1, 2, 15, 2, '二樓化妝室魔法使', TOILET_DESC],
  ['3樓女廁', '3F 女廁', '3F', 'toilet_f', 'toilet-f', 1, 1, 3, 15, 2, '三樓女廁花仙子', TOILET_DESC],
  ['3樓男廁＋無障礙廁所', '3F 男廁/無障礙', '3F', 'toilet_m', 'toilet-m', 1, 1, 4, 18, 1, '三樓男廁鎮守使', TOILET_DESC + '\n（含無障礙廁所）'],
  ['廚房', '廚房', 'B1', 'kitchen', 'kitchen', 1, 1, 5, 15, 1, '冰箱考古學家', '冰箱雜物清除、流理檯洗刷、料理檯面擦拭及物件歸位；清潔地板、手把、門把、水龍頭、門面消毒；廚餘及垃圾打包至 2 樓打掃間。'],
  ['B1地毯', 'B1 地毯', 'B1', 'carpet', 'carpet', 1, 1, 6, 10, 3, '地下城吸塵勇者', '撿拾垃圾及吸地毯，維持沙發整潔，電梯內及電梯 B1－3F 牆面按鈕消毒。'],
  ['康樂廳', '康樂廳', 'B1', 'hall', 'hall', 2, 1, 7, 12, 2, '康樂廳拖把舞王', '地板清潔：用橘色除塵拖把先掃除固體雜物，有髒汙時需拖地，手把、電源開關等接觸面消毒。\n如果該週有活動已經打掃乾淨，便可再多認領其他打掃區域。'],
  ['前樓梯（掃擦拖）', '前樓梯', '全', 'stairs', 'stairs', 2, 1, 8, 12, 0, '樓梯輕功大師', STAIR_DESC],
  ['1樓出入口＋丟垃圾', '1F 出入口/垃圾', '1F', 'entrance', 'trash', 1, 1, 9, 15, 1, '垃圾袋運輸大隊長', '梯廳清掃及拖地，各樓層飲水機旁垃圾、聖餐檯後方垃圾蒐集至 2F 打掃間，並將其他打掃人員放置於此的垃圾統一裝入「新北市專用垃圾袋」內帶走丟棄。'],
  ['2樓地毯（會堂外）', '2F 地毯', '2F', 'carpet', 'carpet', 1, 1, 10, 10, 3, '會堂外紅毯巨星', '吸大廳、圖書室及兩間拉門教室地板，玻璃大門消毒擦拭，教室的手把、桌面、冷氣電燈開關消毒，白板、白板筆、板擦歸位。'],
  ['3樓地毯', '3F 地毯', '3F', 'carpet', 'carpet', 1, 1, 11, 10, 3, '三樓吸塵器指揮官', '吸廊道及教室地板，教室手把、門把、椅子扶手、桌面、白板、筆等接觸物消毒，物品歸位。'],
  ['地下女廁', 'B1 女廁', 'B1', 'toilet_f', 'toilet-f', 1, 2, 12, 15, 5, '地底女廁探險家', TOILET_DESC],
  ['地下男廁', 'B1 男廁', 'B1', 'toilet_m', 'toilet-m', 1, 2, 13, 15, 4, '地底男廁潛行者', TOILET_DESC],
  ['2樓大會堂', '大會堂', '2F', 'auditorium', 'auditorium', 2, 2, 14, 12, 4, '大會堂長椅守望者', '聖餐台水槽和垃圾蒐集至 2F 打掃間，手把、門把、冷氣電燈開關、椅子扶手、講台、講席、麥克風等接觸面消毒，吸走道、講台地毯，撿拾長椅座位區物品及整潔維護。'],
  ['2樓大會堂後面教室', '會堂後教室', '2F', 'classroom', 'classroom', 1, 2, 15, 10, 5, '後排教室隱者', '吸地毯，手把、椅子扶手、冷氣電燈開關、桌面、白板、筆等接觸物消毒。'],
  ['2M教室', '2M 教室', '2M', 'classroom', 'classroom', 1, 2, 16, 10, 1, '夾層捕蟲獵人', '教室環境大多維護良好，首重吸地毯及白板整潔，教室手把、門把、椅子扶手、桌面、筆、冷氣電源開關等接觸物消毒，清理窗戶附近小蟲。'],
  ['後樓梯（掃擦拖）', '後樓梯', '全', 'stairs', 'stairs', 1, 2, 17, 12, 6, '後樓梯暗影步', STAIR_DESC],
];

// 成員名單屬於個人資料，不放進公開的 git：從 seed/members.local.json（或 SEED_MEMBERS_FILE）讀取
function seedMembers() {
  const file = process.env.SEED_MEMBERS_FILE || path.join(__dirname, '..', 'seed', 'members.local.json');
  try {
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    return list.filter(m => m && m.name).map(m => [String(m.name), ['leader', 'vice_leader'].includes(m.role) ? m.role : 'member']);
  } catch {
    return [['組長（請在後台改名）', 'leader'], ['副組長（請在後台改名）', 'vice_leader']];
  }
}

const DEFAULT_SETTINGS = {
  site_name: '打掃忍者',
  supply_note: '若缺少清潔物資，可到 3F 最後一個房間領取。',
  reminder_subject: '【{site_name}】提醒：請在 {deadline} 前完成本週打掃',
  reminder_body: [
    '{name} 平安：',
    '',
    '提醒您，本週打掃（{period}）請在 {deadline_full} 前完成。',
    '{my_areas}',
    '',
    '目前還沒有人認領的區域：{open_areas}',
    '',
    '用手機打開下面的連結就能認領區域、回報進度：',
    '{link}',
    '',
    '{supply_note}',
    '完成後記得回報，可以拿到獎勵點數、解鎖搞笑稱號喔！',
    '',
    '{site_name} 敬上',
  ].join('\n'),
  reminder_auto_enabled: '0',
  reminder_days_before: '2',
  ai_enabled: '1',
  ai_daily_budget_usd: '1.00',
  ai_member_daily_limit: '5',
  usd_twd_rate: '32',
  early_bird_days: '2',
};

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);
  seed(db);
  return db;
}

function tx(db, fn) {
  db.exec('BEGIN');
  try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; }
}

function seed(db) {
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);
  // 一次性遷移：提醒信中寫死的平台名稱改為 {site_name}，之後跟著「平台名稱」設定變動
  if (!db.prepare("SELECT 1 FROM settings WHERE key = 'migr_brand_v1'").get()) {
    const get = k => (db.prepare('SELECT value FROM settings WHERE key = ?').get(k) || {}).value || '';
    const put = db.prepare('UPDATE settings SET value = ? WHERE key = ?');
    put.run(get('reminder_subject').replace(/【打掃忍者】|【淡水教堂】/g, '【{site_name}】'), 'reminder_subject');
    put.run(get('reminder_body').replace(/^(打掃忍者|淡水教堂) 敬上$/m, '{site_name} 敬上'), 'reminder_body');
    db.prepare("INSERT INTO settings(key, value) VALUES ('migr_brand_v1', '1')").run();
  }

  if (!db.prepare('SELECT 1 FROM admin_accounts LIMIT 1').get()) {
    const user = process.env.ADMIN_USERNAME || 'admin';
    // 密碼只從 .env 讀取，不寫在原始碼；未設定時產生隨機密碼並印在日誌中
    let pass = process.env.ADMIN_PASSWORD;
    if (!pass) {
      pass = require('crypto').randomBytes(9).toString('base64url');
      console.warn(`[打掃忍者] 未設定 ADMIN_PASSWORD，已產生管理密碼：${user} / ${pass}（請登入後台修改）`);
    }
    db.prepare('INSERT INTO admin_accounts(username, pass_hash) VALUES (?, ?)').run(user, hashPassword(pass));
  }
  if (!db.prepare('SELECT 1 FROM areas LIMIT 1').get()) {
    const st = db.prepare(`INSERT INTO areas(name, short_name, floor, category, icon, capacity, priority, sort, points, map_col, title3, description)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
    tx(db, () => { for (const a of AREAS) st.run(...a); });
  }
  if (!db.prepare('SELECT 1 FROM members LIMIT 1').get()) {
    const st = db.prepare('INSERT INTO members(name, role) VALUES (?, ?)');
    tx(db, () => { for (const [n, r] of seedMembers()) st.run(n, r || 'member'); });
  }
  if (!db.prepare('SELECT 1 FROM periods LIMIT 1').get()) {
    const deadline = nextSaturday(todayStr());
    const start = addDays(deadline, -6);
    db.prepare('INSERT INTO periods(title, start_date, deadline, is_current) VALUES (?, ?, ?, 1)')
      .run(`第四組打掃 ${start.replace(/-/g, '/')}～${deadline.slice(5).replace('-', '/')}`, start, deadline);
  }
}

module.exports = { openDb, tx, DEFAULT_SETTINGS };
