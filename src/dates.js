'use strict';
// 所有日期以台北時間（UTC+8，無日光節約）計算，格式 YYYY-MM-DD
const TZ_OFFSET_MS = 8 * 3600 * 1000;

function todayStr(now = Date.now()) {
  return new Date(now + TZ_OFFSET_MS).toISOString().slice(0, 10);
}
function nowTaipei(now = Date.now()) {
  return new Date(now + TZ_OFFSET_MS).toISOString().slice(0, 16).replace('T', ' ');
}
function parse(d) { const [y, m, dd] = d.split('-').map(Number); return Date.UTC(y, m - 1, dd); }
function fmt(ms) { return new Date(ms).toISOString().slice(0, 10); }
function addDays(d, n) { return fmt(parse(d) + n * 86400000); }
function weekday(d) { return new Date(parse(d)).getUTCDay(); } // 0=日 6=六
function diffDays(a, b) { return Math.round((parse(a) - parse(b)) / 86400000); }
// 回傳 d 當天或之後的第一個星期六
function nextSaturday(d) { return addDays(d, (6 - weekday(d) + 7) % 7); }
function isValidDate(d) {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return false;
  return fmt(parse(d)) === d;
}
const WD = ['日', '一', '二', '三', '四', '五', '六'];
function fullDate(d) {
  const [y, m, dd] = d.split('-').map(Number);
  return `${y} 年 ${m} 月 ${dd} 日（週${WD[weekday(d)]}）`;
}
function shortDate(d) {
  const [, m, dd] = d.split('-').map(Number);
  return `${m}/${dd}（${WD[weekday(d)]}）`;
}
// SQLite datetime('now') 為 UTC，轉成台北日期
function utcToTaipeiDate(s) {
  if (!s) return null;
  return todayStr(Date.parse(s.replace(' ', 'T') + 'Z'));
}

module.exports = { todayStr, nowTaipei, addDays, weekday, diffDays, nextSaturday, isValidDate, fullDate, shortDate, utcToTaipeiDate };
