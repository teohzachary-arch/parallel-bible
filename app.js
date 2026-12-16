{
const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const S = Object.assign({ left: 'kjv', right: 'web', book: 'GEN', ch: 1, fs: 19 }, store.get('pb.prefs', {}));
S.esvPart = 0;
let IDX = null, CUR = null, SEL = 0, WSEL = null, wselTimer = 0;
const cache = new Map();
const ESV = { id: 'esv', code: 'ESV', name: 'English Standard Version (online)' };
const TOOLS = ['h1', 'h2', 'h3', 'h4', 'u', 'b'];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function save() { store.set('pb.prefs', { left: S.left, right: S.right, book: S.book, ch: S.ch, fs: S.fs }); }

async function getJSON(url) {
  if (cache.has(url)) return cache.get(url);
  const p = fetch(url).then(r => { if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); });
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  return p;
}
const bookFile = (tr, id) => getJSON(`data/${tr}/${id}.json`);
const bookInfo = id => IDX.books.find(b => b.id === id);
const trName = id => IDX.translations.find(t => t.id === id);

function toast(msg) {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, 4200);
}

/* ---------- saving: IndexedDB, with an in-memory copy ---------- */
const ANN = new Map();
const DB = { db: null, asked: false };
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('parallel-bible', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('ann', { keyPath: 'k' });
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.onblocked = () => rej(new Error('blocked'));
  });
}
function idbRun(mode, fn) {
  return new Promise((res, rej) => {
    const t = DB.db.transaction('ann', mode); const req = fn(t.objectStore('ann'));
    t.oncomplete = () => res(req && req.result); t.onerror = t.onabort = () => rej(t.error);
  });
}
async function dbInit() {
  try { DB.db = await idbOpen(); (await idbRun('readonly', s => s.getAll())).forEach(r => ANN.set(r.k, r)); }
  catch { DB.db = null; toast('Notes and marks can’t be saved in this browser mode. They’ll last until you close the page.'); }
}
const isEmpty = r => r.k[0] === 'v' ? !(r.marks && (r.marks.h || r.marks.u || r.marks.b)) && !(r.note && r.note.trim()) : !(r.spans && r.spans.length);
async function persistOnce() {
  if (DB.asked || !navigator.storage || !navigator.storage.persist) return;
  DB.asked = true;
  try { if (!(await navigator.storage.persisted())) await navigator.storage.persist(); } catch {}
}
async function saveRec(r) {
  r.at = Date.now();
  const del = isEmpty(r);
  if (del) ANN.delete(r.k); else ANN.set(r.k, r);
  if (!DB.db) return;
  persistOnce();
  try { await idbRun('readwrite', s => del ? s.delete(r.k) : s.put(r)); }
  catch { toast('That change couldn’t be saved. Try again, or export a backup.'); }
}
const vkey = n => `v|${S.book}.${S.ch}.${n}`;
const wkey = (tr, n) => `w|${tr}|${S.book}.${S.ch}.${n}`;

/* ---------- verse text with italics and word marks ---------- */
function parse(raw) {
  let plain = '', s = -1; const it = [];
  for (const c of raw) {
    if (c === '{') s = plain.length;
    else if (c === '}') { if (s >= 0) it.push({ s, e: plain.length, m: 'it' }); s = -1; }
    else plain += c;
  }
  return { plain, it };
}
function verseHTML(raw, spans) {
  const { plain, it } = parse(raw);
  const all = it.concat(spans || []);
  const cuts = new Set([0, plain.length]);
  for (const x of all) { cuts.add(Math.min(plain.length, x.s)); cuts.add(Math.min(plain.length, x.e)); }
  const pts = [...cuts].sort((a, b) => a - b);
  let out = '';
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], b = pts[i + 1];
    const cls = all.filter(x => x.s <= a && x.e >= b).map(x => x.m === 'it' ? 'it' : 'w' + x.m);
    const t = esc(plain.slice(a, b));
    out += cls.length ? `<span class="${cls.join(' ')}">${t}</span>` : t;
  }
  return out;
}
function cell(tr, ch, n) {
  const v = ch && ch.v ? ch.v[n - 1] : undefined;
  const num = `<span class="vn">${n}</span>`;
  if (ch && ch.blank) return '';
  if (v === '~') return num + '<span class="gap">In the other part of this chapter</span>';
  if (v && v[0] === '@') return num + `<span class="gap">Joined with verse ${esc(v.slice(1))} in this translation</span>`;
  if (!v) return num + '<span class="gap">Not in this translation at this verse number</span>';
  const w = ANN.get(wkey(tr, n));
  return num + `<span class="t" data-t="${tr}" data-v="${n}">${verseHTML(v, w && w.spans)}</span>`;
}
function rowHTML(n) {
  const r = ANN.get(vkey(n)), m = (r && r.marks) || {};
  const cls = ['row'];
  if (m.h) cls.push('vh' + m.h); if (m.u) cls.push('vu'); if (m.b) cls.push('vb'); if (SEL === n) cls.push('sel');
  const note = r && r.note && r.note.trim() ? `<div class="nt">${esc(r.note)}</div>` : '';
  return `<div class="${cls.join(' ')}" id="v${n}" data-v="${n}"><div class="note">${note}</div><div class="tx" lang="en">${cell(CUR.l.tr, CUR.l.ch, n)}</div><div class="tx" lang="en">${cell(CUR.r.tr, CUR.r.ch, n)}</div><div class="ink"></div></div>`;
}
function paintRow(n) {
  const el = document.getElementById('v' + n);
  if (el && !el.querySelector('textarea')) el.outerHTML = rowHTML(n);
}

/* ---------- ESV, online only, through the ESV API ---------- */
const esvCache = new Map(), esvPending = new Map();
function esvRemember(ck, book, cnt, lim, data) {
  esvCache.set(ck, { book, cnt, data });
  const sum = f => [...esvCache.values()].filter(f).reduce((a, x) => a + x.cnt, 0);
  for (const [k, x] of [...esvCache]) if (k !== ck && x.book === book && sum(y => y.book === book) > lim) esvCache.delete(k);
  for (const [k] of [...esvCache]) if (k !== ck && sum(() => true) > 500) esvCache.delete(k);
}
function esvClean(s) {
  return s.replace(/\r/g, '').replace(/\(ESV\)\s*$/, '').split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n');
}
async function esvChapter(book, ch, part) {
  const key = store.get('pb.esv', '');
  if (!key) return { blank: true, v: [], msg: 'Add your ESV API key in Settings to read the ESV here.', act: 'settings' };
  const kjv = await bookFile('kjv', book);
  const total = kjv.chapters.reduce((a, c) => a + c.v.length, 0);
  const lim = Math.min(500, Math.floor(total / 2));
  const n = kjv.chapters[ch - 1].v.length;
  const parts = Math.ceil(n / lim); part = Math.min(part, parts - 1);
  const a = part * lim + 1, b = Math.min(n, (part + 1) * lim);
  const ck = `${book}.${ch}.${part}`;
  if (esvCache.has(ck)) { const x = esvCache.get(ck); esvCache.delete(ck); esvCache.set(ck, x); return x.data; }
  if (esvPending.has(ck)) return esvPending.get(ck);
  if (!navigator.onLine) return { blank: true, v: [], msg: 'The ESV needs an internet connection. It isn’t kept for offline reading.' };
  const bn = IDX.books.findIndex(x => x.id === book) + 1;
  const vid = v => String(bn).padStart(2, '0') + String(ch).padStart(3, '0') + String(v).padStart(3, '0');
  const q = parts === 1 ? `${bookInfo(book).name} ${ch}` : `${vid(a)}-${vid(b)}`;
  const p = new URLSearchParams({ q, 'include-passage-references': 'false', 'include-verse-numbers': 'true', 'include-first-verse-numbers': 'true', 'include-footnotes': 'false', 'include-footnote-body': 'false', 'include-headings': 'false', 'include-short-copyright': 'false', 'include-copyright': 'false', 'include-passage-horizontal-lines': 'false', 'include-heading-horizontal-lines': 'false', 'include-selahs': 'true', 'indent-paragraphs': '0', 'indent-poetry': 'false', 'indent-declares': '0', 'indent-psalm-doxology': '0', 'line-length': '0' });
  const job = (async () => {
    let res;
    try { res = await fetch('https://api.esv.org/v3/passage/text/?' + p, { headers: { Authorization: 'Token ' + key } }); }
    catch { return { blank: true, v: [], msg: 'The ESV couldn’t be reached. Check your connection and try again.' }; }
    if (res.status === 401 || res.status === 403) return { blank: true, v: [], msg: 'The ESV key wasn’t accepted. Check it in Settings.', act: 'settings' };
    if (res.status === 429) return { blank: true, v: [], msg: 'The ESV has had too many requests for now. Try again in a minute.' };
    if (!res.ok) return { blank: true, v: [], msg: 'The ESV couldn’t be loaded just now. Try again later.' };
    const j = await res.json();
    const segs = (j.passages || []).join('\n').split(/\[(\d+)\]/);
    const v = [], h = {};
    for (let i = 1; i < segs.length; i += 2) v[+segs[i] - 1] = esvClean(segs[i + 1] || '');
    const first = segs.length > 1 ? +segs[1] : 0, pre = esvClean(segs[0] || '');
    if (pre && first) h[first] = pre.replace(/\n/g, ' ');
    const len = Math.max(n, v.length);
    for (let i = 0; i < len; i++) if (v[i] === undefined) v[i] = (i + 1 < a || i + 1 > b) ? '~' : null;
    const data = { v, h, parts: parts > 1 ? { part, parts, a, b, lim } : null };
    esvRemember(ck, book, b - a + 1, lim, data);
    return data;
  })();
  esvPending.set(ck, job);
  try { return await job; } finally { esvPending.delete(ck); }
}
async function getChapter(tr, book, ch) {
  if (tr === 'esv') return esvChapter(book, ch, S.esvPart);
  const d = await bookFile(tr, book);
  return d.chapters[ch - 1] || { v: [] };
}

/* ---------- reading view ---------- */
async function render(scroll = true) {
  const b = bookInfo(S.book);
  $('#tBook').textContent = b.name;
  $('#tCh').textContent = S.ch;
  $('#tSub').textContent = `${trName(S.left).code} · ${trName(S.right).code}`;
  document.title = `${b.name} ${S.ch} · Parallel Bible`;
  $('#prev').disabled = S.book === IDX.books[0].id && S.ch === 1;
  const last = IDX.books[IDX.books.length - 1];
  $('#next').disabled = S.book === last.id && S.ch === last.chapters;
  $('#err').hidden = true;
  const key = `${S.book}.${S.ch}.${S.left}.${S.right}.${S.esvPart}`;
  render.key = key;
  let L, R;
  try { [L, R] = await Promise.all([getChapter(S.left, S.book, S.ch), getChapter(S.right, S.book, S.ch)]); }
  catch { $('#err').textContent = 'This chapter could not be loaded. Check your connection and try again.'; $('#err').hidden = false; return; }
  if (render.key !== key) return;
  CUR = { l: { tr: S.left, ch: L }, r: { tr: S.right, ch: R } };
  const n = Math.max(L.v.length, R.v.length);
  const hl = L.h || {}, hr = R.h || {};
  const msg = c => c.msg ? `${esc(c.msg)}${c.act ? ' <button class="lnk" data-act="settings">Open Settings</button>' : ''}` : '';
  const out = [];
  if (L.msg || R.msg) out.push(`<div class="hrow msgrow"><div class="note"></div><div class="tx">${msg(L)}</div><div class="tx">${msg(R)}</div><div class="ink"></div></div>`);
  for (let i = 1; i <= n; i++) {
    if (hl[i] || hr[i]) out.push(`<div class="hrow"><div class="note"></div><div class="tx">${hl[i] ? esc(hl[i]) : ''}</div><div class="tx">${hr[i] ? esc(hr[i]) : ''}</div><div class="ink"></div></div>`);
    out.push(rowHTML(i));
  }
  const pt = (L.parts || R.parts);
  if (pt) {
    const o = pt.part === 0 ? 1 : 0, a = o * pt.lim + 1, z = Math.min(n, (o + 1) * pt.lim);
    out.push(`<div class="hrow msgrow"><div class="note"></div><div class="tx wide">The ESV can show at most half of ${esc(b.name)} at a time. <button class="lnk" data-act="esvpart" data-p="${o}">Show verses ${a}–${z}</button></div><div class="ink"></div></div>`);
  }
  if (S.left === 'esv' || S.right === 'esv') out.push('<p class="esvc">Scripture quotations marked “ESV” are from the ESV® Bible (The Holy Bible, English Standard Version®), © 2001 by Crossway, a publishing ministry of Good News Publishers. Used by permission. All rights reserved. <a href="https://www.esv.org" target="_blank" rel="noopener">www.esv.org</a></p>');
  $('#rows').innerHTML = out.join('');
  if (SEL > n) SEL = 0;
  updateBar();
  if (scroll) window.scrollTo(0, 0);
  const bi = IDX.books.findIndex(x => x.id === S.book);
  if (S.ch === b.chapters && IDX.books[bi + 1]) for (const tr of new Set([S.left, S.right, 'kjv'])) if (tr !== 'esv') bookFile(tr, IDX.books[bi + 1].id).catch(() => {});
}

function go(book, ch, push = true) {
  S.book = book; S.ch = ch; S.esvPart = 0; SEL = 0; WSEL = null; save();
  const h = `#${book.toLowerCase()}-${ch}`;
  if (push && location.hash !== h) { try { history.replaceState(null, '', h); } catch { location.hash = h; } }
  render();
}
function step(d) {
  const i = IDX.books.findIndex(b => b.id === S.book), b = IDX.books[i];
  if (d > 0) { if (S.ch < b.chapters) go(S.book, S.ch + 1); else if (IDX.books[i + 1]) go(IDX.books[i + 1].id, 1); }
  else { if (S.ch > 1) go(S.book, S.ch - 1); else if (IDX.books[i - 1]) go(IDX.books[i - 1].id, IDX.books[i - 1].chapters); }
}
function fromHash() {
  const m = /^#([0-9a-z]{3})-(\d+)$/.exec(location.hash.toLowerCase());
  if (!m) return false;
  const b = bookInfo(m[1].toUpperCase()); const c = +m[2];
  if (!b || c < 1 || c > b.chapters) return false;
  S.book = b.id; S.ch = c; S.esvPart = 0; SEL = 0; return true;
}
function setFs(d) {
  S.fs = Math.min(30, Math.max(15, S.fs + d));
  document.documentElement.style.setProperty('--fs', S.fs + 'px');
  $('#aMinus').disabled = S.fs <= 15; $('#aPlus').disabled = S.fs >= 30;
  save();
}

/* ---------- selecting verses and words ---------- */
function selectVerse(n) {
  const old = SEL && document.getElementById('v' + SEL);
  if (old) old.classList.remove('sel');
  SEL = n;
  const el = n && document.getElementById('v' + n);
  if (el) el.classList.add('sel');
  updateBar();
}
function readSel() {
  const sel = getSelection();
  if (!sel.rangeCount || sel.isCollapsed) return null;
  const rg = sel.getRangeAt(0);
  if (!$('#rows').contains(rg.commonAncestorContainer)) return null;
  const out = [];
  for (const t of $('#rows').querySelectorAll('.t')) {
    if (!rg.intersectsNode(t)) continue;
    const off = (node, o) => { const r = document.createRange(); r.selectNodeContents(t); r.setEnd(node, o); return r.toString().length; };
    const txt = t.textContent;
    let s = t.contains(rg.startContainer) ? off(rg.startContainer, rg.startOffset) : 0;
    let e = t.contains(rg.endContainer) ? off(rg.endContainer, rg.endOffset) : txt.length;
    while (s < e && /\s/.test(txt[s])) s++;
    while (e > s && /\s/.test(txt[e - 1])) e--;
    if (e > s) out.push({ tr: t.dataset.t, v: +t.dataset.v, s, e });
  }
  return out.length ? out : null;
}
function onSelChange() {
  const p = readSel();
  clearTimeout(wselTimer);
  if (p) { WSEL = p; updateBar(); }
  else if (WSEL) wselTimer = setTimeout(() => { WSEL = null; updateBar(); }, 800);
}

/* span maths: spans are {s, e, m} with m in h1-h4, u, b */
function covered(spans, s, e, m) {
  let p = s;
  for (const x of spans.filter(x => x.m === m).sort((a, b) => a.s - b.s)) { if (x.s > p) break; if (x.e > p) p = x.e; if (p >= e) break; }
  return p >= e;
}
function cut(spans, s, e, pred) {
  const out = [];
  for (const x of spans) {
    if (!pred(x.m) || x.e <= s || x.s >= e) { out.push(x); continue; }
    if (x.s < s) out.push({ s: x.s, e: s, m: x.m });
    if (x.e > e) out.push({ s: e, e: x.e, m: x.m });
  }
  return out;
}
function merge(spans) {
  const out = [];
  for (const m of new Set(spans.map(x => x.m))) {
    let cur = null;
    for (const x of spans.filter(x => x.m === m).sort((a, b) => a.s - b.s)) {
      if (cur && x.s <= cur.e) cur.e = Math.max(cur.e, x.e); else { cur = { s: x.s, e: x.e, m }; out.push(cur); }
    }
  }
  return out;
}
function wordState(parts, tool) {
  return parts.every(p => { const r = ANN.get(wkey(p.tr, p.v)); return covered(r ? r.spans : [], p.s, p.e, tool); });
}
function applyWords(parts, tool) {
  const remove = tool === 'clear' || wordState(parts, tool);
  for (const p of parts) {
    const k = wkey(p.tr, p.v), r = ANN.get(k) || { k, spans: [] };
    let sp = r.spans.slice();
    if (tool === 'clear') sp = cut(sp, p.s, p.e, () => true);
    else if (remove) sp = cut(sp, p.s, p.e, m => m === tool);
    else { sp = cut(sp, p.s, p.e, m => tool[0] === 'h' ? m[0] === 'h' : m === tool); sp.push({ s: p.s, e: p.e, m: tool }); sp = merge(sp); }
    saveRec({ k, spans: sp });
  }
  getSelection().removeAllRanges(); WSEL = null;
  new Set(parts.map(p => p.v)).forEach(paintRow);
}
function applyVerse(n, tool) {
  const k = vkey(n), r = ANN.get(k) || { k, marks: {}, note: '' };
  const m = Object.assign({}, r.marks);
  if (tool === 'clear') { delete m.h; delete m.u; delete m.b; }
  else if (tool[0] === 'h') m.h = m.h === +tool[1] ? 0 : +tool[1];
  else m[tool] = !m[tool];
  saveRec({ k, marks: m, note: r.note || '' });
  paintRow(n);
}

/* ---------- the mark-up bar ---------- */
function ref(v) { return `${bookInfo(S.book).name} ${S.ch}:${v}`; }
function updateBar() {
  const bar = $('#mark');
  if (!WSEL && !SEL) { bar.hidden = true; return; }
  bar.hidden = false;
  let state;
  if (WSEL) {
    const vs = [...new Set(WSEL.map(p => p.v))].sort((a, b) => a - b);
    $('#markLbl').textContent = `Words · ${S.ch}:${vs[0]}${vs.length > 1 ? '–' + vs[vs.length - 1] : ''}`;
    state = t => wordState(WSEL, t);
  } else {
    $('#markLbl').textContent = ref(SEL);
    const m = (ANN.get(vkey(SEL)) || {}).marks || {};
    state = t => t[0] === 'h' ? m.h === +t[1] : !!m[t];
  }
  for (const t of TOOLS) bar.querySelector(`[data-tool="${t}"]`).setAttribute('aria-pressed', state(t));
}

/* ---------- notes in the left margin ---------- */
function grow(ta) { ta.style.height = 'auto'; ta.style.height = Math.max(84, ta.scrollHeight + 2) + 'px'; }
function editNote(n) {
  selectVerse(n);
  const row = document.getElementById('v' + n); if (!row) return;
  const c = row.querySelector('.note');
  let ta = c.querySelector('textarea');
  if (ta) { ta.focus(); return; }
  const k = vkey(n), rec = ANN.get(k);
  c.innerHTML = `<textarea aria-label="Note for ${esc(ref(n))}" placeholder="Note for verse ${n}">${esc((rec && rec.note) || '')}</textarea>`;
  ta = c.firstChild; grow(ta); ta.focus();
  let tm = 0;
  const commit = () => {
    clearTimeout(tm);
    const r = ANN.get(k) || { k, marks: {}, note: '' };
    const note = ta.value.replace(/\s+$/, '');
    if ((r.note || '') !== note) saveRec({ k, marks: r.marks || {}, note });
  };
  ta.addEventListener('input', () => { grow(ta); clearTimeout(tm); tm = setTimeout(commit, 500); });
  ta.addEventListener('blur', () => { commit(); if (k === vkey(n)) { c.innerHTML = ''; paintRow(n); } });
}

/* ---------- settings, backup and restore ---------- */
const VALID_W = /^w\|[a-z]{3}\|[0-9A-Z]{3}\.\d{1,3}\.\d{1,3}$/, VALID_V = /^v\|[0-9A-Z]{3}\.\d{1,3}\.\d{1,3}$/;
function cleanRec(r) {
  if (!r || typeof r.k !== 'string') return null;
  const at = Number.isFinite(r.at) ? r.at : 0;
  if (VALID_V.test(r.k)) {
    const m = r.marks || {}, marks = {};
    if ([1, 2, 3, 4].includes(m.h)) marks.h = m.h; if (m.u === true) marks.u = true; if (m.b === true) marks.b = true;
    return { k: r.k, marks, note: typeof r.note === 'string' ? r.note.slice(0, 20000) : '', at };
  }
  if (VALID_W.test(r.k) && Array.isArray(r.spans)) {
    const spans = r.spans.filter(x => x && Number.isInteger(x.s) && Number.isInteger(x.e) && x.s >= 0 && x.e > x.s && TOOLS.includes(x.m)).map(x => ({ s: x.s, e: x.e, m: x.m }));
    return { k: r.k, spans, at };
  }
  return null;
}
async function exportAnn() {
  const name = `parallel-bible-backup-${new Date().toISOString().slice(0, 10)}.json`;
  const blob = new Blob([JSON.stringify({ app: 'parallel-bible', version: 1, exported: new Date().toISOString(), items: [...ANN.values()] })], { type: 'application/json' });
  try {
    const file = new File([blob], name, { type: 'application/json' });
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: name }); return; }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function importAnn(file) {
  let d;
  try { d = JSON.parse(await file.text()); } catch { d = null; }
  if (!d || d.app !== 'parallel-bible' || !Array.isArray(d.items)) { toast('That file isn’t a Parallel Bible backup.'); return; }
  let add = 0, upd = 0, skip = 0; const recs = [];
  for (const raw of d.items) {
    const r = cleanRec(raw); if (!r || isEmpty(r)) { skip++; continue; }
    const cur = ANN.get(r.k);
    if (cur && (cur.at || 0) >= r.at) { skip++; continue; }
    cur ? upd++ : add++; recs.push(r);
  }
  recs.forEach(r => ANN.set(r.k, r));
  if (DB.db && recs.length) { persistOnce(); try { await idbRun('readwrite', s => { recs.forEach(r => s.put(r)); }); } catch { toast('The backup couldn’t be saved. Try again.'); return; } }
  render(false);
  toast(`Backup loaded: ${add} new, ${upd} updated, ${skip} skipped because this device has the same or newer.`);
}
async function storageLine() {
  const n = ANN.size;
  if (!DB.db) return 'Saving isn’t available in this browser mode, so notes last only until you close the page.';
  let p = null; try { p = navigator.storage && navigator.storage.persisted ? await navigator.storage.persisted() : null; } catch {}
  const items = `${n} ${n === 1 ? 'note or mark' : 'notes and marks'} saved on this device.`;
  if (p) return items + ' The browser has agreed to keep them.';
  return items + ' Safari may clear website data you haven’t used for 7 days. Adding the app to your Home Screen avoids that, and a backup keeps a copy.';
}
async function openSettings() {
  $('#sheetTitle').textContent = 'Settings'; $('#back').hidden = true;
  const k = store.get('pb.esv', '');
  $('#sheetBody').innerHTML = `<div class="set">
    <h3>Saving</h3><p id="stSave" class="hint"></p>
    <div class="btns"><button class="btn" id="exp">Export backup</button><label class="btn">Import backup<input type="file" id="imp" accept="application/json,.json" class="sr"></label></div>
    <p class="hint">A backup holds your notes, highlights, underlines and bold marks in one JSON file. Importing adds what’s in the file and keeps anything newer on this device.</p>
    <h3>ESV (online)</h3>
    <label class="fld"><span>ESV API key</span><input id="esvKey" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="Paste your key" value="${esc(k)}"></label>
    <div class="btns"><button class="btn" id="esvSave">Save key</button><button class="btn" id="esvDel"${k ? '' : ' disabled'}>Remove key</button></div>
    <p class="hint">Crossway gives free keys for non-commercial use at <a href="https://api.esv.org/" target="_blank" rel="noopener">api.esv.org</a>. Your key stays in this browser on this device. ESV text needs an internet connection and isn’t kept for offline reading.</p>
  </div>`;
  $('#sheet').hidden = false;
  $('#stSave').textContent = await storageLine();
  $('#exp').addEventListener('click', exportAnn);
  $('#imp').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importAnn(f).then(async () => { const s = $('#stSave'); if (s) s.textContent = await storageLine(); }); });
  $('#esvSave').addEventListener('click', () => {
    const v = $('#esvKey').value.trim();
    if (!/^[A-Za-z0-9]{20,64}$/.test(v)) { toast('That doesn’t look like an ESV key. Copy it again from api.esv.org.'); return; }
    store.set('pb.esv', v); esvCache.clear(); $('#esvDel').disabled = false; toast('ESV key saved on this device.');
    if (S.left === 'esv' || S.right === 'esv') render(false);
  });
  $('#esvDel').addEventListener('click', () => {
    store.del('pb.esv'); esvCache.clear(); $('#esvKey').value = ''; $('#esvDel').disabled = true; toast('ESV key removed.');
    if (S.left === 'esv' || S.right === 'esv') render(false);
  });
}

/* ---------- book and chapter sheet ---------- */
function openSheet() { showBooks(); $('#sheet').hidden = false; $('#close').focus(); }
function closeSheet() { $('#sheet').hidden = true; $('#title').focus(); }
function showBooks() {
  $('#sheetTitle').textContent = 'Books'; $('#back').hidden = true;
  const btn = b => `<button data-b="${b.id}"${b.id === S.book ? ' aria-current="true"' : ''}>${esc(b.name)}</button>`;
  $('#sheetBody').innerHTML = `<h3>Old Testament</h3><div class="bgrid">${IDX.books.slice(0, 39).map(btn).join('')}</div><h3>New Testament</h3><div class="bgrid">${IDX.books.slice(39).map(btn).join('')}</div>`;
  const cur = $('#sheetBody [aria-current]'); if (cur) cur.scrollIntoView({ block: 'center' });
}
function showChapters(id) {
  const b = bookInfo(id);
  $('#sheetTitle').textContent = b.name; $('#back').hidden = false;
  $('#sheetBody').innerHTML = `<div class="cgrid">${Array.from({ length: b.chapters }, (_, i) => `<button data-c="${i + 1}" data-b="${id}"${id === S.book && i + 1 === S.ch ? ' aria-current="true"' : ''}>${i + 1}</button>`).join('')}</div>`;
  $('#sheetBody').scrollTop = 0;
  if (b.chapters === 1) { closeSheet(); go(id, 1); }
}
function fillSelect(sel, val) {
  sel.innerHTML = IDX.translations.map(t => `<option value="${t.id}"${t.id === val ? ' selected' : ''}>${esc(t.code)} · ${esc(t.name)}</option>`).join('');
}

async function init() {
  setFs(0);
  const top = $('.top');
  new ResizeObserver(() => document.documentElement.style.setProperty('--topH', top.offsetHeight + 'px')).observe(top);
  try { IDX = await getJSON('data/index.json'); }
  catch { $('#err').textContent = 'The Bible text could not be loaded. Check your connection and reload.'; $('#err').hidden = false; return; }
  IDX.translations.push(ESV);
  await dbInit();
  if (!bookInfo(S.book)) { S.book = 'GEN'; S.ch = 1; }
  if (!trName(S.left)) S.left = 'kjv';
  if (!trName(S.right)) S.right = 'web';
  fromHash();
  fillSelect($('#selL'), S.left); fillSelect($('#selR'), S.right);
  $('#selL').addEventListener('change', e => { S.left = e.target.value; S.esvPart = 0; save(); render(false); });
  $('#selR').addEventListener('change', e => { S.right = e.target.value; S.esvPart = 0; save(); render(false); });
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  $('#aMinus').addEventListener('click', () => setFs(-1));
  $('#aPlus').addEventListener('click', () => setFs(1));
  $('#title').addEventListener('click', openSheet);
  $('#books').addEventListener('click', openSheet);
  $('#more').addEventListener('click', openSettings);
  $('#close').addEventListener('click', closeSheet);
  $('#back').addEventListener('click', showBooks);
  $('#sheet').addEventListener('click', e => { if (e.target === e.currentTarget) closeSheet(); });
  $('#sheetBody').addEventListener('click', e => {
    const t = e.target.closest('button[data-b]'); if (!t) return;
    if (t.dataset.c) { closeSheet(); go(t.dataset.b, +t.dataset.c); } else showChapters(t.dataset.b);
  });
  $('#rows').addEventListener('click', e => {
    const act = e.target.closest('[data-act]');
    if (act) {
      if (act.dataset.act === 'settings') openSettings();
      else if (act.dataset.act === 'esvpart') { S.esvPart = +act.dataset.p; SEL = 0; render(); }
      return;
    }
    if (e.target.closest('textarea,a,button')) return;
    const row = e.target.closest('.row'); if (!row) return;
    if (!getSelection().isCollapsed || WSEL) return;
    const n = +row.dataset.v;
    if (e.target.closest('.note')) { editNote(n); return; }
    selectVerse(SEL === n ? 0 : n);
  });
  document.addEventListener('selectionchange', onSelChange);
  const bar = $('#mark');
  bar.addEventListener('pointerdown', e => { if (e.target.closest('button')) e.preventDefault(); });
  bar.addEventListener('mousedown', e => { if (e.target.closest('button')) e.preventDefault(); });
  bar.addEventListener('click', e => {
    const b = e.target.closest('button[data-tool]'); if (!b) return;
    const tool = b.dataset.tool;
    if (tool === 'close') { getSelection().removeAllRanges(); WSEL = null; selectVerse(0); return; }
    if (tool === 'note') { const v = WSEL ? WSEL[0].v : SEL; getSelection().removeAllRanges(); WSEL = null; if (v) editNote(v); return; }
    if (WSEL) applyWords(WSEL, tool); else if (SEL) applyVerse(SEL, tool);
    updateBar();
  });
  addEventListener('keydown', e => {
    if (!$('#sheet').hidden) { if (e.key === 'Escape') closeSheet(); return; }
    if (e.target.closest('select,input,textarea')) return;
    if (e.key === 'Escape') { selectVerse(0); return; }
    if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
  });
  addEventListener('hashchange', () => { if (fromHash()) { save(); render(); } });
  go(S.book, S.ch);
}
init();
}
