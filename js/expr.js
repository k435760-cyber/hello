// 함수식 파서: "y = 2sin(x)^2 + |x|/3" → (x) => number. eval 을 쓰지 않는다.
const FN = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan,
  sec: x => 1 / Math.cos(x), csc: x => 1 / Math.sin(x), cot: x => 1 / Math.tan(x),
  arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan,
  asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh,
  sqrt: Math.sqrt, cbrt: Math.cbrt, abs: Math.abs, exp: Math.exp,
  ln: Math.log, log: Math.log10, log2: Math.log2,
  floor: Math.floor, ceil: Math.ceil, round: Math.round, sign: Math.sign,
};
const CONST = { pi: Math.PI, e: Math.E };
const NAMES = [...Object.keys(FN), ...Object.keys(CONST), 'x'].sort((a, b) => b.length - a.length);

function tokenize(src) {
  if (src.length > 500) throw new Error('식이 너무 깁니다');
  const s = src.toLowerCase()
    .replace(/^\s*(y|[a-z]\s*\(\s*x\s*\))\s*=/, '')
    .replace(/[−–]/g, '-').replace(/[×·∙]/g, '*').replace(/÷/g, '/')
    .replace(/π/g, ' pi ').replace(/√/g, ' sqrt ').replace(/∛/g, ' cbrt ')
    .replace(/²/g, '^2').replace(/³/g, '^3').replace(/\*\*/g, '^');
  const out = [];
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue; }
    const num = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
    if (num) { out.push({ t: 'num', v: +num[0] }); i += num[0].length; continue; }
    if ('+-*/^()|'.includes(s[i])) { out.push({ t: s[i] }); i++; continue; }
    const name = NAMES.find(n => s.startsWith(n, i));
    if (!name) throw new Error(`알 수 없는 문자: ${s[i]}`);
    out.push(name in FN ? { t: 'fn', f: FN[name] } : name === 'x' ? { t: 'x' } : { t: 'num', v: CONST[name] });
    i += name.length;
  }
  return out;
}

export function compile(src) {
  const tk = tokenize(src);
  let i = 0, bar = false; // bar: 절댓값 안쪽이면 '|' 는 닫는 기호
  const at = t => tk[i]?.t === t;
  const need = t => { if (!at(t)) throw new Error(t === ')' ? '괄호가 닫히지 않았습니다' : `'${t}' 가 필요합니다`); i++; };
  const startsAtom = () => at('num') || at('x') || at('fn') || at('(') || (at('|') && !bar);

  const inside = (close, isBar) => {
    const prev = bar; bar = isBar;
    const v = sum(); need(close); bar = prev;
    return v;
  };
  function sum() {
    let a = product();
    while (at('+') || at('-')) {
      const plus = tk[i++].t === '+', l = a, r = product();
      a = plus ? x => l(x) + r(x) : x => l(x) - r(x);
    }
    return a;
  }
  function product() {
    let a = unary();
    for (;;) {
      const l = a;
      if (at('*')) { i++; const r = unary(); a = x => l(x) * r(x); }
      else if (at('/')) { i++; const r = unary(); a = x => l(x) / r(x); }
      else if (startsAtom()) { const r = power(); a = x => l(x) * r(x); }
      else return a;
    }
  }
  function unary() {
    if (at('-')) { i++; const v = unary(); return x => -v(x); }
    if (at('+')) { i++; return unary(); }
    return power();
  }
  function power() {
    const b = atom();
    if (!at('^')) return b;
    i++; const p = unary();
    return x => Math.pow(b(x), p(x));
  }
  function atom() {
    const k = tk[i++];
    if (!k) throw new Error('식이 끝나지 않았습니다');
    if (k.t === 'num') return () => k.v;
    if (k.t === 'x') return x => x;
    if (k.t === '(') return inside(')', false);
    if (k.t === '|') { const v = inside('|', true); return x => Math.abs(v(x)); }
    if (k.t === 'fn') {
      let exp = null;
      if (at('^')) { i++; exp = at('-') ? unary() : atom(); } // sin^2 x
      let arg;
      if (at('(')) { i++; arg = inside(')', false); }
      else {
        if (at('-')) arg = unary(); else arg = power();
        while (startsAtom() && !at('fn')) { const l = arg, r = power(); arg = x => l(x) * r(x); } // sin 2x
      }
      return exp ? x => Math.pow(k.f(arg(x)), exp(x)) : x => k.f(arg(x));
    }
    throw new Error('식을 이해할 수 없습니다');
  }
  if (!tk.length) throw new Error('식을 입력하세요');
  const f = sum();
  if (i < tk.length) throw new Error('식을 이해할 수 없습니다');
  return f;
}
