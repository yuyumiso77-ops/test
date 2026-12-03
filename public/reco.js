// 이달의 추천 · 복종·시즌별 밀 상품 (어패럴) — Railway 사이트 전용
// 자료: cat_product(유통 형태·상품 월 합계, cat/item/season 포함), ly_month_item(작년 복종별 월 합계 → 시즌지수)
// 맨 위 유통 형태 필터가 적용됩니다(cat_product에 매장 단위가 없어 매장 선택과는 무관).
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const loc = 'ko-KR';
  const won = (v) => (v == null || !isFinite(v) ? '—' : Math.abs(v) >= 1e8 ? (v / 1e8).toFixed(2) + '억' : Math.abs(v) >= 1e4 ? Math.round(v / 1e4).toLocaleString(loc) + '만' : Math.round(v).toLocaleString(loc));
  const int = (v) => (v == null || !isFinite(v) ? '—' : Math.round(v).toLocaleString(loc));
  const mName = (m) => +m.slice(5, 7) + '월';
  // 복종 한글 이름
  const KO = {
    DOWN: '다운', COAT: '코트·스커트', KNIT: '니트', 'WIND BREAKER': '바람막이·자켓',
    'T-SHIRTS L': '긴팔 티', 'T-SHIRTS S': '반팔 티', PANTS: '팬츠', 'RAIN WEAR': '우의',
    ACC: '액세서리', Socks: '양말', 'H(임시)': '기타',
  };
  // 어패럴 복종만(순서 = 겨울 중요도 기준 기본 정렬 전 후보)
  const APPAREL = ['DOWN', 'KNIT', 'PANTS', 'WIND BREAKER', 'T-SHIRTS L', 'COAT', 'ACC', 'T-SHIRTS S', 'RAIN WEAR', 'Socks', 'H(임시)'];
  const seasonLabel = (se) => {
    if (!se || se.length < 4) return se || '';
    const yy = se.slice(0, 2), ss = se.slice(2);
    const sName = ss === 'FW' ? 'FW' : ss === 'SS' ? 'SS' : 'ALL';
    return '20' + yy + ' ' + sName;
  };
  // 필터 상태(섹션 로컬)
  let gSel = '전체', nSel = '전체';
  const GEN_CP = { 남성: 'Man', 여성: 'Woman' }; // cat_product 성별 표기
  const GEN_LY = { 남성: '남성', 여성: '여성' };   // ly_month_item 성별 표기
  const curYY = new Date().getFullYear() % 100;
  const isNew = (se) => { const y = parseInt((se || '').slice(0, 2), 10); return isFinite(y) && y >= curYY; };
  function controls() {
    const box = $('div', 'fj-controls');
    const mk = (label, val, opts, on) => {
      const l = $('label', 'fj-ctl'); l.append($('span', 'fj-label', label));
      const s = $('select', 'dash-select');
      for (const o of opts) { const op = document.createElement('option'); op.value = o; op.textContent = o; if (o === val) op.selected = true; s.append(op); }
      s.addEventListener('change', () => { on(s.value); window.dash.draw(); });
      l.append(s); return l;
    };
    box.append(mk('성별', gSel, ['전체', '남성', '여성'], (v) => (gSel = v)));
    box.append(mk('상품 구분', nSel, ['전체', '신상 (올해)', '이월 (지난 시즌)'], (v) => (nSel = v)));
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
    const newOnly = nSel.startsWith('신상'), carryOnly = nSel.startsWith('이월');
    const rows = cpR.data.filter((r) => r.cat === '어패럴' && (!type || r.type === type)
      && (gSel === '전체' || r.gender === GEN_CP[gSel])
      && (!newOnly && !carryOnly || (newOnly ? isNew(r.season) : !isNew(r.season))));
    if (!rows.length) { el.replaceChildren(controls(), $('p', 'fj-empty', '이 조건에 어패럴 자료가 없습니다. 필터를 바꿔 보세요.')); return; }

    const months = [...new Set(rows.map((r) => r.month))].sort();
    const recent = months.slice(-3);
    const lastM = months[months.length - 1], prevM = months[months.length - 2];
    const recentSet = new Set(recent);

    // 지금(달력상 이번 달) 시즌지수: 작년 같은 달 ÷ 작년 월평균 (복종별)
    const now = new Date();
    const curMM = String(now.getMonth() + 1).padStart(2, '0');
    const lyTargetM = (now.getFullYear() - 1) + '-' + curMM;
    const seasonIdx = {};
    if (lmiR.status === 'ok') {
      const byItem = {}; // item -> {months:{m:net}, tot, cnt}
      for (const r of lmiR.data) {
        if (type && r.type !== type) continue;
        if (gSel !== '전체' && r.gender !== GEN_LY[gSel]) continue;
        const it = r.item; if (!APPAREL.includes(it)) continue;
        const net = +r.net || 0;
        const o = byItem[it] || (byItem[it] = { m: {}, tot: 0 });
        o.m[r.month] = (o.m[r.month] || 0) + net; o.tot += net;
      }
      for (const [it, o] of Object.entries(byItem)) {
        const mm = Object.keys(o.m).length || 1, avg = o.tot / mm, tv = o.m[lyTargetM] || 0;
        seasonIdx[it] = avg > 0 ? tv / avg : null;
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
        // 최근월의 시즌 라벨 유지(대표 시즌)
        if (r.month === lastM) pm.season = r.season;
        o.prod.set(r.product_code, pm);
      }
      if (r.month === lastM) o.last += net;
      if (r.month === prevM) o.prev += net;
    }

    let list = APPAREL.filter((it) => agg[it] && agg[it].recent > 0).map((it) => {
      const o = agg[it];
      const mom = o.prev > 0 ? o.last / o.prev - 1 : null;
      const sidx = seasonIdx[it];
      return { it, recent: o.recent, last: o.last, mom, sidx, prod: o.prod };
    });
    // 최근 3개월 물량 순위(집중 판정용)
    const byVol = [...list].sort((a, b) => b.recent - a.recent);
    const volRank = new Map(byVol.map((x, i) => [x.it, i]));
    for (const x of list) {
      const sidx = x.sidx, r = volRank.get(x.it);
      // 집중 = 지금이 성수기(지수 높음)이거나, 최근 물량 상위 3위 안이면서 비수기가 아님
      if (sidx != null) {
        if (sidx >= 1.15 || (r < 3 && sidx >= 0.5)) x.status = 'push';
        else if (sidx <= 0.4) x.status = 'cut';
        else x.status = 'keep';
      } else {
        x.status = x.mom != null && x.mom > 0.05 ? 'push' : x.mom != null && x.mom < -0.3 ? 'cut' : 'keep';
      }
    }
    // 정렬: push > keep > cut, 그 안에서 최근 매출 큰 순
    const sOrder = { push: 0, keep: 1, cut: 2 };
    list.sort((a, b) => sOrder[a.status] - sOrder[b.status] || b.recent - a.recent);

    const pushItems = list.filter((x) => x.status === 'push');
    const cutItems = list.filter((x) => x.status === 'cut');

    // ── 렌더 ──
    const frag = document.createDocumentFragment();
    frag.append(controls());

    // 리드 문장
    const period = recent.length ? `${mName(recent[0])}~${mName(lastM)}` : mName(lastM);
    const pushNames = pushItems.map((x) => KO[x.it] || x.it);
    const lede = $('p', 'fj-lede');
    const fdesc = (gSel !== '전체' ? gSel + ' ' : '') + (newOnly ? '신상 ' : carryOnly ? '이월 ' : '') + '어패럴';
    lede.append(document.createTextNode(`최근 3개월(${period}) ${fdesc} 실적과 ${+curMM}월 시즌성(작년 같은 달 기준)으로 본 추천입니다. 지금 집중할 복종은 `));
    lede.append($('b', '', pushNames.length ? pushNames.join(' · ') : '—'));
    lede.append(document.createTextNode(`입니다. 신상(올해 FW)으로 마진, 이월(작년 FW)로 물량을 함께 가져가세요.`));
    frag.append(lede);

    // 복종 요약 표
    const wrap = $('div', 'fj-tablewrap');
    const tb = $('table', 'fj-table');
    const thead = $('thead'), htr = $('tr');
    ['복종', '최근 3개월', mName(lastM), '전월→최근 추이', curMM + '월 시즌성', '추천'].forEach((h, i) => htr.append($('th', i >= 1 && i <= 2 ? 'n' : '', h)));
    thead.append(htr); tb.append(thead);
    const tbody = $('tbody');
    const tag = (s) => s === 'push' ? ['집중', 'rc-push'] : s === 'cut' ? ['축소', 'rc-cut'] : ['유지', 'rc-keep'];
    for (const x of list) {
      const tr = $('tr');
      tr.append($('td', '', KO[x.it] || x.it));
      tr.append($('td', 'n', won(x.recent)));
      tr.append($('td', 'n', won(x.last)));
      const mtd = $('td', ''); // 추이
      if (x.mom == null) mtd.textContent = '—';
      else { const up = x.mom >= 0; mtd.innerHTML = `<span class="${up ? 'fj-up' : 'fj-down'}">${up ? '▲' : '▼'} ${(Math.abs(x.mom) * 100).toFixed(0)}%</span>`; }
      tr.append(mtd);
      const std = $('td', '');
      std.textContent = x.sidx == null ? '—' : x.sidx >= 1.15 ? `성수기 (지수 ${x.sidx.toFixed(1)})` : x.sidx <= 0.4 ? `비수기 (지수 ${x.sidx.toFixed(1)})` : `보통 (지수 ${x.sidx.toFixed(1)})`;
      tr.append(std);
      const [lab, cls] = tag(x.status);
      const rtd = $('td', ''); rtd.append($('span', 'reco-badge ' + cls, lab)); tr.append(rtd);
      tbody.append(tr);
    }
    tb.append(tbody); wrap.append(tb); frag.append(wrap);

    // 집중 복종 상품 카드(사진)
    if (pushItems.length) {
      const cardsWrap = $('div', 'reco-cards');
      for (const x of pushItems.slice(0, 4)) {
        const card = $('div', 'reco-card');
        const h = $('div', 'reco-card-h');
        h.append($('b', '', KO[x.it] || x.it), $('span', 'fj-label', `최근 3개월 ${won(x.recent)}`));
        card.append(h);
        const top = [...x.prod.entries()].map(([pc, v]) => ({ pc, ...v })).filter((v) => v.net > 0).sort((a, b) => b.net - a.net).slice(0, 5);
        const ul = $('ul', 'reco-list');
        for (const t of top) {
          const li = $('li');
          if (window.FJPhoto) li.append(window.FJPhoto.img(t.pc, 40));
          const txt = $('div', 'reco-li-t');
          txt.append($('span', 'reco-li-n', t.name.replace(/^KR\s*/, '')));
          txt.append($('span', 'fj-label', `${seasonLabel(t.season)} · ${int(t.qty)}개 · ${won(t.net)}`));
          li.append(txt);
          ul.append(li);
        }
        card.append(ul);
        cardsWrap.append(card);
      }
      frag.append(cardsWrap);
    }

    // 접을 복종 안내
    if (cutItems.length) {
      const note = $('p', 'fj-label');
      note.textContent = `지금은 비수기라 매대 비중을 줄일 복종: ${cutItems.map((x) => KO[x.it] || x.it).join(' · ')}. 재고 소진 위주로 운영하세요.`;
      frag.append(note);
    }

    el.replaceChildren(frag);
  }

  const st = document.createElement('style');
  st.textContent = `
#apparel-reco .reco-badge{display:inline-block;padding:2px 9px;border-radius:999px;font-size:13px;font-weight:600}
#apparel-reco .rc-push{background:#1f7a3f;color:#fff}
#apparel-reco .rc-keep{background:var(--color-panel);color:var(--color-fg);border:1px solid var(--color-border-line)}
#apparel-reco .rc-cut{background:var(--color-panel);color:var(--color-fg-muted);border:1px dashed var(--color-border-line)}
#apparel-reco .reco-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:14px;margin-top:4px}
#apparel-reco .reco-card{border:1px solid var(--color-border-line);border-radius:12px;padding:14px}
#apparel-reco .reco-card-h{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:10px}
#apparel-reco .reco-card-h b{font-size:16px}
#apparel-reco .reco-list{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:9px}
#apparel-reco .reco-list li{display:flex;align-items:center;gap:10px}
#apparel-reco .reco-li-t{display:flex;flex-direction:column;min-width:0}
#apparel-reco .reco-li-n{font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`;
  document.head.append(st);

  window.dash.draw('apparel-reco', render);
  if (window.FJPhoto) window.FJPhoto.ready.then(() => window.dash.draw());
})();
