// 답(간단한 마크다운 + LaTeX)을 화면과 노트에 옮긴다
import { mathOf, texToSvg } from './tex.js';
import { layoutText, TEXT, PW, PH } from './render.js';

/* ---------- 읽기 ---------- */
const INLINE = /\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([\s\S]+?)\\\)|\$((?:\\.|[^$\\\n])+?)\$|\*\*((?:\$(?:[^$\n*]|\*(?!\*))*\$|[^*$]|\$(?!(?:[^$\n*]|\*(?!\*))*\$)|\*(?!\*))+?)\*\*|`([^`\n]+)`/g;
// 굵은 글씨의 갈래들은 서로 겹치지 않아야 한다. 겹치면 닫히지 않은 ** 에서 경우의 수가 폭발해 멈춘다
/** 글 → [{ s }, { b: [...] }, { tex }] */
export function inline(s) {
  const out = [], put = t => { t = t.replace(/\\([$*_#%&])/g, '$1'); if (t) out.push({ s: t }); };
  let at = 0;
  for (const m of s.matchAll(INLINE)) {
    put(s.slice(at, m.index)); at = m.index + m[0].length;
    const tex = (m[1] ?? m[2] ?? m[3] ?? m[4])?.trim();
    if (tex != null) out.push({ tex }); else if (m[5] != null) out.push({ b: inline(m[5]) }); else put(m[6]);
  }
  put(s.slice(at));
  return out;
}
/** 글 → [{ k: 'p'|'h'|'li'|'m', ... }] */
export function parse(src) {
  const out = [];
  let para = [];
  const end = () => { if (para.length) out.push({ k: 'p', kids: inline(para.join('\n')) }); para = []; };
  // 따로 보일 식은 여러 줄일 수 있으므로 먼저 떼어 낸다. 목록이나 문장에 이어 쓴 것은 그 자리에 둔다
  for (const part of src.replace(/\r/g, '').split(/((?:^|\n)[ \t]*(?:\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\])[ \t]*(?=\n|$))/)) {
    const m = /^\s*(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])\s*$/.exec(part);
    if (m) { end(); out.push({ k: 'm', tex: (m[1] ?? m[2]).trim() }); continue; }
    for (const line of part.split('\n')) {
      const t = line.trim(), hd = /^#{1,6}\s+(.*)/.exec(t), li = /^([-*•]|\d{1,3}[.)])\s+(.*)/.exec(t);
      if (!t || /^([-*_])\1{2,}$/.test(t) || /^```/.test(t)) end();
      else if (hd) { end(); out.push({ k: 'h', kids: inline(hd[1].replace(/^\*\*(.*)\*\*$/, '$1')) }); }
      else if (li) { end(); out.push({ k: 'li', mark: /\d/.test(li[1]) ? li[1] : '•', in: Math.min(3, Math.floor(/^\s*/.exec(line)[0].length / 2)), kids: inline(li[2]) }); }
      else para.push(t);
    }
    end();
  }
  return out;
}
/** 받는 도중 아직 닫히지 않은 수식은 잘라 둔다 */
export function whole(s) {
  const open = [];
  for (const [a, b] of [['$$', '$$'], ['\\[', '\\]'], ['\\(', '\\)']]) {
    const i = s.lastIndexOf(a);
    if (a === b ? s.split(a).length % 2 === 0 : i > s.lastIndexOf(b)) open.push(i);
  }
  if (open.length) return s.slice(0, Math.min(...open));
  const at = s.lastIndexOf('\n') + 1, line = s.slice(at);
  return line.replace(/\$\$|\\\$/g, '  ').split('$').length % 2 === 0 ? s.slice(0, at + line.lastIndexOf('$')) : s;
}
const simple = b => b.k === 'p' && b.kids.every(k => k.s != null);

/* ---------- 화면 ---------- */
const EM = .47; // 1ex 를 글자 크기의 몇 배로 볼지
const data = svg => 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
function math(tex, display, jobs) {
  const el = document.createElement('span');
  el.className = 'm'; el.textContent = tex;
  jobs.push(mathOf(tex, display).then(r => {
    const im = new Image();
    im.alt = tex; im.tex = tex; im.display = display;
    im.src = data(r.svg.replaceAll('currentColor', getComputedStyle(el).color || '#111'));
    im.style.cssText = `width:${r.w * EM}em;height:${r.h * EM}em;vertical-align:${-r.low * EM}em`;
    el.replaceChildren(im);
  }).catch(() => el.classList.add('raw'))); // 못 읽는 식은 원문 그대로 보여 준다
  return el;
}
function fill(el, kids, jobs) {
  for (const k of kids) {
    if (k.tex != null) el.append(math(k.tex, false, jobs));
    else if (k.b) { const b = document.createElement('b'); fill(b, k.b, jobs); el.append(b); } else el.append(k.s);
  }
  return el;
}
function node(b, jobs) {
  const el = document.createElement('div');
  el.className = b.k;
  if (b.k === 'm') { el.append(math(b.tex, true, jobs)); return el; }
  if (b.k === 'li') { const i = document.createElement('i'); i.textContent = b.mark; el.append(i); el.style.marginLeft = b.in * 1.3 + 'em'; }
  return fill(el, b.kids, jobs);
}
/** 바뀐 문단만 다시 그린다 */
export function show(el, src) {
  const jobs = [], bs = parse(src);
  bs.forEach((b, i) => {
    const k = JSON.stringify(b), old = el.children[i];
    if (old?.src === k) return;
    const n = node(b, jobs);
    n.src = k;
    old ? old.replaceWith(n) : el.append(n);
  });
  while (el.children.length > bs.length) el.lastChild.remove();
  return Promise.all(jobs);
}

/* ---------- 노트 ---------- */
const SZ = 20, INK = '#1a1a1a', esc = s => s.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);
let ruler;
/** 화면에 배치된 글과 수식을 그대로 SVG 한 장으로 옮긴다 */
async function picture(el, W) {
  const o = el.getBoundingClientRect(), parts = [], x = v => +(v - o.left).toFixed(2), y = v => +(v - o.top).toFixed(2);
  ruler ??= document.createElement('canvas').getContext('2d');
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  for (let n; (n = walk.nextNode());) {
    if (n.tagName === 'IMG') {
      const r = n.getBoundingClientRect(), { svg } = await mathOf(n.tex, n.display);
      parts.push(svg.replace(/ width="[^"]*"/, '').replace(/ height="[^"]*"/, '').replace('<svg', `<svg x="${x(r.left)}" y="${y(r.top)}" width="${r.width.toFixed(2)}" height="${r.height.toFixed(2)}"`));
    } else if (n.nodeType === 3) {
      const st = getComputedStyle(n.parentElement), range = document.createRange();
      ruler.font = `${st.fontWeight} ${st.fontSize} ${TEXT}`;
      const up = ruler.measureText('가').fontBoundingBoxAscent;
      for (const m of n.data.matchAll(/\S+/g)) {
        range.setStart(n, m.index); range.setEnd(n, m.index + m[0].length);
        const rs = [...range.getClientRects()];
        // 긴 낱말이 줄 끝에서 나뉘면 글자마다 자리를 잰다
        const bits = rs.length < 2 ? [[m[0], rs[0]]] : [...m[0]].reduce(([out, i], c) => { range.setStart(n, m.index + i); range.setEnd(n, m.index + i + c.length); out.push([c, range.getBoundingClientRect()]); return [out, i + c.length]; }, [[], 0])[0];
        for (const [s, r] of bits) if (r) parts.push(`<text x="${x(r.left)}" y="${y(r.top + up)}" font-size="${parseFloat(st.fontSize)}" font-weight="${st.fontWeight}">${esc(s)}</text>`);
      }
    }
  }
  const h = Math.ceil(o.height);
  return { h, src: data(`<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${W * 3}" height="${h * 3}" viewBox="0 0 ${W} ${h}" color="${INK}" fill="${INK}" font-family='${TEXT}'>${parts.join('')}</svg>`) };
}
/** 답을 노트에 놓을 객체들로. y 는 0 부터 차례로 쌓은 위치. 따로 있는 식과 꾸밈없는 글은 나중에 고칠 수 있는 객체로 만든다 */
export async function toObjs(src, W = PW - 110) {
  const box = document.createElement('div');
  box.className = 'ans onpage'; box.style.cssText = `width:${W}px;font:${SZ}px/1.6 ${TEXT};color:${INK}`;
  document.body.append(box);
  try {
    await show(box, src);
    const out = [];
    let y = 0;
    for (const [i, b] of parse(src).entries()) {
      const gap = i ? b.k === 'h' ? 26 : b.k === 'li' ? 6 : 13 : 0;
      y += gap;
      if (b.k === 'm') {
        try {
          const r = await texToSvg(b.tex), k = Math.min(1, W / r.w, (PH - 120) / r.h);
          out.push({ t: 'f', tex: b.tex, svg: r.svg, c: INK, x: Math.min(24, W - r.w * k), y, w: r.w * k, h: r.h * k }); y += r.h * k;
          continue;
        } catch { b.k = 'p'; b.kids = [{ s: b.tex }]; }
      }
      if (simple(b)) {
        const s = b.kids.map(k => k.s).join(''), l = layoutText(s, SZ, W);
        out.push({ t: 'x', s, sz: SZ, c: INK, ln: l.ln, x: 0, y, w: l.w, h: l.h }); y += l.h;
        continue;
      }
      const p = await picture(box.children[i], W);
      out.push({ t: 'i', src: p.src, x: 0, y, w: W, h: p.h }); y += p.h;
    }
    return out;
  } finally { box.remove(); }
}
/** 쌓은 객체들을 종이 높이에 맞춰 쪽마다 나눈다 */
export function paginate(objs, x = 55, top = 55) {
  const pages = [[]], room = PH - top - 50;
  let from = 0;
  for (const o of objs) {
    if (pages.at(-1).length && o.y + o.h - from > room) { pages.push([]); from = o.y; }
    pages.at(-1).push({ ...o, x: o.x + x, y: o.y - from + top });
  }
  return pages;
}
/** 모델이 준 LaTeX 에서 울타리와 달러 기호를 걷어 낸다. 식이 없으면 '' */
export function cleanTex(s) {
  let t = s.trim().replace(/^```\w*\s*|\s*```$/g, '').trim().replace(/^(\$\$|\\\[|\$|\\\()\s*|\s*(\$\$|\\\]|\$|\\\))$/g, '').trim();
  if (/^없음[.\s]*$/.test(t)) return '';
  if (/\\\\/.test(t) && !/\\begin\{/.test(t)) t = `\\begin{aligned}${t}\\end{aligned}`;
  return t;
}
