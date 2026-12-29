// 상단 메뉴 정리 (Railway 사이트 전용) — 맨 마지막에 실행
//  ① '추천' 탭을 맨 앞에 새로 만들어 '이달의 추천(복종·시즌별)'을 담습니다.
//  ② 흩어져 있던 상품 분석 세 곳(당월현황>상품 묶음, 어패럴·골프화 분석, 매장 SKU 주간)을
//     '상품 분석' 한 탭으로 합치고, 안에서 소분류(바로 가기)로 나눕니다.
//  기존 파일(cat.js/sku.js/now.js)의 내용은 그대로 두고, 만들어진 조각을 런타임에 옮겨 재배치만 합니다.
(() => {
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const tabsBar = document.querySelector('.fj-tabs');
  const tabNow = document.getElementById('tab-now');
  if (!tabsBar || !tabNow || document.getElementById('tab-product')) return;
  const parent = tabNow.parentElement;

  const mkBtn = (id, label, before) => {
    const b = $('button', '', label); b.type = 'button'; b.setAttribute('role', 'tab');
    b.dataset.tab = id; b.setAttribute('aria-selected', 'false');
    b.addEventListener('click', () => window.fjShowTab(id));
    if (before) tabsBar.insertBefore(b, before); else tabsBar.append(b);
    return b;
  };
  const move = (el, into) => { if (el && into) into.append(el); };

  // ── ① 추천 탭 (맨 앞) ──
  const recoSec = $('section', 'fj-tab'); recoSec.id = 'tab-reco'; recoSec.hidden = true;
  const recoInner = $('div', 'fj'); recoSec.append(recoInner);
  parent.insertBefore(recoSec, document.getElementById('tab-year') || tabNow);
  move(document.getElementById('apparel-reco'), recoInner);
  mkBtn('tab-reco', '추천', tabsBar.firstChild);

  // ── ② 상품 분석 탭 (당월현황 바로 뒤) ──
  const prodSec = $('section', 'fj-tab'); prodSec.id = 'tab-product'; prodSec.hidden = true;
  const prodInner = $('div', 'fj'); prodSec.append(prodInner);
  parent.insertBefore(prodSec, tabNow.nextSibling);

  const nav = $('nav', 'fj-gnav'); nav.setAttribute('aria-label', '상품 분석 바로 가기');
  prodInner.append(nav);

  const GROUPS = [
    ['카테고리·상품', '카테고리·아이템, 상품 순위(사진), 상품 년도별·베스트/워스트', { ids: ['categories', 'products', 'product-ranks', 'year-items'] }],
    ['어패럴·골프화 심화', '상품 연차별(정상·이월), 상품년도×유통형태, 품번 표', { box: 'cat-main', from: 'tab-cat' }],
    ['매장 SKU 주간', '매장별 품번 주간 추이·재고 진단', { box: 'sku-main', from: 'tab-sku' }],
  ];
  GROUPS.forEach(([name, sub, src], gi) => {
    const g = $('div', 'fj-ngroup'); g.id = 'prod-g' + (gi + 1);
    const h = $('div', 'fj-ngroup-h');
    h.append($('b', '', name), $('span', 'fj-label', sub));
    g.append(h);
    if (src.ids) { for (const id of src.ids) move(document.getElementById(id), g); }
    if (src.box) {
      const box = document.querySelector(`[data-draw="${src.box}"]`);
      if (box) g.append(box);
      // 비게 된 옛 탭과 그 버튼 제거
      const old = document.getElementById(src.from);
      if (old && !old.querySelector('[data-draw]')) old.remove();
      const ob = document.querySelector(`[data-tab="${src.from}"]`); if (ob) ob.remove();
    }
    prodInner.append(g);
    const b = $('button', '', name); b.type = 'button';
    b.onclick = () => g.scrollIntoView({ behavior: 'smooth', block: 'start' });
    nav.append(b);
  });
  mkBtn('tab-product', '상품 분석', (document.querySelector('[data-tab="tab-now"]') || {}).nextSibling);

  // ── 여러 탭을 소분류(바로 가기)로 묶어 하나의 탭으로 합치기 ──
  // groups: [소분류명, 설명, 원본 탭 id] — 원본 탭의 내용을 통째로 옮기고 옛 탭·버튼은 제거
  function mergeTabs(newId, label, beforeBtn, groups) {
    const sec = $('section', 'fj-tab'); sec.id = newId; sec.hidden = true;
    const inner = $('div', 'fj'); sec.append(inner);
    const snav = $('nav', 'fj-gnav'); snav.setAttribute('aria-label', label + ' 바로 가기'); inner.append(snav);
    groups.forEach(([name, sub, srcId], gi) => {
      const g = $('div', 'fj-ngroup'); g.id = newId + '-g' + (gi + 1);
      const hd = $('div', 'fj-ngroup-h');
      hd.append($('b', '', name), $('span', 'fj-label', sub));
      g.append(hd);
      const src = document.getElementById(srcId);
      if (src) { while (src.firstChild) g.append(src.firstChild); src.remove(); }
      const ob = document.querySelector(`[data-tab="${srcId}"]`); if (ob) ob.remove();
      inner.append(g);
      const b = $('button', '', name); b.type = 'button';
      b.onclick = () => g.scrollIntoView({ behavior: 'smooth', block: 'start' });
      snav.append(b);
    });
    parent.append(sec);
    mkBtn(newId, label, beforeBtn);
  }

  // ① 연간 + 월별 → '매출 추이'
  mergeTabs('tab-trend', '매출 추이', document.querySelector('[data-tab="tab-now"]'), [
    ['연간', '연간 매출 실적·분기·상품 구성', 'tab-year'],
    ['월별', '월별 매출 추이', 'tab-month'],
  ]);
  // ② 담당자별 + 부진매장 → '매장 관리' (현장 점검을 먼저 둬 동선 유지)
  mergeTabs('tab-store', '매장 관리', document.querySelector('[data-tab="tab-comp"]'), [
    ['오늘 현장 점검', '오늘 가볼 매장, 부진 매장 목록, 점검 체크리스트', 'tab-weak'],
    ['담당자 성과', '담당자별 매출 실적', 'tab-mgr'],
  ]);
  // ③ 고객 마일리지 → 별도 탭 (매장 관리 앞)
  const mile = document.getElementById('mileage-section');
  if (mile) {
    const sec = $('section', 'fj-tab'), inner = $('div', 'fj'); sec.id = 'tab-mile'; sec.hidden = true; sec.append(inner); inner.append(mile);
    parent.insertBefore(sec, document.getElementById('tab-store'));
    mkBtn('tab-mile', '마일리지', document.querySelector('[data-tab="tab-store"]'));
  }
  // 재고 로테이션(RT) 섹션을 '매장 관리' 탭으로 옮김 (당월 매출 현황 → 매장 관리)
  const rot = document.getElementById('rotation');
  const storeSec = document.getElementById('tab-store');
  if (rot && storeSec) {
    const sInner = storeSec.querySelector('.fj');
    const g = $('div', 'fj-ngroup'); g.id = 'tab-store-g3';
    const hd = $('div', 'fj-ngroup-h');
    hd.append($('b', '', '재고 로테이션'), $('span', 'fj-label', '매주 화요일 · 재고와 주간 판매로 재고 이동 추천(RT)'));
    g.append(hd, rot);
    sInner.append(g);
    const snav = sInner.querySelector('.fj-gnav');
    if (snav) { const b = $('button', '', '재고 로테이션'); b.type = 'button'; b.onclick = () => g.scrollIntoView({ behavior: 'smooth', block: 'start' }); snav.append(b); }
  }

  // 계산 방식 설명은 모든 탭의 맨 아래로 (나중에 만든 탭보다 위에 나오지 않게)
  const foot = document.querySelector('.fj-foot'); if (foot) parent.append(foot);

  // ── 옛 해시 → 새 탭 매핑, 새 탭 해시 처리 ──
  const h = location.hash.slice(1);
  const MAP = {
    'tab-cat': 'tab-product', 'tab-sku': 'tab-product', 'tab-product': 'tab-product',
    'tab-reco': 'tab-reco', 'tab-mile': 'tab-mile',
    'tab-year': 'tab-trend', 'tab-month': 'tab-trend', 'tab-trend': 'tab-trend',
    'tab-mgr': 'tab-store', 'tab-weak': 'tab-store', 'tab-visit': 'tab-store', 'tab-store': 'tab-store',
  };
  if (MAP[h]) window.fjShowTab(MAP[h]);

  // 섹션 안에서 다른 탭으로 보내는 링크(중복 안내용)
  document.querySelectorAll('[data-goto]').forEach((b) => b.addEventListener('click', () => window.fjShowTab && window.fjShowTab(b.dataset.goto)));

  // ── 병합 탭(매출 추이·상품 분석·매장 관리)도 접이식으로 (첫 묶음만 펼침, 나머지 접힘) ──
  (function foldMergedTabs() {
    const OPEN_IDX = { 'tab-trend': 1, 'tab-product': 2, 'tab-store': 1 }; // 매출 추이='월별', 상품 분석='매장 SKU 주간', 매장 관리='담당자 성과'
    ['tab-trend', 'tab-product', 'tab-store'].forEach((tabId) => {
      const tab = document.getElementById(tabId);
      if (!tab) return;
      const openIdx = OPEN_IDX[tabId] || 0;
      const groups = [...tab.querySelectorAll('.fj-ngroup')].filter((g) => g.tagName !== 'DETAILS');
      groups.forEach((g, i) => {
        const head = g.querySelector(':scope > .fj-ngroup-h');
        if (!head) return;
        const open = i === openIdx; // 기본 펼칠 묶음
        const d = document.createElement('details'); d.className = 'fj-ngroup'; if (g.id) d.id = g.id; if (open) d.open = true;
        const sm = document.createElement('summary'); sm.className = 'fj-ngroup-h';
        while (head.firstChild) sm.append(head.firstChild);
        head.remove();
        const body = document.createElement('div'); body.className = 'fj-ngroup-body'; if (!open) body.hidden = true;
        while (g.firstChild) body.append(g.firstChild);
        d.append(sm, body);
        g.replaceWith(d);
        d.addEventListener('toggle', () => { body.hidden = !d.open; if (d.open && window.dash) window.dash.draw(); });
      });
      // 바로가기 단추: 해당 묶음을 펼치며 이동
      const snav = tab.querySelector('.fj-gnav');
      const dets = [...tab.querySelectorAll('details.fj-ngroup')];
      if (snav) [...snav.querySelectorAll('button')].forEach((b, i) => { const d = dets[i]; if (d) b.onclick = () => { d.open = true; d.scrollIntoView({ behavior: 'smooth', block: 'start' }); }; });
    });
  })();

  if (window.dash) window.dash.draw();
})();
