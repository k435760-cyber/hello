import { S, on, emit, openNote, closeNote, flush, renameNote, setTool, undo, redo, commit, addPage, goPage, currentPage, topOf, view, pageIndex,
  selBox, select, mapSel, addObjs, paste, transform, viewCenter, newPage, makeThumb } from './editor.js';
import { listNotes, loadPages, saveNote, deleteNote, uid, cfg, setCfg } from './store.js';
import { h, icon, confirmBox, formulaBox, graphBox, exportBox, settingsBox } from './dialogs.js';
import { initInput } from './input.js';
import { radial, INKS } from './radial.js';
import { drawPage, ready, PW, PH, PAPERS } from './render.js';
import { toPDF, toPNG, deliver, parseBackup } from './export.js';

const $ = id => document.getElementById(id);
let toastT;
function toast(msg, label, fn) {
  $('toast').replaceChildren(msg, ...(label ? [h('button', { onclick: () => { $('toast').hidden = true; fn(); } }, label)] : []));
  $('toast').hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { $('toast').hidden = true; }, label ? 8000 : msg.length > 14 ? 4000 : 1100);
}
on('toast', toast);
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(e.message || '문제가 생겼어요'); } };

/* ================= 노트 목록 ================= */
let notes = [];
async function showHome() {
  $('editor').hidden = true; $('home').hidden = false;
  notes = await listNotes();
  renderHome();
}
function renderHome() {
  const q = $('search').value.trim().toLowerCase(), list = notes.filter(n => n.title.toLowerCase().includes(q));
  $('grid').replaceChildren(
    ...(q ? [] : [h('div', { className: 'note new' }, h('button', { className: 'open', onclick: create }, h('span', { className: 'sheet' }, icon('plus')), h('b', {}, '새 노트')))]),
    ...list.map(n => h('div', { className: 'note' },
      h('button', { className: 'open', onclick: () => open(n) }, h('img', { className: 'sheet', alt: '', src: n.thumb || 'data:,' }), h('b', {}, n.title || '제목 없음'),
        h('small', {}, `${new Date(n.updated).toLocaleDateString('ko', { month: 'long', day: 'numeric' })} · ${n.order.length}쪽`)),
      h('button', { className: 'ico del', 'aria-label': `${n.title} 삭제`, onclick: () => remove(n) }, icon('trash')))));
  $('homeMsg').textContent = q && !list.length ? `'${$('search').value.trim()}' 이름의 노트가 없어요.` : '';
}
$('search').oninput = renderHome;
const create = guard(async () => {
  const page = newPage(), d = new Date();
  const note = { id: uid(), title: `${d.getMonth() + 1}월 ${d.getDate()}일 노트`, order: [page.id], updated: +d, thumb: await makeThumb(page) };
  await saveNote(note, [page]);
  navigator.storage?.persist?.().catch(() => {}); // 브라우저가 임의로 비우지 않게 요청
  await open(note);
});
const open = guard(async n => {
  const pages = await loadPages(n);
  if (!pages.length) throw new Error('노트 내용을 찾지 못했어요');
  $('home').hidden = true; $('editor').hidden = false; $('pages').hidden = true;
  $('title').value = n.title; $('saveState').textContent = '';
  openNote(n, pages); setTool('pen'); sync();
});
const remove = guard(async n => {
  if (!await confirmBox('노트를 삭제할까요?', `'${n.title}' 노트와 ${n.order.length}쪽이 영구히 삭제됩니다.`, '삭제')) return;
  await deleteNote(n); await showHome();
});
$('back').onclick = guard(async () => { radial.close(); await closeNote(); await showHome(); });
$('title').onchange = () => { $('title').value = $('title').value.trim() || '제목 없음'; renameNote($('title').value); };
$('title').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };

/* ================= 도구 막대 ================= */
const HLS = ['#ffd84d', '#8fe38f', '#ff9fc0', '#8fd0ff', '#ffb163'];
$('undo').onclick = undo; $('redo').onclick = redo;
for (const b of $('tools').children) b.onclick = () => setTool(b.dataset.tool);
for (const b of $('insert').children) b.onclick = () => emit('cmd', b.dataset.insert);

const press = (b, v) => { b.setAttribute('aria-pressed', v); return b; };
const seg = (key, map) => Object.entries(map).map(([v, t]) => press(h('button', { className: 'txt', onclick: () => { setCfg({ [key]: v }); options(); } }, t), cfg[key] === v));
function colors(key, list) {
  const set = c => { setCfg({ [key]: c }); options(); };
  const sw = c => { const b = press(h('button', { className: 'sw', 'aria-label': '색 ' + c, onclick: () => set(c) }, h('i')), cfg[key] === c); b.style.setProperty('--c', c); return b; };
  const custom = press(h('label', { className: 'sw custom' }, h('i'), h('input', { type: 'color', value: cfg[key], 'aria-label': '다른 색', onchange: e => set(e.target.value) })), !list.includes(cfg[key]));
  return [...list.map(sw), custom];
}
const widths = (key, list, px) => list.map((w, i) => {
  const b = press(h('button', { className: 'wd', 'aria-label': `굵기 ${i + 1}`, onclick: () => { setCfg({ [key]: w }); options(); } }, h('i')), cfg[key] === w);
  b.style.setProperty('--h', px[i] + 'px'); return b;
});
const gap = () => h('span', { className: 'gap' });
function options() {
  const t = S.tool;
  $('opts').replaceChildren(...(
    t === 'pen' ? [...colors('color', INKS), gap(), ...widths('size', [1.4, 2.4, 3.8, 6], [2, 3, 5, 8]), gap(), ...seg('penKind', { ball: '볼펜', nib: '만년필', pencil: '연필' })]
      : t === 'hl' ? [...colors('hlColor', HLS), gap(), ...widths('hlSize', [10, 16, 26], [5, 9, 14])]
        : t === 'eraser' ? [...seg('eraserMode', { stroke: '획 전체', part: '닿은 곳만' }), gap(), ...widths('eraserSize', [7, 14, 28], [4, 8, 14])]
          : [h('button', { className: 'txt', disabled: !S.clip, onclick: paste }, '붙여넣기'), h('small', {}, '둘러싸거나 눌러서 선택')]));
  for (const b of $('tools').children) press(b, b.dataset.tool === t);
}
function sync() { $('undo').disabled = !S.undo.length; $('redo').disabled = !S.redo.length; if (!$('pages').hidden) schedulePages(); }
on('tool', options);
on('change', () => { sync(); $('saveState').textContent = '저장 중'; });
on('save', m => { $('saveState').textContent = m; });

/* ================= 선택 막대 ================= */
function selbar() {
  const bar = $('selbar'), s = S.sel;
  if (!s || S.action?.sel) { bar.hidden = true; return; }
  const one = s.objs.length === 1 ? s.objs[0] : null, tint = s.objs.some(o => o.t === 's' || o.t === 'f');
  bar.replaceChildren(
    ...(one?.t === 'f' || one?.t === 'g' ? [h('button', { className: 'txt', onclick: () => emit('cmd', 'edit') }, '고치기')] : []),
    ...(tint ? INKS.slice(0, 4).map(c => { const b = h('button', { className: 'sw', 'aria-label': '색 바꾸기 ' + c, onclick: () => mapSel(o => o.t === 's' || o.t === 'f' ? { ...o, c } : { ...o }) }, h('i')); b.style.setProperty('--c', c); return b; }) : []),
    h('button', { className: 'txt', onclick: () => emit('cmd', 'dup') }, '복제'),
    h('button', { className: 'txt', onclick: () => emit('cmd', 'copy') }, '복사'),
    h('button', { className: 'ico', 'aria-label': '선택 삭제', onclick: () => emit('cmd', 'del') }, icon('trash')));
  bar.hidden = false;
  placeBar();
}
function placeBar() {
  if (!S.sel || $('selbar').hidden) return;
  const b = selBox(), t = topOf(pageIndex(S.sel.page)), { x, y, z } = S.cam, { W, H } = view(), bar = $('selbar'), w = bar.offsetWidth, bh = bar.offsetHeight;
  const top = (b[1] + t) * z + y - bh - 12, below = (b[3] + t) * z + y + 16;
  bar.style.left = Math.max(8, Math.min(W - w - 8, (b[0] + b[2]) / 2 * z + x - w / 2)) + 'px';
  bar.style.top = Math.max(8, Math.min(H - bh - 8, top > 8 ? top : below)) + 'px';
}
on('sel', selbar); on('view', placeBar);

/* ================= 명령 ================= */
const cmds = {
  copy() { if (S.sel) { S.clip = S.sel.objs; options(); toast('복사됨'); } },
  cut() { if (S.sel) { S.clip = S.sel.objs; mapSel(() => null); options(); } },
  del() { mapSel(() => null); },
  paste,
  dup() { if (S.sel) addObjs(S.sel.page, S.sel.objs.map(o => transform(o, 1, 20, 20))); },
  async formula() {
    const r = await formulaBox();
    if (r) place({ t: 'f', tex: r.tex, svg: r.svg, c: cfg.color }, r.w, r.h);
  },
  async graph() { const r = await graphBox(); if (r) place({ t: 'g', ...r }, 300, 300); },
  image() { $('pickImage').click(); },
  async edit() {
    const o = S.sel?.objs[0];
    if (!o) return;
    if (o.t === 'g') { const r = await graphBox(o); if (r) mapSel(q => ({ ...q, ...r })); return; }
    const r = await formulaBox(o.tex);
    if (!r) return;
    const k = await scaleOf(o); // 사용자가 조절해 둔 크기 배율을 유지
    mapSel(q => ({ ...q, tex: r.tex, svg: r.svg, w: r.w * k, h: r.h * k }));
  },
};
const scaleOf = o => { const w = /<svg[^>]*?\swidth="([\d.]+)"/.exec(o.svg); return w ? o.w / (w[1] / 4) : 1; };
on('cmd', guard(c => S.note && !S.action && cmds[c]?.()));
function place(o, w, ht) {
  const i = currentPage(), [cx, cy] = viewCenter(i), k = Math.min(1, (PW - 40) / w, (PH - 40) / ht);
  w *= k; ht *= k;
  addObjs(S.pages[i].id, [{ ...o, x: Math.max(0, Math.min(PW - w, cx - w / 2)), y: Math.max(0, Math.min(PH - ht, cy - ht / 2)), w, h: ht }]);
}
$('pickImage').onchange = guard(async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const url = URL.createObjectURL(f), im = new Image();
  try { im.src = url; await im.decode(); } catch { throw new Error('이 사진은 열 수 없어요'); } finally { URL.revokeObjectURL(url); }
  const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = h('canvas', { width: Math.round(im.naturalWidth * k), height: Math.round(im.naturalHeight * k) }), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
  place({ t: 'i', src: c.toDataURL('image/jpeg', .85) }, 420, 420 * c.height / c.width);
});

/* ================= 페이지 패널 ================= */
let pagesT;
const thumbs = new WeakMap();
function schedulePages() { clearTimeout(pagesT); pagesT = setTimeout(pagesPanel, 200); }
function thumb(p) {
  if (thumbs.has(p)) return thumbs.get(p);
  const c = h('canvas', { width: 330, height: Math.round(330 * PH / PW) }), x = c.getContext('2d');
  const draw = () => { x.setTransform(330 / PW, 0, 0, 330 / PW, 0, 0); drawPage(x, p); };
  draw(); ready(p.objs).then(draw);
  thumbs.set(p, c);
  return c;
}
function pagesPanel() {
  const cur = currentPage(), swap = (i, j) => { const a = [...S.pages]; [a[i], a[j]] = [a[j], a[i]]; commit(a); goPage(j); };
  const b = (ic, label, onclick, disabled = false) => h('button', { className: 'ico', 'aria-label': label, onclick, disabled }, icon(ic));
  $('pages').replaceChildren(
    h('label', { className: 'set' }, '종이', h('select', { onchange: e => commit(S.pages.map((p, i) => i === currentPage() ? { ...p, paper: e.target.value } : p)) },
      ...Object.entries(PAPERS).map(([v, t]) => h('option', { value: v, selected: S.pages[cur].paper === v }, t)))),
    h('p'),
    ...S.pages.map((p, i) => h('figure', { className: i === cur ? 'cur' : '' },
      h('button', { className: 'thumb', 'aria-label': `${i + 1}쪽으로 이동`, onclick: () => { goPage(i); pagesPanel(); } }, thumb(p)),
      h('figcaption', {}, h('span', {}, String(i + 1)),
        b('up', '위로', () => swap(i, i - 1), i === 0), b('down', '아래로', () => swap(i, i + 1), i === S.pages.length - 1),
        b('copy', '페이지 복제', () => { commit([...S.pages.slice(0, i + 1), { ...p, id: uid() }, ...S.pages.slice(i + 1)]); goPage(i + 1); }),
        b('trash', '페이지 삭제', () => { select(null, []); commit(S.pages.filter(q => q !== p)); toast('페이지를 삭제했어요', '되돌리기', undo); }, S.pages.length === 1)))),
    h('button', { className: 'txt primary wide', onclick: () => addPage(currentPage() + 1) }, icon('plus'), '다음 쪽 추가'));
}
$('pagesBtn').onclick = () => { const p = $('pages'); p.hidden = !p.hidden; if (!p.hidden) { pagesPanel(); p.querySelector('.cur')?.scrollIntoView({ block: 'center' }); } };

/* ================= 내보내기·백업·설정 ================= */
const pack = list => new Blob([JSON.stringify({ app: 'monun', version: 1, notes: list })], { type: 'application/json' });
const bare = pages => pages.map(({ paper, objs }) => ({ paper, objs }));
$('shareBtn').onclick = guard(async () => {
  const kind = await exportBox(), name = S.note?.title || '노트';
  if (!kind) return;
  toast('만드는 중이에요');
  if (kind === 'pdf') await deliver(await toPDF(S.pages), name + '.pdf');
  else if (kind === 'png') await deliver(await toPNG(S.pages[currentPage()]), `${name} ${currentPage() + 1}.png`);
  else await deliver(pack([{ title: name, pages: bare(S.pages) }]), name + '.monun.json');
});
const exportAll = guard(async () => {
  await flush();
  const all = [];
  for (const n of await listNotes()) all.push({ title: n.title, pages: bare(await loadPages(n)) });
  if (!all.length) return toast('백업할 노트가 없어요');
  await deliver(pack(all), `모눈 백업 ${new Date().toISOString().slice(0, 10)}.monun.json`);
});
$('pickBackup').onchange = guard(async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const list = parseBackup(await f.text());
  for (const n of list) {
    const pages = n.pages.map(p => ({ id: uid(), paper: p.paper in PAPERS ? p.paper : 'blank', objs: p.objs }));
    await saveNote({ id: uid(), title: n.title, order: pages.map(p => p.id), updated: Date.now(), thumb: await makeThumb(pages[0]) }, pages);
  }
  if (S.note) await closeNote();
  await showHome();
  toast(`노트 ${list.length}개를 불러왔어요`);
});
const settings = () => settingsBox({ onExport: exportAll, onImport: () => $('pickBackup').click() });
$('gear').onclick = $('homeGear').onclick = settings;

/* ================= 시작 ================= */
addEventListener('visibilitychange', () => { if (document.hidden) flush(); });
addEventListener('pagehide', () => flush());
initInput(); options();
showHome().catch(e => { console.error(e); $('homeMsg').textContent = '이 브라우저에서 저장소를 열 수 없어요. 개인정보 보호 모드라면 일반 창에서 열어 주세요.'; });

if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const offer = w => toast('새 버전이 있어요', '업데이트', async () => { await flush(); w.postMessage('skip'); });
    if (reg.waiting && had) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && had) offer(w); });
    });
  }).catch(e => console.warn('오프라인 기능을 켜지 못함', e));
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) location.reload(); });
}
