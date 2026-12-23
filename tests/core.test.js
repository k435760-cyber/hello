import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../js/expr.js';
import { recognize, cutStroke, isScratch, vertsToPoints, slant, rotate, dashRuns, strokeLength } from '../js/geom.js';
import { parseBackup } from '../js/export.js';

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} != ${b}`);
test('수식 파서', () => {
  const at = (e, x) => compile(e)(x);
  near(at('y = 2x^2 - 3x + 1', 2), 3);
  near(at('-x^2', 3), -9);
  near(at('2^-x', 1), .5);
  near(at('2^3^2', 0), 512);
  near(at('sin 2x', .7), Math.sin(1.4));
  near(at('sin^2 x + cos^2 x', 1.3), 1);
  near(at('sin(x)cos(x)', 1), Math.sin(1) * Math.cos(1));
  near(at('x sin x', 2), 2 * Math.sin(2));
  near(at('2|x-3|+1', 1), 5);
  near(at('|x|(x+1)', -2), -2);
  near(at('f(x)=e^x/√(x+3)', 1), Math.E / 2);
  near(at('2πx', 1), 2 * Math.PI);
  near(at('log(100)+ln(e)', 0), 3);
  for (const bad of ['', '2+', '(x', 'x)', 'q', '|x', '*x']) assert.throws(() => compile(bad), undefined, bad);
});

const noisy = (v, a = 1.5) => vertsToPoints(v, 1).map((q, i) => i % 3 === 2 ? q : q + Math.sin(i * 7.3) * a);
test('도형 인식', () => {
  const kind = v => recognize(noisy(v))?.kind;
  assert.equal(kind([[0, 0], [200, 60]]), 'line');
  assert.equal(kind([[0, 0], [180, 4], [178, 120], [2, 118], [0, 6]]), 'rect');
  assert.equal(kind([[90, 0], [180, 150], [0, 150], [88, 4]]), 'triangle');
  const ring = (rx, ry) => Array.from({ length: 41 }, (_, i) => [200 + rx * Math.cos(i * Math.PI / 20), 200 + ry * Math.sin(i * Math.PI / 20)]);
  assert.equal(kind(ring(80, 77)), 'circle');
  assert.equal(kind(ring(120, 60)), 'ellipse');
  assert.equal(kind(Array.from({ length: 41 }, (_, i) => [i * 5, (i - 20) ** 2 * .4])), 'parabola');
  assert.equal(recognize(noisy([[0, 0], [50, 90], [100, 0], [150, 90], [200, 0]])), null);
});
test('부분 지우개는 획을 둘로 나눈다', () => {
  const r = cutStroke([0, 0, 1, 100, 0, 1], 50, -10, 50, 10, 5);
  assert.equal(r.length, 2);
  assert.ok(r[0].at(-3) <= 45 && r[1][0] >= 55);
});
test('부분 지우개가 스치기만 하면 그대로 둔다', () => {
  assert.equal(cutStroke([0, 0, 1, 100, 0, 1], 0, 8, 100, 8, 5), null);
  assert.deepEqual(cutStroke([0, 0, 1], -5, 0, 5, 0, 5), []);
});
test('벅벅 긋기', () => {
  const zig = Array.from({ length: 9 }, (_, i) => [i % 2 * 60, i * 3]);
  assert.ok(isScratch(noisy(zig, .5)));
  assert.ok(!isScratch(noisy([[0, 0], [60, 10], [0, 20], [60, 30]], .5)));
  assert.ok(!isScratch(noisy([[0, 0], [100, 0]], .5)));
});
test('손상된 백업 거부', () => {
  assert.throws(() => parseBackup('{}'));
  assert.throws(() => parseBackup('nope'));
  assert.throws(() => parseBackup(JSON.stringify({ app: 'monun', notes: [{ title: 'a', pages: [{ paper: 'grid', objs: [{ t: 's', c: 'x', p: [1, null, 2] }] }] }] })));
});
test('반듯하게: 기운 줄을 수평으로', () => {
  const line = Array.from({ length: 8 }, (_, i) => vertsToPoints([[i * 30, i * 6], [i * 30 + 12, i * 6 + 14]], 1));
  const a = slant(line), after = line.map(p => rotate(p, -a, 100, 20));
  assert.ok(a > .12 && a < .3);
  assert.ok(Math.abs(slant(after)) < 1e-6);
});
test('파선은 나눠 그려도 한 번에 그린 것과 같다', () => {
  const s = vertsToPoints([[0, 0], [100, 0]], 1), whole = dashRuns(s, 'dash', 2);
  const len = r => r.reduce((t, q) => t + strokeLength(q), 0);
  const cut = 13 * 3, a = dashRuns(s.slice(0, cut), 'dash', 2), b = dashRuns(s.slice(cut - 3), 'dash', 2, a.phase);
  assert.ok(Math.abs(len(whole.runs) - len(a.runs) - len(b.runs)) < 1e-6);
  assert.ok(len(whole.runs) > 45 && len(whole.runs) < 70);
});
