// 편집 상태, 화면 렌더링, 실행 취소, 자동 저장
import { PW, PH, GAP, drawPage, drawObj, drawStroke, drawTape, unionBox, outline, inkPath, piece, looseEnd, pageCanvas, setOnImage } from './render.js';
import { rotate, slant } from './geom.js';
import { saveNote, getNote, loadPages, uid, cfg } from './store.js';

export const ADD_H = 96; // 마지막 장 아래 "페이지 추가" 영역 높이
export const bus = new EventTarget();
export const emit = (n, detail) => bus.dispatchEvent(new CustomEvent(n, { detail }));
/** 그만 듣게 하는 함수를 돌려준다 */
export const on = (n, f) => { const g = e => f(e.detail); bus.addEventListener(n, g); return () => bus.removeEventListener(n, g); };

// pages 와 그 안의 객체는 불변으로 다룬다. 그래서 실행 취소는 이전 배열을 되돌리는 것으로 끝난다.
export const S = {
  note: null, pages: [], cam: { x: 0, y: 0, z: 1 }, tool: 'pen', prevDraw: 'pen', lastTool: 'pen',
  sel: null, action: null, cursor: null, undo: [], redo: [], clip: null, moving: false,
  inset: { t: 12, b: 12 }, // 떠 있는 막대에 가려지는 위아래 폭
  read: false, ruler: null, // ruler: { x, y, a } 화면 좌표와 각도
};

const $ = id => document.getElementById(id);
const base = $('base'), live = $('live'), stage = $('stage');
const bc = base.getContext('2d', { alpha: false }), lc = live.getContext('2d');
// 쓰는 중인 잉크는 화면 합성을 기다리지 않는 저지연 캔버스에 바로 그린다.
// ink: 확정된 부분(덧그리기만 한다) / tail: 펜촉까지의 짧은 끝부분(매번 지우고 다시 그린다)
const low = { desynchronized: cfg.fastInk };
const ink = $('ink'), tail = $('tail'), ic = ink.getContext('2d', low), tc = tail.getContext('2d', low);
let W = 1, H = 1, dpr = 1, dBase = false, dLive = false, raf = 0;

/* ---------- 좌표 ---------- */
export const view = () => ({ W, H });
export const topOf = i => i * (PH + GAP);
export const toWorld = (x, y) => [(x - S.cam.x) / S.cam.z, (y - S.cam.y) / S.cam.z];
export const pageIndex = id => S.pages.findIndex(p => p.id === id);
export function pageAt(wx, wy) {
  const i = Math.floor(wy / (PH + GAP));
  return S.pages[i] && wx >= 0 && wx <= PW && wy - topOf(i) <= PH ? i : -1;
}
/** 종이 가장자리를 살짝 벗어난 곳에서 시작해도 가까운 쪽에 쓴다 */
export function pageNear(wx, wy, tol) {
  const x = Math.max(0, Math.min(PW, wx));
  if (Math.abs(x - wx) > tol) return -1;
  for (const y of [wy, wy - tol, wy + tol]) { const i = pageAt(x, y); if (i >= 0) return i; }
  return -1;
}
export const currentPage = () => Math.max(0, Math.min(S.pages.length - 1, Math.floor(toWorld(0, H * .45)[1] / (PH + GAP))));
const ADD_W = 260; // 손바닥에 스치지 않도록 가운데 버튼만 반응한다
export const inAddStrip = (wx, wy) => Math.abs(wx - PW / 2) <= ADD_W / 2 && wy >= topOf(S.pages.length) && wy <= topOf(S.pages.length) + ADD_H - 12;

export function setCam(x, y, z = S.cam.z) {
  const M = 12, { t, b } = S.inset, total = topOf(S.pages.length) + ADD_H;
  const cw = PW * z, ch = total * z;
  S.cam = {
    z,
    x: cw + M * 2 <= W ? (W - cw) / 2 : Math.min(M, Math.max(W - cw - M, x)),
    y: ch + t + b <= H ? t : Math.min(t, Math.max(H - ch - b, y)),
  };
  redraw();
}
export const minZoom = () => Math.min(.35, fitZoom());
export const clampZoom = z => Math.max(minZoom(), Math.min(10, z));
export const fitZoom = () => Math.min((W - 24) / PW, 1.7);
export function zoomAt(x, y, z) {
  z = clampZoom(z);
  const k = z / S.cam.z;
  setCam(x - (x - S.cam.x) * k, y - (y - S.cam.y) * k, z);
}
export const goPage = i => setCam(S.cam.x, S.inset.t - topOf(i) * S.cam.z);
export function setInset(t, b) {
  if (t === S.inset.t && b === S.inset.b) return;
  const atTop = Math.abs(S.cam.y - S.inset.t) < 1;
  S.inset = { t, b };
  if (S.note && S.action?.kind !== 'ink') setCam(S.cam.x, atTop ? t : S.cam.y);
}

/* ---------- 렌더링 ---------- */
export function redraw() { dBase = dLive = true; raf ||= requestAnimationFrame(frame); }
export function redrawLive() { dLive = true; raf ||= requestAnimationFrame(frame); }
setOnImage(redraw);

const desk = () => getComputedStyle(document.documentElement).getPropertyValue('--desk').trim() || '#e4e4e8';
let deskColor = desk();
matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { deskColor = desk(); redraw(); });

const pageTf = (ctx, i) => ctx.setTransform(dpr * S.cam.z, 0, 0, dpr * S.cam.z, dpr * S.cam.x, dpr * (S.cam.y + topOf(i) * S.cam.z));

const snap = document.createElement('canvas');
let snapCam = null, cost = 0, lastFull = 0;
function drawBase() {
  const now = performance.now();
  // 내용이 많아 느려지면 이동 중에는 직전 화면을 옮겨 그리고, 틈틈이 선명하게 다시 그린다
  if (S.moving && cost > 11 && now - lastFull < 160 && snapCam) {
    const k = S.cam.z / snapCam.z;
    bc.setTransform(1, 0, 0, 1, 0, 0);
    bc.fillStyle = deskColor; bc.fillRect(0, 0, base.width, base.height);
    bc.drawImage(snap, dpr * (S.cam.x - snapCam.x * k), dpr * (S.cam.y - snapCam.y * k), snap.width * k, snap.height * k);
    return;
  }
  bc.setTransform(1, 0, 0, 1, 0, 0);
  bc.fillStyle = deskColor; bc.fillRect(0, 0, base.width, base.height);
  const [x0, y0] = toWorld(0, 0), [x1, y1] = toWorld(W, H);
  const skip = S.action?.sel && S.sel ? new Set(S.sel.objs) : null;
  S.pages.forEach((p, i) => {
    const t = topOf(i);
    if (t > y1 || t + PH < y0) return;
    pageTf(bc, i);
    drawPage(bc, p, [x0, y0 - t, x1, y1 - t], skip);
  });
  const t = topOf(S.pages.length);
  if (t < y1 && !S.read) {
    pageTf(bc, S.pages.length);
    bc.fillStyle = 'rgba(128,128,138,.2)'; bc.beginPath();
    const h = ADD_H - 22, x = (PW - ADD_W) / 2, r = h / 2;
    bc.arc(x + r, r, r, Math.PI / 2, -Math.PI / 2); bc.arc(x + ADD_W - r, r, r, -Math.PI / 2, Math.PI / 2); bc.fill();
    bc.fillStyle = '#77777f'; bc.font = '500 22px system-ui, sans-serif'; bc.textAlign = 'center'; bc.textBaseline = 'middle';
    bc.fillText('페이지 추가', PW / 2, r + 1);
  }
  lastFull = performance.now(); cost = lastFull - now;
  if (S.moving && cost > 11) {
    if (snap.width !== base.width || snap.height !== base.height) { snap.width = base.width; snap.height = base.height; }
    snap.getContext('2d').drawImage(base, 0, 0);
    snapCam = { ...S.cam };
  } else snapCam = null;
}

const KEY = '#387aff';
function drawLive() {
  lc.setTransform(1, 0, 0, 1, 0, 0);
  lc.clearRect(0, 0, live.width, live.height);
  const a = S.action, z = S.cam.z;
  if (a?.kind === 'lasso' && a.poly.length > 1) {
    pageTf(lc, a.page); lc.strokeStyle = KEY; lc.fillStyle = 'rgba(56,122,255,.08)'; lc.lineWidth = 1.6 / z; lc.setLineDash([6 / z, 4 / z]);
    lc.beginPath(); a.poly.forEach(([x, y]) => lc.lineTo(x, y)); lc.fill(); lc.stroke(); lc.setLineDash([]);
  }
  const s = S.sel;
  if (s) {
    const i = pageIndex(s.page);
    pageTf(lc, i);
    if (a?.kind === 'rotate') { lc.translate(a.cx, a.cy); lc.rotate(a.rot); lc.translate(-a.cx, -a.cy); }
    if (a?.sel) { lc.save(); lc.transform(a.s, 0, 0, a.s, a.tx, a.ty); s.objs.forEach(o => drawObj(lc, o)); lc.restore(); }
    const b = selBox();
    lc.strokeStyle = KEY; lc.lineWidth = 1.4 / z; lc.setLineDash([5 / z, 4 / z]); lc.strokeRect(b[0], b[1], b[2] - b[0], b[3] - b[1]); lc.setLineDash([]);
    lc.fillStyle = '#fff'; lc.beginPath(); lc.arc(b[2], b[3], 7 / z, 0, 7); lc.fill(); lc.stroke();
    if (canRotate()) {
      const [hx, hy] = rotHandle(b);
      lc.beginPath(); lc.moveTo(hx, hy < b[1] ? b[1] : b[3]); lc.lineTo(hx, hy); lc.stroke();
      lc.beginPath(); lc.arc(hx, hy, 7 / z, 0, 7); lc.fill(); lc.stroke();
    }
  }
  if (S.ruler) drawRuler();
  const c = S.cursor;
  if (c && a?.kind !== 'ink') {
    lc.setTransform(dpr, 0, 0, dpr, 0, 0); lc.beginPath();
    lc.arc(c.x, c.y, Math.max(1.5, c.r), 0, 7);
    if (c.color) { lc.globalAlpha = .55; lc.fillStyle = c.color; lc.fill(); lc.globalAlpha = 1; }
    else { lc.fillStyle = 'rgba(255,255,255,.4)'; lc.fill(); lc.strokeStyle = '#55657a'; lc.lineWidth = 1; lc.stroke(); }
  }
}
/* ---------- 자 ---------- */
export const RULER = 38; // 폭의 절반(px)
export function toggleRuler() {
  S.ruler = S.ruler ? null : { x: W / 2, y: H * .45, a: 0 };
  redrawLive();
}
function drawRuler() {
  const { x, y, a } = S.ruler, L = Math.hypot(W, H), mm = 96 / 25.4 * S.cam.z;
  lc.setTransform(dpr, 0, 0, dpr, 0, 0);
  lc.save(); lc.translate(x, y); lc.rotate(a);
  lc.fillStyle = 'rgba(246,247,250,.86)'; lc.fillRect(-L, -RULER, L * 2, RULER * 2);
  lc.strokeStyle = 'rgba(60,64,72,.55)'; lc.lineWidth = 1;
  lc.strokeRect(-L, -RULER, L * 2, RULER * 2);
  lc.beginPath();
  const step = mm > 3 ? 1 : mm > 1.4 ? 5 : 10;
  for (let i = 0; i * mm < L; i += step) for (const s of i ? [1, -1] : [1]) {
    const h = i % 10 === 0 ? 13 : i % 5 === 0 ? 9 : 5;
    lc.moveTo(s * i * mm, -RULER); lc.lineTo(s * i * mm, -RULER + h); lc.moveTo(s * i * mm, RULER); lc.lineTo(s * i * mm, RULER - h);
  }
  lc.stroke();
  lc.restore();
  const deg = Math.round(((-a * 180 / Math.PI) % 180 + 180) % 180);
  lc.fillStyle = 'rgba(30,32,38,.85)'; lc.beginPath(); lc.arc(x, y, 19, 0, 7); lc.fill();
  lc.fillStyle = '#fff'; lc.font = '600 13px system-ui, sans-serif'; lc.textAlign = 'center'; lc.textBaseline = 'middle'; lc.fillText(deg + '°', x + 1, y + 1);
}

/* ---------- 쓰는 중인 잉크 ---------- */
let inkToken = 0, tailBox = null;
const alphaOf = k => k === 'hl' ? .45 : k === 'pencil' ? .72 : 1;
function wipeInk() {
  inkToken++;
  for (const c of [ic, tc]) { c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, ink.width, ink.height); }
  tailBox = null;
}
export function inkStart(a) {
  wipeInk();
  a.drawn = 1; a.phase = 0;
  for (const c of [ic, tc]) { c.canvas.style.opacity = alphaOf(a.k); pageTf(c, a.page); c.fillStyle = a.c; }
}
/** 새로 들어온 만큼만 그린다. 획이 아무리 길어도 드는 시간이 같다. */
export function inkDraw(a, tip = []) {
  const n = a.p.length / 3;
  if (n - 1 > a.drawn) { ic.fill(piece(a, a.drawn, n - 1)); a.drawn = n - 1; }
  const t = [...looseEnd(a.p), ...(n > 1 ? a.p.slice(-3) : []), ...tip], g = 2 + a.size;
  if (tailBox) tc.clearRect(...tailBox);
  tc.fill(inkPath(a, t));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < t.length; i += 3) {
    const r = t[i + 2] + g;
    x0 = Math.min(x0, t[i] - r); y0 = Math.min(y0, t[i + 1] - r); x1 = Math.max(x1, t[i] + r); y1 = Math.max(y1, t[i + 1] + r);
  }
  tailBox = [x0, y0, x1 - x0, y1 - y0];
}
export function inkShape(a) {
  wipeInk();
  pageTf(ic, a.page);
  if (a.k === 'tape') drawTape(ic, { c: a.c, p: a.shape.p }); else ic.fill(outline({ p: a.shape.p, sharp: true, d: a.d, u: a.size }));
}
/** 본 캔버스에 옮겨 그린 획이 화면에 나온 다음에 지워야 깜빡이지 않는다 */
export function inkEnd(now) {
  if (resizeLater) resize();
  if (now) return wipeInk();
  const t = ++inkToken;
  requestAnimationFrame(() => requestAnimationFrame(() => { if (t === inkToken) wipeInk(); }));
}
function frame() {
  raf = 0;
  if (!S.note) return;
  if (dBase) { dBase = false; drawBase(); emit('view'); }
  if (dLive) { dLive = false; drawLive(); }
}
// 쓰는 도중 화면 크기가 바뀌면 획을 버리지 않고 다 쓴 다음에 맞춘다
let resizeLater = false;
function resize() {
  if (S.action?.kind === 'ink') { resizeLater = true; return; }
  resizeLater = false;
  const r = live.getBoundingClientRect();
  if (!r.width || !r.height) return;
  const refit = Math.abs(S.cam.z - fitZoom()) < .001, [, wy] = toWorld(0, 0);
  W = r.width; H = r.height; dpr = Math.min(3, devicePixelRatio || 1);
  for (const c of [base, live, ink, tail]) { c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); }
  if (!S.note) return;
  if (S.ruler) { S.ruler.x = Math.max(30, Math.min(W - 30, S.ruler.x)); S.ruler.y = Math.max(80, Math.min(H - 80, S.ruler.y)); } // 화면을 돌려도 자를 잃어버리지 않게
  const z = refit ? fitZoom() : S.cam.z;
  setCam(S.cam.x, -wy * z, z);
  cancelAnimationFrame(raf); frame(); // 크기를 바꾸면 캔버스가 비므로 바로 채운다
}
new ResizeObserver(resize).observe(stage);

/* ---------- 선택 ---------- */
export function selBox() {
  const b = unionBox(S.sel.objs), a = S.action, P = 6;
  const q = [b[0] - P, b[1] - P, b[2] + P, b[3] + P];
  return a?.sel ? [q[0] * a.s + a.tx, q[1] * a.s + a.ty, q[2] * a.s + a.tx, q[3] * a.s + a.ty] : q;
}
export function select(page, objs) { S.sel = objs.length ? { page, objs } : null; redrawLive(); emit('sel'); }
export const canRotate = () => !!S.sel && S.sel.objs.every(o => o.t === 's');
/** 회전 손잡이. 위에 자리가 없으면 아래에 단다 */
export const rotHandle = b => { const g = 26 / S.cam.z; return [(b[0] + b[2]) / 2, b[1] - g > 4 ? b[1] - g : b[3] + g]; };
export function rotateSel(a) {
  const b = unionBox(S.sel.objs), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
  mapSel(o => o.t === 's' ? { ...o, p: rotate(o.p, a, cx, cy) } : { ...o });
}
/** 비뚤게 쓴 줄을 수평으로 */
export function straighten() {
  const a = slant(S.sel.objs.filter(o => o.t === 's').map(o => o.p));
  if (Math.abs(a) > .004) rotateSel(-a);
}
export const transform = (o, s, tx, ty) => o.t === 's'
  ? { ...o, ...(o.u && { u: o.u * s }), p: o.p.map((v, i) => i % 3 === 0 ? v * s + tx : i % 3 === 1 ? v * s + ty : v * s) }
  : { ...o, ...(o.t === 'x' && { sz: o.sz * s }), x: o.x * s + tx, y: o.y * s + ty, w: o.w * s, h: o.h * s };

/** 선택된 객체를 fn 결과(객체/null)로 바꿔 넣는다 */
export function mapSel(fn) {
  if (!S.sel) return;
  const { page, objs } = S.sel, m = new Map(objs.map(o => [o, fn(o)]));
  commit(withPage(page, p => p.objs.flatMap(o => m.has(o) ? m.get(o) ?? [] : [o])));
  select(page, [...m.values()].filter(Boolean));
}
export function addObjs(page, objs) {
  // 그래프·사진은 불투명하므로 필기 아래에 깔고, 나머지는 맨 위에 올린다
  const under = o => o.t === 'g' || o.t === 'i';
  commit(withPage(page, p => {
    const at = p.objs.reduce((n, o, i) => under(o) ? i + 1 : n, 0);
    return [...p.objs.slice(0, at), ...objs.filter(under), ...p.objs.slice(at), ...objs.filter(o => !under(o))];
  }));
  setTool('lasso'); select(page, objs);
}
export function paste() {
  if (!S.clip) return;
  const i = currentPage(), b = unionBox(S.clip), [cx, cy] = viewCenter(i);
  addObjs(S.pages[i].id, S.clip.map(o => transform(o, 1, cx - (b[0] + b[2]) / 2, cy - (b[1] + b[3]) / 2)));
}
export function viewCenter(i) {
  const [x, y] = toWorld(W / 2, H * .4);
  return [Math.max(120, Math.min(PW - 120, x)), Math.max(80, Math.min(PH - 80, y - topOf(i)))];
}

/** 화면의 한 점에 테이프가 있으면 떼거나 다시 붙인다. 보기만 바꾸는 것이라 실행 취소에는 넣지 않는다. */
export function tapTape(x, y) {
  const [wx, wy] = toWorld(x, y), i = pageAt(wx, wy);
  if (i < 0) return false;
  const py = wy - topOf(i), hit = S.pages[i].objs.filter(o => o.k === 'tape' && onTape(o, wx, py)).at(-1);
  if (!hit) return false;
  S.pages = withPage(S.pages[i].id, p => p.objs.map(o => o === hit ? { ...o, open: !o.open } : o));
  if (S.sel) select(null, []);
  touch();
  return true;
}
function onTape({ p }, x, y) {
  const n = p.length, dx = p[n - 3] - p[0], dy = p[n - 2] - p[1], l = Math.hypot(dx, dy) || 1;
  const along = ((x - p[0]) * dx + (y - p[1]) * dy) / l, off = Math.abs((x - p[0]) * dy - (y - p[1]) * dx) / l;
  return along >= 0 && along <= l && off <= p[2];
}
export function allTapes(open) {
  S.pages = S.pages.map(p => p.objs.some(o => o.k === 'tape' && !!o.open !== open) ? { ...p, objs: p.objs.map(o => o.k === 'tape' ? { ...o, open } : o) } : p);
  if (S.sel) select(null, []);
  touch();
}

/* ---------- 도구 ---------- */
export function setTool(t) {
  if (t !== S.tool) S.lastTool = S.tool;
  if (t === 'pen' || t === 'hl') S.prevDraw = t;
  S.tool = t; S.cursor = null;
  if (t !== 'lasso') select(null, []);
  redrawLive(); emit('tool');
}
export function run(cmd) {
  if (cmd === 'toggleEraser') { setTool(S.tool === 'eraser' ? S.prevDraw : 'eraser'); emit('toast', S.tool === 'eraser' ? '지우개' : S.tool === 'hl' ? '형광펜' : '펜'); }
  else if (cmd === 'lastTool') setTool(S.lastTool);
  else if (cmd === 'undo') undo();
  else if (cmd === 'redo') redo();
}

/* ---------- 변경·실행 취소 ---------- */
export const withPage = (id, fn, pages = S.pages) => pages.map(p => p.id === id ? { ...p, objs: fn(p) } : p);
export function commit(pages, before = S.pages, render = true) {
  S.undo.push(before);
  if (S.undo.length > 300) S.undo.shift();
  S.redo = []; S.pages = pages;
  touch(render);
}
function touch(render = true) {
  dirty = true;
  if (render) setCam(S.cam.x, S.cam.y);
  clearTimeout(timer); timer = setTimeout(flush, 500);
  emit('change');
}
function step(from, to) {
  if (S.action || !from.length) return;
  const now = new Map(S.pages.flatMap(p => p.objs).filter(o => o.k === 'tape').map(o => [o.p, !!o.open]));
  to.push(S.pages); S.pages = from.pop();
  // 떼거나 붙인 테이프는 실행 취소와 상관없이 지금 상태를 유지한다
  const differs = o => o.k === 'tape' && now.has(o.p) && now.get(o.p) !== !!o.open;
  if (now.size) S.pages = S.pages.map(p => p.objs.some(differs) ? { ...p, objs: p.objs.map(o => differs(o) ? { ...o, open: now.get(o.p) } : o) } : p);
  select(null, []); touch();
}
export const undo = () => step(S.undo, S.redo);
export const redo = () => step(S.redo, S.undo);

export function commitStroke(i, o) {
  const id = S.pages[i].id;
  commit(withPage(id, p => [...p.objs, o]), S.pages, false);
  if (dBase) return; // 어차피 곧 전체를 다시 그린다
  pageTf(bc, i); bc.save(); bc.beginPath(); bc.rect(0, 0, PW, PH); bc.clip(); drawStroke(bc, o); bc.restore();
}
export const newPage = (paper = cfg.paper) => ({ id: uid(), paper, objs: [] });
export function addPage(at = S.pages.length, paper = S.pages[Math.max(0, at - 1)]?.paper) {
  commit([...S.pages.slice(0, at), newPage(paper), ...S.pages.slice(at)]);
  goPage(at);
}

/* ---------- 저장 ---------- */
let dirty = false, failed = false, complained = false, timer = 0, chain = Promise.resolve(), stored = [], thumbOf = null, base_ = null;
const baseOf = (note, pages) => ({ note: note.rev, pages: new Map(pages.map(p => [p.id, p.rev])) });
const wire = 'BroadcastChannel' in window ? new BroadcastChannel('monun') : null;
if (wire) wire.onmessage = e => { refresh(e.data); emit('saved-elsewhere'); };

let own = new Set(); // 이 편집기에서 바꾼 노트 정보
export function renameNote(title) { S.note.title = title; own.add('title'); touch(false); }
export function flush() {
  clearTimeout(timer);
  const note = S.note;
  if (!note || !dirty) return chain;
  dirty = failed = false;
  // 지우는 중이면 아직 확정되지 않은 결과 대신 지우기 전 상태를 저장한다
  const cur = S.action?.kind === 'erase' ? S.action.before : S.pages;
  return chain = chain.then(async () => {
    const prev = new Set(stored), ids = new Set(cur.map(p => p.id));
    const changed = cur.filter(p => !prev.has(p)), mine = Object.fromEntries([...own].map(k => [k, note[k]]));
    const removed = [...new Set([...(note.order || []), ...stored.map(p => p.id)])].filter(id => !ids.has(id));
    // 내용이 바뀌었을 때만 고친 시각을 바꾼다. 목록 그림이 옛것이면 stale 로 표시해 두고 다음에 다시 만든다
    Object.assign(note, { order: cur.map(p => p.id), stale: cur[0] !== thumbOf, ...((changed.length || removed.length || own.size) && { updated: Date.now() }) });
    const { rev, conflict } = await saveNote({ ...note }, { changed, removed, all: cur, base: base_, own: ['updated', 'thumb', 'glow', 'stale', ...own] });
    wire?.postMessage(note.id);
    if (S.note !== note) return;
    if (conflict) {
      emit('toast', '다른 창에서 고친 내용과 합쳤습니다');
      if (S.pages === cur && !S.action) await reload(); else setTimeout(refresh, 400);
      return;
    }
    complained = false; stored = cur; note.rev = base_.note = rev;
    for (const c of changed) base_.pages.set(c.id, rev);
    for (const k in mine) if (note[k] === mine[k]) own.delete(k); // 저장한 뒤에는 다른 창에서 바꾼 값을 덮지 않는다
    if (!dirty) emit('save', '저장됨');
  }).catch(e => {
    console.error(e);
    if (S.note === note) { dirty = failed = true; clearTimeout(timer); timer = setTimeout(flush, 5000); } // 잠시 뒤 다시 시도한다
    emit('save', '저장 실패');
    if (!complained) emit('toast', e?.name === 'QuotaExceededError' ? '기기 저장 공간이 부족해 저장하지 못했습니다. 백업을 내보내세요.' : '저장하지 못했습니다. 백업을 내보내세요.');
    complained = true;
  });
}
/** 저장소의 최신 내용으로 바꾼다. 보고 있던 위치는 그대로 둔다. */
async function reload() {
  const note = S.note, before = S.pages, meta = await getNote(note.id);
  if (!meta) return;
  const pages = await loadPages(meta);
  if (S.note !== note || S.pages !== before || S.action || !pages.length) return;
  for (const k of Object.keys(note)) delete note[k];
  Object.assign(note, meta);
  S.pages = stored = pages; S.undo = []; S.redo = []; base_ = baseOf(meta, pages);
  select(null, []); setCam(S.cam.x, S.cam.y); emit('change'); emit('save', '저장됨');
}
/** 다른 창이 같은 노트를 저장했으면 따라간다 */
export async function refresh(id = S.note?.id) {
  const note = S.note;
  if (!note || note.id !== id) return;
  try {
    await (dirty ? flush() : chain);
    const meta = await getNote(id);
    if (S.note !== note || !meta || meta.rev === base_.note) return;
    if (S.action || dirty) setTimeout(() => refresh(id), 400); else await reload();
  } catch (e) { console.error(e); }
}
/** 목록용 그림과, 그 뒤에 은은하게 깔 색(페이지에서 가장 눈에 띄는 잉크 색) */
export async function makeThumb(page) {
  const c = await pageCanvas(page, .45), d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  let n = 0, r = 0, g = 0, b = 0;
  for (let i = 0; i < d.length; i += 20) if (Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]) > 70) { n++; r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  return { thumb: c.toDataURL('image/jpeg', .8), glow: n > 60 ? `rgb(${[r, g, b].map(v => Math.round(v / n)).join(' ')})` : '' };
}
export function openNote(note, pages) {
  Object.assign(S, { note, pages, undo: [], redo: [], sel: null, action: null, cursor: null, ruler: null });
  own = new Set(); stored = pages; thumbOf = note.stale ? null : pages[0]; dirty = failed = false; base_ = baseOf(note, pages);
  const r = live.getBoundingClientRect(); W = r.width; H = r.height;
  setCam(0, S.inset.t, fitZoom());
}
async function freshThumb() {
  const note = S.note, page = S.pages[0];
  if (!note || page === thumbOf) return;
  try {
    const t = await makeThumb(page);
    if (S.note !== note) return;
    Object.assign(note, t); thumbOf = page; dirty = true;
  } catch (e) { console.error(e); }
}
export const unsaved = () => dirty;
/** 앱이 뒤로 갈 때: 내용을 먼저 저장하고, 시간이 남으면 목록 그림도 새로 만든다 */
export async function park() { await flush(); if (S.note && !S.action) { await freshThumb(); await flush(); } }
/** 저장이 끝난 것을 확인하고 닫는다. 저장하지 못했으면 false 를 돌려주고 열어 둔다. */
export async function closeNote() {
  if (!S.note) return true;
  // 그림을 만들거나 저장하는 사이에 더 쓴 것까지 저장하고 닫는다
  for (let i = 0; i < 4 && (i === 0 || dirty) && !(i && failed); i++) { await freshThumb(); await flush(); }
  if (dirty) {
    if (failed) emit('toast', '저장하지 못해 닫지 않았습니다. 백업을 내보내세요.');
    return false;
  }
  clearTimeout(timer);
  S.note = null; S.pages = []; S.undo = []; S.redo = []; S.sel = null; S.action = null;
  return true;
}

/* 앱을 내렸다 올리거나 그래픽 메모리가 회수되면 캔버스가 비워진다. 돌아오면 다시 그린다. */
for (const c of [base, live]) c.addEventListener('contextrestored', redraw);
const back = () => { if (!document.hidden && S.note) { redraw(); refresh(); } };
document.addEventListener('visibilitychange', back);
addEventListener('pageshow', back); addEventListener('focus', back);
