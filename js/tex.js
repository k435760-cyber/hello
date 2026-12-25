// LaTeX → SVG
let mj;
const loadMathJax = () => mj ??= new Promise((ok, no) => {
  window.MathJax = { startup: { typeset: false }, svg: { fontCache: 'none' }, options: { enableMenu: false, menuOptions: { settings: { assistiveMml: false } } } };
  const s = document.createElement('script');
  s.src = 'vendor/mathjax-tex-svg.js';
  s.onload = () => MathJax.startup.promise.then(ok, no);
  s.onerror = () => { mj = null; s.remove(); no(new Error('수식 엔진을 불러오지 못했습니다')); };
  document.head.append(s);
});
export const HOLE = '▢';
const EX = 10; // 1ex = 페이지 10단위 (본문 필기 크기에 맞춤)

/** 크기는 ex 단위, low 는 기준선 아래로 내려가는 길이 */
async function convert(tex, display) {
  await loadMathJax();
  const box = await MathJax.tex2svgPromise(tex.replaceAll(HOLE, '{\\square}'), { display });
  const svg = box.querySelector('svg'), bad = svg.querySelector('[data-mjx-error]');
  if (bad) throw new Error(bad.getAttribute('data-mjx-error'));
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
    done.get(k).catch(() => {});
  }
  return done.get(k);
}
