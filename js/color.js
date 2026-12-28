/* color.js — Color Studio: wheel, sliders, HEX/RGB/HSL, palettes, recents */
import { h, modal, recentColors, palettes, setPalettes, saveSettings, toast } from './core.js';

/* ---------- color math ---------- */
export function hsvToRgb(hh, s, v) {
  hh = ((hh % 360) + 360) % 360; s = Math.max(0, Math.min(1, s)); v = Math.max(0, Math.min(1, v));
  const c = v * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = v - c;
  let r = 0, g = 0, b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0]; else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x]; else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}
export function rgbToHsv(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let hh = 0;
  if (d) {
    if (max === r) hh = 60 * (((g - b) / d) % 6);
    else if (max === g) hh = 60 * ((b - r) / d + 2);
    else hh = 60 * ((r - g) / d + 4);
  }
  if (hh < 0) hh += 360;
  return [hh, max ? d / max : 0, max];
}
export const rgbToHex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
export function hexToRgb(hex) {
  let s = String(hex || '').trim().replace(/^#/, '');
  if (s.length === 3) s = s.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(s)) return null;
  return [parseInt(s.slice(0, 2), 16), parseInt(s.slice(2, 4), 16), parseInt(s.slice(4, 6), 16)];
}
export function rgbToHsl(r, g, b) {
  r /= 255; g /= 255; b /= 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2, d = max - min;
  let hh = 0, s = 0;
  if (d) {
    s = d / (1 - Math.abs(2 * l - 1));
    if (max === r) hh = 60 * (((g - b) / d) % 6);
    else if (max === g) hh = 60 * ((b - r) / d + 2);
    else hh = 60 * ((r - g) / d + 4);
  }
  if (hh < 0) hh += 360;
  return [Math.round(hh), Math.round(s * 100), Math.round(l * 100)];
}
export function hslToRgb(hh, s, l) {
  s /= 100; l /= 100;
  const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs(((hh / 60) % 2) - 1)), m = l - c / 2;
  let r = 0, g = 0, b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0]; else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x]; else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c]; else [r, g, b] = [c, 0, x];
  return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}
/* intensity: 100 = full chroma, 0 = neutral gray of same luminance */
export function applyIntensity(rgb, intensity) {
  const k = Math.max(0, Math.min(100, intensity)) / 100;
  const y = Math.round(0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]);
  return rgb.map(v => Math.round(y + (v - y) * k));
}

export function hexToCss(hex, opacity = 100) {
  const rgb = hexToRgb(hex) || [0, 0, 0];
  return `rgba(${rgb[0]},${rgb[1]},${rgb[2]},${(opacity ?? 100) / 100})`;
}

/* ---------- studio ---------- */
export function openColorStudio(initial, { title = 'Color Studio', onLive, onDone } = {}) {
  const start = hexToRgb(initial) || [200, 16, 46];
  let [H, S, V] = rgbToHsv(...start);
  let intensity = 100, opacity = 100;
  const cur = () => applyIntensity(hsvToRgb(H, S, V), intensity);

  const body = h('div', { class: 'studio' });
  const wheelWrap = h('div', { class: 'wheel-wrap' });
  const wheel = h('canvas', { width: 400, height: 400, style: { width: '200px', height: '200px' } });
  const cursor = h('div', { class: 'wheel-cursor' });
  wheelWrap.append(wheel, cursor);

  const preview = h('div', { class: 'preview-swatch' });
  const hexLabel = h('div', { class: 'preview-hex', dir: 'ltr', style: { unicodeBidi: 'isolate', textAlign: 'start' } });
  const nativePick = h('input', {
    type: 'color', id: 'native-color', value: '#c8102e',
    title: 'منتقي ألوان النظام',
    style: {
      width: '46px', height: '46px', padding: '0', border: '1px solid #ffffff33',
      borderRadius: '12px', background: 'transparent', cursor: 'pointer'
    }
  });
  const nativeBtn = h('button', { class: 'chip', id: 'native-color-btn', title: 'منتقي ألوان النظام' }, '🎨 منتقي النظام');
  const controls = h('div', { class: 'studio-controls' },
    h('div', { class: 'preview-row' }, preview,
      h('div', { style: { flex: '1' } }, hexLabel, h('div', { class: 'hint' }, 'معاينة مباشرة')),
      nativePick)
  );

  const mkSlider = (label, min, max, val, unit, onInput) => {
    const out = h('output', {}, val + unit);
    const inp = h('input', { type: 'range', min, max, value: val, step: 1 });
    inp.addEventListener('input', () => { out.textContent = inp.value + unit; onInput(+inp.value); });
    const row = h('div', { class: 'slider-row' }, h('span', {}, label), inp, out);
    row.set = v => { inp.value = v; out.textContent = Math.round(v) + unit; };
    return row;
  };

  const sHue = mkSlider('درجة اللون', 0, 360, Math.round(H), '°', v => { H = v; draw(); });
  const sSat = mkSlider('التشبع', 0, 100, Math.round(S * 100), '%', v => { S = v / 100; draw(); });
  const sBri = mkSlider('السطوع', 0, 100, Math.round(V * 100), '%', v => { V = v / 100; draw(); });
  const sInt = mkSlider('شدة اللون', 0, 100, 100, '%', v => { intensity = v; draw(); });
  const sOpa = mkSlider('الشفافية', 0, 100, 100, '%', v => { opacity = v; draw(); });

  // text inputs
  const inHex = h('input', { type: 'text', value: '#000000', 'aria-label': 'HEX', maxlength: 7, dir: 'ltr', style: { direction: 'ltr', textAlign: 'center', unicodeBidi: 'isolate' } });
  const inR = h('input', { type: 'number', min: 0, max: 255, 'aria-label': 'R' });
  const inG = h('input', { type: 'number', min: 0, max: 255, 'aria-label': 'G' });
  const inB = h('input', { type: 'number', min: 0, max: 255, 'aria-label': 'B' });
  const inHh = h('input', { type: 'number', min: 0, max: 360, 'aria-label': 'H' });
  const inSl = h('input', { type: 'number', min: 0, max: 100, 'aria-label': 'S' });
  const inLl = h('input', { type: 'number', min: 0, max: 100, 'aria-label': 'L' });

  const paneHex = h('div', { class: 'in-row' }, inHex, h('span'), h('span'));
  const paneRgb = h('div', { class: 'in-row' }, inR, inG, inB);
  const paneHsl = h('div', { class: 'in-row' }, inHh, inSl, inLl);
  const panes = { hex: paneHex, rgb: paneRgb, hsl: paneHsl };
  const tabBtns = Object.entries(panes).map(([k, p], i) => {
    const b = h('button', { class: i === 0 ? 'on' : '', onclick: () => { Object.values(panes).forEach(x => x.classList.add('hidden')); p.classList.remove('hidden'); tabBtns.forEach(c => c.classList.remove('on')); b.classList.add('on'); } }, k.toUpperCase());
    return b;
  });
  const tabs = h('div', { class: 'tabs' }, ...tabBtns);
  paneRgb.classList.add('hidden'); paneHsl.classList.add('hidden');

  const swatchBox = h('div', { class: 'sw-grid' });
  const savedBox = h('div', { class: 'sw-grid' });
  const presetBox = h('div', { class: 'sw-grid' });

  controls.append(
    tabs,
    h('div', {}, paneHex, paneRgb, paneHsl),
    sHue, sSat, sBri, sInt, sOpa,
    h('div', { class: 'hint' }, 'الألوان الأخيرة'),
    swatchBox,
    h('div', { class: 'hint', style: { marginTop: '4px' } }, 'المفضلة'),
    savedBox,
    h('div', { class: 'hint', style: { marginTop: '4px' } }, 'درجات جاهزة'),
    presetBox,
    h('button', { class: 'btn tiny', id: 'save-swatch' }, '★ حفظ اللون في المفضلة'),
    h('button', { class: 'btn tiny', id: 'save-group' }, '＋ حفظ مجموعة من آخر الألوان')
  );

  body.append(wheelWrap, controls);

  /* wheel drawing */
  const wctx = wheel.getContext('2d');
  const R = 200;
  const img = wctx.createImageData(R * 2, R * 2);
  for (let y = 0; y < R * 2; y++) {
    for (let x = 0; x < R * 2; x++) {
      const dx = x - R, dy = y - R, dist = Math.hypot(dx, dy);
      const i = (y * R * 2 + x) * 4;
      if (dist > R) { img.data[i + 3] = 0; continue; }
      let ang = Math.atan2(dy, dx) * 180 / Math.PI + 90;
      if (ang < 0) ang += 360;
      const [r, g, b] = hsvToRgb(ang, Math.min(1, dist / R), 1);
      img.data[i] = r; img.data[i + 1] = g; img.data[i + 2] = b; img.data[i + 3] = 255;
    }
  }
  wctx.putImageData(img, 0, 0);

  let raf = 0;
  function draw() {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      const rgb = cur();
      const hex = rgbToHex(...rgb);
      preview.style.background = `rgba(${rgb.join(',')},${opacity / 100})`;
      hexLabel.textContent = `${hex.toUpperCase()} · ${opacity}%`;
      const rad = (H - 90) * Math.PI / 180, rr = S * 100;
      cursor.style.left = `${100 + Math.cos(rad) * rr}px`;
      cursor.style.top = `${100 + Math.sin(rad) * rr}px`;
      cursor.style.background = hex;
      if (document.activeElement !== inHex) inHex.value = hex.toUpperCase();
      if (document.activeElement !== nativePick) nativePick.value = hex.toLowerCase();
      if (document.activeElement !== inR) { inR.value = rgb[0]; inG.value = rgb[1]; inB.value = rgb[2]; }
      const hsl = rgbToHsl(...rgb);
      if (document.activeElement !== inHh) { inHh.value = hsl[0]; inSl.value = hsl[1]; inLl.value = hsl[2]; }
      paintShades();
      onLive && onLive(hex, opacity);
    });
  }
  function syncFromRgb(rgb) {
    [H, S, V] = rgbToHsv(...rgb);
    sHue.set(Math.round(H)); sSat.set(Math.round(S * 100)); sBri.set(Math.round(V * 100));
    draw();
  }

  let dragging = false;
  function wheelPick(e) {
    const r = wheel.getBoundingClientRect();
    const x = e.clientX - r.left - r.width / 2, y = e.clientY - r.top - r.height / 2;
    const dist = Math.min(1, Math.hypot(x, y) / (r.width / 2));
    let ang = Math.atan2(y, x) * 180 / Math.PI + 90; if (ang < 0) ang += 360;
    H = ang; S = dist;
    sHue.set(Math.round(H)); sSat.set(Math.round(S * 100));
    draw();
  }
  wheel.addEventListener('pointerdown', e => { dragging = true; wheel.setPointerCapture(e.pointerId); wheelPick(e); });
  wheel.addEventListener('pointermove', e => { if (dragging) wheelPick(e); });
  wheel.addEventListener('pointerup', () => { dragging = false; });

  inHex.addEventListener('change', () => { const rgb = hexToRgb(inHex.value); if (rgb) syncFromRgb(rgb); else inHex.value = rgbToHex(...cur()).toUpperCase(); });
  [inR, inG, inB].forEach(i => i.addEventListener('input', () => {
    const rgb = [clamp255(inR.value), clamp255(inG.value), clamp255(inB.value)];
    syncFromRgb(rgb);
  }));
  [inHh, inSl, inLl].forEach(i => i.addEventListener('input', () => {
    const rgb = hslToRgb(+inHh.value || 0, +inSl.value || 0, +inLl.value || 0);
    syncFromRgb(rgb);
  }));
  function clamp255(v) { return Math.max(0, Math.min(255, Math.round(+v || 0))); }

  function renderSwatches() {
    swatchBox.innerHTML = '';
    recentColors.slice(0, 18).forEach(c => swatchBox.append(mkSw(c)));
    savedBox.innerHTML = '';
    (palettes.flatMap(p => p.colors)).slice(0, 36).forEach(c => savedBox.append(mkSw(c)));
    presetBox.innerHTML = '';
    PRESETS.forEach(c => presetBox.append(mkSw(c)));
  }
  function mkSw(color) {
    const b = h('button', { class: 'sw', title: color, style: { background: color } });
    b.onclick = () => { const rgb = hexToRgb(color); if (rgb) syncFromRgb(rgb); };
    return b;
  }
  controls.querySelector('#save-group').addEventListener('click', () => {
    const name = prompt('اسم المجموعة؟', 'مجموعتي ' + (palettes.length + 1));
    if (!name) return;
    const colors = [...new Set([rgbToHex(...cur()), ...recentColors])].slice(0, 8);
    palettes.push({ name, colors });
    setPalettes(palettes); saveSettings(); renderSwatches();
    toast('اتحفظت المجموعة: ' + name, 'ok');
  });
  controls.querySelector('#save-swatch').addEventListener('click', () => {
    const hex = rgbToHex(...cur());
    if (!palettes[0]) palettes[0] = { name: 'المفضلة', colors: [] };
    if (!palettes[0].colors.includes(hex)) palettes[0].colors.push(hex);
    setPalettes(palettes); saveSettings(); renderSwatches(); toast('اتحفظ في المفضلة', 'ok');
  });

  // native system colour picker (input type=color) — two-way sync
  nativePick.addEventListener('input', () => {
    const rgb = hexToRgb(nativePick.value);
    if (rgb) syncFromRgb(rgb);
  });
  nativePick.addEventListener('change', () => {
    const rgb = hexToRgb(nativePick.value);
    if (rgb) syncFromRgb(rgb);
  });
  nativeBtn.addEventListener('click', () => {
    if (typeof nativePick.showPicker === 'function') {
      try { nativePick.showPicker(); return; } catch (e) { /* fall through */ }
    }
    nativePick.click();
  });
  // shades of the current hue
  const shadesBox = h('div', { class: 'sw-grid', style: { marginTop: '2px' } });
  const paintShades = () => {
    shadesBox.innerHTML = '';
    for (let i = 0; i <= 8; i++) {
      const v = 0.25 + (i / 8) * 0.75;
      const rgb2 = hsvToRgb(H, S, v);
      const hex2 = rgbToHex(...rgb2);
      const b = h('button', { class: 'sw', title: hex2, style: { background: hex2 } });
      b.onclick = () => syncFromRgb(hex2 ? hexToRgb(hex2) : [0, 0, 0]);
      shadesBox.append(b);
    }
  };
  controls.append(nativeBtn);
  controls.append(h('div', { class: 'hint', style: { marginTop: '2px' } }, 'منتقي ألوان النظام بيفتح كل ألوان ودرجات الجهاز.'));

  renderSwatches();
  paintShades();
  draw();

  const m = modal({
    title, body, wide: true,
    footer: [
      h('button', { class: 'btn primary', onclick: () => { const hex = rgbToHex(...cur()); addRecent(hex); onDone && onDone(hex, opacity); m.close(); } }, 'تم'),
      h('button', { class: 'btn', onclick: () => { syncFromRgb(start); intensity = 100; opacity = 100; sInt.set(100); sOpa.set(100); } }, 'إعادة ضبط'),
      h('button', { class: 'btn', onclick: () => m.close() }, 'إلغاء'),
    ],
  });
  return m;
}

function addRecent(hex) {
  const i = recentColors.indexOf(hex);
  if (i >= 0) recentColors.splice(i, 1);
  recentColors.unshift(hex);
  if (recentColors.length > 24) recentColors.pop();
  saveSettings();
}

const PRESETS = [
  '#000000', '#3c3c3c', '#7a7a7a', '#b5b5b5', '#e8e8e8', '#ffffff',
  '#c8102e', '#e63946', '#f4a3a8', '#7d0a1c', '#f4b400', '#ffd166',
  '#1a73e8', '#4f9cf9', '#0b3d91', '#00b4d8', '#2ea86b', '#7bd389',
  '#8e44ad', '#c77dff', '#e07a1f', '#f4a261', '#5d4037', '#d4af6a',
];
