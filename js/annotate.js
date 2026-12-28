/* annotate.js — object model, overlay rendering, pointer tools */
import { $, state, h, uid, clamp, pushHistory, markDirty, toast, modal } from './core.js';
import { hexToCss } from './color.js';
import { pageDisplaySize, viewer, rerenderAll } from './viewer.js';
import { drawTextBlock } from './textpaint.js';

const SVGNS = 'http://www.w3.org/2000/svg';
export function svgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVGNS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== undefined && v !== null) el.setAttribute(k, v);
  return el;
}

export const TOOL_DEFAULTS = {
  pen: { size: 3, opacity: 100 },
  pencil: { size: 2, opacity: 90 },
  highlighter: { size: 16, opacity: 45 },
  eraser: { size: 14, opacity: 100 },
  underline: { size: 2, opacity: 100 },
  strike: { size: 2, opacity: 100 },
  shape: { size: 2, opacity: 100 },
  arrow: { size: 2.5, opacity: 100 },
  cover: { size: 1, opacity: 100 },
};

/* ================= rendering ================= */
export function renderOverlay(box) {
  if (!box) return;
  const idx = +box.dataset.idx;
  const p = state.doc?.pages[idx];
  const layer = box.querySelector('.annot-layer');
  if (!p || !layer) return;
  const W = +box.dataset.w || 595, H = +box.dataset.h || 842;
  const scale = +box.dataset.scale || 1;
  layer.innerHTML = '';
  const svg = svgEl('svg', {
    class: 'shape-layer', width: '100%', height: '100%',
    viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none',
    style: 'position:absolute;inset:0;pointer-events:none;overflow:visible'
  });
  layer.append(svg);

  for (const o of p.objs) {
    let node = null;
    if (o.type === 'ink') node = inkPath(o, W, H);
    else if (o.type === 'line') node = lineEl(o, W, H);
    else if (o.type === 'shape') node = shapeEl(o, W, H);
    else if (o.type === 'cover') node = svgEl('rect', {
      x: o.x * W, y: o.y * H, width: o.w * W, height: o.h * H,
      fill: o.color || '#ffffff', opacity: (o.opacity ?? 100) / 100
    });
    else if (o.type === 'text') node = textNode(o, W, H, scale, box);
    else if (o.type === 'image') node = imageNode(o, W, H, box);
    else if (o.type === 'note') node = noteNode(o, W, H, box);
    if (!node) continue;
    if (!node.getAttribute('data-oid')) node.setAttribute('data-oid', o.id);
    layer.append(node);
  }
  if (state.multi && state.multi.page === idx) {
    for (const id of state.multi.ids) {
      const n = layer.querySelector(`[data-oid="${id}"]`);
      if (n) n.classList.add('sel');
    }
  }
  layer.classList.toggle('pen-mode', state.tool !== 'select');
  layer.style.touchAction = state.tool === 'select' ? 'pan-y' : 'none';
}

function inkPath(o, W, H) {
  if (!o.points.length) return svgEl('g');
  let d = '';
  const pts = o.points.map(([x, y]) => [x * W, y * H]);
  d = `M ${pts[0][0].toFixed(2)} ${pts[0][1].toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) d += ` L ${pts[i][0].toFixed(2)} ${pts[i][1].toFixed(2)}`;
  const isHl = o.tool === 'highlighter';
  return svgEl('path', {
    d, fill: 'none', stroke: o.color, 'stroke-width': o.width,
    'stroke-opacity': (o.opacity ?? 100) / 100,
    'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    style: isHl ? 'mix-blend-mode:multiply' : ''
  });
}
function lineEl(o, W, H) {
  return svgEl('line', {
    x1: o.x1 * W, y1: o.y1 * H, x2: o.x2 * W, y2: o.y2 * H,
    stroke: o.color, 'stroke-width': o.width, 'stroke-opacity': (o.opacity ?? 100) / 100,
    'stroke-linecap': 'round'
  });
}
/* ---------- shapes ---------- */
export const SHAPES = [
  'rect', 'square', 'circle', 'ellipse', 'triangle', 'diamond', 'pentagon', 'hexagon', 'star',
  'line', 'arrow-right', 'arrow-left', 'arrow-up', 'arrow-down', 'arrow-double'
];
export const SHAPE_LABEL = {
  rect: 'مستطيل', square: 'مربع', circle: 'دائرة', ellipse: 'بيضاوي', triangle: 'مثلث',
  diamond: 'معيّن', pentagon: 'خماسي', hexagon: 'سداسي', star: 'نجمة', line: 'خط',
  'arrow-right': 'سهم يمين', 'arrow-left': 'سهم شمال', 'arrow-up': 'سهم فوق', 'arrow-down': 'سهم تحت',
  'arrow-double': 'سهم مزدوج'
};

const REG = {
  triangle: 3, diamond: 4, pentagon: 5, hexagon: 6
};

/* points in display space (y down) for the given shape inside its box */
export function shapePolygon(shape, x, y, w, h) {
  const P = (fx, fy) => [x + fx * w, y + fy * h];
  if (shape === 'rect' || shape === 'square') return [P(0, 0), P(1, 0), P(1, 1), P(0, 1)];
  if (shape === 'triangle') return [P(0.5, 0), P(1, 1), P(0, 1)];
  if (shape === 'diamond') return [P(0.5, 0), P(1, 0.5), P(0.5, 1), P(0, 0.5)];
  if (shape === 'star') {
    const pts = [];
    for (let i = 0; i < 10; i++) {
      const ang = -Math.PI / 2 + i * Math.PI / 5;
      const r = i % 2 === 0 ? 0.5 : 0.21;
      pts.push([x + w / 2 + Math.cos(ang) * r * w, y + h / 2 + Math.sin(ang) * r * h]);
    }
    return pts;
  }
  if (REG[shape]) {
    const n = REG[shape], pts = [];
    for (let i = 0; i < n; i++) {
      const ang = -Math.PI / 2 + i * 2 * Math.PI / n;
      pts.push([x + w / 2 + Math.cos(ang) * w / 2, y + h / 2 + Math.sin(ang) * h / 2]);
    }
    return pts;
  }
  if (shape === 'arrow-right' || shape === 'arrow-left' || shape === 'arrow-up' || shape === 'arrow-down') {
    const base = [[0, 0.34], [0.62, 0.34], [0.62, 0.08], [1, 0.5], [0.62, 0.92], [0.62, 0.66], [0, 0.66]];
    return base.map(([fx, fy]) => {
      if (shape === 'arrow-right') return P(fx, fy);
      if (shape === 'arrow-left') return P(1 - fx, fy);
      if (shape === 'arrow-up') return P(fy, 1 - fx);
      return P(fy, fx);
    });
  }
  if (shape === 'arrow-double') {
    const base = [[0, 0.5], [0.26, 0.12], [0.26, 0.34], [0.74, 0.34], [0.74, 0.12], [1, 0.5], [0.74, 0.88], [0.74, 0.66], [0.26, 0.66], [0.26, 0.88]];
    return base.map(([fx, fy]) => P(fx, fy));
  }
  return [P(0, 0), P(1, 0), P(1, 1), P(0, 1)];
}

function shapeEl(o, W, H) {
  const x = o.x * W, y = o.y * H, w = o.w * W, hh = o.h * H;
  const common = {
    stroke: o.color, 'stroke-width': o.width, 'stroke-opacity': (o.opacity ?? 100) / 100,
    fill: o.fill ? o.color : 'none', 'fill-opacity': o.fill ? (o.opacity ?? 100) / 100 : 0,
    'stroke-linejoin': 'round'
  };
  if (o.shape === 'ellipse' || o.shape === 'circle') {
    return svgEl('ellipse', { cx: x + w / 2, cy: y + hh / 2, rx: Math.abs(w / 2), ry: Math.abs(hh / 2), ...common });
  }
  if (o.shape === 'line') return svgEl('line', { x1: x, y1: y, x2: x + w, y2: y + hh, ...common, fill: 'none' });
  const pts = shapePolygon(o.shape, x, y, w, hh).map(p => `${p[0].toFixed(2)},${p[1].toFixed(2)}`).join(' ');
  return svgEl('polygon', { points: pts, ...common });
}

function textNode(o, W, H, scale, box) {
  const cssW = Math.max(4, (o.w || 0.3) * W * scale);
  let cssH = Math.max(4, (o.h || 0.05) * H * scale);
  const q = Math.min(3, Math.max(1.5, (window.devicePixelRatio || 1) * 1.5));
  const cv = h('canvas', { class: 'text-canvas' });
  const needH = paintTextCanvas(cv, o, cssW, cssH, q);
  if (needH > cssH) cssH = needH;
  const el = h('div', {
    class: 'obj text' + (state.selected && state.selected.obj === o ? ' sel' : ''),
    'data-oid': o.id,
    style: {
      left: (o.x * 100) + '%', top: (o.y * 100) + '%', width: (o.w * 100) + '%', height: (o.h * 100) + '%',
      opacity: (o.opacity ?? 100) / 100,
      transform: o.rot ? `rotate(${o.rot}deg)` : ''
    }
  }, cv);
  if (o.bg) el.style.background = o.bg;
  return el;
}

/* the preview uses the very same painter as the exported PDF, so Arabic
   shaping, wrapping, underline and alignment look identical on screen */
export function paintTextCanvas(cv, o, cssW, cssH, q) {
  cv.width = Math.max(8, Math.round(cssW * q));
  cv.height = Math.max(8, Math.round(cssH * q));
  cv.style.width = '100%';
  cv.style.display = 'block';
  const ctx = cv.getContext('2d');
  const r = drawTextBlock(ctx, o, { scale: q, width: cv.width, offsetX: 0, offsetY: 0, padPx: 0 });
  const need = Math.max(cssH, (r.lines.length * r.lineH) / q + 2);
  cv.style.height = Math.round(need) + 'px';
  return need;
}

/* DOM twin of a text object, used only while editing (contenteditable) */
function textEditorNode(o, scale) {
  return h('div', {
    class: 'text-editing',
    style: {
      position: 'absolute', inset: '0',
      font: `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${(o.size * scale).toFixed(1)}px ${o.font || 'Cairo, sans-serif'}`,
      color: o.color, textAlign: o.align || 'start',
      textDecoration: o.underline ? 'underline' : 'none',
      direction: o.dir || (/[\u0600-\u06FF]/.test(o.text || '') ? 'rtl' : 'ltr'),
      whiteSpace: 'pre-wrap', overflow: 'hidden', lineHeight: '1.28', outline: 'none', background: 'rgba(255,255,255,.06)'
    }
  });
}

function imageNode(o, W, H, box) {
  const el = h('div', {
    class: 'obj', 'data-oid': o.id,
    style: {
      left: (o.x * 100) + '%', top: (o.y * 100) + '%', width: (o.w * 100) + '%', height: (o.h * 100) + '%',
      opacity: (o.opacity ?? 100) / 100, transform: o.rot ? `rotate(${o.rot}deg)` : '',
      pointerEvents: 'none'
    }
  }, h('img', { src: o.src, style: { width: '100%', height: '100%', objectFit: 'contain', display: 'block', pointerEvents: 'none' }, draggable: 'false' }));
  if (state.selected && state.selected.obj === o) el.classList.add('sel');
  return el;
}
function noteNode(o, W, H, box) {
  const el = h('div', {
    class: 'obj note' + (state.selected && state.selected.obj === o ? ' sel' : ''), 'data-oid': o.id,
    title: o.text,
    style: { left: (o.x * 100) + '%', top: (o.y * 100) + '%', background: o.color || '#ffd166', width: (o.size || 22) + 'px', height: (o.size || 22) + 'px' }
  }, '💬');
  return el;
}

export function renderAllOverlays() {
  document.querySelectorAll('.page-box').forEach(renderOverlay);
}

/* ================= selection UI ================= */
export function clearSelection() {
  state.selected = null;
  renderAllOverlays();
  document.dispatchEvent(new CustomEvent('sel:changed'));
}
export function selectObj(pageIdx, obj) {
  state.selected = { page: pageIdx, obj };
  renderAllOverlays();
  document.dispatchEvent(new CustomEvent('sel:changed'));
  const box = viewer()?.querySelector(`.page-box[data-idx="${pageIdx}"]`);
  const node = box?.querySelector(`[data-oid="${obj.id}"]`);
  if (node && !node.querySelector('.handle')) {
    node.append(
      h('div', { class: 'handle br', 'data-handle': 'br' }),
      h('div', { class: 'handle rot', 'data-handle': 'rot' }, '↻'),
      h('div', { class: 'handle del', 'data-handle': 'del' }, '✕')
    );
  }
}

/* ================= geometry helpers ================= */
function norm(e, layer) {
  const r = layer.getBoundingClientRect();
  return { x: clamp((e.clientX - r.left) / r.width, 0, 1), y: clamp((e.clientY - r.top) / r.height, 0, 1), r };
}
function hitTest(objs, x, y, boxW, boxH) {
  for (let i = objs.length - 1; i >= 0; i--) {
    const o = objs[i];
    if (o.type === 'note') {
      if (Math.abs(x - o.x) < 30 / boxW && Math.abs(y - o.y) < 30 / boxH) return o;
      continue;
    }
    if (o.type === 'ink') {
      const tol = Math.max(o.width, 6) / boxW;
      for (const [px, py] of o.points) {
        if (Math.abs(px - x) < tol && Math.abs(py - y) < tol * (boxW / boxH)) return o;
      }
      continue;
    }
    if (o.type === 'line') {
      const minx = Math.min(o.x1, o.x2), maxx = Math.max(o.x1, o.x2);
      const miny = Math.min(o.y1, o.y2), maxy = Math.max(o.y1, o.y2);
      const tol = Math.max(o.width, 6) / boxW;
      if (x >= minx - tol && x <= maxx + tol && y >= miny - tol && y <= maxy + tol) return o;
      continue;
    }
    const x0 = Math.min(o.x, o.x + (o.w || 0)), x1 = Math.max(o.x, o.x + (o.w || 0));
    const y0 = Math.min(o.y, o.y + (o.h || 0)), y1 = Math.max(o.y, o.y + (o.h || 0));
    if (x >= x0 && x <= x1 && y >= y0 && y <= y1) return o;
  }
  return null;
}

/* ================= region selection (lasso / marquee) ================= */
export function clearMulti() {
  if (!state.multi) return;
  state.multi = null;
  renderAllOverlays();
  document.dispatchEvent(new CustomEvent('sel:changed'));
}
export function objBBox(o) {
  if (o.type === 'ink') {
    let x0 = 1, y0 = 1, x1 = 0, y1 = 0;
    for (const [x, y] of o.points) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x0, y0, x1, y1 };
  }
  if (o.type === 'line') return { x0: Math.min(o.x1, o.x2), y0: Math.min(o.y1, o.y2), x1: Math.max(o.x1, o.x2), y1: Math.max(o.y1, o.y2) };
  if (o.type === 'note') return { x0: o.x - 0.012, y0: o.y - 0.012, x1: o.x + 0.012, y1: o.y + 0.012 };
  const x0 = Math.min(o.x, o.x + (o.w || 0)), x1 = Math.max(o.x, o.x + (o.w || 0));
  const y0 = Math.min(o.y, o.y + (o.h || 0)), y1 = Math.max(o.y, o.y + (o.h || 0));
  return { x0, y0, x1, y1 };
}
function pointInPoly(x, y, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi) + xi)) inside = !inside;
  }
  return inside;
}
function pickInRegion(page, region, mode) {
  const ids = [];
  for (const o of page.objs) {
    const b = objBBox(o);
    if (mode === 'marquee') {
      if (b.x1 >= region.x0 && b.x0 <= region.x1 && b.y1 >= region.y0 && b.y0 <= region.y1) ids.push(o.id);
    } else {
      const cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
      if (pointInPoly(cx, cy, region) || pointInPoly(b.x0, b.y0, region) || pointInPoly(b.x1, b.y1, region)) ids.push(o.id);
    }
  }
  return ids;
}
export function deleteMulti() {
  if (!state.multi || !state.multi.ids.length) return false;
  const { page, ids } = state.multi;
  pushHistory('delete group');
  state.doc.pages[page].objs = state.doc.pages[page].objs.filter(o => !ids.includes(o.id));
  state.multi = null;
  markDirty(); renderAllOverlays();
  document.dispatchEvent(new CustomEvent('sel:changed'));
  return true;
}
export function setMultiColor(color) {
  if (!state.multi || !state.multi.ids.length) return false;
  const { page, ids } = state.multi;
  pushHistory('group colour');
  for (const o of state.doc.pages[page].objs) if (ids.includes(o.id) && o.type !== 'image') o.color = color;
  markDirty(); renderAllOverlays();
  return true;
}

/* ================= pointer handling ================= */
let drag = null;

export function bindViewerPointer() {
  const v = viewer();
  if (!v || v.dataset.bound === '1') return;
  v.dataset.bound = '1';

  document.addEventListener('gesture:pinch', e => { if (e.detail && e.detail.active) drag = null; });
  v.addEventListener('pointerdown', e => {
    const layer = e.target.closest('.annot-layer');
    if (!layer || !state.doc) return;
    if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
    const box = layer.closest('.page-box');
    const idx = +box.dataset.idx;
    const page = state.doc.pages[idx];
    const W = +box.dataset.w || 595, H = +box.dataset.h || 842;
    const pt = norm(e, layer);

    /* handles */
    const handle = e.target.closest('[data-handle]');
    if (handle && state.selected) {
      e.preventDefault();
      const o = state.selected.obj;
      drag = { kind: 'handle', h: handle.dataset.handle, o, idx, box, start: pt, orig: JSON.parse(JSON.stringify(o)), layer };
      layer.setPointerCapture(e.pointerId);
      return;
    }

    const tool = state.tool;

    /* region selection tools */
    if (tool === 'lasso' || tool === 'marquee') {
      e.preventDefault();
      clearSelection();
      const svg = layer.querySelector('svg.shape-layer');
      const ghost = tool === 'marquee'
        ? svgEl('rect', { class: 'sel-ghost', fill: 'rgba(26,115,232,.12)', stroke: '#1a73e8', 'stroke-width': 1.5, 'stroke-dasharray': '5 4', 'vector-effect': 'non-scaling-stroke' })
        : svgEl('polygon', { class: 'sel-ghost', fill: 'rgba(26,115,232,.12)', stroke: '#1a73e8', 'stroke-width': 1.5, 'stroke-dasharray': '5 4', 'vector-effect': 'non-scaling-stroke' });
      if (svg) svg.append(ghost);
      drag = { kind: 'region', idx, box, layer, start: pt, mode: tool, ghost, W, H, path: [[pt.x, pt.y]] };
      layer.setPointerCapture(e.pointerId);
      return;
    }

    /* select tool */
    if (tool === 'select') {
      const node = e.target.closest('[data-oid]');
      let obj = null;
      if (node) obj = page.objs.find(o => o.id === node.dataset.oid);
      if (!obj) obj = hitTest(page.objs, pt.x, pt.y, layer.clientWidth, layer.clientHeight);
      if (obj && state.multi && state.multi.page === idx && state.multi.ids.includes(obj.id)) {
        const group = page.objs.filter(o => state.multi.ids.includes(o.id)).map(o => ({ o, orig: JSON.parse(JSON.stringify(o)) }));
        drag = { kind: 'moveMulti', idx, box, layer, start: pt, group, moved: false };
        layer.setPointerCapture(e.pointerId);
        e.preventDefault();
        return;
      }
      if (obj) {
        clearMulti();
        selectObj(idx, obj);
        if (obj.type === 'note') { openNoteEditor(idx, obj); return; }
        drag = { kind: 'move', o: obj, idx, box, start: pt, orig: JSON.parse(JSON.stringify(obj)), layer, moved: false };
        layer.setPointerCapture(e.pointerId);
        e.preventDefault();
      } else {
        clearSelection(); clearMulti();
      }
      return;
    }

    e.preventDefault();
    const st = state.style;

    if (tool === 'text') {
      const o = {
        id: uid(), type: 'text', x: pt.x, y: pt.y, w: 0.4, h: 0.06,
        text: '', font: st.font, size: st.size || 16, color: st.color, opacity: st.opacity, rot: 0,
        align: st.align || 'start', bold: !!st.bold, italic: !!st.italic, underline: !!st.underline, dir: st.dir || 'auto'
      };
      pushHistory('add text');
      page.objs.push(o);
      renderOverlay(box);
      selectObj(idx, o);
      editText(idx, o);
      markDirty();
      return;
    }

    if (tool === 'note') {
      const o = { id: uid(), type: 'note', x: pt.x, y: pt.y, text: '', color: st.color, size: 22 };
      pushHistory('add note');
      page.objs.push(o);
      renderOverlay(box);
      openNoteEditor(idx, o, true);
      markDirty();
      return;
    }

    if (tool === 'signature') {
      document.dispatchEvent(new CustomEvent('tool:signature', { detail: { idx, at: pt } }));
      return;
    }

    if (['pen', 'pencil', 'highlighter', 'eraser'].includes(tool)) {
      const width = st.size;
      const o = {
        id: uid(), type: 'ink', tool, points: [[pt.x, pt.y]],
        color: tool === 'eraser' ? '#000' : st.color,
        width: tool === 'eraser' ? width : width,
        opacity: tool === 'eraser' ? 100 : st.opacity
      };
      if (tool === 'eraser') {
        pushHistory('erase');
        drag = { kind: 'erase', idx, box, layer };
        eraseAt(page, pt, width, box, layer);
        layer.setPointerCapture(e.pointerId);
        return;
      }
      pushHistory('ink');
      drag = { kind: 'ink', o, idx, box, layer, points: [[pt.x, pt.y]] };
      layer.setPointerCapture(e.pointerId);
      layer.__live = o;
      page.objs.push(o);
      renderOverlay(box);
      return;
    }

    if (tool === 'underline' || tool === 'strike') {
      pushHistory('line');
      drag = { kind: 'line', idx, box, layer, start: pt, tool };
      layer.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'shape' || tool === 'arrow' || tool === 'cover') {
      pushHistory('shape');
      drag = { kind: 'shape', idx, box, layer, start: pt, tool };
      layer.setPointerCapture(e.pointerId);
      layer.__preview = null;
      return;
    }
  });

  v.addEventListener('pointermove', e => {
    if (!drag) return;
    const layer = drag.layer;
    const pt = norm(e, layer);
    const page = state.doc.pages[drag.idx];
    const W = +drag.box.dataset.w || 595, H = +drag.box.dataset.h || 842;

    if (drag.kind === 'move') {
      const dx = pt.x - drag.start.x, dy = pt.y - drag.start.y;
      if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002) {
        if (!drag.moved) { pushHistory('move'); drag.moved = true; }
      }
      const o = drag.o;
      if (o.type === 'line') { o.x1 = drag.orig.x1 + dx; o.y1 = drag.orig.y1 + dy; o.x2 = drag.orig.x2 + dx; o.y2 = drag.orig.y2 + dy; }
      else if (o.type === 'ink') { o.points = drag.orig.points.map(([x, y]) => [x + dx, y + dy]); }
      else { o.x = clamp(drag.orig.x + dx, -0.2, 1.2); o.y = clamp(drag.orig.y + dy, -0.2, 1.2); }
      renderOverlay(drag.box);
      return;
    }

    if (drag.kind === 'handle') {
      const o = drag.o, or = drag.orig;
      if (drag.h === 'br') {
        if (o.type === 'line') { o.x2 = pt.x; o.y2 = pt.y; }
        else { o.w = Math.max(0.01, pt.x - or.x); o.h = Math.max(0.01, pt.y - or.y); }
      } else if (drag.h === 'rot') {
        const cx = or.x + (or.w || 0) / 2, cy = or.y + (or.h || 0) / 2;
        o.rot = Math.round(Math.atan2(pt.y - cy, pt.x - cx) * 180 / Math.PI + 90);
      }
      renderOverlay(drag.box);
      return;
    }

    if (drag.kind === 'region') {
      const W = drag.W, H = drag.H;
      drag.end = pt;
      if (drag.mode === 'marquee') {
        const x = Math.min(drag.start.x, pt.x) * W, y = Math.min(drag.start.y, pt.y) * H;
        drag.ghost.setAttribute('x', x); drag.ghost.setAttribute('y', y);
        drag.ghost.setAttribute('width', Math.abs(pt.x - drag.start.x) * W);
        drag.ghost.setAttribute('height', Math.abs(pt.y - drag.start.y) * H);
      } else {
        drag.path.push([pt.x, pt.y]);
        drag.ghost.setAttribute('points', drag.path.map(([x, y]) => `${(x * W).toFixed(2)},${(y * H).toFixed(2)}`).join(' '));
      }
      return;
    }

    if (drag.kind === 'moveMulti') {
      const dx = pt.x - drag.start.x, dy = pt.y - drag.start.y;
      for (const { o, orig } of drag.group) {
        if (o.type === 'ink') o.points = orig.points.map(([x, y]) => [clamp(x + dx, 0, 1), clamp(y + dy, 0, 1)]);
        else if (o.type === 'line') { o.x1 = orig.x1 + dx; o.y1 = orig.y1 + dy; o.x2 = orig.x2 + dx; o.y2 = orig.y2 + dy; }
        else { o.x = orig.x + dx; o.y = orig.y + dy; }
      }
      drag.moved = drag.moved || Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002;
      renderOverlay(drag.box);
      return;
    }

    if (drag.kind === 'ink') {
      const last = drag.o.points[drag.o.points.length - 1];
      if (Math.hypot(pt.x - last[0], pt.y - last[1]) > 0.0015) {
        drag.o.points.push([pt.x, pt.y]);
        renderOverlay(drag.box);
      }
      return;
    }

    if (drag.kind === 'erase') { eraseAt(page, pt, state.style.size, drag.box, layer); return; }

    if (drag.kind === 'line') {
      if (!drag.previewObj) {
        drag.previewObj = { id: 'prev', type: 'line', x1: drag.start.x, y1: drag.start.y, x2: pt.x, y2: pt.y, color: state.style.color, width: state.style.size, opacity: state.style.opacity };
        page.objs.push(drag.previewObj);
      }
      Object.assign(drag.previewObj, { x2: pt.x, y2: drag.start.y + (drag.tool === 'strike' ? (state.style.size / H) * 4 : 0) });
      renderOverlay(drag.box);
      return;
    }

    if (drag.kind === 'shape') {
      if (!drag.previewObj) {
        drag.previewObj = {
          id: 'prev', type: drag.tool === 'cover' ? 'cover' : 'shape',
          shape: drag.tool === 'arrow' ? (state.style.shape.startsWith('arrow') ? state.style.shape : 'arrow-right') : state.style.shape,
          x: drag.start.x, y: drag.start.y, w: 0, h: 0,
          color: drag.tool === 'cover' ? '#ffffff' : state.style.color,
          width: state.style.size, fill: state.style.fill, opacity: state.style.opacity
        };
        page.objs.push(drag.previewObj);
      }
      const o = drag.previewObj;
      o.x = Math.min(pt.x, drag.start.x); o.y = Math.min(pt.y, drag.start.y);
      o.w = Math.abs(pt.x - drag.start.x); o.h = Math.abs(pt.y - drag.start.y);
      if (o.type === 'shape' && (o.shape === 'square' || o.shape === 'circle')) {
        const side = Math.min(o.w, o.h);
        o.w = side; o.h = side;
        if (pt.x < drag.start.x) o.x = drag.start.x - side;
        if (pt.y < drag.start.y) o.y = drag.start.y - side;
      }
      if (o.type === 'shape' && o.shape === 'line') { o.x = drag.start.x; o.y = drag.start.y; o.w = pt.x - drag.start.x; o.h = pt.y - drag.start.y; }
      renderOverlay(drag.box);
      return;
    }
  });

  const endDrag = e => {
    if (!drag) return;
    const d = drag; drag = null;
    const page = state.doc.pages[d.idx];
    if (d.kind === 'move' && d.moved) markDirty();
    if (d.kind === 'moveMulti' && d.moved) markDirty();
    if (d.kind === 'region') {
      const W = d.W, H = d.H;
      let ids = [];
      if (d.mode === 'marquee') {
        const region = { x0: Math.min(d.start.x, d.end.x), x1: Math.max(d.start.x, d.end.x), y0: Math.min(d.start.y, d.end.y), y1: Math.max(d.start.y, d.end.y) };
        if (region.x1 - region.x0 > 0.004 || region.y1 - region.y0 > 0.004) ids = pickInRegion(page, region, 'marquee');
      } else if (d.path.length > 3) {
        ids = pickInRegion(page, d.path, 'lasso');
      }
      state.multi = ids.length ? { page: d.idx, ids } : null;
      if (ids.length) toast(`اتحدد ${ids.length} عنصر`);
      document.dispatchEvent(new CustomEvent('sel:changed'));
      renderOverlay(d.box);
      return;
    }
    if (d.kind === 'handle') { d.o.id === 'prev' || markDirty(); pushHistory('edit'); }
    if (d.kind === 'ink') { if (d.o.points.length > 1) { markDirty(); } else { page.objs = page.objs.filter(o => o !== d.o); renderOverlay(d.box); } }
    if (d.kind === 'erase') { markDirty(); }
    if (d.kind === 'line' || d.kind === 'shape') {
      const o = d.previewObj;
      if (o) {
        if (Math.abs(o.w || 0) < 0.004 && Math.abs(o.h || 0) < 0.004 && o.type !== 'shape') {
          page.objs = page.objs.filter(x => x !== o);
        } else {
          o.id = uid();
          if (o.type === 'line' && Math.abs(o.x2 - o.x1) < 0.004) page.objs = page.objs.filter(x => x !== o);
          else { markDirty(); }
        }
        renderOverlay(d.box);
      }
    }
    if (d.kind === 'ink' || d.kind === 'shape') renderAllOverlays();
  };
  v.addEventListener('pointerup', endDrag);
  v.addEventListener('pointercancel', endDrag);
  v.addEventListener('pointerleave', e => { /* keep stroke alive until pointerup */ });
}

function eraseAt(page, pt, width, box, layer) {
  const W = layer.clientWidth || 595;
  const tol = Math.max(width / 2 / W, 0.006);
  const before = page.objs.length;
  if (state.style.eraserMode === 'stroke') {
    const hit = hitTest(page.objs, pt.x, pt.y, layer.clientWidth, layer.clientHeight);
    if (hit && hit.type !== 'note') {
      page.objs = page.objs.filter(o => o !== hit);
      if (state.selected && state.selected.obj === hit) state.selected = null;
      renderOverlay(box);
    }
    return;
  }
  page.objs = page.objs.filter(o => {
    if (o.type === 'ink') {
      return !o.points.some(([x, y]) => Math.abs(x - pt.x) < tol && Math.abs(y - pt.y) < tol * (layer.clientWidth / layer.clientHeight));
    }
    if (o.type === 'line') {
      const minx = Math.min(o.x1, o.x2) - tol, maxx = Math.max(o.x1, o.x2) + tol;
      const miny = Math.min(o.y1, o.y2) - tol, maxy = Math.max(o.y1, o.y2) + tol;
      return !(pt.x >= minx && pt.x <= maxx && pt.y >= miny && pt.y <= maxy);
    }
    return true;
  });
  if (page.objs.length !== before) renderOverlay(box);
}


/* grow a text box so its longest line fits, keeping the anchor edge
   (right edge for RTL, left for LTR) so nothing spills off the page */
export function fitTextBox(o, pageW, pageH) {
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${Math.max(4, o.size || 16)}px ${o.font || 'Cairo, sans-serif'}`;
  let maxW = 0;
  for (const para of String(o.text || '').split('\n')) maxW = Math.max(maxW, ctx.measureText(para).width);
  if (!maxW) return;
  const margin = 0.02;
  const wantW = Math.min(1 - margin * 2, maxW / pageW + 0.012);
  if (wantW > (o.w || 0)) {
    const rtl = (o.dir && o.dir !== 'auto' ? o.dir : (/[\u0600-\u06FF]/.test(o.text || '') ? 'rtl' : 'ltr')) === 'rtl';
    if (rtl) {
      const right = (o.x || 0) + (o.w || 0);
      o.w = wantW;
      o.x = Math.max(margin, Math.min(right, 1 - margin) - wantW);
    } else {
      o.w = wantW;
      o.x = Math.min(o.x || 0, 1 - margin - wantW);
      if (o.x < margin) o.x = margin;
    }
  }
  const lineH = Math.max(4, o.size || 16) * 1.28;
  const lines = String(o.text || '').split('\n').length;
  const wantH = Math.min(1, (lines * lineH) / pageH + 0.01);
  if (wantH > (o.h || 0)) o.h = wantH;
}

/* ================= text editing ================= */
export function editText(idx, obj) {
  const box = viewer()?.querySelector(`.page-box[data-idx="${idx}"]`);
  if (!box) return;
  const node = box.querySelector(`[data-oid="${obj.id}"]`);
  if (!node) return;
  const scale = +box.dataset.scale || 1;
  const ed = textEditorNode(obj, scale);
  ed.contentEditable = 'true';
  ed.textContent = obj.text || '';
  node.classList.add('editing');
  node.append(ed);
  ed.focus();
  const sel = window.getSelection(); sel.removeAllRanges();
  const range = document.createRange(); range.selectNodeContents(ed); sel.addRange(range);
  let done = false;
  const commit = () => {
    if (done) return; done = true;
    const txt = ed.innerText.replace(/\u00a0/g, ' ');
    ed.remove();
    node.classList.remove('editing');
    if (!txt.trim()) {
      state.doc.pages[idx].objs = state.doc.pages[idx].objs.filter(o => o !== obj);
      renderOverlay(box); markDirty(); return;
    }
    if (txt !== obj.text) { pushHistory('text'); obj.text = txt; markDirty(); }
    fitTextBox(obj, +box.dataset.w || 595, +box.dataset.h || 842);
    renderOverlay(box);
  };
  ed.addEventListener('blur', commit, { once: true });
  ed.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.preventDefault(); ed.blur(); }
    e.stopPropagation();
  });
}

export function openNoteEditor(idx, obj, isNew = false) {
  const ta = h('textarea', { rows: 5, style: { width: '100%', resize: 'vertical' } });
  ta.value = obj.text || '';
  const del = h('button', { class: 'btn danger' }, 'حذف الملاحظة');
  const ok = h('button', { class: 'btn primary' }, 'حفظ');
  const m = modal({ title: 'ملاحظة لاصقة', body: h('div', { class: 'field' }, h('label', {}, 'نص الملاحظة'), ta), footer: [ok, del] });
  setTimeout(() => ta.focus(), 60);
  ok.onclick = () => {
    if (!obj.text && !ta.value.trim()) {
      state.doc.pages[idx].objs = state.doc.pages[idx].objs.filter(o => o !== obj);
    } else if (ta.value !== obj.text) { pushHistory('note'); obj.text = ta.value; markDirty(); }
    m.close(); renderAllOverlays();
  };
  del.onclick = () => {
    pushHistory('del note');
    state.doc.pages[idx].objs = state.doc.pages[idx].objs.filter(o => o !== obj);
    markDirty(); m.close(); renderAllOverlays();
  };
}

/* ================= object ops ================= */
export function deleteSelected() {
  if (!state.selected) return false;
  const { page, obj } = state.selected;
  pushHistory('delete');
  state.doc.pages[page].objs = state.doc.pages[page].objs.filter(o => o !== obj);
  state.selected = null;
  markDirty(); renderAllOverlays();
  return true;
}
export function duplicateSelected() {
  if (!state.selected) return false;
  const { page, obj } = state.selected;
  pushHistory('dup');
  const copy = JSON.parse(JSON.stringify(obj));
  copy.id = uid();
  if (copy.type === 'ink') copy.points = copy.points.map(([x, y]) => [x + 0.02, y + 0.02]);
  else if (copy.type === 'line') { copy.x1 += .02; copy.x2 += .02; copy.y1 += .02; copy.y2 += .02; }
  else { copy.x += 0.02; copy.y += 0.02; }
  state.doc.pages[page].objs.push(copy);
  selectObj(page, copy);
  markDirty();
  return true;
}
export function bringToFront() {
  if (!state.selected) return false;
  const { page, obj } = state.selected;
  pushHistory('front');
  const arr = state.doc.pages[page].objs;
  const i = arr.indexOf(obj);
  if (i >= 0) { arr.splice(i, 1); arr.push(obj); }
  markDirty(); renderAllOverlays();
  return true;
}

export function setSelectedStyle(patch) {
  if (!state.selected) return false;
  const { obj } = state.selected;
  pushHistory('style');
  Object.assign(obj, patch);
  markDirty(); renderAllOverlays();
  return true;
}

export function addImageObject(idx, src, at, size = { w: 0.3, h: 0.15 }) {
  const page = state.doc.pages[idx];
  const o = {
    id: uid(), type: 'image', x: clamp((at?.x ?? 0.3) - size.w / 2, 0, 1), y: clamp((at?.y ?? 0.4) - size.h / 2, 0, 1),
    w: size.w, h: size.h, src, opacity: 100, rot: 0
  };
  pushHistory('image');
  page.objs.push(o);
  markDirty(); renderAllOverlays();
  return o;
}
