// 打掃忍者 前台
(function () {
  const { esc, icon, api, toast, sheet, closeSheet, medal, fmtTime, fmtLocal, copyText } = window.CC;
  const S = { boot: null, me: null, mapMode: localStorage.getItem('cc.mapMode') || 'map' };
  const FLOORS = ['3F', '2M', '2F', '1F', 'B1'];
  const QUICK_NOTES = ['垃圾已經集中放在儲藏室', '衛生紙快用完了', '洗手乳需要補充', '我晚點到，先幫我留著', '這區今天有活動，已經很乾淨'];

  // ---------- 身分 ----------
  const myId = () => {
    if (S.me && S.me.member) return S.me.member.id;
    return Number(localStorage.getItem('cc.member')) || (S.me && S.me.remembered ? S.me.remembered.id : null);
  };
  // 目前記住的（未登入）身分；已綁定 Google 的成員必須登入，不算
  const rememberedName = () => { const id = myId(); const m = id && memberById(id); return m && (loggedIn() || !m.linked) ? m.name : null; };
  const memberById = id => S.boot.members.find(m => m.id === id);
  const loggedIn = () => !!(S.me && S.me.member);

  function rememberMember(id) {
    try { if (id) localStorage.setItem('cc.member', String(id)); else localStorage.removeItem('cc.member'); } catch { /* 無痕模式可能無法寫入 */ }
    if (S.me) S.me.remembered = id && memberById(id) ? { id, name: memberById(id).name } : null;
    if (!loggedIn()) api('POST', '/api/me/identity', { member_id: id || null }).catch(() => {});
  }
  // 讓瀏覽器與伺服器記住的身分一致（任一邊被清掉都能補回）
  function syncIdentity() {
    if (loggedIn()) return;
    let local = null; try { local = Number(localStorage.getItem('cc.member')) || null; } catch { /* 忽略 */ }
    const server = S.me.remembered ? S.me.remembered.id : null;
    if (local && !memberById(local)) { rememberMember(null); return; }
    if (local && local !== server) api('POST', '/api/me/identity', { member_id: local }).then(r => { S.me.remembered = r.remembered; }).catch(() => {});
    else if (!local && server) { try { localStorage.setItem('cc.member', String(server)); } catch { /* 忽略 */ } }
  }
  // 「以 ○○ 的名字…」提示列，附切換按鈕
  function asWhoHtml(verb) {
    if (loggedIn()) return `<div class="aswho">${icon('user', 'sm')}以 <b>${esc(S.me.member.name)}</b>（Google 登入）${esc(verb)}</div>`;
    const n = rememberedName();
    return n ? `<div class="aswho">${icon('user', 'sm')}以 <b>${esc(n)}</b> 的名字${esc(verb)}<button class="btn sm line" data-switch type="button">不是我</button></div>`
      : `<div class="aswho muted">${icon('user', 'sm')}第一次使用：按下後選你的名字，之後就不用再選</div>`;
  }
  function bindSwitch(root, after) {
    root.querySelectorAll('[data-switch]').forEach(b => b.onclick = () => openPicker('換成正確的名字後，之後都會用這個名字。', () => { renderWho(); after && after(); }));
  }

  // 需要成員身分時呼叫：已登入直接回傳；未登入則跳出選名字
  function pickMember(reason) {
    return new Promise(resolve => {
      if (loggedIn()) return resolve(S.me.member.id);
      const remembered = myId();
      if (remembered && rememberedName()) return resolve(remembered);
      openPicker(reason, resolve);
    });
  }

  function openPicker(reason, resolve) {
    const ms = S.boot.members;
    sheet(`<div class="head"><h2>你是哪一位？</h2><button class="x" data-close>${icon('close')}</button></div>
      <p class="muted small">${esc(reason || '選一次就會記在這支手機上。')}用 Google 登入就不用每次選名字。</p>
      <div class="namegrid">${ms.map(m => `<button data-id="${m.id}" ${m.linked ? 'disabled title="已綁定 Google，請登入"' : ''}>${m.linked ? icon('lock', 'sm') : ''}${esc(m.name)}</button>`).join('')}</div>
      ${S.boot.google_enabled ? `<a class="btn google block" style="margin-top:14px" href="/auth/google">${icon('google')}用 Google 登入</a>` : ''}`,
    el => el.querySelectorAll('.namegrid button').forEach(b => b.addEventListener('click', () => {
      const id = Number(b.dataset.id); rememberMember(id); closeSheet(); renderWho(); resolve && resolve(id);
    })));
  }

  function renderWho() {
    const btn = document.getElementById('whoBtn');
    if (loggedIn()) {
      const m = S.me.member;
      btn.innerHTML = `${m.avatar ? `<img class="avatar" src="${esc(m.avatar)}" alt="">` : icon('user')}<span>${esc(m.name)}</span>`;
    } else if (myId() && memberById(myId())) {
      btn.innerHTML = `${icon('user')}<span>${esc(memberById(myId()).name)}</span>`;
    } else {
      btn.innerHTML = `${icon('user')}<span>我是誰？</span>`;
    }
  }

  document.getElementById('whoBtn').addEventListener('click', () => {
    if (loggedIn()) { location.hash = '#/me'; return; }
    sheet(`<div class="head"><h2>登入或選擇身分</h2><button class="x" data-close>${icon('close')}</button></div>
      <p class="small muted">不登入也能用：選一次你的名字，就會記在這支手機上。<br>用 Google 登入的好處：不用每次選名字、別人不能冒用你的名字、可以收私訊。</p>
      ${S.boot.google_enabled ? `<a class="btn google block" href="/auth/google">${icon('google')}用 Google 登入</a>` : '<div class="warnbox">Google 登入尚未設定</div>'}
      <button class="btn ghost block" style="margin-top:8px" id="pickName">${icon('users')}選擇我的名字（免登入）</button>
      ${myId() ? '<button class="btn line block" style="margin-top:8px" id="forget">這不是我，清除記住的名字</button>' : ''}`,
    el => {
      el.querySelector('#pickName').onclick = () => openPicker('', () => refresh());
      const f = el.querySelector('#forget'); if (f) f.onclick = () => { rememberMember(null); closeSheet(); renderWho(); render(); };
    });
  });

  // ---------- 資料 ----------
  async function refresh() {
    const [boot, me] = await Promise.all([api('GET', '/api/bootstrap'), api('GET', '/api/me')]);
    S.boot = boot; S.me = me;
    syncIdentity();
    const p = boot.period;
    document.getElementById('topSub').textContent = `截止 ${p.deadline_short}${p.days_left >= 0 ? `・剩 ${p.days_left} 天` : '・已過截止日'}`;
    renderWho();
    render();
  }

  function areaState(a) {
    const n = a.claims.length; const done = a.claims.filter(c => c.status === 'done').length;
    const prog = a.claims.some(c => c.status === 'in_progress');
    if (n && done === n && n >= a.capacity) return 'done';
    if (done > 0 && n >= a.capacity) return 'done';
    if (prog || done > 0) return 'prog';
    if (n >= a.capacity) return 'full';
    if (n > 0) return 'partial';
    return 'open';
  }
  const STATE_LABEL = { open: '待認領', partial: '還缺人', full: '已認領', prog: '進行中', done: '已完成' };
  const STATE_PILL = { open: 'red', partial: 'warn', full: 'pri', prog: 'warn', done: 'ok' };

  // ---------- 畫面：認領 ----------
  function viewMap() {
    const b = S.boot; const p = b.period; const me = myId();
    const pct = b.stats.areas ? Math.round(b.stats.done / b.stats.areas * 100) : 0;
    const myClaims = b.areas.flatMap(a => a.claims.filter(c => c.member_id === me).map(c => ({ ...c, area: a })));
    const pinned = b.announcements.find(x => x.pinned) || null;
    let html = `<section class="banner">
      <div class="title">${esc(p.title)}</div>
      <div class="deadline">${icon('calendar', 'sm')}截止：${esc(p.deadline_full)} ${p.days_left >= 0 ? `<span class="count">剩 ${p.days_left} 天</span>` : '<span class="count">已截止</span>'}</div>
      <div class="progress"><i style="width:${pct}%"></i></div>
      <div class="stats"><span>${b.stats.claimed}/${b.stats.areas} 區已認領</span><span>${b.stats.done}/${b.stats.areas} 區已完成</span><a href="/api/period.ics" style="color:#fff">${icon('calendar', 'sm')} 加入行事曆</a></div>
    </section>`;
    if (pinned) html += `<div class="notice" data-go="#/news">${icon('megaphone')}<div><b>${esc(pinned.title)}</b><div class="body small">${esc(pinned.body.slice(0, 80))}${pinned.body.length > 80 ? '…' : ''}</div></div></div>`;
    if (myClaims.length) {
      html += `<div class="card"><h2>${icon('broom')}我的認領</h2>${myClaims.map(c => `<div class="arealist"><div class="it" data-area="${c.area.id}">
        <div class="icn ${c.status === 'done' ? 'done' : ''}">${icon(c.status === 'done' ? 'check' : c.area.icon)}</div>
        <div class="grow"><b>${esc(c.area.name)}</b><div class="meta">${c.status === 'done' ? `已完成・+${c.points} 點` : `進度 ${c.progress}%・打掃完按「回報」`}</div></div>
        ${c.status === 'done' ? `<div class="bar d"><i style="width:100%"></i></div>` : `<button class="btn acc sm" type="button">${icon('check', 'sm')}回報</button>`}</div></div>`).join('')}</div>`;
    }
    html += `<div class="card"><div class="spread"><h2>${icon('map')}打掃區域</h2>
      <div class="seg"><button data-mode="map" class="${S.mapMode === 'map' ? 'on' : ''}">${icon('map', 'sm')}簡圖</button><button data-mode="list" class="${S.mapMode === 'list' ? 'on' : ''}">${icon('list', 'sm')}清單</button></div></div>
      ${S.mapMode === 'map' ? floorMap() : areaList()}
      <div class="legend"><span><i></i>待認領</span><span><i class="p"></i>還缺人／進行中</span><span><i class="f"></i>已認領</span><span><i class="d"></i>已完成</span><span><i class="m"></i>我的</span></div>
      <p class="small muted" style="margin:8px 0 0">${icon('box', 'sm')} ${esc(b.supply_note)}　前 10 項優先認領，完成後再協助次要項目。</p></div>
      <div class="row wrap"><button class="btn line sm" id="shareBtn">${icon('share', 'sm')}複製進度到 LINE</button></div>`;
    view(html);
    document.querySelectorAll('[data-mode]').forEach(x => x.onclick = () => { S.mapMode = x.dataset.mode; localStorage.setItem('cc.mapMode', S.mapMode); render(); });
    document.querySelectorAll('[data-area]').forEach(x => x.onclick = () => openArea(Number(x.dataset.area)));
    document.querySelectorAll('[data-go]').forEach(x => x.onclick = () => { location.hash = x.dataset.go; });
    document.getElementById('shareBtn').onclick = async () => copyText((await api('GET', '/api/share-text')).text);
  }

  function cellHtml(a, extraAttrs = '') {
    const st = areaState(a); const me = myId();
    const mine = a.claims.some(c => c.member_id === me);
    const dots = [];
    for (let i = 0; i < Math.max(a.capacity, a.claims.length); i++) {
      const c = a.claims[i]; dots.push(`<i class="${c ? (c.status === 'done' ? 'd' : 'f') : ''}"></i>`);
    }
    const names = a.claims.map(c => c.member_name).join('、');
    return `<button class="cell st-${st} ${a.priority === 2 ? 'sec' : ''} ${mine ? 'mine' : ''}" data-area="${a.id}" ${extraAttrs} aria-label="${esc(a.name)} ${STATE_LABEL[st]}">
      ${icon(st === 'done' ? 'check' : a.icon)}<span class="nm">${esc(a.floor === '全' ? a.short_name : a.short_name.replace(/^(B1|1F|2F|2M|3F)\s*/, ''))}</span>
      ${a.priority === 2 ? '<span class="tag">次要</span>' : ''}
      <span class="cap">${dots.join('')}</span>
      <span class="ppl">${names ? esc(names) : STATE_LABEL[st]}</span></button>`;
  }

  // 用表格畫的樓層簡圖：每列一個樓層，最下面一列是貫穿各樓層的前、後樓梯
  function floorMap() {
    const areas = S.boot.areas;
    const stairs = areas.filter(a => a.floor === '全').sort((x, y) => x.map_col - y.map_col);
    const row = (label, cells, cls = '') => {
      const span = Math.max(1, 5 - cells.length + 1);
      const tds = cells.map((c, idx) => `<td ${idx === cells.length - 1 && span > 1 ? `colspan="${span}"` : ''}>${c}</td>`).join('');
      return `<tr class="${cls}"><th class="floor">${label}</th>${tds}</tr>`;
    };
    let rows = '';
    FLOORS.forEach(f => {
      const list = areas.filter(a => a.floor === f).sort((x, y) => x.map_col - y.map_col || x.sort - y.sort);
      const cells = list.map(a => cellHtml(a));
      if (f === '3F') cells.push(`<div class="cell info">${icon('box')}<span class="nm">物資室</span><span class="ppl">最後一間</span></div>`);
      if (!cells.length) cells.push('');
      rows += row(f, cells);
    });
    if (stairs.length) {
      const cells = stairs.map(a => cellHtml(a));
      const tds = cells.map((c, i) => `<td colspan="${i === 0 ? 3 : 2}">${c}</td>`).join('');
      rows += `<tr class="stairs"><th class="floor">樓梯</th>${tds}</tr>`;
    }
    return `<div class="mapwrap"><table class="floormap"><tbody>${rows}</tbody></table></div><p class="small muted" style="margin:4px 0 0">點一下格子就能認領或回報。</p>`;
  }

  function areaList() {
    const sec = p => S.boot.areas.filter(a => a.priority === p);
    const item = a => {
      const st = areaState(a); const names = a.claims.map(c => `${c.member_name}${c.status === 'done' ? '（完成）' : c.progress ? `（${c.progress}%）` : ''}`).join('、');
      return `<div class="it" data-area="${a.id}"><div class="icn ${st === 'done' ? 'done' : ''}">${icon(st === 'done' ? 'check' : a.icon)}</div>
        <div class="grow"><b>${esc(a.name)}</b> <span class="muted small">${esc(a.floor === '全' ? '各樓層' : a.floor)}</span>
        <div class="meta">建議 ${a.capacity} 人・${a.points} 點${names ? `・${esc(names)}` : ''}</div></div>
        <span class="pill ${STATE_PILL[st]}">${STATE_LABEL[st]}</span></div>`;
    };
    return `<div class="sectitle">優先認領</div><div class="arealist">${sec(1).map(item).join('')}</div>
      <div class="sectitle">次要打掃項目（上述完成後再協助）</div><div class="arealist">${sec(2).map(item).join('')}</div>`;
  }

  // ---------- 區域面板 ----------
  // forClaimId：管理者代為回報某位認領人
  async function openArea(id, forClaimId) {
    const a = S.boot.areas.find(x => x.id === id); if (!a) return;
    const me = myId();
    const mine = a.claims.find(c => c.member_id === me);
    const isAdmin = !!(S.me && S.me.isAdmin);
    const target = mine || (isAdmin && forClaimId ? a.claims.find(c => c.id === forClaimId) : null);
    const forOther = !!target && target !== mine;
    let msgs = [];
    try { msgs = await api('GET', `/api/messages?area_id=${a.id}`); } catch { /* 留言載入失敗不影響認領 */ }
    // 別人的認領列：依身分提供「我是這位」／「這是我（改綁定）」／「代為回報」
    const claimerActions = c => {
      if (c.member_id === me) return '<span class="pill pri">我</span>';
      const m = memberById(c.member_id); const unlinked = m && !m.linked;
      const out = [];
      if (!loggedIn() && unlinked) out.push(`<button class="btn sm" data-iam="${c.member_id}">我是${esc(c.member_name)}</button>`);
      if (loggedIn() && unlinked) out.push(`<button class="btn sm line" data-relink="${c.member_id}">這是我</button>`);
      if (isAdmin && c.status !== 'done') out.push(`<button class="btn sm ghost" data-for="${c.id}">代為回報</button>`);
      return out.length ? `<div class="cacts">${out.join('')}</div>` : '';
    };
    const claimers = a.claims.length ? a.claims.map(c => `<div class="claimer ${target && c.id === target.id ? 'me' : ''}">
        ${icon(c.status === 'done' ? 'check' : 'user')}<div class="grow"><b>${esc(c.member_name)}</b>
        <div class="small muted">${c.status === 'done' ? `完成於 ${fmtTime(c.done_at)}・+${c.points} 點` : `進度 ${c.progress}%`}${c.note ? `・${esc(c.note)}` : ''}</div>
        ${c.photo ? `<img class="photo" src="${esc(c.photo)}" alt="打掃照片" loading="lazy">` : ''}
        ${c.cheer ? `<div class="cheer">${icon('shuriken', 'sm')}<span>${esc(c.cheer)}</span></div>` : ''}</div>
        ${claimerActions(c)}<div class="bar ${c.status === 'done' ? 'd' : ''}"><i style="width:${c.progress}%"></i></div></div>`).join('') : '<p class="muted small">還沒有人認領，搶頭香！</p>';

    let action = '';
    if (target) {
      const done = target.status === 'done';
      action = `<div class="reportbox ${done ? 'isdone' : ''}">
        <h3 style="margin-top:0">${icon('check', 'sm')} ${forOther ? `代 ${esc(target.member_name)} 回報` : done ? '你已完成這一區' : '打掃完了嗎？'}</h3>
        ${done ? `<p class="small muted" style="margin:0 0 8px">已拿到 +${target.points} 點。如果按錯，可以改回下面的進度。</p>` : ''}
        <label class="f">${icon('camera', 'sm')} 照片（選填，附照片 +2 點）</label>
        <input type="file" id="photo" accept="image/*">
        <label class="f">備註（選填）</label>
        <div class="chips">${QUICK_NOTES.slice(0, 3).map(q => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
        <input type="text" id="note" maxlength="300" value="${esc(target.note || '')}" placeholder="例如：垃圾已經集中放在儲藏室">
        ${done ? '' : `<button class="btn acc block big" style="margin-top:12px" id="finish">${icon('check')}${forOther ? `${esc(target.member_name)} 已打掃完成` : '我打掃完了'}</button>`}
        <div class="small muted" style="margin:12px 0 6px">${done ? '修改進度' : '還沒做完？回報目前進度'}</div>
        <div class="steps" id="steps">${[0, 25, 50, 75, 100].map(v => `<button data-v="${v}" class="${target.progress === v ? 'on' : ''} ${v === 100 ? 'full' : ''}">${v === 100 ? '完成' : v + '%'}</button>`).join('')}</div>
        <button class="btn line block" style="margin-top:8px" id="report">送出進度</button>
        ${done && !forOther && S.boot.ai_enabled && !target.cheer ? `<button class="btn ghost block" style="margin-top:8px" id="cheer">${icon('sparkle')}召喚 AI 忍者給我鼓勵</button>` : ''}
        ${!done ? `<button class="btn line block sm" style="margin-top:8px" id="release">${forOther ? `取消 ${esc(target.member_name)} 的認領` : '放棄認領'}</button>` : ''}
      </div>`;
    } else {
      const full = a.claims.length >= a.capacity;
      const n = loggedIn() ? S.me.member.name : rememberedName();
      action = `${a.claims.length && !loggedIn() ? '<p class="small muted" style="margin:0 0 6px">要回報自己認領的區域？在上面的認領人旁按「我是…」。</p>' : ''}
        ${asWhoHtml('認領')}<button class="btn ${full ? 'line' : 'acc'} block" id="claim">${icon('broom')}${full ? `已額滿，${n ? `${esc(n)} ` : '我'}也想加入協助` : n ? `${esc(n)} 認領這一區` : '我來認領這一區'}</button>`;
    }
    const areaMsgs = msgs.length ? msgs.slice(0, 5).map(msgHtml).join('') : '<p class="muted small">還沒有留言</p>';
    sheet(`<div class="head"><div class="icn" style="color:var(--pri)">${icon(a.icon, 'lg')}</div><h2>${esc(a.name)}</h2><button class="x" data-close>${icon('close')}</button></div>
      <div class="row wrap small"><span class="pill">${esc(a.floor === '全' ? '各樓層' : a.floor)}</span><span class="pill">建議 ${a.capacity} 人</span><span class="pill pri">${a.points} 點</span>${a.priority === 2 ? '<span class="pill warn">次要項目</span>' : '<span class="pill red">優先</span>'}${a.title3 ? `<span class="pill">累計 3 次得稱號「${esc(a.title3)}」</span>` : ''}</div>
      ${target ? action : ''}
      <h3>認領人</h3>${claimers}
      ${target ? '' : action}
      <h3>工作內容</h3><div class="desc">${esc(a.description)}</div>
      <h3>${icon('chat', 'sm')} 這區的留言</h3>${areaMsgs}
      <div class="row" style="margin-top:6px"><input type="text" id="amsg" maxlength="500" placeholder="留言給大家，例如：我週六早上 10 點到"><button class="btn sm" id="amsgSend">送出</button></div>`,
    el => {
      let progress = target ? target.progress : 0;
      const steps = el.querySelector('#steps');
      if (steps) steps.querySelectorAll('button').forEach(b => b.onclick = () => { progress = Number(b.dataset.v); steps.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); });
      el.querySelectorAll('[data-q]').forEach(c => c.onclick = () => { el.querySelector('#note').value = c.dataset.q; });
      bindSwitch(el, () => openArea(a.id));
      el.querySelectorAll('[data-iam]').forEach(b => b.onclick = () => { rememberMember(Number(b.dataset.iam)); renderWho(); render(); openArea(a.id); });
      el.querySelectorAll('[data-for]').forEach(b => b.onclick = () => openArea(a.id, Number(b.dataset.for)));
      el.querySelectorAll('[data-relink]').forEach(b => b.onclick = () => relinkTo(Number(b.dataset.relink), () => openArea(a.id)));
      const claim = el.querySelector('#claim');
      if (claim) claim.onclick = () => doClaim(a);
      const send = async (btn, value, label) => {
        const fd = new FormData();
        fd.append('progress', String(value)); fd.append('note', el.querySelector('#note').value);
        if (!loggedIn() || forOther) fd.append('member_id', String(target.member_id));
        const f = el.querySelector('#photo').files[0]; if (f) fd.append('photo', f);
        btn.disabled = true; btn.textContent = '送出中…';
        try {
          const r = await api('POST', `/api/claims/${target.id}/report`, fd, true);
          closeSheet(); await refresh();
          if (r.points) { if (forOther) toast(`已代 ${target.member_name} 回報完成，+${r.points} 點`); else celebrate(r); } else toast('已更新進度');
        } catch (e) { toast(e.message, true); btn.disabled = false; btn.textContent = label; }
      };
      const fin = el.querySelector('#finish');
      if (fin) fin.onclick = () => send(fin, 100, fin.textContent);
      const rep = el.querySelector('#report');
      if (rep) rep.onclick = () => send(rep, progress, '送出進度');
      const rel = el.querySelector('#release');
      if (rel) rel.onclick = async () => {
        if (!confirm(`確定要${forOther ? `取消 ${target.member_name} 的` : '放棄'}「${a.name}」嗎？`)) return;
        try { await api('DELETE', `/api/claims/${target.id}${!loggedIn() || forOther ? `?member_id=${target.member_id}` : ''}`); closeSheet(); toast('已取消認領'); refresh(); } catch (e) { toast(e.message, true); }
      };
      const ch = el.querySelector('#cheer');
      if (ch) ch.onclick = async () => {
        ch.disabled = true; ch.textContent = 'AI 忍者趕來中…';
        try { const r = await api('POST', `/api/claims/${target.id}/cheer`, { member_id: target.member_id }); ch.outerHTML = `<div class="cheer">${icon('shuriken', 'sm')}<span>${esc(r.cheer)}</span></div>`; refresh(); }
        catch (e) { toast(e.message, true); ch.disabled = false; ch.textContent = '召喚 AI 忍者給我鼓勵'; }
      };
      el.querySelector('#amsgSend').onclick = async () => {
        const body = el.querySelector('#amsg').value.trim(); if (!body) return;
        const mid = await pickMember('留言前請先告訴我們你是誰。');
        try { const r = await api('POST', '/api/messages', { body, area_id: a.id, member_id: mid }); toast('已留言'); showUnlocks(r.unlocked); openArea(a.id); } catch (e) { toast(e.message, true); }
      };
    });
  }

  const relinkable = () => S.boot.members.filter(m => !m.linked && (!loggedIn() || m.id !== S.me.member.id));
  // 已登入者改綁定到名單上的名字（Google 名稱和名單不同時）
  async function relinkTo(memberId, after) {
    const m = memberById(memberId); if (!m) return;
    if (!confirm(`把你的 Google 帳號改綁定到名單上的「${m.name}」？\n目前「${S.me.member.name}」的點數、認領與留言會一起併過去，之後都以「${m.name}」顯示。`)) return;
    try { await api('POST', '/api/me/relink', { member_id: memberId }); toast(`已改為「${m.name}」`); await refresh(); after && after(); } catch (e) { toast(e.message, true); }
  }

  async function doClaim(a, force) {
    const mid = await pickMember(`要認領「${a.name}」，請先選你的名字。`);
    try {
      await api('POST', '/api/claims', { area_id: a.id, member_id: mid, force: !!force });
      closeSheet(); toast(`認領成功：${a.name}`); await refresh();
    } catch (e) {
      if (e.status === 409 && !force && /額滿/.test(e.message)) { if (confirm(e.message)) return doClaim(a, true); return; }
      toast(e.message, true);
    }
  }

  function celebrate(r) {
    const u = r.unlocked || [];
    sheet(`<div class="celebrate">
      ${u.length ? medal(u[0].icon, u[0].tier) : `<img src="/img/logo.svg" alt="" style="width:110px;margin:10px auto;display:block">`}
      <div class="pts">+${r.points} 點</div>
      <div class="small muted">${(r.items || []).map(i => `${esc(i.reason)} +${i.points}`).join('・')}</div>
      ${u.map(x => `<h3>解鎖稱號「${esc(x.title)}」</h3><div class="small muted">${esc(x.desc)}（額外 +5 點）</div>`).join('')}
      <p>累計 ${r.total_points} 點，辛苦了！</p>
      <button class="btn block" data-close>太好了</button></div>`);
  }
  function showUnlocks(u) { if (u && u.length) toast(`解鎖稱號「${u.map(x => x.title).join('」「')}」`); }

  // ---------- 留言板 ----------
  function msgHtml(m) {
    const me = myId();
    const vis = m.visibility === 'private' ? `<span class="pill red">${icon('lock', 'sm')}私訊給 ${esc(m.recipient_name || '')}</span>` : m.visibility === 'leaders' ? `<span class="pill warn">${icon('lock', 'sm')}只給組長</span>` : '';
    const kind = m.kind === 'meetup' ? `<span class="pill pri">${icon('users', 'sm')}邀約</span>` : m.kind === 'supply' ? `<span class="pill red">${icon('box', 'sm')}物資</span>` : '';
    const joined = m.joiners && m.joiners.some(j => j.id === me);
    return `<div class="msg ${m.kind} ${m.resolved ? 'resolved' : ''}" data-mid="${m.id}">
      <div class="h"><b>${esc(m.author_name)}</b>${kind}${vis}${m.area_name ? `<span class="pill">${esc(m.area_name)}</span>` : ''}<span class="muted">${fmtTime(m.created_at)}</span></div>
      ${m.kind === 'meetup' ? `<div class="small" style="margin-top:4px">${icon('clock', 'sm')} <b>${esc(fmtLocal(m.meet_at))}</b> 一起打掃</div>` : ''}
      <div class="b">${esc(m.body)}</div>
      ${m.kind === 'meetup' ? `<div class="row wrap small" style="margin-top:6px"><span class="muted">${m.joiners.length} 人參加：${esc(m.joiners.map(j => j.name).join('、'))}</span><button class="btn sm ${joined ? 'line' : ''}" data-join="${m.id}">${joined ? '取消參加' : '我也去'}</button></div>` : ''}
      ${m.kind === 'supply' && S.me && S.me.canAnnounce ? `<button class="btn sm line" data-resolve="${m.id}" style="margin-top:6px">${m.resolved ? '標為未處理' : '標為已處理'}</button>` : ''}
      ${(S.me && S.me.member && S.me.member.id === m.author_id) || (S.me && S.me.canAnnounce) ? `<button class="btn sm line" data-del="${m.id}" style="margin-top:6px">${icon('bin', 'sm')}刪除</button>` : ''}
    </div>`;
  }

  function bindMsgActions(root, after) {
    root.querySelectorAll('[data-join]').forEach(b => b.onclick = async () => {
      const mid = await pickMember('參加邀約前請先選你的名字。');
      try { const r = await api('POST', `/api/messages/${b.dataset.join}/join`, { member_id: mid }); toast(r.joined ? '已報名，到時見！' : '已取消'); after(); } catch (e) { toast(e.message, true); }
    });
    root.querySelectorAll('[data-del]').forEach(b => b.onclick = async () => {
      if (!confirm('刪除這則留言？')) return;
      try { await api('DELETE', `/api/messages/${b.dataset.del}`); after(); } catch (e) { toast(e.message, true); }
    });
    root.querySelectorAll('[data-resolve]').forEach(b => b.onclick = async () => { try { await api('POST', `/api/messages/${b.dataset.resolve}/resolve`); after(); } catch (e) { toast(e.message, true); } });
  }

  async function viewBoard() {
    const msgs = await api('GET', '/api/messages');
    const ms = S.boot.members;
    const deadline = S.boot.period.deadline;
    view(`<div class="card"><h2>${icon('chat')}留言板</h2>
      <div class="chips" id="kind"><button class="chip on" data-k="note">一般留言</button><button class="chip" data-k="meetup">${icon('users', 'sm')}約大家一起去</button><button class="chip" data-k="supply">${icon('box', 'sm')}缺少物資</button></div>
      <div id="meetBox" class="hidden"><label class="f">時間</label><input type="datetime-local" id="meetAt" value="${deadline}T10:00"></div>
      <textarea id="body" maxlength="500" placeholder="例如：垃圾已經集中放在儲藏室"></textarea>
      <div class="chips">${QUICK_NOTES.map(q => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join('')}</div>
      <label class="f">誰看得到</label>
      <div class="chips" id="vis"><button class="chip on" data-v="public">公開</button><button class="chip" data-v="private">${icon('lock', 'sm')}私訊某人</button><button class="chip" data-v="leaders">${icon('lock', 'sm')}只給組長</button></div>
      <select id="to" class="hidden"><option value="">選擇私訊對象</option>${ms.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select>
      ${loggedIn() ? '' : '<p class="small muted">私訊與「只給組長」需要用 Google 登入。</p>'}
      <div style="margin-top:10px">${asWhoHtml('留言')}</div>
      <button class="btn block" style="margin-top:6px" id="send">送出</button></div>
      <div class="card"><h2>最新留言</h2><div id="list">${msgs.length ? msgs.map(msgHtml).join('') : `<div class="empty"><img src="/img/logo.svg" alt=""><p>還沒有留言，來當第一個吧</p></div>`}</div></div>`);
    let kind = 'note', vis = 'public';
    document.querySelectorAll('#kind .chip').forEach(c => c.onclick = () => { kind = c.dataset.k; document.querySelectorAll('#kind .chip').forEach(x => x.classList.toggle('on', x === c)); document.getElementById('meetBox').classList.toggle('hidden', kind !== 'meetup'); });
    document.querySelectorAll('#vis .chip').forEach(c => c.onclick = () => { vis = c.dataset.v; document.querySelectorAll('#vis .chip').forEach(x => x.classList.toggle('on', x === c)); document.getElementById('to').classList.toggle('hidden', vis !== 'private'); });
    document.querySelectorAll('[data-q]').forEach(c => c.onclick = () => { document.getElementById('body').value = c.dataset.q; });
    document.getElementById('send').onclick = async () => {
      const body = document.getElementById('body').value.trim();
      if (!body) return toast('請輸入內容', true);
      const mid = vis === 'public' ? await pickMember('留言前請先選你的名字。') : (loggedIn() ? S.me.member.id : null);
      if (!mid) return toast('私訊需要先用 Google 登入', true);
      try {
        const r = await api('POST', '/api/messages', { body, kind, visibility: vis, recipient_id: document.getElementById('to').value, meet_at: document.getElementById('meetAt').value, member_id: mid });
        toast('已送出'); showUnlocks(r.unlocked); viewBoard();
      } catch (e) { toast(e.message, true); }
    };
    bindSwitch(document.getElementById('view'), viewBoard);
    bindMsgActions(document.getElementById('list'), viewBoard);
  }

  // ---------- 公告 ----------
  async function viewNews() {
    const list = await api('GET', '/api/announcements');
    const can = S.me && S.me.canAnnounce;
    view(`${can ? `<div class="card"><h2>${icon('megaphone')}發布公告</h2>
      <input type="text" id="t" maxlength="80" placeholder="標題">
      <textarea id="b" maxlength="2000" placeholder="內容" style="margin-top:8px"></textarea>
      <label class="row small"><input type="checkbox" id="pin"> 置頂（顯示在首頁）</label>
      <div class="row" style="margin-top:8px"><button class="btn grow" id="post">發布</button>${S.boot.ai_enabled ? `<button class="btn ghost" id="ai">${icon('sparkle', 'sm')}AI 幫我擬</button>` : ''}</div></div>` : ''}
      <div class="card"><h2>${icon('megaphone')}公告</h2>${list.length ? list.map(a => `<div class="msg"><div class="h">${a.pinned ? `<span class="pill red">${icon('pin', 'sm')}置頂</span>` : ''}<b>${esc(a.title)}</b></div>
        <div class="small muted">${esc(a.author_name)}・${fmtTime(a.created_at)}</div><div class="b">${esc(a.body)}</div>
        ${can ? `<div class="row" style="margin-top:6px"><button class="btn sm line" data-pin="${a.id}" data-p="${a.pinned ? 0 : 1}">${a.pinned ? '取消置頂' : '置頂'}</button><button class="btn sm line" data-adel="${a.id}">${icon('bin', 'sm')}刪除</button></div>` : ''}</div>`).join('') : '<p class="muted">目前沒有公告</p>'}
      ${can ? '' : '<p class="small muted">組長與副組長登入後可以發公告。</p>'}</div>`);
    if (!can) return;
    document.getElementById('post').onclick = async () => {
      try { await api('POST', '/api/announcements', { title: document.getElementById('t').value, body: document.getElementById('b').value, pinned: document.getElementById('pin').checked }); toast('已發布'); await refresh(); } catch (e) { toast(e.message, true); }
    };
    const ai = document.getElementById('ai');
    if (ai) ai.onclick = async () => {
      const topic = prompt('想公告什麼？（例如：提醒週六前打掃、新增垃圾分類規則）', '提醒大家週六前完成打掃');
      if (topic === null) return;
      ai.disabled = true;
      try { const r = await api('POST', '/api/announcements/ai-draft', { topic }); document.getElementById('t').value = r.title; document.getElementById('b').value = r.body; toast('AI 擬好了，請確認後發布'); } catch (e) { toast(e.message, true); }
      ai.disabled = false;
    };
    document.querySelectorAll('[data-pin]').forEach(b => b.onclick = async () => { await api('PUT', `/api/announcements/${b.dataset.pin}`, { pinned: b.dataset.p === '1' }); refresh(); });
    document.querySelectorAll('[data-adel]').forEach(b => b.onclick = async () => { if (confirm('刪除公告？')) { await api('DELETE', `/api/announcements/${b.dataset.adel}`); refresh(); } });
  }

  // ---------- 排行 ----------
  async function viewRank() {
    const rows = await api('GET', '/api/leaderboard');
    const mvp = [...rows].sort((a, b) => b.period_points - a.period_points).filter(r => r.period_points > 0).slice(0, 3);
    view(`${mvp.length ? `<div class="card"><h2>${icon('crown')}本期 MVP</h2><div class="row wrap">${mvp.map((r, i) => `<span class="pill ${i === 0 ? 'warn' : ''}">${i + 1}. ${esc(r.name)} +${r.period_points}</span>`).join('')}</div></div>` : ''}
      <div class="card"><h2>${icon('trophy')}點數排行榜</h2>${rows.map((r, i) => `<div class="rank" data-mem="${r.id}">
        <div class="no ${i < 3 && r.points > 0 ? `n${i + 1}` : ''}">${i + 1}</div>
        <div class="grow"><b>${esc(r.name)}</b> ${r.role !== 'member' ? `<span class="pill">${esc(r.role_label)}</span>` : ''}<br>
        ${r.title ? `<span class="title-tag">${esc(r.title)}</span> ` : ''}<span class="small muted">完成 ${r.done_count} 次・${r.badge_count} 個稱號</span></div>
        <div class="pts">${r.points}</div></div>`).join('')}</div>`);
    document.querySelectorAll('[data-mem]').forEach(x => x.onclick = () => { location.hash = `#/member/${x.dataset.mem}`; });
  }

  // ---------- 我的／成員頁 ----------
  async function viewMember(id, isMe) {
    if (!id) {
      view(`<div class="card"><h2>${icon('user')}我的</h2><p>還不知道你是誰。</p>
        ${S.boot.google_enabled ? `<a class="btn google block" href="/auth/google">${icon('google')}用 Google 登入</a>` : ''}
        <button class="btn ghost block" style="margin-top:8px" id="pick">${icon('users')}選擇我的名字</button></div>${extrasCard()}`);
      document.getElementById('pick').onclick = () => openPicker('', () => render());
      bindExtras(); return;
    }
    const d = await api('GET', `/api/members/${id}`);
    const m = d.member;
    const canEditTitle = isMe && (loggedIn() || !m.linked);
    const unlocked = d.milestones.filter(x => x.unlocked);
    view(`<div class="card"><div class="spread"><div><h2 style="margin:0">${m.avatar ? `<img class="avatar" src="${esc(m.avatar)}" alt="">` : icon('user')}${esc(m.name)}</h2>
        <div class="small muted">${esc(m.role_label)}${m.linked ? '・已綁定 Google' : ''}</div>${m.title ? `<span class="title-tag">${esc(m.title)}</span>` : ''}</div>
        <div style="text-align:right"><div class="points-big">${m.points}</div><div class="small muted">點</div></div></div>
      <div class="kpis" style="margin-top:10px"><div class="kpi"><b>${d.stats.total}</b><span>完成次數</span></div><div class="kpi"><b>${d.stats.distinct}</b><span>打掃過的區域</span></div><div class="kpi"><b>${d.stats.streak}</b><span>最長連續期數</span></div><div class="kpi"><b>${unlocked.length}/${d.milestones.length}</b><span>稱號</span></div></div>
      ${isMe && loggedIn() && relinkable().length ? `<div class="aswho" style="margin-top:10px">${icon('user', 'sm')}<span class="grow">名單上的名字才是你？</span><select id="relinkSel"><option value="">選擇名字…</option>${relinkable().map(x => `<option value="${x.id}">${esc(x.name)}</option>`).join('')}</select></div>` : ''}
      ${isMe && loggedIn() ? `<div class="row" style="margin-top:10px"><button class="btn line sm" id="logout">${icon('logout', 'sm')}登出</button>${S.me.isAdmin ? `<a class="btn ghost sm" href="/admin.html">${icon('gear', 'sm')}後台</a>` : ''}</div>` : ''}
      ${isMe && !loggedIn() ? `<div class="row" style="margin-top:10px">${S.boot.google_enabled ? `<a class="btn google sm" href="/auth/google">${icon('google', 'sm')}綁定 Google 登入</a>` : ''}<button class="btn line sm" id="switch">切換成員</button></div>` : ''}</div>
      <div class="card"><h2>${icon('star')}稱號收集冊</h2>${canEditTitle ? '<p class="small muted">點一下已解鎖的稱號，就會顯示在你的名字旁。</p>' : ''}
      <div class="badges">${d.milestones.map(x => `<button class="badge ${x.unlocked ? '' : 'locked'} ${m.title_code === x.code ? 'sel' : ''}" data-code="${esc(x.code)}" ${x.unlocked && canEditTitle ? '' : 'data-ro="1"'}>
        ${medal(x.icon, x.tier)}<div class="t">${esc(x.title)}</div><div class="muted">${esc(x.desc)}</div></button>`).join('')}</div></div>
      <div class="card"><h2>${icon('coin')}點數紀錄</h2>${d.ledger.length ? `<table class="tbl">${d.ledger.map(l => `<tr><td>${esc(l.reason)}</td><td class="num">${l.points > 0 ? '+' : ''}${l.points}</td><td class="small muted">${fmtTime(l.created_at)}</td></tr>`).join('')}</table>` : '<p class="muted small">還沒有點數，去認領一區吧！</p>'}</div>
      <div class="card"><h2>${icon('list')}打掃紀錄</h2>${d.history.length ? `<table class="tbl">${d.history.map(h => `<tr><td>${esc(h.area_name)}<div class="small muted">${esc(h.period_title)}</div></td><td>${h.status === 'done' ? '<span class="pill ok">完成</span>' : `<span class="pill warn">${h.progress}%</span>`}</td><td class="num">${h.points_awarded ? `+${h.points_awarded}` : ''}</td></tr>`).join('')}</table>` : '<p class="muted small">沒有紀錄</p>'}</div>
      ${isMe ? extrasCard() : ''}`);
    const lo = document.getElementById('logout');
    if (lo) lo.onclick = async () => { await api('POST', '/auth/logout'); rememberMember(null); location.hash = '#/'; refresh(); };
    const rs = document.getElementById('relinkSel'); if (rs) rs.onchange = () => { if (rs.value) relinkTo(Number(rs.value), () => render()); rs.value = ''; };
    const sw = document.getElementById('switch'); if (sw) sw.onclick = () => openPicker('', () => render());
    document.querySelectorAll('.badge').forEach(b => b.onclick = async () => {
      if (b.dataset.ro) { toast(b.querySelector('.muted').textContent); return; }
      const code = m.title_code === b.dataset.code ? null : b.dataset.code;
      try { await api('PUT', `/api/members/${m.id}/title`, { code }); toast(code ? '已更換顯示稱號' : '已取消顯示稱號'); await refresh(); } catch (e) { toast(e.message, true); }
    });
    if (isMe) bindExtras();
  }

  function extrasCard() {
    return `<div class="card"><h2>${icon('sparkle')}小工具</h2><div class="row wrap">
      <a class="btn line sm" href="/api/period.ics">${icon('calendar', 'sm')}截止日加入行事曆</a>
      <button class="btn line sm" id="share2">${icon('share', 'sm')}複製進度到 LINE</button>
      <button class="btn line sm" id="install">${icon('home', 'sm')}加到手機主畫面</button></div></div>
      <div class="footer">${esc(S.boot.site_name)}・<a href="/admin.html">管理後台</a></div>`;
  }
  function bindExtras() {
    const s = document.getElementById('share2'); if (s) s.onclick = async () => copyText((await api('GET', '/api/share-text')).text);
    const i = document.getElementById('install'); if (i) i.onclick = () => {
      if (window.__installPrompt) { window.__installPrompt.prompt(); return; }
      sheet(`<div class="head"><h2>加到主畫面</h2><button class="x" data-close>${icon('close')}</button></div><p>iPhone：用 Safari 打開，點下方「分享」，選「加入主畫面」。<br>Android：用 Chrome 打開，點右上角選單，選「加到主畫面」。</p>`);
    };
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); window.__installPrompt = e; });

  // ---------- 新 Google 帳號綁定 ----------
  function viewLink() {
    const pg = S.me.pendingGoogle;
    if (!pg) { location.hash = '#/'; return; }
    const free = S.boot.members.filter(m => !m.linked);
    view(`<div class="card"><h2>${icon('google')}歡迎，${esc(pg.name)}</h2>
      <p>你的 Google 帳號（${esc(pg.email)}）還沒有對應到組員。請選擇你是哪一位：</p>
      <div class="namegrid">${free.map(m => `<button data-id="${m.id}">${esc(m.name)}</button>`).join('')}</div>
      <h3>名單上沒有我</h3><div class="row"><input type="text" id="nn" maxlength="30" value="${esc(pg.name)}"><button class="btn" id="create">加入</button></div>
      <p class="small muted">若選錯了，請聯絡管理者解除綁定。</p></div>`);
    document.querySelectorAll('.namegrid button').forEach(b => b.onclick = async () => {
      if (!confirm(`確定你是「${b.textContent}」嗎？綁定後只有你能用這個名字。`)) return;
      try { await api('POST', '/api/me/link', { member_id: Number(b.dataset.id) }); toast('綁定完成'); location.hash = '#/'; refresh(); } catch (e) { toast(e.message, true); }
    });
    document.getElementById('create').onclick = async () => {
      try { await api('POST', '/api/me/link', { name: document.getElementById('nn').value }); toast('歡迎加入'); location.hash = '#/'; refresh(); } catch (e) { toast(e.message, true); }
    };
  }

  // ---------- 路由 ----------
  function view(html) { document.getElementById('view').innerHTML = html; }
  async function render() {
    if (!S.boot) return;
    const h = location.hash || '#/';
    const tab = h.startsWith('#/board') ? 'board' : h.startsWith('#/news') ? 'news' : h.startsWith('#/rank') || h.startsWith('#/member') ? 'rank' : h.startsWith('#/me') ? 'me' : 'map';
    document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.tab === tab));
    try {
      if (h.startsWith('#/link')) return viewLink();
      if (h.startsWith('#/board')) return await viewBoard();
      if (h.startsWith('#/news')) return await viewNews();
      if (h.startsWith('#/rank')) return await viewRank();
      if (h.startsWith('#/member/')) { const id = Number(h.split('/')[2]); return await viewMember(id, id === myId()); }
      if (h.startsWith('#/me')) return await viewMember(myId(), true);
      return viewMap();
    } catch (e) { view(`<div class="card"><p>${esc(e.message)}</p></div>`); }
  }
  window.addEventListener('hashchange', () => { closeSheet(); render(); window.scrollTo(0, 0); });

  const q = new URLSearchParams(location.search);
  if (q.get('login')) {
    const msg = { ok: '登入成功', failed: 'Google 登入失敗，請再試一次', unavailable: 'Google 登入尚未設定' }[q.get('login')];
    history.replaceState(null, '', location.pathname + location.hash);
    if (msg) setTimeout(() => toast(msg, q.get('login') !== 'ok'), 300);
  }
  refresh().then(() => { if (S.me.pendingGoogle && !location.hash.startsWith('#/link')) location.hash = '#/link'; })
    .catch(e => view(`<div class="card"><p>載入失敗：${esc(e.message)}</p><a class="btn" href="/">重新整理</a></div>`));
  // 每 60 秒自動更新認領狀態（頁面在前景時）
  setInterval(() => { if (document.visibilityState === 'visible' && !document.getElementById('sheet') && (location.hash || '#/') === '#/') refresh().catch(() => {}); }, 60000);
})();
