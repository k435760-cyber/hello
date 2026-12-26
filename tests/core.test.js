import test from 'node:test';
import assert from 'node:assert/strict';
import { compile } from '../js/expr.js';
import { recognize, cutStroke, isScratch, vertsToPoints, slant, rotate, dashRuns, strokeLength } from '../js/geom.js';
import { readBackup, parseBackup } from '../js/export.js';
import { mergeMeta, mergeOrder, mergeFolders, tidyRow, tidyFolders } from '../js/merge.js';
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

test('백업: 모든 종류가 그대로 돌아오고 모르는 값은 버린다', () => {
  const at = { x: 1, y: 2, w: 30, h: 40 };
  const objs = [
    { t: 's', k: 'nib', c: '#1a1a1a', p: [1, 2, 1, 3, 4, 1], d: 'dash', u: 2.4, sharp: true }, { t: 's', k: 'tape', c: '#ffd9a0', p: [1, 2, 9, 3, 4, 9], open: true },
    { t: 'f', tex: 'x', svg: '<svg/>', c: '#d33a2c', ...at }, { t: 'x', s: '가', ln: ['가'], sz: 20, c: '#1a1a1a', ...at },
    { t: 'g', v: [-5, 5, -5, 5], fs: [{ e: 'x^2', c: '#1f5fd0' }], ...at }, { t: 'i', src: 'data:image/png;base64,AA', lock: true, ...at }];
  const pack = (o, more) => JSON.stringify({ app: 'monun', notes: [{ title: 'a', fav: true, folder: '수학', updated: 5, pages: [{ paper: 'grid', objs: o, mark: true }], ...more }] });
  assert.deepEqual(parseBackup(pack(objs)), [{ title: 'a', fav: true, folder: '수학', updated: 5, pages: [{ paper: 'grid', objs, mark: true }] }]);
  const [n] = parseBackup(pack([{ t: 'f', k: 'tape', tex: 'x', svg: '<svg/>', c: '"><script>', evil: 1, ...at }], { evil: 1, title: 'ㄱ'.repeat(500) }));
  assert.deepEqual(n.pages[0].objs, [{ t: 'f', tex: 'x', svg: '<svg/>', c: '#1a1a1a', ...at }]);
  assert.ok(n.title.length === 80 && !('evil' in n));
});
test('백업: 큰 파일을 나눠 읽어도 결과가 같고, 잘린 파일은 거절한다', async () => {
  const notes = [0, 1, 2].map(i => ({ title: `"${i}" \\ {[ 끝\\`, pages: [{ paper: 'blank', objs: [{ t: 's', k: 'ball', c: '#1a1a1a', p: [i, 1, 1] }] }] }));
  const text = JSON.stringify({ app: 'monun', version: 1, notes }), read = async (s, chunk) => { const out = []; for await (const n of readBackup(new Blob([s]), 0, chunk)) out.push(n); return out; };
  for (const chunk of [1, 5, 64, 1e6]) assert.deepEqual(await read(text, chunk), notes);
  await assert.rejects(read(text.slice(0, -40), 64));
  await assert.rejects(read('{"app":"other","notes":[{}]}', 64));
});
test('백업: 종이에서 터무니없이 벗어난 것은 버린다', () => {
  const o = p => ({ t: 's', k: 'ball', c: '#1a1a1a', p }), objs = [o([1, 1, 1]), o([1e9, 1, 1]), o([1, 1, 1e6]), { t: 'g', v: [-5, 5, -5, 5], fs: [], x: 0, y: 0, w: 1e10, h: 3 }];
  assert.deepEqual(parseBackup(JSON.stringify({ app: 'monun', notes: [{ title: 'a', pages: [{ paper: 'grid', objs }] }] }))[0].pages[0].objs, [objs[0]]);
});
test('망가진 값에도 끝없이 돌지 않는다', () => {
  const t = performance.now();
  assert.ok(dashRuns([0, 0, 1, 1e11, 0, 1], 'dash', 1).runs.length < 1e5);
  inline('**조건 ' + '$a_1$, '.repeat(60));
  assert.throws(() => compile('('.repeat(600)));
  assert.ok(performance.now() - t < 1000);
});

test('동기화: 쪽 순서 합치기', () => {
  const m = (b, x, y) => mergeOrder([...b], [...x], [...y]).join('');
  assert.equal(m('abc', 'abc', 'cab'), 'cab');
  assert.equal(m('abc', 'cba', 'abc'), 'cba');
  assert.equal(m('abc', 'axbc', 'abcy'), 'axbcy');
  assert.equal(m('ab', 'xab', 'ba'), 'xba');
  assert.equal(m('', 'pq', 'ab'), 'pqab');
});
test('동기화: 노트 정보는 바꾼 쪽을, 둘 다 바꿨으면 나중 것을 쓴다', () => {
  const n = (title, updated, more) => ({ title, fav: false, folder: null, trash: null, updated, ...more }), base = n('원래', 1);
  assert.equal(mergeMeta(base, n('나', 2), n('원래', 9)).title, '나');
  assert.equal(mergeMeta(base, n('나', 2), n('서버', 9)).title, '서버');
  assert.equal(mergeMeta(base, n('나', 9), n('서버', 2)).title, '나');
  assert.equal(mergeMeta(base, n('원래', 2, { fav: true }), n('서버', 9)).fav, true);
  // 한쪽이 버리고 다른 쪽이 썼으면 되살린다
  assert.equal(mergeMeta(base, n('원래', 2, { trash: 5 }), n('원래', 9), { theirs: true }).trash, null);
  assert.equal(mergeMeta(base, n('원래', 2, { trash: 5 }), n('원래', 9), { mine: true }).trash, 5);
  assert.equal(mergeMeta(base, n('원래', 9), n('원래', 2, { trash: 5 }), { mine: true }).trash, null);
});
test('동기화: 폴더 합치기', () => {
  const f = (id, name = id) => ({ id, name, c: '#f0a020' }), ids = r => r.list.map(q => q.id + ':' + q.name).join(' ');
  assert.equal(ids(mergeFolders([f('a'), f('b')], [f('a')], [f('a'), f('b'), f('c')])), 'a:a c:c'); // 여기서 b 를 지웠다
  assert.equal(ids(mergeFolders([f('a'), f('b')], [f('a'), f('b')], [f('a')])), 'a:a'); // 저기서 b 를 지웠다
  assert.equal(ids(mergeFolders([f('a')], [f('a', '새 이름')], [f('a')])), 'a:새 이름');
  const r = mergeFolders([], [f('x', '수학'), f('y', '물리')], [f('z', '수학')]);
  assert.equal(ids(r), 'z:수학 y:물리'); assert.deepEqual([...r.moved], [['x', 'z']]);
});
test('동기화: 서버에서 온 이상한 값', () => {
  assert.equal(tidyRow({ ver: 1, meta: {}, pages: {} }), null);
  assert.equal(tidyRow({ ver: 1, meta: {}, pages: { '../a': 'f' } }), null);
  assert.equal(tidyRow({ ver: 1, meta: {}, pages: { a: '../f' } }), null);
  const r = tidyRow({ ver: 3, meta: { title: 7, folder: 'a|b', trash: 'x', order: ['q', '__proto__', 'b', 'b', 4] }, pages: { a: 'f1', b: 'f2' } });
  assert.deepEqual(r.meta, { title: '제목 없음', fav: false, folder: null, trash: null, updated: 0, order: ['b', 'a'] });
  assert.deepEqual(tidyFolders([null, { id: 'a b' }, { id: 'a', name: 3, c: 'red;' }]), [{ id: 'a', name: '폴더', c: '#7b7f88' }]);
});
