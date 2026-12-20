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
