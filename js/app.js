import { S, on, emit, openNote, closeNote, flush, park, unsaved, renameNote, setTool, undo, redo, commit, addPage, goPage, currentPage, topOf, view, pageIndex, setInset, setCam,
  selBox, select, canRotate, straighten, mapSel, withPage, addObjs, paste, transform, viewCenter, newPage, makeThumb, toggleRuler, allTapes } from './editor.js';
import { listNotes, getNote, loadPages, listOld, patchNotes, listFolders, editFolders, saveNote, deleteNote, uid, cfg, setCfg } from './store.js';
import { h, icon, FOLDS, confirmBox, renameBox, folderBox, moveBox, historyBox, formulaBox, graphBox, textBox, papersBox, exportBox, settingsBox, keyBox, loginBox, accountBox, logoutBox, passwordBox } from './dialogs.js';
import { getKey } from './gemini.js';
import { me, comeBack } from './cloud.js';
import { state, syncNow, nudge, leave as signOff } from './sync.js';
import { initInput, release } from './input.js';
import { radial, INKS } from './radial.js';
import { bbox, unionBox, drawPage, drawStroke, layoutText, ready, PW, PH, PAPERS } from './render.js';
import { toPDF, toPNG, deliver, readBackup } from './export.js';

// 다른 사이트가 틀 안에 넣어 몰래 누르게 하는 것을 막는다
if (window.top !== window) { document.body.replaceChildren('모눈은 다른 사이트 안에서 열 수 없습니다'); throw new Error('framed'); }

const $ = id => document.getElementById(id);
let toastT;
function toast(msg, label, fn) {
  $('toast').replaceChildren(msg, ...(label ? [h('button', { onclick: () => { $('toast').hidden = true; fn(); } }, label)] : []));
  $('toast').hidden = false;
  clearTimeout(toastT);
  toastT = setTimeout(() => { $('toast').hidden = true; }, label ? 8000 : msg.length > 14 ? 4000 : 1300);
}
on('toast', toast);
on('added', () => {
  const { id } = S.pages.at(-1);
  toast('페이지 추가됨', '되돌리기', () => {
    const p = S.pages.find(q => q.id === id);
    if (p && !p.objs.length && S.pages.length > 1) { commit(S.pages.filter(q => q !== p)); goPage(S.pages.length - 1); }
  });
});
/** 우리가 쓴 문구만 보여 준다. 브라우저가 낸 오류는 영어라서 알아듣게 바꾼다 */
const say = e => e?.name === 'QuotaExceededError' ? '기기 저장 공간이 부족합니다' : e?.name === 'Error' && e.message ? e.message : '오류가 발생했습니다. 다시 해 보세요.';
const guard = fn => async (...a) => { try { return await fn(...a); } catch (e) { console.error(e); toast(say(e)); } };
/** 처리 중에 또 누른 것은 무시한다 */
const once = fn => { let busy = false; return guard(async (...a) => { if (busy) return; busy = true; try { return await fn(...a); } finally { busy = false; } }); };
const svg = id => icon(id);

/* ================= 노트 목록 ================= */
const DAY = 864e5, KEEP_DAYS = 30;
const PLACES = {
  all: { name: '모든 노트', ic: 'note', has: n => !n.trash },
  fav: { name: '즐겨찾기', ic: 'star', has: n => !n.trash && n.fav },
  trash: { name: '휴지통', ic: 'trash', has: n => n.trash },
};
let notes = [], folders = [], place = { k: 'all' }, picked = null, searching = false;
const folderOf = id => folders.find(f => f.id === id);
const within = (n, p) => p.k === 'folder' ? !n.trash && n.folder === p.id : PLACES[p.k].has(n);

/** quiet: 내가 바꾼 것이 아니라 바뀐 것을 따라 그리는 경우 */
async function showHome(quiet) {
  if (quiet !== true) nudge(3);
  [notes, folders] = await Promise.all([listNotes(), listFolders()]);
  const old = notes.filter(n => n.trash && Date.now() - n.trash > KEEP_DAYS * DAY);
  if (old.length) { for (const n of old) await deleteNote(n, me()?.id); notes = notes.filter(n => !old.includes(n)); }
  if (S.note) return; // 목록을 읽는 사이에 노트를 열었다
  if (place.k === 'folder' && !folderOf(place.id)) place = { k: 'all' };
  if (picked) picked = new Set([...picked].filter(id => notes.some(n => n.id === id)));
  $('editor').hidden = true; $('home').hidden = false;
  renderHome(); arm();
}
const hm = t => new Date(t).toLocaleTimeString('ko', { hour: 'numeric', minute: '2-digit' });
function section(t) {
  const d = new Date(t), n = new Date();
  if (d.toDateString() === n.toDateString()) return '오늘';
  if (d.getFullYear() !== n.getFullYear()) return `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
  return d.getMonth() === n.getMonth() ? '이번 달' : `${d.getMonth() + 1}월`;
}
const stamp = n => {
  if (n.trash) return `${Math.max(1, Math.ceil(KEEP_DAYS - (Date.now() - n.trash) / DAY))}일 뒤 삭제`;
  const d = new Date(n.updated);
  return section(n.updated) === '오늘' ? hm(d) : `${d.getMonth() + 1}월 ${d.getDate()}일`;
};
function card(n) {
  const img = h('img', { alt: '', src: n.thumb || 'data:,', draggable: false }), sheet = h('span', { className: 'sheet' }, img);
  if (n.glow) sheet.style.setProperty('--glow', n.glow);
  const text = [h('b', {}, n.title), h('small', {}, n.fav && svg('star'), stamp(n))], tick = h('span', { className: 'tick' }, svg('check'));
  const rows = cfg.layout === 'list';
  const b = h('button', { className: 'note', 'aria-label': `${n.title}, ${n.order.length}쪽` }, ...(rows ? [tick, sheet, h('span', { className: 'meta' }, ...text)] : [sheet, ...text, tick]));
  if (picked) b.setAttribute('aria-selected', picked.has(n.id));
  b.dataset.id = n.id;
  return b;
}
/** 검색은 휴지통 밖의 모든 노트에서 한다 */
const inTrash = () => place.k === 'trash' && !searching;
let shown = []; // 지금 목록에 보이는 노트
function renderHome() {
  const q = $('search').value.trim().toLowerCase(), trash = inTrash();
  const list = shown = searching ? notes.filter(n => !n.trash && n.title.toLowerCase().includes(q)) : notes.filter(n => within(n, place));
  if (trash) list.sort((a, b) => b.trash - a.trash); else if (cfg.sort === 'title') list.sort((a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true }));
  const groups = new Map();
  for (const n of list) { const s = trash || cfg.sort === 'title' ? '' : section(n.updated); groups.set(s, [...(groups.get(s) ?? []), n]); }
  $('grid').className = picked ? 'picking' : '';
  $('grid').replaceChildren(...[...groups].flatMap(([s, l]) => [...(s ? [h('h2', {}, s)] : []), h('div', { className: cfg.layout === 'list' ? 'rows' : 'cards' }, l.map(card))]),
    ...(list.length ? [] : [h('p', { className: 'empty' }, searching ? '검색 결과 없음' : trash ? '휴지통이 비어 있음' : '노트 없음')]));
  renderHead();
}
function renderHead() {
  const trash = inTrash(), list = shown;
  const name = picked ? picked.size ? `${picked.size}개 선택됨` : '노트 선택' : searching ? '검색' : place.k === 'folder' ? folderOf(place.id).name : PLACES[place.k].name;
  $('hero').firstElementChild.textContent = $('small').textContent = name;
  $('count').textContent = trash && list.length ? `${KEEP_DAYS}일이 지나면 완전히 삭제됩니다` : `노트 ${list.length}개`;
  $('dock').hidden = !!picked || searching; $('newNote').hidden = $('searchBtn').hidden = trash; $('searchBar').hidden = !searching || !!picked;
  $('pdfBtn').hidden = trash || !!picked;
  const m = $('menuBtn'); m.classList.toggle('end', !!picked); m.replaceChildren(svg(picked ? 'close' : 'menu')); m.setAttribute('aria-label', picked ? '선택 취소' : '보관함 열기');
  renderDrawer(); renderPicked(list);
}
function renderDrawer() {
  const row = (ic, label, n, onclick, cur, c) => {
    const b = h('button', { className: c ? 'fold' : '', onclick }, svg(ic), h('span', {}, label), h('em', {}, n));
    if (cur) b.setAttribute('aria-current', 'true');
    if (c) b.style.setProperty('--c', c);
    return b;
  };
  const go = p => () => { place = p; picked = null; endSearch(); drawer(false); $('list').scrollTop = 0; renderHome(); arm(); }, count = p => notes.filter(n => within(n, p)).length;
  $('drawer').replaceChildren(
    h('button', { id: 'account', onclick: () => { drawer(false); account(); } }, svg('user'), h('span', {}, me()?.email || '로그인', h('small', {}, me() ? cloudWords() : '노트를 계정에 저장'))), h('hr'),
    ...Object.entries(PLACES).map(([k, p]) => row(p.ic, p.name, count({ k }), go({ k }), place.k === k)), h('hr'),
    ...folders.map(f => row('folder', f.name, count({ k: 'folder', id: f.id }), go({ k: 'folder', id: f.id }), place.id === f.id, f.c)),
    row('plus', '새 폴더', '', () => addFolder()), h('hr'), row('gear', '설정', '', () => { drawer(false); settings(); }));
}
function drawer(open) { $('drawer').classList.toggle('open', open); $('shade').hidden = !open; }
$('menuBtn').onclick = () => picked ? pick(null) : drawer(true);
$('shade').onclick = () => drawer(false);
$('list').onscroll = () => $('list').classList.toggle('down', $('list').scrollTop > $('hero').offsetHeight - 40);

const saveFolder = (f, patch) => editFolders(l => l.map(q => q.id === f.id ? { ...q, ...patch } : q));
const addFolder = guard(async () => {
  const r = await folderBox(null, folders.length);
  if (!r) return undefined;
  const f = { id: uid(), ...r };
  await editFolders(l => [...l, f]); await showHome();
  return f.id;
});
$('homeMore').onclick = () => {
  const f = place.k === 'folder' && !searching && folderOf(place.id), all = shown;
  if (picked) return menu($('homeMore'), [['모두 선택', () => pick(all.map(n => n.id))]]);
  menu($('homeMore'), [
    ...(all.length ? [['선택', () => pick([])]] : []),
    ...(f ? [['폴더 편집', guard(async () => { const r = await folderBox(f); if (r) { await saveFolder(f, r); await showHome(); } })],
      ['폴더 삭제', guard(async () => { if (await confirmBox('폴더 삭제', `'${f.name}' 폴더만 지우고 안의 노트는 남깁니다.`, '삭제')) { await editFolders(l => l.filter(q => q.id !== f.id)); await showHome(); } })]] : []),
    ...(inTrash() ? all.length ? [['휴지통 비우기', () => erase(all)]] : [] : [
      [cfg.layout === 'list' ? '격자로 보기' : '목록으로 보기', () => { setCfg({ layout: cfg.layout === 'list' ? 'grid' : 'list' }); renderHome(); }],
      [cfg.sort === 'title' ? '최근 수정순' : '이름순', () => { setCfg({ sort: cfg.sort === 'title' ? 'updated' : 'title' }); renderHome(); }]]),
    ['설정', settings]]);
};

/* 길게 눌러 여러 개 고르기 */
function pick(ids) { picked = ids && new Set(ids); renderHome(); arm(); }
function renderPicked(list) {
  const el = $('picked'), sel = list.filter(n => picked?.has(n.id)), ids = sel.map(n => n.id);
  el.hidden = !picked;
  if (!picked) return;
  const b = (ic, label, fn, off = !ids.length) => h('button', { disabled: off, onclick: guard(fn) }, svg(ic), label), done = async msg => { picked = null; await showHome(); if (msg) toast(...msg); };
  const patch = (p, back, msg) => async () => { await patchNotes(ids, p); await done(msg && [msg, '되돌리기', guard(async () => { await patchNotes(ids, back); await showHome(); })]); };
  el.replaceChildren(...(inTrash() ? [b('undo', '복원', patch({ trash: null })), b('trash', '완전히 삭제', () => erase(sel))] : [
    b('move', '이동', async () => {
      let to = await moveBox(folders, sel.length === 1 ? sel[0].folder : undefined);
      if (to === '+') to = await addFolder();
      if (to === undefined || (to === null && !folders.length)) return;
      await patchNotes(ids, { folder: to || null }); await done([to ? `'${folderOf(to).name}'(으)로 옮김` : '폴더에서 뺌']);
    }),
    b('star', sel.length && sel.every(n => n.fav) ? '즐겨찾기 해제' : '즐겨찾기', patch({ fav: !sel.every(n => n.fav) })),
    b('pen', '이름', async () => { const t = await renameBox(sel[0].title); if (t) { await patchNotes(ids, { title: t }); await done(); } }, sel.length !== 1),
    b('undo', '이전 내용', async () => { const n = sel[0]; pick(null); await oldPages(n); }, sel.length !== 1),
    b('trash', '삭제', patch({ trash: Date.now() }, { trash: null }, '휴지통으로 옮김'))]));
}
const erase = guard(async list => {
  if (!await confirmBox('완전히 삭제', `노트 ${list.length}개를 지웁니다. 되돌릴 수 없습니다.`, '삭제')) return;
  for (const n of list) await deleteNote(n, me()?.id);
  picked = null; await showHome();
});
let pressT = 0, pressed = null;
const cardAt = e => e.target.closest?.('.note');
const longPick = c => { pressed = c.dataset.id; navigator.vibrate?.(12); if (!picked) pick([pressed]); else toggle1(pressed); };
const toggle1 = id => { picked.has(id) ? picked.delete(id) : picked.add(id); renderHead(); for (const c of $('grid').querySelectorAll('.note')) c.setAttribute('aria-selected', picked.has(c.dataset.id)); };
$('grid').addEventListener('pointerdown', e => { const c = cardAt(e); pressed = null; clearTimeout(pressT); if (c && e.button === 0) pressT = setTimeout(() => longPick(c), 460); });
for (const t of ['pointerup', 'pointercancel', 'pointerleave']) $('grid').addEventListener(t, () => clearTimeout(pressT));
$('list').addEventListener('scroll', () => clearTimeout(pressT));
$('grid').addEventListener('contextmenu', e => { const c = cardAt(e); if (!c) return; e.preventDefault(); clearTimeout(pressT); if (!pressed) { longPick(c); pressed = null; } });
$('grid').addEventListener('click', e => {
  const c = cardAt(e), id = c?.dataset.id;
  if (!c) return;
  if (pressed) { pressed = null; return; } // 방금 길게 눌러 고른 손가락을 뗀 것
  if (picked) toggle1(id); else if (inTrash()) pick([id]); else tapOpen({ id });
});

/* 검색 */
$('searchBtn').onclick = () => { searching = true; renderHome(); $('search').focus(); arm(); };
function endSearch() { searching = false; $('search').value = ''; $('search').blur(); }
$('searchEnd').onclick = () => { endSearch(); renderHome(); arm(); };
$('search').oninput = renderHome;
$('searchBar').onsubmit = e => { e.preventDefault(); $('search').blur(); };

/* ================= 열고 닫기 ================= */
async function make(title, pages) {
  const note = { id: uid(), title, order: pages.map(p => p.id), updated: Date.now(), ...(place.k === 'folder' && { folder: place.id }), ...(place.k === 'fav' && { fav: true }), ...await makeThumb(pages[0]) };
  await saveNote(note, { changed: pages });
  navigator.storage?.persist?.().catch(() => {}); // 브라우저가 임의로 비우지 않게 요청
  return note;
}
$('newNote').onclick = once(async () => { const d = new Date(); await open(await make(`${d.getMonth() + 1}월 ${d.getDate()}일`, [newPage()])); });
async function open(listed) {
  const n = await getNote(listed.id); // 목록이 오래됐을 수 있으니 최신 정보로 연다
  if (!n) { await showHome(); throw new Error('삭제된 노트입니다'); }
  const pages = await loadPages(n);
  if (!pages.length) throw new Error('노트 내용을 찾을 수 없습니다. 길게 눌러 이전 내용을 확인하세요.');
  $('home').hidden = true; $('editor').hidden = false; $('sorter').hidden = true;
  $('title').value = n.title; $('saveState').textContent = '';
  reading(false); layout();
  release(); openNote(n, pages); setTool('pen'); sync(); arm();
}
const tapOpen = once(open);
const leave = once(async () => {
  radial.close(); closePop();
  if ($('title') === document.activeElement) $('title').blur();
  release();
  if (await closeNote()) { closePop(); reading(false); await showHome(); } // 저장하는 사이에 연 메뉴도 닫는다
});
$('back').onclick = leave;
$('title').oninput = () => renameNote($('title').value.trim() || '제목 없음'); // 입력하는 대로 저장한다
$('title').onchange = () => { $('title').value = $('title').value.trim() || '제목 없음'; };
$('title').onkeydown = e => { if (e.key === 'Enter') e.target.blur(); };

/* 뒤로 가기: 열려 있는 겹 하나마다 방문 기록을 하나씩 두고, 뒤로 갈 때마다 맨 위의 겹을 닫는다 */
const inEditor = () => !$('editor').hidden;
const layers = () => [place.k !== 'all', searching, !!picked, $('drawer').classList.contains('open'), inEditor(), inEditor() && S.read, inEditor() && !$('sorter').hidden, !!popFor, $('dlg').open].filter(Boolean).length;
const depth = () => window.history.state?.in ?? 0;
let going = 0, target = 0; // 기록을 되돌리는 중. 끝나기 전에 새 기록을 넣으면 순서가 어긋난다
function arm() {
  if (going) return;
  const want = layers();
  for (let d = depth(); d < want;) window.history.pushState({ in: ++d }, '');
  if (depth() > want) {
    going = setTimeout(() => { going = 0; arm(); }, 1000); // 이동이 무시된 경우
    target = want;
    window.history.go(want - depth());
  }
}
async function closeTop() {
  if ($('dlg').open) $('dlg').close();
  else if (popFor) closePop();
  else if (inEditor()) { if (!$('sorter').hidden) $('sorter').hidden = true; else if (S.read) reading(false); else await leave(); }
  else if ($('drawer').classList.contains('open')) drawer(false);
  else if (picked) pick(null);
  else if (searching) { endSearch(); renderHome(); }
  else if (place.k !== 'all') { place = { k: 'all' }; renderHome(); }
}
addEventListener('popstate', async () => {
  if (going) {
    if (depth() > target) return; // 사용자의 뒤로 가기가 먼저 도착했다. 되돌리던 것이 끝날 때까지 기다린다
    clearTimeout(going); going = 0;
  }
  else for (let n = layers(); n > depth(); n = layers()) { await closeTop(); if (layers() >= n) break; }
  arm();
});
const seen = new MutationObserver(arm);
for (const id of ['editor', 'sorter', 'drawer', 'pop', 'dlg']) seen.observe($(id), { attributes: true, attributeFilter: ['hidden', 'class', 'open'] });

/* ================= 팝업 메뉴 ================= */
const popEl = $('pop');
let popFor = null;
function pop(anchor, cls, ...nodes) {
  popEl.className = cls; popEl.replaceChildren(...nodes.flat().filter(Boolean));
  popEl.hidden = false; popFor = anchor;
  const a = anchor.getBoundingClientRect(), w = popEl.offsetWidth, ht = popEl.offsetHeight;
  popEl.style.left = Math.max(8, Math.min(innerWidth - w - 8, a.left + a.width / 2 - w / 2)) + 'px';
  popEl.style.top = Math.max(8, a.bottom + ht + 20 < innerHeight ? a.bottom + 14 : a.top - ht - 12) + 'px';
}
const closePop = () => { popEl.hidden = true; popFor = null; };
// 바깥을 누르면 닫는다. 이벤트는 막지 않으므로 종이를 누르면 바로 이어서 쓸 수 있다
document.addEventListener('pointerdown', e => { if (popFor && !popEl.contains(e.target) && !popFor.contains(e.target)) closePop(); }, true);
const toggle = (anchor, build) => popFor === anchor ? closePop() : build();
const menu = (anchor, items) => toggle(anchor, () => pop(anchor, 'menu', items.map(([t, fn, ic, on]) => {
  const b = h('button', { onclick: () => { closePop(); fn(); } }, t, ic && svg(ic));
  if (on !== undefined) b.setAttribute('aria-checked', on);
  return b;
})));

/* ================= 이전 내용 복구 ================= */
const oldPages = guard(async n => {
  if (S.note) await flush();
  const old = await listOld(n.id), at = t => new Date(t).toLocaleString('ko', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  const got = await historyBox(old.map(o => ({ o, canvas: thumb(o), label: at(o.at) })));
  if (!got) return;
  const page = { id: uid(), paper: got.paper, objs: got.objs };
  if (S.note) { commit([...S.pages, page]); goPage(S.pages.length - 1); }
  else {
    const meta = await getNote(n.id), pages = await loadPages(meta);
    await saveNote({ ...meta, order: [...pages.map(p => p.id), page.id], updated: Date.now() }, { changed: [page], base: { note: meta.rev, pages: new Map() } });
    await showHome();
  }
  toast('마지막 쪽에 넣었습니다');
});

/* ================= 도구 막대 ================= */
const COLORS = {
  color: [...INKS, '#e07b00', '#00838f', '#c2185b', '#6d4c41', '#777777', '#5fa8ff'],
  hlColor: ['#ffd84d', '#8fe38f', '#ff9fc0', '#8fd0ff', '#ffb163'], tapeColor: ['#ffd9a0', '#ffc4cf', '#bfe3c8', '#bcd9f7', '#d6cbf5'],
};
$('undo').onclick = undo; $('redo').onclick = redo;
const press = (b, v) => { b.setAttribute('aria-pressed', !!v); return b; };
const set = (key, v, tool) => { setCfg({ [key]: v }); if (tool && S.tool !== tool) setTool(tool); else options(); };
const seg = (key, map) => h('div', { className: 'seg' }, Object.entries(map).map(([v, t]) => press(h('button', { onclick: () => set(key, v), ...(t.label && { 'aria-label': t.label }) }, t.node ? t.node() : t), cfg[key] === v)));
const swatch = (key, c, tool) => { const b = press(h('button', { className: 'sw', 'aria-label': '색 ' + c, onclick: () => set(key, c, tool) }, h('i')), cfg[key] === c); b.style.setProperty('--c', c); return b; };
const palette = key => h('div', { className: 'pal' }, COLORS[key].map(c => swatch(key, c)),
  press(h('label', { className: 'sw custom' }, h('i'), h('input', { type: 'color', value: cfg[key], 'aria-label': '다른 색', onchange: e => set(key, e.target.value) })), !COLORS[key].includes(cfg[key])));
const dashIcon = d => () => { const t = h('template'); t.innerHTML = `<svg viewBox="0 0 44 10" aria-hidden="true"><path d="M3 5h38" stroke-dasharray="${d}"/></svg>`; return t.content.firstChild; };
/** 실제 필기와 같은 그리기 코드로 미리보기를 그린다 */
function sample(w, ht, o, z = 1) {
  const c = h('canvas', { width: w * 2, height: ht * 2 }), x = c.getContext('2d'), p = [], n = 40, m = Math.max(12, o.size * z / 2 + 6);
  for (let i = 0; i <= n; i++) { const t = i / n; p.push((m + t * (w - 2 * m)) / z, (ht / 2 + Math.sin(t * Math.PI * 2) * ht * (o.k === 'hl' ? 0 : -.2)) / z, o.size / 2 * (o.k === 'nib' ? .5 + .8 * Math.abs(Math.sin(t * 7 + .6)) : o.k === 'ball' ? .75 + .35 * Math.sin(t * Math.PI) : 1)); }
  x.scale(2 * z, 2 * z); drawStroke(x, { t: 's', k: o.k, c: o.c, p, d: o.d, u: o.size });
  c.style.width = w + 'px'; c.style.height = ht + 'px';
  return c;
}
function slider(key, min, max, step, label, demo) {
  const out = h('output', {}, cfg[key]), i = h('input', { type: 'range', min, max, step, 'aria-label': label });
  const fill = () => i.style.setProperty('--v', (i.value - min) / (max - min) * 100 + '%');
  i.value = cfg[key]; fill();
  const show = h('div', { className: 'demo' }), draw = () => demo && show.replaceChildren(demo());
  i.oninput = () => { setCfg({ [key]: +i.value }); out.textContent = i.value; fill(); draw(); };
  i.onchange = () => options();
  draw();
  return [demo && show, h('div', { className: 'slide' }, i, out)];
}
const penNow = () => ({ k: cfg.penKind, c: cfg.color, size: cfg.size, d: cfg.dash });
const same = (a, b) => a.k === b.k && a.c === b.c && a.size === b.size && a.d === b.d;
function favs() {
  const cur = penNow(), has = cfg.favs.some(f => same(f, cur));
  return h('div', { className: 'favs' },
    cfg.favs.map((f, i) => press(h('button', { className: 'fav', 'aria-label': `즐겨 쓰는 펜 ${i + 1}`, onclick: () => { setCfg({ penKind: f.k, color: f.c, size: f.size, dash: f.d }); setTool('pen'); } }, sample(38, 34, f, 1.3)), same(f, cur))),
    press(h('button', { className: 'ico star', 'aria-label': has ? '즐겨 쓰는 펜에서 빼기' : '즐겨 쓰는 펜에 넣기', disabled: !has && cfg.favs.length >= 12,
      onclick: () => set('favs', has ? cfg.favs.filter(f => !same(f, cur)) : [...cfg.favs, cur]) }, svg('star')), has));
}
function pens() {
  const el = h('div', { className: 'pens' }, Object.entries({ ball: '볼펜', nib: '만년필', pencil: '연필' }).map(([k, t]) => {
    const b = h('button', { 'aria-label': t, onclick: () => set('penKind', k) });
    b.innerHTML = `<svg aria-hidden="true"><use href="#p-${k}"/></svg>`;
    return press(b, cfg.penKind === k);
  }));
  el.style.setProperty('--tip', cfg.color);
  return el;
}
const act = (t, fn, cls = '') => h('button', { className: 'act ' + cls, onclick: () => { closePop(); fn(); } }, t);
const panels = {
  pen: () => [favs(), pens(), ...slider('size', .6, 10, .2, '굵기', () => sample(284, 46, penNow())),
    seg('dash', { solid: { label: '실선', node: dashIcon('none') }, dash: { label: '파선', node: dashIcon('7 6') }, dot: { label: '점선', node: dashIcon('.1 6') } }), palette('color')],
  hl: () => [...slider('hlSize', 6, 40, 1, '굵기', () => sample(284, 46, { k: 'hl', c: cfg.hlColor, size: cfg.hlSize })), seg('hlLine', { free: '자유롭게', line: '직선으로' }), palette('hlColor')],
  tape: () => [...slider('tapeSize', 14, 60, 1, '폭'), palette('tapeColor'), act('모두 떼기', () => allTapes(true)), act('모두 붙이기', () => allTapes(false))],
  eraser: () => [seg('eraserMode', { stroke: '획 전체', part: '닿은 곳만' }), seg('eraseOnly', { all: '모든 필기', hl: '형광펜만' }), ...slider('eraserSize', 5, 50, 1, '지우개 크기'),
    act('이 페이지 필기 모두 지우기', () => { const i = currentPage(); wipePage(S.pages[i]); }, 'warn')],
};
/** 지운 뒤에 더 썼어도 지운 것만 되살린다 */
function wipePage({ id, objs }) {
  if (!objs.some(o => o.t === 's')) return;
  commit(withPage(id, p => p.objs.filter(o => o.t !== 's')));
  toast('필기를 지웠습니다', '되돌리기', () => { if (pageIndex(id) >= 0) commit(withPage(id, p => [...objs, ...p.objs.filter(o => !objs.includes(o))])); });
}
let panel = null; // 열려 있는 도구 옵션
const showPanel = (anchor, t) => { const y = popEl.scrollTop; panel = t; pop(anchor, 'panel', panels[t]()); popEl.scrollTop = y; };
for (const b of $('tools').children) b.onclick = () => {
  const t = b.dataset.tool;
  if (S.tool !== t) { closePop(); setTool(t); } else if (panels[t]) toggle(b, () => showPanel(b, t));
};
$('add').onclick = () => menu($('add'), [['텍스트', () => emit('cmd', 'text')], ['수식', () => emit('cmd', 'formula')], ['함수 그래프', () => emit('cmd', 'graph')], ['사진', () => emit('cmd', 'image')], ['PDF', () => $('pickPdf').click()], ['제미나이에게 묻기', () => emit('cmd', 'ask')],
  ['자', () => { toggleRuler(); if (S.ruler) toast('두 손가락으로 돌리세요'); }, S.ruler && 'check', !!S.ruler], ...(S.clip ? [['붙여넣기', paste]] : [])]);
$('more').onclick = () => {
  const i = currentPage(), p = S.pages[i];
  menu($('more'), [['페이지 추가', guard(() => paperPage(i + 1))], ['종이 바꾸기', guard(() => changePaper(i))], [p.mark ? '북마크 해제' : '북마크', () => mark(i)],
    ['내보내기', share], ['이전 내용', () => oldPages(S.note)], ['설정', settings]]);
};
function options() {
  const hl = S.prevDraw === 'hl', key = hl ? 'hlColor' : 'color', tips = { pen: cfg.color, hl: cfg.hlColor, tape: cfg.tapeColor };
  for (const b of $('tools').children) { press(b, b.dataset.tool === S.tool); if (tips[b.dataset.tool]) b.style.setProperty('--tip', tips[b.dataset.tool]); }
  $('quick').replaceChildren(...COLORS[key].slice(0, 5).map(c => swatch(key, c, S.prevDraw)));
  if (popFor && panel && $('tools').contains(popFor)) { if (popFor.dataset.tool === S.tool) showPanel(popFor, panel); else closePop(); }
}
function sync() {
  if (S.note && document.activeElement !== $('title') && $('title').value !== S.note.title) $('title').value = S.note.title; // 다른 창에서 제목을 바꾼 경우
  $('undo').disabled = !S.undo.length; $('redo').disabled = !S.redo.length; if (!$('sorter').hidden) sorter(); }
on('tool', options);
on('change', sync);
on('save', m => { $('saveState').textContent = m === '저장됨' ? '' : m; });

/** 도구 막대 위치와 종이가 가려지지 않을 여백을 맞춘다 */
function layout() {
  const st = $('stage'), w = st.clientWidth, c = $('editor').classList;
  if (!w) return;
  const low = cfg.barPos === 'bottom' || (cfg.barPos === 'auto' && w < 940);
  c.toggle('narrow', w < 940); c.toggle('tiny', w < 600); c.toggle('low', low); c.toggle('high', !low);
  const bar = $('bar').getBoundingClientRect(), top = $('top').getBoundingClientRect().bottom;
  setInset(Math.round(low || S.read ? top : Math.max(top, bar.bottom)) + 10, low && !S.read ? Math.round(st.clientHeight - bar.top) + 10 : 14);
}
new ResizeObserver(layout).observe($('stage'));

/* 읽기 모드: 손가락이나 펜이 닿아도 써지지 않는다. 테이프는 떼어 볼 수 있다 */
function reading(on) {
  release(); // 쓰던 중이면 거기까지 마무리한다
  S.read = on; $('editor').classList.toggle('read', on);
  const b = $('readBtn'); b.replaceChildren(svg(on ? 'pen' : 'read')); b.setAttribute('aria-label', on ? '필기로 돌아가기' : '읽기 모드');
  if (S.note) { closePop(); radial.close(); select(null, []); layout(); setCam(S.cam.x, S.cam.y); }
}
$('readBtn').onclick = () => reading(!S.read);

/* ================= 선택 막대 ================= */
const TINT = ['s', 'f', 'x'];
function selbar() {
  const bar = $('selbar'), s = S.sel;
  if (!s || S.action?.sel) { bar.hidden = true; return; }
  const one = s.objs.length === 1 ? s.objs[0] : null, tint = s.objs.some(o => TINT.includes(o.t)), b = (t, c) => h('button', { onclick: () => emit('cmd', c) }, t);
  bar.replaceChildren(
    ...(one && 'fgx'.includes(one.t) ? [b('고치기', 'edit')] : []),
    ...(tint ? INKS.slice(0, 4).map(c => { const w = h('button', { className: 'sw', 'aria-label': '색 바꾸기 ' + c, onclick: () => mapSel(o => TINT.includes(o.t) ? { ...o, c } : { ...o }) }, h('i')); w.style.setProperty('--c', c); return w; }) : []),
    ...(canRotate() && s.objs.length > 1 ? [b('반듯하게', 'straight')] : []),
    ...(getKey() && !(one && 'fgx'.includes(one.t)) ? [b('묻기', 'ask')] : []), b('복제', 'dup'), b('복사', 'copy'), h('button', { className: 'ico', 'aria-label': '선택 삭제', onclick: () => emit('cmd', 'del') }, svg('trash')));
  bar.hidden = false;
  placeBar();
}
function placeBar() {
  if (!S.sel || $('selbar').hidden) return;
  const b = selBox(), t = topOf(pageIndex(S.sel.page)), { x, y, z } = S.cam, { W, H } = view(), bar = $('selbar'), w = bar.offsetWidth, bh = bar.offsetHeight;
  const top = (b[1] + t) * z + y - bh - (canRotate() ? 44 : 12), below = (b[3] + t) * z + y + 18;
  bar.style.left = Math.max(8, Math.min(W - w - 8, (b[0] + b[2]) / 2 * z + x - w / 2)) + 'px';
  bar.style.top = Math.max(S.inset.t, Math.min(H - S.inset.b - bh, top > S.inset.t ? top : below)) + 'px';
}
on('sel', selbar); on('view', placeBar);

/* ================= 명령 ================= */
const cmds = {
  copy() { if (S.sel) { S.clip = S.sel.objs; options(); toast('복사됨'); } },
  cut() { if (S.sel) { S.clip = S.sel.objs; mapSel(() => null); options(); } },
  del() { mapSel(() => null); },
  paste,
  dup() {
    if (!S.sel) return;
    const [, , r, b] = unionBox(S.sel.objs); // 종이 끝에서는 안쪽으로 옮겨 놓는다
    addObjs(S.sel.page, S.sel.objs.map(o => transform(o, 1, r + 20 > PW ? -20 : 20, b + 20 > PH ? -20 : 20)));
  },
  straight() { if (S.sel && canRotate()) straighten(); },
  async text() {
    const r = await textBox();
    if (r) { const l = layoutText(r.s, r.sz); insert({ t: 'x', ...r, c: cfg.color, ln: l.ln }, l.w, l.h); }
  },
  async formula() {
    const r = await formulaBox();
    if (r) insert({ t: 'f', tex: r.tex, svg: r.svg, c: cfg.color }, r.w, r.h);
  },
  async graph() { const r = await graphBox(); if (r) insert({ t: 'g', ...r }, 300, 300); },
  image() { $('pickImage').click(); },
  async ask() {
    if (!getKey() && !await keyBox()) return;
    const sel = S.sel, page = S.pages[sel ? pageIndex(sel.page) : currentPage()], { askBox } = await import('./ask.js');
    const r = await askBox(page, sel && selBox());
    if (r?.key) return await keyBox() ? cmds.ask() : undefined;
    if (r?.answer) return putAnswer(page.id, r.answer);
    if (!r?.tex) return;
    // 올가미로 고른 손글씨를 그대로 바꾼 것이면 그 자리에 바꿔 넣는다
    const swap = r.same && sel?.objs.every(o => o.t === 's'), f = await formulaBox(r.tex, swap);
    if (!f) return;
    const o = { t: 'f', tex: f.tex, svg: f.svg, c: cfg.color }, i = pageIndex(page.id);
    if (!swap || i < 0) return insert(o, f.w, f.h);
    const [l, t, , b] = unionBox(sel.objs), k = Math.min((PW - 30) / f.w, Math.max(1, Math.min(2.5, (b - t) / f.h * .9))), w = f.w * k, ht = f.h * k, gone = new Set(sel.objs);
    const made = { ...o, x: Math.max(0, Math.min(PW - w, l)), y: Math.max(0, Math.min(PH - ht, t)), w, h: ht };
    commit(withPage(page.id, p => [...p.objs.filter(q => !gone.has(q)), made]));
    select(page.id, [made]);
  },
  async edit() {
    const o = S.sel?.objs[0];
    if (!o) return;
    if (o.t === 'g') { const r = await graphBox(o); if (r) mapSel(q => ({ ...q, ...r })); return; }
    if (o.t === 'x') { const r = await textBox(o); if (r) mapSel(q => keepIn({ ...q, ...r, ...layoutText(r.s, r.sz) })); return; }
    const r = await formulaBox(o.tex);
    if (!r) return;
    const k = await scaleOf(o); // 사용자가 조절해 둔 크기 배율을 유지
    mapSel(q => keepIn({ ...q, tex: r.tex, svg: r.svg, w: r.w * k, h: r.h * k }));
  },
};
/** 고치다 커져서 종이 밖으로 나가면 안쪽으로 당긴다 */
const keepIn = o => ({ ...o, x: Math.max(0, Math.min(o.x, PW - o.w)), y: Math.max(0, Math.min(o.y, PH - o.h)) });
/** 답을 쪽의 빈 곳에 넣는다. 자리가 모자라거나 PDF 쪽이면 바로 뒤에 새 쪽을 만든다 */
async function putAnswer(id, text) {
  const note = S.note, { toObjs, paginate } = await import('./answer.js'), objs = await toObjs(text);
  if (S.note !== note || !objs.length) return;
  const i = Math.max(0, pageIndex(id)), p = S.pages[i], low = Math.max(25, ...p.objs.map(o => bbox(o)[3])) + 30, end = objs.at(-1);
  if (!p.objs.some(o => o.lock) && low + end.y + end.h < PH - 40) {
    addObjs(p.id, paginate(objs, 55, low)[0]);
    setCam(S.cam.x, S.inset.t + 40 - (topOf(i) + low) * S.cam.z);
  } else {
    const paper = ['grid', 'dots', 'lined'].includes(p.paper) ? p.paper : 'blank', made = paginate(objs).map(objs => ({ id: uid(), paper, objs }));
    commit([...S.pages.slice(0, i + 1), ...made, ...S.pages.slice(i + 1)]); goPage(i + 1);
  }
  toast('답을 노트에 넣었습니다');
}
const scaleOf = o => { const w = /<svg[^>]*?\swidth="([\d.]+)"/.exec(o.svg); return w ? o.w / (w[1] / 4) : 1; };
on('cmd', guard(c => S.note && !S.read && !S.action && cmds[c]?.()));
function insert(o, w, ht) {
  const i = currentPage(), [cx, cy] = viewCenter(i), k = Math.min(1, (PW - 40) / w, (PH - 40) / ht);
  w *= k; ht *= k;
  addObjs(S.pages[i].id, [{ ...o, ...(o.sz && { sz: o.sz * k }), x: Math.max(0, Math.min(PW - w, cx - w / 2)), y: Math.max(0, Math.min(PH - ht, cy - ht / 2)), w, h: ht }]);
}
const file = e => { const f = e.target.files[0]; e.target.value = ''; return f; };
$('pickImage').onchange = guard(async e => {
  const f = file(e);
  if (!f) return;
  const url = URL.createObjectURL(f), im = new Image();
  try { im.src = url; await im.decode(); } catch { throw new Error('열 수 없는 사진입니다'); } finally { URL.revokeObjectURL(url); }
  const k = Math.min(1, 1600 / Math.max(im.naturalWidth, im.naturalHeight)), c = h('canvas', { width: Math.round(im.naturalWidth * k), height: Math.round(im.naturalHeight * k) }), x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(im, 0, 0, c.width, c.height);
  insert({ t: 'i', src: c.toDataURL('image/jpeg', .85) }, 420, 420 * c.height / c.width);
});
$('pdfBtn').onclick = () => $('pickPdf').click();
/** PDF 와 백업은 한 번에 하나씩만 읽는다 */
let loading = false;
const loader = fn => guard(async e => {
  const f = file(e);
  if (!f) return;
  if (loading) throw new Error('앞의 파일을 가져오는 중입니다');
  loading = true;
  try { await fn(f); } finally { loading = false; }
});
$('pickPdf').onchange = loader(async f => {
  const note = S.note;
  toast('PDF 여는 중');
  const { pdfPages } = await import('./pdf.js'), pages = await pdfPages(f, (i, n) => toast(`${n}쪽 중 ${i}쪽 가져오는 중`));
  if (S.note !== note) throw new Error('노트가 바뀌어 가져오기를 멈췄습니다');
  if (note) { const i = currentPage() + 1; commit([...S.pages.slice(0, i), ...pages, ...S.pages.slice(i)]); goPage(i); }
  else await open(await make(f.name.replace(/\.pdf$/i, '').slice(0, 80) || 'PDF', pages));
  toast(`${pages.length}쪽 가져옴`);
});

/* ================= 페이지 ================= */
const thumbs = new WeakMap(), TW = 240;
let drawing = Promise.resolve();
// 화면에 보이는 쪽만 그린다. 쪽이 많은 PDF 도 바로 열린다
const eye = new IntersectionObserver(l => { for (const { isIntersecting, target } of l) if (isIntersecting) { eye.unobserve(target); target.draw(); } }, { rootMargin: '300px' });
function thumb(p) {
  if (thumbs.has(p)) return thumbs.get(p);
  const c = h('canvas', { width: TW, height: Math.round(TW * PH / PW) }), x = c.getContext('2d');
  const draw = () => { x.setTransform(TW / PW, 0, 0, TW / PW, 0, 0); drawPage(x, p); };
  // 사진과 PDF 는 한 장씩 차례로 펼친다. 한꺼번에 펼치면 메모리가 모자란다
  c.draw = () => { draw(); if (p.objs.some(o => o.t === 'i' || o.t === 'f')) drawing = drawing.then(() => ready(p.objs)).then(draw).catch(console.error); };
  eye.observe(c); thumbs.set(p, c);
  return c;
}
const mark = i => commit(S.pages.map((p, j) => j === i ? { ...p, mark: !p.mark } : p));
const changePaper = async i => { const t = await papersBox('종이 바꾸기', S.pages[i].paper); if (t) commit(S.pages.map((p, j) => j === i ? { ...p, paper: t } : p)); };
const paperPage = async at => { const t = await papersBox('페이지 추가', S.pages[Math.max(0, at - 1)].paper); if (t) { $('sorter').hidden = true; addPage(at, t); } };
let onlyMarks = false;
function sorter() {
  const cur = currentPage(), y = $('sorter').scrollTop, close = () => { $('sorter').hidden = true; };
  const swap = (i, j) => { const a = [...S.pages]; [a[i], a[j]] = [a[j], a[i]]; commit(a); };
  const list = S.pages.map((p, i) => [p, i]).filter(([p]) => !onlyMarks || p.mark);
  const tab = (t, v) => press(h('button', { onclick: () => { onlyMarks = v; sorter(); } }, t), onlyMarks === v);
  $('sorter').replaceChildren(
    h('header', {}, h('button', { className: 'ico', 'aria-label': '페이지 목록 닫기', onclick: close }, svg('back')), h('h2', {}, `${S.pages.length}쪽`), h('div', { className: 'seg' }, tab('전체', false), tab('북마크', true))),
    list.length ? h('div', { className: 'leaves' }, list.map(([p, i]) => h('div', { className: 'leaf' + (i === cur ? ' cur' : '') },
      h('button', { className: 'go', 'aria-label': `${i + 1}쪽으로 이동`, onclick: () => { goPage(i); close(); } }, thumb(p)),
      p.mark && (() => { const m = svg('mark'); m.classList.add('flag'); return m; })(),
      h('div', {}, String(i + 1), h('button', { className: 'ico', 'aria-label': `${i + 1}쪽 메뉴`, onclick: e => menu(e.currentTarget, [
        [p.mark ? '북마크 해제' : '북마크', () => mark(i)], ...(i ? [['앞으로 옮기기', () => swap(i, i - 1)]] : []), ...(i < S.pages.length - 1 ? [['뒤로 옮기기', () => swap(i, i + 1)]] : []),
        ['복제', () => commit([...S.pages.slice(0, i + 1), { ...p, id: uid() }, ...S.pages.slice(i + 1)])], ['종이 바꾸기', guard(() => changePaper(i))],
        ...(S.pages.length > 1 ? [['삭제', () => {
          const note = S.note;
          select(null, []); commit(S.pages.filter(q => q !== p));
          // 그사이 더 썼어도 지운 쪽만 되살린다
          toast('페이지 삭제됨', '되돌리기', () => { if (S.note === note && !S.pages.some(q => q.id === p.id)) commit([...S.pages.slice(0, i), p, ...S.pages.slice(i)]); });
        }]] : [])]) }, svg('more')))))) : h('p', { className: 'empty' }, '북마크한 페이지 없음'),
    h('button', { className: 'glass add', onclick: guard(() => paperPage(currentPage() + 1)) }, '페이지 추가'));
  $('sorter').scrollTop = y;
}
$('pagesBtn').onclick = () => { onlyMarks = false; $('sorter').hidden = false; sorter(); $('sorter').querySelector('.cur')?.scrollIntoView({ block: 'center' }); };

/* ================= 내보내기·백업·설정 ================= */
// 사진이 많으면 한 문자열에 다 담을 수 없으므로 노트마다 나눠서 만든다
const pack = list => new Blob(['{"app":"monun","version":1,"notes":[', ...list.flatMap((n, i) => [i ? ',' : '', n instanceof Blob ? n : JSON.stringify(n)]), ']}'], { type: 'application/json' });
const bare = pages => pages.map(({ paper, objs, mark }) => ({ paper, objs, ...(mark && { mark }) }));
const share = guard(async () => {
  const kind = await exportBox(), name = S.note?.title || '노트';
  if (!kind) return;
  toast('만드는 중');
  if (kind === 'pdf') await deliver(await toPDF(S.pages, (i, n) => n > 3 && toast(`${n}쪽 중 ${i}쪽 만드는 중`)), name + '.pdf');
  else if (kind === 'png') await deliver(await toPNG(S.pages[currentPage()]), `${name} ${currentPage() + 1}.png`);
  else await deliver(pack([{ title: name, pages: bare(S.pages) }]), name + '.monun.json');
});
const exportAll = guard(async () => {
  await flush();
  const all = [], names = new Map((await listFolders()).map(f => [f.id, f.name]));
  for (const n of await listNotes()) if (!n.trash) all.push(new Blob([JSON.stringify({ title: n.title, updated: n.updated, fav: !!n.fav, folder: names.get(n.folder) ?? null, pages: bare(await loadPages(n)) })]));
  if (!all.length) return toast('백업할 노트 없음');
  await deliver(pack(all), `모눈 백업 ${new Date().toISOString().slice(0, 10)}.monun.json`);
});
$('pickBackup').onchange = loader(async f => {
  toast('백업 확인하는 중');
  let total = 0, n = 0;
  const want = new Set();
  for await (const q of readBackup(f)) { total++; if (q.folder) want.add(q.folder); } // 하나라도 잘못됐으면 아무것도 넣지 않는다
  await editFolders(l => [...l, ...[...want].filter(n => !l.some(q => q.name === n)).map((name, i) => ({ id: uid(), name, c: FOLDS[(l.length + i) % FOLDS.length] }))]);
  const ids = new Map((await listFolders()).map(q => [q.name, q.id]));
  navigator.storage?.persist?.().catch(() => {});
  try {
    for await (const q of readBackup(f)) {
      if (total > 3) toast(`노트 ${total}개 중 ${n + 1}개 불러오는 중`);
      const pages = q.pages.map(p => ({ ...p, id: uid(), paper: Object.hasOwn(PAPERS, p.paper) ? p.paper : 'blank' }));
      await saveNote({ id: uid(), title: q.title, fav: !!q.fav, folder: ids.get(q.folder) ?? null, order: pages.map(p => p.id), updated: Math.min(q.updated ?? Infinity, Date.now()), ...await makeThumb(pages[0]) }, { changed: pages });
      n++;
    }
  } catch (e) { if (S.note === null) await showHome(); throw n ? new Error(`${total}개 중 ${n}개만 불러왔습니다. ${say(e)}`) : e; }
  if (S.note && !await closeNote()) return;
  place = { k: 'all' }; await showHome();
  toast(`노트 ${n}개 불러옴`);
});
async function settings() {
  await settingsBox({ onExport: exportAll, onImport: () => $('pickBackup').click(), papers: papersBox, account, state: cloudWords });
  layout();
}

/* ================= 계정 ================= */
function cloudWords() {
  if (state.k === 'busy') return '동기화 중' + (state.msg && ` (${state.msg})`);
  if (state.k === 'bad') return state.msg;
  const m = Math.floor((Date.now() - state.at) / 6e4), when = !state.at ? '' : m < 1 ? '방금 동기화함' : m < 60 ? `${m}분 전에 동기화함` : `${new Date(state.at).toLocaleString('ko', { month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' })}에 동기화함`;
  return state.k === 'wait' ? ['연결되면 동기화', when].filter(Boolean).join(', ') : when;
}
const account = guard(async () => {
  if (!me()) {
    if (await loginBox()) { navigator.storage?.persist?.().catch(() => {}); toast('로그인했습니다. 노트를 맞추는 중'); syncNow(); }
    return renderDrawer();
  }
  await flush();
  const go = await accountBox(cloudWords, state.apart, fn => on('sync', fn));
  if (go === 'sync') { await syncNow(); toast(state.k === 'ok' ? '동기화했습니다' : cloudWords()); return account(); }
  if (go === 'pw') { if (await passwordBox()) toast('비밀번호를 바꿨습니다'); return account(); }
  if (go !== 'out') return undefined;
  const how = await logoutBox();
  if (!how) return account();
  if (S.note && !await closeNote()) return undefined;
  if (how === 'wipe') toast('올리지 않은 노트가 있는지 확인하는 중');
  await signOff(how === 'wipe');
  place = { k: 'all' }; await showHome();
  toast('로그아웃했습니다');
});
on('sync', () => { const el = $('account')?.querySelector('small'); if (el && me()) el.textContent = cloudWords(); else renderDrawer(); });
/** 메일의 링크나 Google 에서 돌아왔을 때 */
const arrive = guard(async () => {
  const r = await comeBack();
  if (!r) return;
  renderDrawer(); toast('로그인했습니다. 노트를 맞추는 중'); syncNow();
  if (r.why === 'reset' && await passwordBox()) toast('비밀번호를 바꿨습니다');
});

/* ================= 시작 ================= */
let freshApp = () => {};
addEventListener('visibilitychange', () => { if (document.hidden) park().then(syncNow, console.error); else { homeAgain(); freshApp(); } });
let drawn = 0, later = 0;
/** 바뀐 목록을 따라 그린다. 노트를 줄줄이 받을 때는 1초에 한 번만 */
const homeAgain = () => {
  clearTimeout(later);
  if (Date.now() - drawn < 1000) { later = setTimeout(homeAgain, 1000); return; }
  drawn = Date.now();
  if (!$('home').hidden && !document.querySelector('dialog[open]')) showHome(true).catch(console.error);
};
on('saved-elsewhere', homeAgain);
addEventListener('pagehide', () => flush());
initInput(); options();
showHome().then(arrive).then(() => { if (me()) nudge(1); }).catch(e => { console.error(e); $('grid').replaceChildren(h('p', { className: 'empty' }, '저장소를 열 수 없습니다. 시크릿 창이라면 일반 창에서 여세요.')); });

if ('serviceWorker' in navigator) {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js').then(reg => {
    const offer = w => toast('새 버전', '업데이트', async () => { await flush(); w.postMessage('skip'); });
    if (reg.waiting && had) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && had) offer(w); });
    });
    // 앱을 며칠씩 켜 두어도 새 버전을 알 수 있게 가끔 확인한다
    let at = Date.now();
    freshApp = () => { if (Date.now() - at > 36e5) { at = Date.now(); reg.update().catch(() => {}); } };
  }).catch(e => console.warn('오프라인 기능을 켜지 못함', e));
  navigator.serviceWorker.addEventListener('controllerchange', async () => { if (had) { await flush(); if (!unsaved()) location.reload(); } }); // 저장하지 못한 내용이 있으면 새로고침하지 않는다
}
