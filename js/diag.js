/* diag.js — on-device diagnostics so a failure can be reported without a console */
import { h, modal } from './core.js';

export async function openDiagnostics() {
  const rows = h('div', { style: { display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12.5px', direction: 'ltr', textAlign: 'start' } });
  const m = modal({ title: 'تشخيص المشاكل', body: rows, wide: true });
  const add = (label, ok, detail = '') => rows.append(h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-start' } },
    h('span', { style: { color: ok === true ? '#2ea86b' : ok === false ? '#e05252' : '#d4af6a', fontWeight: '700' } }, ok === true ? 'OK' : ok === false ? 'FAIL' : '…'),
    h('span', {}, h('b', {}, label + ' '), h('span', { style: { opacity: '.75', wordBreak: 'break-word' } }, detail))
  ));
  add('User agent', null, navigator.userAgent);
  add('Online', navigator.onLine);
  add('Worker', typeof Worker === 'function');
  const testWorker = (type) => new Promise(res => {
    let w;
    try {
      const code = "self.onmessage = e => self.postMessage('pong:' + e.data);";
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      w = type ? new Worker(url, { type }) : new Worker(url);
      const t = setTimeout(() => { try { w.terminate(); } catch (e) {} res('timeout'); }, 6000);
      w.onmessage = e => { clearTimeout(t); try { w.terminate(); } catch (err) {} URL.revokeObjectURL(url); res(e.data); };
      w.onerror = e => { clearTimeout(t); try { w.terminate(); } catch (err) {} URL.revokeObjectURL(url); res('error: ' + (e.message || 'worker')); };
      w.postMessage('x');
    } catch (e) {
      res('throw: ' + (e && e.message ? e.message : e));
    }
  });
  const classic = await testWorker(null);
  add('classic worker', classic === 'pong:x', String(classic));
  const mod = await testWorker('module');
  add('module worker', mod === 'pong:x', String(mod));
  // does the PDF.js worker file load and answer?
  try {
    const wurl = new URL('vendor/pdf.worker.min.mjs', document.baseURI).href;
    const r = await fetch(wurl, { method: 'GET' });
    add('worker file', r.ok, `${r.status} ${r.headers.get('content-type') || ''}`);
  } catch (e) { add('worker file', false, e.message); }
  try {
    const dbReq = indexedDB.open('diag-test', 1);
    const okDb = await new Promise(res => { dbReq.onsuccess = () => { dbReq.result.close(); res(true); }; dbReq.onerror = () => res(false); });
    add('IndexedDB', okDb);
  } catch (e) { add('IndexedDB', false, e.message); }
  try {
    const blob = new Blob([new Uint8Array(1024 * 1024)]);
    const t0 = performance.now();
    const ab = await blob.arrayBuffer();
    add('read 1MB blob', ab.byteLength === 1048576, `${Math.round(performance.now() - t0)}ms`);
  } catch (e) { add('read blob', false, e.message); }
  try {
    const pdfjs = await import('../vendor/pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = new URL('vendor/pdf.worker.min.mjs', document.baseURI).href;
    const tiny = makeTinyPdf();
    const t0 = performance.now();
    const doc = await pdfjs.getDocument({ data: tiny, isEvalSupported: false }).promise;
    const pg = await doc.getPage(1);
    const vp = pg.getViewport({ scale: 0.5 });
    const c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    const ctx = c.getContext('2d'); ctx.direction = 'ltr';
    await pg.render({ canvasContext: ctx, viewport: vp }).promise;
    add('PDF.js worker + render', true, `${doc.numPages} page in ${Math.round(performance.now() - t0)}ms${window.__pdfWorkerFallback ? ' (fallback worker)' : ''}`);
  } catch (e) { add('PDF.js worker + render', false, (e && (e.name + ': ' + e.message)) || String(e)); }
  add('Screen', null, `${innerWidth}x${innerHeight} dpr${devicePixelRatio}`);
  return m;
}

/* a minimal valid one-page PDF, built by hand so the test needs no file */
function makeTinyPdf() {
  const objs = [];
  objs[1] = '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  objs[2] = '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  objs[3] = '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n';
  const stream = 'BT /F1 18 Tf 20 100 Td (test) Tj ET';
  objs[4] = `4 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`;
  objs[5] = '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n';
  let out = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 1; i < objs.length; i++) { offsets[i] = out.length; out += objs[i]; }
  const xref = out.length;
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let i = 1; i < objs.length; i++) out += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new Uint8Array([...out].map(c => c.charCodeAt(0)));
}
