// 共用工具：API 呼叫、圖示、HTML 跳脫、提示、底部面板、徽章繪製
(function () {
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (name, cls = '') => `<svg class="ico ${cls}" aria-hidden="true"><use href="/img/icons.svg#i-${esc(name)}"></use></svg>`;

  async function api(method, url, body, isForm) {
    const opt = { method, headers: { 'X-Requested-With': 'fetch' }, credentials: 'same-origin' };
    if (body !== undefined) {
      if (isForm) opt.body = body;
      else { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
    }
    const res = await fetch(url, opt);
    let data = null;
    const ct = res.headers.get('content-type') || '';
    if (ct.includes('json')) data = await res.json(); else data = await res.text();
    if (!res.ok) { const e = new Error((data && data.error) || `錯誤 ${res.status}`); e.status = res.status; e.data = data; throw e; }
    return data;
  }

  let toastTimer;
  function toast(msg, err) {
    let t = document.getElementById('toast');
    if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
    t.className = err ? 'err' : ''; t.textContent = msg; t.classList.remove('hidden');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.add('hidden'), err ? 4500 : 2600);
  }

  function sheet(html, onMount) {
    closeSheet();
    const bg = document.createElement('div');
    bg.className = 'sheet-bg'; bg.id = 'sheet';
    bg.innerHTML = `<div class="sheet" role="dialog" aria-modal="true">${html}</div>`;
    bg.addEventListener('click', e => { if (e.target === bg || e.target.closest('[data-close]')) closeSheet(); });
    document.body.appendChild(bg);
    document.body.style.overflow = 'hidden';
    if (onMount) onMount(bg.querySelector('.sheet'));
    return bg.querySelector('.sheet');
  }
  function closeSheet() {
    const s = document.getElementById('sheet');
    if (s) s.remove();
    document.body.style.overflow = '';
  }

  // 自繪徽章：依等級換配色，中央放對應圖示
  const TIER = {
    1: ['#e3a16f', '#b86b36', '銅'], 2: ['#d5dde2', '#8a979e', '銀'], 3: ['#f6d365', '#c9971c', '金'], 4: ['url(#rb)', '#7b5bd6', '彩虹'],
  };
  let medalSeq = 0;
  function medal(iconName, tier = 1, cls = 'medal') {
    const [fill, stroke] = TIER[tier] || TIER[1];
    const id = `rb${++medalSeq}`;
    const f = fill === 'url(#rb)' ? `url(#${id})` : fill;
    return `<svg class="${cls}" viewBox="0 0 64 64" aria-hidden="true">
      <defs><linearGradient id="${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9a8b"/><stop offset=".35" stop-color="#f6d365"/><stop offset=".7" stop-color="#84fab0"/><stop offset="1" stop-color="#8fd3f4"/></linearGradient></defs>
      <path d="M20 4h10l4 14-9 4zM44 4H34l-4 14 9 4z" fill="#e25b45"/><path d="M25 4h4l3 12-4 2zM39 4h-4l-3 12 4 2z" fill="#c9442f"/>
      <path d="M32 16l14 6v13c0 9-6 16-14 20-8-4-14-11-14-20V22z" fill="${f}" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round"/>
      <path d="M32 21l9.5 4v9.5c0 6-4 11-9.5 14-5.5-3-9.5-8-9.5-14V25z" fill="#fff" opacity=".55"/>
      <svg x="21" y="24" width="22" height="22" viewBox="0 0 24 24" style="color:#23302d"><use href="/img/icons.svg#i-${esc(iconName)}"></use></svg>
    </svg>`;
  }

  function fmtTime(s) {
    if (!s) return '';
    const d = new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
    if (isNaN(d)) return s;
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }
  function fmtLocal(s) { // datetime-local 字串（台北時間）
    if (!s) return '';
    const [d, t] = s.split('T'); const [, m, dd] = d.split('-');
    const wd = '日一二三四五六'[new Date(`${d}T00:00:00`).getDay()];
    return `${+m}/${+dd}（${wd}）${t}`;
  }
  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('已複製，可以貼到 LINE 群組'); }
    catch { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); toast('已複製'); }
  }

  window.CC = { esc, icon, api, toast, sheet, closeSheet, medal, fmtTime, fmtLocal, copyText };
})();
