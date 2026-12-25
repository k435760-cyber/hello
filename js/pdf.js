// PDF 를 쪽마다 바탕 그림으로 바꿔 그 위에 필기할 수 있게 한다
import { PW, PH } from './render.js';
import { uid } from './store.js';

const at = p => new URL('../vendor/' + p, import.meta.url).href;
let lib;
async function load() {
  lib ??= import('../vendor/pdf.min.js').then(m => { m.GlobalWorkerOptions.workerSrc = at('pdf.worker.min.js'); return m; });
  try { return await lib; } catch { lib = null; throw new Error('PDF 기능을 불러오지 못했습니다'); }
}

export async function pdfPages(file, progress) {
  const { getDocument } = await load();
  let doc;
  try {
    doc = await getDocument({ data: await file.arrayBuffer(), cMapUrl: at('cmaps/'), cMapPacked: true, useSystemFonts: true, isEvalSupported: false, enableXfa: false, maxImageSize: 15e7 }).promise;
  } catch (e) {
    throw new Error(e?.name === 'PasswordException' ? '암호가 걸린 PDF입니다' : '열 수 없는 PDF입니다');
  }
  try {
    if (doc.numPages > 200) throw new Error('200쪽이 넘는 PDF는 나눠서 가져오세요');
    const out = [], c = document.createElement('canvas');
    for (let i = 1; i <= doc.numPages; i++) {
      progress?.(i, doc.numPages);
      const page = await doc.getPage(i), one = page.getViewport({ scale: 1 }), v = page.getViewport({ scale: Math.min(1600 / one.width, 2300 / one.height) });
      c.width = Math.round(v.width); c.height = Math.round(v.height);
      await page.render({ canvasContext: c.getContext('2d'), viewport: v, background: '#fff' }).promise;
      const k = Math.min(PW / c.width, PH / c.height), w = c.width * k, h = c.height * k;
      // 가로로 넓은 자료는 위에 붙여 아래를 필기 공간으로 남긴다
      out.push({ id: uid(), paper: 'blank', objs: [{ t: 'i', lock: true, src: c.toDataURL('image/jpeg', .84), x: (PW - w) / 2, y: 0, w, h }] });
      page.cleanup();
    }
    c.width = c.height = 0;
    return out;
  } finally { doc.destroy(); }
}
