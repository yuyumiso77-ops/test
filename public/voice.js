// 오늘의 질문 답변 → 전일/주말 매장 현황 (Railway 사이트 전용)
// '부진 매장 · 현장 점검' 탭에, 마지막 질문일 기준으로 매장이 남긴 서술형 답변(Q1 매출·Q2 현장 + 행사·프로모션)을 모아 보여 줍니다.
// 하나하나 처리할 필요는 없고, 답변이 필요하면 아래 '매장별 답변'에서 남길 수 있습니다.
(() => {
  let items = [], mgr = new Map(), box, tbObs, selectedDate = '', mailData = null, photoSet = new Set();
  // 주말 매출 리포트 데이터 계산 (백화점 전체 기준, 대시보드 필터와 무관)
  function computeReport() {
    const dd = window.dash; if (!dd) return null;
    const sd = dd.data('store_daily'); if (!sd || sd.status !== 'ok' || !sd.data.length) return null;
    const lyd = dd.data('ly_store_daily'), cp = dd.data('cat_product'); // cat_product 로드 트리거
    const info = new Map(); sd.data.forEach((r) => info.set(r.store_code, { type: r.type, store: r.store }));
    const deptCodes = new Set([...info.keys()].filter((c) => (info.get(c) || {}).type === '백화점'));
    if (!deptCodes.size) return null;
    const dates = [...new Set(sd.data.map((r) => r.date))].sort(), last = dates[dates.length - 1];
    const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
    let sun = last; for (let i = 0; i < 7 && dow(sun) !== 0; i++) sun = shift(sun, -1);
    const sat = shift(sun, -1), weSet = new Set([sat, sun]);
    const lyWe = new Set([shift(sat, -364), shift(sun, -364)]);
    const md2 = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
    const netBy = new Map(), lyBy = new Map();
    sd.data.forEach((r) => { if (deptCodes.has(r.store_code) && weSet.has(r.date)) netBy.set(r.store_code, (netBy.get(r.store_code) || 0) + (+r.net || 0)); });
    if (lyd && lyd.status === 'ok') lyd.data.forEach((r) => { if (deptCodes.has(r.store_code) && lyWe.has(r.date)) lyBy.set(r.store_code, (lyBy.get(r.store_code) || 0) + (+r.net || 0)); });
    const sum = (m) => [...m.values()].reduce((a, b) => a + b, 0), totNet = sum(netBy), totLy = sum(lyBy);
    const mgMap = new Map();
    for (const c of deptCodes) { const m = mgr.get(c) || '미지정', o = mgMap.get(m) || { net: 0, ly: 0 }; o.net += netBy.get(c) || 0; o.ly += lyBy.get(c) || 0; mgMap.set(m, o); }
    const byMgr = [...mgMap].map(([m, o]) => ({ m, ...o })).filter((x) => x.net || x.ly).sort((a, b) => b.net - a.net);
    const retOf = (s) => { const n = s || ''; for (const r of ['롯데', '현대', '신세계', '갤러리아', 'AK']) if (n.includes(r)) return r; return '기타'; };
    const rMap = new Map();
    for (const c of deptCodes) { const r = retOf((info.get(c) || {}).store), o = rMap.get(r) || { net: 0 }; o.net += netBy.get(c) || 0; rMap.set(r, o); }
    const byRet = [...rMap].map(([r, o]) => ({ r, net: o.net })).filter((x) => x.net).sort((a, b) => b.net - a.net);
    const stRows = [...deptCodes].map((c) => ({ name: short((info.get(c) || {}).store), net: netBy.get(c) || 0, ly: lyBy.get(c) || 0 })).filter((x) => x.net > 0).sort((a, b) => b.net - a.net);
    const top = stRows.slice(0, 5), bottom = stRows.slice(-5).reverse();
    const curM = last.slice(0, 7); let mtd = 0; const mdays = new Set();
    sd.data.forEach((r) => { if (deptCodes.has(r.store_code) && r.date.slice(0, 7) === curM) { mtd += +r.net || 0; mdays.add(r.date); } });
    const dim = new Date(Date.UTC(+curM.slice(0, 4), +curM.slice(5, 7), 0)).getUTCDate();
    const forecast = mdays.size ? mtd / mdays.size * dim : null;
    // 클래스별 베스트5 (이번 달 누적 백화점, 품번)
    let best = null; const bestReady = cp && cp.status === 'ok';
    if (bestReady) {
      const nowM = new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 7); // 당월(KST)
      const cmonth = cp.data.some((r) => r.month === nowM) ? nowM : cp.data.reduce((a, r) => (r.month > a ? r.month : a), ''), GEN = { Man: '남', Woman: '여' };
      // 품번 → ITEM번호(사진) 매핑
      const im = dd.data('item_map'), imBest = new Map();
      if (im && im.status === 'ok') for (const r of im.data) { const n = +r.net || 0, c = imBest.get(r.product_code); if (!c || n > c.n) imBest.set(r.product_code, { no: r.item_no, n }); }
      const photoNo = (code) => { let no = (imBest.get(code) || {}).no; if (!no && /^\d{5}$/.test(code)) no = code; no = (no || '').toUpperCase(); return no && photoSet.has(no) ? no : ''; };
      const grp = (cat, g) => { const agg = new Map(); for (const r of cp.data) { if (r.type !== '백화점' || r.month !== cmonth || r.cat !== cat || (GEN[r.gender] || '') !== g) continue; const o = agg.get(r.product_code) || { name: r.product_name, code: r.product_code, net: 0, qty: 0 }; o.net += +r.net || 0; o.qty += +r.qty || 0; agg.set(r.product_code, o); } return [...agg.values()].filter((x) => x.net > 0).sort((a, b) => b.net - a.net).slice(0, 5).map((x) => ({ ...x, price: x.qty > 0 ? x.net / x.qty : null, photo: photoNo(x.code) })); };
      best = { month: cmonth, apM: grp('어패럴', '남'), apW: grp('어패럴', '여'), shM: grp('골프화', '남'), shW: grp('골프화', '여') };
    }
    // 현장 피드백 (백화점 매장, 최근 질문일)
    const fbItems = items.filter((x) => deptCodes.has(x.store_code) && x.qdate);
    const qd = fbItems.length ? fbItems.reduce((a, x) => (x.qdate > a ? x.qdate : a), '') : '';
    const wd = qd ? new Date(shift(qd, 1) + 'T00:00:00Z').getUTCDay() : 1, keys = SET[wd] || ['daySales', null];
    const ans = items.filter((x) => x.qdate === qd && deptCodes.has(x.store_code));
    const byStore = new Map(); ans.forEach((x) => { const o = byStore.get(x.store_code) || {}; o[x.qkey] = x; byStore.set(x.store_code, o); });
    const uniq = (a) => [...new Set(a)], nm = (c) => short((info.get(c) || {}).store || c);
    const answeredC = [...byStore.keys()].filter((c) => keys.some((k) => k && byStore.get(c)[k]) || byStore.get(c).promo);
    const narr = ans.filter((x) => x.qkey !== 'promo');
    const themeOut = THEMES.map(([label, re]) => { const recs = narr.filter((x) => re.test(x.text || x.message || '')); const stores = uniq(recs.map((x) => x.store_code)); if (!stores.length) return null; const sample = clip(recs.map((x) => x.text || x.message || '').sort((a, b) => b.length - a.length)[0] || '', 70); return { label, n: stores.length, names: stores.slice(0, 8).map(nm), more: stores.length > 8, sample }; }).filter(Boolean).sort((a, b) => b.n - a.n);
    const fbStores = answeredC.map((c) => { const a = byStore.get(c), parts = keys.filter(Boolean).map((k) => (a[k] ? (a[k].text || a[k].message || '') : '')).filter(Boolean), promo = a.promo ? (a.promo.message || a.promo.text || '') : ''; return { mgr: mgr.get(c) || '미지정', name: nm(c), line: clip(parts.join(' / '), 80), promo: clip(promo, 50) }; });
    const miss = [...deptCodes].filter((c) => !answeredC.includes(c));
    return { weLabel: `${md2(sat)}(토)~${md2(sun)}(일)`, totNet, totLy, byMgr, byRet, top, bottom, forecast, best, bestReady,
      fb: { qmd: qd ? md2(qd) : '', answered: answeredC.length, total: deptCodes.size, themeOut, fbStores, missN: miss.length, missNames: miss.slice(0, 12).map(nm) } };
  }
  // PPT 생성 라이브러리 로드 (앱 내장 우선, 실패 시 CDN 폴백)
  function loadPptx() {
    const SRCS = [
      '/vendor/pptxgen.bundle.min.js',
      'https://cdnjs.cloudflare.com/ajax/libs/pptxgenjs/3.12.0/pptxgen.bundle.min.js',
    ];
    const tryLoad = (i) => new Promise((res, rej) => {
      if (window.PptxGenJS) return res(window.PptxGenJS);
      if (i >= SRCS.length) return rej(new Error('load-fail'));
      const s = document.createElement('script');
      s.src = SRCS[i];
      s.onload = () => (window.PptxGenJS ? res(window.PptxGenJS) : tryLoad(i + 1).then(res, rej));
      s.onerror = () => tryLoad(i + 1).then(res, rej);
      document.head.appendChild(s);
    });
    return window.PptxGenJS ? Promise.resolve(window.PptxGenJS) : tryLoad(0);
  }
  // 주말 리포트 PPT 다운로드
  function downloadPPT(d, msg, btn) {
    msg.textContent = 'PPT 생성 중… (상품 사진 포함)'; btn.disabled = true;
    const org = location.origin, CA = '2F5FD0', FG = '17191C', MU = '5C6572', UP = '0F8A52', DN = 'C8372D';
    const yoy = (n, l) => (l > 0 ? Math.round((n / l - 1) * 100) : null);
    const yTxt = (n, l) => { const y = yoy(n, l); return { text: y == null ? '신규' : (y >= 0 ? '+' : '') + y + '%', options: { color: y == null ? MU : y >= 0 ? UP : DN, bold: true } }; };
    loadPptx().then((Pptx) => {
      const p = new Pptx(); p.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5
      const tcell = (t, o) => ({ text: String(t), options: Object.assign({ fontSize: 11, color: FG }, o || {}) });
      // 표지
      let s = p.addSlide(); s.background = { color: 'F4F6F9' };
      s.addText('FJ 주말 매출 리포트', { x: 0.6, y: 0.5, w: 12, h: 0.7, fontSize: 32, bold: true, color: FG });
      s.addText(`${d.weLabel} · 백화점`, { x: 0.6, y: 1.25, w: 12, h: 0.4, fontSize: 16, color: MU });
      const kpis = [['주말 매출', won(d.totNet), `전년 ${yoy(d.totNet, d.totLy) == null ? '신규' : (yoy(d.totNet, d.totLy) >= 0 ? '+' : '') + yoy(d.totNet, d.totLy) + '%'}`], ['이번 달 마감 예상', d.forecast ? won(d.forecast) : '—', '백화점'], ['현장 응답', `${d.fb.answered}/${d.fb.total}`, d.fb.qmd ? d.fb.qmd + ' 마감' : '']];
      kpis.forEach((k, i) => { const x = 0.6 + i * 4.2; s.addShape(p.ShapeType.roundRect, { x, y: 2.1, w: 3.9, h: 1.7, fill: { color: 'FFFFFF' }, line: { color: 'E3E6EA' }, rectRadius: 0.1 }); s.addText(k[0], { x: x + 0.2, y: 2.3, w: 3.5, h: 0.3, fontSize: 12, color: MU }); s.addText(k[1], { x: x + 0.2, y: 2.65, w: 3.5, h: 0.6, fontSize: 26, bold: true, color: FG }); s.addText(k[2], { x: x + 0.2, y: 3.35, w: 3.5, h: 0.3, fontSize: 11, color: MU }); });
      // ① 매출 — 담당자별 + 상위/하위
      s = p.addSlide(); s.addText('① 주말 매출 (백화점)', { x: 0.5, y: 0.3, w: 12, h: 0.5, fontSize: 20, bold: true, color: CA });
      const mgRows = [[tcell('담당자', { bold: true, fill: 'F8FAFC' }), tcell('주말 매출', { bold: true, align: 'right', fill: 'F8FAFC' }), tcell('전년 대비', { bold: true, align: 'right', fill: 'F8FAFC' })]].concat(d.byMgr.map((m) => [tcell(m.m), tcell(won(m.net), { align: 'right' }), { text: yTxt(m.net, m.ly).text, options: Object.assign({ align: 'right', fontSize: 11 }, { color: yTxt(m.net, m.ly).options.color, bold: true }) }]));
      s.addText('담당자별', { x: 0.5, y: 0.9, w: 5.5, h: 0.3, fontSize: 13, bold: true, color: FG });
      s.addTable(mgRows, { x: 0.5, y: 1.25, w: 5.5, border: { type: 'solid', color: 'EEF1F5', pt: 0.5 }, colW: [2.3, 1.7, 1.5] });
      s.addText('유통사별: ' + d.byRet.map((r) => `${r.r} ${won(r.net)}`).join('  ·  '), { x: 0.5, y: 4.8, w: 5.8, h: 0.6, fontSize: 11, color: MU });
      const rankTbl = (arr, title, y) => { s.addText(title, { x: 6.9, y, w: 6, h: 0.3, fontSize: 13, bold: true, color: FG }); const rows = arr.map((r, i) => [tcell(i + 1, { align: 'center', color: MU }), tcell(r.name), tcell(won(r.net), { align: 'right' }), { text: yTxt(r.net, r.ly).text, options: { align: 'right', fontSize: 11, color: yTxt(r.net, r.ly).options.color, bold: true } }]); s.addTable(rows, { x: 6.9, y: y + 0.35, w: 6, border: { type: 'solid', color: 'EEF1F5', pt: 0.5 }, colW: [0.5, 3, 1.5, 1] }); };
      rankTbl(d.top, '상위 5 매장', 0.9);
      rankTbl(d.bottom, '하위 5 매장', 3.9);
      // 베스트5 (사진) — 어패럴/골프화 각 슬라이드
      const bestSlide = (title, left, leftT, right, rightT) => {
        const sl = p.addSlide(); sl.addText(title + `  ${d.best ? '(당월 ' + d.best.month + ' 누적)' : ''}`, { x: 0.5, y: 0.3, w: 12, h: 0.5, fontSize: 20, bold: true, color: CA });
        const col = (arr, label, x0) => { sl.addText(label, { x: x0, y: 0.95, w: 6, h: 0.3, fontSize: 14, bold: true, color: CA }); (arr || []).slice(0, 5).forEach((pr, i) => { const y = 1.4 + i * 1.1; if (pr.photo) { try { sl.addImage({ path: `${org}/photos/${pr.photo}.jpg`, x: x0, y, w: 0.95, h: 0.95, rounding: true }); } catch (e) {} } else sl.addShape(p.ShapeType.roundRect, { x: x0, y, w: 0.95, h: 0.95, fill: { color: 'EEF1F5' }, line: { color: 'E3E6EA' }, rectRadius: 0.08 }); sl.addText(`${i + 1}. ${pr.name}`, { x: x0 + 1.1, y: y + 0.05, w: 4.4, h: 0.4, fontSize: 12, bold: true, color: FG }); sl.addText(`${pr.code} · ${pr.price ? won(pr.price) : '—'} · ${won(pr.net)} · ${pr.qty}개`, { x: x0 + 1.1, y: y + 0.5, w: 4.4, h: 0.3, fontSize: 10, color: MU }); }); };
        col(left, leftT, 0.5); col(right, rightT, 6.9);
      };
      if (d.best) { bestSlide('② 어패럴 베스트 5', d.best.apM, '남성', d.best.apW, '여성'); bestSlide('② 골프화 베스트 5', d.best.shM, '남성', d.best.shW, '여성'); }
      // ③④ 피드백·분석
      s = p.addSlide(); s.addText('③ 현장 피드백 & ④ 종합 의견', { x: 0.5, y: 0.3, w: 12, h: 0.5, fontSize: 20, bold: true, color: CA });
      s.addText(`응답 ${d.fb.answered}/${d.fb.total}` + (d.fb.themeOut.length ? '   테마: ' + d.fb.themeOut.map((t) => `${t.label} ${t.n}`).join(' · ') : ''), { x: 0.5, y: 0.95, w: 12, h: 0.5, fontSize: 11, color: MU });
      s.addText('④ 종합 의견', { x: 0.5, y: 1.7, w: 12, h: 0.4, fontSize: 14, bold: true, color: CA });
      s.addText(reportSummary(d), { x: 0.5, y: 2.1, w: 12.3, h: 4, fontSize: 15, color: FG, lineSpacingMultiple: 1.5, valign: 'top' });
      return p.writeFile({ fileName: `FJ_주말리포트_${d.weLabel.replace(/[^0-9]/g, '').slice(0, 4)}.pptx` });
    }).then(() => { msg.textContent = '✓ PPT 다운로드 완료'; setTimeout(() => { msg.textContent = ''; }, 3500); }).catch((e) => { msg.textContent = 'PPT 생성 실패 — 네트워크/팝업 확인'; console.error('PPT:', e && e.message); }).finally(() => { btn.disabled = false; });
  }
  // 종합 의견 (전반적 분위기, 서술형) — 시각 리포트·PPT 공용
  function reportSummary(d) {
    const yoy = (n, l) => (l > 0 ? Math.round((n / l - 1) * 100) : null), y = yoy(d.totNet, d.totLy), P = [];
    if (y == null) P.push(`이번 주말(백화점)은 ${won(d.totNet)}의 매출을 기록했습니다.`);
    else if (y <= -5) P.push(`이번 주말(백화점)은 ${won(d.totNet)}으로 전년 대비 ${y}%, 다소 아쉬운 흐름이었습니다.`);
    else if (y >= 5) P.push(`이번 주말(백화점)은 ${won(d.totNet)}으로 전년 대비 +${y}%, 견조한 흐름이었습니다.`);
    else P.push(`이번 주말(백화점)은 ${won(d.totNet)}으로 전년과 비슷한 수준(${y >= 0 ? '+' : ''}${y}%)이었습니다.`);
    if (d.top[0]) { const t = d.top[0], ty = yoy(t.net, t.ly); P.push(`가장 좋았던 곳은 ${t.name}(${won(t.net)}${ty != null && ty > 0 ? `, 전년 +${ty}%` : ''})입니다.`); }
    const worst = d.bottom.find((s) => { const yy = yoy(s.net, s.ly); return yy != null && yy < -10; });
    if (worst) P.push(`${worst.name} 등 일부 매장은 전년比 부진이 눈에 띄었습니다.`); else P.push('매장 간 편차는 크지 않았습니다.');
    if (d.fb.themeOut.length) { const t2 = d.fb.themeOut.slice(0, 2); P.push(`현장에서는 ${t2.map((t) => t.label.replace(/^[^\s]+\s*/, '')).join('·')} 관련 언급이 두드러졌습니다.`); const ex = t2.filter((t) => t.sample).map((t) => `"${t.sample}"`); if (ex.length) P.push(`대표적으로 ${ex.join(', ')} 등의 의견이 있었습니다.`); }
    P.push(`현장 응답은 ${d.fb.answered}/${d.fb.total}곳이었습니다.`);
    return P.join(' ');
  }
  // 주말 리포트를 시각 대시보드 HTML로 (새 창)
  function reportHTML(d) {
    const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    if (!d || !d.weLabel) return '<!doctype html><meta charset=utf-8><body style="font-family:sans-serif;padding:24px">리포트 데이터가 아직 없습니다. 잠시 후 다시 열어 주세요.</body>';
    const yoy = (n, l) => (l > 0 ? Math.round((n / l - 1) * 100) : null);
    const yb = (n, l) => { const y = yoy(n, l); const c = y == null ? 'mut' : y >= 0 ? 'up' : 'down'; return `<b class="${c}">${y == null ? '신규' : (y >= 0 ? '+' : '') + y + '%'}</b>`; };
    const kpi = `<div class="kpis">
<div class="card"><span class="lab">주말 매출 (백화점)</span><span class="big">${won(d.totNet)}</span><span class="sub">전년 ${yb(d.totNet, d.totLy)}${d.totLy > 0 ? ` · 작년 ${won(d.totLy)}` : ''}</span></div>
${d.forecast ? `<div class="card"><span class="lab">이번 달 마감 예상</span><span class="big">${won(d.forecast)}</span><span class="sub">백화점</span></div>` : ''}
<div class="card"><span class="lab">현장 응답</span><span class="big">${d.fb.answered}/${d.fb.total}</span><span class="sub">${d.fb.qmd ? esc(d.fb.qmd) + ' 마감' : ''}</span></div></div>`;
    const mgrT = d.byMgr.length ? `<table><thead><tr><th>담당자</th><th class="n">주말 매출</th><th class="n">전년 대비</th></tr></thead><tbody>${d.byMgr.map((m) => `<tr><td>${esc(m.m)}</td><td class="n">${won(m.net)}</td><td class="n">${yb(m.net, m.ly)}</td></tr>`).join('')}</tbody></table>` : '';
    const retT = d.byRet.length ? `<div class="chips">${d.byRet.map((r) => `<span class="chip">${esc(r.r)} <b>${won(r.net)}</b> <span class="mut">${d.totNet ? Math.round(r.net / d.totNet * 100) : 0}%</span></span>`).join('')}</div>` : '';
    const stT = (arr, title, cls) => `<div class="half"><h4 class="${cls}">${title}</h4><table><tbody>${arr.map((s, i) => `<tr><td class="rk">${i + 1}</td><td>${esc(s.name)}</td><td class="n">${won(s.net)}</td><td class="n">${yb(s.net, s.ly)}</td></tr>`).join('')}</tbody></table></div>`;
    const org = location.origin;
    const pimg = (p) => p.photo ? `<img class="pimg" src="${org}/photos/${esc(p.photo)}.jpg" alt="" loading="lazy" onerror="this.style.display='none'">` : '<span class="pimg pimg-x"></span>';
    const bestT = (title, arr) => `<div class="bcol"><h4>${esc(title)}</h4>${arr && arr.length ? `<table><tbody>${arr.map((p, i) => `<tr><td class="rk">${i + 1}</td><td class="pcell">${pimg(p)}<div class="ptx"><div class="pn">${esc(p.name)}</div><div class="pc">${esc(p.code)} · ${p.price ? won(p.price) : '—'}</div></div></td><td class="n">${won(p.net)}<div class="pq">${p.qty}개</div></td></tr>`).join('')}</tbody></table>` : '<p class="empty">데이터 없음</p>'}</div>`;
    const themeChips = d.fb.themeOut.length ? `<div class="chips">${d.fb.themeOut.map((t) => `<span class="chip">${esc(t.label)} <b>${t.n}곳</b></span>`).join('')}</div>` : '<p class="empty">테마 없음</p>';
    const themeDetail = d.fb.themeOut.filter((t) => t.sample).map((t) => `<div class="thd"><b>${esc(t.label)}</b> <span class="mut">${t.n}곳</span> <span class="thq">“${esc(t.sample)}”</span></div>`).join('');
    const byM = {}; d.fb.fbStores.forEach((s) => (byM[s.mgr] = byM[s.mgr] || []).push(s));
    const fbCards = Object.keys(byM).map((mg) => `<div class="fbg"><div class="fbgh">${esc(mg)}</div>${byM[mg].map((s) => `<div class="fbc"><b>${esc(s.name)}</b> ${esc(s.line)}${s.promo ? ` <span class="pm">🎁 ${esc(s.promo)}</span>` : ''}</div>`).join('')}</div>`).join('') || '<p class="empty">응답 없음</p>';
    const summaryH = `<p class="summary">${esc(reportSummary(d))}</p>`;
    const css = `*{box-sizing:border-box}body{margin:0;background:#f4f6f9;color:#17191c;font-family:"Pretendard","Apple SD Gothic Neo","Malgun Gothic",system-ui,sans-serif;line-height:1.5;padding:18px;font-variant-numeric:tabular-nums}
h1{font-size:22px;margin:0 0 2px}h2{font-size:15px;margin:22px 0 8px;color:#2f5fd0}h4{font-size:13px;margin:0 0 6px}
.meta{color:#5c6572;font-size:13px;margin-bottom:6px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-top:10px}
.card{background:#fff;border:1px solid #e3e6ea;border-radius:14px;padding:14px 16px;display:flex;flex-direction:column;gap:3px;box-shadow:0 1px 2px rgba(17,24,39,.04)}
.lab{font-size:12.5px;color:#5c6572}.big{font-size:24px;font-weight:800}.sub{font-size:12px;color:#5c6572}
table{width:100%;border-collapse:collapse;font-size:13.5px;background:#fff;border:1px solid #e3e6ea;border-radius:12px;overflow:hidden}
th{text-align:left;font-size:12px;color:#5c6572;padding:7px 10px;border-bottom:1px solid #e3e6ea;background:#f8fafc}
td{padding:7px 10px;border-bottom:1px solid #eef1f5}tr:last-child td{border-bottom:0}.n{text-align:right}.rk{color:#8a929e;width:26px}
.up{color:#0f8a52}.down{color:#c8372d}.mut{color:#8a929e;font-weight:400}
.chips{display:flex;flex-wrap:wrap;gap:8px}.chip{background:#fff;border:1px solid #e3e6ea;border-radius:999px;padding:5px 12px;font-size:13px}
.thds{margin-top:10px;display:flex;flex-direction:column;gap:5px}.thd{font-size:13px}.thq{color:#5c6572;font-style:italic}
.row2{display:flex;gap:14px;flex-wrap:wrap}.half{flex:1;min-width:260px}
.bgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px}
.bcol h4{color:#2f5fd0}.pn{font-weight:600}.pc{font-size:11px;color:#8a929e}.pq{font-size:11px;color:#8a929e;font-weight:400}
.pcell{display:flex;align-items:center;gap:9px}.ptx{min-width:0}.pimg{width:40px;height:40px;border-radius:8px;object-fit:cover;background:#eef1f5;border:1px solid #e3e6ea;flex:0 0 auto}.pimg-x{display:inline-block}
.fbg{margin-bottom:10px}.fbgh{font-weight:700;font-size:13px;margin-bottom:3px}.fbc{font-size:13px;padding:4px 0;border-bottom:1px dashed #e3e6ea}.pm{color:#2f5fd0;font-size:12px}
.acts{margin:0;padding-left:1.3em;font-size:13.5px}.acts li{margin:4px 0}
.summary{background:#fff;border:1px solid #e3e6ea;border-radius:12px;padding:14px 16px;font-size:14px;line-height:1.7;color:#17191c;margin:0}
.empty{color:#8a929e;font-size:13px}
.foot{margin-top:24px;color:#8a929e;font-size:12px}
@media print{body{padding:0}.card,table{box-shadow:none}}`;
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FJ 주말 매출 리포트 ${esc(d.weLabel)}</title><style>${css}</style></head><body>
<h1>FJ 주말 매출 리포트 <span style="font-size:14px;color:#5c6572;font-weight:500">· 백화점</span></h1>
<div class="meta">${esc(d.weLabel)}</div>
${kpi}
<h2>① 주말 매출</h2>
${mgrT}
<div style="margin:10px 0">${retT}</div>
<div class="row2">${stT(d.top, '상위 5 매장', 'up')}${stT(d.bottom, '하위 5 매장', 'down')}</div>
<h2>② 클래스별 베스트 5 ${d.best ? `<span style="font-size:12px;color:#8a929e;font-weight:500">(당월 ${esc(d.best.month)} 누적)</span>` : ''}</h2>
${d.bestReady && d.best ? `<div class="bgrid">${bestT('어패럴 남', d.best.apM)}${bestT('어패럴 여', d.best.apW)}${bestT('골프화 남', d.best.shM)}${bestT('골프화 여', d.best.shW)}</div>` : '<p class="empty">상품 자료 로딩 중 — 잠시 후 다시 열어 주세요</p>'}
<h2>③ 현장 피드백 요약 ${d.fb.qmd ? `<span style="font-size:12px;color:#8a929e;font-weight:500">(${esc(d.fb.qmd)} 마감 · 응답 ${d.fb.answered}/${d.fb.total})</span>` : ''}</h2>
${themeChips}
${themeDetail ? `<div class="thds">${themeDetail}</div>` : ''}
<div style="margin-top:10px">${fbCards}</div>
${d.fb.missN ? `<p class="empty" style="margin-top:8px">미응답 ${d.fb.missN}곳: ${esc(d.fb.missNames.join(', '))}${d.fb.missN > d.fb.missNames.length ? ' 등' : ''}</p>` : ''}
<h2>④ 종합 의견</h2>
${summaryH}
<div class="foot">FJ 매출 대시보드 · 주말 리포트 · ${new Date().toLocaleString('ko-KR', { timeZone: 'Asia/Seoul' })} 생성</div>
</body></html>`;
  }
  const $ = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
  const short = (n) => (n || '').replace(/백화점|프리미엄|아울렛|\(.*?\)/g, ' ').replace(/\s+/g, ' ').trim();
  const won = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억' : Math.round(v / 1e4).toLocaleString('ko-KR') + '만');
  const signed = (v) => (v == null || !isFinite(v) ? '—' : (v >= 0 ? '+' : '') + (v * 100).toFixed(0) + '%');
  const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const clip = (s, n) => { s = (s || '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n) + '…' : s; };
  // 서술형 질문 개편: 답하는 날 요일(마감 다음 날)로 Q1 매출·Q2 현장 묶음이 정해집니다. (월 주말, 화 재고·결품, 수 경쟁사, 목 주말계획)
  const SET = { 1: ['wkSales', 'wkProduct'], 2: ['daySales', 'dayLost'], 3: ['daySales', 'compBrand'], 4: ['daySales', 'wkPlan'] };
  const THEME = { 1: '주말 매출과 현장 현황', 2: '화요일 매출과 현장 현황', 3: '수요일 매출과 현장 현황', 4: '목요일 매출과 주말 계획' };
  const QLABEL = { wkSales: '① 매출(주말)', daySales: '① 매출', wkProduct: '② 상품 반응', dayLost: '② 재고·결품', compBrand: '② 경쟁사', wkPlan: '② 주말 계획', promo: '행사·프로모션' };
  const txt = (a, k) => { const x = a[k]; return x ? (x.text || x.message || '') : ''; };
  // 테마별 자동 요약 키워드 (규칙 기반)
  const THEMES = [
    ['🔴 재고·결품', /(?:품절|결품)(?!\s*(?:없|안|아니|해결))|재고\s*(없|부족|딸)|사이즈\s*(없|부족)|물량\s*부족|색상\s*없|수량\s*부족|없어서\s*못|입고\s*(안|지연)/],
    ['🟠 경쟁사', /경쟁|타\s*브랜드|타사|옆\s*매장|경쟁\s*매장|타이틀|나이키|아디다스|말본|파리게이츠|제이린드버그|피엑스지|pxg/i],
    ['🏷️ 할인·프로모션', /할인|세일|프로모|사은|쿠폰|행사|증정|상품권|균일가/],
    ['💻 온라인', /온라인|인터넷|이커머스|온채널|무신사|ssg|쿠팡|택배|라방|라이브/i],
    ['👥 고객·방문', /객수|방문객|내점|유동\s*인구|손님\s*(많|적|줄|늘|없|증|감)|고객\s*(많|적|줄|늘|없|증|감|수)|한산|북적|웨이팅/],
    ['🌤️ 날씨', /날씨|추위|추워|춥|더위|더워|덥|한파|한랭|폭설|우천|장마|미세먼지|기온|쌀쌀|포근|따뜻|선선/],
    ['⭐ 신상·좋은 반응', /신상|신제품|반응\s*좋|잘\s*나가|잘나가|잘\s*팔|인기|완판|호응|문의\s*많/],
  ];
  // 행사 기간 종료 판단: 끝 날짜가 지났으면 종료(상시·해석불가는 진행 중 유지)
  function promoEndV(period, refISO) {
    if (!period) return null;
    const re = /(\d{1,2})\s*[\/.월]\s*(\d{1,2})/g; let m; const toks = [];
    while ((m = re.exec(period))) toks.push({ mo: +m[1], d: +m[2], end: m.index + m[0].length });
    if (!toks.length) return null;
    const last = toks[toks.length - 1], rem = period.slice(last.end);
    if (/[~\-—]/.test(rem) && /^[\s~\-—]*$/.test(rem)) return null;
    if (last.mo < 1 || last.mo > 12 || last.d < 1 || last.d > 31) return null;
    const ref = refISO ? new Date(refISO) : new Date();
    let end = new Date(Date.UTC(ref.getUTCFullYear(), last.mo - 1, last.d));
    if (end.getTime() < ref.getTime() - 180 * 864e5) end = new Date(Date.UTC(ref.getUTCFullYear() + 1, last.mo - 1, last.d));
    return end;
  }
  function promoActive(x) {
    const msg = x.message || x.text || ''; const today = Date.parse(new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 10) + 'T00:00:00Z');
    let seen = false, active = false;
    msg.split('\n').forEach((ln) => { const t = ln.trim(); if (!t) return; seen = true; const pm = t.match(/·\s*기간\s*([^·]+)/); const e = promoEndV(pm ? pm[1].trim() : '', x.at); if (!e || e.getTime() >= today) active = true; });
    return seen ? active : true;
  }
  // 표의 매장 행을 검색어로 필터 (담당자·유통형태 필터는 상단에서 이미 적용)
  function applySearch() {
    if (!box || !box.search) return;
    const q = box.search.value.trim().toLowerCase();
    let shown = 0, total = 0;
    box.tb.querySelectorAll('tr').forEach((tr) => {
      total++; const nm = (tr.dataset.name || '').toLowerCase();
      const hit = !q || nm.includes(q);
      tr.style.display = hit ? '' : 'none'; if (hit) shown++;
    });
    box.searchInfo.textContent = q ? `검색 결과 ${shown}곳` : '';
  }

  function load() {
    fetch('/api/photos', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { items: [] })).then((p) => { photoSet = new Set((p.items || []).map((x) => String(x).toUpperCase())); }).catch(() => {});
    return Promise.all([
      fetch('/api/feedback', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : { items: [] })),
      fetch('data/managers.csv', { cache: 'no-cache' }).then((r) => (r.ok ? r.text() : '')),
    ]).then(([f, m]) => {
      items = f.items || [];
      mgr = new Map(m.trim().split('\n').slice(1).map((l) => l.split(',')).filter((v) => v[0]).map((v) => [v[0], v[v.length - 1]]));
      render();
    }).catch(() => {});
  }

  function render() {
    if (!box) return;
    const dd = window.dash, sd = dd && dd.data('store_daily'), lyd = dd && dd.data('ly_store_daily');
    if (!sd || sd.status !== 'ok' || !sd.data.length) return;
    const m = dd.params().mgr || '', ty = dd.params().type || '';
    const names = new Map();
    sd.data.forEach((r) => {
      if (/사용중지|폐점/.test(r.store) || !mgr.has(r.store_code) || (m && mgr.get(r.store_code) !== m) || (ty && r.type !== ty)) return;
      names.set(r.store_code, r.store);
    });
    // 보여줄 질문일(qdate): 답변이 있으면 그 최신 마감일, 없으면 마지막 데이터일
    const lastData = sd.data.reduce((a, r) => (r.date > a ? r.date : a), '');
    const myItems = items.filter((x) => names.has(x.store_code) && x.qdate);
    const dates = [...new Set(myItems.map((x) => x.qdate))].sort().reverse(); // 답변 있는 날짜(최신순)
    const latest = dates.length ? dates[0] : lastData;
    const qd = (selectedDate && dates.includes(selectedDate)) ? selectedDate : latest;
    // 날짜 드롭다운 채우기 (지난 날짜 조회)
    if (box.dateSel) {
      box.dateSel.replaceChildren(...dates.map((d) => { const o = document.createElement('option'); o.value = d; o.textContent = `${+d.slice(5, 7)}/${+d.slice(8)} 마감`; if (d === qd) o.selected = true; return o; }));
      box.dateSel.hidden = dates.length <= 1;
    }
    const wd = new Date(shift(qd, 1) + 'T00:00:00Z').getUTCDay();
    const keys = SET[wd] || ['daySales', null];
    const theme = THEME[wd] || '매장 현황';
    const weekend = wd === 1;
    const md = `${+qd.slice(5, 7)}/${+qd.slice(8)}`;

    // 매출(해당 질문일: 월=주말 토·일 합, 그 밖=그날), 작년 같은 요일 대비
    const net = new Map(), ly = new Map();
    const from = weekend ? shift(qd, -1) : qd;
    sd.data.forEach((r) => { if (names.has(r.store_code) && r.date >= from && r.date <= qd) net.set(r.store_code, (net.get(r.store_code) || 0) + (+r.net || 0)); });
    const lyFrom = shift(from, -364), lyTo = shift(qd, -364);
    if (lyd && lyd.status === 'ok') lyd.data.forEach((r) => { if (names.has(r.store_code) && r.date >= lyFrom && r.date <= lyTo) ly.set(r.store_code, (ly.get(r.store_code) || 0) + (+r.net || 0)); });

    const ans = items.filter((x) => x.qdate === qd && names.has(x.store_code));
    const by = new Map(); ans.forEach((x) => { const o = by.get(x.store_code) || {}; o[x.qkey] = x; by.set(x.store_code, o); });
    const answered = [...by.keys()].filter((c) => keys.some((k) => k && by.get(c)[k]) || by.get(c).promo).length;
    box.sum.textContent = `${md} 마감 기준 · ${theme} · ${m ? m + ' 담당 · ' : ''}${answered} / ${names.size}개 매장 답변`;

    // 자동 요약: 담당자별 답변율, 아직 안 한 매장, 행사 진행 매장, 키워드(결품·경쟁사) 눈에 띄는 매장
    const ins = [], nm = (c) => short(names.get(c) || c), uniq = (a) => [...new Set(a)];
    const done = (c) => keys.some((k) => k && by.get(c) && by.get(c)[k]) || (by.get(c) && by.get(c).promo);
    const mg = new Map(); names.forEach((_, c) => { const k = mgr.get(c) || '담당 없음', o = mg.get(k) || [0, 0]; o[1]++; if (by.has(c) && done(c)) o[0]++; mg.set(k, o); });
    if (!m && mg.size > 1) ins.push(['담당자별 답변', [...mg].map(([k, [a, n]]) => `${k} ${a}/${n}`).join(' · ')]);
    const promoOn = uniq(ans.filter((x) => x.qkey === 'promo' && promoActive(x)).map((x) => x.store_code));
    if (promoOn.length) ins.push(['행사·프로모션 진행', `${promoOn.length}곳 · ${promoOn.slice(0, 10).map(nm).join(', ')}${promoOn.length > 10 ? ' 등' : ''}`]);
    const kw = (re, ks) => uniq(ans.filter((x) => ks.includes(x.qkey) && re.test(x.text || x.message || '')).map((x) => x.store_code));
    const lack = kw(/결품|품절|사이즈\s*없|재고\s*없|물량\s*부족|없어서/, ['dayLost', 'wkProduct', 'daySales', 'wkSales']);
    if (lack.length) ins.push(['재고·결품 언급', `${lack.length}곳 · ${lack.slice(0, 10).map(nm).join(', ')}${lack.length > 10 ? ' 등' : ''} — 메모·물류 확인`]);
    const comp = kw(/경쟁|타브랜드|타사|비교/, ['compBrand', 'daySales', 'wkProduct']);
    if (comp.length) ins.push(['경쟁사 언급', `${comp.length}곳 · ${comp.slice(0, 10).map(nm).join(', ')} — 메모에서 브랜드·조건 확인`]);
    const wait = [...names.keys()].filter((c) => !done(c));
    if (answered && wait.length) ins.push(['아직 안 한 매장', `${wait.length}곳 · ${wait.slice(0, 12).map(nm).join(', ')}${wait.length > 12 ? ' 등' : ''}`]);
    box.ins.replaceChildren(...ins.map(([h, t]) => { const li = $('li'); li.append($('b', '', h + ': '), document.createTextNode(t)); return li; }));
    box.ins.hidden = !ins.length;

    // 주말 매출 리포트(백화점) 계산 — cat_product 로드되면 onData로 재계산됨
    mailData = computeReport();
    if (box.reportWrap) box.reportWrap.hidden = !(mailData && mailData.weLabel);

    // 미응답 매장 → 단톡방(백화점·아울렛·대리점) 붙여넣기용 문구 복사
    if (box.copyWrap) {
      box.copyRow.replaceChildren(); box.copyMsg.textContent = '';
      const grp = (t) => (t === '가두점' ? '대리점' : ['백화점', '아울렛', '대리점'].includes(t) ? t : '기타');
      const typeOf = new Map(sd.data.map((r) => [r.store_code, r.type]));
      const byChan = new Map();
      if (answered) wait.forEach((c) => { const g = grp(typeOf.get(c)); if (!byChan.has(g)) byChan.set(g, []); byChan.get(g).push(c); });
      let any = false;
      ['백화점', '아울렛', '대리점', '기타'].forEach((ch) => {
        const listc = byChan.get(ch); if (!listc || !listc.length) return; any = true;
        const btn = $('button', 'fd-copywait', `📋 ${ch} ${listc.length}곳`); btn.type = 'button';
        btn.onclick = () => {
          const msg = `[오늘의 질문] 아직 안 하신 매장 안내 📋 (${md} 마감)\n· ${listc.map(nm).join(' · ')}\n매장 링크 상단에서 질문별 1~2줄씩 부탁드립니다 🙏 (월~목)`;
          navigator.clipboard.writeText(msg).then(() => { box.copyMsg.textContent = `✓ ${ch} ${listc.length}곳 복사됨 · ${ch} 단톡방에 붙여넣기 하세요`; setTimeout(() => { box.copyMsg.textContent = ''; }, 3500); }).catch(() => { box.copyMsg.textContent = '복사 실패 — 길게 눌러 복사해 주세요'; });
        };
        box.copyRow.append(btn);
      });
      box.copyWrap.hidden = !any;
    }

    // 질문별 답변 수
    const cols = [keys[0], keys[1], 'promo'].filter(Boolean);
    box.dist.replaceChildren(...cols.map((k) => {
      const n = uniq(ans.filter((x) => x.qkey === k).map((x) => x.store_code)).length;
      const card = $('div', 'fd-card');
      card.append($('div', 'fd-h', `${QLABEL[k] || k}`), $('div', 'fd-big', `${n}곳 답변`));
      return card;
    }));

    // 열 머리글
    box.hr.replaceChildren(...['담당자', '매장', weekend ? '주말 매출' : '어제 매출', '작년 대비', QLABEL[keys[0]] || '매출', keys[1] ? (QLABEL[keys[1]] || '현장') : '현장', '행사·프로모션'].map((t, i) => $('th', i === 2 || i === 3 ? 'n' : '', t)));
    // 매장별 한 줄 — 유통 형태(백화점/아울렛/대리점/기타)로 묶기
    const grp = (t) => (t === '가두점' ? '대리점' : ['백화점', '아울렛', '대리점'].includes(t) ? t : '기타');
    const typeOf = new Map(sd.data.map((r) => [r.store_code, r.type]));
    const rows = [...names].map(([code, name]) => ({ code, name, m: mgr.get(code), net: net.get(code) || 0, ly: ly.get(code), a: by.get(code) || {}, g: grp(typeOf.get(code)) }))
      .sort((a, b) => (done(b.code) ? 1 : 0) - (done(a.code) ? 1 : 0) || (a.m || '').localeCompare(b.m || '') || b.net - a.net);
    const tb = box.tb; tb.replaceChildren();
    const drawRow = (r) => {
      const tr = $('tr'); tr.dataset.name = r.name || ''; const y = r.ly > 0 ? r.net / r.ly - 1 : null;
      const td = (t, c) => $('td', c || '', t);
      const memoCell = (s, n) => { const d = td('', 'fd-memo'); if (s) { d.appendChild($('div', 'fd-memo-in', clip(s, n))); d.title = s; } return d; };
      const cell = (k) => memoCell(k ? txt(r.a, k) : '', 70);
      const pr = r.a.promo ? (r.a.promo.message || r.a.promo.text || '') : '';
      const pcell = memoCell(pr, 40);
      tr.append(td(r.m || ''), td(short(r.name)), td(won(r.net), 'n'), td(signed(y), 'n ' + (y == null ? '' : y >= 0 ? 'fj-up' : 'fj-down')), cell(keys[0]), cell(keys[1]), pcell);
      if (!done(r.code)) tr.className = 'fd-wait';
      tb.append(tr);
    };
    ['백화점', '아울렛', '대리점', '기타'].forEach((g) => {
      const grows = rows.filter((r) => r.g === g);
      if (!grows.length) return;
      const answered = grows.filter((r) => done(r.code)).length;
      const hr2 = $('tr', 'fd-grp'); const htd = $('td'); htd.colSpan = 7;
      htd.textContent = `${g} · ${grows.length}곳 (답변 ${answered}/${grows.length})`;
      hr2.append(htd); tb.append(hr2);
      grows.forEach(drawRow);
    });
    applySearch();

    // 답변 남기기 (선택): 최근 답변 30건
    const recent = items.filter((x) => names.has(x.store_code)).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 30);
    box.list.replaceChildren(...recent.map((x) => {
      const li = $('li', 'fv-item');
      li.append($('div', 'fv-h', `${short(x.store)} · ${x.qdate ? x.qdate.slice(5).replace('-', '/') + ' 마감' : ''} · ${x.question || ''}`), $('div', 'fv-m', x.message));
      const ta = $('textarea', 'fv-ta'); ta.rows = 1; ta.maxLength = 1000; ta.placeholder = '필요할 때만 답변 (매장 링크에 보입니다)'; ta.value = x.reply || '';
      const bar = $('div', 'fv-bar');
      const b1 = $('button', '', '답변 저장'); b1.type = 'button'; b1.onclick = () => post(x.id, { reply: ta.value }, b1);
      const b2 = $('button', 'fv-del', '삭제'); b2.type = 'button'; b2.onclick = () => { if (confirm(`${x.store}의 이 답변을 지울까요?`)) post(x.id, { delete: true }, b2); };
      bar.append(b1, b2); li.append(ta, bar); return li;
    }));
    box.more.hidden = !recent.length;
    mark();
  }

  function post(id, body, btn) {
    btn.disabled = true;
    fetch('/api/feedback/' + id, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then((r) => r.json()).then((d) => { if (d.ok) { const i = items.findIndex((x) => x.id === id); if (d.deleted) items.splice(i, 1); else items[i] = d.item; render(); } else btn.disabled = false; })
      .catch(() => { btn.disabled = false; alert('저장하지 못했습니다.'); });
  }

  // 점검 매장 표에 마지막 질문일 답 표시 (서술형: 첫 답변 한 줄 요약)
  function mark() {
    const tb = document.querySelector('#visit-table tbody');
    if (!tb) return;
    if (!tbObs) { tbObs = new MutationObserver(() => { tbObs.disconnect(); mark(); tbObs.observe(tb, { childList: true }); }); tbObs.observe(tb, { childList: true }); }
    const last = items.reduce((a, x) => (x.qdate > a ? x.qdate : a), '');
    tb.querySelectorAll('tr[data-key]').forEach((tr) => {
      tr.querySelectorAll('.fv-tag').forEach((e) => e.remove());
      const v = items.filter((x) => x.store_code === tr.dataset.key && x.qdate === last);
      if (!v.length || !tr.children[2]) return;
      const s = v.map((x) => x.text || x.message).filter(Boolean).join(' / ');
      const tag = $('div', 'fv-tag', '매장 답: ' + (s.length > 60 ? s.slice(0, 60) + '…' : s)); if (s) tag.title = s;
      tr.children[2].appendChild(tag);
    });
  }

  function mount() {
    const tab = document.getElementById('tab-weak'), after = document.getElementById('visit-sec');
    if (!tab || box) return;
    const sec = $('section', 'fj-section'); sec.id = 'voice-section';
    const title = $('div', 'fj-sec-title');
    title.append($('h2', '', '매장 현황 (오늘의 질문)'), $('span', 'fj-label', '매장 공유 링크의 오늘의 질문에 매장이 남긴 답변입니다. 매장은 마감 매출을 보고 ① 매출 요인과 ② 현장 현황(상품 반응·재고·경쟁사·주말 계획)을 요일에 맞춰 서술형으로 적고, 진행 중인 행사·프로모션이 있으면 함께 남깁니다. 하나하나 처리하지 않아도 되고, 맨 위 담당자 필터가 적용됩니다.'));
    const sum = $('p', 'fd-sum'), insl = $('ul', 'fd-ins'), dist = $('div', 'fd-grid');
    // 테마별 자동 요약
    // 매장 검색
    const searchRow = $('div', 'fd-searchrow');
    const search = $('input', 'fd-search'); search.type = 'search'; search.placeholder = '매장명으로 검색… (예: 롯데, 무역점)';
    const dateSel = $('select', 'fd-datesel'); dateSel.hidden = true; dateSel.title = '날짜 선택 (지난 피드백 조회)';
    const searchInfo = $('span', 'fd-searchinfo', '');
    searchRow.append(search, dateSel, searchInfo);
    search.addEventListener('input', applySearch);
    dateSel.addEventListener('change', () => { selectedDate = dateSel.value; render(); applySearch(); });
    const wrap = $('div', 'fj-tablewrap tall'), table = $('table', 'fj-table'), th = $('thead'), hr = $('tr');
    th.append(hr); const tb = $('tbody'); table.append(th, tb); wrap.append(table);
    const more = $('details', 'fd-more'); more.append($('summary', '', '매장별 답변 보기 · 필요할 때만 답변 남기기'));
    const list = $('ul', 'fv-list'); more.append(list);
    const copyWrap = $('div', 'fd-copywrap'); copyWrap.hidden = true;
    copyWrap.append($('span', 'fd-copylabel', '단톡방 리마인드 (미응답 매장 복사):'));
    const copyRow = $('div', 'fd-copyrow'); const copyMsg = $('div', 'fd-copymsg');
    copyWrap.append(copyRow, copyMsg);
    // 팀원 메일 공유
    const reportWrap = $('div', 'fd-mailwrap'); reportWrap.hidden = true;
    reportWrap.append($('span', 'fd-copylabel', '📊 주말 매출 리포트 (백화점):'));
    const rRow = $('div', 'fd-copyrow');
    const bView = $('button', 'fd-mailbtn', '📊 리포트 화면으로 보기'); bView.type = 'button';
    const bPpt = $('button', 'fd-mailbtn ghost', '📥 PPT 다운로드'); bPpt.type = 'button';
    const rMsg = $('div', 'fd-copymsg');
    rRow.append(bView, bPpt); reportWrap.append(rRow, rMsg);
    bView.onclick = () => { if (!mailData || !mailData.weLabel) { rMsg.textContent = '리포트 데이터 준비 중 — 잠시 후 다시'; return; } const w = window.open('', '_blank'); if (!w) { rMsg.textContent = '팝업이 차단됐어요 — 팝업 허용 후 다시'; return; } w.document.write(reportHTML(mailData)); w.document.close(); };
    bPpt.onclick = () => { if (!mailData || !mailData.weLabel) { rMsg.textContent = '리포트 데이터 준비 중'; return; } downloadPPT(mailData, rMsg, bPpt); };
    sec.append(title, sum, insl, copyWrap, reportWrap, dist, searchRow, wrap, more);
    tab.insertBefore(sec, after ? after.nextSibling : tab.firstElementChild);
    box = { sum, ins: insl, dist, tb, list, more, hr, copyWrap, copyRow, copyMsg, reportWrap, search, searchInfo, dateSel };
    const st = document.createElement('style');
    st.textContent = `.fd-sum{margin:0;font-weight:600}.fd-ins{margin:0;padding-left:1.2em;display:flex;flex-direction:column;gap:4px;font-size:14px}
.fd-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.fd-themewrap{display:flex;flex-direction:column;gap:8px}
.fd-themelabel{font-size:13px;font-weight:600;color:var(--color-fg-muted)}
.fd-themes{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}
.fd-theme{border:1px solid var(--color-border-line);border-radius:10px;padding:9px 11px;display:flex;flex-direction:column;gap:3px}
.fd-theme-h{font-weight:600;font-size:13.5px}
.fd-theme-st{font-size:12.5px;color:var(--color-fg-muted);word-break:break-word}
.fd-theme-q{font-size:12px;color:var(--color-fg-muted);font-style:italic;margin-top:2px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.fd-searchrow{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin:2px 0}
.fd-search{font:inherit;font-size:14px;padding:7px 12px;border:1px solid var(--color-border-line);border-radius:9px;background:transparent;color:inherit;width:100%;max-width:320px;box-sizing:border-box}
.fd-datesel{font:inherit;font-size:14px;padding:7px 12px;border:1px solid var(--color-border-line);border-radius:9px;background:var(--color-panel);color:inherit;cursor:pointer}
.fd-mailwrap{display:flex;flex-direction:column;gap:7px;margin-top:2px}
.fd-mailto{font:inherit;font-size:13px;padding:7px 11px;border:1px solid var(--color-border-line);border-radius:9px;background:transparent;color:inherit;min-width:200px;flex:1;max-width:360px;box-sizing:border-box}
.fd-mailbtn{font:inherit;font-size:13px;padding:7px 13px;border-radius:9px;border:1px solid var(--c1,#2f5fd0);background:var(--c1,#2f5fd0);color:#fff;cursor:pointer;white-space:nowrap}
.fd-mailbtn.ghost{background:transparent;color:var(--c1,#6f97ff)}
.fd-mailbtn:disabled{opacity:.5;cursor:default}
.fd-searchinfo{font-size:12.5px;color:var(--color-fg-muted)}
.fd-card{border:1px solid var(--color-border-line);border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:4px}
.fd-h{font-weight:600;font-size:14px}.fd-big{font-size:20px;font-weight:700}.fd-none{font-size:13px;color:var(--color-fg-muted)}
.fd-copywrap{display:flex;flex-direction:column;gap:7px}.fd-copylabel{font-size:13px;font-weight:600;color:var(--color-fg-muted)}
.fd-copyrow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.fd-copywait{font:inherit;font-size:13px;padding:7px 14px;border-radius:9px;border:1px solid var(--c1,#2f5fd0);background:var(--c1,#2f5fd0);color:#fff;cursor:pointer}.fd-copymsg{font-size:12.5px;color:var(--color-ok,#138a52);font-weight:600;min-height:1em}
tr.fd-wait td{color:var(--color-fg-muted)}td.fd-memo{font-size:12px;vertical-align:top}
tr.fd-grp td{background:var(--color-panel);font-weight:600;font-size:12.5px;color:var(--color-fg);padding:7px 10px;border-top:1px solid var(--color-border-line);position:sticky;left:0}.fd-memo-in{min-width:220px;max-width:300px;white-space:normal;word-break:keep-all;overflow-wrap:break-word;line-height:1.5}
.fd-more summary{cursor:pointer;font-size:14px;color:var(--color-fg-muted)}
.fv-list{list-style:none;margin:10px 0 0;padding:0;display:flex;flex-direction:column;gap:8px}
.fv-item{border:1px solid var(--color-border-line);border-radius:10px;padding:8px 10px;display:flex;flex-direction:column;gap:4px}
.fv-h{font-size:12px;color:var(--color-fg-muted)}.fv-m{font-size:14px;white-space:pre-wrap}
.fv-ta{font:inherit;font-size:13px;width:100%;box-sizing:border-box;padding:4px 8px;border:1px solid var(--color-border-line);border-radius:8px;background:transparent;color:inherit;resize:vertical}
.fv-bar{display:flex;gap:8px}.fv-bar button{font:inherit;font-size:12px;padding:3px 10px;border-radius:8px;border:1px solid var(--color-border-line);background:transparent;color:inherit;cursor:pointer}.fv-bar .fv-del{margin-left:auto;color:var(--color-bad,#c8372d)}
.fv-tag{margin-top:4px;font-size:12px;color:var(--c1,#2f5fd0)}`;
    document.head.appendChild(st);
    if (window.dash && dash.onData) dash.onData(() => render());
    load();
    setInterval(load, 60000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
