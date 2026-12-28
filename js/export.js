/* export.js — flatten annotations into a real PDF with pdf-lib */
import { state, download, toast, withBusy, fmtBytes } from './core.js';
import { pageDisplaySize } from './viewer.js';
import { shapePolygon } from './annotate.js';

const PL = window.PDFLib;

/* ---------- coordinate mapping (display space -> PDF user space) ---------- */
function makeMapper(w, hgt, R) {
  // display size in points (dw,dh); unrotated page size (w,hgt)
  const swap = (R % 180) === 90;
  const dw = swap ? hgt : w, dh = swap ? w : hgt;
  const mapPt = (x, y) => {
    switch (R) {
      case 90: return [y * dh, x * dw];
      case 180: return [w - x * dw, hgt - y * dh];
      case 270: return [w - y * dh, hgt - x * dw];
      default: return [x * dw, hgt - y * dh];
    }
  };
  // rect in display points (top-left origin) -> pdf-lib placement
  const place = (dx, dy, wd, hd) => {
    switch (R) {
      case 90: return { x: dy + hd, y: dx, width: wd, height: hd, rotate: 90 };
      case 180: return { x: w - dx, y: hgt - dy, width: wd, height: hd, rotate: 180 };
      case 270: return { x: w - dy - hd, y: hgt - dx, width: wd, height: hd, rotate: 270 };
      default: return { x: dx, y: hgt - dy - hd, width: wd, height: hd, rotate: 0 };
    }
  };
  const center = (dx, dy, wd, hd) => {
    const p = mapPt(dx + wd / 2, dy + hd / 2);
    return { cx: p[0], cy: p[1] };
  };
  return { dw, dh, mapPt, place, center, R };
}

/* ---------- text rasterisation (Arabic-safe) ---------- */
function rasterText(o, dw, dh, quality = 3) {
  const pad = 4;
  const fontPx = Math.max(4, o.size) * quality;
  const boxW = Math.max(20, o.w * dw) * quality;
  const c = document.createElement('canvas');
  const ctx0 = c.getContext('2d');
  const family = o.font || 'Cairo, sans-serif';
  const fontSpec = `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${fontPx}px ${family}`;
  ctx0.font = fontSpec;
  const lines = wrapLines(ctx0, o.text || '', boxW - pad * 2 * quality);
  const lineH = fontPx * 1.28;
  const hgt = Math.max(lineH, lines.length * lineH) + pad * 2 * quality;
  // shrink the canvas to the real text width so short text is not padded with
  // a huge transparent image (which also pushed note labels off the page)
  let maxLineW = 0;
  for (const ln of lines) maxLineW = Math.max(maxLineW, ctx0.measureText(ln).width);
  const finalW = Math.min(boxW, Math.ceil(maxLineW + pad * 2 * quality));
  c.width = Math.max(8, finalW);
  c.height = Math.ceil(hgt);
  const ctx = c.getContext('2d');
  ctx.font = fontSpec; // canvas resize resets context state
  ctx.fillStyle = o.color || '#000';
  ctx.textBaseline = 'top';
  ctx.direction = o.dir && o.dir !== 'auto' ? o.dir : (/[\u0600-\u06FF]/.test(o.text || '') ? 'rtl' : 'ltr');
  ctx.textAlign = o.align === 'center' ? 'center' : (o.align === 'end' ? (ctx.direction === 'rtl' ? 'left' : 'right') : (ctx.direction === 'rtl' ? 'right' : 'left'));
  const ax = ctx.textAlign === 'center' ? c.width / 2 : (ctx.textAlign === 'right' ? c.width - pad * quality : pad * quality);
  lines.forEach((ln, i) => {
    const y = pad * quality + i * lineH;
    ctx.fillText(ln, ax, y);
    if (o.underline) {
      const w = ctx.measureText(ln).width;
      const lx = ctx.textAlign === 'center' ? ax - w / 2 : (ctx.textAlign === 'right' ? ax - w : ax);
      ctx.fillRect(lx, y + fontPx * 1.05, w, Math.max(1, fontPx * 0.06));
    }
  });
  return { dataUrl: c.toDataURL('image/png'), wPt: c.width / quality, hPt: c.height / quality };
}
function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split('\n')) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(''); continue; }
    let line = '';
    for (const w of words) {
      const test = line ? line + ' ' + w : w;
      if (ctx.measureText(test).width > maxW && line) { out.push(line); line = w; }
      else line = test;
    }
    if (line) out.push(line);
  }
  return out;
}
async function dataUrlToPng(doc, dataUrl) {
  return doc.embedPng(dataUrl);
}
function rotateCanvasDataUrl(dataUrl, angle) {
  return new Promise(res => {
    if (!angle) return res(dataUrl);
    const img = new Image();
    img.onload = () => {
      const rad = angle * Math.PI / 180;
      const w = img.width, hh = img.height;
      const nw = Math.abs(w * Math.cos(rad)) + Math.abs(hh * Math.sin(rad));
      const nh = Math.abs(w * Math.sin(rad)) + Math.abs(hh * Math.cos(rad));
      const c = document.createElement('canvas');
      c.width = Math.ceil(nw); c.height = Math.ceil(nh);
      const ctx = c.getContext('2d');
      ctx.translate(nw / 2, nh / 2); ctx.rotate(rad);
      ctx.drawImage(img, -w / 2, -hh / 2);
      res({ dataUrl: c.toDataURL('image/png'), wPt: nw, hPt: nh, pivot: { dx: (nw - w) / 2, dy: (nh - hh) / 2 } });
    };
    img.onerror = () => res({ dataUrl, wPt: 0, hPt: 0 });
    img.src = dataUrl;
  });
}

/* ---------- main build ---------- */
export async function buildPdf({ quality = 3, flatten = true, onProgress } = {}) {
  try { await document.fonts.ready; } catch (e) {}
  const out = await PL.PDFDocument.create();
  const pages = state.doc.pages;
  if (!pages.length) throw new Error('لا توجد صفحات');

  // group by source and copy
  const bySrc = new Map();
  pages.forEach((p, i) => {
    if (!p.src) return;
    if (!bySrc.has(p.src)) bySrc.set(p.src, []);
    bySrc.get(p.src).push({ index: p.index, pos: i });
  });
  const copies = new Array(pages.length).fill(null);
  const srcDocs = new Map();
  for (const [srcId, list] of bySrc) {
    const s = state.sources[srcId];
    if (!s) continue;
    const srcDoc = await PL.PDFDocument.load(s.bytes, { ignoreEncryption: true, updateMetadata: false });
    srcDocs.set(srcId, srcDoc);
    const arr = await out.copyPages(srcDoc, list.map(x => x.index));
    arr.forEach((pg, k) => { copies[list[k].pos] = pg; });
  }

  const drawn = [];
  for (let i = 0; i < pages.length; i++) {
    const p = pages[i];
    let page = copies[i];
    let w, hgt, origRot;
    if (page) {
      const sz = page.getSize();
      w = sz.width; hgt = sz.height;
      origRot = page.getRotation().angle || 0;
      out.addPage(page);
    } else {
      // blank page
      w = p.blankW || 595; hgt = p.blankH || 842; origRot = 0;
      page = out.addPage([w, hgt]);
    }
    const R = ((origRot + (p.rot || 0)) % 360 + 360) % 360;
    if (R !== origRot) page.setRotation(PL.degrees(R));
    const m = makeMapper(w, hgt, R);
    if (flatten) {
      for (const o of p.objs) {
        try { await drawObject(out, page, o, m, quality); } catch (e) { console.warn('draw failed', o.type, e); }
      }
    }
    drawn.push(i);
    onProgress && onProgress((i + 1) / pages.length);
  }
  const bytes = await out.save({ useObjectStreams: true });
  return bytes;
}

async function drawObject(doc, page, o, m, quality) {
  const { dw, dh } = m;
  const op = (o.opacity ?? 100) / 100;
  if (o.type === 'cover') {
    const r = m.place(o.x * dw, o.y * dh, o.w * dw, o.h * dh);
    page.drawRectangle({ x: r.x, y: r.y, width: r.width, height: r.height, rotate: PL.degrees(r.rotate), color: PL.rgb(...(hexToRgb01(o.color || '#ffffff'))), opacity: op });
    return;
  }
  if (o.type === 'shape') {
    const bx = Math.min(o.x, o.x + o.w), by = Math.min(o.y, o.y + o.h);
    const bw = Math.abs(o.w), bh = Math.abs(o.h);
    const color = PL.rgb(...hexToRgb01(o.color));
    const common = { borderColor: color, borderWidth: o.width, opacity: op, borderOpacity: op };
    if (o.shape === 'ellipse' || o.shape === 'circle') {
      const c = m.center(bx * dw, by * dh, bw * dw, bh * dh);
      page.drawEllipse({
        x: c.cx, y: c.cy, xScale: bw * dw / 2, yScale: bh * dh / 2,
        borderColor: color, borderWidth: o.width, opacity: op, borderOpacity: op,
        ...(o.fill ? { color } : {})
      });
      return;
    }
    if (o.shape === 'line') {
      const a = m.mapPt(o.x, o.y), b = m.mapPt(o.x + o.w, o.y + o.h);
      page.drawLine({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, thickness: o.width, color, opacity: op });
      return;
    }
    const pts = shapePolygon(o.shape, bx * dw, by * dh, bw * dw, bh * dh);
    const user = pts.map(([px, py]) => m.mapPt(px / dw, py / dh));
    const K = Math.max(...user.map(p => p[1])) + 1;
    const d = 'M ' + user.map(([ux, uy]) => `${ux.toFixed(2)} ${(K - uy).toFixed(2)}`).join(' L ') + ' Z';
    page.drawSvgPath(d, {
      x: 0, y: K, borderColor: color, borderWidth: o.width, borderOpacity: op, opacity: op,
      ...(o.fill ? { color } : {})
    });
    return;
  }
  if (o.type === 'line') {
    const a = m.mapPt(o.x1, o.y1), b = m.mapPt(o.x2, o.y2);
    page.drawLine({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, thickness: o.width, color: PL.rgb(...hexToRgb01(o.color)), opacity: op });
    return;
  }
  if (o.type === 'ink') {
    const color = PL.rgb(...hexToRgb01(o.color));
    const pts = o.points;
    if (pts.length === 1) {
      const a = m.mapPt(pts[0][0] * dw, pts[0][1] * dh);
      page.drawCircle({ x: a[0], y: a[1], size: o.width / 2, color, opacity: op });
      return;
    }
    for (let i = 1; i < pts.length; i++) {
      const a = m.mapPt(pts[i - 1][0] * dw, pts[i - 1][1] * dh);
      const b = m.mapPt(pts[i][0] * dw, pts[i][1] * dh);
      page.drawLine({ start: { x: a[0], y: a[1] }, end: { x: b[0], y: b[1] }, thickness: o.width, color, opacity: op, lineCap: PL.LineCapStyle.Round });
    }
    return;
  }
  if (o.type === 'text') {
    const { dataUrl, wPt, hPt } = rasterText(o, dw, dh, quality);
    let durl = dataUrl, w2 = wPt, h2 = hPt, pivot = { dx: 0, dy: 0 };
    if (o.rot) {
      const rot = await rotateCanvasDataUrl(dataUrl, o.rot);
      durl = rot.dataUrl; w2 = rot.wPt / quality; h2 = rot.hPt / quality; pivot = { dx: rot.pivot.dx / quality, dy: rot.pivot.dy / quality };
    }
    const png = await dataUrlToPng(doc, durl);
    const r = m.place(o.x * dw - pivot.dx, o.y * dh - pivot.dy, w2, h2);
    page.drawImage(png, { x: r.x, y: r.y, width: r.width, height: r.height, rotate: PL.degrees(r.rotate), opacity: op });
    return;
  }
  if (o.type === 'image') {
    let durl = o.src, w2 = o.w * dw, h2 = o.h * dh, pivot = { dx: 0, dy: 0 };
    if (o.rot) {
      const rot = await rotateCanvasDataUrl(o.src, o.rot);
      durl = rot.dataUrl; w2 = rot.wPt; h2 = rot.hPt; pivot = rot.pivot;
    }
    const img = await embedDataUrl(doc, durl);
    const r = m.place(o.x * dw - pivot.dx, o.y * dh - pivot.dy, w2, h2);
    page.drawImage(img, { x: r.x, y: r.y, width: r.width, height: r.height, rotate: PL.degrees(r.rotate), opacity: op });
    return;
  }
  if (o.type === 'note') {
    const size = 22;
    const r = m.place(o.x * dw, o.y * dh, size, size);
    page.drawRectangle({ ...r, rotate: PL.degrees(r.rotate), color: PL.rgb(...hexToRgb01(o.color || '#ffd166')), borderColor: PL.rgb(.25, .2, 0), borderWidth: .5 });
    if (o.text) {
      const t = rasterText({ ...o, type: 'text', text: o.text, size: 9, color: '#2b2b2b', w: 1.6, h: .1, align: 'start' }, dw, dh, quality);
      const png = await dataUrlToPng(doc, t.dataUrl);
      const r2 = m.place(o.x * dw + size + 3, o.y * dh, t.wPt, t.hPt);
      page.drawImage(png, { x: r2.x, y: r2.y, width: r2.width, height: r2.height, rotate: PL.degrees(r2.rotate) });
    }
  }
}

function hexToRgb01(hex) {
  const s = String(hex || '#000').replace('#', '');
  const n = s.length === 3 ? s.split('').map(c => c + c).join('') : s;
  return [parseInt(n.slice(0, 2), 16) / 255, parseInt(n.slice(2, 4), 16) / 255, parseInt(n.slice(4, 6), 16) / 255];
}
async function embedDataUrl(doc, dataUrl) {
  if (dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) return doc.embedJpg(dataUrl);
  return doc.embedPng(dataUrl);
}

/* ---------- export actions ---------- */
export async function exportPdf({ quality = 3, share = false } = {}) {
  return withBusy('بنجهّز ملف PDF…', async () => {
    const bytes = await buildPdf({ quality });
    const name = (state.doc.name || 'document').replace(/\.pdf$/i, '') + '.pdf';
    const blob = new Blob([bytes], { type: 'application/pdf' });
    if (share && navigator.canShare && navigator.canShare({ files: [new File([blob], name, { type: 'application/pdf' })] })) {
      try {
        await navigator.share({ files: [new File([blob], name, { type: 'application/pdf' })], title: name });
        toast('اتفتحت نافذة المشاركة', 'ok');
        return bytes;
      } catch (e) { /* fall through to download */ }
    }
    download(blob, name);
    toast(`تم تصدير ${name} (${fmtBytes(bytes.length)})`, 'ok');
    return bytes;
  });
}

export async function printPdf() {
  const bytes = await buildPdf({ quality: 2 });
  const blob = new Blob([bytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const w = window.open(url, '_blank');
  if (!w) { download(blob, (state.doc.name || 'doc') + '.pdf'); toast('اتفتح التحميل — اطبعه من القارئ', ''); }
  else toast('افتح قائمة الطباعة من نافذة الملف', 'ok');
}
