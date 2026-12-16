{
const $ = s => document.querySelector(s);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
};
const S = Object.assign({ left: 'kjv', right: 'web', book: 'GEN', ch: 1, fs: 19 }, store.get('pb.prefs', {}));
let IDX = null;
const cache = new Map();
const esc = s => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = s => esc(s).replace(/\{([^}]*)\}/g, '<i>$1</i>');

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

function cell(ch, n) {
  const v = ch ? ch.v[n - 1] : undefined;
  if (v && v[0] === '@') return `<span class="vn">${n}</span><span class="gap">Joined with verse ${esc(v.slice(1))} in this translation</span>`;
  if (!v) return `<span class="vn">${n}</span><span class="gap">Not in this translation at this verse number</span>`;
  return `<span class="vn">${n}</span>${fmt(v)}`;
}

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
  try { [L, R] = await Promise.all([bookFile(S.left, S.book), bookFile(S.right, S.book)]); }
  catch (e) { $('#err').textContent = 'This chapter could not be loaded. Check your connection and try again.'; $('#err').hidden = false; return; }
  if (render.key !== key) return;
  const cl = L.chapters[S.ch - 1], cr = R.chapters[S.ch - 1];
  const n = Math.max(cl ? cl.v.length : 0, cr ? cr.v.length : 0);
  const hl = (cl && cl.h) || {}, hr = (cr && cr.h) || {};
  const out = [];
  for (let i = 1; i <= n; i++) {
    if (hl[i] || hr[i]) out.push(`<div class="hrow"><div class="note"></div><div class="tx">${hl[i] ? esc(hl[i]) : ''}</div><div class="tx">${hr[i] ? esc(hr[i]) : ''}</div><div class="ink"></div></div>`);
    out.push(`<div class="row" id="v${i}" data-v="${i}"><div class="note"></div><div class="tx" lang="en">${cell(cl, i)}</div><div class="tx" lang="en">${cell(cr, i)}</div><div class="ink"></div></div>`);
  }
  $('#rows').innerHTML = out.join('');
  if (scroll) window.scrollTo(0, 0);
  // warm the cache for the next book's data
  const bi = IDX.books.findIndex(x => x.id === S.book);
  if (S.ch === b.chapters && IDX.books[bi + 1]) { bookFile(S.left, IDX.books[bi + 1].id).catch(() => {}); bookFile(S.right, IDX.books[bi + 1].id).catch(() => {}); }
}

function go(book, ch, push = true) {
  S.book = book; S.ch = ch; save();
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
  S.book = b.id; S.ch = c; return true;
}

function setFs(d) {
  S.fs = Math.min(30, Math.max(15, S.fs + d));
  document.documentElement.style.setProperty('--fs', S.fs + 'px');
  $('#aMinus').disabled = S.fs <= 15; $('#aPlus').disabled = S.fs >= 30;
  save();
}

/* book and chapter sheet */
function openSheet() {
  showBooks();
  $('#sheet').hidden = false;
  $('#close').focus();
}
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
  const ro = new ResizeObserver(() => document.documentElement.style.setProperty('--topH', top.offsetHeight + 'px'));
  ro.observe(top);
  try { IDX = await getJSON('data/index.json'); }
  catch { $('#err').textContent = 'The Bible text could not be loaded. Check your connection and reload.'; $('#err').hidden = false; return; }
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
  $('#close').addEventListener('click', closeSheet);
  $('#back').addEventListener('click', showBooks);
  $('#sheet').addEventListener('click', e => { if (e.target === e.currentTarget) closeSheet(); });
  $('#sheetBody').addEventListener('click', e => {
    const t = e.target.closest('button'); if (!t) return;
    if (t.dataset.c) { closeSheet(); go(t.dataset.b, +t.dataset.c); } else showChapters(t.dataset.b);
  });
  addEventListener('keydown', e => {
    if (!$('#sheet').hidden) { if (e.key === 'Escape') closeSheet(); return; }
    if (e.target.closest('select,input,textarea')) return;
    if (e.key === 'ArrowLeft') step(-1); else if (e.key === 'ArrowRight') step(1);
  });
  addEventListener('hashchange', () => { if (fromHash()) { save(); render(); } });
  go(S.book, S.ch);
}
init();
}
