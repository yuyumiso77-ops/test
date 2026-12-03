// 당월 매출 현황 탭 정리 + 제품 사진 (Railway 사이트 전용)
// 1) 긴 탭을 다섯 묶음(요약 · 매장·유통 · 일별·주별 흐름 · 상품 · 고객)으로 나누고, 위에 바로 가기 단추를 둡니다.
// 2) 상품별 매출 상위 20 표와 카테고리·아이템별 베스트·워스트 상품에 제품 사진을 붙입니다(photos.js).
(() => {
  const GROUPS = [
    ['요약', '어제 실적, 월 마감 예상, 목표, 유통사별 합계', ['retailer-mix', 'brief', 'forecast', 'targets']],
    ['매장·유통', '매장별 매출, 유통사별 베스트·워스트 매장, 유통·판매 형태', ['stores-section', 'retailers', '@types']],
    ['일별·주별 흐름', '일별 매출과 실적표, 주별 매출, 시간대', ['daily', 'daily-table-section', 'weekly', 'hours']],
    ['상품', '이달의 추천, 카테고리·아이템, 상품 순위(사진), 상품 년도별', ['apparel-reco', 'categories', 'products', 'product-ranks', 'year-items']],
    ['고객', '회원·비회원, 남성·여성', ['members-section', 'gender-section']],
  ];
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };

  function regroup() {
    const tab = document.getElementById('tab-now');
    if (!tab || tab.dataset.grouped) return;
    const kpis = document.getElementById('kpis');
    if (!kpis) return;
    tab.dataset.grouped = '1';
    const nav = $('nav', 'fj-gnav'); nav.setAttribute('aria-label', '당월 매출 현황 바로 가기');
    let anchor = kpis;
    GROUPS.forEach(([name, sub, ids], gi) => {
      const g = $('div', 'fj-ngroup'); g.id = 'now-g' + (gi + 1);
      const h = $('div', 'fj-ngroup-h'); h.append($('span', 'fj-ngroup-n', String(gi + 1)), $('b', '', name), $('span', 'fj-label', sub));
      g.append(h);
      for (const id of ids) {
        const el = id[0] === '@' ? (document.getElementById(id.slice(1)) || {}).parentElement : document.getElementById(id);
        if (el && tab.contains(el)) g.append(el);
      }
      anchor.after(g); anchor = g;
      const b = $('button', '', name); b.type = 'button';
      b.onclick = () => g.scrollIntoView({ behavior: 'smooth', block: 'start' });
      nav.append(b);
    });
    kpis.after(nav);
    const st = document.createElement('style');
    st.textContent = `.fj-gnav{position:sticky;top:0;z-index:5;display:flex;gap:6px;flex-wrap:wrap;padding:8px 0;background:var(--color-bg);border-bottom:1px solid var(--color-border-line)}
.fj-gnav button{appearance:none;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:inherit;font-size:14px;padding:5px 12px;border-radius:999px;cursor:pointer}
.fj-gnav button:hover{border-color:var(--color-fg)}
.fj-ngroup{display:flex;flex-direction:column;gap:var(--cds-gap-xl,28px);scroll-margin-top:56px}
.fj-ngroup-h{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;padding-top:18px;border-top:2px solid var(--color-fg)}
.fj-ngroup-h b{font-size:20px}.fj-ngroup-n{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:var(--color-fg);color:var(--color-bg);font-size:13px;font-weight:600;align-self:center}
.fj-tdph{display:flex;align-items:center;gap:8px}
.fj-rlist li.fj-liph{grid-template-columns:1.6em 36px minmax(0,1fr) auto;align-items:center}`;
    document.head.append(st);
  }

  // 사진 붙이기: 다시 그려질 때마다(MutationObserver) 붙입니다
  function photoTable() {
    const tb = document.querySelector('#product-table tbody');
    if (!tb || !window.FJPhoto) return;
    tb.querySelectorAll('tr[data-key]').forEach((tr) => {
      const td = tr.children[1];
      if (!td || td.querySelector('.fj-tdph')) return;
      const w = $('div', 'fj-tdph'); w.append(window.FJPhoto.img(tr.dataset.key, 40), $('span', '', td.textContent));
      td.replaceChildren(w);
    });
  }
  function photoCards() {
    const el = document.getElementById('product-cards');
    if (!el || !window.FJPhoto) return;
    el.querySelectorAll('.fj-rlist li:not(.none):not(.fj-liph)').forEach((li) => {
      const cd = li.querySelector('.cd'); if (!cd) return;
      const pc = cd.textContent.split(' · ')[0].trim();
      li.classList.add('fj-liph');
      li.querySelector('.rk').after(window.FJPhoto.img(pc, 36));
    });
  }
  function watch(sel, fn) {
    const el = document.querySelector(sel); if (!el) return;
    new MutationObserver(() => fn()).observe(el, { childList: true, subtree: true });
    fn();
  }

  function mount() {
    regroup();
    const go = () => { watch('#product-table tbody', photoTable); watch('#product-cards', photoCards); };
    if (window.FJPhoto) window.FJPhoto.ready.then(go); else go();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
