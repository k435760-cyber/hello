import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../js/expr.js';
import { recognize, cutStroke, isScratch, vertsToPoints, slant, rotate, dashRuns, strokeLength } from '../js/geom.js';
import { parseBackup } from '../js/export.js';
import { parse, inline, whole, cleanTex, paginate } from '../js/answer.js';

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
test('답의 수식과 목록 읽기', () => {
  const b = parse('## **풀이**\n먼저 $x^2=4$ 이므로 **$x=\\pm 2$** 입니다.\n\n$$\n\\int_0^1 x\\,dx\n$$\n1. 하나\n   - 둘 \\(a\\)\n---\n끝');
  assert.deepEqual(b.map(q => q.k), ['h', 'p', 'm', 'li', 'li', 'p']);
  assert.deepEqual(b[1].kids, [{ s: '먼저 ' }, { tex: 'x^2=4' }, { s: ' 이므로 ' }, { b: [{ tex: 'x=\\pm 2' }] }, { s: ' 입니다.' }]);
  assert.equal(b[2].tex, '\\int_0^1 x\\,dx');
  assert.deepEqual([b[3].mark, b[3].in, b[4].mark, b[4].in, b[4].kids[1].tex], ['1.', 0, '•', 1, 'a']);
  assert.deepEqual(inline('값은 5\\$ 와 a*b*c'), [{ s: '값은 5$ 와 a*b*c' }]);
});
test('받는 중인 수식은 닫힐 때까지 감춘다', () => {
  assert.equal(whole('답은 $x^2'), '답은 ');
  assert.equal(whole('답은 $x^2$ 와 '), '답은 $x^2$ 와 ');
  assert.equal(whole('식\n$$\n\\frac{1'), '식\n');
  assert.equal(whole('식\n$$a$$\n그리고 $b'), '식\n$$a$$\n그리고 ');
  assert.equal(whole('식 \\[ a'), '식 ');
});
test('모델이 준 LaTeX 다듬기', () => {
  assert.equal(cleanTex('```latex\nx^2\n```'), 'x^2');
  assert.equal(cleanTex('$$\\frac{1}{2}$$'), '\\frac{1}{2}');
  assert.equal(cleanTex('a &= b \\\\ &= c'), '\\begin{aligned}a &= b \\\\ &= c\\end{aligned}');
  assert.equal(cleanTex('없음.'), '');
});
test('답을 쪽마다 나누기', () => {
  const p = paginate([0, 400, 800, 1200].map(y => ({ t: 'x', x: 0, y, w: 10, h: 380 })));
  assert.deepEqual(p.map(l => l.map(o => o.y)), [[55, 455], [55, 455]]);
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
