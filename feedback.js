// 매장 현장 목소리: 매장 공유 링크에서 매장이 남긴 의견을 저장하고, 본사가 확인·답변합니다.
// 저장 위치: 저장 공간(dataDir)/feedback.jsonl — 저장소(GitHub)에는 두지 않습니다.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CATS = ['상품·재고', '고객 반응', '경쟁 브랜드', '행사·판촉', '인력·운영', '매장 환경', '기타'];
const STATUS = { new: '새 글', seen: '확인', done: '조치 완료' };
const file = (dir) => path.join(dir, 'feedback.jsonl');

function readAll(dir) {
  try {
    return fs.readFileSync(file(dir), 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}
function writeAll(dir, list) {
  fs.mkdirSync(dir, { recursive: true });
  const t = file(dir) + '.tmp';
  fs.writeFileSync(t, list.map((x) => JSON.stringify(x)).join('\n') + (list.length ? '\n' : ''));
  fs.renameSync(t, file(dir));
}
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, n);

const QKEYS = ['day', 'visit', 'lost', 'wkend', 'wvisit', 'plan', 'hope', 'risk', 'conv', 'ret1', 'item', 'shoe', 'focus', 'focusChk', 'week', 'itemDown', 'itemUp', 'miss', 'ret', 'comp', 'any', 'theme', 'fu',
  // 서술형 개편(월·화·수·목)
  'wkEffect', 'wkProduct', 'dayBest', 'dayLost', 'custReact', 'followUp', 'carryOver', 'wkPlan', 'promoGift', 'promoEtc',
  // 매출/현장 2문항 구조 + 별도 공유 체크형
  'wkSales', 'daySales', 'compBrand', 'promo'];
function add(dir, { store_code, store, category, message, name, qkey, qdate, question, choice, ref }) {
  const text = clean(message, 1000), ch = clean(choice, 40);
  const isQ = QKEYS.includes(qkey) && /^\d{4}-\d{2}-\d{2}$/.test(qdate || '');
  if (!text && !(isQ && ch)) throw new Error('내용을 적어 주세요.');
  // 같은 질문(같은 날짜)을 다시 내면 '수정'으로 처리: 기존 답변을 지우고 새로 등록
  if (isQ && qkey !== 'promo') {
    const all = readAll(dir), same = (x) => x.store_code === store_code && x.qkey === qkey && x.qdate === qdate;
    if (all.some(same)) writeAll(dir, all.filter((x) => !same(x)));
  }
  const msg = isQ ? [ch, text].filter(Boolean).join(' · ') : text;
  const item = { id: crypto.randomBytes(6).toString('hex'), at: new Date().toISOString(), store_code, store, category: CATS.includes(category) ? category : '기타', message: msg, name: clean(name, 30), status: 'new', reply: '', reply_at: '',
    ...(isQ ? { qkey, qdate, question: clean(question, 300), choice: ch, text, ...(qkey === 'fu' && /^[a-f0-9]{12}$/.test(ref || '') ? { ref } : {}) } : {}) };
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(file(dir), JSON.stringify(item) + '\n');
  return item;
}
function update(dir, id, { status, reply }) {
  const list = readAll(dir), it = list.find((x) => x.id === id);
  if (!it) return null;
  if (status && STATUS[status]) it.status = status;
  if (reply !== undefined) { it.reply = clean(reply, 1000); it.reply_at = it.reply ? new Date().toISOString() : ''; if (it.reply && it.status === 'new') it.status = 'seen'; }
  writeAll(dir, list);
  return it;
}

// 요청 본문 읽기 (작은 폼·JSON만)
function readBody(req, max = 8192) {
  return new Promise((resolve, reject) => {
    let b = '';
    req.on('data', (c) => { b += c; if (b.length > max) { reject(new Error('too large')); req.destroy(); } });
    req.on('end', () => resolve(b));
    req.on('error', reject);
  });
}

// 같은 주소에서 너무 많이 보내지 않게 (1시간에 20건)
const hits = new Map();
function allowed(ip) {
  const now = Date.now(), v = (hits.get(ip) || []).filter((t) => now - t < 3600e3);
  if (v.length >= 20) { hits.set(ip, v); return false; }
  v.push(now); hits.set(ip, v); return true;
}

function remove(dir, id) {
  const list = readAll(dir), n = list.length, left = list.filter((x) => x.id !== id);
  if (left.length === n) return false;
  writeAll(dir, left); return true;
}

// 자동 보관: days일 지난 피드백을 월별 아카이브(archive/feedback-YYYY-MM.jsonl)로 옮기고 활성 파일은 가볍게 유지
function archiveOld(dir, days = 90) {
  let all; try { all = readAll(dir); } catch { return { archived: 0 }; }
  if (!all.length) return { archived: 0 };
  const cutoff = Date.now() - days * 864e5, keep = [], old = [];
  for (const x of all) { const t = Date.parse(x.at || '') || 0; (t && t < cutoff ? old : keep).push(x); }
  if (!old.length) return { archived: 0 };
  const adir = path.join(dir, 'archive'); fs.mkdirSync(adir, { recursive: true });
  const byMonth = new Map();
  for (const x of old) { const mo = /^\d{4}-\d{2}/.test(x.at || '') ? x.at.slice(0, 7) : 'unknown'; (byMonth.get(mo) || byMonth.set(mo, []).get(mo)).push(x); }
  for (const [mo, items] of byMonth) fs.appendFileSync(path.join(adir, `feedback-${mo}.jsonl`), items.map((x) => JSON.stringify(x)).join('\n') + '\n');
  writeAll(dir, keep);
  return { archived: old.length, kept: keep.length, months: [...byMonth.keys()] };
}
// 활성 + 아카이브 전체를 합쳐 반환(백업/내보내기용, id 중복 제거, 시간순)
function exportAll(dir) {
  const read1 = (p) => { try { return fs.readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };
  let arch = []; try { arch = fs.readdirSync(path.join(dir, 'archive')).filter((f) => /^feedback-.*\.jsonl$/.test(f)).flatMap((f) => read1(path.join(dir, 'archive', f))); } catch {}
  const all = readAll(dir).concat(arch), seen = new Set();
  return all.filter((x) => (x.id && !seen.has(x.id) ? (seen.add(x.id), true) : !x.id)).sort((a, b) => (a.at || '').localeCompare(b.at || ''));
}

module.exports = { CATS, STATUS, readAll, add, update, remove, readBody, allowed, archiveOld, exportAll };
