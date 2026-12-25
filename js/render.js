import { bounds, dist, dashRuns } from './geom.js';
import { compile } from './expr.js';

export const PW = 794, PH = 1123, GAP = 24; // A4 @96dpi
const FONT = '"Times New Roman", Georgia, serif';

const geo = new WeakMap(); // 획 객체는 불변이라 경로를 객체 단위로 캐시한다

const mid = (p, a, b) => [(p[a] + p[b]) / 2, (p[a + 1] + p[b + 1]) / 2, (p[a + 2] + p[b + 2]) / 2];
const at = (p, a) => [p[a], p[a + 1], p[a + 2]];
/** i 번째 점을 제어점으로 하는 곡선 한 토막(이웃 중점 → 이웃 중점)을 out 에 잇는다 */
function curve(p, i, out, toEnd) {
  const b = i * 3, m0 = i === 1 ? at(p, 0) : mid(p, b - 3, b), m1 = toEnd ? at(p, b + 3) : mid(p, b, b + 3);
  const steps = Math.max(1, Math.min(16, Math.ceil(dist(m0[0], m0[1], m1[0], m1[1]) / 1.5)));
  if (!out.length) out.push(...m0);
  for (let k = 1; k <= steps; k++) {
    const t = k / steps, u = 1 - t;
    for (let j = 0; j < 3; j++) out.push(u * u * m0[j] + 2 * u * t * p[b + j] + t * t * m1[j]);
  }
}
/** 굵기가 변하는 꺾은선. 원과 사다리꼴을 같은 방향으로 감아 nonzero 채우기에서 합집합이 되게 한다 */
export function solid(s, path = new Path2D()) {
  for (let i = 0; i < s.length; i += 3) {
    const x = s[i], y = s[i + 1], r = s[i + 2];
    path.moveTo(x + r, y); path.arc(x, y, r, 0, Math.PI * 2);
    if (!i) continue;
    const ax = s[i - 3], ay = s[i - 2], ar = s[i - 1], l = dist(x, y, ax, ay);
    if (l < .05) continue;
    const nx = -(y - ay) / l, ny = (x - ax) / l;
    path.moveTo(ax - nx * ar, ay - ny * ar); path.lineTo(x - nx * r, y - ny * r);
    path.lineTo(x + nx * r, y + ny * r); path.lineTo(ax + nx * ar, ay + ny * ar); path.closePath();
  }
  return path;
}
export function samples(p, sharp) {
  const n = p.length / 3;
  if (sharp || n < 3) return p;
  const s = [];
  for (let i = 1; i < n - 1; i++) curve(p, i, s, i === n - 2);
  return s;
}
const isDashed = d => d === 'dash' || d === 'dot';
/** 획 하나의 채우기 경로. o = { p, sharp, d: 선 종류, u: 간격 단위 } */
export function outline(o) {
  const s = samples(o.p, o.sharp);
  if (!isDashed(o.d)) return solid(s);
  const path = new Path2D();
  for (const run of dashRuns(s, o.d, o.u).runs) solid(run, path);
  return path;
}
/** 필기 중 새로 확정된 토막 [from, to) 만의 경로 */
export function piece(a, from, to) {
  const s = [];
  for (let i = from; i < to; i++) curve(a.p, i, s, false);
  return inkPath(a, s, true);
}
/** 쓰는 중인 획의 표본점 → 경로. keep 이면 파선 간격을 다음 토막으로 이어 준다 */
export function inkPath(a, s, keep) {
  if (!isDashed(a.d)) return solid(s);
  const path = new Path2D(), { runs, phase } = dashRuns(s, a.d, a.size, a.phase);
  for (const run of runs) solid(run, path);
  if (keep) a.phase = phase;
  return path;
}
/** 아직 확정되지 않은 끝부분의 시작점 */
export const looseEnd = p => p.length < 9 ? p.slice(0, 3) : mid(p, p.length - 6, p.length - 3);

export function bbox(o) {
  if (o.t !== 's') return [o.x, o.y, o.x + o.w, o.y + o.h];
  let g = geo.get(o);
  if (!g) geo.set(o, g = {});
  return g.box ??= bounds(o.p);
}
export function unionBox(objs) {
  return objs.map(bbox).reduce((a, b) => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])]);
}

export function drawStroke(ctx, o) {
  if (o.k === 'tape') return drawTape(ctx, o);
  bbox(o);
  const g = geo.get(o);
  g.path ??= outline(o);
  ctx.save();
  ctx.fillStyle = o.c;
  if (o.k === 'hl') { ctx.globalAlpha = .45; ctx.globalCompositeOperation = 'multiply'; }
  else if (o.k === 'pencil') ctx.globalAlpha = .72;
  try { ctx.fill(g.path); } finally { ctx.restore(); }
}

/** 가리기 테이프. 떼면(open) 자리만 옅게 남아 아래 내용이 보인다. */
export function drawTape(ctx, o) {
  const p = o.p, n = p.length, r = p[2], l = dist(p[0], p[1], p[n - 3], p[n - 2]);
  ctx.save();
  ctx.translate(p[0], p[1]); ctx.rotate(Math.atan2(p[n - 2] - p[1], p[n - 3] - p[0]));
  ctx.beginPath();
  // 톱니로 뜯은 양 끝
  const k = Math.min(60, Math.max(3, Math.round(r / 3))), gap = Math.max(14, (l + r * 2) / 400), tooth = Math.min(3, l / 8);
  ctx.moveTo(0, -r); ctx.lineTo(l, -r);
  for (let i = 1; i <= k * 2; i++) ctx.lineTo(l + (i % 2 ? tooth : 0), -r + i * r / k);
  for (let i = 0; i <= k * 2; i++) ctx.lineTo(i % 2 ? -tooth : 0, r - i * r / k);
  ctx.closePath();
  ctx.fillStyle = o.c;
  if (o.open) { ctx.globalAlpha = .16; ctx.fill(); ctx.globalAlpha = .8; ctx.strokeStyle = o.c; ctx.lineWidth = 1; ctx.setLineDash([4, 3]); ctx.stroke(); }
  else {
    ctx.fill(); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,.28)';
    for (let x = -r * 2; x < l; x += gap) { ctx.beginPath(); ctx.moveTo(x, r); ctx.lineTo(x + r * 2, -r); ctx.lineTo(x + r * 2 + 6, -r); ctx.lineTo(x + 6, r); ctx.fill(); }
  }
  ctx.restore();
}

/* ---------- 텍스트 ---------- */
export const TEXT = 'system-ui, -apple-system, "Noto Sans KR", sans-serif', LINE = 1.45;
let measure;
export function layoutText(s, sz, max = 640) {
  measure ??= document.createElement('canvas').getContext('2d');
  measure.font = `${sz}px ${TEXT}`;
  const ln = [];
  for (const para of s.split('\n')) {
    let cur = '';
    for (const ch of para) {
      if (cur && measure.measureText(cur + ch).width > max) {
        const sp = cur.lastIndexOf(' ');
        if (sp > 0 && ch !== ' ') { ln.push(cur.slice(0, sp)); cur = cur.slice(sp + 1); } else { ln.push(cur); cur = ''; }
        if (ch === ' ') continue;
      }
      cur += ch;
    }
    ln.push(cur);
  }
  return { ln, w: Math.max(sz, ...ln.map(l => measure.measureText(l).width)) + 2, h: ln.length * sz * LINE };
}
function drawText(ctx, o) {
  ctx.fillStyle = o.c; ctx.font = `${o.sz}px ${TEXT}`; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  o.ln.forEach((l, i) => ctx.fillText(l, o.x, o.y + (i + .5) * o.sz * LINE));
}

/* ---------- 이미지·수식 ---------- */
const imgs = new Map();
let onImage = () => {};
export const setOnImage = f => { onImage = f; };
const srcOf = o => o.t === 'i' ? o.src : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(o.svg.replaceAll('currentColor', o.c));
const keyOf = o => o.t === 'i' ? o.src : o.c + o.svg;
function image(o) {
  const k = keyOf(o);
  let im = imgs.get(k);
  if (im) { imgs.delete(k); imgs.set(k, im); } // 최근에 쓴 것을 뒤로
  else {
    imgs.set(k, im = new Image());
    im.big = o.t === 'i' && !o.src.startsWith('data:image/svg');
    // 사진·PDF 는 펼치면 한 장에 십수 MB 라 오래된 것부터 버린다. 지금 화면에 쓰이는 것은 버리지 않는다
    let big = 0;
    const t = performance.now();
    for (const [q, v] of [...imgs].reverse()) if ((v.big ? ++big > 10 : imgs.size > 300) && v.complete && t - v.used > 4000) imgs.delete(q);
    im.onload = () => onImage();
    im.src = srcOf(o);
  }
  im.used = performance.now();
  return im;
}
export const ready = objs => Promise.all(objs.filter(o => o.t === 'i' || o.t === 'f').map(async o => {
  const im = image(o);
  await im.decode().catch(() => {});
  im.used = performance.now(); imgs.set(keyOf(o), im); // 곧바로 그릴 것이므로 그사이 버려지지 않게 한다
}));

/* ---------- 함수 그래프 ---------- */
const fns = new Map();
function fn(e) {
  if (fns.size > 200) fns.clear();
  if (!fns.has(e)) { let f = null; try { f = compile(e); } catch { /* 잘못된 식은 그리지 않는다 */ } fns.set(e, f); }
  return fns.get(e);
}
function tick(span) {
  const raw = span / 8, b = 10 ** Math.floor(Math.log10(raw)), m = raw / b;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * b;
}
/** 눈금의 위치들. 개수를 미리 정해 두어 아주 큰 수에서도 끝난다 */
const ticks = (a, b, s) => { const i = Math.ceil(a / s); return Array.from({ length: Math.max(0, Math.min(40, Math.floor(b / s) - i + 1)) }, (_, k) => i + k); };
export function drawGraph(ctx, o) {
  ctx.save();
  try { graph(ctx, o); } finally { ctx.restore(); }
}
function graph(ctx, o) {
  const [xa, xb, ya, yb] = o.v, { w, h } = o;
  const X = x => (x - xa) / (xb - xa) * w, Y = y => h - (y - ya) / (yb - ya) * h;
  ctx.translate(o.x, o.y);
  ctx.beginPath(); ctx.rect(0, 0, w, h); ctx.fillStyle = '#fff'; ctx.fill(); ctx.clip();
  const sx = tick(xb - xa), sy = tick(yb - ya), fs = Math.max(7, Math.min(13, w / 28));
  const lab = (v, s) => String(+v.toFixed(Math.max(0, Math.min(100, -Math.floor(Math.log10(s))))));
  ctx.lineWidth = .6; ctx.strokeStyle = '#d5dce6'; ctx.beginPath();
  const tx = ticks(xa, xb, sx), ty = ticks(ya, yb, sy);
  for (const i of tx) { ctx.moveTo(X(i * sx), 0); ctx.lineTo(X(i * sx), h); }
  for (const i of ty) { ctx.moveTo(0, Y(i * sy)); ctx.lineTo(w, Y(i * sy)); }
  ctx.stroke();
  const ox = Math.max(0, Math.min(w, X(0))), oy = Math.max(0, Math.min(h, Y(0))), k = fs * .55;
  ctx.strokeStyle = ctx.fillStyle = '#39424f'; ctx.lineWidth = 1.1;
  ctx.beginPath(); ctx.moveTo(0, oy); ctx.lineTo(w, oy); ctx.moveTo(ox, h); ctx.lineTo(ox, 0); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(w, oy); ctx.lineTo(w - k * 1.6, oy - k * .7); ctx.lineTo(w - k * 1.6, oy + k * .7);
  ctx.moveTo(ox, 0); ctx.lineTo(ox - k * .7, k * 1.6); ctx.lineTo(ox + k * .7, k * 1.6); ctx.fill();
  ctx.font = `${fs}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'top';
  const ly = oy > h - fs * 1.4 ? oy - fs * 1.2 : oy + 2;
  for (const i of tx) if (i && X(i * sx) > fs && X(i * sx) < w - fs * 1.6) ctx.fillText(lab(i * sx, sx), X(i * sx), ly);
  ctx.textBaseline = 'middle'; ctx.textAlign = ox < fs * 2.4 ? 'left' : 'right';
  const lx = ox < fs * 2.4 ? ox + 3 : ox - 3;
  for (const i of ty) if (i && Y(i * sy) > fs * 1.6 && Y(i * sy) < h - fs) ctx.fillText(lab(i * sy, sy), lx, Y(i * sy));
  ctx.font = `italic ${fs * 1.15}px ${FONT}`; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.fillText('x', w - 2, oy - k);
  ctx.textAlign = 'left'; ctx.textBaseline = 'top'; ctx.fillText('y', ox + k + 1, 0);

  ctx.lineWidth = Math.max(1.4, w / 200); ctx.lineJoin = 'round';
  for (const { e, c } of o.fs) {
    const f = fn(e);
    if (!f) continue;
    ctx.strokeStyle = c; ctx.beginPath();
    let prev = NaN;
    const by = Math.max(.5, w / 4000);
    for (let px = 0; px <= w; px += by) {
      const y = f(xa + px / w * (xb - xa));
      if (!Number.isFinite(y)) { prev = NaN; continue; }
      const py = Math.max(-h * 9, Math.min(h * 10, Y(y)));
      // 점근선: 부호가 뒤집히며 화면 높이보다 크게 뛰면 잇지 않는다
      const jump = Number.isNaN(prev) || (Math.abs(py - prev) > h && (py - h / 2) * (prev - h / 2) < 0);
      jump ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      prev = py;
    }
    ctx.stroke();
  }
}

export function drawObj(ctx, o) {
  if (o.t === 's') return drawStroke(ctx, o);
  if (o.t === 'g') return drawGraph(ctx, o);
  if (o.t === 'x') return drawText(ctx, o);
  const im = image(o);
  if (im.complete && im.naturalWidth) ctx.drawImage(im, o.x, o.y, o.w, o.h);
}

/* ---------- 종이 ---------- */
export const PAPERS = { grid: '모눈', dots: '점', lined: '줄', blank: '무지', axes: '좌표평면', iso: '등각', cornell: '코넬', review: '오답 노트' };
export function drawPaper(ctx, type) {
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, PW, PH);
  const S = 20, ox = (PW % S) / 2, oy = (PH % S) / 2;
  ctx.lineWidth = .6; ctx.strokeStyle = '#cbdcee'; ctx.beginPath();
  if (type === 'grid' || type === 'axes') {
    for (let x = ox; x <= PW; x += S) { ctx.moveTo(x, 0); ctx.lineTo(x, PH); }
    for (let y = oy; y <= PH; y += S) { ctx.moveTo(0, y); ctx.lineTo(PW, y); }
    ctx.stroke();
  } else if (type === 'lined') {
    for (let y = 90; y < PH - 30; y += 32) { ctx.moveTo(0, y); ctx.lineTo(PW, y); }
    ctx.stroke();
    ctx.strokeStyle = '#f0b9b4'; ctx.beginPath(); ctx.moveTo(72, 0); ctx.lineTo(72, PH); ctx.stroke();
  } else if (type === 'dots') {
    ctx.fillStyle = '#a9bdd2';
    for (let x = ox; x <= PW; x += S) for (let y = oy; y <= PH; y += S) ctx.rect(x - .7, y - .7, 1.4, 1.4);
    ctx.fill();
  }
  if (type === 'iso') {
    const h = 24 * Math.tan(Math.PI / 6) * 2; // 입체도형용 30° 격자
    for (let x = PW / 2 % 24; x <= PW; x += 24) { ctx.moveTo(x, 0); ctx.lineTo(x, PH); }
    const rise = PW * Math.tan(Math.PI / 6);
    for (let y = -rise; y <= PH + rise; y += h) { ctx.moveTo(0, y); ctx.lineTo(PW, y + rise); ctx.moveTo(0, y); ctx.lineTo(PW, y - rise); }
    ctx.stroke();
  } else if (type === 'cornell' || type === 'review') {
    const [top, bottom] = type === 'cornell' ? [70, PH - 200] : [330, PH - 210], left = type === 'cornell' ? 210 : 0;
    for (let y = top + 32; y < bottom; y += 32) { ctx.moveTo(left, y); ctx.lineTo(PW, y); }
    ctx.stroke();
    ctx.strokeStyle = '#8fa3ba'; ctx.lineWidth = 1; ctx.beginPath();
    for (const y of [top, bottom]) { ctx.moveTo(0, y); ctx.lineTo(PW, y); }
    if (left) { ctx.moveTo(left, top); ctx.lineTo(left, bottom); }
    ctx.stroke();
    if (type === 'review') {
      ctx.fillStyle = '#8494a8'; ctx.font = '13px ' + TEXT; ctx.textAlign = 'left'; ctx.textBaseline = 'top';
      ctx.fillText('문제', 16, 14); ctx.fillText('풀이', 16, top + 10); ctx.fillText('틀린 이유', 16, bottom + 10);
    }
  }
  if (type === 'axes') {
    const cx = ox + S * Math.round((PW / 2 - ox) / S), cy = oy + S * Math.round((PH / 2 - oy) / S);
    ctx.strokeStyle = ctx.fillStyle = '#4a5666'; ctx.lineWidth = 1.2; ctx.beginPath();
    ctx.moveTo(24, cy); ctx.lineTo(PW - 24, cy); ctx.moveTo(cx, PH - 24); ctx.lineTo(cx, 24); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(PW - 18, cy); ctx.lineTo(PW - 29, cy - 5); ctx.lineTo(PW - 29, cy + 5);
    ctx.moveTo(cx, 18); ctx.lineTo(cx - 5, 29); ctx.lineTo(cx + 5, 29); ctx.fill();
    ctx.font = `italic 16px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('x', PW - 24, cy + 16); ctx.fillText('y', cx + 16, 24); ctx.fillText('O', cx - 11, cy + 12);
  }
}

/** ctx 는 페이지 좌표계. view=[x0,y0,x1,y1] 밖의 객체는 건너뛴다. */
export function drawPage(ctx, page, view, skip) {
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, PW, PH); ctx.clip();
  drawPaper(ctx, page.paper);
  for (const o of page.objs) {
    if (skip?.has(o)) continue;
    if (view) { const b = bbox(o); if (b[2] < view[0] || b[0] > view[2] || b[3] < view[1] || b[1] > view[3]) continue; }
    // 하나가 잘못돼도 나머지 내용은 그린다
    ctx.save();
    try { drawObj(ctx, o); } catch (e) { console.error(e); }
    ctx.restore();
  }
  ctx.restore();
}
export async function pageCanvas(page, scale) {
  await ready(page.objs);
  const c = document.createElement('canvas');
  c.width = Math.round(PW * scale); c.height = Math.round(PH * scale);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.scale(scale, scale);
  drawPage(ctx, page);
  return c;
}
