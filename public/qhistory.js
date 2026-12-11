// 질문·답변 히스토리 리포트 (Railway 사이트 전용)
// 매장이 남긴 '오늘의 질문' 답변을 날짜별로 모아 보여 주고, 상태 변경·본사 답변을 남길 수 있습니다.
// voice.js(최신 질문일 심층 보기)와 별개로, 전체 히스토리를 한 화면에서 관리하는 리포트입니다.
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const QLABEL = { wkSales: '매출(주말)', daySales: '매출', wkProduct: '상품 반응', dayLost: '재고·결품', compBrand: '경쟁사', wkPlan: '주말 계획', promo: '행사·프로모션' };
  const STATUS = { new: '새 글', seen: '확인', done: '조치 완료' };
  const THEME = { 1: '주말 매출·현장', 2: '화요일 현장', 3: '수요일 경쟁사', 4: '목요일 주말 계획' };
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  let items = [], mgr = new Map(), box = null;
  const shift = (iso, d) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };

  function mount() {
    const vs = document.getElementById('voice-section');
    if (!vs || box) return !!box;
    const sec = $('section', 'fj-section'); sec.id = 'qhistory-section';
    const title = $('div', 'fj-sec-title');
    title.append($('h2', '', '질문·답변 히스토리'), $('span', 'fj-label', '매장이 남긴 오늘의 질문 답변을 날짜별로 모아 봅니다. 상태를 바꾸거나 본사 답변을 남길 수 있고, 맨 위 담당자 필터가 적용됩니다.'));
    const ctl = $('div', 'fd-searchrow');
    const search = $('input', 'fd-search'); search.type = 'search'; search.placeholder = '매장명 검색…';
    const stSel = $('select', 'fd-datesel'); [['', '상태 전체'], ['new', '새 글'], ['seen', '확인'], ['done', '조치 완료']].forEach(([v, l]) => { const o = $('option', '', l); o.value = v; stSel.append(o); });
    const noRep = $('label', 'qh-chk'); const cb = $('input'); cb.type = 'checkbox'; noRep.append(cb, document.createTextNode(' 본사 답변 없는 것만'));
    const csv = $('a', 'fd-mailbtn ghost', '📥 CSV'); csv.href = '/export/feedback.csv';
    ctl.append(search, stSel, noRep, csv);
    const sum = $('p', 'fd-sum');
    const body = $('div', 'qh-body');
    sec.append(title, ctl, sum, body);
    vs.after(sec);
    box = { search, stSel, cb, sum, body };
    [search, stSel, cb].forEach((el) => el.addEventListener('input', render));

    const st = document.createElement('style');
    st.textContent = `.qh-chk{font-size:13px;color:var(--color-fg-muted);display:inline-flex;align-items:center;gap:5px;cursor:pointer}
.qh-day{border:1px solid var(--color-border-line);border-radius:10px;margin:8px 0;background:var(--color-panel)}
.qh-day>summary{cursor:pointer;list-style:none;padding:11px 13px;display:flex;align-items:center;gap:10px;font-weight:600;flex-wrap:wrap}
.qh-day>summary::-webkit-details-marker{display:none}
.qh-day>summary::after{content:"▾";margin-left:auto;color:var(--color-fg);opacity:.45;transition:transform .15s}
.qh-day[open]>summary::after{transform:rotate(180deg)}
.qh-day .qh-rate{font-size:12.5px;color:var(--color-fg-muted);font-weight:500}
.qh-tblwrap{overflow-x:auto;padding:0 4px 6px}
.qh-tbl{width:100%;border-collapse:collapse;font-size:13px}
.qh-tbl th{text-align:left;font-size:11.5px;color:var(--color-fg-muted);font-weight:500;padding:6px 10px;border-bottom:1px solid var(--color-border-line);white-space:nowrap}
.qh-tbl td{padding:7px 10px;border-bottom:1px solid var(--color-border-line);vertical-align:top}
.qh-ans{white-space:pre-wrap;word-break:keep-all;max-width:360px;line-height:1.5}
.qh-choice{display:inline-block;font-size:11.5px;background:var(--color-bg);border:1px solid var(--color-border-line);border-radius:999px;padding:1px 8px;margin-right:5px}
.qh-qlabel{font-size:11.5px;color:var(--color-fg-muted);margin-bottom:2px}
.qh-st{font:inherit;font-size:12px;padding:3px 7px;border:1px solid var(--color-border-line);border-radius:7px;background:transparent;color:inherit}
.qh-reply{font:inherit;font-size:12.5px;width:100%;min-width:170px;box-sizing:border-box;padding:4px 8px;border:1px solid var(--color-border-line);border-radius:8px;background:transparent;color:inherit;resize:vertical}
.qh-reply.done{border-color:var(--color-ok)}
.qh-empty{color:var(--color-fg-muted);font-size:13px;padding:10px 0}`;
    document.head.appendChild(st);

    if (window.dash && dash.onData) dash.onData(render);
    load(); setInterval(load, 60000);
    return true;
  }

  function load() {
    Promise.all([
      fetch('/api/feedback', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { items: [] })),
      mgr.size ? Promise.resolve(null) : fetch('data/managers.csv', { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : '')),
    ]).then(([fb, m]) => {
      items = (fb.items || []).filter((x) => x.qdate);
      if (m != null && m) mgr = new Map(m.trim().split('\n').slice(1).map((l) => l.split(',')).filter((v) => v[0]).map((v) => [v[0], v[v.length - 1]]));
      render();
    }).catch(() => {});
  }

  function patch(id, data, onOk) {
    fetch('/api/feedback/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      .then((r) => r.json()).then((j) => { if (j && j.ok) { const it = items.find((x) => x.id === id); if (it && j.item) Object.assign(it, j.item); onOk && onOk(); if (box) updateSummary(); } }).catch(() => {});
  }

  function updateSummary() {
    const total = items.length, replied = items.filter((x) => x.reply).length;
    box.sum.dataset.total = total; box.sum.dataset.replied = replied;
    const extra = box.sum.dataset.filtered || '';
    box.sum.textContent = `전체 ${total}건 · 본사 답변 ${replied}건 · 미답변 ${total - replied}건${extra}`;
  }

  function render() {
    if (!box) return;
    const m = (window.dash && dash.params().mgr) || '';
    const q = box.search.value.trim().toLowerCase(), stf = box.stSel.value, noRep = box.cb.checked;
    let list = items.slice();
    if (m) list = list.filter((x) => mgr.get(x.store_code) === m);
    if (q) list = list.filter((x) => (x.store || '').toLowerCase().includes(q));
    if (stf) list = list.filter((x) => (x.status || 'new') === stf);
    if (noRep) list = list.filter((x) => !x.reply);
    box.sum.dataset.filtered = list.length !== items.length ? ` · 필터 결과 ${list.length}건` : '';
    updateSummary();

    const dates = [...new Set(list.map((x) => x.qdate))].sort().reverse();
    if (!dates.length) { box.body.replaceChildren($('p', 'qh-empty', '조건에 맞는 답변이 없습니다.')); return; }
    box.body.replaceChildren(...dates.map((d, i) => {
      const rows = list.filter((x) => x.qdate === d).sort((a, b) => (a.store || '').localeCompare(b.store || '') || (a.qkey || '').localeCompare(b.qkey || ''));
      const stores = new Set(rows.map((x) => x.store_code)).size;
      const wd = new Date(shift(d, 1) + 'T00:00:00Z').getUTCDay();
      const det = $('details', 'qh-day'); if (i === 0) det.open = true;
      const s = $('summary');
      s.append($('span', '', `${d.slice(5).replace('-', '/')} (${WD[wd]}) 마감`), $('span', 'qh-rate', `${THEME[wd] || '현장'} · ${stores}개 매장 · ${rows.length}건`));
      det.append(s);
      const wrap = $('div', 'qh-tblwrap');
      const tbl = $('table', 'qh-tbl');
      tbl.innerHTML = '<thead><tr><th>매장</th><th>담당자</th><th>질문·답변</th><th>상태</th><th>본사 답변</th></tr></thead>';
      const tb = $('tbody');
      rows.forEach((x) => {
        const tr = $('tr');
        tr.append($('td', '', x.store || x.store_code));
        tr.append($('td', '', mgr.get(x.store_code) || '—'));
        const ansTd = $('td');
        ansTd.append($('div', 'qh-qlabel', QLABEL[x.qkey] || x.qkey || ''));
        const a = $('div', 'qh-ans');
        if (x.choice) a.append($('span', 'qh-choice', x.choice));
        a.append(document.createTextNode(x.text || x.message || ''));
        ansTd.append(a); tr.append(ansTd);
        const stTd = $('td'); const sel = $('select', 'qh-st');
        Object.entries(STATUS).forEach(([v, l]) => { const o = $('option', '', l); o.value = v; if ((x.status || 'new') === v) o.selected = true; sel.append(o); });
        sel.onchange = () => patch(x.id, { status: sel.value });
        stTd.append(sel); tr.append(stTd);
        const rTd = $('td'); const ta = $('textarea', 'qh-reply' + (x.reply ? ' done' : '')); ta.rows = 1; ta.value = x.reply || ''; ta.placeholder = '본사 답변…';
        ta.onblur = () => { const v = ta.value.trim(); if (v !== (x.reply || '')) patch(x.id, { reply: v }, () => ta.classList.toggle('done', !!x.reply)); };
        rTd.append(ta); tr.append(rTd);
        tb.append(tr);
      });
      tbl.append(tb); wrap.append(tbl); det.append(wrap);
      return det;
    }));
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { if (!mount()) setTimeout(mount, 300); });
  else if (!mount()) setTimeout(mount, 300);
})();
