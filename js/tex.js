// LaTeX → SVG
let mj;
const loadMathJax = () => mj ??= new Promise((ok, no) => {
  // 다른 파일을 불러오거나(require) 링크·동작을 넣는 확장은 쓰지 않는다
  window.MathJax = { startup: { typeset: false }, tex: { packages: { '[-]': ['require', 'html', 'action', 'configmacros'] } }, svg: { fontCache: 'none' }, options: { enableMenu: false, menuOptions: { settings: { assistiveMml: false } } } };
  const s = document.createElement('script');
  s.src = 'vendor/mathjax-tex-svg.js';
  s.onload = () => MathJax.startup.promise.then(ok, no);
  s.onerror = () => { mj = null; s.remove(); no(new Error('수식 엔진을 불러오지 못했습니다')); };
  document.head.append(s);
});
export const HOLE = '▢';
const EX = 10; // 1ex = 페이지 10단위 (본문 필기 크기에 맞춤)

const WHY = [[/(open|close) brace/i, '중괄호 { } 의 짝이 맞지 않습니다'], [/\\left|\\right/, '\\left 와 \\right 의 짝이 맞지 않습니다'], [/\\end|\\begin/, '\\begin 과 \\end 의 짝이 맞지 않습니다'],
  [/Double (exponent|subscript)/i, '^ 나 _ 가 이어졌습니다. { } 로 묶으세요'], [/Missing argument|Argument/i, '명령 뒤에 들어갈 값이 없습니다'], [/Misplaced &/i, '& 는 \\begin 과 \\end 사이에서만 쓸 수 있습니다'], [/maximum/i, '식이 너무 복잡합니다']];
/** 식 안에서 정의한 명령과 번호를 지운다. 남겨 두면 다음 식의 모양이 바뀐다 */
function fresh() {
  MathJax.texReset();
  const { handlers } = MathJax.startup.document.inputJax[0].parseOptions;
  for (const n of ['new-Command', 'new-Delimiter', 'new-Environment']) handlers.retrieve(n)?.map.clear();
}
/** 크기는 ex 단위, low 는 기준선 아래로 내려가는 길이 */
async function convert(tex, display) {
  await loadMathJax();
  fresh();
  const box = await MathJax.tex2svgPromise(tex.replaceAll(HOLE, '{\\square}'), { display });
  const svg = box.querySelector('svg'), bad = svg.querySelector('[data-mjx-error]');
  if (bad) { const m = bad.getAttribute('data-mjx-error'); throw new Error(WHY.find(([re]) => re.test(m))?.[1] ?? '읽을 수 없는 식입니다'); }
  const w = parseFloat(svg.getAttribute('width')), h = parseFloat(svg.getAttribute('height')), low = -parseFloat(svg.style.verticalAlign) || 0;
  if (!(w > 0 && h > 0)) throw new Error('수식을 입력하세요');
  svg.removeAttribute('style');
  return { svg, w, h, low };
}
export async function texToSvg(tex) {
  const { svg, w, h } = await convert(tex, true);
  svg.setAttribute('width', w * EX * 4); svg.setAttribute('height', h * EX * 4); // 확대해도 선명하도록 크게
  return { svg: new XMLSerializer().serializeToString(svg), w: w * EX, h: h * EX };
}
const done = new Map();
/** 글 속에 넣을 수식. 답을 받는 동안 같은 식을 여러 번 그리므로 기억해 둔다 */
export function mathOf(tex, display) {
  const k = (display ? 'd' : 'i') + tex;
  if (!done.has(k)) {
    if (done.size > 400) done.clear();
    done.set(k, convert(tex, display).then(r => ({ ...r, svg: new XMLSerializer().serializeToString(r.svg) })));
    done.get(k).catch(() => done.delete(k)); // 엔진을 못 불러온 것일 수 있으니 실패는 기억하지 않는다
  }
  return done.get(k);
}
