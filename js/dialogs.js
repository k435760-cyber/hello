// 대화상자: 확인, 수식, 그래프, 내보내기, 설정, 도움말
import { cfg, setCfg } from './store.js';
import { compile } from './expr.js';
import { drawGraph, PAPERS } from './render.js';

const dlg = document.getElementById('dlg');
export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e && k !== 'list' ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.flat().filter(k => k != null));
  return e;
};
export const icon = id => { const t = document.createElement('template'); t.innerHTML = `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`; return t.content.firstChild; };

/** build(close) → 내용 노드들. close(value) 로 닫으면 그 값이 결과가 된다. */
export function modal(title, build) {
  return new Promise(ok => {
    let result;
    const close = v => { result = v; dlg.close(); };
    dlg.replaceChildren(h('h2', {}, title), ...build(close));
    dlg.onclose = () => { dlg.replaceChildren(); ok(result); };
    dlg.showModal();
  });
}
const foot = (...b) => h('div', { className: 'foot' }, ...b);
const btn = (t, onclick, cls = '') => h('button', { type: 'button', className: 'txt ' + cls, onclick }, t);

export const confirmBox = (title, body, yes) => modal(title, close => [h('p', {}, body), foot(btn('취소', () => close(false)), btn(yes, () => close(true), 'primary'))]);

export const renameBox = title => modal('이름 바꾸기', close => {
  const i = h('input', { type: 'text', value: title, maxLength: 80, 'aria-label': '노트 이름' }), done = () => close(i.value.trim());
  i.style.width = '100%'; i.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) done(); };
  return [i, foot(btn('취소', () => close()), btn('확인', done, 'primary'))];
});

export const historyBox = items => modal('이전 내용', close => [
  items.length ? h('div', { className: 'olds' }, items.map(({ o, canvas, label }) => h('button', { type: 'button', 'aria-label': `${label} 내용 되살리기`, onclick: () => close(o) }, canvas, label)))
    : h('p', {}, '보관된 내용 없음'),
  foot(btn('닫기', () => close()))]);

/* ---------- 수식 ---------- */
let mj;
const loadMathJax = () => mj ??= new Promise((ok, no) => {
  window.MathJax = { startup: { typeset: false }, svg: { fontCache: 'none' }, options: { enableMenu: false, menuOptions: { settings: { assistiveMml: false } } } };
  const s = h('script', { src: 'vendor/mathjax-tex-svg.js' });
  s.onload = () => MathJax.startup.promise.then(ok, no);
  s.onerror = () => { mj = null; s.remove(); no(new Error('수식 엔진을 불러오지 못했습니다')); };
  document.head.append(s);
});
const HOLE = '▢', EX = 10; // 1ex = 페이지 10단위 (본문 필기 크기에 맞춤)
export async function texToSvg(tex) {
  await loadMathJax();
  const box = await MathJax.tex2svgPromise(tex.replaceAll(HOLE, '{\\square}'), { display: true });
  const svg = box.querySelector('svg'), bad = svg.querySelector('[data-mjx-error]');
  if (bad) throw new Error(bad.getAttribute('data-mjx-error'));
  const w = parseFloat(svg.getAttribute('width')) * EX, ht = parseFloat(svg.getAttribute('height')) * EX;
  if (!(w > 0 && ht > 0)) throw new Error('수식을 입력하세요');
  svg.setAttribute('width', w * 4); svg.setAttribute('height', ht * 4); svg.removeAttribute('style'); // 확대해도 선명하도록 크게
  return { svg: new XMLSerializer().serializeToString(svg), w, h: ht };
}
const KEYS = {
  기본: [['a/b', '\\frac{▢}{▢}'], ['√', '\\sqrt{▢}'], ['ⁿ√', '\\sqrt[▢]{▢}'], ['xⁿ', '^{▢}'], ['xₙ', '_{▢}'], ['( )', '\\left(▢\\right)'], ['| |', '\\left|▢\\right|'], ['±', '\\pm '], ['×', '\\times '], ['÷', '\\div '], ['·', '\\cdot '], ['≤', '\\le '], ['≥', '\\ge '], ['≠', '\\ne '], ['≈', '\\approx '], ['∞', '\\infty '], ['π', '\\pi '], ['°', '^{\\circ}']],
  미적분: [['lim', '\\lim_{x \\to ▢} ▢'], ['d/dx', '\\frac{d}{dx} ▢'], ['∂', '\\frac{\\partial ▢}{\\partial ▢}'], ['∫', '\\int ▢ \\, dx'], ['∫ₐᵇ', '\\int_{▢}^{▢} ▢ \\, dx'], ['∬', '\\iint_{▢} ▢ \\, dA'], ['∮', '\\oint '], ['∑', '\\sum_{n=▢}^{▢} ▢'], ['∏', '\\prod_{n=▢}^{▢} ▢'], ['[ ]ₐᵇ', '\\left[ ▢ \\right]_{▢}^{▢}'], ['∇', '\\nabla '], ['f′', "f'(x)"]],
  함수: [['sin', '\\sin '], ['cos', '\\cos '], ['tan', '\\tan '], ['sin⁻¹', '\\sin^{-1} '], ['log', '\\log_{▢} ▢'], ['ln', '\\ln '], ['eˣ', 'e^{▢}'], ['f(x)=', 'f(x) = '], ['구간별', 'f(x) = \\begin{cases} ▢ & (x \\ge 0) \\\\ ▢ & (x < 0) \\end{cases}'], ['f∘g', 'f \\circ g']],
  '벡터·행렬': [['v⃗', '\\vec{▢}'], ['AB⃗', '\\overrightarrow{AB}'], ['AB̅', '\\overline{AB}'], ['2×2', '\\begin{pmatrix} ▢ & ▢ \\\\ ▢ & ▢ \\end{pmatrix}'], ['3×3', '\\begin{pmatrix} ▢ & ▢ & ▢ \\\\ ▢ & ▢ & ▢ \\\\ ▢ & ▢ & ▢ \\end{pmatrix}'], ['det', '\\begin{vmatrix} ▢ & ▢ \\\\ ▢ & ▢ \\end{vmatrix}'], ['‖v‖', '\\lVert ▢ \\rVert'], ['⊥', '\\perp '], ['∥', '\\parallel '], ['∠', '\\angle '], ['△', '\\triangle ']],
  '집합·논리': [['∈', '\\in '], ['∉', '\\notin '], ['⊂', '\\subset '], ['∪', '\\cup '], ['∩', '\\cap '], ['∅', '\\varnothing '], ['ℝ', '\\mathbb{R}'], ['ℤ', '\\mathbb{Z}'], ['ℕ', '\\mathbb{N}'], ['∀', '\\forall '], ['∃', '\\exists '], ['⇒', '\\Rightarrow '], ['⇔', '\\Leftrightarrow '], ['∴', '\\therefore '], ['∵', '\\because '], ['ₙCᵣ', '{}_{▢}\\mathrm{C}_{▢}'], ['ₙPᵣ', '{}_{▢}\\mathrm{P}_{▢}']],
  그리스: ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'theta', 'lambda', 'mu', 'rho', 'sigma', 'phi', 'omega', 'Gamma', 'Delta', 'Theta', 'Sigma', 'Phi', 'Omega'].map((n, i) => ['αβγδεθλμρσφωΓΔΘΣΦΩ'[i], `\\${n} `]),
};
export const formulaBox = (init = '') => modal(init ? '수식 고치기' : '수식', close => {
  const ta = h('textarea', { rows: 3, value: init, placeholder: '예: \\int_0^1 x^2 \\, dx', spellcheck: false, autocapitalize: 'off', autocorrect: 'off', 'aria-label': 'LaTeX 수식' });
  const prev = h('div', { className: 'preview' }), err = h('div', { className: 'err', role: 'status' }), keys = h('div', { className: 'keys' }), tabs = h('div', { className: 'tabs' });
  let good = null, seq = 0;
  const next = () => {
    const from = ta.value.indexOf(HOLE, ta.selectionEnd), i = from < 0 ? ta.value.indexOf(HOLE) : from;
    ta.focus();
    if (i >= 0) ta.setSelectionRange(i, i + 1);
    return i >= 0;
  };
  const update = async () => {
    const n = ++seq, tex = ta.value.trim();
    good = null; ok.disabled = true;
    if (!tex) { prev.replaceChildren(); err.textContent = ''; return; }
    try {
      const r = await texToSvg(tex);
      if (n !== seq) return;
      good = { tex, ...r }; ok.disabled = tex.includes(HOLE);
      err.textContent = ok.disabled ? '빈칸 ▢ 을 채우세요' : '';
      prev.replaceChildren(h('img', { alt: tex, src: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(r.svg), width: Math.round(r.w * 1.3) }));
    } catch (e) { if (n === seq) err.textContent = e.message; }
  };
  const insert = s => {
    const at = ta.selectionStart;
    ta.setRangeText(s, at, ta.selectionEnd, 'end');
    const i = s.indexOf(HOLE);
    ta.focus();
    if (i >= 0) ta.setSelectionRange(at + i, at + i + 1);
    update();
  };
  const show = name => {
    keys.replaceChildren(...KEYS[name].map(([l, s]) => h('button', { type: 'button', onclick: () => insert(s) }, l)));
    [...tabs.children].forEach(b => b.setAttribute('aria-pressed', b.textContent === name));
  };
  tabs.append(...Object.keys(KEYS).map(n => btn(n, () => show(n))));
  show('기본');
  ta.oninput = update;
  ta.onkeydown = e => { if (e.key === 'Tab' && ta.value.includes(HOLE)) { e.preventDefault(); next(); } };
  const ok = btn(init ? '바꾸기' : '넣기', () => good && close(good), 'primary');
  update();
  return [prev, err, ta, tabs, keys, foot(btn('다음 빈칸 ▢', next), btn('취소', () => close()), ok)];
});

/* ---------- 그래프 ---------- */
const FC = ['#1f5fd0', '#d33a2c', '#1a8a5a', '#8a3fc0'];
export const graphBox = init => modal(init ? '그래프 고치기' : '함수 그래프', close => {
  const v = init?.v ?? [-5, 5, -5, 5], err = h('div', { className: 'err', role: 'status' }), cv = h('canvas', { width: 760, height: 760 });
  const rows = FC.map((c, i) => h('input', { type: 'text', value: init?.fs.find(f => f.c === c)?.e ?? (!init && i === 0 ? 'x^2 - 2' : ''), placeholder: ['x^2 - 2', '2sin(x)', '|x| / 2', '√(x+1)'][i], spellcheck: false, autocapitalize: 'off', 'aria-label': `함수 ${i + 1}`, oninput: () => draw() }));
  const lims = v.map((n, i) => h('input', { type: 'text', inputMode: 'text', value: n, 'aria-label': ['x 최소', 'x 최대', 'y 최소', 'y 최대'][i], oninput: () => draw() }));
  let good;
  const constant = s => compile(s)(0); // 범위에 2π 같은 식도 허용
  const draw = () => {
    good = null; ok.disabled = true;
    try {
      const r = lims.map(l => constant(l.value));
      if (!r.every(Number.isFinite) || r[0] >= r[1] || r[2] >= r[3]) throw new Error('최소가 최대보다 작아야 합니다');
      const fs = rows.flatMap((x, i) => x.value.trim() ? [{ e: x.value.trim(), c: FC[i] }] : []);
      fs.forEach((f, i) => { try { compile(f.e); } catch (e) { throw new Error(`${f.e}: ${e.message}`); } });
      good = { fs, v: r }; ok.disabled = false; err.textContent = '';
      const c = cv.getContext('2d'); c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 380, 380);
      drawGraph(c, { x: 0, y: 0, w: 380, h: 380, ...good });
    } catch (e) { err.textContent = e.message; }
  };
  const ok = btn(init ? '바꾸기' : '넣기', () => good && close(good), 'primary');
  draw();
  return [h('div', { className: 'preview' }, cv), err,
    rows.map((r, i) => { const dot = h('i'); dot.style.background = FC[i]; return h('div', { className: 'fx' }, dot, 'y =', r); }),
    h('div', { className: 'range' }, lims[0], '≤ x ≤', lims[1]), h('div', { className: 'range' }, lims[2], '≤ y ≤', lims[3]),
    foot(btn('취소', () => close()), ok)].flat();
});

/* ---------- 내보내기 ---------- */
export const exportBox = () => modal('내보내기', close => [
  h('div', {}, btn('PDF (노트 전체)', () => close('pdf'), 'wide'), btn('PNG (지금 페이지)', () => close('png'), 'wide'), btn('백업 파일', () => close('json'), 'wide')),
  foot(btn('취소', () => close()))]);

/* ---------- 설정 ---------- */
const pick = (label, key, opts, note) => h('label', { className: 'set' }, h('span', {}, label, note && h('small', {}, note)),
  h('select', { onchange: e => setCfg({ [key]: typeof cfg[key] === 'number' ? +e.target.value : e.target.value }) }, ...Object.entries(opts).map(([v, t]) => h('option', { value: v, selected: String(cfg[key]) === v }, t))));
const check = (label, key, note) => h('label', { className: 'set' }, h('span', {}, label, note && h('small', {}, note)), h('input', { type: 'checkbox', checked: cfg[key], onchange: e => setCfg({ [key]: e.target.checked }) }));

function probe() {
  // 이 기기의 펜이 웹에 실제로 어떤 값을 주는지 눈으로 확인하는 패드
  const names = { pointerType: '종류', pressure: '필압', tilt: '기울기', twist: '회전', buttons: '버튼', width: '접촉 크기' }, cells = {};
  const pad = h('div', { className: 'pad' }, '여기에 펜을 대거나 띄우고 버튼을 눌러 보세요');
  const show = e => {
    e.preventDefault();
    const alt = e.altitudeAngle != null ? 90 - e.altitudeAngle * 180 / Math.PI : Math.hypot(e.tiltX, e.tiltY);
    cells.pointerType.textContent = { pen: '펜', touch: '손가락', mouse: '마우스' }[e.pointerType] ?? e.pointerType;
    cells.pressure.textContent = e.pressure.toFixed(2);
    cells.tilt.textContent = Math.round(alt) + '°';
    cells.twist.textContent = Math.round(e.twist || 0) + '°';
    cells.buttons.textContent = e.buttons & 32 ? '지우개' : e.buttons & 2 ? '옆 버튼' : e.buttons ? '접촉' : '떠 있음';
    cells.width.textContent = Math.round(Math.max(e.width || 0, e.height || 0)) + 'px';
  };
  for (const t of ['pointerdown', 'pointermove', 'pointerup']) pad.addEventListener(t, show);
  pad.addEventListener('contextmenu', e => e.preventDefault());
  pad.addEventListener('touchmove', e => e.preventDefault(), { passive: false });
  return [pad, h('div', { className: 'probe' }, ...Object.entries(names).map(([k, n]) => h('div', {}, h('span', {}, n + ' '), cells[k] = h('b', {}, '–'))))];
}
const ACTS = { toggleEraser: '펜 ↔ 지우개', lastTool: '직전 도구로', radial: '빠른 메뉴', undo: '실행 취소', none: '사용 안 함' };

export const settingsBox = ({ onExport, onImport }) => modal('설정', close => [
  h('h3', {}, '손과 손바닥'),
  pick('손가락 필기', 'finger', { auto: '자동', on: '항상 쓰기', off: '이동만' }, '자동: 펜을 쓰면 손가락은 이동만'),
  pick('손바닥 감지', 'palm', { 40: '민감하게', 60: '보통', 90: '둔하게', 0: '크기로 판단 안 함' }),
  check('손가락 탭 제스처', 'fingerTaps', '두 손가락 실행 취소, 세 손가락 다시 실행'),
  h('h3', {}, '펜 제스처'),
  pick('펜촉 더블탭', 'doubleTap', ACTS, '켜면 같은 자리에 찍은 점 두 개가 사라집니다'),
  check('길게 눌러 빠른 메뉴', 'longPress'), check('멈춰서 도형 보정', 'holdShape', '직선·원·타원·삼각형·사각형·포물선'), check('벅벅 그어 지우기', 'scratch'),
  pick('필압', 'pressure', { 0: '없음', 0.5: '약하게', 1: '보통', 1.6: '강하게' }),
  check('저지연 필기 (실험)', 'fastInk', '앱을 다시 열면 적용. 필기가 안 보이면 끄세요'),
  h('h3', {}, 'S펜 버튼'),
  pick('누른 채 쓰기', 'sideButton', { eraser: '지우개', lasso: '올가미', hl: '형광펜' }),
  pick('띄워서 한 번 누르기', 'buttonClick', ACTS),
  h('h3', {}, '펜 입력 확인'), ...probe(),
  h('h3', {}, '종이와 백업'),
  pick('새 노트 종이', 'paper', PAPERS),
  h('div', { className: 'foot' }, btn('제스처', () => close('help')), btn('백업 불러오기', () => { close(); onImport(); }), btn('전체 백업', () => { close(); onExport(); })),
  foot(btn('닫기', () => close(), 'primary'))]).then(r => { if (r === 'help') helpBox(); });

export const helpBox = () => modal('제스처', close => [
  h('h3', {}, '펜 (Apple Pencil · S펜)'),
  h('ul', {}, ...['세게 누르면 굵게, 연필은 눕히면 넓게', '그리다 멈추면 도형으로 보정', '같은 자리를 톡톡: 펜 ↔ 지우개 (설정에서 켜기)', '길게 누르면 빠른 메뉴, 그대로 밀어서 선택', '글씨 위를 벅벅 그으면 삭제', '띄우면 굵기와 지우개 크기 미리보기 (호버 지원 기기)', 'S펜 버튼을 누른 채 쓰면 지우개, 띄워서 한 번 누르면 펜 ↔ 지우개'].map(t => h('li', {}, t))),
  h('h3', {}, '손가락'),
  h('ul', {}, ...['한 손가락 이동, 두 손가락 확대', '두 손가락 탭: 실행 취소', '세 손가락 탭: 다시 실행', '빠르게 두 번 탭: 두 배 확대 ↔ 폭 맞춤'].map(t => h('li', {}, t))),
  h('h3', {}, '웹 앱에서 안 되는 것'),
  h('p', {}, 'Apple Pencil 몸통 더블탭·스퀴즈·배럴롤과 S펜 에어 액션은 iPadOS와 Android가 웹 앱에 전달하지 않습니다. 길게 누르기(빠른 메뉴)나 설정의 펜촉 더블탭으로 대신하세요.'),
  h('h3', {}, '지우개와 삽입물'),
  h('p', {}, '지우개는 필기만 지웁니다. 수식·그래프·사진은 올가미로 눌러 선택한 뒤 삭제하세요.'),
  foot(btn('닫기', () => close(), 'primary'))]);
