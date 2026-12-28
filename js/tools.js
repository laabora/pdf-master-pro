/* tools.js — pro tools: numbers, watermark, compress, images<->pdf, extract, replace, OCR */
import { $, state, h, modal, toast, withBusy, busy, download, uid, clamp, pushHistory, markDirty, confirmDialog } from './core.js';
import { getPdfPage, pageDisplaySize, renderPageCanvas, pageText, viewer, layoutViewer, loadSource, getSource, withPageLock } from './viewer.js';
import { buildPdf } from './export.js';
import { renderAllOverlays } from './annotate.js';
import * as pdfjsLib from '../vendor/pdf.min.mjs';

const PL = window.PDFLib;

/* ================= page numbers ================= */
export async function addPageNumbers(bytes, { position = 'bottom-center', size = 10, color = '#333333', start = 1, format = 'n' } = {}) {
  const doc = await PL.PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await doc.embedFont(PL.StandardFonts.Helvetica);
  const pages = doc.getPages();
  pages.forEach((pg, i) => {
    const n = start + i;
    const label = format === 'n/N' ? `${n} / ${pages.length}` : format === 'page-n' ? `Page ${n}` : `${n}`;
    const { width, height } = pg.getSize();
    const tw = font.widthOfTextAtSize(label, size);
    const [x, y] = {
      'bottom-center': [(width - tw) / 2, 22],
      'bottom-right': [width - tw - 28, 22],
      'bottom-left': [28, 22],
      'top-center': [(width - tw) / 2, height - 30],
      'top-right': [width - tw - 28, height - 30],
      'top-left': [28, height - 30],
    }[position] || [(width - tw) / 2, 22];
    pg.drawText(label, { x, y, size, font, color: PL.rgb(...hex01(color)) });
  });
  return doc.save();
}

/* ================= watermark ================= */
export async function addWatermark(bytes, { text = 'مسودة', size = 48, color = '#c8102e', opacity = 18, diagonal = true, repeat = false } = {}) {
  const doc = await PL.PDFDocument.load(bytes, { ignoreEncryption: true });
  // rasterise the label so Arabic (and any script) renders correctly
  const scale = 3;
  const c = document.createElement('canvas');
  const ctx0 = c.getContext('2d');
  ctx0.font = `700 ${size * scale}px Cairo, Arial, sans-serif`;
  const tw = Math.ceil(ctx0.measureText(text).width) + 8 * scale;
  const th = Math.ceil(size * scale * 1.5);
  c.width = tw; c.height = th;
  const ctx = c.getContext('2d');
  ctx.font = ctx0.font; ctx.fillStyle = color; ctx.textBaseline = 'middle';
  ctx.direction = /[\u0600-\u06FF]/.test(text) ? 'rtl' : 'ltr';
  ctx.textAlign = 'center';
  ctx.fillText(text, c.width / 2, c.height / 2);
  const img = await doc.embedPng(c.toDataURL('image/png'));
  const wPt = tw / scale, hPt = th / scale;
  for (const pg of doc.getPages()) {
    const { width, height } = pg.getSize();
    const angle = diagonal ? Math.atan2(height, width) * 180 / Math.PI : 0;
    const positions = repeat
      ? [[width * .28, height * .72], [width * .72, height * .28], [width * .28, height * .28], [width * .72, height * .72]]
      : [[width / 2, height / 2]];
    for (const [cx, cy] of positions) {
      pg.drawImage(img, { x: cx - wPt / 2, y: cy - hPt / 2, width: wPt, height: hPt, rotate: PL.degrees(angle), opacity: opacity / 100 });
    }
  }
  return doc.save();
}

/* ================= compress (rasterise pages) ================= */
export async function compressPdf({ dpi = 120, quality = 0.72, onProgress } = {}) {
  const out = await PL.PDFDocument.create();
  const pages = state.doc.pages;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pg = await getPdfPage(p.src, p.index);
    const rot = (pg.rotate + (p.rot || 0)) % 360;
    const base = pg.getViewport({ scale: 1, rotation: rot });
    const scale = dpi / 72;
    const vp = pg.getViewport({ scale, rotation: rot });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    const ctx = c.getContext('2d', { alpha: false });
    ctx.direction = 'ltr';
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await withPageLock(`${p.src}:${p.index}`, () => pg.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise);
    const dataUrl = c.toDataURL('image/jpeg', quality);
    const img = await out.embedJpg(dataUrl);
    const page = out.addPage([base.width, base.height]);
    page.drawImage(img, { x: 0, y: 0, width: base.width, height: base.height });
    onProgress && onProgress((i + 1) / pages.length);
  }
  return out.save({ useObjectStreams: true });
}

/* ================= images -> pdf ================= */
export async function imagesToPdf(files, { pageMode = 'fit' } = {}) {
  const out = await PL.PDFDocument.create();
  for (const f of files) {
    const buf = await f.arrayBuffer();
    let img;
    try { img = f.type === 'image/png' ? await out.embedPng(buf) : await out.embedJpg(buf); }
    catch (e) {
      // convert via canvas (webp, gif, bmp…)
      const dataUrl = await fileToDataUrl(f);
      const conv = await toJpeg(dataUrl);
      img = await out.embedJpg(conv);
    }
    if (pageMode === 'fit') {
      const page = out.addPage([img.width, img.height]);
      page.drawImage(img, { x: 0, y: 0, width: img.width, height: img.height });
    } else {
      const A4 = [595.28, 841.89];
      const landscape = img.width > img.height;
      const [pw, ph] = landscape ? [A4[1], A4[0]] : A4;
      const page = out.addPage([pw, ph]);
      const margin = 18;
      const sc = Math.min((pw - margin * 2) / img.width, (ph - margin * 2) / img.height);
      const w = img.width * sc, hh = img.height * sc;
      page.drawImage(img, { x: (pw - w) / 2, y: (ph - hh) / 2, width: w, height: hh });
    }
  }
  return out.save();
}

/* ================= pdf -> images ================= */
export async function pdfToImages({ dpi = 150, format = 'png', onProgress } = {}) {
  const files = [];
  const pages = state.doc.pages;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    const pg = await getPdfPage(p.src, p.index);
    const rot = (pg.rotate + (p.rot || 0)) % 360;
    const vp = pg.getViewport({ scale: dpi / 72, rotation: rot });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    const ctx = c.getContext('2d', { alpha: false });
    ctx.direction = 'ltr';
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await withPageLock(`${p.src}:${p.index}`, () => pg.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise);
    const dataUrl = format === 'jpg' ? c.toDataURL('image/jpeg', .9) : c.toDataURL('image/png');
    const blob = await (await fetch(dataUrl)).blob();
    files.push({ name: `page-${String(i + 1).padStart(2, '0')}.${format === 'jpg' ? 'jpg' : 'png'}`, blob });
    onProgress && onProgress((i + 1) / pages.length);
  }
  return files;
}

/* ================= extract images ================= */
export async function extractImages(onProgress) {
  const found = [];
  const pages = state.doc.pages;
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    try {
      const pg = await getPdfPage(p.src, p.index);
      const ops = await pg.getOperatorList();
      const names = new Set();
      for (let k = 0; k < ops.fnArray.length; k++) {
        const fn = ops.fnArray[k];
        if (fn === pdfjsOPS().paintImageXObject || fn === pdfjsOPS().paintJpegXObject) {
          const arg = ops.argsArray[k]?.[0];
          if (typeof arg === 'string') names.add(arg);
        }
      }
      for (const name of names) {
        const img = await new Promise(res => {
          try {
            const objs = pg.objs;
            if (!objs) return res(null);
            let cached;
            try { cached = objs.get(name); } catch (e) { cached = null; }  // v5 throws when unresolved
            if (cached) return res(cached);
            objs.get(name, res);
            setTimeout(() => res(null), 4000);
          } catch (e) { res(null); }
        });
        if (!img) continue;
        const c = document.createElement('canvas');
        const ctx = c.getContext('2d');
        if (img.bitmap) {                       // modern pdf.js path
          c.width = img.bitmap.width; c.height = img.bitmap.height;
          ctx.drawImage(img.bitmap, 0, 0);
        } else if (img.data && img.width && img.height) {
          c.width = img.width; c.height = img.height;
          const id = ctx.createImageData(img.width, img.height);
          const px = img.width * img.height;
          const stride = img.data.length / px;   // 1 = gray, 3 = rgb, 4 = rgba
          for (let q = 0; q < px; q++) {
            const o = q * stride;
            id.data[q * 4] = img.data[o];
            id.data[q * 4 + 1] = stride >= 3 ? img.data[o + 1] : img.data[o];
            id.data[q * 4 + 2] = stride >= 3 ? img.data[o + 2] : img.data[o];
            id.data[q * 4 + 3] = stride === 4 ? img.data[o + 3] : 255;
          }
          ctx.putImageData(id, 0, 0);
        } else { continue; }
        found.push({ page: i + 1, name: `p${i + 1}-${String(name).slice(-6)}.png`, dataUrl: c.toDataURL('image/png') });
      }
    } catch (e) { console.warn('extract images page', i, e); }
    onProgress && onProgress((i + 1) / pages.length);
  }
  return found;
}
function pdfjsOPS() { return (pdfjsLib && pdfjsLib.OPS) || window.__pdfjsOPS || {}; }

/* ================= text extraction ================= */
export async function docText() {
  const out = [];
  for (let i = 0; i < state.doc.pages.length; i++) {
    const p = state.doc.pages[i];
    try {
      const tc = await pageText(p);
      const txt = tc.items.map(it => it.str).join(' ').replace(/\s+/g, ' ').trim();
      out.push(`--- صفحة ${i + 1} ---\n${txt}`);
    } catch (e) { out.push(`--- صفحة ${i + 1} ---\n`); }
  }
  return out.join('\n\n');
}

/* ================= search & replace (cover + new text) ================= */
export async function findMatches(q) {
  const hits = [];
  if (!q) return hits;
  const norm = s => String(s || '').normalize('NFKC').replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').toLowerCase();
  const nq = norm(q);
  for (let i = 0; i < state.doc.pages.length; i++) {
    const p = state.doc.pages[i];
    let tc;
    try { tc = await pageText(p); } catch (e) { continue; }
    const pg = await getPdfPage(p.src, p.index);
    const rot = (pg.rotate + (p.rot || 0)) % 360;
    const vp = pg.getViewport({ scale: 1, rotation: rot });
    const rectOf = items => {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const it of items) {
        const h = it.height || Math.abs(it.transform[3]) || 10;
        const a = vp.convertToViewportPoint(it.transform[4], it.transform[5] + h);
        const b = vp.convertToViewportPoint(it.transform[4] + it.width, it.transform[5]);
        x0 = Math.min(x0, a[0], b[0]); y0 = Math.min(y0, a[1], b[1]);
        x1 = Math.max(x1, a[0], b[0]); y1 = Math.max(y1, a[1], b[1]);
      }
      if (!Number.isFinite(x0)) return null;
      return { x: x0 / vp.width, y: y0 / vp.height, w: (x1 - x0) / vp.width, h: (y1 - y0) / vp.height };
    };

    // 1) whole-item matches (PDFs that store one word per item)
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      if (norm(it.str).indexOf(nq) < 0) continue;
      const rect = rectOf([it]);
      if (rect) hits.push({ page: i, rect, text: it.str, size: (it.height || 10) * 0.9, items: [it] });
    }

    // 2) line-level matches (PDFs that store one glyph per item, common for Arabic)
    if (!hits.some(h => h.page === i)) {
      const items = tc.items.filter(it => it.str && it.str.trim());
      // cluster by baseline with a tolerance: glyph runs of one line rarely sit
      // on exactly the same y, and rounding can split a word in two
      const sorted = items.slice().sort((a, b) => b.transform[5] - a.transform[5]);
      const lineGroups = [];
      for (const it of sorted) {
        const h = Math.abs(it.transform[3]) || it.height || 10;
        const tol = Math.max(2, h * 0.45);
        const g = lineGroups[lineGroups.length - 1];
        if (g && Math.abs(g.y - it.transform[5]) <= tol) g.items.push(it);
        else lineGroups.push({ y: it.transform[5], items: [it] });
      }
      for (const { items: line } of lineGroups) {
        line.sort((a, b) => a.transform[4] - b.transform[4]);
        let str = '', map = [];
        for (const it of line) {
          const ns = norm(it.str);
          for (let k = 0; k < ns.length; k++) { str += ns[k]; map.push(it); }
        }
        const variants = [str, [...str].reverse().join('')];
        let found = false;
        for (const v of variants) {
          let from = 0;
          while (true) {
            const at = v.indexOf(nq, from);
            if (at < 0) break;
            const covered = new Set();
            const isRev = v !== str;
            for (let k = at; k < at + nq.length && k < map.length; k++) {
              const idx = isRev ? (map.length - 1 - k) : k;
              if (map[idx]) covered.add(map[idx]);
            }
            const rect = rectOf([...covered]);
            if (rect) { hits.push({ page: i, rect, text: q, size: (line[0].height || 10) * 0.9, items: [...covered] }); found = true; }
            from = at + Math.max(1, nq.length);
          }
          if (found) break;
        }
      }
    }
  }
  return hits;
}

export async function replaceMatches(hits, replacement, { coverColor = '#ffffff' } = {}) {
  pushHistory('replace');
  let n = 0;
  // measure once so the replacement can shrink to fit the space the old word used
  const meas = document.createElement('canvas').getContext('2d');
  for (const hit of hits) {
    const page = state.doc.pages[hit.page];
    const padX = hit.rect.w * 0.06;
    page.objs.push({
      id: uid(), type: 'cover',
      x: hit.rect.x - padX, y: hit.rect.y - hit.rect.h * 0.35,
      w: hit.rect.w + padX * 2, h: hit.rect.h * 1.6,
      color: coverColor, opacity: 100
    });
    // fit the new text inside the old width so it does not run over the next word
    let size = Math.max(6, hit.size);
    const fontSpec = px => `400 ${px}px ${state.style.font || 'Cairo, sans-serif'}`;
    meas.font = fontSpec(size);
    const wNew = meas.measureText(replacement).width;
    const maxW = hit.rect.w * 1.05;
    if (wNew > maxW && wNew > 0) size = Math.max(5, size * (maxW / wNew));
    page.objs.push({
      id: uid(), type: 'text', x: hit.rect.x - padX,
      y: hit.rect.y + Math.max(0, (hit.rect.h - (size * 1.28) / 842) / 2),
      w: Math.max(hit.rect.w + padX * 2, 0.05), h: Math.max(hit.rect.h, (size * 1.28) / 842 + 0.004),
      text: replacement, font: state.style.font, size, color: state.colour === '#c8102e' ? '#111111' : (state.style.color === '#c8102e' ? '#111111' : state.style.color),
      opacity: 100, rot: 0, align: 'start'
    });
    n++;
  }
  markDirty(); renderAllOverlays();
  return n;
}

/* ================= OCR ================= */
let tesseractLoading = null;
async function loadTesseract() {
  if (window.Tesseract) return window.Tesseract;
  if (!tesseractLoading) {
    tesseractLoading = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.onload = () => res(window.Tesseract);
      s.onerror = () => rej(new Error('تعذر تحميل محرك OCR — تأكد إن فيه إنترنت'));
      document.head.append(s);
    });
  }
  return tesseractLoading;
}
export async function runOcr({ pages = null, lang = 'ara+eng', onProgress } = {}) {
  const T = await loadTesseract();
  const worker = await T.createWorker(lang, 1, {
    logger: m => { if (m.status === 'recognizing text' && onProgress) onProgress(m.progress); }
  });
  const out = [];
  const list = pages || state.doc.pages.map((_, i) => i);
  for (const i of list) {
    const p = state.doc.pages[i];
    const pg = await getPdfPage(p.src, p.index);
    const rot = (pg.rotate + (p.rot || 0)) % 360;
    const vp = pg.getViewport({ scale: 2, rotation: rot });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
    const ctx = c.getContext('2d', { alpha: false });
    ctx.direction = 'ltr';
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await withPageLock(`${p.src}:${p.index}`, () => pg.render({ canvasContext: ctx, viewport: vp, background: '#ffffff' }).promise);
    const { data } = await worker.recognize(c);
    out.push({ page: i + 1, text: (data.text || '').trim(), confidence: Math.round(data.confidence || 0) });
  }
  await worker.terminate();
  return out;
}

/* ================= split ================= */
export async function splitPdf({ mode = 'each', ranges = '' } = {}) {
  const groups = [];
  const total = state.doc.pages.length;
  if (mode === 'each') {
    for (let i = 0; i < total; i++) groups.push([i]);
  } else {
    const parts = ranges.split(',').map(s => s.trim()).filter(Boolean);
    for (const part of parts) {
      const m = part.match(/^(\d+)\s*-\s*(\d+)$/);
      if (m) {
        const a = Math.max(1, +m[1]) - 1, b = Math.min(total, +m[2]) - 1;
        const arr = []; for (let i = a; i <= b; i++) arr.push(i);
        if (arr.length) groups.push(arr);
      } else if (/^\d+$/.test(part)) {
        const i = +part - 1; if (i >= 0 && i < total) groups.push([i]);
      }
    }
  }
  const files = [];
  for (let gi = 0; gi < groups.length; gi++) {
    const out = await PL.PDFDocument.create();
    const bySrc = new Map();
    const blanks = [];
    groups[gi].forEach(idx => {
      const p = state.doc.pages[idx];
      if (!p.src) { blanks.push(p); return; }
      if (!bySrc.has(p.src)) bySrc.set(p.src, []);
      bySrc.get(p.src).push({ index: p.index, rot: p.rot });
    });
    for (const b of blanks) out.addPage([b.blankW || 595, b.blankH || 842]);
    for (const [srcId, list] of bySrc) {
      const s = state.sources[srcId];
      const srcDoc = await PL.PDFDocument.load(s.bytes, { ignoreEncryption: true });
      const arr = await out.copyPages(srcDoc, list.map(x => x.index));
      arr.forEach((pg, k) => {
        if (list[k].rot) pg.setRotation(PL.degrees(((pg.getRotation().angle || 0) + list[k].rot) % 360));
        out.addPage(pg);
      });
    }
    const bytes = await out.save();
    files.push({ name: `part-${gi + 1}.pdf`, blob: new Blob([bytes], { type: 'application/pdf' }) });
  }
  return files;
}

/* ================= helpers ================= */
function hex01(hex) {
  const s = String(hex || '#000').replace('#', '');
  const n = s.length === 3 ? s.split('').map(c => c + c).join('') : s;
  return [parseInt(n.slice(0, 2), 16) / 255, parseInt(n.slice(2, 4), 16) / 255, parseInt(n.slice(4, 6), 16) / 255];
}
export function fileToDataUrl(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result);
    r.onerror = () => rej(r.error);
    r.readAsDataURL(file);
  });
}
export async function toJpeg(dataUrl, quality = .92) {
  const img = await loadImage(dataUrl);
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(img, 0, 0);
  return c.toDataURL('image/jpeg', quality);
}
export function loadImage(src) {
  return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = src; });
}
export async function zipAndDownload(files, name) {
  if (files.length === 1) { download(files[0].blob, files[0].name); return; }
  const zip = new window.JSZip();
  for (const f of files) zip.file(f.name, f.blob);
  const blob = await zip.generateAsync({ type: 'blob' });
  download(blob, name);
}
