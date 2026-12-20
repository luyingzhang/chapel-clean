'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function fakeAiClient(calls = []) {
  return {
    beta: {
      messages: {
        create: async params => {
          calls.push(params);
          return {
            model: 'claude-opus-5-5', stop_reason: 'end_turn',
            content: [{ type: 'text', text: '主旨：記得 {deadline} 前打掃\n\n{name} 你好，掃帚已就位！{link}' }],
            usage: { input_tokens: 1000, output_tokens: 500, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          };
        },
      },
    },
  };
}

async function startApp(opts = {}) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-test-'));
  delete require.cache[require.resolve('../src/app')];
  const { createApp } = require('../src/app');
  const app = createApp({ dataDir, sessionSecret: 'test-secret', ...opts });
  const server = await new Promise(r => { const s = app.listen(0, '127.0.0.1', () => r(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return {
    app, base, db: app.locals.ctx.db, dataDir,
    client: () => makeClient(base),
    close: () => new Promise(r => server.close(() => { fs.rmSync(dataDir, { recursive: true, force: true }); r(); })),
  };
}

function makeClient(base) {
  let cookie = '';
  async function req(method, url, body, { form, headers = {}, raw } = {}) {
    const h = { 'X-Requested-With': 'fetch', ...headers };
    if (cookie) h.Cookie = cookie;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(base + url, { method, headers: h, body: payload, redirect: 'manual' });
    const sc = res.headers.getSetCookie ? res.headers.getSetCookie() : [];
    for (const c of sc) { const kv = c.split(';')[0]; if (kv.startsWith('cc.sid=')) cookie = kv; }
    if (raw) return res;
    const ct = res.headers.get('content-type') || '';
    const data = ct.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  }
  return {
    get: (u, o) => req('GET', u, undefined, o), post: (u, b, o) => req('POST', u, b, o),
    put: (u, b, o) => req('PUT', u, b, o), del: (u, o) => req('DELETE', u, undefined, o),
    setCookie: c => { cookie = c; }, getCookie: () => cookie,
  };
}

module.exports = { startApp, fakeAiClient };
