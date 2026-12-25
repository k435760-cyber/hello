// 펜·손가락·마우스 입력. 펜은 쓰고, 손가락은 이동/확대하고, 손바닥은 무시한다.
import { S, toWorld, topOf, pageAt, pageNear, pageIndex, inAddStrip, setCam, zoomAt, clampZoom, fitZoom, redraw, redrawLive, setTool, run, undo, redo,
  commit, commitStroke, inkStart, inkDraw, inkShape, inkEnd, withPage, addPage, select, selBox, transform, emit, currentPage, goPage, canRotate, rotHandle, rotateSel, tapTape, RULER } from './editor.js';
import { dist, hitStroke, cutStroke, isScratch, strokeLength, bounds, segDist, inPoly, recognize, lineVerts, vertsToPoints } from './geom.js';
import { bbox, samples, PW, PH } from './render.js';
import { cfg, setCfg } from './store.js';
import { radial } from './radial.js';

const live = document.getElementById('live');
let rect = live.getBoundingClientRect();
const pos = e => [e.clientX - rect.left, e.clientY - rect.top];
const now = () => performance.now();

/* ================= 그리기 동작 ================= */
const altitude = e => e.altitudeAngle ?? Math.atan(1 / (Math.hypot(Math.tan((e.tiltX || 0) * Math.PI / 180), Math.tan((e.tiltY || 0) * Math.PI / 180)) || 1e-6));

function radius(e, a, dir) {
  if (a.k === 'hl') return a.size / 2;
  const pr = e.pointerType === 'pen' ? e.pressure || .2 : .5;
  let f = Math.max(.25, 1 + cfg.pressure * (.45 + 1.15 * pr - 1));
  if (a.k === 'pencil') f *= .8 + Math.max(0, 1 - altitude(e)) * 7;              // 눕히면 넓게
  if (a.k === 'nib') f *= .4 + 1.1 * Math.abs(Math.sin(dir - (e.twist ? e.twist * Math.PI / 180 : -Math.PI / 4))); // 배럴롤을 주는 기기면 펜촉 각도로 쓴다
  return a.size / 2 * f;
}
/** 자 옆에서 시작한 획은 자의 모서리를 따라간다 */
function onEdge(a, [x, y]) {
  const { x: cx, y: cy, a: t } = S.ruler, c = Math.cos(t), s = Math.sin(t), along = (x - cx) * c + (y - cy) * s, off = a.rule * (RULER + a.size * S.cam.z / 2);
  return [cx + along * c - off * s, cy + along * s + off * c];
}
const spot = (a, e) => a.rule && S.ruler ? onEdge(a, pos(e)) : pos(e);
/** 자의 가운데 선에서 떨어진 거리(부호 있음) */
const fromRuler = (x, y) => (y - S.ruler.y) * Math.cos(S.ruler.a) - (x - S.ruler.x) * Math.sin(S.ruler.a);

function addPoint(a, e) {
  const [wx, wy] = toWorld(...spot(a, e)), y = wy - topOf(a.page), t = e.timeStamp;
  const [lx, ly, lr] = a.last;
  // 펜 속도(페이지 단위/ms). 화면에 나올 때쯤의 펜촉 위치를 미리 그리는 데 쓴다
  const dt = t - a.rt;
  if (dt > 0) {
    const q = Math.min(1, dt / 12);
    a.vx += ((wx - a.rx) / dt - a.vx) * q; a.vy += ((y - a.ry) / dt - a.vy) * q; a.rt = t; a.rx = wx; a.ry = y;
  } else if (!dt) { a.rx = wx; a.ry = y; }
  const nx = lx + (wx - lx) * .62, ny = ly + (y - ly) * .62;
  if (dist(nx, ny, lx, ly) < .35 / S.cam.z) return;
  const r = lr + (radius(e, a, Math.atan2(y - ly, wx - lx)) - lr) * .4;
  a.p.push(nx, ny, r);
  a.last = [nx, ny, r];
}
/** 보정 때문에 뒤처진 만큼 실제 펜촉까지 잇고, 화면 지연만큼 살짝 앞질러 그린다 */
function tip(a) {
  const r = a.last[2], v = Math.hypot(a.vx, a.vy), ms = cfg.fastInk ? 10 : 16, k = v ? Math.min(v * ms, 22 / S.cam.z) / v : 0;
  return [a.rx, a.ry, r, a.rx + a.vx * k, a.ry + a.vy * k, r];
}
const eraserR = () => cfg.eraserSize / S.cam.z;

function start(e, override) {
  if (S.action) finish(); // 끝 신호를 놓친 이전 동작이 남아 있으면 먼저 마무리한다
  const [x, y] = pos(e), tool = override || S.tool;
  let [wx, wy] = toWorld(x, y), rule = 0;
  if (S.ruler && tool !== 'lasso' && tool !== 'eraser') {
    const d = fromRuler(x, y);
    if (Math.abs(d) < 16) { S.action = { kind: 'rule', x0: x, y0: y, x, y, t0: now(), far: 0, rx: S.ruler.x, ry: S.ruler.y }; return; }
    if (tool !== 'tape' && Math.abs(d) < RULER + 22) { rule = Math.sign(d); [wx, wy] = toWorld(...onEdge({ rule, size: tool === 'hl' ? cfg.hlSize : cfg.size }, [x, y])); }
  }
  let i = pageAt(wx, wy);
  const grip = tool === 'lasso' && S.sel && gripAt(wx, wy);
  if (grip) i = pageIndex(S.sel.page); // 손잡이는 종이 밖에 나가 있어도 잡힌다
  else if (i < 0 && !inAddStrip(wx, wy) && tool !== 'lasso') i = pageNear(wx, wy, 16 / S.cam.z);
  if (i < 0) {
    if (inAddStrip(wx, wy)) S.action = { kind: 'add', x0: x, y0: y, x, y, t0: now(), far: 0 };
    return;
  }
  const py = wy - topOf(i), id = S.pages[i].id;
  const common = { page: i, id, x0: x, y0: y, x, y, t0: now(), type: e.pointerType, before: S.pages, tool, far: 0 };
  if (tool === 'tape') {
    const a = S.action = { ...common, kind: 'ink', k: 'tape', c: cfg.tapeColor, size: cfg.tapeSize, pid: e.pointerId, p: [wx, py, cfg.tapeSize / 2] };
    a.shape = { kind: 'line', from: [wx, py], p: [...a.p, wx + .1, py, a.size / 2] };
    inkStart(a);
  } else if (tool === 'pen' || tool === 'hl') {
    const k = tool === 'hl' ? 'hl' : cfg.penKind;
    const a = S.action = { ...common, kind: 'ink', k, c: k === 'hl' ? cfg.hlColor : cfg.color, size: k === 'hl' ? cfg.hlSize : cfg.size, d: k === 'hl' ? null : cfg.dash, rule, p: [], pid: e.pointerId, rx: wx, ry: py, rt: e.timeStamp, vx: 0, vy: 0 };
    a.last = [wx, py, radius(e, a, 0)];
    a.p.push(...a.last);
    inkStart(a); inkDraw(a);
    if (k === 'hl' && cfg.hlLine === 'line') a.shape = { kind: 'line', from: [wx, py], p: [...a.p, wx + .1, py, a.size / 2] };
  } else if (tool === 'eraser') {
    S.action = { ...common, kind: 'erase', wx, wy: py };
    erase(wx, py);
  } else {
    if (grip) {
      const b = selBox(), cx = (b[0] + b[2]) / 2, cy = (b[1] + b[3]) / 2;
      S.action = { ...common, kind: grip, sel: true, s: 1, tx: 0, ty: 0, b, wx, wy: py, ...(grip === 'rotate' && { rot: 0, cx, cy, up: rotHandle(b)[1] < cy }) };
    }
    if (!S.action) { select(null, []); S.action = { ...common, kind: 'lasso', poly: [[wx, py]] }; }
    else { redraw(); emit('sel'); }
  }
  S.cursor = tool === 'eraser' ? { x, y, r: cfg.eraserSize } : null;
  armHold();
  redrawLive();
}

/** 선택 상자의 어디를 잡았는가 */
function gripAt(wx, wy) {
  const i = pageIndex(S.sel.page);
  if (i < 0) return null;
  const b = selBox(), g = 20 / S.cam.z, py = wy - topOf(i);
  return dist(wx, py, b[2], b[3]) < g ? 'scale' : canRotate() && dist(wx, py, ...rotHandle(b)) < g ? 'rotate' : wx > b[0] && wx < b[2] && py > b[1] && py < b[3] ? 'move' : null;
}

function move(e) {
  const a = S.action;
  if (!a || (a.raw && e.type === 'pointermove')) return; // 이미 pointerrawupdate 로 그렸다
  const [x, y] = pos(e);
  a.x = x; a.y = y; a.far = Math.max(a.far, dist(x, y, a.x0, a.y0));
  if (a.kind === 'add') return;
  if (a.kind === 'rule') { if (!S.ruler) return; S.ruler.x = a.rx + x - a.x0; S.ruler.y = a.ry + y - a.y0; return redrawLive(); }
  if (dist(x, y, a.hx, a.hy) > 4) armHold();
  let evs = e.getCoalescedEvents?.() ?? [];
  if (!evs.length) evs = [e];
  if (a.kind === 'ink') {
    if (a.shape) {
      if (a.shape.kind === 'line') {
        const [wx, wy] = toWorld(...spot(a, e)), py = wy - topOf(a.page);
        const v = a.rule ? [a.shape.from, [wx, py]] : lineVerts(...a.shape.from, wx, py); // 자에 댔으면 자 각도 그대로
        a.shape.p = a.k === 'tape' ? v.flatMap(q => [...q, a.size / 2]) : vertsToPoints(v, a.size / 2);
        inkShape(a);
      }
    } else {
      for (const c of evs) addPoint(a, c);
      inkDraw(a, tip(a));
      clearTimeout(settle);
      settle = setTimeout(() => { if (S.action === a && !a.shape) { a.vx = a.vy = 0; inkDraw(a, tip(a)); } }, 50); // 펜이 멈추면 앞질러 그린 만큼 되돌린다
    }
    return;
  } else {
    for (const c of evs) {
      const [wx, w] = toWorld(...pos(c)), wy = w - topOf(a.page);
      if (a.kind === 'erase') erase(wx, wy);
      else if (a.kind === 'lasso') a.poly.push([wx, wy]);
      else if (a.kind === 'move') {
        // 페이지 밖으로 잃어버리지 않게 가운데는 항상 종이 안에 둔다
        const cx = (a.b[0] + a.b[2]) / 2, cy = (a.b[1] + a.b[3]) / 2;
        a.tx = Math.max(-cx, Math.min(PW - cx, wx - a.wx)); a.ty = Math.max(-cy, Math.min(PH - cy, wy - a.wy));
      } else if (a.kind === 'rotate') {
        a.rot = Math.atan2(wy - a.cy, wx - a.cx) + (a.up ? Math.PI / 2 : -Math.PI / 2);
        const q = Math.round(a.rot / (Math.PI / 12)) * Math.PI / 12;
        if (Math.abs(a.rot - q) < .035) a.rot = q; // 15° 단위에서 살짝 붙는다
      } else if (a.kind === 'scale') {
        const [l, t, r, b] = a.b;
        // 거듭 줄이거나 키워도 잡을 수 있는 크기를 벗어나지 않게 한다
        const lo = Math.min(1, 14 / Math.max(r - l, b - t)), hi = Math.max(1, Math.min(4 * PW / (r - l), 4 * PH / (b - t)));
        a.s = Math.max(lo, Math.min(hi, ((wx - l) * (r - l) + (wy - t) * (b - t)) / ((r - l) ** 2 + (b - t) ** 2)));
        a.tx = l * (1 - a.s); a.ty = t * (1 - a.s);
      }
    }
  }
  if (a.kind === 'erase') S.cursor = { x, y, r: cfg.eraserSize };
  redrawLive();
}

function erase(wx, wy) {
  const a = S.action, rad = eraserR();
  const x0 = Math.min(a.wx, wx) - rad, x1 = Math.max(a.wx, wx) + rad, y0 = Math.min(a.wy, wy) - rad, y1 = Math.max(a.wy, wy) + rad;
  let hit = false;
  const objs = S.pages[a.page].objs.flatMap(o => {
    if (o.t !== 's' || (cfg.eraseOnly === 'hl' && o.k !== 'hl')) return [o];
    const b = bbox(o);
    if (b[2] < x0 || b[0] > x1 || b[3] < y0 || b[1] > y1 || !hitStroke(o.p, a.wx, a.wy, wx, wy, rad)) return [o];
    if (cfg.eraserMode === 'stroke' || o.k === 'tape') { hit = true; return []; }
    const left = cutStroke(samples(o.p, o.sharp), a.wx, a.wy, wx, wy, rad);
    if (!left) return [o];
    hit = true;
    return left.map(p => ({ ...o, p, sharp: true }));
  });
  a.wx = wx; a.wy = wy;
  if (hit) { S.pages = withPage(a.id, () => objs); redraw(); }
}

let lastTap = null, settle = 0;
function finish(e) {
  const a = S.action;
  clearTimeout(hold);
  if (!a) return;
  S.action = null;
  if (a.kind === 'rule') return;
  if (a.id) { // 그사이 다른 입력으로 쪽 순서가 바뀌거나 선택이 풀렸을 수 있다
    a.page = pageIndex(a.id);
    if (a.page < 0 || (a.sel && !S.sel)) { S.cursor = null; inkEnd(); redraw(); return redrawLive(); }
  }
  if (a.k === 'tape') { endTape(a); return inkEnd(); }
  if (a.kind === 'add') { if (a.far < 8 && now() - a.t0 < 500 && e?.type === 'pointerup') { addPage(); emit('added'); } return; }
  if (a.kind === 'ink') { endInk(a, e); inkEnd(); }
  else if (a.kind === 'erase') {
    const after = S.pages;
    if (after !== a.before) { S.pages = a.before; commit(after); }
    S.cursor = null;
    if (a.type === 'pen' && a.tool === S.tool && a.far < 5 && now() - a.t0 < 250 && !doubleTapped(a)) lastTap = { t: now(), x: a.x0, y: a.y0 };
  } else if (a.kind === 'lasso') endLasso(a);
  else if (a.kind === 'rotate') { if (a.rot) rotateSel(a.rot); else { redraw(); emit('sel'); } }
  else {
    const box = S.sel;
    if (a.s !== 1 || a.tx || a.ty) {
      const m = new Map(box.objs.map(o => [o, transform(o, a.s, a.tx, a.ty)]));
      commit(withPage(box.page, p => p.objs.map(o => m.get(o) ?? o)));
      select(box.page, [...m.values()]);
    } else { redraw(); emit('sel'); }
  }
  redrawLive();
}

function endTape(a) {
  if (a.far < 8) { tapTape(a.x0, a.y0); return; }
  commitStroke(a.page, { t: 's', k: 'tape', c: a.c, p: a.shape.p.map(v => Math.round(v * 100) / 100), sharp: true });
}
function endInk(a, e) {
  const quick = a.far <= 2 && now() - a.t0 < 250;
  if (a.type === 'pen' && quick && doubleTapped(a)) return;
  if (!a.shape && e && e.type === 'pointerup' && a.far > 1) {
    const [wx, wy] = toWorld(...spot(a, e)); // 보정 지연으로 끝이 짧아지지 않게 마지막 위치까지 잇는다
    a.p.push(wx, wy - topOf(a.page), a.last[2]);
  }
  // 연필은 음영을 칠하는 일이 많아 긁어서 지우기로 보지 않는다
  if (cfg.scratch && a.k !== 'hl' && a.k !== 'pencil' && !a.shape && isScratch(a.p, 30 / S.cam.z)) {
    const [x0, y0, x1, y1] = bounds(a.p), g = 4;
    const inBox = o => { let c = 0; for (let i = 0; i < o.p.length; i += 3) if (o.p[i] > x0 - g && o.p[i] < x1 + g && o.p[i + 1] > y0 - g && o.p[i + 1] < y1 + g) c++; return c * 3 / o.p.length > .7; };
    const near = o => { for (let i = 0; i < o.p.length; i += 3) for (let j = 3; j < a.p.length; j += 3) if (segDist(o.p[i], o.p[i + 1], a.p[j - 3], a.p[j - 2], a.p[j], a.p[j + 1]) < 5) return true; return false; };
    const gone = new Set(S.pages[a.page].objs.filter(o => o.t === 's' && o.k !== 'tape' && inBox(o) && near(o)));
    if (gone.size) { commit(withPage(a.id, p => p.objs.filter(o => !gone.has(o)))); emit('toast', '긁어서 지움'); return; }
  }
  const p = (a.shape ? a.shape.p : a.p).map(v => Math.round(v * 100) / 100);
  commitStroke(a.page, { t: 's', k: a.k, c: a.c, p, ...(a.shape && { sharp: true }), ...(a.d && a.d !== 'solid' && { d: a.d, u: a.size }) });
  if (quick) lastTap = { t: now(), x: a.x0, y: a.y0, before: a.before };
}

/** 펜촉으로 같은 자리를 톡톡: 점 두 개를 남기지 않고 지정한 동작을 실행 */
function doubleTapped(a) {
  const l = lastTap;
  lastTap = null;
  if (cfg.doubleTap === 'none' || !l || a.far > 2 || now() - l.t > 260 || dist(a.x0, a.y0, l.x, l.y) > 3) return false;
  if (l.before && S.undo.at(-1) === l.before) { S.action = null; undo(); S.redo.pop(); emit('change'); }
  cfg.doubleTap === 'radial' ? radial.open(a.x0, a.y0) : run(cfg.doubleTap);
  return true;
}

function endLasso(a) {
  const objs = S.pages[a.page].objs, [x, y] = a.poly[0];
  if (a.far < 6) {
    if (a.type === 'pen' && doubleTapped(a)) return;
    lastTap = { t: now(), x: a.x0, y: a.y0 };
    const g = 8 / S.cam.z;
    const hit = objs.filter(o => !o.lock).reverse().find(o => o.t === 's' ? hitStroke(o.p, x, y, x, y, g) : inBoxOf(o, x, y));
    return select(a.id, hit ? [hit] : []);
  }
  select(a.id, objs.filter(o => {
    if (o.lock) return false; // PDF 바탕은 선택하지 않는다
    if (o.t !== 's') return inPoly(o.x + o.w / 2, o.y + o.h / 2, a.poly);
    let c = 0;
    for (let i = 0; i < o.p.length; i += 3) c += inPoly(o.p[i], o.p[i + 1], a.poly);
    return c * 3 / o.p.length > .6;
  }));
}
const inBoxOf = (o, x, y) => { const b = bbox(o); return x > b[0] && x < b[2] && y > b[1] && y < b[3]; };

export function cancel() {
  clearTimeout(hold);
  const a = S.action;
  if (!a) return;
  S.action = null;
  if (a.kind === 'ink') inkEnd(true);
  if (a.kind === 'erase') S.pages = a.before;
  S.cursor = null;
  redraw(); emit('sel');
}

/* 멈춤 감지: 그리다가 멈추면 도형 보정, 처음부터 멈춰 있으면 빠른 메뉴 */
let hold = 0;
function armHold() {
  const a = S.action;
  clearTimeout(hold);
  if (!a) return;
  a.hx = a.x; a.hy = a.y;
  hold = setTimeout(() => {
    if (S.action !== a) return;
    if (a.far < 5) {
      if (cfg.longPress && !a.sel && a.k !== 'tape') { const { x0, y0 } = a; cancel(); radial.open(x0, y0, true); }
    } else if (a.kind === 'ink' && !a.rule && cfg.holdShape && !a.shape && strokeLength(a.p) * S.cam.z > 45) {
      const r = recognize(a.p);
      if (!r) return;
      a.shape = { kind: r.kind, from: r.verts[0], p: vertsToPoints(r.verts, a.size / 2) };
      navigator.vibrate?.(8);
      inkShape(a);
    }
  }, a.far < 5 ? 600 : 420);
}

/* ================= 펜 ================= */
export const pen = { contact: false, override: null, upAt: -1e9, hoverAt: -1e9 };
let btn = null, btnIgnore = false;

function onPen(e) {
  const end = e.type === 'pointerup' || e.type === 'pointercancel';
  const touching = !end && (!!(e.buttons & 33) || (e.pressure > 0 && e.buttons !== 0));
  const side = !!(e.buttons & 2);
  const override = e.buttons & 32 ? 'eraser' : side ? cfg.sideButton : null;
  if (!cfg.penSeen) {
    setCfg({ penSeen: true });
    if (cfg.finger === 'auto') emit('toast', '이제 손가락은 이동 전용');
  }
  if (touching && !pen.contact) {
    pen.contact = true; pen.override = override; btn = null;
    rejectTouches();
    if (radial.isOpen()) { radial.move(...pos(e)); return; }
    start(e, override);
  } else if (touching) {
    if (radial.isOpen()) { radial.move(...pos(e)); return; }
    // 획 도중 버튼을 누르거나 떼면 그 자리에서 도구가 바뀐다
    if (override !== pen.override && S.action && !S.action.sel) { finish(); pen.override = override; start(e, override); }
    else move(e);
  } else if (pen.contact) {
    pen.contact = false; pen.upAt = now(); btnIgnore = side;
    if (radial.isOpen()) radial.release(...pos(e));
    else if (e.type === 'pointercancel' && S.action?.far < 5 && S.action.kind !== 'ink') cancel();
    else finish(e);
  } else {
    if (!side) {
      if (btn && now() - btn < 500 && e.type !== 'pointercancel') buttonClick(e);
      btn = null; btnIgnore = false;
    } else if (!btn && !btnIgnore) btn = now();
    if (e.type === 'pointermove') hover(e, override);
  }
}
function buttonClick(e) {
  btn = null;
  cfg.buttonClick === 'radial' ? radial.open(...pos(e)) : run(cfg.buttonClick);
}
function hover(e, override) {
  const [x, y] = pos(e), t = override || S.tool;
  if (e.pointerType === 'pen') pen.hoverAt = now();
  S.cursor = t === 'eraser' ? { x, y, r: cfg.eraserSize }
    : t === 'lasso' || t === 'tape' ? null
      : { x, y, r: (t === 'hl' ? cfg.hlSize : cfg.size) * S.cam.z / 2, color: t === 'hl' ? cfg.hlColor : cfg.color };
  redrawLive();
}

/* ================= 자 움직이기 ================= */
const onRuler = new Map();
function rulerTouch(e) {
  const [x, y] = pos(e);
  if (e.type === 'pointerdown') {
    if (!S.ruler || onRuler.size > 1 || !(onRuler.size || Math.abs(fromRuler(x, y)) <= RULER) || touches.size || drawId !== null || isPalm(e) || pen.contact) return false;
    onRuler.set(e.pointerId, { x, y }); S.ruler.raw = S.ruler.a;
    return true;
  }
  const t = onRuler.get(e.pointerId);
  if (!t) return false;
  if (e.type !== 'pointermove') { onRuler.delete(e.pointerId); return true; }
  const r = S.ruler;
  if (!r || pen.contact) { t.x = x; t.y = y; return true; } // 펜을 대고 있으면 자는 고정된다
  const other = [...onRuler.values()].find(q => q !== t);
  if (other) {
    const a0 = Math.atan2(t.y - other.y, t.x - other.x), a1 = Math.atan2(y - other.y, x - other.x), turn = Math.atan2(Math.sin(a1 - a0), Math.cos(a1 - a0));
    const c = Math.cos(turn), s = Math.sin(turn), dx = r.x - other.x, dy = r.y - other.y;
    r.x = other.x + dx * c - dy * s; r.y = other.y + dx * s + dy * c; r.raw += turn;
    const q = Math.round(r.raw / (Math.PI / 12)) * Math.PI / 12;
    r.a = Math.abs(r.raw - q) < .026 ? q : r.raw;
  } else { r.x += x - t.x; r.y += y - t.y; }
  t.x = x; t.y = y;
  redrawLive();
  return true;
}

/* ================= 손가락 ================= */
const touches = new Map(), rejected = new Set();
let g = null, drawId = null, glide = 0, tapAt = null;
const fingerDraws = () => !S.read && (cfg.finger === 'on' || (cfg.finger === 'auto' && !cfg.penSeen));
const isPalm = e => cfg.palm > 0 && Math.max(e.width || 0, e.height || 0) > cfg.palm;

/** 펜이 닿으면 이미 올라온 손바닥 접촉을 모두 버리고, 밀린 화면을 되돌린다 */
function rejectTouches() {
  stopGlide();
  if (drawId !== null) cancel();
  if (g && now() - g.t0 < 900) setCam(g.cam0.x, g.cam0.y, g.cam0.z);
  for (const id of touches.keys()) rejected.add(id);
  touches.clear(); g = null; drawId = null; S.moving = false;
}
function anchor() {
  const t = [...touches.values()].slice(0, 2);
  if (!t.length) return;
  const n = t.length;
  g.a = { x: t.reduce((s, q) => s + q.x, 0) / n, y: t.reduce((s, q) => s + q.y, 0) / n, d: n > 1 ? dist(t[0].x, t[0].y, t[1].x, t[1].y) : 0, cam: { ...S.cam } };
}
function touchDown(e) {
  if (e.isPrimary && touches.size) { touches.clear(); g = null; if (drawId !== null) { cancel(); drawId = null; } } // 끝 신호를 놓친 접촉은 버린다
  if (pen.contact || now() - pen.upAt < 250 || isPalm(e)) return rejected.add(e.pointerId);
  if (radial.isOpen()) { radial.close(); return rejected.add(e.pointerId); }
  stopGlide();
  const [x, y] = pos(e);
  if (drawId !== null) {
    // 쓰는 도중 늦게 닿은 접촉은 손바닥, 거의 동시에 닿았으면 두 손가락 제스처
    if (S.action && (now() - S.action.t0 > 300 || S.action.far > 30)) return rejected.add(e.pointerId);
    cancel(); drawId = null;
  }
  touches.set(e.pointerId, { x, y, x0: x, y0: y });
  if (g && now() - g.t0 > 150) g.late = true;
  if (fingerDraws() && touches.size === 1 && !g) { drawId = e.pointerId; start(e); return; }
  g ??= { t0: now(), max: 0, moved: false, cam0: { ...S.cam }, vx: 0, vy: 0, vt: 0 };
  g.max = Math.max(g.max, touches.size);
  anchor();
}
function touchMove(e) {
  const t = touches.get(e.pointerId);
  if (!t) return;
  if (isPalm(e)) {
    touches.delete(e.pointerId); rejected.add(e.pointerId);
    if (drawId === e.pointerId) { cancel(); drawId = null; }
    else if (g && !touches.size) { setCam(g.cam0.x, g.cam0.y, g.cam0.z); g = null; S.moving = false; redraw(); }
    else if (g) anchor();
    return;
  }
  const [x, y] = pos(e), px = t.x, py = t.y;
  t.x = x; t.y = y;
  if (drawId === e.pointerId) return radial.isOpen() ? radial.move(x, y) : move(e);
  if (!g) return;
  if (!g.moved) {
    if (dist(x, y, t.x0, t.y0) < 9) return;
    g.moved = true; S.moving = true; anchor(); return;
  }
  const l = [...touches.values()].slice(0, 2);
  if (l.length === 1 && now() - pen.hoverAt < 200) return anchor(); // 펜이 떠 있는 동안의 한 점 접촉은 손바닥일 가능성이 높다
  const mx = l.reduce((s, q) => s + q.x, 0) / l.length, my = l.reduce((s, q) => s + q.y, 0) / l.length;
  const { a } = g, z = l.length > 1 && a.d > 10 ? clampZoom(a.cam.z * dist(l[0].x, l[0].y, l[1].x, l[1].y) / a.d) : a.cam.z, k = z / a.cam.z;
  setCam(mx - (a.x - a.cam.x) * k, my - (a.y - a.cam.y) * k, z);
  const dt = Math.max(1, now() - g.vt); g.vt = now();
  g.vx += ((x - px) / dt - g.vx) * .35; g.vy += ((y - py) / dt - g.vy) * .35;
}
function touchUp(e) {
  if (rejected.delete(e.pointerId) || !touches.delete(e.pointerId)) return;
  if (drawId === e.pointerId) {
    drawId = null;
    if (radial.isOpen()) radial.release(...pos(e));
    else e.type === 'pointercancel' ? cancel() : finish(e);
    return;
  }
  if (!g) return;
  if (touches.size) return anchor();
  const q = g, [x, y] = pos(e);
  g = null; S.moving = false; redraw();
  if (e.type === 'pointercancel') return;
  // 펜을 쓰는 중이거나 막 뗀 뒤의 짧은 접촉은 손바닥이다. 실행 취소나 페이지 추가로 받지 않는다
  const writing = now() - Math.max(pen.upAt, pen.hoverAt) < 600;
  if (!q.moved && now() - q.t0 < 400) {
    if (writing) return;
    if (q.max === 1) {
      const w = toWorld(x, y);
      if (tapTape(x, y)) tapAt = null;
      else if (!S.read && inAddStrip(...w)) { addPage(); emit('added'); }
      else if (tapAt && now() - tapAt.t < 320 && dist(x, y, tapAt.x, tapAt.y) < 30) {
        tapAt = null;
        zoomAt(x, y, Math.abs(S.cam.z - fitZoom()) < .02 ? fitZoom() * 2 : fitZoom());
      } else tapAt = { t: now(), x, y };
    } else if (S.read || q.late) return; // 차례로 닿은 여러 점은 탭이 아니라 손바닥이다
    else if (cfg.fingerTaps && q.max === 2) { undo(); emit('toast', '실행 취소'); }
    else if (cfg.fingerTaps && q.max === 3) { redo(); emit('toast', '다시 실행'); }
  } else if (q.max === 1 && now() - q.vt < 60 && Math.hypot(q.vx, q.vy) > .25) startGlide(q.vx, q.vy);
}
function startGlide(vx, vy) {
  let t = now();
  S.moving = true;
  const tick = () => {
    const n = now(), dt = Math.min(40, n - t); t = n;
    const k = Math.exp(-dt / 320); vx *= k; vy *= k;
    setCam(S.cam.x + vx * dt, S.cam.y + vy * dt);
    if (Math.hypot(vx, vy) > .02) glide = requestAnimationFrame(tick); else stopGlide();
  };
  glide = requestAnimationFrame(tick);
}
function stopGlide() { if (glide) { cancelAnimationFrame(glide); glide = 0; S.moving = false; redraw(); } }

/* ================= 마우스 ================= */
let drag = null, space = false;
function onMouse(e) {
  const [x, y] = pos(e);
  if (e.type === 'pointerdown') {
    if (radial.isOpen()) return radial.close();
    if (e.button === 1 || space || S.read) { drag = { x, y, cam: { ...S.cam } }; S.moving = true; }
    else start(e, e.button === 2 ? 'eraser' : null);
  } else if (e.type === 'pointermove') {
    if (drag) setCam(drag.cam.x + x - drag.x, drag.cam.y + y - drag.y);
    else if (radial.isOpen()) radial.move(x, y);
    else if (S.action) move(e); else if (!S.read) hover(e);
  } else if (drag) {
    if (S.read && dist(x, y, drag.x, drag.y) < 5) tapTape(x, y);
    drag = null; S.moving = false; redraw();
  }
  else if (radial.isOpen()) radial.release(x, y);
  else finish(e);
}

/** 닿아 있던 펜과 손가락을 모두 놓은 것으로 친다. 화면을 떠나면 끝 신호가 오지 않을 수 있다 */
export function release() {
  finish(); stopGlide(); radial.close();
  pen.contact = false; btn = null;
  touches.clear(); rejected.clear(); onRuler.clear();
  g = drag = drawId = null; S.moving = false;
}

/* ================= 이벤트 연결 ================= */
export function initInput() {
  const route = e => {
    if (!S.note) return;
    if (e.type === 'pointerdown') {
      rect = live.getBoundingClientRect();
      document.activeElement?.blur?.();
      try { live.setPointerCapture(e.pointerId); } catch { /* 이미 끝난 포인터 */ }
      e.preventDefault();
    }
    if (e.pointerType === 'pen' && !S.read) onPen(e);
    else if (e.pointerType !== 'mouse' && rulerTouch(e)) return;
    else if (e.pointerType === 'mouse') onMouse(e);
    else if (e.type === 'pointerdown') touchDown(e);
    else if (e.type === 'pointermove') touchMove(e);
    else touchUp(e);
  };
  for (const t of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel']) live.addEventListener(t, route);
  // 화면 주사율에 맞춰 묶이지 않은 원본 입력. 지원하면 필기는 이걸로 바로 그린다 (Android Chrome)
  live.addEventListener('pointerrawupdate', e => {
    const a = S.action;
    if (a?.kind !== 'ink' || a.pid !== e.pointerId || radial.isOpen()) return;
    if (e.pointerType === 'pen' && (!(e.buttons & 33 || e.pressure > 0) || (e.buttons & 32 ? 'eraser' : e.buttons & 2 ? cfg.sideButton : null) !== pen.override)) return;
    a.raw = true;
    move(e);
  });
  live.addEventListener('pointerleave', () => { if (!S.action) { S.cursor = null; redrawLive(); } });
  // iPadOS: 손글씨 입력(Scribble)·돋보기·시스템 제스처가 필기를 가로채지 않게 한다
  for (const t of ['touchstart', 'touchmove', 'touchend']) live.addEventListener(t, e => e.preventDefault(), { passive: false });
  for (const t of ['gesturestart', 'gesturechange']) document.addEventListener(t, e => e.preventDefault(), { passive: false });
  document.getElementById('stage').addEventListener('contextmenu', e => e.preventDefault()); // S펜 버튼·길게 누르기
  live.addEventListener('wheel', e => {
    e.preventDefault();
    const [x, y] = pos(e), u = e.deltaMode ? 24 : 1;
    if (e.ctrlKey || e.metaKey) zoomAt(x, y, S.cam.z * Math.exp(-e.deltaY * u * .008));
    else setCam(S.cam.x - (e.shiftKey ? e.deltaY : e.deltaX) * u, S.cam.y - (e.shiftKey ? 0 : e.deltaY) * u);
  }, { passive: false });
  // 쓰는 중 손바닥이 도구 막대를 눌러도 무시
  let block = false, byTouch = false;
  document.addEventListener('pointerdown', e => { byTouch = e.pointerType === 'touch'; block = byTouch && !!S.note && (pen.contact || now() - pen.upAt < 150 || isPalm(e)); }, true);
  document.addEventListener('click', e => { if (block || (byTouch && S.note && pen.contact)) { e.preventDefault(); e.stopPropagation(); block = false; } }, true);
  addEventListener('keydown', e => {
    if (!S.note || document.querySelector('dialog[open]') || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
    const k = e.key.toLowerCase(), mod = e.ctrlKey || e.metaKey;
    if (S.read && (mod ? 'zyxvd' : 'pthel').includes(k)) return;
    const act = mod ? { z: () => e.shiftKey ? redo() : undo(), y: redo, c: () => emit('cmd', 'copy'), x: () => emit('cmd', 'cut'), v: () => emit('cmd', 'paste'), d: () => emit('cmd', 'dup') }[k]
      : { p: () => setTool('pen'), t: () => setTool('tape'), h: () => setTool('hl'), e: () => setTool('eraser'), l: () => setTool('lasso'), delete: () => emit('cmd', 'del'), backspace: () => emit('cmd', 'del'),
        pagedown: () => goPage(Math.min(S.pages.length - 1, currentPage() + 1)), pageup: () => goPage(Math.max(0, currentPage() - 1)),
        escape: () => { radial.close(); cancel(); select(null, []); }, ' ': e.target === document.body ? () => { space = true; } : null }[k];
    if (act) { e.preventDefault(); act(); }
  });
  addEventListener('keyup', e => { if (e.key === ' ') space = false; });
  addEventListener('blur', () => { space = false; });
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
}
