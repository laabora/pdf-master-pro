/* core.js — utilities, state, storage, UI primitives */

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const deg = d => d * Math.PI / 180;

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (k === 'html') el.innerHTML = v;
    else if (k === 'text') el.textContent = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}

export function debounce(fn, ms = 400) {
  let t;
  const w = (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  w.flush = (...a) => { clearTimeout(t); fn(...a); };
  return w;
}

/* ---------- i18n ---------- */
const DICT = {
  ar: {
    'home.tagline': 'محرر وقارئ PDF احترافي — يشتغل على الموبايل والكمبيوتر',
    'home.open': 'فتح ملف PDF', 'home.new': 'ملف جديد', 'home.images': 'صور ← PDF',
    'home.drop': 'اسحب ملف PDF هنا أو اضغط لاختياره',
    'home.dropSub': 'الملفات بتتفتح من ذاكرة جهازك — مفيش رفع لأي سيرفر.',
    'home.recent': 'الملفات الأخيرة', 'home.clearRecent': 'مسح السجل',
    'home.f1': 'تعديل وحفظ PDF حقيقي', 'home.f2': 'ملفات مرفوعة لسيرفر', 'home.f3': 'بدون اشتراك أو حد للملفات',
    'side.pages': 'الصفحات', 'side.addPage': '+ صفحة', 'side.addFile': '+ ملف',
    'tool.select': 'تحديد', 'tool.lasso': 'لاسو', 'tool.marquee': 'مربع', 'tool.text': 'نص', 'tool.pen': 'جاف', 'tool.pencil': 'رصاص',
    'tool.highlighter': 'تظليل', 'tool.eraser': 'ممحاة', 'tool.underline': 'تسطير', 'tool.strike': 'شطب',
    'tool.shape': 'أشكال', 'tool.arrow': 'سهم', 'tool.signature': 'توقيع', 'tool.note': 'ملاحظة', 'tool.cover': 'تغطية',
    'opt.size': 'الحجم', 'opt.opacity': 'الشفافية', 'opt.font': 'الخط', 'opt.delete': 'حذف', 'opt.dup': 'تكرار', 'opt.front': 'للمقدمة',
  },
  en: {
    'home.tagline': 'A professional PDF editor and reader — phone and desktop',
    'home.open': 'Open PDF', 'home.new': 'New file', 'home.images': 'Images → PDF',
    'home.drop': 'Drop a PDF here, or tap to choose one',
    'home.dropSub': 'Files open from your device. Nothing is uploaded to a server.',
    'home.recent': 'Recent files', 'home.clearRecent': 'Clear',
    'home.f1': 'real PDF editing and saving', 'home.f2': 'files sent to a server', 'home.f3': 'no subscription, no file limits',
    'side.pages': 'Pages', 'side.addPage': '+ Page', 'side.addFile': '+ File',
    'tool.select': 'Select', 'tool.lasso': 'Lasso', 'tool.marquee': 'Marquee', 'tool.text': 'Text', 'tool.pen': 'Pen', 'tool.pencil': 'Pencil',
    'tool.highlighter': 'Highlight', 'tool.eraser': 'Eraser', 'tool.underline': 'Underline', 'tool.strike': 'Strike',
    'tool.shape': 'Shapes', 'tool.arrow': 'Arrow', 'tool.signature': 'Signature', 'tool.note': 'Note', 'tool.cover': 'Cover',
    'opt.size': 'Size', 'opt.opacity': 'Opacity', 'opt.font': 'Font', 'opt.delete': 'Delete', 'opt.dup': 'Copy', 'opt.front': 'To front',
  }
};
export const L = { lang: 'ar' };
export const t = k => (DICT[L.lang] && DICT[L.lang][k]) || DICT.ar[k] || k;

export function applyLang(lang) {
  L.lang = lang;
  document.documentElement.lang = lang;
  document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
  $$('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  const lb = $('#btn-lang'); if (lb) lb.textContent = lang === 'ar' ? 'EN' : 'ع';
}

/* ---------- state ---------- */
export const state = {
  doc: null,          // {id,name,createdAt,updatedAt,pages:[{pid,src,index,rot,objs:[]}],sources:{}}
  sources: {},        // srcId -> {bytes:Uint8Array,name,pageCount,doc(proxy)}
  tool: 'select',
  style: {
    color: '#c8102e', opacity: 100, size: 6, font: 'Cairo, sans-serif', fontSize: 16,
    fill: false, shape: 'rect',
  },
  zoom: 1, fit: true, viewMode: 'single', dark: false, reading: false,
  selected: null,     // {page, obj}
  search: { q: '', hits: [], idx: 0 },
  dirty: false,
};
/* debug hook for automated checks (read-only use) */
try { if (typeof window !== 'undefined') window.__pmpState = state; } catch (e) {}

export const hist = { undo: [], redo: [], limit: 120 };

/* ---------- history ---------- */
function snapshot() {
  return JSON.stringify(state.doc ? state.doc.pages.map(p => ({ pid: p.pid, rot: p.rot, objs: p.objs })) : []);
}
export function pushHistory(label = '') {
  if (!state.doc) return;
  const snap = snapshot();
  const top = hist.undo[hist.undo.length - 1];
  if (top && top.snap === snap) return;
  hist.undo.push({ snap, label });
  if (hist.undo.length > hist.limit) hist.undo.shift();
  hist.redo.length = 0;
  updateHistButtons();
}
export function undo() {
  if (hist.undo.length < 1) return false;
  const cur = snapshot();
  const item = hist.undo.pop();
  hist.redo.push({ snap: cur });
  applySnap(item.snap);
  updateHistButtons();
  return true;
}
export function redo() {
  if (!hist.redo.length) return false;
  const cur = snapshot();
  const item = hist.redo.pop();
  hist.undo.push({ snap: cur });
  applySnap(item.snap);
  updateHistButtons();
  return true;
}
function applySnap(snap) {
  const pages = JSON.parse(snap);
  const byPid = new Map(state.doc.pages.map(p => [p.pid, p]));
  state.doc.pages = pages.map(pp => {
    const live = byPid.get(pp.pid) || {};
    return Object.assign(live, { pid: pp.pid, rot: pp.rot, objs: pp.objs });
  });
  state.selected = null;
  document.dispatchEvent(new CustomEvent('doc:changed', { detail: { reason: 'history' } }));
}
function updateHistButtons() {
  const u = $('#btn-undo'), r = $('#btn-redo');
  if (u) u.style.opacity = hist.undo.length ? 1 : .4;
  if (r) r.style.opacity = hist.redo.length ? 1 : .4;
}
export { updateHistButtons };

/* ---------- toast / busy ---------- */
export function toast(msg, kind = '') {
  const el = h('div', { class: 'toast ' + kind }, msg);
  $('#toast-root').append(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .3s'; setTimeout(() => el.remove(), 320); }, kind === 'err' ? 5200 : 3200);
}
export function showError(msg, detail = '') {
  const root = document.getElementById('toast-root');
  if (!root) return;
  const el = h('div', { class: 'toast err', style: { maxWidth: '92vw', textAlign: 'start', direction: 'rtl' } },
    h('b', {}, 'حصل خطأ: ' + msg),
    detail ? h('div', { style: { fontSize: '11.5px', opacity: '.8', marginTop: '4px', wordBreak: 'break-word' } }, detail) : null
  );
  el.onclick = () => el.remove();
  root.append(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .4s'; setTimeout(() => el.remove(), 420); }, 12000);
}

export function busy(on, text = '…') {
  const b = $('#busy');
  if (!b) return;
  $('#busy-text').textContent = text;
  b.classList.toggle('hidden', !on);
}
export async function withBusy(text, fn) {
  busy(true, text);
  try { return await fn(); } finally { busy(false); }
}

/* ---------- modal ---------- */
export function modal({ title, body, wide = false, footer = [], onClose }) {
  const back = h('div', { class: 'modal-back' });
  const box = h('div', { class: 'modal' + (wide ? ' wide' : '') });
  const close = () => { back.remove(); onClose && onClose(); };
  box.append(
    h('div', { class: 'modal-head' }, h('h3', {}, title), h('button', { class: 'icon-btn sm', onclick: close }, '✕')),
    h('div', { class: 'modal-body' }, body)
  );
  if (footer.length) box.append(h('div', { class: 'modal-foot' }, ...footer));
  back.append(box);
  back.addEventListener('click', e => { if (e.target === back) close(); });
  $('#modal-root').append(back);
  return { close, box };
}

export function confirmDialog(title, text, okLabel = 'تأكيد') {
  return new Promise(res => {
    let done = false;
    const ok = h('button', { class: 'btn primary' }, okLabel);
    const cancel = h('button', { class: 'btn' }, 'إلغاء');
    const m = modal({ title, body: h('p', { style: { margin: 0 } }, text), footer: [ok, cancel], onClose: () => { if (!done) res(false); } });
    ok.onclick = () => { done = true; m.close(); res(true); };
    cancel.onclick = () => { done = true; m.close(); res(false); };
  });
}

/* ---------- storage (IndexedDB) ---------- */
const DB_NAME = 'pdfmasterpro';
let dbp = null;
function db() {
  if (!dbp) dbp = new Promise((res, rej) => {
    const rq = indexedDB.open(DB_NAME, 1);
    rq.onupgradeneeded = () => {
      const d = rq.result;
      if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error);
  });
  return dbp;
}
async function tx(store, mode = 'readonly') {
  const d = await db();
  return d.transaction(store, mode).objectStore(store);
}
export async function idbPut(store, val, key) {
  const s = await tx(store, 'readwrite');
  return new Promise((res, rej) => { const r = s.put(val, key); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
}
export async function idbGet(store, key) {
  const s = await tx(store);
  return new Promise((res, rej) => { const r = s.get(key); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
export async function idbAll(store) {
  const s = await tx(store);
  return new Promise((res, rej) => { const r = s.getAll(); r.onsuccess = () => res(r.result || []); r.onerror = () => rej(r.error); });
}
export async function idbDel(store, key) {
  const s = await tx(store, 'readwrite');
  return new Promise((res, rej) => { const r = s.delete(key); r.onsuccess = () => res(); r.onerror = () => rej(r.error); });
}

/* serialize the current document for saving */
export async function serializeDoc() {
  const d = state.doc;
  if (!d) return null;
  const sources = {};
  for (const [id, s] of Object.entries(state.sources)) {
    sources[id] = { name: s.name, bytes: s.bytes, pageCount: s.pageCount };
  }
  return {
    id: d.id, name: d.name, createdAt: d.createdAt, updatedAt: Date.now(),
    pages: d.pages.map(p => ({ pid: p.pid, src: p.src, index: p.index, rot: p.rot, objs: p.objs })),
    sources,
    style: state.style,
    lastPage: d.lastPage || 0,
    zoom: state.zoom,
  };
}

export const saveDoc = debounce(async () => {
  try {
    const rec = await serializeDoc();
    if (!rec) return;
    await idbPut('docs', rec);
    state.dirty = false;
    const el = document.getElementById('save-ind');
    if (el) { el.textContent = 'محفوظ'; el.style.color = '#2ea86b'; }
    document.dispatchEvent(new CustomEvent('doc:saved'));
  } catch (e) { console.warn('save failed', e); }
}, 900);

export function markDirty() {
  state.dirty = true;
  const el = document.getElementById('save-ind');
  if (el) { el.textContent = 'بيتحفظ…'; el.style.color = '#e0a23a'; }
  saveDoc();
}

/* settings (device-local) */
export async function loadSettings() {
  try {
    const s = await idbGet('kv', 'settings');
    if (s) {
      if (s.style) Object.assign(state.style, s.style);
      if (s.lang) applyLang(s.lang);
      if (typeof s.dark === 'boolean') { state.dark = s.dark; document.body.classList.toggle('dark-page', s.dark); }
      if (s.viewMode) state.viewMode = s.viewMode;
      if (s.recentColors) recentColors = s.recentColors;
      if (s.palettes) palettes = s.palettes;
      if (s.lastDocId) state.lastDocId = s.lastDocId;
    }
  } catch (e) { /* ignore */ }
}
export const saveSettings = debounce(async () => {
  try {
    await idbPut('kv', {
      style: state.style, lang: L.lang, dark: state.dark, viewMode: state.viewMode,
      recentColors, palettes, lastDocId: state.doc ? state.doc.id : state.lastDocId,
    }, 'settings');
  } catch (e) { /* ignore */ }
}, 500);

export let recentColors = ['#c8102e', '#d4af6a', '#1a73e8', '#2ea86b', '#f4b400', '#000000'];
export let palettes = [{ name: 'افتراضي', colors: ['#000000', '#c8102e', '#d4af6a', '#1a73e8', '#2ea86b', '#ffffff'] }];
export function setRecentColors(v) { recentColors = v; }
export function setPalettes(v) { palettes = v; }

/* ---------- misc ---------- */
export function fmtBytes(n) {
  if (!n && n !== 0) return '—';
  const u = ['B', 'KB', 'MB', 'GB'];
  let i = 0; while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${n.toFixed(n < 10 && i > 0 ? 1 : 0)} ${u[i]}`;
}
export function fmtDate(ts) {
  const d = new Date(ts);
  return d.toLocaleDateString(L.lang === 'ar' ? 'ar-EG' : 'en-GB', { day: '2-digit', month: 'short' }) + ' · ' +
    d.toLocaleTimeString(L.lang === 'ar' ? 'ar-EG' : 'en-GB', { hour: '2-digit', minute: '2-digit' });
}
export function download(blob, name) {
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 8000);
}
export function isTouch() { return matchMedia('(pointer: coarse)').matches; }
