/* app.js — application wiring */
import {
  $, $$, state, h, uid, clamp, toast, busy, modal, confirmDialog, withBusy,
  applyLang, L, t, loadSettings, saveSettings, markDirty, saveDoc, serializeDoc, showError,
  idbAll, idbPut, idbDel, pushHistory, undo, redo, updateHistButtons, fmtBytes, fmtDate, download
} from './core.js';
import {
  loadSource, getSource, getPdfPage, layoutViewer, renderPageCanvas, rerenderAll, withPageLock,
  setZoom, zoomIn, zoomOut, fitZoom, setViewMode, scrollToPage, updatePageIndicator,
  searchDoc, gotoHit, paintSearchHighlights, pageDisplaySize, viewer, setDark, pageText
} from './viewer.js';
import {
  bindViewerPointer, renderOverlay, renderAllOverlays, clearSelection, deleteSelected,
  duplicateSelected, bringToFront, setSelectedStyle, editText, addImageObject, TOOL_DEFAULTS, selectObj
} from './annotate.js';
import { openColorStudio } from './color.js';
import { exportPdf, printPdf, buildPdf } from './export.js';
import * as T from './tools.js';
import { openMenu } from './menu.js';
import { openDiagnostics } from './diag.js';

window.__pdfjsOPS = null;

/* ================= boot ================= */
window.addEventListener('error', e => {
  const m = e.message || 'خطأ غير معروف';
  if (/ResizeObserver/.test(m)) return;
  showError(m, (e.filename || '') + ':' + (e.lineno || ''));
});
window.addEventListener('unhandledrejection', e => {
  const r = e.reason;
  const m = (r && (r.message || r.name)) || String(r);
  showError(m || 'وعد فشل', r && r.stack ? String(r.stack).split('\n')[1] || '' : '');
});

(async function boot() {
  await loadSettings();
  applyLang(L.lang);
  bindHome();
  bindEditor();
  renderRecent();
  const params = new URLSearchParams(location.search);
  if (params.get('doc')) openRecent(params.get('doc'));
  updateHistButtons();
  window.addEventListener('beforeunload', () => { if (state.doc) { saveDoc.flush(); } });
})();

/* ================= home ================= */
function bindHome() {
  const input = $('#file-input');
  $('#btn-open').onclick = () => input.click();
  $('#drop').onclick = () => input.click();
  input.onchange = async () => {
    const files = [...input.files];
    try { await openFiles(files); } finally { input.value = ''; }
  };
  const drop = $('#drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { if (e.dataTransfer?.files?.length) openFiles(e.dataTransfer.files); });
  $('#btn-new').onclick = () => newBlankDoc();
  $('#btn-imgs').onclick = () => imagesToPdfDialog();
  $('#btn-diag').onclick = () => openDiagnostics();
  $('#btn-lang').onclick = () => { applyLang(L.lang === 'ar' ? 'en' : 'ar'); saveSettings(); renderRecent(); };
  $('#btn-clear-recent').onclick = async () => {
    if (!(await confirmDialog('مسح السجل', 'هيتم مسح كل الملفات المحفوظة على الجهاز. متأكد؟', 'امسح'))) return;
    for (const d of await idbAll('docs')) await idbDel('docs', d.id);
    renderRecent();
  };
}

async function renderRecent() {
  const list = $('#recent-list');
  if (!list) return;
  const docs = (await idbAll('docs')).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  list.innerHTML = '';
  if (!docs.length) {
    list.append(h('div', { class: 'empty' }, 'مفيش ملفات محفوظة لسه. افتح ملف PDF وهيتحفظ هنا تلقائي.'));
    return;
  }
  for (const d of docs.slice(0, 12)) {
    const card = h('div', { class: 'rcard', onclick: () => openRecent(d.id) },
      h('div', { class: 'thumb', style: { display: 'grid', placeItems: 'center', color: '#c8102e', fontWeight: '800', fontSize: '13px' } }, 'PDF'),
      h('div', { class: 'meta' }, h('b', {}, d.name || 'مستند'), h('span', {}, `${d.pages?.length || 0} صفحة · ${fmtDate(d.updatedAt || d.createdAt)}`)),
      h('button', {
        class: 'x', onclick: async e => {
          e.stopPropagation();
          await idbDel('docs', d.id); renderRecent();
        }
      }, '✕')
    );
    list.append(card);
  }
}

async function openRecent(id) {
  const rec = await idbGetDoc(id);
  if (!rec) return toast('الملف مش موجود', 'err');
  await withBusy('بنفتح الملف…', async () => {
    state.sources = {};
    for (const [srcId, s] of Object.entries(rec.sources || {})) {
      const bytes = new Uint8Array(s.bytes);
      const info = await loadSource(bytes, s.name, undefined, srcId);
      state.sources[srcId] = { name: s.name, bytes, pageCount: info.pageCount };
    }
    state.doc = {
      id: rec.id, name: rec.name, createdAt: rec.createdAt, pages: rec.pages, lastPage: rec.lastPage || 0
    };
    histReset();
    showEditor();
    requestAnimationFrame(() => { layoutViewer(); if (rec.lastPage) scrollToPage(rec.lastPage, false); });
  });
}
async function idbGetDoc(id) { const all = await idbAll('docs'); return all.find(d => d.id === id); }
function histReset() { /* history cleared on new doc */ import('./core.js').then(m => { m.hist.undo.length = 0; m.hist.redo.length = 0; updateHistButtons(); }); }

/* ================= open files ================= */
export async function openFiles(fileList, { append = false } = {}) {
  const files = [...fileList].filter(f => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!files.length) return toast('اختار ملف PDF', 'err');
  busy(true, files.length > 1 ? `بنفتح ${files.length} ملفات…` : 'بنفتح الملف…');
  const bufs = [];
  try {
    for (const f of files) {
      try {
        bufs.push({ file: f, bytes: new Uint8Array(await f.arrayBuffer()) });
      } catch (e) {
        showError('مش قادر أقرأ الملف من الجهاز', `${f.name}: ${e && e.message ? e.message : e}`);
      }
    }
  } finally { busy(false); }
  if (!bufs.length) { showError('الملف مش مقروء', 'جرّب تختار الملف من تطبيق «الملفات» أو نزّله على الجهاز الأول'); return; }
  await withBusy(files.length > 1 ? `بنفتح ${files.length} ملفات…` : 'بنفتح الملف…', async () => {
    const pagesNew = [];
    for (const { file: f, bytes: buf } of bufs) {
      let info = null;
      try {
        info = await loadSource(buf, f.name);
      } catch (e) {
        if (String(e?.name).includes('Password')) {
          const pw = await askPassword(f.name);
          if (pw === null) continue;
          try { info = await loadSource(buf, f.name, pw); }
          catch (err) { toast('كلمة السر غلط', 'err'); continue; }
        } else {
          showError(`مش قادر أفتح ${f.name}`, e && e.message ? e.message : String(e));
          continue;
        }
      }
      state.sources[info.id] = { name: f.name, bytes: buf, pageCount: info.pageCount };
      for (let i = 0; i < info.pageCount; i++) pagesNew.push({ pid: uid(), src: info.id, index: i, rot: 0, objs: [] });
      if (!state.doc || !append) state.doc = state.doc && append ? state.doc : { id: uid(), name: f.name.replace(/\.pdf$/i, ''), createdAt: Date.now(), pages: [], lastPage: 0 };
    }
    if (!pagesNew.length) return;
    if (append && state.doc) {
      state.doc.pages.push(...pagesNew);
      pushHistory('add pages');
      markDirty();
      layoutViewer();
      renderThumbs();
      renderAllOverlays();
      toast(`اتضاف ${pagesNew.length} صفحة`, 'ok');
    } else {
      state.doc = { id: uid(), name: files[0].name.replace(/\.pdf$/i, ''), createdAt: Date.now(), pages: pagesNew, lastPage: 0 };
      histReset();
      showEditor();
      requestAnimationFrame(() => layoutViewer());
      markDirty();
    }
  });
}
window.openFiles = openFiles;

function askPassword(name) {
  return new Promise(res => {
    const inp = h('input', { type: 'password', placeholder: 'كلمة سر الملف', style: { width: '100%' } });
    const ok = h('button', { class: 'btn primary' }, 'فتح');
    const cancel = h('button', { class: 'btn' }, 'إلغاء');
    let done = false;
    const m = modal({ title: 'الملف محمي', body: h('div', { class: 'field' }, h('label', {}, `${name} محتاج كلمة سر`), inp), footer: [ok, cancel], onClose: () => { if (!done) res(null); } });
    ok.onclick = () => { done = true; m.close(); res(inp.value); };
    cancel.onclick = () => { done = true; m.close(); res(null); };
    setTimeout(() => inp.focus(), 80);
  });
}

export async function newBlankDoc() {
  state.sources = {};
  state.doc = { id: uid(), name: 'مستند جديد', createdAt: Date.now(), pages: [{ pid: uid(), src: null, index: 0, rot: 0, objs: [], blankW: 595, blankH: 842 }], lastPage: 0 };
  histReset();
  showEditor();
  requestAnimationFrame(() => layoutViewer());
  markDirty();
}

export async function imagesToPdfDialog() {
  const inp = h('input', { type: 'file', accept: 'image/*', multiple: true });
  const mode = h('select', {}, h('option', { value: 'fit' }, 'صفحة بمقاس الصورة'), h('option', { value: 'a4' }, 'صفحة A4'));
  const body = h('div', {}, h('div', { class: 'field' }, h('label', {}, 'اختار الصور'), inp), h('div', { class: 'field' }, h('label', {}, 'نوع الصفحة'), mode));
  const go = h('button', { class: 'btn primary' }, 'إنشاء PDF');
  const m = modal({ title: 'صور ← PDF', body, footer: [go] });
  go.onclick = async () => {
    if (!inp.files?.length) return toast('اختار صور الأول', 'err');
    m.close();
    await withBusy('بنحوّل الصور…', async () => {
      const bytes = await T.imagesToPdf([...inp.files], { pageMode: mode.value });
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const name = 'images-' + Date.now() + '.pdf';
      download(blob, name);
      toast('تم إنشاء الملف', 'ok');
      const buf = new Uint8Array(await blob.arrayBuffer());
      const info = await loadSource(buf, name);
      state.sources[info.id] = { name, bytes: buf, pageCount: info.pageCount };
      state.doc = { id: uid(), name: name.replace(/\.pdf$/, ''), createdAt: Date.now(), pages: Array.from({ length: info.pageCount }, (_, i) => ({ pid: uid(), src: info.id, index: i, rot: 0, objs: [] })), lastPage: 0 };
      histReset(); showEditor(); requestAnimationFrame(() => layoutViewer()); markDirty();
    });
  };
}

/* ================= editor ================= */
function showEditor() {
  $('#home').classList.add('hidden');
  $('#editor').classList.remove('hidden');
  $('#doc-name').value = state.doc.name || 'مستند';
  updateMeta();
  renderThumbs();
  bindViewerPointer();
  syncToolUI();
}
function goHome() {
  if (state.doc) saveDoc.flush();
  $('#editor').classList.add('hidden');
  $('#home').classList.remove('hidden');
  renderRecent();
}
function updateMeta() {
  const el = $('#doc-meta');
  if (!el || !state.doc) return;
  const pages = state.doc.pages.length;
  let bytes = 0;
  for (const s of Object.values(state.sources)) bytes += s.bytes.length;
  el.textContent = `${pages} صفحة · ${fmtBytes(bytes)}`;
}

function bindEditor() {
  $('#btn-home').onclick = goHome;
  $('#btn-undo').onclick = () => { if (!undo()) toast('مفيش حاجة نتراجع عنها'); };
  $('#btn-redo').onclick = () => { if (!redo()) toast('مفيش حاجة نعيدها'); };
  $('#btn-zoom-in').onclick = zoomIn;
  $('#btn-zoom-out').onclick = zoomOut;
  $('#btn-zoom-fit').onclick = fitZoom;
  $('#btn-view-mode').onclick = () => setViewMode(state.viewMode === 'two' ? 'single' : 'two');
  $('#btn-search').onclick = () => { $('#searchbar').classList.toggle('hidden'); if (!$('#searchbar').classList.contains('hidden')) $('#search-input').focus(); };
  $('#search-close').onclick = () => { $('#searchbar').classList.add('hidden'); state.search.hits = []; paintSearchHighlights(); };
  $('#search-next').onclick = () => gotoHit(1);
  $('#search-prev').onclick = () => gotoHit(-1);
  let st;
  $('#search-input').addEventListener('input', e => {
    clearTimeout(st);
    const q = e.target.value.trim();
    st = setTimeout(async () => {
      if (!q) { state.search.hits = []; $('#search-count').textContent = '0'; paintSearchHighlights(); return; }
      const hits = await searchDoc(q);
      $('#search-count').textContent = String(hits.length);
      if (hits.length) gotoHit(0);
    }, 260);
  });
  $('#search-input').addEventListener('keydown', e => { if (e.key === 'Enter') gotoHit(e.shiftKey ? -1 : 1); });

  $('#btn-export').onclick = () => exportDialog();
  $('#btn-menu').onclick = () => openMenu();
  $('#btn-close-side').onclick = () => $('#sidebar').classList.remove('open');
  $('#btn-insert-blank').onclick = () => {
    pushHistory('blank');
    state.doc.pages.splice((state.doc.lastPage || 0) + 1, 0, { pid: uid(), src: null, index: 0, rot: 0, objs: [], blankW: 595, blankH: 842 });
    markDirty(); layoutViewer(); renderThumbs();
  };
  $('#btn-add-pdf').onclick = () => {
    const inp = h('input', { type: 'file', accept: 'application/pdf', multiple: true });
    inp.onchange = () => openFiles(inp.files, { append: true });
    inp.click();
  };
  $('#doc-name').addEventListener('change', e => { state.doc.name = e.target.value.trim() || 'مستند'; markDirty(); });

  // toolbar
  $$('#toolbar .tool').forEach(btn => btn.onclick = () => setTool(btn.dataset.tool));
  // options
  $('#opt-color').onclick = () => {
    openColorStudio(state.style.color, {
      onLive: (hex, op) => {
        state.style.color = hex; state.style.opacity = op;
        updateColorChip();
        if (state.selected) setSelectedStyle({ color: hex, opacity: op });
        saveSettings();
      },
      onDone: () => saveSettings(),
    });
  };
  $('#opt-size').addEventListener('input', e => {
    state.style.size = +e.target.value;
    applyStyleLive('size');
  });
  $('#opt-opacity').addEventListener('input', e => {
    state.style.opacity = +e.target.value;
    if (state.selected) setSelectedStyle({ opacity: state.style.opacity });
  });
  $('#opt-font').addEventListener('change', e => {
    state.style.font = e.target.value;
    applyStyleLive('font');
  });
  $('#opt-shape-kind').onclick = () => {
    const order = ['rect', 'ellipse', 'line', 'arrow'];
    state.style.shape = order[(order.indexOf(state.style.shape) + 1) % order.length];
    $('#opt-shape-kind').textContent = { rect: '▭', ellipse: '◯', line: '╱', arrow: '➚' }[state.style.shape];
    saveSettings();
  };
  $('#opt-fill').onclick = () => {
    state.style.fill = !state.style.fill;
    $('#opt-fill').classList.toggle('on', state.style.fill);
    if (state.selected && state.selected.obj.type === 'shape') setSelectedStyle({ fill: state.style.fill });
  };
  $('#opt-delete').onclick = () => { if (!deleteSelected()) toast('اختار عنصر الأول'); };
  $('#opt-dup').onclick = () => duplicateSelected();
  $('#opt-front').onclick = () => bringToFront();

  // scroll
  const v = viewer();
  v.addEventListener('scroll', () => { updatePageIndicator(); }, { passive: true });

  // selection → options
  document.addEventListener('sel:changed', () => {
    const has = !!state.selected;
    $('#opt-delete').classList.toggle('hidden', !has);
    $('#opt-dup').classList.toggle('hidden', !has);
    $('#opt-front').classList.toggle('hidden', !has);
    if (has) syncOptionsFromObj();
  });
  document.addEventListener('tool:signature', e => openSignaturePad(e.detail));
  document.addEventListener('doc:changed', () => { layoutViewer(); renderThumbs(); renderAllOverlays(); });
  document.addEventListener('page:rendered', e => { renderOverlay(viewer()?.querySelector(`.page-box[data-pid="${e.detail.pid}"]`)); });
  document.addEventListener('viewer:rerendered', () => { renderAllOverlays(); paintSearchHighlights(); });
  document.addEventListener('viewer:laidout', () => { renderAllOverlays(); paintSearchHighlights(); renderThumbs(); });
  document.addEventListener('doc:saved', () => { const el = $('#save-ind'); if (el) el.textContent = 'محفوظ'; });

  // keyboard
  window.addEventListener('keydown', e => {
    if (!state.doc) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || e.target.isContentEditable) return;
    const meta = e.ctrlKey || e.metaKey;
    if (meta && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? redo() : undo(); }
    else if (meta && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); }
    else if (meta && e.key.toLowerCase() === 's') { e.preventDefault(); exportDialog(); }
    else if (meta && e.key.toLowerCase() === 'f') { e.preventDefault(); $('#btn-search').click(); }
    else if (e.key === 'Delete' || e.key === 'Backspace') { if (state.selected) { e.preventDefault(); deleteSelected(); } }
    else if (e.key === 'Escape') { clearSelection(); $('#searchbar').classList.add('hidden'); }
    else if (e.key === '+' || e.key === '=') zoomIn();
    else if (e.key === '-') zoomOut();
  });
}

/* ---------- tools ---------- */
export function setTool(tool) {
  state.tool = tool;
  $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
  const opts = $('#toolopts');
  const show = tool !== 'select';
  opts.classList.toggle('hidden', !show);
  applyChromeHeights(show);
  $('#font-field').classList.toggle('hidden', tool !== 'text');
  $('#opt-shape-kind').classList.toggle('hidden', !(tool === 'shape' || tool === 'arrow'));
  $('#opt-fill').classList.toggle('hidden', tool !== 'shape');
  const d = TOOL_DEFAULTS[tool];
  if (d && tool !== 'shape' && tool !== 'arrow' && tool !== 'cover') {
    state.style.size = d.size; state.style.opacity = d.opacity;
    $('#opt-size').value = d.size; $('#opt-opacity').value = d.opacity;
  }
  $('#opt-size').max = tool === 'highlighter' ? 60 : (tool === 'eraser' ? 60 : 80);
  if (tool === 'text') { state.style.size = 16; $('#opt-size').max = 80; $('#opt-size').value = 16; }
  updateColorChip();
  $$('.page-box .annot-layer').forEach(l => {
    l.style.touchAction = tool === 'select' ? 'pan-y' : 'none';
    l.classList.toggle('pen-mode', tool !== 'select');
  });
  if (tool === 'select') clearSelection();
  saveSettings();
  document.dispatchEvent(new CustomEvent('tool:changed', { detail: { tool } }));
}
export function applyChromeHeights(optsVisible) {
  const mobile = matchMedia('(max-width: 760px)').matches;
  const base = mobile ? 112 : 64;
  const opts = mobile ? 54 : 52;
  document.documentElement.style.setProperty('--tb-h', (base + (optsVisible ? opts : 0)) + 'px');
}
window.addEventListener('resize', () => applyChromeHeights(!$('#toolopts').classList.contains('hidden')));

function syncToolUI() {
  $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === state.tool));
  updateColorChip();
  $('#opt-size').value = state.style.size;
  $('#opt-opacity').value = state.style.opacity;
  $('#opt-font').value = state.style.font;
  $('#opt-shape-kind').textContent = { rect: '▭', ellipse: '◯', line: '╱', arrow: '➚' }[state.style.shape] || '▭';
  $('#opt-fill').classList.toggle('on', !!state.style.fill);
}
function updateColorChip() {
  const chip = $('#opt-color');
  if (!chip) return;
  chip.querySelector('.dot').style.background = state.style.color;
  $('#opt-color-label').textContent = state.style.color.toUpperCase();
}
function syncOptionsFromObj() {
  const o = state.selected?.obj;
  if (!o) return;
  if (o.color) { state.style.color = o.color; updateColorChip(); }
  if (o.opacity !== undefined) { state.style.opacity = o.opacity; $('#opt-opacity').value = o.opacity; }
  if (o.width !== undefined) { state.style.size = o.width; $('#opt-size').value = Math.round(o.width); }
  if (o.size !== undefined && o.type === 'text') { $('#opt-size').value = Math.round(o.size); }
}
function applyStyleLive(kind = 'size') {
  if (state.selected) {
    const o = state.selected.obj;
    const patch = {};
    if (kind === 'size') {
      if (o.type === 'ink' || o.type === 'line' || o.type === 'shape') patch.width = state.style.size;
      if (o.type === 'text') patch.size = state.style.size;
    }
    if (kind === 'font' && o.type === 'text') patch.font = state.style.font;
    if (Object.keys(patch).length) setSelectedStyle(patch);
  }
  updateColorChip();
  saveSettings();
}

/* ---------- thumbnails ---------- */
export async function renderThumbs() {
  const wrap = $('#thumbs');
  if (!wrap || !state.doc) return;
  wrap.innerHTML = '';
  state.doc.pages.forEach((p, i) => {
    const item = h('div', { class: 'thumb-item', 'data-idx': i, onclick: () => scrollToPage(i) });
    const c = h('canvas', { width: 120, height: 160 });
    item.append(c);
    item.append(h('span', { class: 'num' }, String(i + 1)));
    item.append(h('div', { class: 'tact' },
      h('button', { title: 'تدوير', onclick: e => { e.stopPropagation(); rotatePage(i); } }, '⟳'),
      h('button', { title: 'حذف', onclick: e => { e.stopPropagation(); deletePage(i); } }, '🗑'),
      h('button', { title: 'فوق', onclick: e => { e.stopPropagation(); movePage(i, -1); } }, '↑'),
      h('button', { title: 'تحت', onclick: e => { e.stopPropagation(); movePage(i, 1); } }, '↓')
    ));
    wrap.append(item);
    drawThumb(p, c);
  });
}
async function drawThumb(p, canvas) {
  try {
    let vp, renderer;
    if (p.src) {
      const pg = await getPdfPage(p.src, p.index);
      const rot = (pg.rotate + (p.rot || 0)) % 360;
      vp = pg.getViewport({ scale: 1, rotation: rot });
      const scale = Math.min(120 / vp.width, 160 / vp.height);
      vp = pg.getViewport({ scale, rotation: rot });
      canvas.width = Math.floor(vp.width); canvas.height = Math.floor(vp.height);
      const ctx = canvas.getContext('2d');
      ctx.direction = 'ltr';
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      await withPageLock(`${p.src}:${p.index}`, () => pg.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise);
    } else {
      canvas.width = 120; canvas.height = 160;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 120, 160);
    }
  } catch (e) { /* ignore */ }
}

export function rotatePage(i, dir = 1) {
  pushHistory('rotate');
  const p = state.doc.pages[i];
  p.rot = ((p.rot || 0) + 90 * dir + 360) % 360;
  rotateObjs(p, dir);
  markDirty();
  layoutViewer();
}
function rotateObjs(p, dir) {
  for (const o of p.objs) {
    if (o.type === 'ink') o.points = o.points.map(([x, y]) => dir > 0 ? [1 - y, x] : [y, 1 - x]);
    else if (o.type === 'line') { const a = rotPt(o.x1, o.y1, dir), b = rotPt(o.x2, o.y2, dir); o.x1 = a[0]; o.y1 = a[1]; o.x2 = b[0]; o.y2 = b[1]; }
    else if (o.type === 'note') { const a = rotPt(o.x, o.y, dir); o.x = a[0]; o.y = a[1]; }
    else {
      const nx = dir > 0 ? 1 - o.y - o.h : o.y;
      const ny = dir > 0 ? o.x : 1 - o.x - o.w;
      o.x = nx; o.y = ny;
      const w = o.w; o.w = o.h; o.h = w;
      o.rot = ((o.rot || 0) + 90 * dir + 360) % 360;
    }
  }
}
function rotPt(x, y, dir) { return dir > 0 ? [1 - y, x] : [y, 1 - x]; }

export function deletePage(i) {
  if (state.doc.pages.length === 1) return toast('مش هينفع تمسح آخر صفحة', 'err');
  pushHistory('delete page');
  state.doc.pages.splice(i, 1);
  markDirty(); layoutViewer();
}
export function movePage(i, dir) {
  const j = i + dir;
  if (j < 0 || j >= state.doc.pages.length) return;
  pushHistory('move page');
  const [p] = state.doc.pages.splice(i, 1);
  state.doc.pages.splice(j, 0, p);
  markDirty(); layoutViewer();
}

/* ---------- export dialog ---------- */
export function exportDialog() {
  const q = h('select', {}, h('option', { value: '2' }, 'جودة متوسطة (أسرع)'), h('option', { value: '3', selected: 'selected' }, 'جودة عالية (موصى به)'), h('option', { value: '4' }, 'جودة قصوى (أكبر حجم)'));
  const name = h('input', { type: 'text', value: state.doc.name || 'document' });
  const body = h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'اسم الملف'), name),
    h('div', { class: 'field' }, h('label', {}, 'جودة النص المضاف'), q),
    h('p', { class: 'hint' }, 'التعديلات بتتحول لطبقة فوق الصفحة الأصلية. النص الأصلي في الملف بيفضل كما هو وقابل للبحث.')
  );
  const save = h('button', { class: 'btn primary' }, 'حفظ / تنزيل');
  const share = h('button', { class: 'btn' }, 'مشاركة');
  const print = h('button', { class: 'btn' }, 'طباعة');
  const m = modal({ title: 'حفظ الملف', body, footer: [save, share, print] });
  const nm = () => { state.doc.name = name.value.trim() || 'document'; return state.doc.name; };
  save.onclick = async () => { nm(); m.close(); await exportPdf({ quality: +q.value }); markDirty(); };
  share.onclick = async () => { nm(); m.close(); await exportPdf({ quality: +q.value, share: true }); };
  print.onclick = async () => { m.close(); await withBusy('بنجهّز الطباعة…', () => printPdf()); };
}

/* ---------- signature ---------- */
export function openSignaturePad({ idx, at }) {
  const canvas = h('canvas', { class: 'sig-pad', width: 900, height: 340 });
  const body = h('div', {}, canvas, h('p', { class: 'hint' }, 'اكتب توقيعك بالصباع أو الماوس.'));
  const clear = h('button', { class: 'btn' }, 'مسح');
  const use = h('button', { class: 'btn primary' }, 'إضافة التوقيع');
  const m = modal({ title: 'توقيع إلكتروني', body, footer: [use, clear], wide: true });
  const ctx = canvas.getContext('2d');
  ctx.lineWidth = 3; ctx.lineCap = 'round'; ctx.strokeStyle = '#111';
  let drawing = false, has = false;
  const pos = e => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
  canvas.addEventListener('pointerdown', e => { drawing = true; has = true; canvas.setPointerCapture(e.pointerId); const [x, y] = pos(e); ctx.beginPath(); ctx.moveTo(x, y); });
  canvas.addEventListener('pointermove', e => { if (!drawing) return; const [x, y] = pos(e); ctx.lineTo(x, y); ctx.stroke(); });
  canvas.addEventListener('pointerup', () => { drawing = false; });
  clear.onclick = () => { ctx.clearRect(0, 0, canvas.width, canvas.height); has = false; };
  use.onclick = () => {
    if (!has) return toast('ارسم التوقيع الأول', 'err');
    const dataUrl = canvas.toDataURL('image/png');
    addImageObject(idx, dataUrl, at, { w: 0.28, h: 0.11 });
    m.close();
    toast('اتضاف التوقيع — تقدر تحركه بأداة التحديد', 'ok');
  };
}

/* re-export for menu */
export { exportPdf, buildPdf, T };

/* exposed for automated testing */
window.__state = state;
window.__doc = () => state.doc;
