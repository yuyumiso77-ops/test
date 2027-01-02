// 질문·답변 히스토리 리포트 (Railway 사이트 전용)
// 매장이 남긴 '오늘의 질문' 답변을 날짜별로 모아 보여 주고, 상태 변경·본사 답변을 남길 수 있습니다.
// voice.js(최신 질문일 심층 보기)와 별개로, 전체 히스토리를 한 화면에서 관리하는 리포트입니다.
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const QLABEL = { wkSales: '매출(주말)', daySales: '매출', wkProduct: '상품 반응', dayLost: '재고·결품', compBrand: '경쟁사', wkPlan: '주말 계획', promo: '행사·프로모션' };
  const STATUS = { new: '새 글', seen: '확인', done: '조치 완료' };
  const THEME = { 1: '주말 매출·현장', 2: '화요일 현장', 3: '수요일 경쟁사', 4: '목요일 주말 계획' };
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const CHAN = ['백화점', '아울렛', '대리점', '기타'];
  const chanOf = (t) => (t === '가두점' ? '대리점' : ['백화점', '아울렛', '대리점'].includes(t) ? t : '기타');
  // 요약·분석용 테마 키워드 (voice.js와 동일 규칙)
  const THEMES = [
    ['🔴 재고·결품', /(?:품절|결품)(?!\s*(?:없|안|아니|해결))|재고\s*(없|부족|딸)|사이즈\s*(없|부족)|물량\s*부족|색상\s*없|수량\s*부족|없어서\s*못|입고\s*(안|지연)/],
    ['🟠 경쟁사', /경쟁|타\s*브랜드|타사|옆\s*매장|경쟁\s*매장|나이키|아디다스|말본|파리게이츠|제이린드버그|피엑스지|pxg/i],
    ['🏷️ 할인·프로모션', /할인|세일|프로모|사은|쿠폰|행사|증정|상품권|균일가/],
    ['💻 온라인', /온라인|인터넷|이커머스|온채널|무신사|ssg|쿠팡|택배|라방|라이브/i],
    ['👥 고객·방문', /객수|방문객|내점|유동\s*인구|손님\s*(많|적|줄|늘|없|증|감)|고객\s*(많|적|줄|늘|없|증|감|수)|한산|북적|웨이팅/],
    ['🌤️ 날씨', /날씨|추위|추워|춥|더위|더워|덥|한파|한랭|폭설|우천|장마|미세먼지|기온|쌀쌀|포근|따뜻|선선/],
    ['⭐ 신상·좋은 반응', /신상|신제품|반응\s*좋|잘\s*나가|잘나가|잘\s*팔|인기|완판|호응|문의\s*많/],
  ];
  let items = [], mgr = new Map(), box = null;
  const shift = (iso, d) => { const t = new Date(iso + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };
  const wdOf = (d) => new Date(shift(d, 1) + 'T00:00:00Z').getUTCDay();
  const isQDay = (d) => wdOf(d) === 1 || wdOf(d) === 4; // 월·목(마감)만 관리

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
.qh-day>summary::after{content:"▾";margin-left:8px;color:var(--color-fg);opacity:.45;transition:transform .15s}
.qh-report{margin-left:auto;font:inherit;font-size:12px;font-weight:600;padding:4px 10px;border:1px solid var(--color-border-line);border-radius:7px;background:var(--color-bg);color:var(--color-fg);cursor:pointer;white-space:nowrap}
.qh-report:hover{border-color:var(--color-fg)}
.qh-day[open]>summary::after{transform:rotate(180deg)}
.qh-day .qh-rate{font-size:12.5px;color:var(--color-fg-muted);font-weight:500}
.qh-month{border:1px solid var(--color-border-line);border-radius:12px;margin:10px 0;background:var(--color-bg)}
.qh-month>summary{cursor:pointer;list-style:none;padding:12px 14px;display:flex;align-items:center;gap:10px;font-weight:700;font-size:15px;flex-wrap:wrap}
.qh-month>summary::-webkit-details-marker{display:none}
.qh-month>summary::after{content:"▾";margin-left:auto;color:var(--color-fg);opacity:.45;transition:transform .15s}
.qh-month[open]>summary::after{transform:rotate(180deg)}
.qh-month .qh-rate{font-weight:500}
.qh-month .qh-day{margin:0 10px 8px 14px}
.qh-grp td{background:var(--color-bg);font-weight:600;font-size:12px;color:var(--color-fg);padding:6px 10px;border-top:1px solid var(--color-border-line)}
.qh-tblwrap{overflow-x:auto;padding:0 4px 6px}
.qh-tbl{width:100%;border-collapse:collapse;font-size:13px}
.qh-tbl th{text-align:left;font-size:11.5px;color:var(--color-fg-muted);font-weight:500;padding:6px 10px;border-bottom:1px solid var(--color-border-line);white-space:nowrap}
.qh-tbl td{padding:7px 10px;border-bottom:1px solid var(--color-border-line);vertical-align:top}
.qh-tbl td:first-child{word-break:keep-all;min-width:72px}
.qh-tbl td:nth-child(2){word-break:keep-all;min-width:44px}
.qh-ans{white-space:pre-wrap;word-break:keep-all;max-width:360px;line-height:1.5}
.qh-choice{display:inline-block;font-size:11.5px;background:var(--color-bg);border:1px solid var(--color-border-line);border-radius:999px;padding:1px 8px;margin-right:5px}
.qh-qlabel{font-size:11.5px;color:var(--color-fg-muted);margin-bottom:2px}
.qh-st{font:inherit;font-size:12px;padding:3px 7px;border:1px solid var(--color-border-line);border-radius:7px;background:transparent;color:inherit}
.qh-reply{font:inherit;font-size:12.5px;width:100%;min-width:170px;box-sizing:border-box;padding:4px 8px;border:1px solid var(--color-border-line);border-radius:8px;background:transparent;color:inherit;resize:vertical}
.qh-reply.done{border-color:var(--color-ok)}
.qh-empty{color:var(--color-fg-muted);font-size:13px;padding:10px 0}
@media (max-width:560px){
.qh-tblwrap{overflow-x:visible}
.qh-tbl,.qh-tbl tbody{display:block;width:100%}
.qh-tbl thead{display:none}
.qh-tbl tr{display:block;border:1px solid var(--color-border-line);border-radius:10px;padding:10px 12px;margin:9px 0;background:var(--color-panel)}
.qh-tbl tr.qh-grp{background:var(--color-bg);padding:6px 10px;margin:12px 0 2px;border:0;border-top:1px solid var(--color-border-line);border-radius:0}
.qh-tbl td{display:block;border:0;padding:3px 0;min-width:0;white-space:normal}
.qh-tbl td.qh-name{font-weight:600;font-size:14px;padding-bottom:1px}
.qh-tbl td[data-label]::before{content:attr(data-label) " · ";color:var(--color-fg-muted);font-size:11.5px}
.qh-tbl .qh-ans{max-width:none}
.qh-tbl .qh-reply{width:100%}
}`;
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
      items = (fb.items || []).filter((x) => x.qdate && isQDay(x.qdate));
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

    // 유통 형태(매장코드→형태): 대시보드 store_daily 사용
    const sd = window.dash && dash.data('now_store_daily');
    const typeOf = new Map((sd && sd.status === 'ok' ? sd.data : []).map((r) => [r.store_code, r.type]));

    const dates = [...new Set(list.map((x) => x.qdate))].sort().reverse();
    if (!dates.length) { box.body.replaceChildren($('p', 'qh-empty', '조건에 맞는 답변이 없습니다.')); return; }
    // 월 → 일 폴더
    const months = [...new Set(dates.map((d) => d.slice(0, 7)))];
    box.body.replaceChildren(...months.map((mo, mi) => {
      const mDates = dates.filter((d) => d.slice(0, 7) === mo);
      const mItems = list.filter((x) => x.qdate.slice(0, 7) === mo);
      const mDet = $('details', 'qh-month'); if (mi === 0) mDet.open = true; // 최근 달만 펼침, 안쪽 일 폴더는 접힘
      const ms = $('summary');
      ms.append($('span', '', `${mo.slice(0, 4)}년 ${+mo.slice(5)}월`), $('span', 'qh-rate', `${mDates.length}일 · ${new Set(mItems.map((x) => x.store_code)).size}개 매장 · ${mItems.length}건`));
      mDet.append(ms);
      mDates.forEach((d) => mDet.append(dayDetails(d, list, typeOf, false)));
      return mDet;
    }));
  }

  function dayDetails(d, list, typeOf, open) {
    const rows = list.filter((x) => x.qdate === d);
    const wd = wdOf(d);
    const det = $('details', 'qh-day'); if (open) det.open = true;
    const s = $('summary');
    s.append($('span', '', `${d.slice(5).replace('-', '/')} (${WD[wd]}) 마감`), $('span', 'qh-rate', `${THEME[wd] || '현장'} · ${new Set(rows.map((x) => x.store_code)).size}개 매장 · ${rows.length}건`));
    // 월·목(질문일)만 '요일 리포트' 버튼 — 그 날 질문·답변을 유통형태별로 정리한 공유·인쇄용 페이지
    if (wd === 1 || wd === 4) {
      const btn = $('button', 'qh-report', '📄 리포트'); btn.type = 'button';
      btn.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openReport(d, rows, typeOf, wd); };
      s.append(btn);
    }
    det.append(s);
    const wrap = $('div', 'qh-tblwrap');
    const tbl = $('table', 'qh-tbl');
    tbl.innerHTML = '<thead><tr><th>매장</th><th>담당자</th><th>질문·답변</th><th>상태</th><th>본사 답변</th></tr></thead>';
    const tb = $('tbody');
    CHAN.forEach((ch) => {
      const crows = rows.filter((x) => chanOf(typeOf.get(x.store_code)) === ch)
        .sort((a, b) => (a.store || '').localeCompare(b.store || '') || (a.qkey || '').localeCompare(b.qkey || ''));
      if (!crows.length) return;
      const hr = $('tr', 'qh-grp'); const htd = $('td'); htd.colSpan = 5;
      htd.append(FJ.stick(`${ch} · ${new Set(crows.map((x) => x.store_code)).size}개 매장 · ${crows.length}건`));
      hr.append(htd); tb.append(hr);
      crows.forEach((x) => tb.append(answerRow(x)));
    });
    tbl.append(tb); wrap.append(tbl); det.append(wrap);
    return det;
  }

  function answerRow(x) {
    const tr = $('tr');
    const nameTd = $('td', 'qh-name', x.store || x.store_code); tr.append(nameTd);
    const mgrTd = $('td', '', mgr.get(x.store_code) || '—'); mgrTd.dataset.label = '담당자'; tr.append(mgrTd);
    const ansTd = $('td');
    ansTd.append($('div', 'qh-qlabel', QLABEL[x.qkey] || x.qkey || ''));
    const a = $('div', 'qh-ans');
    if (x.choice) a.append($('span', 'qh-choice', x.choice));
    a.append(document.createTextNode(x.text || x.message || ''));
    ansTd.append(a); tr.append(ansTd);
    const stTd = $('td'); stTd.dataset.label = '상태'; const sel = $('select', 'qh-st');
    Object.entries(STATUS).forEach(([v, l]) => { const o = $('option', '', l); o.value = v; if ((x.status || 'new') === v) o.selected = true; sel.append(o); });
    sel.onchange = () => patch(x.id, { status: sel.value });
    stTd.append(sel); tr.append(stTd);
    const rTd = $('td'); rTd.dataset.label = '본사 답변'; const ta = $('textarea', 'qh-reply' + (x.reply ? ' done' : '')); ta.rows = 1; ta.value = x.reply || ''; ta.placeholder = '본사 답변…';
    ta.onblur = () => { const v = ta.value.trim(); if (v !== (x.reply || '')) patch(x.id, { reply: v }, () => ta.classList.toggle('done', !!x.reply)); };
    rTd.append(ta); tr.append(rTd);
    return tr;
  }

  // ── 요일 리포트 (월·목): 그 날 질문·답변을 유통형태별로 정리한 공유·인쇄용 새 창 ──
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  function openReport(d, rows, typeOf, wd) {
    const w = window.open('', '_blank');
    if (!w) { alert('팝업이 차단됐어요 — 팝업 허용 후 다시 눌러주세요.'); return; }
    w.document.write(reportHTML(d, rows, typeOf, wd)); w.document.close();
  }
  function reportHTML(d, rows, typeOf, wd) {
    const title = `${THEME[wd] || '현장'} 리포트`;
    const dlabel = `${d.slice(5).replace('-', '/')} (${WD[wd]}) 마감`;
    const stores = new Set(rows.map((x) => x.store_code)).size;
    // ── 요약·분석 ──
    const byStoreTxt = new Map();
    rows.forEach((x) => { if (!byStoreTxt.has(x.store_code)) byStoreTxt.set(x.store_code, { store: x.store, chan: chanOf(typeOf.get(x.store_code)), txt: '' }); byStoreTxt.get(x.store_code).txt += ' ' + (x.text || x.message || ''); });
    const sv = [...byStoreTxt.values()];
    const chanLine = CHAN.filter((c) => sv.some((s) => s.chan === c)).map((c) => `${c} ${sv.filter((s) => s.chan === c).length}`).join(' · ');
    const hits = THEMES.map(([label, re]) => ({ raw: label, name: label.replace(/^\S+\s/, ''), stores: sv.filter((s) => re.test(s.txt)) })).filter((h) => h.stores.length).sort((a, b) => b.stores.length - a.stores.length);
    const nmList = (arr, n) => arr.slice(0, n || 3).map((s) => esc(s.store)).join(', ') + (arr.length > (n || 3) ? ' 등' : '');
    // 문장형 전체 피드백
    let prose = `${esc(dlabel)} 기준, ${chanLine ? esc(chanLine) : `${stores}개 매장`}에서 ${stores}개 매장이 답변했습니다.`;
    if (hits.length) prose += ` 가장 많이 나온 이슈는 ${hits.slice(0, 3).map((h) => `${esc(h.name)}(${h.stores.length}곳)`).join(', ')}입니다.`;
    const watch = hits.filter((h) => /재고·결품|경쟁사/.test(h.raw));
    if (watch.length) prose += ` 챙길 점은 ${watch.map((h) => `${esc(h.name)} ${nmList(h.stores, 3)}`).join(', ')}입니다.`;
    const pos = hits.find((h) => /신상·좋은 반응/.test(h.raw));
    if (pos) prose += ` 긍정 신호로는 ${nmList(pos.stores, 3)}에서 신상·좋은 반응이 있었습니다.`;
    if (!hits.length) prose += ' 특이 키워드는 두드러지지 않았습니다.';
    const themeLines = hits.map((h) => `<li><b>${esc(h.raw)}</b> ${h.stores.length}곳 — ${h.stores.slice(0, 10).map((s) => esc(s.store)).join(', ')}${h.stores.length > 10 ? ' 등' : ''}</li>`).join('');
    const analysis = `<div class="summary"><div class="sumh">요약 · 분석</div><p class="prose">${prose}</p><ul class="an"><li><b>답변 현황</b> ${stores}개 매장${chanLine ? ` (${esc(chanLine)})` : ''}</li>${themeLines || '<li class="muted2">특이 키워드 없음</li>'}</ul></div>`;
    let body = '';
    CHAN.forEach((ch) => {
      const crows = rows.filter((x) => chanOf(typeOf.get(x.store_code)) === ch);
      if (!crows.length) return;
      const byStore = new Map();
      crows.forEach((x) => { if (!byStore.has(x.store_code)) byStore.set(x.store_code, { store: x.store, mgr: mgr.get(x.store_code) || '', items: [] }); byStore.get(x.store_code).items.push(x); });
      body += `<h2>${esc(ch)} <span class="n">· ${byStore.size}개 매장</span></h2>`;
      [...byStore.values()].sort((a, b) => (a.store || '').localeCompare(b.store || '')).forEach((s) => {
        body += `<div class="store"><div class="sh">${esc(s.store)}${s.mgr ? ` <span class="mgr">· ${esc(s.mgr)}</span>` : ''}</div>`;
        s.items.sort((a, b) => (a.qkey || '').localeCompare(b.qkey || '')).forEach((x) => {
          const ans = (x.choice ? `[${esc(x.choice)}] ` : '') + esc(x.text || x.message || '');
          body += `<div class="qa"><span class="ql">${esc(QLABEL[x.qkey] || x.qkey || '')}</span> ${ans}${x.reply ? `<div class="rep">본사 답변: ${esc(x.reply)}</div>` : ''}</div>`;
        });
        body += '</div>';
      });
    });
    if (!body) body = '<p class="empty">이 날 답변이 없습니다.</p>';
    const css = `*{box-sizing:border-box}body{margin:0 auto;max-width:820px;background:#f4f6f9;color:#17191c;font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;line-height:1.55;padding:20px}
h1{font-size:22px;margin:0 0 2px}.sub{color:#5c6572;margin:0 0 18px;font-size:14px}
h2{font-size:15px;margin:22px 0 8px;padding-bottom:5px;border-bottom:2px solid #17191c}h2 .n{color:#5c6572;font-weight:500;font-size:13px}
.store{background:#fff;border:1px solid #e3e6ea;border-radius:10px;padding:11px 13px;margin:8px 0}
.sh{font-weight:700;font-size:14px;margin-bottom:5px}.sh .mgr{color:#5c6572;font-weight:500;font-size:12.5px}
.qa{font-size:13.5px;margin:4px 0;word-break:keep-all;white-space:pre-wrap}.ql{color:#5c6572;font-size:12px;margin-right:4px}
.rep{color:#1757ac;font-size:12.5px;margin-top:2px}.empty{color:#5c6572}
.summary{background:#fff;border:1px solid #e3e6ea;border-left:4px solid #257de0;border-radius:10px;padding:12px 14px;margin:0 0 18px}
.summary .sumh{font-weight:700;font-size:15px;margin-bottom:6px}
.summary .prose{margin:0 0 10px;font-size:14px;line-height:1.6;color:#17191c;word-break:keep-all}
.summary .an{margin:0;padding-left:18px;display:flex;flex-direction:column;gap:4px;font-size:13.5px;line-height:1.5}
.summary .an b{color:#17191c}.summary .muted2{color:#5c6572;list-style:none;margin-left:-18px}
.foot{margin-top:24px;color:#8a93a0;font-size:11.5px;border-top:1px solid #e3e6ea;padding-top:10px}
.pbtn{font:inherit;font-size:13px;padding:7px 14px;border:1px solid #cfd6df;background:#fff;border-radius:8px;cursor:pointer;margin:0 0 14px}
@media print{body{background:#fff;padding:0;max-width:none}.store{box-shadow:none}.pbtn{display:none}}`;
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)} ${esc(dlabel)}</title><style>${css}</style></head><body>`
      + `<h1>${esc(title)}</h1><p class="sub">${esc(dlabel)} · ${stores}개 매장 · ${rows.length}건</p>`
      + '<button class="pbtn" onclick="window.print()">🖨 인쇄 / PDF 저장</button>'
      + analysis
      + body
      + `<div class="foot">FJ Sales · 질문·답변 요일 리포트 · ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} 생성</div></body></html>`;
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => { if (!mount()) setTimeout(mount, 300); });
  else if (!mount()) setTimeout(mount, 300);
})();
