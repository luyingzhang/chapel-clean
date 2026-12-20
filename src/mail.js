'use strict';
// 提醒信：產生個人化內容；實際寄送須同時滿足 SMTP 已設定 且 EMAIL_SEND_ENABLED=true
const { fullDate, shortDate } = require('./dates');

function render(tpl, vars) {
  return String(tpl).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
}

function buildReminder(db, getSetting, period, member, baseUrl) {
  const mine = db.prepare(`SELECT a.name FROM claims c JOIN areas a ON a.id = c.area_id
    WHERE c.period_id = ? AND c.member_id = ? AND c.status <> 'done'`).all(period.id, member.id).map(r => r.name);
  const done = db.prepare(`SELECT a.name FROM claims c JOIN areas a ON a.id = c.area_id
    WHERE c.period_id = ? AND c.member_id = ? AND c.status = 'done'`).all(period.id, member.id).map(r => r.name);
  const open = db.prepare(`SELECT a.name FROM areas a WHERE a.active = 1 AND
    (SELECT COUNT(*) FROM claims c WHERE c.area_id = a.id AND c.period_id = ?) < a.capacity ORDER BY a.priority, a.sort`).all(period.id).map(r => r.name);
  let myAreas;
  if (mine.length) myAreas = `您認領的區域：${mine.join('、')}（尚未回報完成）`;
  else if (done.length) myAreas = `謝謝您！您已完成：${done.join('、')}`;
  else myAreas = '您目前還沒有認領區域，歡迎挑一個空著的區域。';
  const vars = {
    name: member.name, period: period.title,
    deadline: shortDate(period.deadline), deadline_full: fullDate(period.deadline),
    my_areas: myAreas, open_areas: open.length ? open.join('、') : '全部都有人認領了',
    link: baseUrl, supply_note: getSetting('supply_note') || '', site_name: getSetting('site_name'),
  };
  return { subject: render(getSetting('reminder_subject'), vars), body: render(getSetting('reminder_body'), vars), vars };
}

function smtpConfigured(env = process.env) {
  return !!(env.SMTP_USER && env.SMTP_PASS);
}
function sendingEnabled(env = process.env) {
  return smtpConfigured(env) && env.EMAIL_SEND_ENABLED === 'true';
}

let transporter = null;
async function sendMail({ to, subject, text, fromName }) {
  if (!sendingEnabled()) throw new Error('寄信功能未啟用（需設定 SMTP_USER、SMTP_PASS 與 EMAIL_SEND_ENABLED=true）');
  if (!transporter) {
    const nodemailer = require('nodemailer');
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port: parseInt(process.env.SMTP_PORT || '465', 10),
      secure: (process.env.SMTP_PORT || '465') === '465',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
    });
  }
  const name = String(fromName || '').replace(/["<>\r\n]/g, '').trim();
  const from = process.env.SMTP_FROM || (name ? `"${name}" <${process.env.SMTP_USER}>` : process.env.SMTP_USER);
  return transporter.sendMail({ from, to, subject, text });
}

module.exports = { render, buildReminder, smtpConfigured, sendingEnabled, sendMail };
