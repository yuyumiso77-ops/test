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
    h.append($('span', 'fj-ngroup-n', String(gi + 1)), $('b', '', name), $('span', 'fj-label', sub));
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

  // ── 옛 해시(#tab-cat/#tab-sku)·새 탭 해시 처리 ──
  const h = location.hash.slice(1);
  if (h === 'tab-cat' || h === 'tab-sku' || h === 'tab-product') window.fjShowTab('tab-product');
  else if (h === 'tab-reco') window.fjShowTab('tab-reco');

  if (window.dash) window.dash.draw();
})();
