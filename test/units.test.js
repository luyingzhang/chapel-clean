'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const d = require('../src/dates');
const { costOf, credentialsAvailable } = require('../src/ai');
const { render } = require('../src/mail');
const { hashPassword, verifyPassword } = require('../src/security');

test('日期：下一個週六、台北時區', () => {
  assert.equal(d.nextSaturday('2026-12-20'), '2026-12-26');
  assert.equal(d.nextSaturday('2026-12-26'), '2026-12-26');
  assert.equal(d.weekday('2026-12-26'), 6);
  assert.equal(d.todayStr(Date.parse('2026-12-20T17:00:00Z')), '2026-12-21');
  assert.equal(d.isValidDate('2026-02-29'), false);
  assert.equal(d.fullDate('2026-12-26'), '2026 年 12 月 26 日（週六）');
});

test('費用計算', () => {
  assert.equal(costOf('claude-opus-5-5', { input_tokens: 1e6, output_tokens: 1e6 }), 24);
  assert.ok(Math.abs(costOf('claude-opus-5-5', { cache_read_input_tokens: 1e6 }) - 0.2) < 1e-12);
});

test('AI 憑證偵測（WIF 需三個變數齊全）', () => {
  assert.equal(credentialsAvailable({}), false);
  assert.equal(credentialsAvailable({ ANTHROPIC_FEDERATION_RULE_ID: 'r', ANTHROPIC_ORGANIZATION_ID: 'o' }), false);
  assert.equal(credentialsAvailable({ ANTHROPIC_FEDERATION_RULE_ID: 'r', ANTHROPIC_ORGANIZATION_ID: 'o', ANTHROPIC_IDENTITY_TOKEN_FILE: '/x' }), true);
});

test('範本替換保留未知欄位', () => {
  assert.equal(render('{name} 好 {unknown}', { name: '小明' }), '小明 好 {unknown}');
});

test('密碼雜湊', () => {
  const h = hashPassword('some-pass-1');
  assert.ok(verifyPassword('some-pass-1', h));
  assert.ok(!verifyPassword('x', h));
});

test('既有資料庫遷移：提醒信寫死的名稱改為 {site_name}，只執行一次', () => {
  const { DatabaseSync } = require('node:sqlite');
  const os = require('os'); const path = require('path'); const fs = require('fs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-mig-'));
  const f = path.join(dir, 'x.db');
  const raw = new DatabaseSync(f);
  raw.exec("CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT); INSERT INTO settings VALUES ('reminder_subject','【打掃忍者】提醒：請在 {deadline} 前完成'),('reminder_body','嗨\n\n打掃忍者 敬上'),('site_name','淡水教堂');");
  raw.close();
  process.env.ADMIN_PASSWORD = 'x-pass-123';
  const { openDb } = require('../src/db');
  const db = openDb(f);
  const get = k => db.prepare('SELECT value FROM settings WHERE key = ?').get(k).value;
  assert.equal(get('reminder_subject'), '【{site_name}】提醒：請在 {deadline} 前完成');
  assert.equal(get('reminder_body'), '嗨\n\n{site_name} 敬上');
  assert.equal(get('site_name'), '淡水教堂');
  db.prepare("UPDATE settings SET value = '【打掃忍者】自訂' WHERE key = 'reminder_subject'").run();
  db.close();
  const db2 = openDb(f);
  assert.equal(db2.prepare("SELECT value FROM settings WHERE key = 'reminder_subject'").get().value, '【打掃忍者】自訂', '遷移只做一次');
  db2.close(); fs.rmSync(dir, { recursive: true, force: true });
});
