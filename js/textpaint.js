/* textpaint.js — one text engine for preview and export so the screen matches the PDF */

export function textFontSpec(o, px) {
  return `${o.italic ? 'italic ' : ''}${o.bold ? '700' : '400'} ${px}px ${o.font || 'Cairo, sans-serif'}`;
}
export function textDirection(o) {
  return o.dir && o.dir !== 'auto' ? o.dir : (/[\u0600-\u06FF]/.test(o.text || '') ? 'rtl' : 'ltr');
}
export function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text ?? '').split('\n')) {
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
export function lineHeightFor(fontPx) { return fontPx * 1.28; }

/* Draw a text object into a canvas context. `scale` = px per PDF point.
   offsetX/offsetY are the canvas-space origin of the text box. */
export function drawTextBlock(ctx, o, { scale, width, offsetX = 0, offsetY = 0, padPx = 0 }) {
  const fontPx = Math.max(4, o.size || 16) * scale;
  const fontSpec = textFontSpec(o, fontPx);
  ctx.font = fontSpec;
  const maxW = Math.max(8, width - padPx * 2);
  const lines = wrapLines(ctx, o.text || '', maxW);
  const dir = textDirection(o);
  ctx.font = fontSpec; // measuring/wrapping never changes it, but be explicit
  ctx.direction = dir;
  ctx.textBaseline = 'top';
  ctx.fillStyle = o.color || '#000';
  const align = o.align === 'center' ? 'center' : (o.align === 'end' ? (dir === 'rtl' ? 'left' : 'right') : (dir === 'rtl' ? 'right' : 'left'));
  ctx.textAlign = align;
  const ax = align === 'center' ? offsetX + padPx + maxW / 2 : (align === 'right' ? offsetX + padPx + maxW : offsetX + padPx);
  const lineH = lineHeightFor(fontPx);
  lines.forEach((ln, i) => {
    const y = offsetY + padPx + i * lineH;
    ctx.fillText(ln, ax, y);
    if (o.underline) {
      const w = ctx.measureText(ln).width;
      const lx = align === 'center' ? ax - w / 2 : (align === 'right' ? ax - w : ax);
      ctx.fillRect(lx, y + fontPx * 1.05, w, Math.max(1, fontPx * 0.06));
    }
  });
  return { lines, lineH, fontPx };
}
