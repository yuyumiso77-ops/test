// 이달의 추천 · 복종·시즌별 밀 상품 (어패럴) — Railway 사이트 전용
// 자료: cat_product(유통 형태·상품 월 합계, cat/item/season 포함), ly_month_item(작년 복종별 월 합계 → 시즌지수)
// 맨 위 유통 형태 필터가 적용됩니다(cat_product에 매장 단위가 없어 매장 선택과는 무관).
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const loc = 'ko-KR';
  const won = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억' : Math.abs(v) >= 1e4 ? Math.round(v / 1e4).toLocaleString(loc) + '만' : Math.round(v).toLocaleString(loc));
  const int = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString(loc));
  const mName = (m) => +m.slice(5, 7) + '월';
  const KO = {
    DOWN: '다운', COAT: '코트·스커트', KNIT: '니트', 'WIND BREAKER': '바람막이·자켓',
    'T-SHIRTS L': '긴팔 티', 'T-SHIRTS S': '반팔 티', PANTS: '팬츠', 'RAIN WEAR': '우의',
    ACC: '액세서리', Socks: '양말', 'H(임시)': '기타',
  };
  const APPAREL = ['DOWN', 'KNIT', 'PANTS', 'WIND BREAKER', 'T-SHIRTS L', 'COAT', 'ACC', 'T-SHIRTS S', 'RAIN WEAR', 'Socks', 'H(임시)'];
  const seasonLabel = (se) => {
    if (!se || se.length < 4) return se || '';
    const yy = se.slice(0, 2), ss = se.slice(2);
    return '20' + yy + ' ' + (ss === 'FW' ? 'FW' : ss === 'SS' ? 'SS' : 'ALL');
  };
  const SSRANK = (se) => { const t = se.slice(2); return t === 'FW' ? 2 : t === 'SS' ? 1 : 0; };
  // 필터 상태(섹션 로컬)
  let gSel = '전체', nSel = '전체', nShow = 5;
  const GEN_CP = { 남성: 'Man', 여성: 'Woman' }; // cat_product 성별 표기
  const GEN_LY = { 남성: '남성', 여성: '여성' };   // ly_month_item 성별 표기
  const today = () => (window.dash.asOf ? new Date(window.dash.asOf + '-15T00:00:00') : new Date()); // 기준 달을 고르면 그 달
  const curYY = today().getFullYear() % 100;
  const isNew = (se) => { const y = parseInt((se || '').slice(0, 2), 10); return isFinite(y) && y >= curYY; };
  const isSeasonCode = (s) => /^\d{2}(FW|SS|ALL)$/.test(s);

  const mkSel = (label, val, pairs, on) => {
    const l = $('label', 'fj-ctl'); l.append($('span', 'fj-label', label));
    const s = $('select', 'dash-select');
    for (const [v, t] of pairs) { const o = document.createElement('option'); o.value = v; o.textContent = t; if (v === val) o.selected = true; s.append(o); }
    s.addEventListener('change', () => { on(s.value); window.dash.draw(); });
    l.append(s); return l;
  };
  function controls(seasons) {
    const box = $('div', 'fj-controls');
    box.append(mkSel('성별', gSel, [['전체', '전체'], ['남성', '남성'], ['여성', '여성'], ['남녀 비교', '남녀 비교']], (v) => (gSel = v)));
    // 상품 구분: 전체/신상/이월 + 특정 시즌(optgroup)
    const l = $('label', 'fj-ctl'); l.append($('span', 'fj-label', '상품 구분'));
    const s = $('select', 'dash-select');
    const addOpt = (parent, v, t) => { const o = document.createElement('option'); o.value = v; o.textContent = t; if (v === nSel) o.selected = true; parent.append(o); };
    addOpt(s, '전체', '전체'); addOpt(s, '신상 (올해)', '신상 (올해)'); addOpt(s, '이월 (지난 시즌)', '이월 (지난 시즌)');
    if (seasons.length) { const og = document.createElement('optgroup'); og.label = '특정 시즌'; for (const se of seasons) addOpt(og, se, seasonLabel(se)); s.append(og); }
    s.addEventListener('change', () => { nSel = s.value; window.dash.draw(); });
    l.append(s); box.append(l);
    box.append(mkSel('표시 개수', String(nShow), [['5', '5개'], ['10', '10개'], ['15', '15개'], ['20', '20개']], (v) => (nShow = +v)));
    return box;
  }

  function render(el) {
    const cpR = window.dash.data('cat_product');
    if (cpR.status !== 'ok') {
      el.replaceChildren($('p', 'fj-empty', cpR.status === 'error' ? '상품 자료를 불러오지 못했습니다.' : '상품 자료를 불러오는 중…'));
      return;
    }
    const lmiR = window.dash.data('ly_month_item');
    const p = window.dash.params(), type = p.type || '';
    const cp = cpR.data.filter((r) => r.cat === '어패럴' && (!type || r.type === type));

    const seasons = [...new Set(cp.map((r) => r.season).filter(isSeasonCode))]
      .sort((a, b) => (+b.slice(0, 2) - +a.slice(0, 2)) || (SSRANK(b) - SSRANK(a)));

    const newOnly = nSel.startsWith('신상'), carryOnly = nSel.startsWith('이월');
    const specific = isSeasonCode(nSel) ? nSel : null;
    const seasonPass = (se) => specific ? se === specific : newOnly ? isNew(se) : carryOnly ? !isNew(se) : true;
    const nDesc = specific ? seasonLabel(specific) + ' ' : newOnly ? '신상 ' : carryOnly ? '이월 ' : '';

    const now = today();
    const curMM = String(now.getMonth() + 1).padStart(2, '0');
    const lyTargetM = (now.getFullYear() - 1) + '-' + curMM;

    // ── 한 성별 패널 ──
    function buildPanel(genderVal) {
      const box = $('div', 'reco-panel');
      const rows = cp.filter((r) => (genderVal === '전체' || r.gender === GEN_CP[genderVal]) && seasonPass(r.season));
      if (!rows.length) { box.append($('p', 'fj-empty', '이 조건에 자료가 없습니다.')); return box; }

      const months = [...new Set(rows.map((r) => r.month))].sort();
      const recent = months.slice(-3), recentSet = new Set(recent);
      const lastM = months[months.length - 1], prevM = months[months.length - 2];

      // 시즌지수: 작년 같은 달 ÷ 작년 월평균 (복종별, 성별 반영)
      const seasonIdx = {};
      if (lmiR.status === 'ok') {
        const byItem = {};
        for (const r of lmiR.data) {
          if (type && r.type !== type) continue;
          if (genderVal !== '전체' && r.gender !== GEN_LY[genderVal]) continue;
          const it = r.item; if (!APPAREL.includes(it)) continue;
          const o = byItem[it] || (byItem[it] = { m: {}, tot: 0 });
          const net = +r.net || 0; o.m[r.month] = (o.m[r.month] || 0) + net; o.tot += net;
        }
        for (const [it, o] of Object.entries(byItem)) {
          const mm = Object.keys(o.m).length || 1, avg = o.tot / mm;
          seasonIdx[it] = avg > 0 ? (o.m[lyTargetM] || 0) / avg : null;
        }
      }

      // 복종별 집계
      const agg = {};
      for (const r of rows) {
        const it = r.item; if (!APPAREL.includes(it)) continue;
        const net = +r.net || 0, qty = +r.qty || 0;
        const o = agg[it] || (agg[it] = { recent: 0, last: 0, prev: 0, prod: new Map() });
        if (recentSet.has(r.month)) {
          o.recent += net;
          const pm = o.prod.get(r.product_code) || { net: 0, qty: 0, name: r.product_name, season: r.season };
          pm.net += net; pm.qty += qty;
          if (r.month === lastM) pm.season = r.season;
          o.prod.set(r.product_code, pm);
        }
        if (r.month === lastM) o.last += net;
        if (r.month === prevM) o.prev += net;
      }

      let list = APPAREL.filter((it) => agg[it] && agg[it].recent > 0).map((it) => {
        const o = agg[it];
        return { it, recent: o.recent, last: o.last, mom: o.prev > 0 ? o.last / o.prev - 1 : null, sidx: seasonIdx[it], prod: o.prod };
      });
      const volRank = new Map([...list].sort((a, b) => b.recent - a.recent).map((x, i) => [x.it, i]));
      for (const x of list) {
        const sidx = x.sidx, r = volRank.get(x.it);
        if (sidx != null) x.status = (sidx >= 1.15 || (r < 3 && sidx >= 0.5)) ? 'push' : sidx <= 0.4 ? 'cut' : 'keep';
        else x.status = x.mom != null && x.mom > 0.05 ? 'push' : x.mom != null && x.mom < -0.3 ? 'cut' : 'keep';
      }
      const sOrder = { push: 0, keep: 1, cut: 2 };
      list.sort((a, b) => sOrder[a.status] - sOrder[b.status] || b.recent - a.recent);
      const pushItems = list.filter((x) => x.status === 'push'), cutItems = list.filter((x) => x.status === 'cut');

      // 리드
      const period = recent.length ? `${mName(recent[0])}~${mName(lastM)}` : mName(lastM);
      const gTxt = genderVal !== '전체' ? genderVal + ' ' : '';
      const lede = $('p', 'fj-lede');
      lede.append(document.createTextNode(`최근 3개월(${period}) ${gTxt}${nDesc}어패럴 · ${+curMM}월 기준 집중 복종은 `));
      lede.append($('b', '', pushItems.length ? pushItems.map((x) => KO[x.it] || x.it).join(' · ') : '—'));
      lede.append(document.createTextNode('입니다.'));
      box.append(lede);

      // 복종 요약 표
      const wrap = $('div', 'fj-tablewrap'), tb = $('table', 'fj-table'), thead = $('thead'), htr = $('tr');
      ['복종', '최근 3개월', mName(lastM), '전월→최근', curMM + '월 시즌성', '추천'].forEach((h, i) => htr.append($('th', i >= 1 && i <= 2 ? 'n' : '', h)));
      thead.append(htr); tb.append(thead);
      const tbody = $('tbody');
      const tag = (s) => s === 'push' ? ['집중', 'rc-push'] : s === 'cut' ? ['축소', 'rc-cut'] : ['유지', 'rc-keep'];
      for (const x of list) {
        const tr = $('tr');
        tr.append($('td', '', KO[x.it] || x.it), $('td', 'n', won(x.recent)), $('td', 'n', won(x.last)));
        const mtd = $('td', '');
        if (x.mom == null) mtd.textContent = '—';
        else { const up = x.mom >= 0; mtd.innerHTML = `<span class="${up ? 'fj-up' : 'fj-down'}">${up ? '▲' : '▼'} ${(Math.abs(x.mom) * 100).toFixed(0)}%</span>`; }
        tr.append(mtd);
        tr.append($('td', '', x.sidx == null ? '—' : x.sidx >= 1.15 ? `성수기 (${x.sidx.toFixed(1)})` : x.sidx <= 0.4 ? `비수기 (${x.sidx.toFixed(1)})` : `보통 (${x.sidx.toFixed(1)})`));
        const [lab, cls] = tag(x.status), rtd = $('td', ''); rtd.append($('span', 'reco-badge ' + cls, lab)); tr.append(rtd);
        tbody.append(tr);
      }
      tb.append(tbody); wrap.append(tb); box.append(wrap);

      // 집중 복종 상품 카드
      if (pushItems.length) {
        const cardsWrap = $('div', 'reco-cards');
        for (const x of pushItems.slice(0, 4)) {
          const card = $('div', 'reco-card'), h = $('div', 'reco-card-h');
          h.append($('b', '', KO[x.it] || x.it), $('span', 'fj-label', `최근 3개월 ${won(x.recent)}`));
          card.append(h);
          const top = [...x.prod.entries()].map(([pc, v]) => ({ pc, ...v })).filter((v) => v.net > 0).sort((a, b) => b.net - a.net).slice(0, nShow);
          const ul = $('ul', 'reco-list');
          top.forEach((t, i) => {
            const li = $('li');
            li.append($('span', 'reco-rk', String(i + 1)));
            if (window.FJPhoto) li.append(window.FJPhoto.img(t.pc, 40));
            const txt = $('div', 'reco-li-t');
            txt.append($('span', 'reco-li-n', t.name.replace(/^KR\s*/, '')));
            txt.append($('span', 'fj-label', `${seasonLabel(t.season)} · ${int(t.qty)}개 · ${won(t.net)}`));
            li.append(txt); ul.append(li);
          });
          card.append(ul); cardsWrap.append(card);
        }
        box.append(cardsWrap);
      }
      if (cutItems.length) box.append($('p', 'fj-label', `지금은 비수기라 줄일 복종: ${cutItems.map((x) => KO[x.it] || x.it).join(' · ')}. 재고 소진 위주.`));
      return box;
    }

    // ── 조립 ──
    const frag = document.createDocumentFragment();
    frag.append(controls(seasons));
    if (gSel === '남녀 비교') {
      const grid = $('div', 'reco-compare');
      for (const g of ['남성', '여성']) {
        const col = $('div', 'reco-col');
        col.append($('h3', 'reco-col-h', g));
        col.append(buildPanel(g));
        grid.append(col);
      }
      frag.append(grid);
    } else {
      frag.append(buildPanel(gSel));
    }
    el.replaceChildren(frag);
  }

  const st = document.createElement('style');
  st.textContent = `
#apparel-reco .reco-panel{display:flex;flex-direction:column;gap:var(--cds-gap-lg,16px);min-width:0}
#apparel-reco .reco-compare{display:grid;grid-template-columns:1fr 1fr;gap:20px;align-items:start}
#apparel-reco .reco-col{min-width:0;display:flex;flex-direction:column;gap:6px}
#apparel-reco .reco-col-h{margin:0;font-size:17px;padding-bottom:6px;border-bottom:2px solid var(--color-fg)}
#apparel-reco .reco-badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:13px;font-weight:600}
#apparel-reco .rc-push{background:#1f7a3f;color:#fff}
#apparel-reco .rc-keep{background:var(--color-panel);color:var(--color-fg);border:1px solid var(--color-border-line)}
#apparel-reco .rc-cut{background:var(--color-panel);color:var(--color-fg-muted);border:1px dashed var(--color-border-line)}
#apparel-reco .reco-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;margin-top:4px}
#apparel-reco .reco-compare .reco-cards{grid-template-columns:1fr}
#apparel-reco .reco-card{border:1px solid var(--color-border-line);border-radius:12px;padding:14px}
#apparel-reco .reco-card-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
#apparel-reco .reco-card-h b{font-size:16px}
#apparel-reco .reco-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
#apparel-reco .reco-list li{display:flex;align-items:center;gap:9px}
#apparel-reco .reco-rk{flex:0 0 auto;width:18px;text-align:right;font-size:12px;color:var(--color-fg-muted);font-variant-numeric:tabular-nums}
#apparel-reco .reco-li-t{display:flex;flex-direction:column;min-width:0}
#apparel-reco .reco-li-n{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
@media (max-width:760px){#apparel-reco .reco-compare{grid-template-columns:1fr}}`;
  document.head.append(st);

  window.dash.draw('apparel-reco', render);
  if (window.FJPhoto) window.FJPhoto.ready.then(() => window.dash.draw());
})();
