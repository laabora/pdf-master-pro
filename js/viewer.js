/* viewer.js — pdf.js rendering, zoom, view modes, search */
import * as pdfjsLib from '../vendor/pdf.min.mjs';
import { $, state, clamp, h, toast } from './core.js';

window.__pdfjsOPS = pdfjsLib.OPS;
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', document.baseURI).href;

const srcCache = new Map();   // srcId -> {proxyDoc, pageCount, bytes}
const pageCache = new Map();  // `${src}:${index}` -> pdfjs page
const renderTasks = new Map();
const pageLocks = new Map();
export function withPageLock(key, fn) {
  const prev = pageLocks.get(key) || Promise.resolve();
  const run = prev.then(fn, fn);
  pageLocks.set(key, run.catch(() => {}));
  return run;
}

export const viewer = () => $('#viewer');

/* ---------- sources ---------- */
export async function loadSource(bytes, name, password, forcedId) {
  const id = forcedId || ('src' + Math.random().toString(36).slice(2, 9));
  let doc;
  try {
    doc = await pdfjsLib.getDocument({ data: bytes.slice(0), password, isEvalSupported: false }).promise;
  } catch (e) {
    // some mobile browsers fail to start the PDF.js worker; retry with a fresh worker instance
    if (e && (e.name === 'PasswordException' || e.name === 'InvalidPDFException')) throw e;
    window.__pdfWorkerFallback = true;
    console.warn('PDF.js worker failed, retrying with a fresh worker:', e && e.message);
    const worker = new pdfjsLib.PDFWorker({ name: 'retry-' + Date.now() });
    doc = await pdfjsLib.getDocument({ data: bytes.slice(0), password, isEvalSupported: false, worker }).promise;
  }
  srcCache.set(id, { doc, pageCount: doc.numPages, bytes, name });
  return { id, pageCount: doc.numPages };
}
export function getSource(id) { return srcCache.get(id); }
export function getPdfPage(srcId, index) {
  const key = `${srcId}:${index}`;
  if (!pageCache.has(key)) {
    const s = srcCache.get(srcId);
    if (!s) return Promise.reject(new Error('source not loaded: ' + srcId));
    pageCache.set(key, s.doc.getPage(index + 1));
  }
  return pageCache.get(key);
}
export function dropSource(id) { srcCache.delete(id); pageCache.forEach((v, k) => { if (k.startsWith(id + ':')) pageCache.delete(k); }); }

/* ---------- layout ---------- */
let observer = null;
export function layoutViewer() {
  const v = viewer();
  if (!v || !state.doc) return;
  v.innerHTML = '';
  v.classList.toggle('two-up', state.viewMode === 'two');
  if (observer) observer.disconnect();
  observer = new IntersectionObserver(entries => {
    for (const e of entries) {
      if (e.isIntersecting) renderPageCanvas(e.target);
    }
  }, { root: v, rootMargin: '600px 0px' });

  state.doc.pages.forEach((p, i) => {
    const box = h('div', { class: 'page-box', 'data-pid': p.pid, 'data-idx': i });
    box.append(
      h('canvas', { class: 'page-canvas' }),
      h('div', { class: 'text-layer' }),
      h('div', { class: 'hl-layer' }),
      h('div', { class: 'annot-layer' }),
      h('span', { class: 'page-num' }, String(i + 1))
    );
    v.append(box);
    observer.observe(box);
  });
  fitZoom();
  updatePageIndicator();
  document.dispatchEvent(new CustomEvent('viewer:laidout'));
}

export function displaySize(p) {
  const s = srcCache.get(p.src);
  if (!s) return { w: 595, h: 842 };
  const cached = s.doc.getPage(p.index + 1);
  return cached.then(pg => {
    const vp = pg.getViewport({ scale: 1, rotation: (pg.rotate + (p.rot || 0)) % 360 });
    return { w: vp.width, h: vp.height };
  });
}

export async function pageDisplaySize(p) {
  const pg = await getPdfPage(p.src, p.index);
  const vp = pg.getViewport({ scale: 1, rotation: (pg.rotate + (p.rot || 0)) % 360 });
  return { w: vp.width, h: vp.height, rotation: (pg.rotate + (p.rot || 0)) % 360 };
}

/* ---------- render ---------- */
export async function renderPageCanvas(box) {
  if (!box || box.dataset.rendered === '1' || box.dataset.rendering === '1') return;
  const idx = +box.dataset.idx;
  const p = state.doc.pages[idx];
  if (!p) return;
  box.dataset.rendering = '1';
  try {
    if (!p.src) {
      const W = p.blankW || 595, H = p.blankH || 842;
      const canvas = box.querySelector('canvas.page-canvas');
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
      canvas.width = Math.floor(W * state.zoom * dpr);
      canvas.height = Math.floor(H * state.zoom * dpr);
      canvas.style.width = Math.floor(W * state.zoom) + 'px';
      canvas.style.height = Math.floor(H * state.zoom) + 'px';
      box.style.width = Math.floor(W * state.zoom) + 'px';
      box.style.height = Math.floor(H * state.zoom) + 'px';
      box.dataset.w = W; box.dataset.h = H; box.dataset.scale = state.zoom;
      const ctx = canvas.getContext('2d');
      ctx.direction = 'ltr';
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      box.dataset.rendered = '1';
      updatePageIndicator();
      document.dispatchEvent(new CustomEvent('page:rendered', { detail: { pid: p.pid, idx } }));
      return;
    }
    const pg = await getPdfPage(p.src, p.index);
    const rot = (pg.rotate + (p.rot || 0)) % 360;
    const base = pg.getViewport({ scale: 1, rotation: rot });
    const scale = state.zoom;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const vp = pg.getViewport({ scale, rotation: rot });
    const canvas = box.querySelector('canvas.page-canvas');
    canvas.width = Math.floor(vp.width * dpr);
    canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = Math.floor(vp.width) + 'px';
    canvas.style.height = Math.floor(vp.height) + 'px';
    box.style.width = Math.floor(vp.width) + 'px';
    box.style.height = Math.floor(vp.height) + 'px';
    box.dataset.w = base.width; box.dataset.h = base.height; box.dataset.scale = scale;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.direction = 'ltr';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, vp.width, vp.height);
    // pdf.js cannot render the same page twice at once (it breaks Arabic shaping);
    // serialise every render of a given source page.
    await withPageLock(`${p.src}:${p.index}`, async () => {
      const task = pg.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' });
      renderTasks.set(p.pid, task);
      await task.promise;
      renderTasks.delete(p.pid);
    });
    buildTextLayer(box, pg, vp, scale);
    box.dataset.rendered = '1';
    updatePageIndicator();
    document.dispatchEvent(new CustomEvent('page:rendered', { detail: { pid: p.pid, idx } }));
  } catch (e) {
    console.warn('render failed', e);
    const boxEl = box;
    if (boxEl && !boxEl.querySelector('.page-error')) {
      const msg = document.createElement('div');
      msg.className = 'page-error';
      msg.style.cssText = 'position:absolute;inset:0;display:grid;place-items:center;background:#fff;color:#a11;font:600 13px Cairo,sans-serif;text-align:center;padding:16px';
      msg.textContent = 'الصفحة دي مش قادرة تترسم. جرّب تعيد فتح الملف، أو الملف ممكن يكون تالف.';
      boxEl.append(msg);
    }
  } finally {
    box.dataset.rendering = '0';
  }
}

/* ---------- selectable original text (pdf.js text layer) ---------- */
const textLayerJobs = new Map();
async function buildTextLayer(box, pg, vp, scale) {
  const layer = box.querySelector('.text-layer');
  if (!layer || !pdfjsLib.TextLayer) return;
  const pid = box.dataset.pid;
  const job = (textLayerJobs.get(pid) || 0) + 1;
  textLayerJobs.set(pid, job);
  layer.innerHTML = '';
  layer.style.setProperty('--scale-factor', String(scale));
  layer.style.width = Math.floor(vp.width) + 'px';
  layer.style.height = Math.floor(vp.height) + 'px';
  try {
    const textContent = await pg.getTextContent();
    if (textLayerJobs.get(pid) !== job) return; // superseded by a newer render
    const tl = new pdfjsLib.TextLayer({ textContentSource: textContent, container: layer, viewport: vp });
    await tl.render();
  } catch (e) { /* text layer is an enhancement; the page still works without it */ }
}
export function setTextSelectMode(on) {
  document.body.classList.toggle('text-select', !!on);
  const b = document.getElementById('btn-textsel');
  if (b) b.classList.toggle('active', !!on);
}
export function toggleTextSelectMode() {
  setTextSelectMode(!document.body.classList.contains('text-select'));
}

export async function rerenderAll() {
  const v = viewer();
  if (!v) return;
  for (const box of v.querySelectorAll('.page-box')) {
    const t = renderTasks.get(box.dataset.pid);
    if (t) { try { t.cancel(); } catch (e) {} }
    box.dataset.rendered = '0';
    box.dataset.rendering = '0';
  }
  await Promise.all([...v.querySelectorAll('.page-box')].map(b => renderPageCanvas(b)));
  document.dispatchEvent(new CustomEvent('viewer:rerendered'));
}

/* ---------- zoom ---------- */
export function setZoom(z, { fit = false } = {}) {
  state.zoom = clamp(z, 0.15, 6);
  state.fit = fit;
  const lbl = $('#zoom-label'); if (lbl) lbl.textContent = Math.round(state.zoom * 100) + '%';
  rerenderAll();
  document.dispatchEvent(new CustomEvent('viewer:zoom'));
}
export function fitZoom() {
  if (!state.doc || !state.doc.pages.length) return;
  const v = viewer();
  const avail = v.clientWidth - 26;
  const p = state.doc.pages[0];
  if (!p.src) {
    const z = clamp(avail / (p.blankW || 595), 0.15, 1.25);
    state.zoom = z; state.fit = true;
    const lbl = $('#zoom-label'); if (lbl) lbl.textContent = Math.round(z * 100) + '%';
    rerenderAll();
    return;
  }
  getPdfPage(p.src, p.index).then(pg => {
    const rot = (pg.rotate + (p.rot || 0)) % 360;
    const vp = pg.getViewport({ scale: 1, rotation: rot });
    let z = avail / vp.width;
    if (state.viewMode === 'two') z = (avail - 20) / 2 / vp.width;
    z = clamp(z, 0.15, 1.25);
    state.zoom = z; state.fit = true;
    const lbl = $('#zoom-label'); if (lbl) lbl.textContent = Math.round(z * 100) + '%';
    rerenderAll();
  }).catch(() => {});
}
export function zoomIn() { setZoom(state.zoom * 1.2); }
export function zoomOut() { setZoom(state.zoom / 1.2); }

export function setViewMode(mode) {
  state.viewMode = mode;
  layoutViewer();
  const b = $('#btn-view-mode'); if (b) b.textContent = mode === 'two' ? '▮▮' : '▯';
}

/* ---------- navigation ---------- */
export function scrollToPage(i, smooth = true) {
  const box = viewer()?.querySelector(`.page-box[data-idx="${i}"]`);
  if (!box) return;
  box.scrollIntoView({ block: 'start', behavior: smooth ? 'smooth' : 'auto' });
  state.doc.lastPage = i;
}
export function updatePageIndicator() {
  const ind = $('#page-indicator');
  if (!ind || !state.doc) return;
  const v = viewer();
  const boxes = [...v.querySelectorAll('.page-box')];
  let cur = 0;
  const vTop = v.getBoundingClientRect().top + 40;
  boxes.forEach((b, i) => { if (b.getBoundingClientRect().top <= vTop) cur = i; });
  ind.textContent = `${cur + 1} / ${boxes.length}`;
  document.querySelectorAll('.thumb-item').forEach((t, i) => t.classList.toggle('current', i === cur));
  if (state.doc) state.doc.lastPage = cur;
}
export function onScroll() { updatePageIndicator(); }

/* ---------- text + search ---------- */
const textCache = new Map();
export async function pageText(p) {
  if (!p.src) return { items: [] };
  const key = `${p.src}:${p.index}`;
  if (!textCache.has(key)) {
    const pg = await getPdfPage(p.src, p.index);
    textCache.set(key, await pg.getTextContent({ includeMarkedContent: false }));
  }
  return textCache.get(key);
}
export async function extractDocText() {
  const out = [];
  for (let i = 0; i < state.doc.pages.length; i++) {
    const p = state.doc.pages[i];
    try {
      const tc = await pageText(p);
      const line = tc.items.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
      out.push(`--- صفحة ${i + 1} ---\n${line}`);
    } catch (e) { out.push(`--- صفحة ${i + 1} ---\n`); }
  }
  return out.join('\n\n');
}

const norm = s => String(s || '').normalize('NFKC')
  .replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069\u00ad\u0640]/g, '')
  .replace(/[\u064B-\u0652\u0670]/g, '')
  .replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه')
  .toLowerCase();

export async function searchDoc(q) {
  state.search.q = q;
  state.search.hits = [];
  const nq = norm(q);
  if (!nq || !state.doc) return [];
  for (let i = 0; i < state.doc.pages.length; i++) {
    const p = state.doc.pages[i];
    let tc;
    try { tc = await pageText(p); } catch (e) { continue; }
    const items = tc.items.filter(it => it.str && it.str.trim());
    // group into lines by y, sort each line left->right (visual order)
    const lines = new Map();
    items.forEach((it, idx) => {
      const key = Math.round(it.transform[5]);
      if (!lines.has(key)) lines.set(key, []);
      lines.get(key).push({ it, idx });
    });
    const ordered = [...lines.entries()].sort((a, b) => b[0] - a[0]);
    let joined = '';
    const map = [];
    for (const [, line] of ordered) {
      line.sort((a, b) => a.it.transform[4] - b.it.transform[4]);
      const chars = [];
      for (const { it, idx } of line) {
        const ns = norm(it.str);
        for (let k = 0; k < ns.length; k++) chars.push({ c: ns[k], idx, r0: k / ns.length, r1: (k + 1) / ns.length });
      }
      if (!chars.length) continue;
      const lineStr = chars.map(x => x.c).join('');
      const arabic = (lineStr.match(/[\u0600-\u06FF]/g) || []).length;
      const rtl = arabic > lineStr.replace(/\s/g, '').length * 0.4;
      // PDF text can be stored in logical order (Word/Acrobat) or visual order
      // (Chrome print-to-PDF). Index both so search works on either.
      for (const ch of chars) { joined += ch.c; map.push(ch); }
      joined += '\u0001'; map.push(null);
      for (let i = chars.length - 1; i >= 0; i--) { joined += chars[i].c; map.push(chars[i]); }
      joined += '\u0001'; map.push(null);
    }
    let foundExact = false;
    let from = 0;
    while (true) {
      const at = joined.indexOf(nq, from);
      if (at < 0) break;
      foundExact = true;
      const covered = new Map();
      for (let k = at; k < at + nq.length && k < map.length; k++) {
        const m = map[k];
        if (!m) continue;
        const e = covered.get(m.idx) || { idx: m.idx, r0: 1, r1: 0 };
        e.r0 = Math.min(e.r0, m.r0); e.r1 = Math.max(e.r1, m.r1);
        covered.set(m.idx, e);
      }
      if (covered.size) state.search.hits.push({ page: i, parts: [...covered.values()], text: q });
      from = at + Math.max(1, nq.length);
    }
    // fuzzy fallback for PDFs whose glyph order is mangled (common with Arabic print-to-PDF)
    if (!foundExact && nq.length >= 4) {
      const L = nq.length;
      const qc = {};
      for (const ch of nq) qc[ch] = (qc[ch] || 0) + 1;
      for (let at = 0; at + L <= joined.length; at++) {
        let same = 0;
        for (let k = 0; k < L; k++) if (joined[at + k] === nq[k]) same++;
        const pos = same / L;
        let anagram = false;
        if (pos < 0.82 && pos >= 0.6) {
          const wc = {};
          for (let k = 0; k < L; k++) { const c = joined[at + k]; wc[c] = (wc[c] || 0) + 1; }
          anagram = Object.keys(qc).every(c => wc[c] === qc[c]) && Object.keys(wc).length === Object.keys(qc).length;
        }
        if (pos >= 0.82 || anagram) {
          const covered = new Map();
          for (let k = at; k < at + L; k++) {
            const m = map[k];
            if (!m) continue;
            const e = covered.get(m.idx) || { idx: m.idx, r0: 1, r1: 0 };
            e.r0 = Math.min(e.r0, m.r0); e.r1 = Math.max(e.r1, m.r1);
            covered.set(m.idx, e);
          }
          if (covered.size) state.search.hits.push({ page: i, parts: [...covered.values()], text: q, approx: true });
          at += L - 1;
        }
      }
    }
  }
  state.search.idx = 0;
  paintSearchHighlights();
  return state.search.hits;
}

export function paintSearchHighlights() {
  const v = viewer();
  if (!v) return;
  v.querySelectorAll('.hl-layer').forEach(l => l.innerHTML = '');
  const byPage = new Map();
  state.search.hits.forEach((hit, i) => {
    if (!byPage.has(hit.page)) byPage.set(hit.page, []);
    byPage.get(hit.page).push({ ...hit, n: i });
  });
  for (const [pageIdx, hits] of byPage) {
    const box = v.querySelector(`.page-box[data-idx="${pageIdx}"]`);
    if (!box) continue;
    const layer = box.querySelector('.hl-layer');
    const p = state.doc.pages[pageIdx];
    if (!p) continue;
    getPdfPage(p.src, p.index).then(pg => {
      const rot = (pg.rotate + (p.rot || 0)) % 360;
      const vp = pg.getViewport({ scale: state.zoom, rotation: rot });
      pageText(p).then(tc => {
        const items = tc.items.filter(it => it.str && it.str.trim());
        for (const hit of hits) {
          for (const part of hit.parts) {
            const it = items[part.idx];
            if (!it) continue;
            const x0 = it.transform[4] + it.width * part.r0;
            const x1 = it.transform[4] + it.width * part.r1;
            const y0 = it.transform[5];
            const hgt = it.height || Math.abs(it.transform[3]) || 10;
            const [vx, vy] = vp.convertToViewportPoint(x0, y0 + hgt);
            const [vx2, vy2] = vp.convertToViewportPoint(x1, y0);
            const left = Math.min(vx, vx2), top = Math.min(vy, vy2);
            const w = Math.max(2, Math.abs(vx2 - vx)), hh = Math.max(2, Math.abs(vy2 - vy));
            layer.append(h('mark', {
              style: {
                left: left + 'px', top: top + 'px', width: w + 'px', height: hh + 'px', position: 'absolute',
                background: hit.n === state.search.idx ? 'rgba(255,140,0,.55)' : 'rgba(255,214,0,.38)',
                borderRadius: '2px', mixBlendMode: 'multiply'
              }
            }));
          }
        }
      });
    });
  }
}

export function gotoHit(dir) {
  const { hits } = state.search;
  if (!hits.length) return null;
  state.search.idx = (state.search.idx + dir + hits.length) % hits.length;
  const hit = hits[state.search.idx];
  scrollToPage(hit.page);
  paintSearchHighlights();
  return hit;
}

/* ---------- dark / reading ---------- */
export function setDark(on) {
  state.dark = on;
  document.body.classList.toggle('dark-page', on);
}

/* ---------- pinch to zoom (two fingers) ---------- */
export function bindPinch() {
  const v = viewer();
  if (!v || v.dataset.pinch === '1') return;
  v.dataset.pinch = '1';
  const pts = new Map();
  let startDist = 0, startZoom = 1, raf = 0;
  const dist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  v.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      startDist = dist(); startZoom = state.zoom;
      document.dispatchEvent(new CustomEvent('gesture:pinch', { detail: { active: true } }));
    }
  }, true);
  v.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size !== 2 || !startDist) return;
    const z = clamp(startZoom * (dist() / startDist), 0.15, 6);
    if (Math.abs(z - state.zoom) / state.zoom < 0.008) return;
    state.zoom = z; state.fit = false;
    const lbl = $('#zoom-label'); if (lbl) lbl.textContent = Math.round(z * 100) + '%';
    if (!raf) raf = requestAnimationFrame(() => { raf = 0; rerenderAll(); });
    e.preventDefault();
  }, true);
  const up = e => {
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    if (pts.size < 2 && startDist) {
      startDist = 0;
      setZoom(state.zoom); // final crisp re-render at the settled zoom
      document.dispatchEvent(new CustomEvent('gesture:pinch', { detail: { active: false } }));
    }
  };
  v.addEventListener('pointerup', up, true);
  v.addEventListener('pointercancel', up, true);
}
