// 당월 매출 현황 탭 정리 + 제품 사진 (Railway 사이트 전용)
// 1) 긴 탭을 다섯 묶음(요약 · 매장·유통 · 일별·주별 흐름 · 상품 · 고객)으로 나누고, 위에 바로 가기 단추를 둡니다.
// 2) 상품별 매출 상위 20 표와 카테고리·아이템별 베스트·워스트 상품에 제품 사진을 붙입니다(photos.js).
(() => {
  // [제목, 설명, 기본펼침, 섹션 id들]  — 기본 펼침: 요약 + 일별·주별 흐름 / 접힘: 매장·유통 + 고객
  const GROUPS = [
    ['요약', '신장·역신장 원인 · 어제 실적 · 월 마감 예상 · 목표 · 유통사별 합계', true, ['cause-sec', 'retailer-mix', 'brief', 'forecast', 'targets']],
    ['일별·주별 흐름', '매출 신호등 · 일별·요일별 · 실적표 · 주별 매출 · 시간대', true, ['daily', 'signal-cal', 'weekday-sec', 'daily-table-section', 'weekly', 'hours']],
    ['매장·유통', '매장별 · 유통사 베스트/워스트 · 유통·판매 형태', false, ['stores-section', 'retailers', '@types']],
    ['고객', '회원·비회원 · 남성·여성', false, ['members-section', 'gender-section']],
  ];
  const $ = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };

  function regroup() {
    const tab = document.getElementById('tab-now');
    if (!tab || tab.dataset.grouped) return;
    const kpis = document.getElementById('kpis');
    if (!kpis) return;
    tab.dataset.grouped = '1';

    // 히어로: 리드 문단(좌) + 핵심 KPI(우) 2단 — 넓은 화면 우측 공백 메움
    const hero = $('div', 'fj-hero');
    const heroText = $('div', 'fj-hero-text');
    const verdict = tab.querySelector('[data-draw="lede-verdict"]');
    const lede = tab.querySelector('.fj-lede[data-read]');
    if (verdict) heroText.append(verdict);
    if (lede) heroText.append(lede);
    hero.append(heroText, kpis);
    tab.prepend(hero);

    // 요약 KPI 정예화: 핵심(순매출·마감예상)만 노출, 나머지는 '상세 지표' 접기
    if (!document.getElementById('kpi-more')) {
      const d = $('details', 'fj-fold'); d.id = 'kpi-more';
      const s = $('summary', 'fj-fold-h'); s.append($('b', '', '상세 지표'), $('span', 'fj-label', '확정금액 · 수량 · 객단가 · 반품 · 할인율')); d.append(s);
      const body = $('div', 'fj-fold-body fj-kpis');
      ['kpi-confirmed', 'kpi-qty', 'kpi-aov', 'kpi-returns', 'kpi-discount'].forEach((id) => { const el = document.getElementById(id); if (el) body.append(el); });
      d.append(body); hero.after(d);
    }

    const nav = $('nav', 'fj-gnav'); nav.setAttribute('aria-label', '당월 매출 현황 바로 가기');
    let anchor = document.getElementById('kpi-more') || hero;
    GROUPS.forEach(([name, sub, open, ids], gi) => {
      const g = $('details', 'fj-ngroup'); g.id = 'now-g' + (gi + 1); if (open) g.open = true;
      const h = $('summary', 'fj-ngroup-h'); h.append($('span', 'fj-ngroup-n', String(gi + 1)), $('b', '', name), $('span', 'fj-label', sub));
      g.append(h);
      const body = $('div', 'fj-ngroup-body'); if (!open) body.hidden = true;
      for (const id of ids) {
        const el = id[0] === '@' ? (document.getElementById(id.slice(1)) || {}).parentElement : document.getElementById(id);
        if (el && tab.contains(el)) body.append(el);
      }
      g.append(body);
      anchor.after(g); anchor = g;
      // 접힘=안 그림(hidden) → 펼칠 때 hidden 제거 + 재그리기(차트 폭 확보)
      g.addEventListener('toggle', () => { body.hidden = !g.open; if (g.open && window.dash) window.dash.draw(); });
      const b = $('button', '', name); b.type = 'button';
      b.onclick = () => { g.open = true; g.scrollIntoView({ behavior: 'smooth', block: 'start' }); };
      nav.append(b);
    });
    (document.getElementById('kpi-more') || hero).after(nav);
    const st = document.createElement('style');
    st.textContent = `.fj-gnav{position:sticky;top:0;z-index:5;display:flex;gap:6px;flex-wrap:wrap;padding:8px 0;background:var(--color-bg);border-bottom:1px solid var(--color-border-line)}
.fj-gnav button{appearance:none;border:1px solid var(--color-border-line);background:var(--color-panel);color:var(--color-fg);font:inherit;font-size:14px;padding:5px 12px;border-radius:999px;cursor:pointer}
.fj-gnav button:hover{border-color:var(--color-fg)}
.fj-ngroup{scroll-margin-top:56px;border-top:2px solid var(--color-fg);margin-top:4px}
summary.fj-ngroup-h{list-style:none;cursor:pointer;display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:16px 0 4px;user-select:none}
summary.fj-ngroup-h::-webkit-details-marker{display:none}
summary.fj-ngroup-h::after{content:"▾";margin-left:auto;color:var(--color-fg);opacity:.45;transition:transform .15s;font-size:15px}
.fj-ngroup[open]>summary.fj-ngroup-h::after{transform:rotate(180deg)}
.fj-ngroup-h b{font-size:20px}.fj-ngroup-n{display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;border-radius:50%;background:var(--color-fg);color:var(--color-bg);font-size:13px;font-weight:600;align-self:center;flex:0 0 auto}
.fj-ngroup-body{display:flex;flex-direction:column;gap:var(--cds-gap-xl,28px);padding:14px 0 10px}
.fj-hero{display:grid;grid-template-columns:1fr;gap:16px 28px;align-items:start;margin-bottom:4px}
.fj-hero-text{min-width:0;display:flex;flex-direction:column;gap:12px}
.fj-hero-text .fj-lede{max-width:none}
.fj-hero .fj-kpis{margin:0}
@media(min-width:900px){.fj-hero{grid-template-columns:minmax(0,1.35fr) minmax(300px,1fr)}.fj-hero .fj-kpis{grid-template-columns:1fr}}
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
