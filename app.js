{
const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
  del(k) { try { localStorage.removeItem(k); } catch {} }
};
const HAD_PREFS = (() => { try { return localStorage.getItem('pb.prefs') !== null; } catch { return false; } })();
const S = Object.assign({ left: 'kjv', right: 'web', book: 'GEN', ch: 1, fs: 19 }, store.get('pb.prefs', {}));
let IDX = null, CUR = null, SEL = 0, WSEL = null, wselTimer = 0;
const cache = new Map();
const TOOLS = ['h1', 'h2', 'h3', 'h4', 'u', 'b'];
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function save() { store.set('pb.prefs', { left: S.left, right: S.right, book: S.book, ch: S.ch, fs: S.fs }); }

const fetchJSON = url => fetch(url).then(r => { if (!r.ok) throw new Error(r.status + ' ' + url); return r.json(); });
async function getJSON(url) {
  if (cache.has(url)) { const p = cache.get(url); cache.delete(url); cache.set(url, p); return p; }
  const p = fetchJSON(url);
  cache.set(url, p);
  p.catch(() => cache.delete(url));
  for (const k of cache.keys()) { if (cache.size <= 16) break; if (k.startsWith('data/') && k !== 'data/index.json') cache.delete(k); }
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
const isEmpty = r => r.k[0] === 'i' ? !(r.s && r.s.length) : r.k[0] === 'n' ? !((r.title || '').trim() || (r.body || '').trim()) : r.k[0] === 't' ? !(r.body || '').trim() : r.k[0] === 'v' ? !(r.marks && (r.marks.h || r.marks.u || r.marks.b)) && !(r.note && r.note.trim()) : !(r.spans && r.spans.length);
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
const fmtDate = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const fmtWhen = t => `${fmtDate(t)}, ${new Date(t).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}`;
function stampHTML(r) {
  const c = r.nc || r.at; if (!c) return '';
  const e = r.ne && r.ne - c > 60000 ? ` · edited ${esc(fmtWhen(r.ne))}` : '';
  return `<div class="nts">${esc(fmtWhen(c))}${e}</div>`;
}
function rowHTML(n) {
  const r = ANN.get(vkey(n)), m = (r && r.marks) || {};
  const cls = ['row'];
  if (m.h) cls.push('vh' + m.h); if (m.u) cls.push('vu'); if (m.b) cls.push('vb'); if (SEL === n) cls.push('sel');
  const note = r && r.note && r.note.trim() ? `<div class="nt">${esc(r.note)}</div>${stampHTML(r)}` : '';
  return `<div class="${cls.join(' ')}" id="v${n}" data-v="${n}"><div class="note">${note}</div><div class="tx" lang="en">${cell(CUR.l.tr, CUR.l.ch, n)}</div><div class="tx" lang="en">${cell(CUR.r.tr, CUR.r.ch, n)}</div><div class="ink"></div></div>`;
}
function paintRow(n) {
  const el = document.getElementById('v' + n);
  if (el && !el.querySelector('textarea')) { el.outerHTML = rowHTML(n); inkLayout(); }
}

async function getChapter(tr, book, ch) {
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
  const key = `${S.book}.${S.ch}.${S.left}.${S.right}`;
  render.key = key;
  let L, R;
  try { [L, R] = await Promise.all([getChapter(S.left, S.book, S.ch), getChapter(S.right, S.book, S.ch)]); }
  catch { $('#err').textContent = 'This chapter could not be loaded. Check your connection and try again.'; $('#err').hidden = false; return; }
  if (render.key !== key) return;
  CUR = { l: { tr: S.left, ch: L }, r: { tr: S.right, ch: R } };
  const n = Math.max(L.v.length, R.v.length);
  const hl = L.h || {}, hr = R.h || {};
  const out = [];
  for (let i = 1; i <= n; i++) {
    if (hl[i] || hr[i]) out.push(`<div class="hrow"><div class="note"></div><div class="tx">${hl[i] ? esc(hl[i]) : ''}</div><div class="tx">${hr[i] ? esc(hr[i]) : ''}</div><div class="ink"></div></div>`);
    out.push(rowHTML(i));
  }
  $('#rows').innerHTML = out.join('') + '<svg id="inkLayer" class="inklayer" aria-label="Ink margin" role="img"></svg>';
  inkBind();
  if (SEL > n) SEL = 0;
  updateBar();
  if (scroll) window.scrollTo(0, render.y || 0);
  render.y = 0;
  inkLayout();
  if (render.to) { const v = render.to; render.to = 0; const el = document.getElementById('v' + v); if (el) { if (el.scrollIntoView) el.scrollIntoView({ block: 'center' }); selectVerse(v); } }
  const bi = IDX.books.findIndex(x => x.id === S.book);
  const nb = S.ch === b.chapters ? IDX.books[bi + 1] : S.ch === 1 ? IDX.books[bi - 1] : null;
  if (nb) for (const tr of new Set([S.left, S.right])) bookFile(tr, nb.id).catch(() => {});
}

function go(book, ch, push = true) {
  S.book = book; S.ch = ch; SEL = 0; WSEL = null; save();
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
  S.book = b.id; S.ch = c; SEL = 0; return true;
}
function setFs(d) {
  S.fs = Math.min(30, Math.max(15, S.fs + d));
  document.documentElement.style.setProperty('--fs', S.fs + 'px');
  if (CUR) inkLayout();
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
    if ((r.note || '') === note) return;
    const now = Date.now(), rec = { k, marks: r.marks || {}, note };
    if (note.trim()) { rec.nc = r.nc || now; rec.ne = now; }
    saveRec(rec);
  };
  ta.addEventListener('input', () => { grow(ta); clearTimeout(tm); tm = setTimeout(commit, 500); });
  ta.addEventListener('blur', () => { commit(); if (k === vkey(n)) { c.innerHTML = ''; paintRow(n); } });
}

/* ---------- settings, backup and restore ---------- */
const VALID_N = /^n\|[a-z0-9]{6,32}$/, VALID_T = /^t\|[a-z0-9]{6,32}$/;
const VALID_I = /^i\|[0-9A-Z]{3}\.\d{1,3}\.\d{1,3}$/;
const VALID_W = /^w\|[a-z]{3}\|[0-9A-Z]{3}\.\d{1,3}\.\d{1,3}$/, VALID_V = /^v\|[0-9A-Z]{3}\.\d{1,3}\.\d{1,3}$/;
function cleanRec(r) {
  if (!r || typeof r.k !== 'string') return null;
  const at = Number.isFinite(r.at) ? r.at : 0;
  if (VALID_V.test(r.k)) {
    const m = r.marks || {}, marks = {};
    if ([1, 2, 3, 4].includes(m.h)) marks.h = m.h; if (m.u === true) marks.u = true; if (m.b === true) marks.b = true;
    const out = { k: r.k, marks, note: typeof r.note === 'string' ? r.note.slice(0, 20000) : '', at };
    if (Number.isFinite(r.nc)) out.nc = r.nc; if (Number.isFinite(r.ne)) out.ne = r.ne;
    return out;
  }
  const str = (x, n) => typeof x === 'string' ? x.slice(0, n) : '';
  if (VALID_N.test(r.k)) {
    const out = { k: r.k, title: str(r.title, 300), body: str(r.body, 100000), created: Number.isFinite(r.created) ? r.created : at, at };
    if (r.ref && typeof r.ref.book === 'string' && /^[0-9A-Z]{3}$/.test(r.ref.book) && Number.isInteger(r.ref.ch)) out.ref = { book: r.ref.book, ch: r.ref.ch };
    return out;
  }
  if (VALID_I.test(r.k) && Array.isArray(r.s)) {
    const s = r.s.slice(0, 2000).filter(x => x && [0, 1, 2].includes(x.c) && Array.isArray(x.p) && x.p.length >= 2 && x.p.length % 2 === 0 && x.p.length <= 8000 && x.p.every(Number.isInteger)).map(x => ({ c: x.c, p: x.p.slice() }));
    return { k: r.k, s, at };
  }
  if (VALID_T.test(r.k)) return { k: r.k, name: str(r.name, 120) || 'Template', body: str(r.body, 20000), at };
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
  flushNote(); SHEET = 'settings';
  $('#sheetTitle').textContent = 'Settings'; $('#back').hidden = true;
  $('#sheetBody').innerHTML = `<div class="set">
    <h3>Offline reading</h3><p id="stOff" class="hint"></p>
    <h3>Updates</h3><p class="hint">${esc(verLine())}</p>
    <div class="btns"><button class="btn" id="clog">What’s new</button></div>
    <h3>Saving</h3><p id="stSave" class="hint"></p>
    <div class="btns"><button class="btn" id="exp">Export backup</button><label class="btn">Import backup<input type="file" id="imp" accept="application/json,.json" class="sr"></label></div>
    <p class="hint">A backup holds your margin notes, study notes, templates, Pencil ink, highlights, underlines and bold marks in one JSON file. Importing adds what’s in the file and keeps anything newer on this device.</p>
  </div>`;
  $('#sheet').hidden = false;
  offlineLine();
  if (!OFF.running && OFF.done < OFF.total && navigator.onLine) warmOffline();
  $('#stSave').textContent = await storageLine();
  $('#clog').addEventListener('click', () => showChangelog(true));
  $('#exp').addEventListener('click', exportAnn);
  $('#imp').addEventListener('change', e => { const f = e.target.files[0]; e.target.value = ''; if (f) importAnn(f).then(async () => { const s = $('#stSave'); if (s) s.textContent = await storageLine(); }); });
}

/* ---------- offline: service worker plus every Bible file in the cache ---------- */
const DATA_CACHE = 'pb-data-v1';
const OFF = { done: 0, total: 0, running: false, ok: 'serviceWorker' in navigator && 'caches' in window };
function offlineText() {
  if (!OFF.ok) return 'Offline reading isn’t available in this browser.';
  if (!OFF.total) return 'Getting the Bible text ready for offline reading…';
  if (OFF.done >= OFF.total) return `All ${IDX.translations.length} translations are saved on this device, so the app works with no internet.`;
  return `Saving the Bible text for offline reading: ${OFF.done} of ${OFF.total} files.${OFF.running ? ' Keep the app open until this finishes.' : ' This carries on the next time you open the app online.'}`;
}
function offlineLine() { const el = $('#stOff'); if (el) el.textContent = offlineText(); }
async function warmOffline() {
  if (!OFF.ok || OFF.running) return;
  OFF.running = true;
  try {
    await navigator.serviceWorker.ready;
    const cache = await caches.open(DATA_CACHE);
    const urls = ['data/index.json'];
    for (const t of IDX.translations) for (const b of IDX.books) urls.push(`data/${t.id}/${b.id}.json`);
    const todo = [];
    OFF.done = 0; OFF.total = urls.length;
    for (const u of urls) { if (await cache.match(new URL(u, location.href).href)) OFF.done++; else todo.push(u); }
    offlineLine();
    if (todo.length) persistOnce();
    let i = 0;
    const worker = async () => {
      while (i < todo.length) {
        const u = todo[i++];
        try { await cache.add(new URL(u, location.href).href); OFF.done++; offlineLine(); } catch {}
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
  } catch {} finally { OFF.running = false; offlineLine(); }
}
function startOffline() {
  if (!OFF.ok) return;
  const hadCtl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }).catch(() => { OFF.ok = false; offlineLine(); });
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtl) reloadWhenIdle(); });
  const go = () => { if (navigator.onLine) warmOffline(); };
  setTimeout(go, 1500);
  addEventListener('online', go);
}

/* ---------- study notes and templates ---------- */
let SHEET = 'books', NOTE_FLUSH = null;
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const byType = t => [...ANN.values()].filter(r => r.k[0] === t);
const STARTER = { k: 't|starter0', name: 'Observation · Application · Prayer', body: 'Passage:\n\nObservation\n\n\nApplication\n\n\nPrayer\n', at: 0 };
function templates() {
  const t = byType('t').sort((a, b) => a.name.localeCompare(b.name));
  if (!store.get('pb.starter', false) && !ANN.has(STARTER.k)) t.unshift(STARTER);
  return t;
}
function flushNote() { if (NOTE_FLUSH) { NOTE_FLUSH(); NOTE_FLUSH = null; } }
function openNotes() { showNotes(); $('#sheet').hidden = false; $('#close').focus(); }
function showNotes() {
  flushNote(); SHEET = 'notes';
  $('#sheetTitle').textContent = 'Study notes'; $('#back').hidden = true;
  const notes = byType('n').sort((a, b) => b.at - a.at);
  const tps = templates();
  const snip = n => esc((n.body || '').replace(/\s+/g, ' ').trim().slice(0, 140));
  $('#sheetBody').innerHTML = `<div class="set">
    <div class="btns"><button class="btn pri" data-n="new">New note</button>${tps.length ? `<label class="btn sel">From template<select id="fromTpl" aria-label="New note from a template"><option value="">Choose a template</option>${tps.map(t => `<option value="${esc(t.k)}">${esc(t.name)}</option>`).join('')}</select></label>` : ''}</div>
    ${notes.length ? `<ul class="nlist">${notes.map(n => `<li><button data-n="${esc(n.k)}"><b>${esc(n.title || 'Untitled note')}</b><span>${snip(n) || 'No text yet'}</span><small>${n.ref && bookInfo(n.ref.book) ? esc(`${bookInfo(n.ref.book).name} ${n.ref.ch} · `) : ''}Edited ${esc(fmtWhen(n.at))}</small></button></li>`).join('')}</ul>` : '<p class="hint">No study notes yet. Notes here aren’t tied to one verse, so they suit longer studies, sermon notes or a topic you’re following.</p>'}
    ${tps.length ? `<h3>Templates</h3><ul class="tlist">${tps.map(t => `<li><span>${esc(t.name)}</span><button class="ghost" data-tdel="${esc(t.k)}" aria-label="Delete template ${esc(t.name)}"><svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V5h4v2M7 7l1 12h8l1-12"/></svg></button></li>`).join('')}</ul>` : ''}
  </div>`;
  $('#sheetBody').scrollTop = 0;
}
function newNote(body = '') {
  const r = { k: 'n|' + newId(), title: '', body, created: Date.now(), ref: { book: S.book, ch: S.ch } };
  editStudy(r, true);
}
function editStudy(r, fresh = false) {
  SHEET = 'note';
  $('#sheetTitle').textContent = fresh ? 'New note' : 'Edit note'; $('#back').hidden = false;
  const from = r.ref && bookInfo(r.ref.book);
  $('#sheetBody').innerHTML = `<div class="set editor">
    <input id="nTitle" class="ntitle" placeholder="Title" aria-label="Note title" value="${esc(r.title || '')}">
    <textarea id="nBody" class="nbody" aria-label="Note text" placeholder="Write your note">${esc(r.body || '')}</textarea>
    <p class="hint" id="nStamp">${r.at ? `Started ${esc(fmtWhen(r.created || r.at))} · edited ${esc(fmtWhen(r.at))}` : 'Saved on this device as you type.'}</p>
    <div class="btns">${from ? `<button class="btn" data-n="goto">Open ${esc(from.name)} ${r.ref.ch}</button>` : ''}<button class="btn" data-n="tpl">Save as template</button><button class="btn danger" data-n="del">Delete note</button></div>
  </div>`;
  const ti = $('#nTitle'), ta = $('#nBody');
  const grow2 = () => { ta.style.height = 'auto'; ta.style.height = Math.max(260, ta.scrollHeight + 2) + 'px'; };
  grow2(); (fresh && !r.body ? ti : ta).focus();
  let tm = 0, cur = r;
  const commit = () => {
    clearTimeout(tm);
    const title = ti.value.trim(), body = ta.value.replace(/\s+$/, '');
    if (title === (cur.title || '') && body === (cur.body || '')) return;
    cur = Object.assign({}, cur, { title, body }); saveRec(cur);
    const st = $('#nStamp'); if (st && cur.at) st.textContent = `Started ${fmtWhen(cur.created || cur.at)} · edited ${fmtWhen(cur.at)}`;
  };
  NOTE_FLUSH = commit;
  const later = () => { clearTimeout(tm); tm = setTimeout(commit, 500); };
  ti.addEventListener('input', later); ta.addEventListener('input', () => { grow2(); later(); });
  $('#sheetBody .editor').addEventListener('click', e => {
    const b = e.target.closest('button[data-n]'); if (!b) return;
    if (b.dataset.n === 'goto') { commit(); NOTE_FLUSH = null; closeSheet(); go(cur.ref.book, cur.ref.ch); }
    else if (b.dataset.n === 'tpl') {
      commit();
      const name = prompt('Name this template', ti.value.trim() || 'My template');
      if (name === null) return;
      saveRec({ k: 't|' + newId(), name: name.trim().slice(0, 120) || 'Template', body: ta.value });
      toast(`Template “${name.trim() || 'Template'}” saved.`);
    } else if (b.dataset.n === 'del') {
      if (!confirm('Delete this note? This can’t be undone unless you have a backup.')) return;
      NOTE_FLUSH = null; clearTimeout(tm); saveRec({ k: cur.k, title: '', body: '' }); showNotes();
    }
  });
}
function notesClick(e) {
  const d = e.target.closest('button[data-tdel]');
  if (d) {
    const k = d.dataset.tdel;
    if (!confirm('Delete this template? Notes made from it stay as they are.')) return;
    if (k === STARTER.k) store.set('pb.starter', true); else saveRec({ k, name: '', body: '' });
    showNotes(); return;
  }
  const b = e.target.closest('button[data-n]'); if (!b) return;
  if (b.dataset.n === 'new') newNote();
  else { const r = ANN.get(b.dataset.n); if (r) editStudy(r); }
}

/* ---------- book and chapter sheet ---------- */
function openSheet() { SHEET = 'books'; showBooks(); $('#sheet').hidden = false; $('#close').focus(); }
function closeSheet() { flushNote(); if (SHEET !== 'books') SHEET = 'books'; $('#sheet').hidden = true; $('#title').focus(); }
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


/* ---------- search: a reference, the Bible text, or your notes ---------- */
const FIND = { scope: null, q: '', run: 0, t: 0 };
const norm = t => t.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’‘]/g, "'");
const plainVerse = v => (v || '').replace(/[{}]/g, '').replace(/\n/g, ' ');
function parseRef(q) {
  const m = /^\s*([1-3]?\s*[a-z][a-z .]*?)\s*(\d{1,3})(?:\s*[:.]\s*(\d{1,3}))?\s*$/i.exec(q);
  if (!m) return null;
  const key = m[1].toLowerCase().replace(/[\s.]/g, '');
  if (key.length < 2) return null;
  const b = IDX.books.find(x => x.id.toLowerCase() === key) || IDX.books.find(x => x.name.toLowerCase().replace(/\s/g, '').startsWith(key));
  if (!b) return null;
  const ch = +m[2]; if (ch < 1 || ch > b.chapters) return null;
  return { book: b.id, ch, v: m[3] ? +m[3] : 0, label: `${b.name} ${ch}${m[3] ? ':' + m[3] : ''}` };
}
function terms(q) {
  const out = []; const re = /"([^"]+)"|(\S+)/g; let m;
  while ((m = re.exec(q))) { const t = norm((m[1] || m[2]).trim()); if (t) out.push(t); }
  return out;
}
function marked(text, ts) {
  const low = norm(text), hits = [];
  for (const t of ts) { let i = 0; while ((i = low.indexOf(t, i)) >= 0) { hits.push([i, i + t.length]); i += t.length; } }
  hits.sort((a, b) => a[0] - b[0]);
  let out = '', at = 0;
  for (const [a, b] of hits) { if (a < at) continue; out += esc(text.slice(at, a)) + '<mark>' + esc(text.slice(a, b)) + '</mark>'; at = b; }
  return out + esc(text.slice(at));
}
function openSearch() {
  flushNote(); SHEET = 'search';
  if (!FIND.scope) FIND.scope = S.left;
  $('#sheetTitle').textContent = 'Search'; $('#back').hidden = true;
  $('#sheetBody').innerHTML = `<div class="set find">
    <div class="frow"><input id="fq" type="search" enterkeyhint="search" autocomplete="off" spellcheck="false" placeholder="A word, a phrase in quotes, or John 3:16" aria-label="Search" value="${esc(FIND.q)}">
    <select id="fscope" aria-label="Where to search">${IDX.translations.map(t => `<option value="${t.id}"${t.id === FIND.scope ? ' selected' : ''}>${esc(t.code)}</option>`).join('')}<option value="notes"${FIND.scope === 'notes' ? ' selected' : ''}>My notes</option></select></div>
    <p id="fstat" class="hint" role="status"></p><ul id="fres" class="slist"></ul></div>`;
  $('#sheet').hidden = false;
  const q = $('#fq');
  q.addEventListener('input', () => { FIND.q = q.value; clearTimeout(FIND.t); FIND.t = setTimeout(runSearch, 280); });
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { clearTimeout(FIND.t); runSearch(); q.blur(); } });
  $('#fscope').addEventListener('change', e => { FIND.scope = e.target.value; runSearch(); });
  q.focus();
  runSearch();
}
async function runSearch() {
  const run = ++FIND.run, q = FIND.q.trim(), stat = $('#fstat'), list = $('#fres');
  if (!stat) return;
  const items = [], MAX = 300; let count = 0;
  const ref = parseRef(q);
  if (ref) items.push(`<li><button class="go" data-b="${ref.book}" data-c="${ref.ch}" data-v="${ref.v}"><b>Go to ${esc(ref.label)}</b></button></li>`);
  const ts = terms(q).filter(t => t.length >= 2);
  if (!ts.length || ref) {
    list.innerHTML = items.join('');
    stat.textContent = q ? '' : 'Search one translation at a time, or your margin and study notes. Put a phrase in quotes to keep the words together.';
    return;
  }
  const has = txt => { const n = norm(txt); return ts.every(t => n.includes(t)); };
  if (FIND.scope === 'notes') {
    for (const r of ANN.values()) {
      if (r.k[0] === 'v' && r.note && has(r.note)) {
        const [b, c, v] = r.k.slice(2).split('.'); const bi = bookInfo(b); if (!bi) continue;
        count++; items.push(`<li><button data-b="${b}" data-c="${c}" data-v="${v}"><b>${esc(`${bi.name} ${c}:${v}`)} · margin note</b><span>${marked(r.note.slice(0, 400), ts)}</span></button></li>`);
      } else if (r.k[0] === 'n' && has(`${r.title || ''} ${r.body || ''}`)) {
        count++; items.push(`<li><button data-sn="${esc(r.k)}"><b>${marked(r.title || 'Untitled note', ts)} · study note</b><span>${marked((r.body || '').replace(/\s+/g, ' ').slice(0, 400), ts)}</span></button></li>`);
      }
    }
    list.innerHTML = items.join('');
    stat.textContent = count ? `${count} ${count === 1 ? 'note matches' : 'notes match'}.` : 'None of your notes match.';
    return;
  }
  const tr = FIND.scope, code = trName(tr).code;
  stat.textContent = `Searching ${code}…`;
  const idx = await searchIndex(tr, b => { if (run === FIND.run) stat.textContent = `Searching ${code}… ${b.name}`; });
  if (run !== FIND.run || !idx) return;
  for (const e of idx) {
    if (!ts.every(t => e.n.includes(t))) continue;
    count++;
    if (count <= MAX) { const b = bookInfo(e.b); items.push(`<li><button data-b="${e.b}" data-c="${e.c}" data-v="${e.v}"><b>${esc(`${b.name} ${e.c}:${e.v}`)}</b><span lang="en">${marked(e.t, ts)}</span></button></li>`); }
  }
  list.innerHTML = items.join('');
  stat.textContent = count ? `${count} ${count === 1 ? 'verse' : 'verses'} in ${code}${count > MAX ? `, showing the first ${MAX}. Add a word to narrow it down.` : '.'}` : `No verses in ${code} have ${ts.length > 1 ? 'all of those words' : 'that word'}.`;
}
const SIDX = new Map();
function searchIndex(tr, progress) {
  if (SIDX.has(tr)) return SIDX.get(tr);
  const p = (async () => {
    const out = [];
    for (let i = 0; i < IDX.books.length; i++) {
      const b = IDX.books[i], url = `data/${tr}/${b.id}.json`;
      let d; try { d = await (cache.get(url) || fetchJSON(url)); } catch { SIDX.delete(tr); return null; }
      d.chapters.forEach((ch, ci) => (ch.v || []).forEach((raw, vi) => {
        if (!raw || raw[0] === '@' || raw === '~') return;
        const t = plainVerse(raw);
        out.push({ b: b.id, c: ci + 1, v: vi + 1, t, n: norm(t) });
      }));
      if (i % 6 === 5) { progress(b); await new Promise(r => setTimeout(r, 0)); }
    }
    for (const k of SIDX.keys()) if (k !== tr) SIDX.delete(k);
    return out;
  })();
  SIDX.set(tr, p);
  return p;
}
function searchClick(e) {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.sn) { const r = ANN.get(b.dataset.sn); if (r) editStudy(r, false); return; }
  if (!b.dataset.b) return;
  closeSheet();
  if (+b.dataset.v) render.to = +b.dataset.v;
  go(b.dataset.b, +b.dataset.c);
}

/* ---------- updates and the changelog ---------- */
const APP_VER = CHANGELOG[0].v;
const clDate = d => fmtDate(new Date(d + 'T12:00:00+08:00'));
const verLine = () => `Version ${APP_VER}, updated ${clDate(CHANGELOG[0].d)}. The app checks for updates whenever you open it online and installs them by itself.`;
function showChangelog(fromSettings) {
  flushNote(); SHEET = 'changelog';
  $('#sheetTitle').textContent = 'What’s new'; $('#back').hidden = !fromSettings;
  $('#back').setAttribute('aria-label', fromSettings ? 'Back to settings' : 'Back');
  $('#sheetBody').innerHTML = `<div class="clog">${CHANGELOG.map(e => `<article><h3>Version ${esc(e.v)} <span>${esc(clDate(e.d))}</span></h3><ul>${e.items.map(i => `<li>${esc(i)}</li>`).join('')}</ul></article>`).join('')}</div>`;
  $('#sheet').hidden = false; $('#close').focus();
}
function whatsNew() {
  const seen = store.get('pb.ver', null);
  store.set('pb.ver', APP_VER);
  if (seen === APP_VER || (!seen && !HAD_PREFS && !ANN.size)) return;
  const b = $('#whatsnew');
  b.textContent = `Updated to version ${APP_VER}. See what’s new`; b.hidden = false;
  b.onclick = () => { b.hidden = true; showChangelog(false); };
  setTimeout(() => { b.hidden = true; }, 15000);
}
function busy() {
  const a = document.activeElement;
  return INK.cur || (a && a.matches && a.matches('textarea,input'));
}
function reloadWhenIdle() {
  if (reloadWhenIdle.on) return;
  reloadWhenIdle.on = true;
  const tryNow = () => {
    if (busy()) { setTimeout(tryNow, 2000); return; }
    flushNote();
    try { sessionStorage.setItem('pb.y', String(Math.round(scrollY))); } catch {}
    setTimeout(() => location.reload(), 400);
  };
  tryNow();
}

/* ---------- Pencil ink in the right margin ---------- */
// Each stroke belongs to the verse row where it starts. Points are stored relative to that
// row's top-right area, in thousandths of the margin width, so ink follows its verse.
const INK = { c: 0, erase: false, cur: null, undo: [], el: null };
const ikey = n => `i|${S.book}.${S.ch}.${n}`;
const inkPath = pts => {
  if (pts.length < 4) return pts.length ? `M${pts[0]} ${pts[1]}l0.01 0` : '';
  let d = `M${pts[0]} ${pts[1]}`;
  for (let i = 2; i < pts.length - 2; i += 2) d += `Q${pts[i]} ${pts[i + 1]} ${((pts[i] + pts[i + 2]) / 2).toFixed(1)} ${((pts[i + 1] + pts[i + 3]) / 2).toFixed(1)}`;
  return d + `L${pts[pts.length - 2]} ${pts[pts.length - 1]}`;
};
function inkGeom() {
  const layer = INK.el, first = layer && $('#rows .row .ink');
  if (!first || !first.offsetWidth) return null;
  const w = first.offsetWidth, rows = {};
  for (const r of document.querySelectorAll('#rows .row')) rows[r.dataset.v] = r.offsetTop;
  return { w, x: first.offsetLeft, rows };
}
function inkLayout() {
  const layer = INK.el; if (!layer || !CUR) return;
  const g = inkGeom();
  if (!g) { layer.innerHTML = ''; layer.style.display = 'none'; return; }
  layer.style.display = '';
  const h = $('#rows').clientHeight;
  layer.style.left = g.x + 'px'; layer.style.width = g.w + 'px'; layer.style.height = h + 'px';
  layer.setAttribute('viewBox', `0 0 ${g.w} ${h}`);
  const lw = Math.max(1.6, g.w / 110).toFixed(2);
  let out = '';
  for (const n in g.rows) {
    const r = ANN.get(ikey(n)); if (!r) continue;
    r.s.forEach((st, i) => {
      const px = [];
      for (let j = 0; j < st.p.length; j += 2) px.push(+(st.p[j] * g.w / 1000).toFixed(1), +(g.rows[n] + st.p[j + 1] * g.w / 1000).toFixed(1));
      out += `<path class="pen${st.c}" stroke-width="${lw}" data-k="${n}" data-i="${i}" d="${inkPath(px)}"/>`;
    });
  }
  layer.innerHTML = out;
}
function inkBind() {
  const layer = $('#inkLayer'); INK.el = layer; INK.cur = null;
  const local = e => { const b = layer.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
  const ok = e => e.pointerType === 'pen' || (e.pointerType === 'mouse' && e.button === 0);
  // Fingers scroll as usual; only the Pencil (or a mouse) draws.
  layer.addEventListener('touchstart', e => { if ([...e.touches].some(t => t.touchType === 'stylus')) e.preventDefault(); }, { passive: false });
  layer.addEventListener('touchmove', e => { if (INK.cur || [...e.touches].some(t => t.touchType === 'stylus')) e.preventDefault(); }, { passive: false });
  layer.addEventListener('pointerdown', e => {
    if (!ok(e)) return;
    e.preventDefault();
    try { layer.setPointerCapture(e.pointerId); } catch {}
    if (INK.erase) { INK.cur = { erase: true, id: e.pointerId }; inkErase(local(e)); return; }
    const g = inkGeom(); if (!g) return;
    const [x, y] = local(e);
    let n = null, top = 0;
    for (const v in g.rows) if (g.rows[v] <= y + 0.5 && (n === null || g.rows[v] >= top)) { n = v; top = g.rows[v]; }
    if (n === null) { n = Object.keys(g.rows)[0]; top = g.rows[n]; }
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('class', 'pen' + INK.c); path.setAttribute('stroke-width', Math.max(1.6, g.w / 110).toFixed(2));
    layer.append(path);
    INK.cur = { id: e.pointerId, n, top, w: g.w, px: [x, y], path };
    path.setAttribute('d', inkPath(INK.cur.px));
  });
  layer.addEventListener('pointermove', e => {
    const c = INK.cur; if (!c || e.pointerId !== c.id) return;
    e.preventDefault();
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
    for (const ev of (evs.length ? evs : [e])) {
      const [x, y] = local(ev);
      if (c.erase) { inkErase([x, y]); continue; }
      const lx = c.px[c.px.length - 2], ly = c.px[c.px.length - 1];
      if (Math.hypot(x - lx, y - ly) >= 1.2) c.px.push(+x.toFixed(1), +y.toFixed(1));
    }
    if (!c.erase) c.path.setAttribute('d', inkPath(c.px));
  });
  const end = e => {
    const c = INK.cur; if (!c || e.pointerId !== c.id) return;
    INK.cur = null;
    if (c.erase) return;
    const p = [];
    for (let j = 0; j < c.px.length; j += 2) p.push(Math.round(c.px[j] * 1000 / c.w), Math.round((c.px[j + 1] - c.top) * 1000 / c.w));
    const k = ikey(c.n), r = ANN.get(k) || { k, s: [] };
    const st = { c: INK.c, p };
    r.s = r.s.concat([st]);
    saveRec(r); inkPush({ add: true, k, st });
    inkLayout();
  };
  layer.addEventListener('pointerup', end);
  layer.addEventListener('pointercancel', end);
  layer.addEventListener('contextmenu', e => e.preventDefault());
}
function inkErase([x, y]) {
  const hit = [...INK.el.querySelectorAll('path[data-k]')].find(pth => {
    const len = pth.getTotalLength ? pth.getTotalLength() : 0;
    for (let d = 0; d <= len; d += 4) { const pt = pth.getPointAtLength(d); if (Math.hypot(pt.x - x, pt.y - y) < 10) return true; }
    return false;
  });
  if (!hit) return;
  const k = ikey(hit.dataset.k), i = +hit.dataset.i, r = ANN.get(k); if (!r || !r.s[i]) return;
  const st = r.s[i];
  r.s = r.s.filter((_, j) => j !== i);
  saveRec(r); inkPush({ add: false, k, st, i });
  inkLayout();
}
function inkPush(a) { INK.undo.push(a); if (INK.undo.length > 100) INK.undo.shift(); inkTools.sync(); }
function inkUndo() {
  const a = INK.undo.pop(); if (!a) return;
  const r = ANN.get(a.k) || { k: a.k, s: [] };
  if (a.add) { const j = r.s.lastIndexOf(a.st); r.s = r.s.filter((_, i) => i !== (j >= 0 ? j : r.s.length - 1)); }
  else { r.s = r.s.slice(); r.s.splice(Math.min(a.i, r.s.length), 0, a.st); }
  saveRec(r); inkLayout(); inkTools.sync();
}
function inkTools() {
  const pen = $('#inkPen'), er = $('#inkErase'), un = $('#inkUndo');
  const names = ['Dark ink', 'Blue ink', 'Red ink'];
  inkTools.sync = () => {
    pen.dataset.c = INK.c; pen.setAttribute('aria-pressed', String(!INK.erase));
    pen.setAttribute('aria-label', `Pen: ${names[INK.c]}. Tap again to change colour`);
    er.setAttribute('aria-pressed', String(INK.erase)); un.disabled = !INK.undo.length;
    document.body.classList.toggle('erasing', INK.erase);
  };
  pen.addEventListener('click', () => { if (INK.erase) INK.erase = false; else INK.c = (INK.c + 1) % 3; inkTools.sync(); });
  er.addEventListener('click', () => { INK.erase = !INK.erase; inkTools.sync(); });
  un.addEventListener('click', inkUndo);
  inkTools.sync();
  let t = 0;
  addEventListener('resize', () => {
    if (innerWidth !== keepPlace.w && keepPlace.id) { keepPlace(); keepPlace.w = innerWidth; }
    clearTimeout(t); t = setTimeout(() => { inkLayout(); if (keepPlace.id) keepPlace(); }, 150);
  });
  let q = 0;
  addEventListener('scroll', () => { if (!q && !keepPlace.busy) q = requestAnimationFrame(() => { q = 0; notePlace(); }); }, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => inkLayout());
}
inkTools.sync = () => {};
function notePlace() {
  if (keepPlace.w && innerWidth !== keepPlace.w) return;
  keepPlace.w = innerWidth;
  const top = (parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--topH')) || 65) + 60;
  const rows = document.querySelectorAll('#rows .row');
  for (const r of rows) { const bx = r.getBoundingClientRect(); if (bx.bottom > top) { keepPlace.id = r.id; keepPlace.off = bx.top; return; } }
}
function keepPlace() {
  const el = document.getElementById(keepPlace.id); if (!el) return;
  keepPlace.busy = true;
  window.scrollBy(0, el.getBoundingClientRect().top - keepPlace.off);
  requestAnimationFrame(() => { keepPlace.busy = false; });
}

async function init() {
  setFs(0);
  const top = $('.top');
  new ResizeObserver(() => document.documentElement.style.setProperty('--topH', top.offsetHeight + 'px')).observe(top);
  try { IDX = await getJSON('data/index.json'); }
  catch { $('#err').textContent = 'The Bible text could not be loaded. Check your connection and reload.'; $('#err').hidden = false; return; }
  store.del('pb.esv');
  await dbInit();
  if (!bookInfo(S.book)) { S.book = 'GEN'; S.ch = 1; }
  if (!trName(S.left)) S.left = 'kjv';
  if (!trName(S.right)) S.right = 'web';
  fromHash();
  fillSelect($('#selL'), S.left); fillSelect($('#selR'), S.right);
  $('#selL').addEventListener('change', e => { S.left = e.target.value; save(); render(false); });
  $('#selR').addEventListener('change', e => { S.right = e.target.value; save(); render(false); });
  $('#prev').addEventListener('click', () => step(-1));
  $('#next').addEventListener('click', () => step(1));
  $('#aMinus').addEventListener('click', () => setFs(-1));
  $('#aPlus').addEventListener('click', () => setFs(1));
  $('#title').addEventListener('click', openSheet);
  $('#books').addEventListener('click', openSheet);
  $('#more').addEventListener('click', openSettings);
  $('#close').addEventListener('click', closeSheet);
  $('#back').addEventListener('click', () => { if (SHEET === 'note') showNotes(); else if (SHEET === 'changelog') openSettings(); else showBooks(); });
  $('#notes').addEventListener('click', openNotes);
  $('#search').addEventListener('click', openSearch);
  $('#sheetBody').addEventListener('change', e => {
    if (e.target.id !== 'fromTpl' || !e.target.value) return;
    const t = templates().find(x => x.k === e.target.value); if (t) newNote(t.body);
  });
  $('#sheet').addEventListener('click', e => { if (e.target === e.currentTarget) closeSheet(); });
  $('#sheetBody').addEventListener('click', e => {
    if (SHEET === 'notes') { notesClick(e); return; }
    if (SHEET === 'search') { searchClick(e); return; }
    const t = e.target.closest('button[data-b]'); if (!t) return;
    if (t.dataset.c) { closeSheet(); go(t.dataset.b, +t.dataset.c); } else showChapters(t.dataset.b);
  });
  $('#rows').addEventListener('click', e => {
    if (e.target.closest('textarea,a,button,.inklayer')) return;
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
  try { const y = +sessionStorage.getItem('pb.y'); sessionStorage.removeItem('pb.y'); if (y > 0) render.y = y; } catch {}
  inkTools();
  go(S.book, S.ch);
  startOffline();
  whatsNew();
}
init();
}
