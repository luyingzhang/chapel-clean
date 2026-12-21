'use strict';
process.env.ADMIN_USERNAME = 'admin';
process.env.ADMIN_PASSWORD = 'test-pass-123';
process.env.SEED_MEMBERS_FILE = require('path').join(__dirname, 'fixtures', 'members.json');
process.env.SUPERADMIN_EMAIL = 'super@example.com';
delete process.env.ANTHROPIC_API_KEY;
delete process.env.EMAIL_SEND_ENABLED;
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { startApp, fakeAiClient } = require('./helpers');
const { tx } = require('../src/db');

const findArea = (boot, name) => boot.areas.find(a => a.name === name);
const findMember = (boot, name) => boot.members.find(m => m.name === name);

describe('打掃忍者 API', () => {
  let t; const aiCalls = [];
  before(async () => { t = await startApp({ aiClient: fakeAiClient(aiCalls) }); });
  after(async () => { await t.close(); });

  async function adminClient() {
    const c = t.client();
    const r = await c.post('/api/admin/login', { username: 'admin', password: 'test-pass-123' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return c;
  }

  test('首頁資料：17 個區域、19 位成員、本期截止日為週六', async () => {
    const c = t.client();
    const { status, data } = await c.get('/api/bootstrap');
    assert.equal(status, 200);
    assert.equal(data.areas.length, 17);
    assert.equal(data.members.length, 19);
    assert.equal(new Date(data.period.deadline + 'T00:00:00Z').getUTCDay(), 6);
    for (const n of ['廚房', '康樂廳', '地下女廁', '地下男廁', 'B1地毯']) assert.equal(findArea(data, n).floor, 'B1', n);
    assert.equal(findMember(data, '測試組長').role, 'leader');
    assert.equal(findMember(data, '測試副組長').role, 'vice_leader');
  });

  test('靜態頁面與健康檢查', async () => {
    const c = t.client();
    assert.equal((await c.get('/healthz')).status, 200);
    const home = await c.get('/');
    assert.equal(home.status, 200);
    assert.match(home.data, /打掃忍者/);
    assert.equal((await c.get('/admin.html')).status, 200);
    assert.equal((await c.get('/img/icons.svg')).status, 200);
  });

  test('CSRF：缺少自訂標頭的變更請求會被拒絕', async () => {
    const r = await fetch(`${t.base}/api/claims`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(r.status, 403);
    const r2 = await fetch(`${t.base}/api/claims`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch', Origin: 'https://evil.example' }, body: '{}' });
    assert.equal(r2.status, 403);
  });

  test('未登入認領、回報完成、得到點數與「初出茅廬」稱號', async () => {
    const c = t.client();
    const boot = (await c.get('/api/bootstrap')).data;
    const area = findArea(boot, '2樓男廁'); const m = findMember(boot, '組員01');
    const noId = await c.post('/api/claims', { area_id: area.id });
    assert.equal(noId.status, 400);
    const r = await c.post('/api/claims', { area_id: area.id, member_id: m.id });
    assert.equal(r.status, 200);
    const dup = await c.post('/api/claims', { area_id: area.id, member_id: m.id });
    assert.equal(dup.status, 409);
    const full = await c.post('/api/claims', { area_id: area.id, member_id: findMember(boot, '組員02').id });
    assert.equal(full.status, 409, '額滿需確認');
    const forced = await c.post('/api/claims', { area_id: area.id, member_id: findMember(boot, '組員02').id, force: true });
    assert.equal(forced.status, 200);

    const half = new FormData(); half.append('progress', '50'); half.append('member_id', String(m.id));
    assert.equal((await c.post(`/api/claims/${r.data.claim_id}/report`, undefined, { form: half })).status, 200);
    const fd = new FormData(); fd.append('progress', '100'); fd.append('note', '垃圾已經集中放在儲藏室'); fd.append('member_id', String(m.id));
    fd.append('photo', new Blob([Buffer.from('89504e470d0a1a0a', 'hex')], { type: 'image/png' }), 'a.png');
    const done = await c.post(`/api/claims/${r.data.claim_id}/report`, undefined, { form: fd });
    assert.equal(done.status, 200, JSON.stringify(done.data));
    // 15（區域）+2（照片）+5（首次）+ 可能的早鳥 3
    assert.ok(done.data.points >= 22, `points ${done.data.points}`);
    assert.ok(done.data.unlocked.some(u => u.code === 'first'));
    assert.ok(done.data.total_points >= done.data.points + 5);
    const b2 = (await c.get('/api/bootstrap')).data;
    const cl = findArea(b2, '2樓男廁').claims.find(x => x.member_id === m.id);
    assert.equal(cl.status, 'done');
    assert.match(cl.photo, /^\/uploads\/[a-f0-9]+\.png$/);
    assert.equal((await c.get(cl.photo, { raw: true })).status, 200);
    // 不能上傳非圖片
    const bad = new FormData(); bad.append('progress', '100'); bad.append('member_id', String(m.id)); bad.append('photo', new Blob(['x'], { type: 'text/html' }), 'x.html');
    assert.equal((await c.post(`/api/claims/${r.data.claim_id}/report`, undefined, { form: bad })).status, 400);
  });

  test('「我是誰」會記在伺服器 session，清掉 localStorage 也能帶出名字；不提供額外權限', async () => {
    const c = t.client();
    const boot = (await c.get('/api/bootstrap')).data;
    const m = findMember(boot, '組員13');
    assert.equal((await c.get('/api/me')).data.remembered, null);
    const r = await c.post('/api/me/identity', { member_id: m.id });
    assert.equal(r.status, 200);
    assert.deepEqual((await c.get('/api/me')).data.remembered, { id: m.id, name: '組員13' });
    // 同一個 cookie 的另一個連線（模擬重開瀏覽器）
    const c2 = t.client(); c2.setCookie(c.getCookie());
    assert.equal((await c2.get('/api/me')).data.remembered.name, '組員13');
    // 記住名字不等於登入：沒帶 member_id 仍需選名字
    const area = boot.areas.find(a => a.claims.length === 0);
    assert.equal((await c.post('/api/claims', { area_id: area.id })).status, 400);
    assert.equal((await c.get('/api/me')).data.member, null);
    // 清除
    await c.post('/api/me/identity', { member_id: null });
    assert.equal((await c.get('/api/me')).data.remembered, null);
    assert.equal((await c.post('/api/me/identity', { member_id: 99999 })).status, 404);
    // 已綁定 Google 的成員不能用這種方式記住
    t.db.prepare("UPDATE members SET google_sub = 'g-13' WHERE id = ?").run(m.id);
    assert.equal((await c.post('/api/me/identity', { member_id: m.id })).status, 403);
    t.db.prepare('UPDATE members SET google_sub = NULL WHERE id = ?').run(m.id);
  });

  test('完成後改回未完成會扣回點數與稱號', async () => {
    const c = t.client();
    const boot = (await c.get('/api/bootstrap')).data;
    const m = findMember(boot, '組員03'); const area = findArea(boot, '廚房');
    const r = await c.post('/api/claims', { area_id: area.id, member_id: m.id });
    const fd = new FormData(); fd.append('progress', '100'); fd.append('member_id', String(m.id));
    await c.post(`/api/claims/${r.data.claim_id}/report`, undefined, { form: fd });
    assert.ok((await c.get(`/api/members/${m.id}`)).data.member.points > 0);
    const fd2 = new FormData(); fd2.append('progress', '50'); fd2.append('member_id', String(m.id));
    await c.post(`/api/claims/${r.data.claim_id}/report`, undefined, { form: fd2 });
    const prof = (await c.get(`/api/members/${m.id}`)).data;
    assert.equal(prof.member.points, 0);
    assert.ok(!prof.milestones.find(x => x.code === 'first').unlocked);
    assert.equal((await c.del(`/api/claims/${r.data.claim_id}?member_id=${m.id}`)).status, 200);
  });

  test('累計打掃 3 樓男廁 3 次解鎖「三樓男廁鎮守使」、男廁 3 次解鎖「男廁守門員」', async () => {
    const c = t.client(); const admin = await adminClient();
    const boot = (await c.get('/api/bootstrap')).data;
    const m = findMember(boot, '組員05'); const area = findArea(boot, '3樓男廁＋無障礙廁所');
    let unlockedAll = [];
    for (let i = 0; i < 3; i++) {
      if (i > 0) assert.equal((await admin.post('/api/admin/periods', {})).status, 200);
      const r = await c.post('/api/claims', { area_id: area.id, member_id: m.id });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const fd = new FormData(); fd.append('progress', '100'); fd.append('member_id', String(m.id));
      const d = await c.post(`/api/claims/${r.data.claim_id}/report`, undefined, { form: fd });
      unlockedAll = unlockedAll.concat(d.data.unlocked.map(u => u.title));
    }
    assert.ok(unlockedAll.includes('三樓男廁鎮守使'), unlockedAll.join());
    assert.ok(unlockedAll.includes('男廁守門員'));
    assert.ok(unlockedAll.includes('不鏽鋼鐵人'), '連續 3 期');
    const prof = (await c.get(`/api/members/${m.id}`)).data;
    const code = prof.milestones.find(x => x.title === '三樓男廁鎮守使').code;
    assert.equal((await c.put(`/api/members/${m.id}/title`, { code })).status, 200);
    const lb = (await c.get('/api/leaderboard')).data;
    assert.equal(lb[0].name, '組員05');
    assert.equal(lb[0].title, '三樓男廁鎮守使');
    assert.equal((await c.put(`/api/members/${m.id}/title`, { code: 'total50' })).status, 400);
  });

  test('留言：公開、邀約加入；私訊需登入；物資回報', async () => {
    const c = t.client();
    const boot = (await c.get('/api/bootstrap')).data;
    const m = findMember(boot, '組員06');
    assert.equal((await c.post('/api/messages', { body: '垃圾已經集中放在儲藏室', member_id: m.id })).status, 200);
    const meet = await c.post('/api/messages', { body: '週六早上一起去', kind: 'meetup', meet_at: '2026-12-26T10:00', member_id: m.id });
    assert.equal(meet.status, 200);
    assert.equal((await c.post(`/api/messages/${meet.data.id}/join`, { member_id: findMember(boot, '組員07').id })).data.joined, true);
    const priv = await c.post('/api/messages', { body: 'secret', visibility: 'private', recipient_id: findMember(boot, '組員07').id, member_id: m.id });
    assert.equal(priv.status, 401);
    assert.equal((await c.post('/api/messages', { body: '', member_id: m.id })).status, 400);
    assert.equal((await c.post('/api/messages', { body: '衛生紙快用完了', kind: 'supply', member_id: m.id })).status, 200);
    const list = (await c.get('/api/messages')).data;
    const mt = list.find(x => x.id === meet.data.id);
    assert.equal(mt.joiners.length, 2);
    assert.ok(list.every(x => x.visibility === 'public'));
  });

  test('公告：未登入不能發，管理者可以發並置頂', async () => {
    const c = t.client();
    assert.equal((await c.post('/api/announcements', { title: 'x', body: 'y' })).status, 403);
    const admin = await adminClient();
    const r = await admin.post('/api/announcements', { title: '本週打掃', body: '請在週六前完成', pinned: true });
    assert.equal(r.status, 200);
    const list = (await c.get('/api/announcements')).data;
    assert.equal(list[0].title, '本週打掃');
    assert.equal(list[0].pinned, 1);
  });

  test('後台登入：錯誤密碼 401，未登入存取後台 403', async () => {
    const c = t.client();
    assert.equal((await c.get('/api/admin/members')).status, 403);
    assert.equal((await c.post('/api/admin/login', { username: 'admin', password: 'wrong' })).status, 401);
    const a = await adminClient();
    assert.equal((await a.get('/api/admin/members')).status, 200);
  });

  test('成員管理：新增、修改角色、指派管理者、停用、刪除', async () => {
    const a = await adminClient();
    const add = await a.post('/api/admin/members', { name: '新組員', email: 'new@example.com', role: 'member' });
    assert.equal(add.status, 200);
    assert.equal((await a.post('/api/admin/members', { name: '重複', email: 'NEW@example.com' })).status, 409);
    assert.equal((await a.put(`/api/admin/members/${add.data.id}`, { role: 'vice_leader', is_admin: true, group_name: '第五組' })).status, 200);
    let m = (await a.get('/api/admin/members')).data.find(x => x.id === add.data.id);
    assert.equal(m.role, 'vice_leader'); assert.equal(m.is_admin, true); assert.equal(m.group_name, '第五組');
    assert.equal((await a.put(`/api/admin/members/${add.data.id}`, { role: 'king' })).status, 400);
    const d = await a.del(`/api/admin/members/${add.data.id}`);
    assert.equal(d.data.soft, false);
    const boot = (await a.get('/api/bootstrap')).data;
    const used = findMember(boot, '組員01');
    const d2 = await a.del(`/api/admin/members/${used.id}`);
    assert.equal(d2.data.soft, true);
    assert.equal((await a.put(`/api/admin/members/${used.id}`, { active: true })).status, 200);
  });

  test('Google 登入（模擬）：最高權限帳號自動成為管理者且無法被降級', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'sec';
    const t2 = await startApp({
      fetch: async url => ({
        ok: true,
        json: async () => (String(url).includes('token') ? { access_token: 'at' } : { sub: 'g-super', email: 'super@example.com', email_verified: true, name: 'Super' }),
      }),
    });
    try {
      const c = t2.client();
      const start = await c.get('/auth/google', { raw: true });
      assert.equal(start.status, 302);
      const loc = new URL(start.headers.get('location'));
      assert.equal(loc.host, 'accounts.google.com');
      assert.equal(loc.searchParams.get('redirect_uri'), 'https://chapel-clean.pgninja.com/auth/google/callback');
      const sc = start.headers.getSetCookie()[0].split(';')[0]; c.setCookie(sc);
      const bad = await c.get('/auth/google/callback?code=x&state=wrong', { raw: true });
      assert.match(bad.headers.get('location'), /login=failed/);
      const start2 = await c.get('/auth/google', { raw: true });
      const st = new URL(start2.headers.get('location')).searchParams.get('state');
      const cb = await c.get(`/auth/google/callback?code=abc&state=${st}`, { raw: true });
      assert.match(cb.headers.get('location'), /login=ok/);
      const me = (await c.get('/api/me')).data;
      assert.equal(me.isSuper, true); assert.equal(me.isAdmin, true);
      const id = me.member.id;
      assert.equal((await c.put(`/api/admin/members/${id}`, { is_admin: false })).status, 403);
      assert.equal((await c.put(`/api/admin/members/${id}`, { active: false })).status, 403);
      assert.equal((await c.del(`/api/admin/members/${id}`)).status, 403);
      assert.equal((await c.put(`/api/admin/members/${id}`, { email: 'x@y.com' })).status, 403);
      // 一般 Google 帳號：未對應成員 → 待綁定
      const t2db = t2.db;
      const target = t2db.prepare("SELECT id FROM members WHERE name = '組員04'").get();
      // 綁定後，未登入的人不能冒用這個名字
      t2db.prepare("UPDATE members SET google_sub = 'g-x' WHERE id = ?").run(target.id);
      const anon = t2.client();
      const area = (await anon.get('/api/bootstrap')).data.areas[0];
      const r = await anon.post('/api/claims', { area_id: area.id, member_id: target.id });
      assert.equal(r.status, 403);
      assert.match(r.data.error, /Google/);
    } finally { await t2.close(); delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET; }
  });

  test('Google 登入後系統另建的成員可改綁定到名單上的名字，並帶走認領；管理者可代為回報', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'sec';
    const t4 = await startApp({ fetch: async url => ({ ok: true, json: async () => (String(url).includes('token') ? { access_token: 'at' } : { sub: 'g-super2', email: 'super@example.com', email_verified: true, name: 'Super Lu' }) }) });
    try {
      const c = t4.client();
      const s = await c.get('/auth/google', { raw: true });
      c.setCookie(s.headers.getSetCookie()[0].split(';')[0]);
      const st = new URL(s.headers.get('location')).searchParams.get('state');
      await c.get(`/auth/google/callback?code=abc&state=${st}`, { raw: true });
      const me0 = (await c.get('/api/me')).data;
      assert.equal(me0.member.name, 'Super Lu');
      const boot = (await c.get('/api/bootstrap')).data;
      const [a1, a2, a3] = boot.areas;
      const leader = findMember(boot, '測試組長');
      // 名單上的「測試組長」用未登入方式認領 a1；登入帳號自己認領 a2，兩邊都認領 a3
      const anon = t4.client();
      const cl1 = await anon.post('/api/claims', { area_id: a1.id, member_id: leader.id });
      assert.equal(cl1.status, 200);
      assert.equal((await anon.post('/api/claims', { area_id: a3.id, member_id: leader.id })).status, 200);
      assert.equal((await c.post('/api/claims', { area_id: a2.id })).status, 200);
      assert.equal((await c.post('/api/claims', { area_id: a3.id, force: true })).status, 200);
      // 管理者代為回報別人的認領
      const fd = new FormData(); fd.append('progress', '100'); fd.append('member_id', String(leader.id));
      const rep = await c.post(`/api/claims/${cl1.data.claim_id}/report`, undefined, { form: fd });
      assert.equal(rep.status, 200, JSON.stringify(rep.data)); assert.ok(rep.data.points > 0);
      // 一般未登入者不能改綁定；不能綁到已綁 Google 的成員
      assert.equal((await anon.post('/api/me/relink', { member_id: leader.id })).status, 401);
      const linked = t4.db.prepare("SELECT id FROM members WHERE name = '組員06'").get();
      t4.db.prepare("UPDATE members SET google_sub = 'g-other' WHERE id = ?").run(linked.id);
      assert.equal((await c.post('/api/me/relink', { member_id: linked.id })).status, 409);
      // 改綁定
      const r = await c.post('/api/me/relink', { member_id: leader.id });
      assert.equal(r.status, 200, JSON.stringify(r.data));
      const me = (await c.get('/api/me')).data;
      assert.equal(me.member.name, '測試組長'); assert.equal(me.isSuper, true); assert.equal(me.isAdmin, true); assert.equal(me.canAnnounce, true);
      const mine = t4.db.prepare('SELECT area_id FROM claims WHERE member_id = ? ORDER BY area_id').all(leader.id).map(x => x.area_id);
      assert.deepEqual(mine, [a1.id, a2.id, a3.id].sort((x, y) => x - y));
      const old = t4.db.prepare('SELECT * FROM members WHERE id = ?').get(me0.member.id);
      assert.equal(old.active, 0); assert.equal(old.google_sub, null);
      assert.ok(!(await c.get('/api/bootstrap')).data.members.some(m => m.id === me0.member.id));
      // 改綁定後名字被 Google 帳號保護
      assert.equal((await anon.post('/api/claims', { area_id: boot.areas[4].id, member_id: leader.id })).status, 403);
    } finally { await t4.close(); delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET; }
  });

  test('Google 新帳號綁定到既有成員', async () => {
    process.env.GOOGLE_CLIENT_ID = 'cid'; process.env.GOOGLE_CLIENT_SECRET = 'sec';
    const t3 = await startApp({ fetch: async url => ({ ok: true, json: async () => (String(url).includes('token') ? { access_token: 'at' } : { sub: 'g-new', email: 'someone@gmail.com', email_verified: true, name: 'Someone' }) }) });
    try {
      const c = t3.client();
      const s = await c.get('/auth/google', { raw: true });
      c.setCookie(s.headers.getSetCookie()[0].split(';')[0]);
      const st = new URL(s.headers.get('location')).searchParams.get('state');
      const cb = await c.get(`/auth/google/callback?code=abc&state=${st}`, { raw: true });
      assert.match(cb.headers.get('location'), /#\/link/);
      assert.equal((await c.get('/api/me')).data.pendingGoogle.email, 'someone@gmail.com');
      const target = t3.db.prepare("SELECT id FROM members WHERE name = '組員11'").get();
      assert.equal((await c.post('/api/me/link', { member_id: target.id })).status, 200);
      const me = (await c.get('/api/me')).data;
      assert.equal(me.member.name, '組員11'); assert.equal(me.isAdmin, false);
      // 登入者只能以自己身分操作
      const other = t3.db.prepare("SELECT id FROM members WHERE name = '組員12'").get();
      const area = (await c.get('/api/bootstrap')).data.areas[1];
      assert.equal((await c.post('/api/claims', { area_id: area.id, member_id: other.id })).status, 403);
      assert.equal((await c.post('/api/claims', { area_id: area.id })).status, 200);
      // 登入後可以私訊
      assert.equal((await c.post('/api/messages', { body: 'hi', visibility: 'private', recipient_id: other.id })).status, 200);
      const anonList = (await t3.client().get('/api/messages')).data;
      assert.ok(!anonList.some(x => x.body === 'hi'), '私訊不能被未登入者看到');
      assert.ok((await c.get('/api/messages')).data.some(x => x.body === 'hi'));
    } finally { await t3.close(); delete process.env.GOOGLE_CLIENT_ID; delete process.env.GOOGLE_CLIENT_SECRET; }
  });

  test('到期日可在後台修改，提醒信使用新日期；未啟用寄信時不會寄出', async () => {
    const a = await adminClient();
    assert.equal((await a.put('/api/admin/periods/current', { deadline: '2027-01-30' })).status, 200);
    assert.equal((await a.put('/api/admin/periods/current', { deadline: '2027-02-30' })).status, 400);
    const boot = (await a.get('/api/bootstrap')).data;
    assert.equal(boot.period.deadline, '2027-01-30');
    const pv = (await a.get('/api/admin/reminders/preview')).data;
    assert.match(pv.body, /2027 年 1 月 30 日（週六）/);
    assert.match(pv.subject, /1\/30（六）/);
    const m = findMember(boot, '組員17');
    await a.put(`/api/admin/members/${m.id}`, { email: 'kang@example.com' });
    const q = (await a.post('/api/admin/reminders/queue', {})).data;
    assert.equal(q.queued, 1); assert.ok(q.skipped >= 18);
    const send = await a.post('/api/admin/outbox/send', { confirm: 'SEND' });
    assert.equal(send.status, 400);
    assert.match(send.data.error, /尚未啟用/);
    const ob = (await a.get('/api/admin/outbox')).data;
    assert.ok(ob.items.every(i => i.status !== 'sent'));
  });

  test('AI：提醒信擬稿與鼓勵語會記錄 token 與費用，並套用每人上限', async () => {
    const a = await adminClient();
    const d = await a.post('/api/admin/reminders/ai-draft', { tone: '幽默' });
    assert.equal(d.status, 200, JSON.stringify(d.data));
    assert.match(d.data.subject, /\{deadline\}/);
    const call = aiCalls[aiCalls.length - 1];
    assert.equal(call.model, 'claude-opus-5-5');
    assert.equal(call.fallbacks, 'default');
    assert.deepEqual(call.output_config, { effort: 'low' });
    const c = t.client();
    const boot = (await c.get('/api/bootstrap')).data;
    const m = findMember(boot, '組員09');
    await a.put('/api/admin/settings', { ai_member_daily_limit: '1' });
    const areas = boot.areas.filter(x => x.claims.length === 0).slice(0, 2);
    const ids = [];
    for (const ar of areas) {
      const r = await c.post('/api/claims', { area_id: ar.id, member_id: m.id });
      const fd = new FormData(); fd.append('progress', '100'); fd.append('member_id', String(m.id));
      await c.post(`/api/claims/${r.data.claim_id}/report`, undefined, { form: fd });
      ids.push(r.data.claim_id);
    }
    const ch = await c.post(`/api/claims/${ids[0]}/cheer`, { member_id: m.id });
    assert.equal(ch.status, 200); assert.ok(ch.data.cheer.length > 0);
    const again = await c.post(`/api/claims/${ids[0]}/cheer`, { member_id: m.id });
    assert.equal(again.data.cached, true);
    const limited = await c.post(`/api/claims/${ids[1]}/cheer`, { member_id: m.id });
    assert.equal(limited.status, 429);
    await a.put('/api/admin/settings', { ai_member_daily_limit: '5' });
    const u = (await a.get('/api/admin/usage?days=7')).data;
    assert.equal(u.total.calls, 2);
    // 1000 輸入 × $4/M + 500 輸出 × $20/M = $0.014／次
    assert.ok(Math.abs(u.total.cost_usd - 0.028) < 1e-9, String(u.total.cost_usd));
    assert.equal(u.daily.length, 7);
    assert.ok(Math.abs(u.today.cost_usd - 0.028) < 1e-9);
    assert.ok(Math.abs(u.total.cost_twd - 0.028 * 32) < 1e-6);
  });

  test('AI 每日預算用完後拒絕呼叫', async () => {
    const a = await adminClient();
    await a.put('/api/admin/settings', { ai_daily_budget_usd: '0.01' });
    const r = await a.post('/api/admin/reminders/ai-draft', {});
    assert.equal(r.status, 429);
    await a.put('/api/admin/settings', { ai_daily_budget_usd: '1' });
  });

  test('財務報表：個人 API 成本佔訂閱收入百分比、毛利', async () => {
    const a = await adminClient();
    const boot = (await a.get('/api/bootstrap')).data;
    const m = findMember(boot, '組員09');
    const month = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 7);
    await a.put(`/api/admin/members/${m.id}`, { plan_fee: 100 });
    assert.equal((await a.post('/api/admin/revenue/from-plans', { month })).data.created, 1);
    assert.equal((await a.post('/api/admin/revenue/from-plans', { month })).data.created, 0, '不重複記錄');
    assert.equal((await a.post('/api/admin/revenue', { month: '2026-13', amount_twd: 5 })).status, 400);
    const f = (await a.get(`/api/admin/finance?month=${month}`)).data;
    const row = f.rows.find(r => r.member_id === m.id);
    assert.equal(row.revenue_twd, 100);
    assert.ok(Math.abs(row.cost_twd - 0.014 * 32) < 1e-6);
    assert.ok(Math.abs(row.pct_of_own_revenue - 0.448) < 1e-6);
    assert.equal(f.summary.revenue_twd, 100);
    assert.ok(Math.abs(f.summary.gross_profit_twd - (100 - 0.028 * 32)) < 1e-6);
    assert.equal(f.months.length, 12);
    const csv = await a.get(`/api/admin/finance.csv?month=${month}`);
    assert.match(csv.data, /組員09/);
  });

  test('管理者撤銷回報、調整點數、修改區域、開新一期沿用認領', async () => {
    const a = await adminClient();
    const claims = (await a.get('/api/admin/claims')).data;
    assert.ok(claims.length > 0);
    assert.equal((await a.del(`/api/admin/claims/${claims[0].id}`)).status, 200);
    const boot = (await a.get('/api/bootstrap')).data;
    assert.equal((await a.post('/api/admin/points', { member_id: boot.members[0].id, points: 7, reason: '幫忙搬東西' })).data.total >= 7, true);
    const area = findArea(boot, '2M教室');
    assert.equal((await a.put(`/api/admin/areas/${area.id}`, { capacity: 2, title3: '夾層捕蟲獵人王' })).status, 200);
    const before = (await a.get('/api/admin/claims')).data.length;
    assert.equal((await a.post('/api/admin/periods', { copy_claims: true })).status, 200);
    const after2 = (await a.get('/api/admin/claims')).data;
    assert.equal(after2.length, before);
    assert.ok(after2.every(c => c.status === 'claimed'));
  });

  test('行事曆檔與 LINE 分享文字', async () => {
    const c = t.client();
    const ics = await c.get('/api/period.ics');
    assert.match(ics.data, /BEGIN:VCALENDAR/);
    assert.match(ics.data, /DTSTART;VALUE=DATE:\d{8}/);
    const s = (await c.get('/api/share-text')).data.text;
    assert.match(s, /^【打掃忍者】第四組打掃/, '預設平台名稱');
  });

  test('「平台名稱」套用到頁面標題、左上角、主畫面名稱、LINE 訊息、提醒信、行事曆', async () => {
    const a = await adminClient();
    assert.equal((await a.put('/api/admin/settings', { site_name: '  ' })).status, 400);
    assert.equal((await a.put('/api/admin/settings', { site_name: '淡水教堂' })).status, 200);
    const home = (await a.get('/')).data;
    assert.match(home, /<title>淡水教堂<\/title>/);
    assert.match(home, /<h1 id="siteName">淡水教堂<\/h1>/);
    assert.match(home, /apple-mobile-web-app-title" content="淡水教堂"/);
    assert.ok(!/打掃忍者|\{\{SITE_NAME\}\}/.test(home));
    assert.match((await a.get('/admin.html')).data, /<title>淡水教堂 管理後台<\/title>/);
    const mf = (await a.get('/manifest.json')).data;
    const mfj = typeof mf === 'string' ? JSON.parse(mf) : mf;
    assert.equal(mfj.name, '淡水教堂'); assert.equal(mfj.short_name, '淡水教堂');
    assert.match((await a.get('/api/share-text')).data.text, /^【淡水教堂】第四組打掃/);
    const pv = (await a.get('/api/admin/reminders/preview')).data;
    assert.match(pv.subject, /^【淡水教堂】提醒/);
    assert.match(pv.body, /淡水教堂 敬上$/);
    assert.match((await a.get('/api/period.ics')).data, /SUMMARY:淡水教堂：/);
    assert.equal((await a.get('/healthz')).data.name, '淡水教堂');
    // 名稱中的 HTML 會被跳脫
    await a.put('/api/admin/settings', { site_name: '<b>x</b>' });
    assert.match((await a.get('/')).data, /<title>&lt;b&gt;x&lt;\/b&gt;<\/title>/);
    await a.put('/api/admin/settings', { site_name: '打掃忍者' });
  });

  test('稽核紀錄有寫入', async () => {
    const a = await adminClient();
    const rows = (await a.get('/api/admin/audit')).data;
    assert.ok(rows.some(r => r.action === 'claim'));
    assert.ok(rows.some(r => r.action === 'admin_login_failed'));
  });

  test('管理者登入暴力破解限流', async () => {
    const c = t.client();
    let last;
    for (let i = 0; i < 12; i++) last = await c.post('/api/admin/login', { username: 'admin', password: 'x' + i });
    assert.equal(last.status, 429);
  });

  test('交易輔助函式出錯會回滾', () => {
    assert.throws(() => tx(t.db, () => { t.db.prepare("INSERT INTO settings(key, value) VALUES ('tmp_x', '1')").run(); throw new Error('boom'); }));
    assert.equal(t.db.prepare("SELECT 1 FROM settings WHERE key = 'tmp_x'").get(), undefined);
  });
});
