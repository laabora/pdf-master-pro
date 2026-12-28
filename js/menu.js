/* menu.js — pro tools menu and their dialogs */
import { $, state, h, modal, toast, withBusy, download, fmtBytes, confirmDialog, busy } from './core.js';
import { getPdfPage, layoutViewer, scrollToPage, setDark } from './viewer.js';
import * as T from './tools.js';
import { exportPdf, printPdf, buildPdf } from './export.js';
import { renderAllOverlays, clearSelection } from './annotate.js';

const PL = window.PDFLib;

export function openMenu() {
  const items = [
    ['⤓', 'حفظ / تصدير PDF', 'تحويل التعديلات لملف PDF حقيقي', () => { close(); import('./app.js').then(m => m.exportDialog()); }],
    ['↗', 'مشاركة الملف', 'مشاركة الملف بعد التعديل', () => { close(); withBusy('بنجهّز الملف…', () => exportPdf({ share: true })); }],
    ['🖨', 'طباعة', 'طباعة الملف بتعديلاته', () => { close(); withBusy('بنجهّز الطباعة…', () => printPdf()); }],
    ['⊕', 'دمج ملفات', 'إضافة ملف PDF تاني لنفس المستند', () => { close(); addPdf(); }],
    ['✂', 'تقسيم الملف', 'استخراج صفحات أو تقسيم لنطاقات', () => { close(); splitDialog(); }],
    ['🗜', 'ضغط الملف', 'تصغير الحجم بتحويل الصفحات لصور', () => { close(); compressDialog(); }],
    ['🖼', 'صور ← PDF', 'إنشاء PDF من صور', () => { close(); import('./app.js').then(m => m.imagesToPdfDialog()); }],
    ['📷', 'PDF ← صور', 'تصدير كل صفحة كصورة', () => { close(); toImagesDialog(); }],
    ['№', 'أرقام الصفحات', 'ترقيم الصفحات في الملف المصدَّر', () => { close(); numbersDialog(); }],
    ['◈', 'علامة مائية', 'إضافة نص مائي على كل الصفحات', () => { close(); watermarkDialog(); }],
    ['T', 'استخراج النصوص', 'حفظ نص الملف في ملف TXT', () => { close(); extractTextDialog(); }],
    ['▣', 'استخراج الصور', 'سحب الصور المدمجة في الملف', () => { close(); extractImagesDialog(); }],
    ['⇄', 'بحث واستبدال', 'تغطية النص القديم وكتابة الجديد', () => { close(); replaceDialog(); }],
    ['◎', 'OCR', 'قراءة نص الصفحات المصوّرة', () => { close(); ocrDialog(); }],
    ['🔓', 'إزالة كلمة المرور', 'للملفات المفتوحة بصلاحية تعديل', () => { close(); removePasswordInfo(); }],
    ['⟳', 'نسخة أصلية', 'تنزيل الملف الأصلي قبل التعديل', () => { close(); downloadOriginal(); }],
    ['🌙', 'الوضع الليلي', 'تبديل عرض الصفحات', () => { close(); setDark(!state.dark); toast(state.dark ? 'الوضع الليلي' : 'الوضع النهاري'); }],
    ['ⓘ', 'عن التطبيق والتراخيص', 'المكتبات المستخدمة', () => { close(); aboutDialog(); }],
  ];
  const body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '8px' } },
    ...items.map(([ic, title, sub, fn]) => h('button', { class: 'list-btn', onclick: fn },
      h('span', { class: 'ic' }, ic), h('span', { class: 'tx' }, h('b', {}, title), h('span', {}, sub))))
  );
  const m = modal({ title: 'أدوات PDF Master Pro', body, wide: true });
  const close = () => m.close();
}

/* ---------- merge ---------- */
function addPdf() {
  const inp = h('input', { type: 'file', accept: 'application/pdf', multiple: true });
  inp.onchange = () => import('./app.js').then(m => m.openFiles(inp.files, { append: true }));
  inp.click();
}

/* ---------- split ---------- */
function splitDialog() {
  const total = state.doc.pages.length;
  const mode = h('select', {}, h('option', { value: 'each' }, 'كل صفحة في ملف لوحدها'), h('option', { value: 'ranges' }, 'نطاقات أكتبها أنا'));
  const ranges = h('input', { type: 'text', placeholder: `مثال: 1-3, 4, 5-${total}`, style: { display: 'none' } });
  mode.onchange = () => { ranges.style.display = mode.value === 'ranges' ? '' : 'none'; };
  const go = h('button', { class: 'btn primary' }, 'تقسيم وتنزيل');
  const body = h('div', {},
    h('p', { class: 'hint' }, `الملف فيه ${total} صفحة.`),
    h('div', { class: 'field' }, h('label', {}, 'طريقة التقسيم'), mode),
    h('div', { class: 'field' }, h('label', {}, 'النطاقات'), ranges)
  );
  const m = modal({ title: 'تقسيم الملف', body, footer: [go] });
  go.onclick = async () => {
    m.close();
    await withBusy('بنقسّم الملف…', async () => {
      const files = await T.splitPdf({ mode: mode.value, ranges: ranges.value });
      await T.zipAndDownload(files, `split-${Date.now()}.zip`);
      toast(`تم إنشاء ${files.length} ملف`, 'ok');
    });
  };
}

/* ---------- compress ---------- */
function compressDialog() {
  const dpi = h('select', {}, h('option', { value: '96' }, 'ضغط قوي (96 DPI)'), h('option', { value: '120', selected: 'selected' }, 'متوازن (120 DPI)'), h('option', { value: '150' }, 'جودة أعلى (150 DPI)'));
  const body = h('div', {},
    h('p', { class: 'hint' }, 'الضغط بيحوّل كل صفحة لصورة JPEG بجودة مضبوطة — مفيد للملفات المصوّرة، ومش مناسب لو محتاج تحتفظ بالنص قابل للبحث.'),
    h('div', { class: 'field' }, h('label', {}, 'مستوى الضغط'), dpi)
  );
  const go = h('button', { class: 'btn primary' }, 'ضغط');
  const m = modal({ title: 'ضغط PDF', body, footer: [go] });
  go.onclick = async () => {
    m.close();
    await withBusy('بنضغط الملف…', async () => {
      const before = Object.values(state.sources).reduce((a, s) => a + s.bytes.length, 0);
      const bytes = await T.compressPdf({ dpi: +dpi.value });
      const blob = new Blob([bytes], { type: 'application/pdf' });
      if (bytes.length >= before) {
        const keep = h('button', { class: 'btn primary' }, 'احتفظ بالأصلي');
        const anyway = h('button', { class: 'btn' }, 'نزّل المضغوط برضه');
        const m2 = modal({
          title: 'الضغط مش مفيد هنا',
          body: h('p', {}, `الأصلي ${fmtBytes(before)} والمضغوط ${fmtBytes(bytes.length)} — يعني كبر. الملف ده فيه نص مش صور، والضغط بالتصوير بيحوّل النص لصورة.`),
          footer: [keep, anyway]
        });
        keep.onclick = () => m2.close();
        anyway.onclick = () => { m2.close(); download(blob, (state.doc.name || 'compressed') + '-compressed.pdf'); };
        return;
      }
      download(blob, (state.doc.name || 'compressed') + '-compressed.pdf');
      toast(`الأصلي ${fmtBytes(before)} → المضغوط ${fmtBytes(bytes.length)}`, 'ok');
    });
  };
}

/* ---------- pdf -> images ---------- */
function toImagesDialog() {
  const dpi = h('select', {}, h('option', { value: '96' }, '96 DPI'), h('option', { value: '150', selected: 'selected' }, '150 DPI'), h('option', { value: '300' }, '300 DPI'));
  const fmt = h('select', {}, h('option', { value: 'png' }, 'PNG'), h('option', { value: 'jpg' }, 'JPEG'));
  const body = h('div', {}, h('div', { class: 'row2' },
    h('div', { class: 'field' }, h('label', {}, 'الدقة'), dpi),
    h('div', { class: 'field' }, h('label', {}, 'الصيغة'), fmt)));
  const go = h('button', { class: 'btn primary' }, 'تصدير الصور');
  const m = modal({ title: 'PDF ← صور', body, footer: [go] });
  go.onclick = async () => {
    m.close();
    await withBusy('بنحوّل الصفحات لصور…', async () => {
      const files = await T.pdfToImages({ dpi: +dpi.value, format: fmt.value });
      await T.zipAndDownload(files, `pages-${Date.now()}.zip`);
      toast(`تم تصدير ${files.length} صورة`, 'ok');
    });
  };
}

/* ---------- page numbers ---------- */
function numbersDialog() {
  const pos = h('select', {},
    h('option', { value: 'bottom-center' }, 'أسفل — في النص'),
    h('option', { value: 'bottom-right' }, 'أسفل — يمين'),
    h('option', { value: 'bottom-left' }, 'أسفل — شمال'),
    h('option', { value: 'top-center' }, 'أعلى — في النص'));
  const fmt = h('select', {}, h('option', { value: 'n' }, '1'), h('option', { value: 'n/N' }, '1 / N'), h('option', { value: 'page-n' }, 'Page 1'));
  const size = h('input', { type: 'number', value: 11, min: 6, max: 40 });
  const start = h('input', { type: 'number', value: 1, min: 1 });
  const body = h('div', {}, h('div', { class: 'row2' },
    h('div', { class: 'field' }, h('label', {}, 'المكان'), pos),
    h('div', { class: 'field' }, h('label', {}, 'الشكل'), fmt)),
    h('div', { class: 'row2' },
      h('div', { class: 'field' }, h('label', {}, 'حجم الخط'), size),
      h('div', { class: 'field' }, h('label', {}, 'يبدأ من'), start)));
  const go = h('button', { class: 'btn primary' }, 'إضافة وتنزيل');
  const m = modal({ title: 'أرقام الصفحات', body, footer: [go] });
  go.onclick = async () => {
    m.close();
    await withBusy('بنضيف الأرقام…', async () => {
      const bytes = await buildPdf({ quality: 2 });
      const out = await T.addPageNumbers(bytes, { position: pos.value, format: fmt.value, size: +size.value, start: +start.value });
      download(new Blob([out], { type: 'application/pdf' }), (state.doc.name || 'numbered') + '-numbered.pdf');
      toast('تم', 'ok');
    });
  };
}

/* ---------- watermark ---------- */
function watermarkDialog() {
  const text = h('input', { type: 'text', value: 'مسودة' });
  const size = h('input', { type: 'number', value: 48, min: 8, max: 200 });
  const opacity = h('input', { type: 'range', min: 5, max: 80, value: 18 });
  const diag = h('input', { type: 'checkbox', checked: 'checked' });
  const repeat = h('input', { type: 'checkbox' });
  const body = h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'نص العلامة'), text),
    h('div', { class: 'row2' },
      h('div', { class: 'field' }, h('label', {}, 'الحجم'), size),
      h('div', { class: 'field' }, h('label', {}, 'الشفافية %'), opacity)),
    h('label', { class: 'chk' }, diag, 'مايل (قطري)'),
    h('label', { class: 'chk' }, repeat, 'متكرر ٤ مرات في الصفحة'));
  const go = h('button', { class: 'btn primary' }, 'إضافة وتنزيل');
  const m = modal({ title: 'علامة مائية', body, footer: [go] });
  go.onclick = async () => {
    m.close();
    await withBusy('بنضيف العلامة المائية…', async () => {
      const bytes = await buildPdf({ quality: 2 });
      const out = await T.addWatermark(bytes, { text: text.value || 'مسودة', size: +size.value, opacity: +opacity.value, diagonal: diag.checked, repeat: repeat.checked, color: state.style.color });
      download(new Blob([out], { type: 'application/pdf' }), (state.doc.name || 'watermark') + '-watermark.pdf');
      toast('تم', 'ok');
    });
  };
}

/* ---------- extract text ---------- */
function extractTextDialog() {
  const pre = h('textarea', { rows: 8, style: { width: '100%', fontFamily: 'monospace', fontSize: '12px' }, placeholder: 'بنقرأ النص…' });
  const save = h('button', { class: 'btn primary' }, 'تنزيل TXT');
  const copy = h('button', { class: 'btn' }, 'نسخ');
  const m = modal({ title: 'استخراج النصوص', body: pre, footer: [save, copy], wide: true });
  let text = '';
  withBusy('بنقرأ النص…', async () => {
    text = await T.docText();
    pre.value = text || 'مفيش نص قابل للاستخراج — الملف ممكن يكون صور. جرّب OCR.';
    busy(false);
  });
  save.onclick = () => {
    download(new Blob([text], { type: 'text/plain;charset=utf-8' }), (state.doc.name || 'text') + '.txt');
    toast('تم تنزيل النص', 'ok');
  };
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(text); toast('اتنسخ', 'ok'); }
    catch (e) { pre.select(); document.execCommand('copy'); toast('اتنسخ', 'ok'); }
  };
}

/* ---------- extract images ---------- */
async function extractImagesDialog() {
  const grid = h('div', { class: 'img-grid' }, h('p', { class: 'hint' }, 'بندوّر على الصور…'));
  const save = h('button', { class: 'btn primary' }, 'تنزيل الكل (ZIP)');
  const m = modal({ title: 'استخراج الصور', body: grid, footer: [save], wide: true });
  let found = [];
  await withBusy('بندوّر على الصور…', async () => {
    found = await T.extractImages();
    busy(false);
    grid.innerHTML = '';
    if (!found.length) { grid.append(h('p', { class: 'hint' }, 'مفيش صور مدمجة قابلة للاستخراج في الملف ده.')); return; }
    found.slice(0, 60).forEach(f => grid.append(h('figure', {}, h('img', { src: f.dataUrl, alt: f.name }), h('figcaption', { style: { fontSize: '10px', color: '#8b98ad' } }, `صفحة ${f.page}`))));
  });
  save.onclick = async () => {
    if (!found.length) return toast('مفيش صور', 'err');
    const files = [];
    for (const f of found) {
      const blob = await (await fetch(f.dataUrl)).blob();
      files.push({ name: f.name, blob });
    }
    await T.zipAndDownload(files, `images-${Date.now()}.zip`);
    m.close();
    toast(`تم تصدير ${files.length} صورة`, 'ok');
  };
}

/* ---------- search & replace ---------- */
function replaceDialog() {
  const q = h('input', { type: 'text', placeholder: 'النص المطلوب' });
  const rep = h('input', { type: 'text', placeholder: 'النص الجديد' });
  const info = h('p', { class: 'hint' }, 'بنغطي النص القديم ونكتب الجديد فوقه — لأن النص الأصلي جوه الملف مش قابل للتعديل المباشر من المتصفح.');
  const count = h('p', { class: 'hint' });
  const apply = h('button', { class: 'btn primary' }, 'استبدال الكل');
  const body = h('div', {},
    h('div', { class: 'field' }, h('label', {}, 'ابحث عن'), q),
    h('div', { class: 'field' }, h('label', {}, 'استبدل بـ'), rep), info, count);
  const m = modal({ title: 'بحث واستبدال', body, footer: [apply] });
  let hits = [];
  q.addEventListener('input', async () => {
    hits = await T.findMatches(q.value.trim());
    count.textContent = hits.length ? `لقيت ${hits.length} موضع` : (q.value ? 'مفيش نتائج' : '');
  });
  apply.onclick = async () => {
    if (!hits.length) return toast('مفيش نتائج', 'err');
    const n = await T.replaceMatches(hits, rep.value);
    m.close();
    toast(`اتغيّر ${n} موضع — شوف الصفحات`, 'ok');
    if (hits[0]) scrollToPage(hits[0].page);
  };
}

/* ---------- OCR ---------- */
function ocrDialog() {
  const lang = h('select', {}, h('option', { value: 'ara+eng', selected: 'selected' }, 'عربي + إنجليزي'), h('option', { value: 'ara' }, 'عربي'), h('option', { value: 'eng' }, 'إنجليزي'));
  const out = h('textarea', { rows: 8, style: { width: '100%', fontSize: '12px' }, placeholder: 'النص هيظهر هنا…' });
  const prog = h('progress', { value: 0, max: 100 });
  const go = h('button', { class: 'btn primary' }, 'ابدأ القراءة');
  const save = h('button', { class: 'btn' }, 'تنزيل TXT');
  const body = h('div', {},
    h('p', { class: 'hint' }, 'OCR بيشتغل على صفحات مصوّرة. محتاج إنترنت أول مرة عشان يحمّل محرك القراءة (tesseract.js).'),
    h('div', { class: 'field' }, h('label', {}, 'اللغة'), lang), prog, out);
  const m = modal({ title: 'OCR — قراءة النص من الصور', body, footer: [go, save], wide: true });
  let text = '';
  go.onclick = async () => {
    go.disabled = true;
    try {
      busy(true, 'بنقرأ الصفحات…');
      const res = await T.runOcr({ lang: lang.value, onProgress: p => { prog.value = Math.round(p * 100); } });
      text = res.map(r => `--- صفحة ${r.page} (دقة ${r.confidence}%) ---\n${r.text}`).join('\n\n');
      out.value = text;
      toast('خلصت القراءة', 'ok');
    } catch (e) {
      toast(e.message || 'فشل OCR', 'err');
    } finally { busy(false); go.disabled = false; }
  };
  save.onclick = () => { if (text) download(new Blob([text], { type: 'text/plain;charset=utf-8' }), (state.doc.name || 'ocr') + '-ocr.txt'); };
}

/* ---------- password ---------- */
function removePasswordInfo() {
  const body = h('div', {},
    h('p', {}, 'لو الملف محمي بكلمة سر وانت عارفها، افتحه بيها — التطبيق بيصدّر نسخة جديدة بدون تشفير لما تحفظ.'),
    h('p', { class: 'hint' }, 'إضافة كلمة سر جديدة للملف (تشفير) مش مدعومة في المتصفح — مكتبة pdf-lib مش بتعمل تشفير AES. مش هتلاقي زرار شكله بيحمي وهو مش بيحمي.'),
    h('p', { class: 'hint' }, 'لو عايز حماية حقيقية، أقدر أضيفها في نسخة أندرويد بمكتبة تشفير أصلية.'));
  modal({ title: 'كلمة المرور', body, footer: [h('button', { class: 'btn', onclick: () => location.reload() }, 'فتح ملف محمي')] });
}

function downloadOriginal() {
  const first = Object.values(state.sources)[0];
  if (!first) return toast('مفيش ملف أصلي', 'err');
  download(new Blob([first.bytes], { type: 'application/pdf' }), (state.doc.name || 'original') + '-original.pdf');
  toast('تم تنزيل النسخة الأصلية', 'ok');
}

/* ---------- about ---------- */
function aboutDialog() {
  const body = h('div', {},
    h('p', {}, 'PDF Master Pro — محرر وقارئ PDF يشتغل في المتصفح بالكامل، بدون رفع أي ملف لأي سيرفر.'),
    h('p', { class: 'hint' }, 'المكتبات مفتوحة المصدر:'),
    h('ul', { style: { fontSize: '12.5px', color: '#93a0b5', lineHeight: '1.9', paddingInlineStart: '18px' } },
      h('li', {}, 'PDF.js — Apache License 2.0 (عرض وقراءة وبحث)'),
      h('li', {}, 'pdf-lib — MIT (إنشاء وتعديل وحفظ PDF)'),
      h('li', {}, 'JSZip — MIT / GPLv3 (ضغط الملفات)'),
      h('li', {}, 'Tesseract.js — Apache License 2.0 (OCR، بيتحمّل عند الحاجة)')),
    h('p', { class: 'hint' }, 'كل التعديلات بتتحفظ على جهازك (IndexedDB). مفيش حسابات ولا اشتراكات.')
  );
  modal({ title: 'عن التطبيق', body });
}
