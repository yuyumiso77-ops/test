# FJ Sales Operations — 작업 가이드 (CLAUDE.md)

FootJoy(아쿠시네트코리아) 골프 의류 **매출 관리 대시보드**. Railway에 올라가는 Node.js 단일 서버 + 정적 프런트엔드.
- 배포 도메인: `test-production-1ab926c5.up.railway.app`
- 자매 앱: **store**(매장조사 통합관리, `store-production-1ba3dada.up.railway.app/admin`) — 별도 저장소 `yuyumiso77-ops/store`

## 🔒 보안 (가장 중요 — 저장소가 PUBLIC)
- **비밀번호·계정·API 키·개인정보를 절대 커밋하지 않는다.**
  - 로그인 계정은 `FJ_ACCOUNTS` 환경변수(Railway) 또는 `dataDir/accounts.json`(gitignore)에만.
  - API 키(ANTHROPIC 등)는 Railway 환경변수에만. 채팅/코드/커밋에 노출 금지.
- 사용자 이메일 등 개인정보를 외부 서비스로 보내지 않는다.
- EDI(브랜드) 로그인·`EDI.xlsx`, 회의록 등 내부 민감 자료는 저장소에 넣지 않는다(회의록은 비공개 아티팩트로만).
- 비밀번호는 채팅에 출력하지 않는다. 파일에서 바로 env로 전달.

## 배포
- **`git push origin main`** → Railway 자동 재배포(1~2분). 빌드 단계 없음(정적 `public/` + `server.js`).
- 되돌아보고 배포하기 전에 로컬에서 꼭 검증(아래).
- `uploaded/`, `public/data/managers.csv` 등 데이터 파일은 gitignore(저장소엔 기본 샘플만).

## 로컬 실행·테스트
```bash
PORT=5590 node server.js        # 빌드 없음, 바로 실행
```
로그인 쿠키(`fj_auth`)가 있어야 대시보드가 열린다. 쿠키 계산:
```
authSecret = sha256('fj-auth:' + accounts.map(id+':'+pw).join('|') + ':' + (DASHBOARD_PASSWORD||'2428'))
fj_auth    = base64url(id) + '.' + HMAC_sha256(authSecret, 'uid:'+id)
```
- 계정은 `uploaded/accounts.json`(`[{id,pw}]`)에서 읽는다. 없으면 비상용 `admin` / `DASHBOARD_PASSWORD`.
- **매장 데이터가 보이려면 `managers.csv`가 필요**하다. HTTP `/data/managers.csv`는 **`dataDir`(=`uploaded/`)**에서 서빙된다(없으면 `public/data/`). 로컬 테스트용 managers.csv는 `uploaded/managers.csv`에 두고, 끝나면 지운다(gitignore라 커밋 안 됨). 형식: `store_code,store_name,channel,manager`.
- Playwright + Chromium은 사전 설치됨(`require('playwright')`, `chromium.launch()`). 스크린샷은 **스크래치패드**에 저장(저장소 작업폴더에 임시파일 남기지 말 것 — 경로 변수 실수로 `undefined/`가 생기면 삭제).
- `cdn.jsdelivr.net`(폰트)은 프록시 차단 → 테스트 콘솔 에러에 떠도 **무해**, 무시.

## 아키텍처
- **대시보드 엔진**(`public/index.html` 상단 인라인): `dash.calc(id,{inputs,fn})`로 파생 데이터, `dash.draw(name,fn)`로 DOM 렌더. `run()`은 데이터 로드·`setParams`에서만 돈다. 숨김(`[hidden]`) 요소는 안 그린다. 필터는 `유통 형태(type)`·`매장(store)` 파라미터.
- **탭 재구성**(런타임): `public/nav.js`가 원본 탭을 상위 탭으로 **병합**(추천/매출 추이/당월 매출 현황/상품 분석/마일리지/매장 관리/경쟁 브랜드 동향)하고 접이식(`<details>`)으로 만든다. `public/now.js`는 **당월 매출 현황** 탭을 요약/흐름/매장·유통/고객 그룹으로 접이식 정리. 새 섹션을 그룹에 넣으려면 `now.js`/`nav.js`의 GROUPS에 섹션 id 추가.
  - 스크립트 순서: `voice.js` → `qhistory.js` → `now.js` → `nav.js`(모두 defer, 즉시 마운트). tab-weak에 붙인 섹션은 nav.js가 매장 관리로 옮긴다.
- **FJ 헬퍼**(`window.FJ`): `won/wonShort/pct/signed/tone/int`, `sameDateLY/sameDayLY`(전년 같은 날짜/요일=364일 전), `lyPick`, `retailer`(유통사 분류), `groupTbody`(유통형태별 소계 행), `td/dayCell/barCell`, `li`(인사이트 리스트), `hbars/bars`. 추가하면 `return {...}` export에 등록.
- **주요 데이터 소스**: `store_daily`(일별 매장 순매출: date,store_code,type,sales,net,tag,qty,receipts…), `ly_store_daily`(작년), 집계 calc(`kpi,yoy,retailer_mix,stores,stores_ly,members,weekday,cat_items,forecast,monthly` 등).
- **마일리지**(`public/mileage.js`, 상단 `마일리지` 탭 `tab-mile`. 당월·월간·연간 전환, 매장 신호등): 판매정보현황의 `적립마일리지·사용마일리지` 열. `mileage_daily`(매장·일자), `month_mileage`(월·매장), `mileage_customer`(고객번호별), `mileage_alerts`(이상 감지, 기준은 `aggregate.js`의 `MILE_RULE`). 달이 바뀌면 `month_mileage*`에 쌓이고, 고객번호가 있는 두 파일은 올해와 작년만 남긴다. 구매와 맞지 않는 고객(`gapBlock`)은 화면에서 계산: 가입한 달부터 자료가 다 있으면 판정, 빠진 달이 있으면 '지난달 자료 필요'. 행사로 따로 준 것으로 보이는 마일리지는 `aggregate.js`의 `MILE_GRANTS`(기간·최소 구매·금액) → 고객 표의 `grant` 열로 빼고 판정. 여러 사람이 쓰는 것으로 보이는 번호는 고객 표의 `shoes`·`wear`(옷: 윗옷 T·바지/치마 B)·`buys`·`days` 열로 화면에서 계산(`SHARE`). 남녀 섞임은 95%가 해당해 기준으로 쓰지 않는다. 신발 사이즈는 엑셀 규격 그대로 표시(20W, 발볼은 구분하지 않음). 사이즈로 환산하지 않는다. 계속 걸리는 번호는 최근 12개월 점검 결과에서 걸린 달 수로 화면에서 계산(`REPEAT`). 매장 확인 멘트는 `MENT`(유형별 사실·질문·참고). '부정'이라는 말을 쓰지 않고, 복사만 하고 보내지는 않는다. 판매 엑셀에 다른 브랜드(타이틀리스트)가 섞여 있으면 `readRows`가 FJ만 읽는다. **고객번호가 있으므로 `dataDir`에만 두고 커밋·매장 공유 링크·외부 전송 금지.**
- **매장 진단**(`public/diagnose.js`, 필터 옆 `매장 진단` 단추와 현장 점검·부진 매장 표의 `진단` 단추): 팝업에서 매장·달을 고르면 작년 같은 날짜와 비교해 증감을 구매 건수·한 건당 금액·반품률·대량 판매로 나누고(합이 전체 증감과 같아야 함) 확인할 일을 3개까지 보여 준다. AI·외부 전송 없음. 비슷한 매장 = 같은 유통 형태에서 작년에도 영업한 매장. 담당자 필터가 비교 대상을 줄이지 않게 `dash.data` 원자료를 쓴다. 이번 달이 7일 미만이면 지난달을 먼저 연다. 골프화는 ERP 아이템 이름이 맞지 않아 묶음으로만 본다. 대량 판매 기준(`BULK`)은 `dailySummary.js`와 같아야 한다.
- **차트로 보기**(`public/viz.js`, 당월 매출 현황 맨 위 묶음 `viz-sec`, `now.js`보다 먼저 실행): 게이지(월 목표, 목표가 없는 달은 작년 같은 달)·워터폴(작년 같은 날짜까지 → 올해)·도넛·퍼널(구매 → 회원 구매 → 신규 가입, 방문자 자료 없음)·누적 막대(12개월)·히트맵(월×요일 하루 평균)과 KPI 카드 스파크라인. 유통 형태나 매장을 고르면 구성은 상품 카테고리로 바뀐다. 색은 이름마다 고정. 같은 파일에 매출 추이 연간의 목표 게이지·워터폴(`viz_year`), 담당자별 목표 달성률(`viz_mgr`), 점검·부진 매장 이름 아래 30일 흐름(`FJTrend`)도 있다.
- **마감 예상**(`public/forecast.js`, 브라우저와 서버가 같은 파일을 씀): 이번 달 실적 + 남은 날마다 작년 같은 요일 매출 × 최근 4주 추세(매장 추세와 전체 추세를 반반). 전체·유통·담당자 예상은 매장 예상의 합. 대시보드·매장 링크·아침 리포트가 함께 쓰니 따로 만들지 않는다. 연간 예상은 4월 전까지 최근 90일 비율을 쓴다.
- **목표**: `store_month_target.csv`(매장별 2027년 월 목표). 대시보드 `목표 대비`도 이 파일에서 계산한다. 2028년에는 새 목표 파일이 필요하다.
- **해가 바뀔 때**(`server.js`의 `servedTable`): `ly_*` 파일에 지난해 기록을 이어 붙여 읽는다. 아이템별 작년 하루 자료(`ly_gender_item_daily`)는 작년 파일 → `hist_gender_item_daily`(달이 바뀔 때와 `지난달 자료 채우기`에 올린 엑셀에서 쌓임) → 월 합계에서 추정(`est=1`, 매장 링크에서는 쓰지 않음) 순서로 쓴다. 골프화 등의 임시 ERP 이름은 `ERP_NAME`으로 지금 이름에 맞춘다. 월별 표의 누계는 올해 달만 더한다.
- **기준 달(지난달 다시 보기)**: 맨 위 `기준 달`에서 지난달을 고르면 주소에 `?m=YYYY-MM`이 붙고 대시보드 전체가 그 달 기준으로 바뀐다. `pastMonth.js`가 월별 기록에서 그 달의 `store_daily` 등을 다시 만들고(파일은 고치지 않음), 화면 쪽은 `public/past.js`와 `dash.asOf`. 2026년 12개월 모두 원본 엑셀과 금액이 같은 것을 확인. 기준 달과 상관없이 지금 자료가 필요하면 `dash.data('now_store_daily')`처럼 `now_`를 붙인다(마일리지 탭·매장 답변). 새 API를 부를 때는 `dash.url()`로 감싼다. 회원·아이템의 하루 자료(`hist_member_daily`, `hist_gender_item_daily`)와 시간대(`month_hour`)는 달이 바뀔 때와 `지난달 자료 채우기`에서 쌓이고, 없는 달은 한 달 합계(`est=1`)만 주어 주별·시간대 화면을 뺀다. 재고·로테이션은 지난달 자료가 없어 숨긴다. 지난달은 다 끝난 달로 보고 예상을 계산하지 않는다.
- **색 팔레트**: 카테고리 `--c1/--c2/--c3`(라이트/다크 각각 검증 통과값), 상태색 `--color-ok`(초록)/`--color-bad`(빨강). 차트는 `dash.colors` 사용. 다크/라이트 토큰은 `--color-*`.
- **합계·소계 줄 색**: 표의 줄에 `fj-total`/`fj-subrow`(소계), `fj-grand`(전체 합계), `fj-low`·`fj-group`(유통사 소계), `fj-type`·`fj-mid`(유통 형태·카테고리 묶음) 클래스를 붙이면 파란색 3단계(`--tot-1`~`--tot-3`)가 적용된다. 새 표의 합계 줄에도 같은 클래스를 쓴다.
- **옆으로 미는 표**: 여러 칸을 합친 소계 줄의 글자는 `FJ.stick()`으로 감싸 왼쪽에 고정한다. `.fj-tablewrap` 안의 표는 열에 맞춰 멈추므로(스크롤 핸들러가 `--endpad`를 계산) 고정 칸이 숫자 앞자리를 가리지 않는다. 기간은 `FJ.range()`(하루면 날짜 한 번), 주차 색은 `FJ.weekColor()`, 화면에는 '가두점' 대신 '대리점'으로 쓴다.
- **잘못된 수량**: 2025-12-31과 2026-01-02 대구점 엑셀의 수량 칸에 상품 번호가 들어가 있다. 읽을 때 `realQty`(`server.js`, `public/index.html`)로 바로잡고, 새 엑셀은 `aggregate.js`가 0개로 본다.
- **정적 파일 gzip**: `server.js` 정적 서빙에서 CSV·JSON·JS를 gzip(메모리 캐시). 큰 CSV 전송량 절감.
- **매장 링크 지난 실적**: `/s/<code>/<sig>?m=YYYY-MM`. 맨 위 `실적 기간`에서 고르면 `pastMonth.js`로 그 달 자료를 다시 만들어 보여 준다(그 매장이 판 달만). 오늘의 질문·매장 업무 단추·확인해 볼 상품·연속 안내창은 뺀다. 월별 추이는 그해와 작년의 1~12월 실제 기록, 일별 차트는 말일까지 작년 같은 요일 선.
- **매장 링크 목표 카드**: 첫 문장(작년 대비) 바로 아래에 둔다(`targetSec`, `headline` 안에서 부름). 월 목표와 달성률이 가장 크고, 나머지 지표는 그 아래.
- **매장 공유 링크**: `storeReport.js`가 `/s/<code>/<sig>`(HMAC) 페이지와 `오늘의 질문` 피드백(`feedback.jsonl`, `/api/feedback`)을 담당. 행사·프로모션 입력 칸은 뺐다(예전 답변은 `feedback.jsonl`에 남아 있음). 마일리지 신호등은 `mileageLight.js`가 달마다 색과 건수만 계산해 첫 화면(이번 달)과 한 줄짜리 월별 현황(연도 버튼)에 보여 준다(고객번호·걸린 이유는 넣지 않음). 기준은 `public/mileage.js`의 `POINT`·`lights`와 같아야 하니 함께 고친다.

## UI 규칙
- 한국어 UI. 숫자는 `tabular-nums`·우측정렬. 다크/라이트 모두 확인.
- 좁은 화면(≤560px)은 표 대신 카드형으로(예: `qhistory.js`). 한글은 `word-break:keep-all`로 단어 단위 줄바꿈.
- 접이식 그룹: 접힌 본문에 `hidden` → 펼칠 때 `hidden` 제거 + `dash.draw()` 재그리기(차트 폭 확보).

## 변경 후 체크리스트
1. `node --check <file>` / `node -c server.js`로 문법 확인.
2. 로컬 서버 + Playwright로 **실제 렌더·다크모드·콘솔 에러(0)** 확인, 스크린샷은 스크래치패드.
3. 변경 범위 `git --no-pager diff --stat`로 의도치 않은 파일 없는지.
4. `git push origin main`로 배포. 사용자가 배포본에서 확인.
