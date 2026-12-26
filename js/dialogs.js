// 대화상자: 확인, 수식, 그래프, 내보내기, 설정, 도움말
import { cfg, setCfg } from './store.js';
import { compile } from './expr.js';
import { texToSvg, HOLE } from './tex.js';
import { getKey, setKey, checkKey, MODELS } from './gemini.js';
import { me, signIn, signUp, signOut, withGoogle, sendReset, setPassword } from './cloud.js';
import { drawGraph, drawPaper, PAPERS, PW } from './render.js';

const dlg = document.getElementById('dlg');
export const h = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in e && k !== 'list' ? e[k] = v : e.setAttribute(k, v);
  e.append(...kids.flat().filter(k => k != null && k !== false));
  return e;
};
export const icon = id => { const t = document.createElement('template'); t.innerHTML = `<svg aria-hidden="true"><use href="#i-${id}"/></svg>`; return t.content.firstChild; };

let settle = null; // 지금 열려 있는 창의 마무리
/** build(close) → 내용 노드들. close(value) 로 닫으면 그 값이 결과가 된다. */
export function modal(title, build, cls = '') {
  return new Promise(ok => {
    settle?.(); // 앞 창이 아직 정리되지 않았으면 취소로 끝낸다
    let result;
    const end = settle = () => { if (settle === end) settle = null; dlg.replaceChildren(); ok(result); };
    const close = v => { result = v; dlg.close(); };
    dlg.className = cls;
    dlg.replaceChildren(h('h2', {}, cls.startsWith('full') && h('button', { type: 'button', className: 'ico', 'aria-label': '닫기', onclick: () => close() }, icon('back')), title), ...build(close).filter(Boolean));
    dlg.onclose = () => { if (!dlg.open) settle?.(); };
    if (!dlg.open) dlg.showModal();
    dlg.scrollTop = 0;
  });
}
const foot = (...b) => h('div', { className: 'foot' }, ...b.filter(Boolean));
const btn = (t, onclick, cls = '') => h('button', { type: 'button', className: cls, onclick }, t);

export const confirmBox = (title, body, yes) => modal(title, close => [h('p', {}, body), foot(btn('취소', () => close(false)), btn(yes, () => close(true), 'warn'))]);

const nameInput = (value, label, done) => h('input', { type: 'text', value, maxLength: 80, 'aria-label': label, onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); done(); } } });
export const renameBox = title => modal('이름 바꾸기', close => {
  const done = () => close(i.value.trim()), i = nameInput(title, '노트 이름', done);
  return [i, foot(btn('취소', () => close()), btn('확인', done, 'yes'))];
});

export const FOLDS = ['#f0a020', '#e2512f', '#3a78e0', '#2f9e68', '#8a5bd0', '#7b7f88'];
const swatches = (list, now, set) => {
  const el = h('div', { className: 'pal' }, list.map(c => {
    const b = h('button', { type: 'button', className: 'sw', 'aria-label': '색 ' + c, onclick: () => { set(c); for (const q of el.children) q.setAttribute('aria-pressed', q === b); } }, h('i'));
    b.style.setProperty('--c', c); b.setAttribute('aria-pressed', c === now);
    return b;
  }));
  return el;
};
export const folderBox = (f, n = 0) => modal(f ? '폴더 편집' : '새 폴더', close => {
  let c = f?.c ?? FOLDS[n % FOLDS.length];
  const done = () => { const name = i.value.trim(); if (name) close({ name, c }); else i.focus(); }, i = nameInput(f?.name ?? '', '폴더 이름', done);
  i.placeholder = '폴더 이름';
  const row = swatches(FOLDS, c, v => { c = v; });
  row.style.marginTop = '14px';
  return [i, row, foot(btn('취소', () => close()), btn(f ? '저장' : '만들기', done, 'yes'))];
});
/** 결과: 폴더 id, null(폴더 없음), '+'(새 폴더), undefined(취소) */
export const moveBox = (folders, now) => modal('폴더로 이동', close => {
  const row = (ic, t, v, c) => { const b = h('button', { type: 'button', onclick: () => close(v) }, icon(ic), t); if (c) { b.firstChild.classList.add('dot'); b.style.setProperty('--c', c); } if (v === now) b.setAttribute('aria-current', 'true'); return b; };
  return [h('div', { className: 'pickrow' }, folders.map(f => row('folder', f.name, f.id, f.c)), folders.length ? row('note', '폴더 없음', null) : null, row('plus', '새 폴더', '+')), foot(btn('취소', () => close()))];
});

/** 종이 고르기. 실제 종이를 작게 그려 보여 준다 */
export const papersBox = (title, now) => modal(title, close => [
  h('div', { className: 'papers' }, Object.entries(PAPERS).map(([k, t]) => {
    const c = h('canvas', { width: 190, height: 268 }), x = c.getContext('2d'), z = k === 'review' || k === 'cornell' || k === 'axes' ? 190 / PW : 190 / 420;
    x.scale(z, z); drawPaper(x, k);
    const b = h('button', { type: 'button', onclick: () => close(k) }, c, t);
    b.setAttribute('aria-pressed', k === now);
    return b;
  })), foot(btn('취소', () => close()))], 'wide');

/* ---------- 텍스트 ---------- */
/** "3*4=" 처럼 끝나는 줄이면 답을 돌려준다 */
export function answer(line) {
  const m = /^(.*[^=<>≤≥]\s*)=$/.exec(line);
  if (!m || /[xy]/i.test(m[1].replace(/exp/gi, '')) || !/\d|π|pi/i.test(m[1])) return null;
  try {
    const v = compile(m[1].split('=').at(-1))(0);
    return Number.isFinite(v) ? String(+v.toPrecision(10)) : null;
  } catch { return null; }
}
export const textBox = init => modal(init ? '텍스트 고치기' : '텍스트', close => {
  const ta = h('textarea', { rows: 4, value: init?.s ?? '', placeholder: '계산식 뒤에 = 를 쓰면 답이 나옵니다', 'aria-label': '텍스트' });
  const size = h('div', { className: 'seg' }), SIZES = { 16: '작게', 22: '보통', 32: '크게', 48: '제목' };
  let sz = init?.sz ?? 22;
  const show = () => size.replaceChildren(...Object.entries(SIZES).map(([v, t]) => { const b = btn(t, () => { sz = +v; show(); }); b.setAttribute('aria-pressed', Math.abs(sz - v) < .5); return b; }));
  show();
  // 휴대폰 키보드는 = 도 조합 입력으로 보내므로, 조합이 끝난 뒤에도 확인한다
  const calc = e => {
    if (e.isComposing || /^delete/.test(e.inputType ?? '') || ta.value[ta.selectionStart - 1] !== '=' || !/^(\n|$)/.test(ta.value.slice(ta.selectionStart))) return;
    const at = ta.selectionStart, line = ta.value.slice(ta.value.lastIndexOf('\n', at - 1) + 1, at), a = answer(line);
    if (a) ta.setRangeText(' ' + a, at, at, 'end');
  };
  ta.oninput = calc; ta.addEventListener('compositionend', calc);
  const done = () => { const s = ta.value.replace(/\s+$/, ''); if (s) close({ s, sz }); else ta.focus(); };
  return [ta, size, foot(btn('취소', () => close()), btn(init ? '바꾸기' : '넣기', done, 'yes'))];
});

export const historyBox = items => modal('이전 내용', close => [
  items.length ? h('div', { className: 'olds' }, items.map(({ o, canvas, label }) => h('button', { type: 'button', 'aria-label': `${label} 내용 되살리기`, onclick: () => close(o) }, canvas, label)))
    : h('p', {}, '보관된 내용 없음'),
  foot(btn('닫기', () => close()))], 'wide');

/* ---------- 수식 ---------- */
const KEYS = {
  기본: [['a/b', '\\frac{▢}{▢}'], ['√', '\\sqrt{▢}'], ['ⁿ√', '\\sqrt[▢]{▢}'], ['xⁿ', '^{▢}'], ['xₙ', '_{▢}'], ['( )', '\\left(▢\\right)'], ['| |', '\\left|▢\\right|'], ['±', '\\pm '], ['×', '\\times '], ['÷', '\\div '], ['·', '\\cdot '], ['≤', '\\le '], ['≥', '\\ge '], ['≠', '\\ne '], ['≈', '\\approx '], ['∞', '\\infty '], ['π', '\\pi '], ['°', '^{\\circ}']],
  미적분: [['lim', '\\lim_{x \\to ▢} ▢'], ['d/dx', '\\frac{d}{dx} ▢'], ['∂', '\\frac{\\partial ▢}{\\partial ▢}'], ['∫', '\\int ▢ \\, dx'], ['∫ₐᵇ', '\\int_{▢}^{▢} ▢ \\, dx'], ['∬', '\\iint_{▢} ▢ \\, dA'], ['∮', '\\oint '], ['∑', '\\sum_{n=▢}^{▢} ▢'], ['∏', '\\prod_{n=▢}^{▢} ▢'], ['[ ]ₐᵇ', '\\left[ ▢ \\right]_{▢}^{▢}'], ['∇', '\\nabla '], ['f′', "f'(x)"]],
  함수: [['sin', '\\sin '], ['cos', '\\cos '], ['tan', '\\tan '], ['sin⁻¹', '\\sin^{-1} '], ['log', '\\log_{▢} ▢'], ['ln', '\\ln '], ['eˣ', 'e^{▢}'], ['f(x)=', 'f(x) = '], ['구간별', 'f(x) = \\begin{cases} ▢ & (x \\ge 0) \\\\ ▢ & (x < 0) \\end{cases}'], ['f∘g', 'f \\circ g']],
  '벡터·행렬': [['v⃗', '\\vec{▢}'], ['AB⃗', '\\overrightarrow{AB}'], ['AB̅', '\\overline{AB}'], ['2×2', '\\begin{pmatrix} ▢ & ▢ \\\\ ▢ & ▢ \\end{pmatrix}'], ['3×3', '\\begin{pmatrix} ▢ & ▢ & ▢ \\\\ ▢ & ▢ & ▢ \\\\ ▢ & ▢ & ▢ \\end{pmatrix}'], ['det', '\\begin{vmatrix} ▢ & ▢ \\\\ ▢ & ▢ \\end{vmatrix}'], ['‖v‖', '\\lVert ▢ \\rVert'], ['⊥', '\\perp '], ['∥', '\\parallel '], ['∠', '\\angle '], ['△', '\\triangle ']],
  '집합·논리': [['∈', '\\in '], ['∉', '\\notin '], ['⊂', '\\subset '], ['∪', '\\cup '], ['∩', '\\cap '], ['∅', '\\varnothing '], ['ℝ', '\\mathbb{R}'], ['ℤ', '\\mathbb{Z}'], ['ℕ', '\\mathbb{N}'], ['∀', '\\forall '], ['∃', '\\exists '], ['⇒', '\\Rightarrow '], ['⇔', '\\Leftrightarrow '], ['∴', '\\therefore '], ['∵', '\\because '], ['ₙCᵣ', '{}_{▢}\\mathrm{C}_{▢}'], ['ₙPᵣ', '{}_{▢}\\mathrm{P}_{▢}']],
  그리스: ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'theta', 'lambda', 'mu', 'rho', 'sigma', 'phi', 'omega', 'Gamma', 'Delta', 'Theta', 'Sigma', 'Phi', 'Omega'].map((n, i) => ['αβγδεθλμρσφωΓΔΘΣΦΩ'[i], `\\${n} `]),
};
export const formulaBox = (init = '', edit = !!init) => modal(edit ? '수식 고치기' : '수식', close => {
  const ta = h('textarea', { rows: 3, className: 'tex', value: init, placeholder: '예: \\int_0^1 x^2 \\, dx', spellcheck: false, autocapitalize: 'off', autocorrect: 'off', 'aria-label': 'LaTeX 수식' });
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
  const ok = btn(edit ? '바꾸기' : '넣기', () => good && close(good), 'yes');
  update();
  return [prev, err, ta, tabs, keys, foot(btn('다음 빈칸', next), btn('취소', () => close()), ok)];
}, 'wide');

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
      if ([[r[0], r[1]], [r[2], r[3]]].some(([a, b]) => b - a > 1e12 || b - a < 1e-6 || b - a < Math.max(Math.abs(a), Math.abs(b)) * 1e-9)) throw new Error('범위가 너무 넓거나 좁습니다');
      const fs = rows.flatMap((x, i) => x.value.trim() ? [{ e: x.value.trim(), c: FC[i] }] : []);
      fs.forEach((f, i) => { try { compile(f.e); } catch (e) { throw new Error(`${f.e}: ${e.message}`); } });
      good = { fs, v: r }; ok.disabled = false; err.textContent = '';
      const c = cv.getContext('2d'); c.setTransform(2, 0, 0, 2, 0, 0); c.clearRect(0, 0, 380, 380);
      drawGraph(c, { x: 0, y: 0, w: 380, h: 380, ...good });
    } catch (e) { err.textContent = e.message; }
  };
  const ok = btn(init ? '바꾸기' : '넣기', () => good && close(good), 'yes');
  draw();
  return [h('div', { className: 'preview' }, cv), err,
    rows.map((r, i) => { const dot = h('i'); dot.style.background = FC[i]; return h('div', { className: 'fx' }, dot, 'y =', r); }),
    h('div', { className: 'range' }, lims[0], '≤ x ≤', lims[1]), h('div', { className: 'range' }, lims[2], '≤ y ≤', lims[3]),
    foot(btn('취소', () => close()), ok)].flat();
});

/* ---------- 내보내기 ---------- */
export const exportBox = () => modal('내보내기', close => [
  h('div', { className: 'pickrow' }, [['pdf', 'pdf', 'PDF, 노트 전체'], ['png', 'note', '이미지, 지금 페이지'], ['json', 'copy', '백업 파일']].map(([k, ic, t]) => h('button', { type: 'button', onclick: () => close(k) }, icon(ic), t))),
  foot(btn('취소', () => close()))]);

/* ---------- 제미나이 키 ---------- */
/** 결과: true(저장), false(지움), undefined(취소) */
export const keyBox = () => modal('제미나이 API 키', close => {
  const i = h('input', { type: 'password', autocomplete: 'off', placeholder: getKey() ? '새 키로 바꾸기' : '여기에 붙여넣기', 'aria-label': 'API 키', onkeydown: e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); save(); } } });
  const err = h('div', { className: 'err', role: 'status' }), ok = btn('저장', () => save(), 'yes');
  async function save() {
    const k = i.value.replace(/\s/g, '');
    if (!k) return i.focus();
    ok.disabled = true; err.textContent = '';
    try { await checkKey(k); setKey(k); close(true); } catch (e) { err.textContent = e.message; } finally { ok.disabled = false; }
  }
  return [i, err,
    h('p', { className: 'fine' }, '키는 이 기기에만 저장되고 백업에는 들어가지 않습니다.'),
    h('p', { className: 'fine' }, '질문할 때 고른 범위가 그림으로 Google에 전송됩니다. 무료 키로 보낸 내용은 Google이 서비스 개선에 쓰고 검토자가 볼 수 있으니 개인 정보가 있는 쪽은 보내지 마세요.'),
    foot(getKey() && btn('지우기', () => { setKey(''); close(false); }, 'warn'), btn('취소', () => close()), ok)];
});

/* ---------- 계정 ---------- */
const field = (type, placeholder, autocomplete) => h('input', { type, placeholder, 'aria-label': placeholder, autocomplete, required: true, ...(type === 'email' && { inputMode: 'email', autocapitalize: 'off', spellcheck: false }) });
const LOGIN = { in: ['로그인', '로그인'], up: ['가입', '가입'], reset: ['비밀번호 찾기', '메일 보내기'] };
/** 결과: 로그인했으면 true */
export async function loginBox() {
  for (let r = { mode: 'in', email: '' }; ;) { r = await loginForm(r.mode, r.email); if (!r?.mode) return r; }
}
const loginForm = (mode, email) => modal(LOGIN[mode][0], close => {
  const id = field('email', '이메일', 'username'), pw = field('password', mode === 'up' ? '비밀번호 (8자 이상)' : '비밀번호', mode === 'up' ? 'new-password' : 'current-password');
  const out = h('div', { className: 'err', role: 'status' }), ok = h('button', { type: 'submit', className: 'yes' }, LOGIN[mode][1]);
  id.value = email;
  const say = (t, good) => { out.textContent = t; out.classList.toggle('good', !!good); };
  const run = async fn => { if (ok.disabled) return; ok.disabled = true; say(''); try { await fn(); } catch (e) { console.error(e); say(e.name === 'Error' ? e.message : '하지 못했습니다. 다시 해 보세요.'); } finally { ok.disabled = false; } };
  const done = async () => { if (ok.isConnected) close(true); else await signOut(); }; // 기다리는 사이에 취소했다
  const submit = () => run(async () => {
    const who = id.value.trim();
    if (mode === 'in') { await signIn(who, pw.value); return done(); }
    if (mode === 'reset') { await sendReset(who); return say('가입한 주소라면 메일이 갑니다. 이 브라우저에서 링크를 열어 새 비밀번호를 정하세요.', true); }
    if (pw.value.length < 8) return say('비밀번호는 8자 이상으로 정하세요');
    if (await signUp(who, pw.value)) return done();
    say('확인 메일을 보냈습니다. 메일의 링크를 누른 뒤 여기서 로그인하세요.', true);
  });
  const link = (t, m) => h('button', { type: 'button', className: 'link', onclick: () => close({ mode: m, email: id.value.trim() }) }, t);
  return [h('form', { className: 'login', noValidate: true, onsubmit: e => { e.preventDefault(); if (!id.value.trim()) id.focus(); else if (mode !== 'reset' && !pw.value) pw.focus(); else submit(); } },
    id, mode !== 'reset' && pw, out,
    h('div', { className: 'links' }, mode === 'in' ? [link('가입', 'up'), link('비밀번호 찾기', 'reset')] : link('로그인으로 돌아가기', 'in')),
    mode !== 'reset' && h('button', { type: 'button', className: 'wide', onclick: () => run(withGoogle) }, 'Google로 계속하기'),
    mode !== 'reset' && h('p', { className: 'fine' }, '로그인하면 이 기기의 노트가 계정에 저장되고, 다른 기기에서 로그인하면 그대로 나옵니다. 다른 사용자는 볼 수 없고 서버 관리자는 볼 수 있습니다.'),
    foot(btn('취소', () => close()), ok))];
});
export const passwordBox = () => modal('새 비밀번호', close => {
  const pw = field('password', '새 비밀번호 (8자 이상)', 'new-password'), out = h('div', { className: 'err', role: 'status' }), ok = h('button', { type: 'submit', className: 'yes' }, '바꾸기');
  return [h('form', { className: 'login', noValidate: true, onsubmit: async e => {
    e.preventDefault();
    if (pw.value.length < 8) { out.textContent = '비밀번호는 8자 이상으로 정하세요'; return; }
    ok.disabled = true; out.textContent = '';
    try { await setPassword(pw.value); close(true); } catch (q) { out.textContent = q.name === 'Error' ? q.message : '바꾸지 못했습니다'; } finally { ok.disabled = false; }
  } }, pw, out, foot(btn('취소', () => close()), ok))];
});
/** 결과: 'sync', 'pw', 'out', undefined. words() → 지금 상태를 나타내는 말, watch(fn) → 바뀔 때마다 부르고 그만두는 함수를 돌려준다 */
export async function accountBox(words, apart, watch) {
  const val = h('small', {}, words()), stop = watch(() => { val.textContent = words(); });
  try {
    return await modal('계정', close => [
      h('div', { className: 'group' }, h('div', { className: 'set' }, h('span', {}, me().email, val))),
      h('div', { className: 'group gap' }, row('지금 동기화', () => close('sync')), row('비밀번호 바꾸기', () => close('pw')), row('로그아웃', () => close('out'))),
      h('p', { className: 'fine pad16' }, '노트와 폴더가 계정에 저장됩니다. 설정, 제미나이 키, 이전 내용은 이 기기에만 있습니다.'),
      apart > 0 && h('p', { className: 'fine pad16' }, `이 기기에는 다른 계정에 올린 노트가 ${apart}개 있습니다. 지금 계정에는 올리지 않습니다.`),
    ], 'full');
  } finally { stop(); }
}
/** 결과: 'keep', 'wipe', undefined */
export const logoutBox = () => modal('로그아웃', close => [
  h('p', {}, '이 기기에 있는 노트는 어떻게 할까요?'),
  h('div', { className: 'group choice' }, row('남겨 두기', () => close('keep'), '로그아웃해도 이 기기에서 계속 볼 수 있습니다'), row('이 기기에서 지우기', () => close('wipe'), '계정에 올라간 노트만 지웁니다. 다시 로그인하면 돌아옵니다')),
  foot(btn('취소', () => close()))]);

/* ---------- 설정 ---------- */
const group = (title, ...rows) => [h('h3', {}, title), h('div', { className: 'group' }, ...rows)];
const label = (t, note) => h('span', {}, t, note && h('small', {}, note));
const pick = (t, key, opts, note) => h('label', { className: 'set' }, label(t, note),
  h('select', { onchange: e => setCfg({ [key]: typeof cfg[key] === 'number' ? +e.target.value : e.target.value }) }, ...Object.entries(opts).map(([v, t]) => h('option', { value: v, selected: String(cfg[key]) === v }, t))));
const check = (t, key, note) => h('label', { className: 'set' }, label(t, note), h('input', { type: 'checkbox', role: 'switch', checked: cfg[key], onchange: e => setCfg({ [key]: e.target.checked }) }));
const row = (t, onclick, note, val) => h('button', { type: 'button', className: 'set', onclick }, label(t, note), val && h('span', { className: 'val' }, val));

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

export async function settingsBox(on) {
  const go = await modal('설정', close => [
    ...group('계정', row(me()?.email || '로그인', () => close('account'), me() ? on.state() : '노트를 계정에 저장하고 다른 기기에서도 보기')),
    ...group('화면', pick('도구 막대', 'barPos', { auto: '자동', bottom: '아래', top: '위' }), row('새 노트 종이', () => close('paper'), null, PAPERS[cfg.paper])),
    ...group('손과 손바닥',
      pick('손가락 필기', 'finger', { auto: '자동', on: '항상 쓰기', off: '이동만' }, '자동: 펜을 쓰면 손가락은 이동만'),
      pick('손바닥 감지', 'palm', { 40: '민감하게', 60: '보통', 90: '둔하게', 0: '끄기' }),
      check('손가락 탭 제스처', 'fingerTaps', '두 손가락 실행 취소, 세 손가락 다시 실행')),
    ...group('펜',
      pick('필압', 'pressure', { 0: '없음', 0.5: '약하게', 1: '보통', 1.6: '강하게' }),
      check('길게 눌러 빠른 메뉴', 'longPress'), check('멈춰서 도형 보정', 'holdShape', '직선, 원, 타원, 삼각형, 사각형, 포물선'), check('벅벅 그어 지우기', 'scratch'),
      pick('펜촉 더블탭', 'doubleTap', ACTS, '켜면 같은 자리에 찍은 점 두 개가 사라집니다'),
      check('저지연 필기 (실험)', 'fastInk', '앱을 다시 열면 적용. 필기가 안 보이면 끄세요')),
    ...group('S펜 버튼', pick('누른 채 쓰기', 'sideButton', { eraser: '지우개', lasso: '올가미', hl: '형광펜' }), pick('띄워서 한 번 누르기', 'buttonClick', ACTS)),
    ...group('펜 입력 확인', ...probe()),
    ...group('제미나이', row('API 키', () => close('key'), null, getKey() ? '저장됨' : '없음'), pick('답변', 'gemini', MODELS, '자세하게가 늦으면 빠르게로 바꿔 답합니다')),
    ...group('백업과 도움말', row('전체 백업', () => { close(); on.onExport(); }), row('백업 불러오기', () => { close(); on.onImport(); }), row('제스처 안내', () => close('help'))),
  ], 'full');
  if (go === 'paper') { const p = await papersBox('새 노트 종이', cfg.paper); if (p) setCfg({ paper: p }); return settingsBox(on); }
  if (go === 'account') { await on.account(); return settingsBox(on); }
  if (go === 'key') { await keyBox(); return settingsBox(on); }
  if (go === 'help') { await helpBox(); return settingsBox(on); }
}

const pairs = o => h('div', { className: 'help' }, h('dl', {}, Object.entries(o).flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])));
export const helpBox = () => modal('제스처 안내', () => [
  ...group('펜 (Apple Pencil, S펜)', pairs({ 세게: '굵어짐. 연필은 눕히면 넓어짐', '그리다 멈추기': '도형으로 보정', '길게 누르기': '빠른 메뉴. 그대로 밀어서 선택', '벅벅 긋기': '아래 글씨 삭제', 띄우기: '굵기와 지우개 크기 미리보기 (호버 지원 기기)', 'S펜 버튼 누른 채': '지우개', '띄워서 버튼 한 번': '펜과 지우개 전환' })),
  ...group('손가락', pairs({ '한 손가락': '이동', '두 손가락': '확대, 이동', '두 손가락 탭': '실행 취소', '세 손가락 탭': '다시 실행', '빠르게 두 번 탭': '두 배 확대, 폭 맞춤' })),
  ...group('테이프와 자', pairs({ '테이프 누르기': '떼기, 다시 붙이기', '자 한 손가락': '옮기기', '자 두 손가락': '돌리기', '자 옆에 긋기': '모서리를 따라 반듯하게' })),
  ...group('삽입한 것 지우기', h('div', { className: 'help' }, h('p', {}, '지우개는 필기만 지웁니다. 텍스트, 수식, 그래프, 사진은 올가미로 선택해 삭제하세요.'))),
  ...group('웹 앱에서 안 되는 것', h('div', { className: 'help' }, h('p', {}, 'Apple Pencil 몸통 더블탭, 스퀴즈, 배럴롤과 S펜 에어 액션은 iPadOS와 Android가 웹 앱에 전달하지 않습니다.'))),
], 'full');
