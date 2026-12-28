/* app.js — application wiring */
import {
  $, $$, state, h, uid, clamp, toast, busy, modal, confirmDialog, withBusy,
  applyLang, L, t, loadSettings, saveSettings, markDirty, saveDoc, serializeDoc, showError, recentColors, palettes,
  idbAll, idbPut, idbDel, pushHistory, undo, redo, updateHistButtons, fmtBytes, fmtDate, download
} from './core.js';
import {
  loadSource, getSource, getPdfPage, layoutViewer, renderPageCanvas, rerenderAll, withPageLock,
  setZoom, zoomIn, zoomOut, fitZoom, setViewMode, scrollToPage, updatePageIndicator, bindPinch, setTextSelectMode,
  searchDoc, gotoHit, paintSearchHighlights, pageDisplaySize, viewer, setDark, pageText
} from './viewer.js';
import {
  bindViewerPointer, renderOverlay, renderAllOverlays, clearSelection, deleteSelected, clearMulti, deleteMulti,
  duplicateSelected, bringToFront, setSelectedStyle, editText, addImageObject, TOOL_DEFAULTS, selectObj,
  SHAPES, SHAPE_LABEL, shapePolygon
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
  const swSecure = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
  if ('serviceWorker' in navigator && swSecure) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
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
    if (rec.style) Object.assign(state.style, rec.style);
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

/* ---------- line icons ---------- */
const ICONS = {
  select: '<path d="M4 3l7 17 2.2-6.6L20 11z"/>',
  text: '<path d="M4 6V4h16v2M12 4v16M8 20h8"/>',
  pen: '<path d="M3 21l3.5-1 11-11a2.1 2.1 0 0 0-3-3l-11 11z"/><path d="M14.5 6.5l3 3"/>',
  pencil: '<path d="M4 20l4-1 10-10-3-3L5 16z"/><path d="M14 6l3 3"/><path d="M4 20l1-4"/>',
  highlighter: '<path d="M5 15l4 4 9-9-4-4z"/><path d="M3 21h7"/>',
  eraser: '<path d="M7 20h13"/><path d="M4 15l7-7 6 6-5 5H7z"/>',
  underline: '<path d="M7 4v7a5 5 0 0 0 10 0V4"/><path d="M5 20h14"/>',
  strike: '<path d="M5 12h14"/><path d="M8 7a4 4 0 0 1 8 0"/><path d="M8 17a4 4 0 0 0 8 0"/>',
  shape: '<rect x="3" y="3" width="10" height="10" rx="1.5"/><circle cx="16" cy="16" r="5"/>',
  arrow: '<path d="M4 20L20 4"/><path d="M14 4h6v6"/>',
  signature: '<path d="M3 17c4 0 4-9 7-9s2 7 5 7 3-4 6-4"/><path d="M4 21h16"/>',
  note: '<path d="M4 4h16v11l-5 5H4z"/><path d="M15 20v-5h5"/>',
  cover: '<rect x="3" y="5" width="18" height="14" rx="2" stroke-dasharray="3 3"/>',
};

/* ================= editor ================= */
function paintToolIcons() {
  $$('#toolbar .tool').forEach(btn => {
    const name = btn.dataset.tool;
    const span = btn.querySelector('span');
    if (span && ICONS[name] && !span.dataset.svg) {
      span.innerHTML = `<svg viewBox="0 0 24 24">${ICONS[name]}</svg>`;
      span.dataset.svg = '1';
    }
  });
}

function showEditor() {
  $('#home').classList.add('hidden');
  $('#editor').classList.remove('hidden');
  $('#doc-name').value = state.doc.name || 'مستند';
  updateMeta();
  renderThumbs();
  bindViewerPointer();
  paintToolIcons();
  buildQuickBars();
  syncToolUI();
  applyChromeHeights();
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
  bindPinch();
  $('#psel-rotate').onclick = rotateSelectedPages;
  $('#psel-dup').onclick = duplicateSelectedPages;
  $('#psel-del').onclick = deleteSelectedPages;
  $('#psel-clear').onclick = clearPageSel;
  $('#btn-textsel').onclick = () => {
    const on = !document.body.classList.contains('text-select');
    setTextSelectMode(on);
    if (on) { setTool('select'); toast('اسحب على النص لتحديده، وبعدين Ctrl+C للنسخ'); }
  };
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
  $('#btn-add-image').onclick = () => {
    const inp = h('input', { type: 'file', accept: 'image/*', multiple: true, style: 'position:fixed;left:-9999px;top:0' });
    document.body.append(inp);
    inp.onchange = async () => {
      const files = [...inp.files].filter(f => f.type.startsWith('image/'));
      if (!files.length) return;
      pushHistory('image pages');
      let at = (state.doc.lastPage || 0);
      for (const f of files) {
        const dataUrl = await new Promise(res => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(f); });
        const dim = await new Promise(res => { const im = new Image(); im.onload = () => res({ w: im.naturalWidth, h: im.naturalHeight }); im.onerror = () => res({ w: 595, h: 842 }); im.src = dataUrl; });
        const W = 595;
        const H = Math.max(200, Math.min(2000, Math.round(W * (dim.h / Math.max(1, dim.w)))));
        at += 1;
        state.doc.pages.splice(at, 0, {
          pid: uid(), src: null, index: 0, rot: 0, blankW: W, blankH: H,
          objs: [{ id: uid(), type: 'image', x: 0, y: 0, w: 1, h: 1, src: dataUrl, rot: 0, opacity: 100 }]
        });
      }
      markDirty(); layoutViewer(); renderThumbs();
      toast(`اتضافت ${files.length} صفحة صورة`);
      inp.remove();
    };
    inp.click();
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
    updateFontPreview();
  });
  $('#opt-opacity').addEventListener('input', e => {
    state.style.opacity = +e.target.value;
    if (state.selected) setSelectedStyle({ opacity: state.style.opacity });
  });
  $('#opt-font').addEventListener('change', e => {
    state.style.font = e.target.value;
    applyStyleLive('font');
    updateFontPreview();
  });
  $('#opt-shape-kind').onclick = () => toggleShapePicker();
  const tf = (key, el, on, off) => {
    el.onclick = () => {
      state.style[key] = !state.style[key];
      el.classList.toggle('on', !!state.style[key]);
      if (state.selected && state.selected.obj.type === 'text') setSelectedStyle({ [key]: state.style[key] });
      updateFontPreview();
      saveSettings();
    };
  };
  tf('bold', $('#tf-bold'));
  tf('italic', $('#tf-italic'));
  tf('underline', $('#tf-underline'));
  $('#tf-align').onclick = () => {
    const order = ['start', 'center', 'end'];
    state.style.align = order[(order.indexOf(state.style.align || 'start') + 1) % order.length];
    $('#tf-align').textContent = { start: 'بداية', center: 'وسط', end: 'نهاية' }[state.style.align];
    if (state.selected && state.selected.obj.type === 'text') setSelectedStyle({ align: state.style.align });
    saveSettings();
  };
  $('#tf-dir').onclick = () => {
    const order = ['auto', 'rtl', 'ltr'];
    state.style.dir = order[(order.indexOf(state.style.dir || 'auto') + 1) % order.length];
    $('#tf-dir').textContent = state.style.dir.toUpperCase();
    if (state.selected && state.selected.obj.type === 'text') setSelectedStyle({ dir: state.style.dir });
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
    else if (e.key === 'Delete' || e.key === 'Backspace') {
      if (state.selected) { e.preventDefault(); deleteSelected(); }
      else if (state.multi && state.multi.ids.length) { e.preventDefault(); deleteMulti(); }
    }
    else if (e.key === 'Escape') { clearSelection(); clearMulti(); setTextSelectMode(false); $('#searchbar').classList.add('hidden'); }
    else if (e.key === '+' || e.key === '=') zoomIn();
    else if (e.key === '-') zoomOut();
  });
}

/* ---------- tools ---------- */
export function setTool(tool) {
  state.tool = tool;
  $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === tool));
  const opts = $('#toolopts');
  const selectLike = ['select', 'lasso', 'marquee'].includes(tool);
  const show = !selectLike;
  opts.classList.toggle('hidden', !show);
  applyChromeHeights();
  $('#font-field').classList.toggle('hidden', tool !== 'text');
  const tfEl = $('#text-format');
  if (tfEl) tfEl.classList.toggle('hidden', tool !== 'text');
  const emEl = $('#opt-eraser-mode');
  if (emEl) {
    emEl.classList.toggle('hidden', tool !== 'eraser');
    emEl.textContent = 'ممحاة: ' + (state.style.eraserMode === 'stroke' ? 'بالخط' : 'جزئي');
  }
  const pr = document.querySelector('.pen-presets');
  if (pr) pr.classList.toggle('hidden', !['pen', 'pencil', 'highlighter'].includes(tool));
  $('#opt-shape-kind').classList.toggle('hidden', !(tool === 'shape' || tool === 'arrow'));
  if (tool === 'shape' || tool === 'arrow') { toggleShapePicker(true); }
  else { toggleShapePicker(false); }
  $('#opt-fill').classList.toggle('hidden', tool !== 'shape');
  const d = TOOL_DEFAULTS[tool];
  if (d && tool !== 'shape' && tool !== 'arrow' && tool !== 'cover') {
    state.style.size = d.size; state.style.opacity = d.opacity;
    $('#opt-size').value = d.size; $('#opt-opacity').value = d.opacity;
  }
  $('#opt-size').max = tool === 'highlighter' ? 60 : (tool === 'eraser' ? 60 : 80);
  if (tool === 'text') { state.style.size = 16; $('#opt-size').max = 80; $('#opt-size').value = 16; }
  updateFontPreview();
  updateColorChip();
  $$('.page-box .annot-layer').forEach(l => {
    l.style.touchAction = selectLike ? 'pan-y' : 'none';
    l.classList.toggle('pen-mode', !selectLike);
  });
  if (tool === 'lasso' || tool === 'marquee') { clearSelection(); clearMulti(); }
  else if (tool === 'select') { clearSelection(); }
  else { clearSelection(); clearMulti(); }
  saveSettings();
  document.dispatchEvent(new CustomEvent('tool:changed', { detail: { tool } }));
}
export function applyChromeHeights() {
  requestAnimationFrame(() => {
    const tb = document.getElementById('toolbar');
    const opts = document.getElementById('toolopts');
    const tbH = tb ? tb.offsetHeight : 64;
    const optsH = opts && !opts.classList.contains('hidden') ? opts.offsetHeight + 8 : 0;
    const root = document.documentElement.style;
    root.setProperty('--tb-base', tbH + 'px');
    root.setProperty('--tb-h', (tbH + optsH + 8) + 'px');
  });
}
window.addEventListener('resize', () => applyChromeHeights());

let shapePickerEl = null;
export function toggleShapePicker(force) {
  if (!shapePickerEl) shapePickerEl = buildShapePicker();
  const show = force === undefined ? shapePickerEl.classList.contains('hidden') : force;
  shapePickerEl.classList.toggle('hidden', !show);
}
function shapeIconSVG(shape) {
  const pts = shapePolygon(shape, 2, 2, 22, 22).map(p => p.map(v => v.toFixed(1)).join(',')).join(' ');
  if (shape === 'ellipse' || shape === 'circle') return `<svg viewBox="0 0 26 26"><ellipse cx="13" cy="13" rx="10" ry="10"/></svg>`;
  if (shape === 'line') return `<svg viewBox="0 0 26 26"><line x1="3" y1="23" x2="23" y2="3"/></svg>`;
  return `<svg viewBox="0 0 26 26"><polygon points="${pts}"/></svg>`;
}
function buildShapePicker() {
  const grid = h('div', { class: 'shape-picker hidden' });
  SHAPES.forEach(shape => {
    const b = h('button', { class: state.style.shape === shape ? 'on' : '', title: SHAPE_LABEL[shape], 'data-shape': shape });
    b.innerHTML = shapeIconSVG(shape);
    b.append(h('div', { class: 'lbl' }, SHAPE_LABEL[shape]));
    b.onclick = () => {
      state.style.shape = shape;
      grid.querySelectorAll('button').forEach(x => x.classList.toggle('on', x.dataset.shape === shape));
      updateShapeChip();
      saveSettings();
      toggleShapePicker(false);
    };
    grid.append(b);
  });
  document.body.append(grid);
  return grid;
}
function updateShapeChip() {
  const chip = $('#opt-shape-kind');
  if (chip) {
    chip.innerHTML = shapeIconSVG(state.style.shape);
    chip.querySelector('svg').style.width = '18px';
    chip.querySelector('svg').style.height = '18px';
    chip.title = SHAPE_LABEL[state.style.shape] || 'الشكل';
  }
}

function buildQuickBars() {
  const opts = $('#toolopts');
  if (!opts || opts.dataset.built === '1') return;
  opts.dataset.built = '1';
  // quick colours (recent + favourites)
  const quick = h('div', { class: 'quick-colors' });
  const paintQuick = () => {
    quick.innerHTML = '';
    const list = [...new Set([...recentColors.slice(0, 5), ...(palettes[0]?.colors || []).slice(0, 4)])];
    list.forEach(c => {
      const b = h('button', { class: 'qc' + (c.toLowerCase() === state.style.color.toLowerCase() ? ' on' : ''), style: { background: c }, title: c });
      b.onclick = () => { state.style.color = c; updateColorChip(); applyStyleLive('color'); if (state.selected) setSelectedStyle({ color: c }); paintQuick(); };
      quick.append(b);
    });
    const add = h('button', { class: 'qc add', title: 'لوحة الألوان الكاملة' }, '＋');
    add.onclick = () => $('#opt-color').click();
    quick.append(add);
  };
  paintQuick();
  opts.prepend(quick);
  document.addEventListener('palette:changed', paintQuick);
  // pen presets
  const presets = h('div', { class: 'presets pen-presets' },
    h('button', { 'data-preset': 'pen' }, 'قلم'),
    h('button', { 'data-preset': 'pencil' }, 'رصاص'),
    h('button', { 'data-preset': 'highlighter' }, 'ماركر')
  );
  presets.querySelectorAll('button').forEach(b => {
    b.onclick = () => {
      const p = b.dataset.preset;
      setTool(p);
      presets.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    };
  });
  opts.append(presets);
  // eraser mode
  const em = h('button', { class: 'chip', id: 'opt-eraser-mode' }, 'ممحاة: جزئي');
  em.onclick = () => {
    state.style.eraserMode = state.style.eraserMode === 'stroke' ? 'partial' : 'stroke';
    em.textContent = 'ممحاة: ' + (state.style.eraserMode === 'stroke' ? 'بالخط' : 'جزئي');
    saveSettings();
  };
  em.classList.add('hidden');
  opts.append(em);
}

function syncToolUI() {
  $$('#toolbar .tool').forEach(b => b.classList.toggle('active', b.dataset.tool === state.tool));
  updateColorChip();
  $('#opt-size').value = state.style.size;
  $('#opt-opacity').value = state.style.opacity;
  $('#opt-font').value = state.style.font;
  updateShapeChip();
  $('#opt-fill').classList.toggle('on', !!state.style.fill);
}
function updateColorChip() {
  const chip = $('#opt-color');
  if (!chip) return;
  chip.querySelector('.dot').style.background = state.style.color;
  const lbl = $('#opt-color-label');
  lbl.textContent = state.style.color.toUpperCase();
  lbl.dir = 'ltr';
  lbl.style.unicodeBidi = 'isolate';
  lbl.style.direction = 'ltr';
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

/* ---------- live font preview ---------- */
export function updateFontPreview() {
  const el = document.getElementById('font-preview');
  if (!el) return;
  const st = state.style;
  el.style.fontFamily = st.font || 'Cairo, sans-serif';
  el.style.fontWeight = st.bold ? '700' : '400';
  el.style.fontStyle = st.italic ? 'italic' : 'normal';
  el.style.textDecoration = st.underline ? 'underline' : 'none';
  el.style.fontSize = Math.min(28, Math.max(13, (st.size || 16) * 0.9)) + 'px';
  el.classList.toggle('hidden', state.tool !== 'text');
}

/* ---------- page multi-select ---------- */
if (!state.pageSel) state.pageSel = new Set();
function syncSelBar() {
  const bar = $('#page-selbar');
  if (!bar) return;
  const n = state.pageSel.size;
  bar.classList.toggle('hidden', n === 0);
  const lbl = $('#page-sel-count');
  if (lbl) lbl.textContent = String(n);
}
export function togglePageSel(i) {
  if (state.pageSel.has(i)) state.pageSel.delete(i); else state.pageSel.add(i);
  renderThumbs();
  syncSelBar();
}
export function clearPageSel() {
  state.pageSel.clear();
  renderThumbs();
  syncSelBar();
}
function selIndices() { return [...state.pageSel].sort((a, b) => a - b); }

export function rotateSelectedPages() {
  const idxs = selIndices();
  if (!idxs.length) return toast('اختار صفحة الأول');
  pushHistory('rotate pages');
  for (const i of idxs) {
    const p = state.doc.pages[i];
    p.rot = ((p.rot || 0) + 90) % 360;
    rotateObjs(p, 1);
  }
  markDirty(); layoutViewer();
}
export function duplicateSelectedPages() {
  const idxs = selIndices();
  if (!idxs.length) return toast('اختار صفحة الأول');
  pushHistory('duplicate pages');
  const added = [];
  idxs.forEach((i, k) => {
    const src = state.doc.pages[i];
    const copy = { pid: uid(), src: src.src, index: src.index, rot: src.rot, objs: JSON.parse(JSON.stringify(src.objs)).map(o => ({ ...o, id: uid() })) };
    added.push([i + k + 1, copy]);
  });
  added.forEach(([at, copy]) => state.doc.pages.splice(at, 0, copy));
  state.pageSel.clear();
  markDirty(); layoutViewer(); renderThumbs(); syncSelBar();
}
export async function deleteSelectedPages() {
  const idxs = selIndices();
  if (!idxs.length) return toast('اختار صفحة الأول');
  if (idxs.length >= state.doc.pages.length) return toast('مش هينفع تمسح كل الصفحات', 'err');
  const okDel = await confirmDialog('حذف صفحات', `هتحذف ${idxs.length} صفحة وكل التعديلات عليها.`, 'امسح');
  if (!okDel) return;
  pushHistory('delete pages');
  state.doc.pages = state.doc.pages.filter((_, i) => !idxs.includes(i));
  state.pageSel.clear();
  markDirty(); layoutViewer(); renderThumbs(); syncSelBar();
}
export function dropPages(from, to) {
  const sel = state.pageSel.has(from) ? selIndices() : [from];
  pushHistory('reorder pages');
  const moving = sel.map(i => state.doc.pages[i]);
  const rest = state.doc.pages.filter((_, i) => !sel.includes(i));
  const targetObj = state.doc.pages[to];
  let at = rest.indexOf(targetObj);
  if (at < 0) at = rest.length;
  if (from < to) at = Math.min(rest.length, at + 1);
  rest.splice(at, 0, ...moving);
  state.doc.pages = rest;
  state.pageSel.clear();
  markDirty(); layoutViewer(); renderThumbs(); syncSelBar();
}

/* ---------- thumbnails ---------- */
export async function renderThumbs() {
  const wrap = $('#thumbs');
  if (!wrap || !state.doc) return;
  wrap.innerHTML = '';
  state.doc.pages.forEach((p, i) => {
    const picked = state.pageSel.has(i);
    const item = h('div', {
      class: 'thumb-item' + (picked ? ' picked' : ''), 'data-idx': i, draggable: 'true',
      onclick: () => scrollToPage(i)
    });
    const c = h('canvas', { width: 120, height: 160 });
    item.append(c);
    item.append(h('span', { class: 'num' }, String(i + 1)));
    const pick = h('div', {
      class: 'pick', title: 'تحديد الصفحة',
      onclick: e => { e.stopPropagation(); togglePageSel(i); }
    }, picked ? '✓' : '');
    item.append(pick);
    item.addEventListener('dragstart', e => {
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', String(i));
      item.classList.add('dragging');
    });
    item.addEventListener('dragend', () => {
      item.classList.remove('dragging');
      wrap.querySelectorAll('.drop-target').forEach(n => n.classList.remove('drop-target'));
    });
    item.addEventListener('dragover', e => { e.preventDefault(); item.classList.add('drop-target'); });
    item.addEventListener('dragleave', () => item.classList.remove('drop-target'));
    item.addEventListener('drop', e => {
      e.preventDefault();
      item.classList.remove('drop-target');
      const from = +e.dataTransfer.getData('text/plain');
      if (!Number.isFinite(from) || from === i) return;
      dropPages(from, i);
    });
    item.append(h('div', { class: 'tact' },
      h('button', { title: 'تدوير', onclick: e => { e.stopPropagation(); rotatePage(i); } }, '⟳'),
      h('button', { title: 'حذف', onclick: e => { e.stopPropagation(); deletePage(i); } }, '🗑'),
      h('button', { title: 'تكرار', onclick: e => { e.stopPropagation(); duplicatePage(i); } }, '⧉'),
      h('button', { title: 'فوق', onclick: e => { e.stopPropagation(); movePage(i, -1); } }, '↑'),
      h('button', { title: 'تحت', onclick: e => { e.stopPropagation(); movePage(i, 1); } }, '↓')
    ));
    wrap.append(item);
    drawThumb(p, c);
  });
  syncSelBar();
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

export async function deletePage(i) {
  if (state.doc.pages.length === 1) return toast('مش هينفع تمسح آخر صفحة', 'err');
  const okDel = await confirmDialog('حذف صفحة', `هتحذف الصفحة ${i + 1}. التعديلات المرسومة عليها هتتحذف كمان.`, 'امسح الصفحة');
  if (!okDel) return;
  pushHistory('delete page');
  state.doc.pages.splice(i, 1);
  markDirty(); layoutViewer();
}
export function duplicatePage(i) {
  pushHistory('duplicate page');
  const src = state.doc.pages[i];
  const copy = { pid: uid(), src: src.src, index: src.index, rot: src.rot, objs: JSON.parse(JSON.stringify(src.objs)).map(o => ({ ...o, id: uid() })) };
  state.doc.pages.splice(i + 1, 0, copy);
  markDirty(); layoutViewer(); renderThumbs();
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
