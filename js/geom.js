// 획 데이터는 [x, y, r, x, y, r, ...] 평면 배열이다. r 은 그 지점의 반지름.
export const dist = (ax, ay, bx, by) => Math.hypot(ax - bx, ay - by);

export function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

export function inPoly(x, y, poly) {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function strokeLength(p) {
  let l = 0;
  for (let i = 3; i < p.length; i += 3) l += dist(p[i], p[i + 1], p[i - 3], p[i - 2]);
  return l;
}

export function bounds(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < p.length; i += 3) {
    const r = p[i + 2];
    x0 = Math.min(x0, p[i] - r); y0 = Math.min(y0, p[i + 1] - r);
    x1 = Math.max(x1, p[i] + r); y1 = Math.max(y1, p[i + 1] + r);
  }
  return [x0, y0, x1, y1];
}

function densify(p, step) {
  const out = p.slice(0, 3);
  for (let i = 3; i < p.length; i += 3) {
    const n = Math.max(1, Math.ceil(dist(p[i], p[i + 1], p[i - 3], p[i - 2]) / step));
    for (let k = 1; k <= n; k++) for (let j = 0; j < 3; j++) out.push(p[i - 3 + j] + (p[i + j] - p[i - 3 + j]) * k / n);
  }
  return out;
}

/** 지우개가 (ax,ay)→(bx,by) 로 움직일 때 획에 닿는가 */
export function hitStroke(p, ax, ay, bx, by, rad) {
  const n = Math.max(1, Math.ceil(dist(ax, ay, bx, by) / (rad / 2)));
  for (let k = 0; k <= n; k++) {
    const x = ax + (bx - ax) * k / n, y = ay + (by - ay) * k / n;
    if (p.length === 3 && dist(x, y, p[0], p[1]) < rad + p[2]) return true;
    for (let i = 3; i < p.length; i += 3)
      if (segDist(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) < rad + p[i + 2]) return true;
  }
  return false;
}

/** 부분 지우기: 지워지고 남은 조각들의 점 배열. 지워진 곳이 없으면 null */
export function cutStroke(p, ax, ay, bx, by, rad) {
  const d = densify(p, Math.max(1, rad / 4)), runs = [];
  let run = [];
  for (let i = 0; i < d.length; i += 3) {
    if (segDist(d[i], d[i + 1], ax, ay, bx, by) < rad) { if (run.length) runs.push(run); run = []; }
    else run.push(d[i], d[i + 1], d[i + 2]);
  }
  if (run.length) runs.push(run);
  if (runs.length === 1 && runs[0].length === d.length) return null;
  return runs.filter(r => r.length > 3 || p.length === 3).map(r => r.map(v => Math.round(v * 100) / 100));
}

/** 벅벅 긋기(스크래치 아웃) 판별: 진행축을 따라 여러 번 왕복했는가 */
export function isScratch(p, minSpan = 18) {
  const n = p.length / 3;
  if (n < 12) return false;
  let mx = 0, my = 0;
  for (let i = 0; i < p.length; i += 3) { mx += p[i]; my += p[i + 1]; }
  mx /= n; my /= n;
  let xx = 0, yy = 0, xy = 0;
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] - mx, y = p[i + 1] - my;
    xx += x * x; yy += y * y; xy += x * y;
  }
  const a = Math.atan2(2 * xy, xx - yy) / 2, c = Math.cos(a), s = Math.sin(a);
  const u = [];
  for (let i = 0; i < p.length; i += 3) u.push((p[i] - mx) * c + (p[i + 1] - my) * s);
  const span = Math.max(...u) - Math.min(...u);
  if (span < minSpan) return false;
  // 폭의 35% 이상 되돌아온 경우만 왕복 1회로 친다
  let turns = 0, ext = u[0], dir = 0;
  for (const v of u) {
    if (dir >= 0 && v > ext || dir <= 0 && v < ext) { if (!dir) dir = Math.sign(v - ext); ext = v; }
    else if (Math.abs(v - ext) > span * .35) { turns++; dir = -dir || Math.sign(v - ext); ext = v; }
  }
  return turns >= 5;
}

function rdp(pts, eps) {
  const [a, b] = [pts[0], pts[pts.length - 1]];
  let m = 0, k = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = segDist(...pts[i], ...a, ...b);
    if (d > m) { m = d; k = i; }
  }
  return m > eps ? [...rdp(pts.slice(0, k + 1), eps).slice(0, -1), ...rdp(pts.slice(k), eps)] : [a, b];
}

function fitParabola(pts) {
  // x 를 중심·정규화한 뒤 최소제곱 (3x3 연립방정식)
  const xs = pts.map(p => p[0]), lo = Math.min(...xs), hi = Math.max(...xs), m = (lo + hi) / 2, h = (hi - lo) / 2;
  if (h < 10) return null;
  const S = [0, 0, 0, 0, 0], T = [0, 0, 0];
  for (const [x, y] of pts) {
    const u = (x - m) / h;
    for (let k = 0; k < 5; k++) S[k] += u ** k;
    for (let k = 0; k < 3; k++) T[k] += y * u ** k;
  }
  const M = [[S[0], S[1], S[2], T[0]], [S[1], S[2], S[3], T[1]], [S[2], S[3], S[4], T[2]]];
  for (let c = 0; c < 3; c++) {
    if (Math.abs(M[c][c]) < 1e-9) return null;
    for (let r = 0; r < 3; r++) if (r !== c) {
      const q = M[r][c] / M[c][c];
      for (let k = c; k < 4; k++) M[r][k] -= q * M[c][k];
    }
  }
  const [c0, c1, c2] = M.map((r, i) => r[3] / r[i]);
  const f = x => { const u = (x - m) / h; return c0 + c1 * u + c2 * u * u; };
  return { f, rms: Math.sqrt(pts.reduce((s, [x, y]) => s + (f(x) - y) ** 2, 0) / pts.length) };
}

export function lineVerts(ax, ay, bx, by) {
  // 수평·수직에 가까우면 딱 맞춘다
  const deg = Math.abs(Math.atan2(by - ay, bx - ax) * 180 / Math.PI);
  if (deg < 4 || deg > 176) by = ay;
  else if (Math.abs(deg - 90) < 4) bx = ax;
  return [[ax, ay], [bx, by]];
}

/** 손으로 그린 획 → {kind, verts} 또는 null */
export function recognize(p) {
  const pts = [];
  for (let i = 0; i < p.length; i += 3) pts.push([p[i], p[i + 1]]);
  if (pts.length < 2) return null;
  const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const diag = Math.hypot(x1 - x0, y1 - y0), a = pts[0], b = pts[pts.length - 1];
  if (diag < 15) return null;
  const gap = dist(...a, ...b);

  if (gap > diag * .3) {
    if (Math.max(...pts.map(q => segDist(...q, ...a, ...b))) < gap * .06) return { kind: 'line', verts: lineVerts(...a, ...b) };
    // 손떨림에 흔들리지 않게 띄엄띄엄 뽑은 점으로 x 가 되돌아간 양을 잰다
    let back = 0, last = a;
    for (const q of pts) if (dist(...q, ...last) > diag * .05) {
      if ((q[0] - last[0]) * (b[0] - a[0]) < 0) back += Math.abs(q[0] - last[0]);
      last = q;
    }
    const fit = back < (x1 - x0) * .06 && fitParabola(pts);
    if (fit && fit.rms < diag * .03) {
      const verts = [], n = 60;
      for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; verts.push([x, fit.f(x)]); }
      return { kind: 'parabola', verts };
    }
    return null;
  }

  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let rx = (x1 - x0) / 2, ry = (y1 - y0) / 2;
  if (rx > 4 && ry > 4) {
    const err = pts.reduce((s, [x, y]) => s + Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1), 0) / pts.length;
    if (err < .09) {
      const circle = rx / ry > .83 && rx / ry < 1.2;
      if (circle) rx = ry = (rx + ry) / 2;
      const verts = [];
      for (let i = 0; i <= 96; i++) verts.push([cx + rx * Math.cos(i * Math.PI / 48), cy + ry * Math.sin(i * Math.PI / 48)]);
      return { kind: circle ? 'circle' : 'ellipse', verts };
    }
  }
  // 다각형: 중심에서 가장 먼 점(=꼭짓점)에서 시작하도록 돌린 뒤 단순화
  const far = (o, l) => l.reduce((m, q, i) => dist(...q, ...o) > dist(...l[m], ...o) ? i : m, 0);
  const s = far([cx, cy], pts), ring = [...pts.slice(s), ...pts.slice(0, s)];
  const m = far(ring[0], ring), eps = diag * .08;
  const c = [...rdp(ring.slice(0, m + 1), eps).slice(0, -1), ...rdp([...ring.slice(m), ring[0]], eps).slice(0, -1)];
  const box = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  if (c.length < 3 || c.length > 6) return null;
  if (c.length === 4 && box.every(k => c.some(q => dist(...k, ...q) < diag * .13))) return { kind: 'rect', verts: [...box, box[0]] };
  return { kind: c.length === 3 ? 'triangle' : 'polygon', verts: [...c, c[0]] };
}

/** 꼭짓점 목록 → 일정한 굵기의 획 점 배열 */
export const vertsToPoints = (verts, r) => densify(verts.flatMap(([x, y]) => [x, y, r]), 4);

/** 필기 줄의 기울기(라디안). 가로로 긴 글씨 묶음의 주성분 방향을 쓴다. */
export function slant(strokes) {
  let n = 0, mx = 0, my = 0;
  for (const p of strokes) for (let i = 0; i < p.length; i += 3) { mx += p[i]; my += p[i + 1]; n++; }
  mx /= n; my /= n;
  let xx = 0, yy = 0, xy = 0;
  for (const p of strokes) for (let i = 0; i < p.length; i += 3) { const x = p[i] - mx, y = p[i + 1] - my; xx += x * x; yy += y * y; xy += x * y; }
  const a = Math.atan2(2 * xy, xx - yy) / 2;
  return Math.abs(a) < .7 ? a : 0;
}
export function rotate(p, a, cx, cy) {
  const c = Math.cos(a), s = Math.sin(a), out = p.slice();
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i] - cx, y = p[i + 1] - cy;
    out[i] = cx + x * c - y * s; out[i + 1] = cy + x * s + y * c;
  }
  return out;
}

const GAPS = { dash: [4.2, 3.2], dot: [.01, 2.6] }; // 굵기의 배수: [긋기, 띄우기]
/** 표본점 배열을 파선·점선 토막으로 나눈다. phase 를 이어받으면 나눠 그려도 간격이 이어진다. */
export function dashRuns(s, style, unit, phase = 0) {
  // 터무니없이 길거나 굵은 획(망가진 파일)에서 끝없이 돌지 않도록 간격을 넓힌다
  let fat = 0;
  for (let i = 2; i < s.length; i += 3) fat = Math.max(fat, s[i]);
  const [on, off] = GAPS[style].map(v => v * Math.max(unit, 1, fat / 8, strokeLength(s) / 1e5)), cycle = on + off, runs = [];
  let run = phase < on ? s.slice(0, 3) : null, at = phase;
  for (let i = 3; i < s.length; i += 3) {
    let a = s.slice(i - 3, i);
    const b = s.slice(i, i + 3);
    let left = dist(a[0], a[1], b[0], b[1]);
    while (left > 1e-6) {
      const step = Math.min(left, (at < on ? on : cycle) - at), k = step / left;
      a = [0, 1, 2].map(j => a[j] + (b[j] - a[j]) * k);
      left -= step; at += step;
      if (run) run.push(...a);
      if (run && at >= on - 1e-9) { runs.push(run); run = null; }
      if (at >= cycle - 1e-9) { at = 0; run = a.slice(); }
    }
  }
  if (run) runs.push(run);
  return { runs, phase: at };
}
