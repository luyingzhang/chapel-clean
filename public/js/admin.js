// 打掃忍者 管理後台
(function () {
  const { esc, icon, api, toast, sheet, closeSheet, fmtTime, copyText } = window.CC;
  const TABS = [
    ['overview', '總覽', 'home'], ['members', '成員權限', 'users'], ['period', '到期日', 'calendar'], ['reminder', '通知信', 'mail'],
    ['areas', '區域', 'map'], ['usage', 'API 用量', 'chart'], ['finance', '財務報表', 'coin'], ['settings', '設定', 'gear'], ['audit', '稽核', 'shield'],
  ];
  let ME = null; let tab = location.hash.slice(1) || 'overview';
  const $ = s => document.querySelector(s);
  const view = h => { $('#view').innerHTML = h; };
  const usd = v => `US$ ${(v || 0).toFixed(4)}`;
  const twd = v => `NT$ ${Math.round(v || 0).toLocaleString()}`;
  const pct = v => (v === null || v === undefined ? '—' : `${v.toFixed(1)}%`);
  const num = v => (v || 0).toLocaleString();

  async function boot() {
    const me = await api('GET', '/api/me');
    if (!me.isAdmin) return loginView(me);
    ME = await api('GET', '/api/admin/overview');
    $('#logoutBtn').classList.remove('hidden');
    $('#topSub').textContent = ME.me.localAdmin ? `本機管理帳號：${ME.me.localAdmin}` : `${ME.me.member}${ME.me.isSuper ? '（最高權限）' : '（管理者）'}`;
    const nav = $('#atabs'); nav.classList.remove('hidden');
    nav.innerHTML = TABS.map(([k, n, i]) => `<button data-t="${k}" class="${k === tab ? 'on' : ''}">${icon(i, 'sm')}${n}</button>`).join('');
    nav.querySelectorAll('button').forEach(b => b.onclick = () => { tab = b.dataset.t; location.hash = tab; nav.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); render(); });
    render();
  }

  function loginView(me) {
    view(`<div class="card" style="max-width:420px;margin:30px auto"><h2>${icon('lock')}管理者登入</h2>
      <form id="lf"><label class="f">帳號</label><input type="text" id="u" autocomplete="username" required>
      <label class="f">密碼</label><input type="password" id="p" autocomplete="current-password" required>
      <button class="btn block" style="margin-top:14px">登入</button></form>
      ${me.googleEnabled ? `<p class="small muted" style="margin-top:14px">已被指派為管理者的成員，也可以用 Google 登入：</p><a class="btn google block" href="/auth/google">${icon('google')}用 Google 登入</a>` : ''}
      ${me.member ? `<p class="small muted">你目前以「${esc(me.member.name)}」登入，但沒有管理者權限。</p>` : ''}</div>`);
    $('#lf').onsubmit = async e => {
      e.preventDefault();
      try { await api('POST', '/api/admin/login', { username: $('#u').value, password: $('#p').value }); boot(); } catch (err) { toast(err.message, true); }
    };
  }

  $('#logoutBtn').onclick = async () => { await api('POST', '/api/admin/logout'); if (ME && !ME.me.localAdmin) await api('POST', '/auth/logout'); location.reload(); };

  async function render() {
    try { await ({ overview, members, period, reminder, areas, usage, finance, settings, audit }[tab] || overview)(); }
    catch (e) { view(`<div class="card">${esc(e.message)}</div>`); }
  }

  // ---------- 總覽 ----------
  async function overview() {
    ME = await api('GET', '/api/admin/overview');
    const e = ME.env;
    const flag = (ok, yes, no) => `<span class="pill ${ok ? 'ok' : 'warn'}">${icon(ok ? 'check' : 'clock', 'sm')}${ok ? yes : no}</span>`;
    view(`<div class="card"><h2>${icon('calendar')}${esc(ME.period.title)}</h2><p>截止：<b>${esc(ME.period.deadline_full)}</b></p>
      <div class="kpis"><div class="kpi"><b>${ME.claimed}/${ME.areas}</b><span>已認領區域</span></div><div class="kpi"><b>${ME.done}/${ME.areas}</b><span>已完成區域</span></div>
      <div class="kpi"><b>${ME.members}</b><span>成員</span></div><div class="kpi"><b>${ME.linked}</b><span>已綁定 Google</span></div><div class="kpi"><b>${ME.open_supply}</b><span>待處理物資回報</span></div></div></div>
      <div class="card"><h2>${icon('gear')}系統狀態</h2><div class="row wrap">
        ${flag(e.google_configured, 'Google 登入已設定', 'Google 登入未設定')}
        ${flag(e.ai_credentials, `AI 憑證可用（${esc(e.model)}）`, 'AI 憑證未設定')}
        ${flag(e.smtp_configured, 'SMTP 已設定', 'SMTP 未設定')}
        ${flag(e.email_sending_enabled, '寄信已啟用', '寄信未啟用（只產生草稿）')}</div>
        <p class="small muted">最高權限帳號：${esc(e.superadmin_email)}（永遠是管理者，無法被移除或停用）</p></div>
      <div class="card"><h2>${icon('share')}LINE 群組訊息</h2><pre class="mail" id="lt">載入中…</pre><button class="btn ghost sm" id="cp">${icon('copy', 'sm')}複製</button></div>`);
    const t = await api('GET', '/api/admin/share-text'); $('#lt').textContent = t.text;
    $('#cp').onclick = () => copyText(t.text);
  }

  // ---------- 成員權限 ----------
  async function members() {
    const list = await api('GET', '/api/admin/members');
    const roleSel = m => `<select data-f="role" ${m.is_super ? '' : ''}>${[['member', '組員'], ['vice_leader', '副組長'], ['leader', '組長']].map(([v, n]) => `<option value="${v}" ${m.role === v ? 'selected' : ''}>${n}</option>`).join('')}</select>`;
    view(`<div class="card"><h2>${icon('plus')}新增成員</h2>
      <div class="row wrap"><input type="text" id="nn" placeholder="姓名" style="flex:1;min-width:120px"><input type="email" id="ne" placeholder="Email（選填，用於提醒信與 Google 自動綁定）" style="flex:2;min-width:200px">
      <select id="nr" style="width:auto"><option value="member">組員</option><option value="vice_leader">副組長</option><option value="leader">組長</option></select><button class="btn" id="add">新增</button></div></div>
      <div class="card"><h2>${icon('users')}成員與權限（${list.filter(m => m.active).length} 位）</h2>
      <p class="small muted">修改後自動儲存。「管理者」可進入後台、指派他人為管理者。組長／副組長可發公告。</p>
      <div class="tblwrap"><table class="tbl"><tr><th>姓名</th><th>Email</th><th>群組</th><th>角色</th><th>管理者</th><th>月費</th><th class="num">點數</th><th>Google</th><th></th></tr>
      ${list.map(m => `<tr data-id="${m.id}" class="${m.active ? '' : 'muted'}">
        <td><input type="text" data-f="name" value="${esc(m.name)}" style="width:90px">${m.is_super ? `<div><span class="pill red">${icon('crown', 'sm')}最高權限</span></div>` : ''}</td>
        <td><input type="email" data-f="email" value="${esc(m.email || '')}" ${m.is_super ? 'disabled' : ''} style="width:170px"></td>
        <td><input type="text" data-f="group_name" value="${esc(m.group_name)}" style="width:72px"></td>
        <td>${roleSel(m)}</td>
        <td><input type="checkbox" data-f="is_admin" ${m.is_admin ? 'checked' : ''} ${m.is_super ? 'disabled' : ''}></td>
        <td><input type="number" data-f="plan_fee" value="${m.plan_fee}" min="0" style="width:70px"></td>
        <td class="num">${m.points}</td>
        <td>${m.linked ? `<span class="pill ok">已綁定</span>${m.is_super ? '' : ` <button class="btn sm line" data-unlink="${m.id}">解除</button>`}` : '<span class="pill">未綁定</span>'}</td>
        <td>${m.is_super ? '' : m.active ? `<button class="btn sm danger" data-del="${m.id}">${icon('bin', 'sm')}移除</button>` : `<button class="btn sm ghost" data-act="${m.id}">恢復</button>`}
          <button class="btn sm line" data-pts="${m.id}" data-name="${esc(m.name)}">調點</button></td></tr>`).join('')}
      </table></div></div>`);
    $('#add').onclick = async () => {
      try { await api('POST', '/api/admin/members', { name: $('#nn').value, email: $('#ne').value, role: $('#nr').value }); toast('已新增'); members(); } catch (e) { toast(e.message, true); }
    };
    document.querySelectorAll('tr[data-id] [data-f]').forEach(inp => inp.onchange = async () => {
      const id = inp.closest('tr').dataset.id; const f = inp.dataset.f;
      const v = inp.type === 'checkbox' ? inp.checked : inp.value;
      if (f === 'is_admin' && !confirm(v ? '確定指派為管理者？管理者可修改所有人的權限。' : '確定移除管理者權限？')) { inp.checked = !v; return; }
      try { await api('PUT', `/api/admin/members/${id}`, { [f]: v }); toast('已儲存'); } catch (e) { toast(e.message, true); members(); }
    });
    document.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!confirm('確定移除這位成員？有紀錄的成員會改為停用並保留歷史。')) return;
      try { const r = await api('DELETE', `/api/admin/members/${b.dataset.del}`); toast(r.message || '已刪除'); members(); } catch (e) { toast(e.message, true); }
    });
    document.querySelectorAll('[data-act]').forEach(b => b.onclick = async () => { await api('PUT', `/api/admin/members/${b.dataset.act}`, { active: true }); members(); });
    document.querySelectorAll('[data-unlink]').forEach(b => b.onclick = async () => {
      if (!confirm('解除這位成員的 Google 綁定？對方會被登出。')) return;
      try { await api('PUT', `/api/admin/members/${b.dataset.unlink}`, { unlink_google: true }); members(); } catch (e) { toast(e.message, true); }
    });
    document.querySelectorAll('[data-pts]').forEach(b => b.onclick = async () => {
      const p = prompt(`調整「${b.dataset.name}」的點數（可輸入負數）`, '5'); if (!p) return;
      const reason = prompt('原因', '額外協助') || '';
      try { const r = await api('POST', '/api/admin/points', { member_id: Number(b.dataset.pts), points: Number(p), reason }); toast(`目前 ${r.total} 點`); members(); } catch (e) { toast(e.message, true); }
    });
  }

  // ---------- 期別與到期日 ----------
  async function period() {
    const [ov, periods, claims] = await Promise.all([api('GET', '/api/admin/overview'), api('GET', '/api/admin/periods'), api('GET', '/api/admin/claims')]);
    const p = ov.period;
    view(`<div class="card"><h2>${icon('calendar')}本期設定</h2>
      <label class="f">標題</label><input type="text" id="pt" value="${esc(p.title)}">
      <div class="row"><div class="grow"><label class="f">開始日</label><input type="date" id="ps" value="${p.start_date}"></div><div class="grow"><label class="f">截止日（提醒信中的到期日）</label><input type="date" id="pd" value="${p.deadline}"></div></div>
      <button class="btn" style="margin-top:12px" id="save">儲存</button></div>
      <div class="card"><h2>${icon('plus')}開新一期</h2><p class="small muted">開新一期後，大家會看到全新的認領表；舊資料與點數都會保留。</p>
      <div class="row wrap"><input type="date" id="nd" style="width:auto"><label class="row small"><input type="checkbox" id="copy"> 沿用本期的認領人</label><button class="btn" id="newp">開新一期</button></div></div>
      <div class="card"><h2>${icon('list')}本期認領明細</h2><div class="tblwrap"><table class="tbl"><tr><th>區域</th><th>認領人</th><th>狀態</th><th>來源</th><th></th></tr>
      ${claims.map(c => `<tr><td>${esc(c.area_name)}</td><td>${esc(c.member_name)}</td><td>${c.status === 'done' ? '<span class="pill ok">完成</span>' : `<span class="pill warn">${c.progress}%</span>`}</td><td class="small">${{ google: 'Google 登入', anon: '未登入', admin: '管理者' }[c.via] || c.via}</td><td><button class="btn sm danger" data-rv="${c.id}">撤銷</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">尚無認領</td></tr>'}</table></div></div>
      <div class="card"><h2>${icon('clock')}歷史期別</h2><table class="tbl"><tr><th>期別</th><th>截止</th><th class="num">認領/完成</th><th></th></tr>
      ${periods.map(x => `<tr><td>${esc(x.title)} ${x.is_current ? '<span class="pill ok">目前</span>' : ''}</td><td>${x.deadline}</td><td class="num">${x.claims}/${x.done}</td><td>${x.is_current ? '' : `<button class="btn sm line" data-actp="${x.id}">設為目前</button>`}</td></tr>`).join('')}</table></div>`);
    $('#save').onclick = async () => {
      try { await api('PUT', '/api/admin/periods/current', { title: $('#pt').value, start_date: $('#ps').value, deadline: $('#pd').value }); toast('已更新到期日'); period(); } catch (e) { toast(e.message, true); }
    };
    $('#newp').onclick = async () => {
      if (!confirm('確定開新一期？')) return;
      try { await api('POST', '/api/admin/periods', { deadline: $('#nd').value || undefined, copy_claims: $('#copy').checked }); toast('已開新一期'); period(); } catch (e) { toast(e.message, true); }
    };
    document.querySelectorAll('[data-rv]').forEach(b => b.onclick = async () => { if (confirm('撤銷這筆認領？已獲得的點數會一併扣除。')) { await api('DELETE', `/api/admin/claims/${b.dataset.rv}`); toast('已撤銷'); period(); } });
    document.querySelectorAll('[data-actp]').forEach(b => b.onclick = async () => { await api('POST', `/api/admin/periods/${b.dataset.actp}/activate`); period(); });
  }

  // ---------- 通知信 ----------
  async function reminder() {
    const [st, mem, ob] = await Promise.all([api('GET', '/api/admin/settings'), api('GET', '/api/admin/members'), api('GET', '/api/admin/outbox')]);
    const active = mem.filter(m => m.active);
    view(`<div class="card"><h2>${icon('mail')}提醒信範本</h2>
      <p class="small muted">可用的替換欄位：{site_name} 平台名稱、{name} 姓名、{period} 期別、{deadline} 截止日（短）、{deadline_full} 截止日（完整）、{my_areas} 個人認領狀況、{open_areas} 未認領區域、{link} 網址、{supply_note} 物資說明。到期日請在「到期日」分頁修改。</p>
      <label class="f">主旨</label><input type="text" id="rs" value="${esc(st.reminder_subject)}">
      <label class="f">內文</label><textarea id="rb" style="min-height:260px">${esc(st.reminder_body)}</textarea>
      <div class="row wrap" style="margin-top:10px"><button class="btn" id="save">儲存範本</button><button class="btn ghost" id="ai">${icon('sparkle', 'sm')}AI 幫我改寫</button></div></div>
      <div class="card"><h2>${icon('eye')}預覽</h2><select id="pm">${active.map(m => `<option value="${m.id}">${esc(m.name)}${m.email ? '' : '（無 Email）'}</option>`).join('')}</select>
      <pre class="mail" id="pv"></pre></div>
      <div class="card"><h2>${icon('list')}寄送</h2>
      ${ob.sending_enabled ? '<div class="okbox">寄信功能已啟用。寄出前仍會再確認一次。</div>' : `<div class="warnbox">目前只會產生草稿，不會真的寄出。要啟用寄信：在伺服器的 .env 設定 SMTP_USER、SMTP_PASS（Google「應用程式密碼」），並加上 EMAIL_SEND_ENABLED=true 後執行 restart.sh。</div>`}
      <div class="row wrap"><button class="btn ghost" id="q1">產生全部成員的草稿</button><button class="btn ghost" id="q2">只產生「還沒完成」的人</button><button class="btn acc" id="send" ${ob.sending_enabled ? '' : 'disabled'}>${icon('mail', 'sm')}寄出所有草稿</button></div>
      <div class="tblwrap" style="margin-top:10px"><table class="tbl"><tr><th>收件人</th><th>Email</th><th>狀態</th><th>時間</th><th></th></tr>
      ${ob.items.map(o => `<tr><td>${esc(o.name || '')}</td><td>${esc(o.to_email || '')}</td><td><span class="pill ${o.status === 'sent' ? 'ok' : o.status === 'failed' ? 'red' : o.status === 'skipped' ? '' : 'warn'}">${{ draft: '草稿', sent: '已寄出', failed: '失敗', skipped: '略過' }[o.status]}</span> <span class="small muted">${esc(o.error || '')}</span></td><td class="small">${fmtTime(o.sent_at || o.created_at)}</td><td><button class="btn sm line" data-view="${o.id}">看內容</button></td></tr>`).join('') || '<tr><td colspan="5" class="muted">尚無草稿</td></tr>'}</table></div></div>`);
    const preview = async () => { const r = await api('GET', `/api/admin/reminders/preview?member_id=${$('#pm').value}`); $('#pv').textContent = `收件人：${r.to || '（無 Email）'}\n主旨：${r.subject}\n\n${r.body}`; };
    $('#pm').onchange = preview; preview();
    $('#save').onclick = async () => { try { await api('PUT', '/api/admin/settings', { reminder_subject: $('#rs').value, reminder_body: $('#rb').value }); toast('範本已儲存'); preview(); } catch (e) { toast(e.message, true); } };
    $('#ai').onclick = async () => {
      const tone = prompt('想要什麼語氣？', '溫暖、幽默、簡短'); if (tone === null) return;
      $('#ai').disabled = true;
      try { const r = await api('POST', '/api/admin/reminders/ai-draft', { tone }); $('#rs').value = r.subject; $('#rb').value = r.body; toast('AI 已擬好，確認後請按「儲存範本」'); } catch (e) { toast(e.message, true); }
      $('#ai').disabled = false;
    };
    const queue = async only => { try { const r = await api('POST', '/api/admin/reminders/queue', { only_pending: only }); toast(`已產生 ${r.queued} 封草稿，略過 ${r.skipped} 位（無 Email）`); reminder(); } catch (e) { toast(e.message, true); } };
    $('#q1').onclick = () => queue(false); $('#q2').onclick = () => queue(true);
    $('#send').onclick = async () => {
      const n = ob.items.filter(o => o.status === 'draft').length;
      if (!n) return toast('沒有草稿', true);
      if (prompt(`即將寄出 ${n} 封真實的 Email。請輸入 SEND 確認`) !== 'SEND') return;
      try { const r = await api('POST', '/api/admin/outbox/send', { confirm: 'SEND' }); toast(`寄出 ${r.sent} 封，失敗 ${r.failed} 封`); reminder(); } catch (e) { toast(e.message, true); }
    };
    document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => {
      const o = ob.items.find(x => String(x.id) === b.dataset.view);
      sheet(`<div class="head"><h2>${esc(o.subject)}</h2><button class="x" data-close>${icon('close')}</button></div><pre class="mail">${esc(o.body)}</pre>`);
    });
  }

  // ---------- 區域 ----------
  async function areas() {
    const list = await api('GET', '/api/admin/areas');
    const ICONS = ['toilet-m', 'toilet-f', 'accessible', 'kitchen', 'carpet', 'hall', 'stairs', 'trash', 'auditorium', 'classroom', 'broom', 'box'];
    view(`<div class="card"><h2>${icon('map')}打掃區域</h2><p class="small muted">簡圖欄位：0 = 前樓梯直欄、1～5 = 樓層中的位置、6 = 後樓梯直欄。樓層填「全」代表貫穿各樓層。修改後自動儲存。</p>
      <div class="tblwrap"><table class="tbl"><tr><th>名稱</th><th>簡稱</th><th>樓層</th><th>圖示</th><th>人數</th><th>優先</th><th>點數</th><th>欄</th><th>排序</th><th>3 次稱號</th><th>啟用</th><th></th></tr>
      ${list.map(a => `<tr data-id="${a.id}"><td><input type="text" data-f="name" value="${esc(a.name)}" style="width:130px"></td><td><input type="text" data-f="short_name" value="${esc(a.short_name)}" style="width:90px"></td>
        <td><input type="text" data-f="floor" value="${esc(a.floor)}" style="width:46px"></td>
        <td><select data-f="icon">${ICONS.map(i => `<option ${a.icon === i ? 'selected' : ''}>${i}</option>`).join('')}</select></td>
        <td><input type="number" data-f="capacity" value="${a.capacity}" style="width:52px"></td><td><select data-f="priority"><option value="1" ${a.priority === 1 ? 'selected' : ''}>優先</option><option value="2" ${a.priority === 2 ? 'selected' : ''}>次要</option></select></td>
        <td><input type="number" data-f="points" value="${a.points}" style="width:56px"></td><td><input type="number" data-f="map_col" value="${a.map_col}" style="width:46px"></td><td><input type="number" data-f="sort" value="${a.sort}" style="width:52px"></td>
        <td><input type="text" data-f="title3" value="${esc(a.title3 || '')}" style="width:120px"></td><td><input type="checkbox" data-f="active" ${a.active ? 'checked' : ''}></td>
        <td><button class="btn sm line" data-desc="${a.id}">說明</button></td></tr>`).join('')}</table></div>
      <button class="btn ghost" style="margin-top:10px" id="add">${icon('plus', 'sm')}新增區域</button></div>`);
    document.querySelectorAll('tr[data-id] [data-f]').forEach(inp => inp.onchange = async () => {
      const id = inp.closest('tr').dataset.id; const v = inp.type === 'checkbox' ? inp.checked : inp.value;
      try { await api('PUT', `/api/admin/areas/${id}`, { [inp.dataset.f]: v }); toast('已儲存'); } catch (e) { toast(e.message, true); }
    });
    document.querySelectorAll('[data-desc]').forEach(b => b.onclick = () => {
      const a = list.find(x => String(x.id) === b.dataset.desc);
      sheet(`<div class="head"><h2>${esc(a.name)} 工作說明</h2><button class="x" data-close>${icon('close')}</button></div><textarea id="dd" style="min-height:200px">${esc(a.description)}</textarea><button class="btn block" id="ds" style="margin-top:8px">儲存</button>`,
        el => { el.querySelector('#ds').onclick = async () => { await api('PUT', `/api/admin/areas/${a.id}`, { description: el.querySelector('#dd').value }); closeSheet(); toast('已儲存'); areas(); }; });
    });
    $('#add').onclick = async () => { const name = prompt('區域名稱'); if (!name) return; try { await api('POST', '/api/admin/areas', { name }); areas(); } catch (e) { toast(e.message, true); } };
  }

  // ---------- API 用量 ----------
  function barChart(series, key, fmt) {
    const W = 720, H = 180, P = { l: 52, r: 8, t: 10, b: 24 };
    const max = Math.max(...series.map(s => s[key]), 0) || 1;
    const bw = (W - P.l - P.r) / series.length;
    const ticks = [0, max / 2, max];
    const y = v => H - P.b - (v / max) * (H - P.t - P.b);
    const bars = series.map((s, i) => {
      const h = Math.max(0, H - P.b - y(s[key])); const x = P.l + i * bw + 1; const w = Math.max(1, bw - 2);
      const r = Math.min(4, w / 2, h);
      const path = h > 0 ? `M${x},${H - P.b}v${-(h - r)}q0,${-r} ${r},${-r}h${w - 2 * r}q${r},0 ${r},${r}v${h - r}z` : '';
      return `<g><rect x="${P.l + i * bw}" y="${P.t}" width="${bw}" height="${H - P.t - P.b}" fill="transparent"><title>${s.date}：${fmt(s[key])}・${s.calls} 次呼叫</title></rect>${path ? `<path d="${path}" fill="#2f6f62" pointer-events="none"/>` : ''}</g>`;
    }).join('');
    const labels = series.map((s, i) => (i % Math.ceil(series.length / 8) === 0 ? `<text x="${P.l + i * bw + bw / 2}" y="${H - 6}" font-size="11" text-anchor="middle" fill="#6b7a76">${s.date.slice(5)}</text>` : '')).join('');
    const grid = ticks.map(t => `<line x1="${P.l}" x2="${W - P.r}" y1="${y(t)}" y2="${y(t)}" stroke="#e5ebe9"/><text x="${P.l - 6}" y="${y(t) + 4}" font-size="11" text-anchor="end" fill="#6b7a76">${fmt(t)}</text>`).join('');
    return `<div class="chartbox"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="每日 API 費用">${grid}${bars}${labels}</svg></div>`;
  }

  async function usage() {
    const days = Number(localStorage.getItem('cc.udays') || 30);
    const u = await api('GET', `/api/admin/usage?days=${days}`);
    const t = u.total;
    view(`<div class="card"><div class="spread"><h2>${icon('chart')}API 用量（${esc(u.model)}）</h2>
      <div class="seg">${[7, 30, 90].map(d => `<button data-d="${d}" class="${d === days ? 'on' : ''}">${d} 天</button>`).join('')}</div></div>
      <div class="kpis"><div class="kpi"><b>${num(t.calls)}</b><span>累計呼叫次數</span></div><div class="kpi"><b>${num(t.tokens)}</b><span>累計 Token（輸入 ${num(t.input)}／輸出 ${num(t.output)}）</span></div>
      <div class="kpi"><b>${usd(t.cost_usd)}</b><span>累計費用（約 ${twd(t.cost_twd)}）</span></div><div class="kpi"><b>${usd(u.today_cost_usd)}</b><span>今日費用／每日上限 ${usd(u.budget_usd)}</span></div>
      <div class="kpi"><b>${num(t.errors)}</b><span>失敗次數</span></div></div>
      <h3>每日費用（美元）</h3>${barChart(u.daily, 'cost_usd', v => `$${v.toFixed(v < 0.01 ? 4 : 2)}`)}
      <p class="small muted">單價（每百萬 Token）：輸入 $${u.pricing ? u.pricing.input : '?'}、輸出 $${u.pricing ? u.pricing.output : '?'}。匯率 ${u.usd_twd_rate}（可在設定修改）。費用依 API 回傳的實際 Token 數計算。</p></div>
      <div class="card"><h2>每日明細</h2><div class="tblwrap"><table class="tbl"><tr><th>日期</th><th class="num">呼叫</th><th class="num">輸入 Token</th><th class="num">輸出 Token</th><th class="num">美元</th><th class="num">台幣</th></tr>
      ${u.daily.slice().reverse().filter(d => d.calls).map(d => `<tr><td>${d.date}</td><td class="num">${d.calls}</td><td class="num">${num(d.input)}</td><td class="num">${num(d.output)}</td><td class="num">${usd(d.cost_usd)}</td><td class="num">${twd(d.cost_twd)}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">這段期間沒有呼叫</td></tr>'}</table></div></div>
      <div class="card"><h2>依功能</h2><table class="tbl"><tr><th>功能</th><th class="num">呼叫</th><th class="num">Token</th><th class="num">費用</th></tr>
      ${u.by_feature.map(f => `<tr><td>${esc({ cheer: 'AI 忍者鼓勵', reminder_draft: '提醒信擬稿', announcement_draft: '公告擬稿' }[f.feature] || f.feature)}</td><td class="num">${f.calls}</td><td class="num">${num(f.tokens)}</td><td class="num">${usd(f.cost_usd)}</td></tr>`).join('') || '<tr><td colspan="4" class="muted">尚無資料</td></tr>'}</table></div>
      <div class="card"><h2>最近 30 次呼叫</h2><div class="tblwrap"><table class="tbl"><tr><th>時間</th><th>使用者</th><th>功能</th><th class="num">Token</th><th class="num">費用</th><th>結果</th></tr>
      ${u.recent.map(r => `<tr><td class="small">${fmtTime(r.created_at)}</td><td>${esc(r.name || r.actor || '')}</td><td>${esc(r.feature)}</td><td class="num">${num(r.input_tokens + r.output_tokens)}</td><td class="num">${usd(r.cost_usd)}</td><td>${r.ok ? '<span class="pill ok">成功</span>' : `<span class="pill red">失敗</span> <span class="small">${esc(r.error || '')}</span>`}</td></tr>`).join('') || '<tr><td colspan="6" class="muted">尚無資料</td></tr>'}</table></div></div>`);
    document.querySelectorAll('[data-d]').forEach(b => b.onclick = () => { localStorage.setItem('cc.udays', b.dataset.d); usage(); });
  }

  // ---------- 財務 ----------
  async function finance() {
    const month = localStorage.getItem('cc.fmonth') || new Date().toISOString().slice(0, 7);
    const [f, mem] = await Promise.all([api('GET', `/api/admin/finance?month=${month}`), api('GET', '/api/admin/members')]);
    const s = f.summary;
    view(`<div class="card"><div class="spread"><h2>${icon('coin')}財務報表</h2><input type="month" id="mo" value="${month}" style="width:auto"></div>
      <div class="warnbox">本系統不會執行任何扣款。「實收」是管理者手動記錄的收款；「方案月費」是每位成員設定的訂閱金額，用來估算應收。</div>
      <div class="kpis"><div class="kpi"><b>${twd(s.revenue_twd)}</b><span>本月實收（應收 ${twd(s.expected_revenue_twd)}，收款率 ${pct(s.collection_rate_pct)}）</span></div>
      <div class="kpi"><b>${twd(s.api_cost_twd)}</b><span>API 成本（${usd(s.api_cost_usd)}）</span></div>
      <div class="kpi"><b>${twd(s.gross_profit_twd)}</b><span>毛利</span></div><div class="kpi"><b>${pct(s.margin_pct)}</b><span>毛利率</span></div><div class="kpi"><b>${pct(s.cost_ratio_pct)}</b><span>API 成本佔收入</span></div></div>
      <div class="row wrap" style="margin-top:10px"><a class="btn line sm" href="/api/admin/finance.csv?month=${month}">${icon('list', 'sm')}下載 CSV</a></div></div>
      <div class="card"><h2>每位成員：API 成本佔訂閱收入</h2><div class="tblwrap"><table class="tbl"><tr><th>成員</th><th class="num">方案月費</th><th class="num">實收</th><th class="num">AI 次數</th><th class="num">API 成本</th><th class="num">佔本人收入</th><th class="num">佔總收入</th><th class="num">毛利</th></tr>
      ${f.rows.map(r => `<tr><td>${esc(r.name)}</td><td class="num">${twd(r.plan_fee)}</td><td class="num">${twd(r.revenue_twd)}</td><td class="num">${r.calls}</td><td class="num">${twd(r.cost_twd)}<div class="small muted">${usd(r.cost_usd)}</div></td><td class="num">${pct(r.pct_of_own_revenue)}</td><td class="num">${pct(r.pct_of_total_revenue)}</td><td class="num">${twd(r.profit_twd)}</td></tr>`).join('')}</table></div></div>
      <div class="card"><h2>近 12 個月損益</h2><div class="tblwrap"><table class="tbl"><tr><th>月份</th><th class="num">實收</th><th class="num">API 成本</th><th class="num">毛利</th><th class="num">毛利率</th></tr>
      ${f.months.slice().reverse().map(m => `<tr><td>${m.month}</td><td class="num">${twd(m.revenue_twd)}</td><td class="num">${twd(m.api_cost_twd)}</td><td class="num">${twd(m.gross_profit_twd)}</td><td class="num">${pct(m.margin_pct)}</td></tr>`).join('')}</table></div></div>
      <div class="card"><h2>${icon('plus')}記錄收款（${month}）</h2>
      <div class="row wrap"><select id="rm" style="width:auto"><option value="">（不指定成員）</option>${mem.filter(m => m.active).map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
      <input type="number" id="ra" placeholder="金額（台幣）" style="width:140px"><input type="text" id="rn" placeholder="備註" style="flex:1;min-width:120px"><button class="btn" id="radd">記錄</button></div>
      <button class="btn ghost sm" style="margin-top:8px" id="plans">依每人方案月費，記錄本月已收款</button>
      <table class="tbl" style="margin-top:10px"><tr><th>成員</th><th class="num">金額</th><th>備註</th><th></th></tr>
      ${f.ledger.map(l => `<tr><td>${esc(l.name || '（未指定）')}</td><td class="num">${twd(l.amount_twd)}</td><td>${esc(l.note || '')}</td><td><button class="btn sm line" data-rd="${l.id}">${icon('bin', 'sm')}</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">本月沒有收款紀錄</td></tr>'}</table></div>`);
    $('#mo').onchange = () => { localStorage.setItem('cc.fmonth', $('#mo').value); finance(); };
    $('#radd').onclick = async () => { try { await api('POST', '/api/admin/revenue', { month, member_id: $('#rm').value || null, amount_twd: $('#ra').value, note: $('#rn').value }); toast('已記錄'); finance(); } catch (e) { toast(e.message, true); } };
    $('#plans').onclick = async () => { if (!confirm(`依方案月費記錄 ${month} 的收款？（已有紀錄的成員會略過；不會扣款）`)) return; const r = await api('POST', '/api/admin/revenue/from-plans', { month }); toast(`新增 ${r.created} 筆`); finance(); };
    document.querySelectorAll('[data-rd]').forEach(b => b.onclick = async () => { if (confirm('刪除這筆收款紀錄？')) { await api('DELETE', `/api/admin/revenue/${b.dataset.rd}`); finance(); } });
  }

  // ---------- 設定 ----------
  async function settings() {
    const st = await api('GET', '/api/admin/settings');
    const field = (k, label, type = 'text', hint = '') => `<label class="f">${label}</label><input type="${type}" data-k="${k}" value="${esc(st[k])}">${hint ? `<div class="small muted">${hint}</div>` : ''}`;
    view(`<div class="card"><h2>${icon('gear')}一般</h2>${field('site_name', '平台名稱')}${field('supply_note', '物資說明')}${field('early_bird_days', '提早幾天完成算早鳥', 'number')}</div>
      <div class="card"><h2>${icon('sparkle')}AI 功能</h2>
      <label class="row"><input type="checkbox" data-k="ai_enabled" ${st.ai_enabled === '1' ? 'checked' : ''}> 啟用 AI（鼓勵語、提醒信與公告擬稿）</label>
      ${field('ai_daily_budget_usd', '每日預算上限（美元）', 'number', '超過後當天停止所有 AI 呼叫')}${field('ai_member_daily_limit', '每人每日 AI 使用次數上限', 'number')}${field('usd_twd_rate', '美元兌台幣匯率', 'number')}</div>
      <div class="card"><h2>${icon('mail')}自動提醒</h2>
      <label class="row"><input type="checkbox" data-k="reminder_auto_enabled" ${st.reminder_auto_enabled === '1' ? 'checked' : ''}> 在截止日前自動寄出提醒信（需先啟用寄信功能）</label>
      ${field('reminder_days_before', '截止日前幾天寄出（上午 9 點後）', 'number')}</div>
      ${ME && ME.me.localAdmin ? `<div class="card"><h2>${icon('lock')}修改本機管理密碼</h2><input type="password" id="op" placeholder="舊密碼" autocomplete="current-password"><input type="password" id="np" placeholder="新密碼（至少 8 字元）" style="margin-top:8px" autocomplete="new-password"><button class="btn" id="cpw" style="margin-top:8px">修改密碼</button></div>` : ''}`);
    document.querySelectorAll('[data-k]').forEach(i => i.onchange = async () => {
      const v = i.type === 'checkbox' ? (i.checked ? '1' : '0') : i.value;
      try {
        await api('PUT', '/api/admin/settings', { [i.dataset.k]: v }); toast('已儲存');
        if (i.dataset.k === 'site_name') { $('#siteName').textContent = v.trim(); document.title = `${v.trim()} 管理後台`; }
      } catch (e) { toast(e.message, true); }
    });
    const c = $('#cpw'); if (c) c.onclick = async () => { try { await api('PUT', '/api/admin/password', { old_password: $('#op').value, new_password: $('#np').value }); toast('密碼已修改'); } catch (e) { toast(e.message, true); } };
  }

  async function audit() {
    const rows = await api('GET', '/api/admin/audit');
    view(`<div class="card"><h2>${icon('shield')}稽核紀錄（最近 300 筆）</h2><p class="small muted">未登入者的操作只記錄 IP 的雜湊值，不保存原始 IP。</p><div class="tblwrap"><table class="tbl"><tr><th>時間</th><th>操作者</th><th>動作</th><th>內容</th></tr>
      ${rows.map(r => `<tr><td class="small">${fmtTime(r.created_at)}</td><td class="small">${esc(r.actor)}</td><td>${esc(r.action)}</td><td class="small" style="word-break:break-all">${esc(r.detail)}</td></tr>`).join('')}</table></div></div>`);
  }

  boot().catch(e => view(`<div class="card">${esc(e.message)}</div>`));
})();
