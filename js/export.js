import { pageCanvas, PW, PH } from './render.js';

const blobOf = (c, type, q) => new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error('이미지 변환 실패')), type, q));

export const toPNG = async page => blobOf(await pageCanvas(page, 2.5), 'image/png');

/** 페이지마다 JPEG 한 장을 담는 최소 PDF 작성기 */
export async function toPDF(pages, progress) {
  const enc = new TextEncoder(), parts = [], offs = [];
  let len = 0;
  const put = d => { const b = typeof d === 'string' ? enc.encode(d) : d; parts.push(b); len += b.length; };
  const obj = (id, body) => { offs[id] = len; put(`${id} 0 obj\n`); body(); put('\nendobj\n'); };
  const W = (PW * .75).toFixed(2), H = (PH * .75).toFixed(2);
  put('%PDF-1.4\n');
  obj(1, () => put('<</Type/Catalog/Pages 2 0 R>>'));
  obj(2, () => put(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_, i) => `${3 + i * 3} 0 R`).join(' ')}]>>`));
  for (let i = 0; i < pages.length; i++) {
    progress?.(i + 1, pages.length);
    const id = 3 + i * 3, c = await pageCanvas(pages[i], 2.5);
    const jpg = new Uint8Array(await (await blobOf(c, 'image/jpeg', .92)).arrayBuffer());
    const draw = `q ${W} 0 0 ${H} 0 0 cm /I Do Q`;
    obj(id, () => put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${W} ${H}]/Resources<</XObject<</I ${id + 1} 0 R>>>>/Contents ${id + 2} 0 R>>`));
    obj(id + 1, () => {
      put(`<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${jpg.length}>>stream\n`);
      put(jpg); put('\nendstream');
    });
    obj(id + 2, () => put(`<</Length ${draw.length}>>stream\n${draw}\nendstream`));
    c.width = c.height = 0; // iOS 캔버스 메모리 즉시 반환
  }
  const xref = len, n = offs.length;
  put(`xref\n0 ${n}\n0000000000 65535 f \n` + offs.slice(1).map(o => String(o).padStart(10, '0') + ' 00000 n \n').join(''));
  put(`trailer\n<</Size ${n}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`);
  return new Blob(parts, { type: 'application/pdf' });
}

export async function deliver(blob, name) {
  const file = new File([blob], name.replace(/[\\/:*?"<>|]/g, '_'), { type: blob.type });
  // 터치 기기에서는 공유 시트, 그 외에는 다운로드
  if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
    try { return await navigator.share({ files: [file] }); }
    catch (e) { if (e.name === 'AbortError') return; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

const num = v => typeof v === 'number' && Number.isFinite(v);
const str = v => typeof v === 'string';
const validObj = o => o && (
  o.t === 's' ? str(o.c) && Array.isArray(o.p) && o.p.length >= 3 && o.p.length % 3 === 0 && o.p.every(num) && (o.d == null || num(o.u))
    : [o.x, o.y, o.w, o.h].every(num) && (
      o.t === 'f' ? str(o.svg) && str(o.tex) && str(o.c)
        : o.t === 'x' ? Array.isArray(o.ln) && o.ln.every(str) && num(o.sz) && str(o.c) && str(o.s)
        : o.t === 'g' ? Array.isArray(o.v) && o.v.length === 4 && o.v.every(num) && o.v[0] < o.v[1] && o.v[2] < o.v[3] && Array.isArray(o.fs) && o.fs.every(f => str(f?.e) && str(f?.c))
          : o.t === 'i' && str(o.src) && o.src.startsWith('data:image/')));
/** 종이에서 한참 벗어난 좌표나 굵기는 필기가 아니다. 그리느라 앱이 멈출 수 있어 버린다 */
const near = v => Math.abs(v) < 1e5;
const sane = o => o.t === 's' ? o.p.every((v, i) => i % 3 === 2 ? v >= 0 && v < 2000 : near(v)) : [o.x, o.y, o.w, o.h].every(near);
const color = c => /^#[\da-f]{3,8}$/i.test(c) ? c : '#1a1a1a';
/** 아는 값만 옮겨 담는다. 백업 파일은 다른 사람이 만든 것일 수 있다 */
function clean(o) {
  if (o.t === 's') return { t: 's', k: ['ball', 'nib', 'pencil', 'hl', 'tape'].includes(o.k) ? o.k : 'ball', c: color(o.c), p: o.p, ...(o.sharp && { sharp: true }), ...((o.d === 'dash' || o.d === 'dot') && { d: o.d, u: o.u }), ...(o.open && { open: true }) };
  const { t, x, y, w, h } = o, at = { t, x, y, w, h };
  if (t === 'f') return { ...at, tex: o.tex, svg: o.svg, c: color(o.c) };
  if (t === 'x') return { ...at, s: o.s, ln: o.ln, sz: o.sz, c: color(o.c) };
  if (t === 'g') return { ...at, v: o.v, fs: o.fs.map(f => ({ e: f.e, c: color(f.c) })) };
  return { ...at, src: o.src, ...(o.lock && { lock: true }) };
}
const BROKEN = '모눈 백업 파일이 아니거나 손상됐습니다';
const validPage = p => p && str(p.paper) && Array.isArray(p.objs) && p.objs.every(validObj);
const page = p => ({ paper: p.paper, objs: p.objs.filter(sane).map(clean), ...(p.mark && { mark: true }) });
/** 서버에서 받은 쪽 하나. 모르는 내용이 있으면 버리지 않고 알린다. 새 버전에서 쓴 것일 수 있다 */
export function cleanPage(p) {
  if (!validPage(p)) throw new Error('이 버전에서 열 수 없는 쪽이 있습니다. 앱을 업데이트하세요.');
  return page(p);
}
function cleanNote(n) {
  if (!(str(n?.title) && Array.isArray(n.pages) && n.pages.length && n.pages.every(validPage))) throw new Error(BROKEN);
  return { title: n.title.trim().slice(0, 80) || '제목 없음', ...(num(n.updated) && { updated: n.updated }), ...(n.fav && { fav: true }), ...(str(n.folder) && n.folder.trim() && { folder: n.folder.trim().slice(0, 80) }),
    pages: n.pages.map(page) };
}
const json = text => { try { return JSON.parse(text); } catch { throw new Error(BROKEN); } };
/** 백업 파일 검사. 잘못된 파일이 저장소에 들어가지 않게 전부 확인한 뒤 돌려준다. */
export function parseBackup(text) {
  const d = json(text);
  if (d?.app !== 'monun' || !Array.isArray(d.notes)) throw new Error(BROKEN);
  return d.notes.map(cleanNote);
}
/** 백업을 노트 하나씩 읽는다. 사진이 많아 한 문자열에 담을 수 없는 큰 파일은 노트의 경계를 찾아 나눠 읽는다 */
export async function* readBackup(file, big = 1e8, chunk = 8e6) {
  if (file.size < big) { yield* parseBackup(await file.text()); return; }
  if (!/^\s*\{\s*"app"\s*:\s*"monun"/.test(await file.slice(0, 200).text())) throw new Error(BROKEN);
  let depth = 0, from = 0, inside = false, esc = false, found = 0; // 노트는 셋째 겹의 { }
  for (let at = 0; at < file.size; at += chunk) {
    const b = new Uint8Array(await file.slice(at, at + chunk).arrayBuffer());
    for (let i = 0; i < b.length; i++) {
      if (inside) {
        if (esc) { esc = false; continue; }
        const q = b.indexOf(34, i), s = b.subarray(i, q < 0 ? b.length : q).indexOf(92);
        if (s >= 0) { i += s; esc = true; } else if (q < 0) break; else { i = q; inside = false; }
      } else if (b[i] === 34) inside = true;
      else if (b[i] === 123 || b[i] === 91) { if (++depth === 3) from = at + i; }
      else if ((b[i] === 125 || b[i] === 93) && depth-- === 3) { found++; yield cleanNote(json(await file.slice(from, at + i + 1).text())); }
    }
  }
  if (depth || !found) throw new Error(BROKEN);
}
