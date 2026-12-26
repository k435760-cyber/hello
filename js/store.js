// IndexedDB: notes(메타) / pages(내용)
import { same, metaOf, mergeMeta, mergeOrder, mergeFolders, tidyFolders } from './merge.js';
let db;
const open = () => db ??= new Promise((ok, no) => {
  const r = indexedDB.open('monun', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('notes', { keyPath: 'id' });
    r.result.createObjectStore('pages', { keyPath: 'id' }).createIndex('note', 'note');
  };
  r.onsuccess = () => {
    // 앱이 뒤로 가 있는 동안 브라우저가 연결을 끊을 수 있다. 다음에 쓸 때 새로 연다
    r.result.onclose = () => { db = null; };
    r.result.onversionchange = () => { r.result.close(); db = null; };
    ok(r.result);
  };
  r.onerror = () => { db = null; no(r.error); };
});
async function begin(names, mode) {
  try { return (await open()).transaction(names, mode); }
  catch (e) { if (e?.name !== 'InvalidStateError') throw e; db = null; return (await open()).transaction(names, mode); }
}
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function tx(fn) {
  const t = await begin(['notes', 'pages'], 'readwrite');
  return new Promise((ok, no) => {
    let out;
    t.oncomplete = () => ok(out); t.onerror = t.onabort = () => no(t.error);
    // 도중에 오류가 나면 전부 되돌린다. 반쪽 저장은 없다.
    fn(t.objectStore('notes'), t.objectStore('pages')).then(v => { out = v; }, e => { no(e); try { t.abort(); } catch { /* 이미 끝남 */ } });
  });
}
const store = async n => (await begin(n)).objectStore(n);

const FOLDERS = '~folders'; // 폴더 목록은 notes 저장소의 특별한 레코드 하나에 둔다
export const uid = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
export const listNotes = async () => (await req((await store('notes')).getAll())).filter(n => n.id !== FOLDERS).sort((a, b) => b.updated - a.updated);

export const getNote = async id => req((await store('notes')).get(id));

export async function loadPages(note) {
  const by = new Map((await req((await store('pages')).index('note').getAll(note.id))).map(p => [p.id, p]));
  const list = note.order.map(id => by.get(id)).filter(Boolean);
  // 목록에서 빠졌지만 저장소에 남아 있는 쪽도 잃어버리지 않게 뒤에 붙인다
  return [...list, ...[...by.values()].filter(p => !note.order.includes(p.id))];
}

/* 이전 내용: 'old:<노트>' 라는 이름 아래 따로 보관한다. d = 많이 지워짐, t = 10분마다 */
const OLD = 'old:', KEEP = { d: 10, t: 5 }, lastOld = new Map();
async function keepOld(store, noteId, rec, next) {
  if (!rec?.objs.length) return;
  const lost = rec.objs.length - (next?.objs.length ?? 0), now = Date.now();
  const kind = !next || lost >= Math.max(5, rec.objs.length * .3) ? 'd' : now - (lastOld.get(rec.id) ?? 0) > 6e5 ? 't' : null;
  if (!kind) return;
  lastOld.set(rec.id, now);
  store.put({ paper: rec.paper, objs: rec.objs, at: now, note: OLD + noteId, id: `${OLD}${noteId}|${kind}|${now}|${uid()}` });
  const keys = (await req(store.index('note').getAllKeys(OLD + noteId))).filter(k => k.includes(`|${kind}|`)).sort();
  for (const k of keys.slice(0, -KEEP[kind])) store.delete(k);
}
export const listOld = async noteId => (await req((await store('pages')).index('note').getAll(OLD + noteId))).sort((a, b) => b.at - a.at);

/**
 * 바뀐 쪽만 쓴다. base 는 이 창이 마지막으로 본 판(rev).
 * 그 사이 다른 창이 저장했으면 덮어쓰지 않는다: 양쪽이 같은 쪽을 고쳤을 때 이 창의 것은 사본으로 남긴다.
 */
export const saveNote = (note, { changed = [], removed = [], all = changed, own, base = { pages: new Map() } } = {}) => tx(async (n, p) => {
  const cur = await req(n.get(note.id)), rev = uid(), conflict = !!cur && cur.rev !== base.note;
  const put = (c, id = c.id) => p.put({ ...c, id, note: note.id, rev });
  let order = conflict ? [...cur.order] : note.order;
  if (!cur) all.forEach(c => put(c)); // 새 노트이거나 다른 창에서 삭제된 노트
  else {
    for (const c of changed) {
      const rec = await req(p.get(c.id)), clash = conflict && rec && rec.rev !== base.pages.get(c.id);
      let id = c.id;
      if (clash) id = uid(); else await keepOld(p, note.id, rec, c);
      put(c, id);
      if (!order.includes(id)) { const at = order.indexOf(c.id); order = at < 0 ? [...order, id] : [...order.slice(0, at + 1), id, ...order.slice(at + 1)]; }
    }
    for (const id of removed) {
      const rec = await req(p.get(id));
      if (conflict && rec && rec.rev !== base.pages.get(id)) continue;
      await keepOld(p, note.id, rec, null);
      p.delete(id); order = order.filter(o => o !== id);
    }
  }
  // own: 편집기가 바꾼 항목만 쓴다. 폴더·즐겨찾기처럼 목록에서 바꾼 값은 건드리지 않는다
  const meta = cur && own ? { ...cur, ...Object.fromEntries(own.map(k => [k, note[k]])), ...(changed.length && cur.trash && { trash: null }) } : note; // 휴지통에 넣은 노트를 계속 쓰면 되살린다
  n.put({ ...meta, order, rev });
  return { rev, conflict };
});
export const patchNotes = (ids, patch) => tx(async n => {
  for (const id of ids) { const cur = await req(n.get(id)); if (cur) n.put({ ...cur, ...patch }); }
});
export const listFolders = async () => (await req((await store('notes')).get(FOLDERS)))?.list ?? [];
/** fn(지금 목록) → 새 목록. 폴더가 없어져도 안에 있던 노트는 남는다. */
export const editFolders = fn => tx(async n => {
  const list = fn((await req(n.get(FOLDERS)))?.list ?? []), ids = new Set(list.map(f => f.id));
  n.put({ id: FOLDERS, list });
  for (const note of await req(n.getAll())) if (note.folder && !ids.has(note.folder)) n.put({ ...note, folder: null });
});
/** user: 이 계정의 서버에서도 지우도록 표시를 남긴다 */
export const deleteNote = (note, user) => tx(async (n, p) => {
  n.delete(note.id);
  for (const key of await req(p.index('note').getAllKeys(ANY))) {
    if (!key.endsWith('|' + note.id)) continue;
    if (key === syncId(user, note.id)) p.put({ ...await req(p.get(key)), gone: true }); else p.delete(key);
  }
  for (const key of [note.id, OLD + note.id]) for (const id of await req(p.index('note').getAllKeys(key))) p.delete(id);
});

/* ---------- 동기화 ----------
   서버와 마지막으로 맞춘 상태를 pages 저장소의 'sync:<사용자>' 아래에 노트마다 하나씩 둔다. 노트와 한 번에 쓰므로 어긋나지 않는다.
   { ver 서버의 판, rev 그때 이 기기의 판(남은 변경이 있으면 null), meta, pages: { 쪽: { f 서버의 파일, r 이 기기의 판 } }, gone 여기서 완전히 지움 } */
const SYNC = 'sync:', syncId = (user, id) => `${SYNC}${user}|${id}`, ANY = globalThis.IDBKeyRange?.bound(SYNC, SYNC + '\uffff');
const putBase = (p, user, id, b) => p.put({ ver: b.ver, rev: b.rev ?? null, meta: b.meta, pages: b.pages ?? {}, ...(b.gone && { gone: true }), id: syncId(user, id), note: SYNC + user });
/** mine: 노트 → 맞춘 상태, others: 다른 계정에 올린 노트들 */
export async function bases(user) {
  const at = (await store('pages')).index('note'), [list, keys] = await Promise.all([req(at.getAll(SYNC + user)), req(at.getAllKeys(ANY))]), mark = syncId(user, '');
  return { mine: new Map(list.map(b => [b.id.slice(mark.length), b])), others: new Set(keys.filter(k => !k.startsWith(mark)).map(k => k.slice(k.indexOf('|') + 1))) };
}
export const setBase = (user, id, b) => tx(async (n, p) => {
  if (!b) p.delete(syncId(user, id)); else putBase(p, user, id, { ...b, gone: !await req(n.getKey(id)) }); // 올리는 사이에 지운 노트는 서버에서도 지우게 한다
});
/** 노트의 정보, 맞춘 상태, 쪽 이름들을 한 번에 읽는다 */
export async function peek(user, id) {
  const t = await begin(['notes', 'pages'], 'readonly'), p = t.objectStore('pages');
  const [note, base, keys] = await Promise.all([req(t.objectStore('notes').get(id)), req(p.get(syncId(user, id))), req(p.index('note').getAllKeys(id))]);
  return { note, base, keys };
}
export const getPage = async id => req((await store('pages')).get(id));

/**
 * 서버의 내용(R)을 이 기기의 것과 합친다. got: 내려받은 쪽들, copyOf(쪽) → 비교할 모양.
 * 같은 쪽을 양쪽에서 고쳤으면 서버의 것을 제자리에 두고 이 기기의 것은 바로 뒤에 사본으로 남긴다.
 * 결과: { clash 사본이 생겼는지, fresh 첫 쪽이 바뀌었는지 }, 내려받지 않은 쪽이 필요해졌으면 null
 */
export const pullNote = (user, id, R, got, copyOf) => tx(async (n, p) => {
  const cur = await req(n.get(id)), B = cur && await req(p.get(syncId(user, id))), was = B?.pages ?? {}, rev = uid();
  const revs = new Map(), pages = {}, copies = new Map(), wrote = new Set(), drop = new Set();
  if (cur) for (const k of await req(p.index('note').getAllKeys(id))) revs.set(k, (await req(p.get(k))).rev ?? null);
  const mine = k => !was[k] || revs.get(k) !== was[k].r, news = Object.entries(R.pages).filter(([k, f]) => was[k]?.f !== f);
  if (news.some(([k]) => !got.has(k))) return null;
  for (const [k, f] of Object.entries(R.pages)) if (was[k]?.f === f) pages[k] = was[k];
  for (const [k, f] of news) {
    const rec = await req(p.get(k)), page = got.get(k);
    if (rec && rec.note !== id) throw new Error('서버의 노트를 읽지 못했습니다');
    if (rec && mine(k)) {
      if (same(copyOf(rec), page)) { pages[k] = { f, r: rec.rev ?? null }; continue; }
      const copy = uid();
      p.put({ ...rec, id: copy, rev }); copies.set(k, copy);
    } else await keepOld(p, id, rec, page);
    p.put({ ...page, id: k, note: id, rev }); wrote.add(k); pages[k] = { f, r: rev };
  }
  for (const k in was) if (!Object.hasOwn(R.pages, k) && revs.has(k) && !mine(k)) drop.add(k);
  const have = new Set([...revs.keys(), ...wrote, ...copies.values()].filter(k => !drop.has(k)));
  if (have.size) for (const k of drop) { await keepOld(p, id, await req(p.get(k)), null); p.delete(k); }
  else for (const k of drop) have.add(k); // 양쪽에서 서로 다른 쪽을 지워 한 쪽도 남지 않으면 지우지 않는다
  const order = mergeOrder(B?.meta.order ?? [], cur?.order ?? [], R.meta.order).flatMap(k => copies.has(k) ? [k, copies.get(k)] : [k]).filter(k => have.has(k));
  for (const k of have) if (!order.includes(k)) order.push(k);
  const edited = { mine: [...revs.keys()].some(mine) || Object.keys(was).some(k => !revs.has(k)), theirs: news.length > 0 || Object.keys(was).some(k => !Object.hasOwn(R.pages, k)) };
  const meta = cur ? mergeMeta(B?.meta, metaOf(cur), R.meta, edited) : R.meta, fresh = wrote.has(order[0]) || order[0] !== cur?.order[0];
  const next = { ...cur, id, ...meta, order, rev, ...(fresh && { stale: true }) };
  n.put(next);
  putBase(p, user, id, { ...R, rev: !edited.mine && same(metaOf(next), R.meta) ? rev : null, pages });
  return { clash: copies.size > 0, fresh };
});
/** 목록 그림. 그리는 사이에 첫 쪽이 바뀌었으면 넣지 않는다 */
export const putThumb = (id, page, pic) => tx(async (n, p) => {
  const cur = await req(n.get(id)), rec = cur && await req(p.get(page.id));
  if (cur?.order[0] === page.id && rec?.rev === page.rev) n.put({ ...cur, ...pic, stale: false });
});
export const pullFolders = (user, R) => tx(async (n, p) => {
  const B = await req(p.get(syncId(user, FOLDERS))), mine = tidyFolders((await req(n.get(FOLDERS)))?.list);
  const { list, moved } = mergeFolders(B?.meta.list ?? [], mine, R.meta.list), ids = new Set(list.map(f => f.id));
  n.put({ id: FOLDERS, list });
  for (const note of await req(n.getAll())) {
    const to = moved.get(note.folder) ?? note.folder;
    if (note.folder && (to !== note.folder || !ids.has(to))) n.put({ ...note, folder: ids.has(to) ? to : null });
  }
  putBase(p, user, FOLDERS, { ver: R.ver, meta: R.meta });
  return !same(list, mine);
});
export { FOLDERS };

const DEFAULTS = {
  finger: 'auto', penSeen: false, palm: 60, pressure: 1,
  sideButton: 'eraser', buttonClick: 'toggleEraser', doubleTap: 'none',
  longPress: true, holdShape: true, fastInk: false, scratch: true, fingerTaps: true,
  penKind: 'ball', color: '#1a1a1a', hlColor: '#ffd84d', size: 2.4, hlSize: 16, eraserSize: 14, eraserMode: 'stroke', eraseOnly: 'all', paper: 'grid',
  dash: 'solid', hlLine: 'free', tapeColor: '#ffd9a0', tapeSize: 26, favs: [], barPos: 'auto', sort: 'updated', layout: 'grid', gemini: 'flash',
};
let saved;
try { saved = JSON.parse(localStorage.getItem('monun')); } catch { /* 손상된 설정은 기본값으로 */ }
// 종류가 맞는 값만 쓴다. 설정이 망가져도 앱은 열려야 한다
saved = Object.fromEntries(Object.entries(saved ?? {}).filter(([k, v]) => k === 'rev' || (Object.hasOwn(DEFAULTS, k) && v !== null && typeof v === typeof DEFAULTS[k])));
if (!Array.isArray(saved.favs)) delete saved.favs;
saved.favs &&= saved.favs.filter(f => f && typeof f.k === 'string' && typeof f.c === 'string' && Number.isFinite(f.size));
// 1판의 기본값(더블탭·저지연)은 필기를 지우거나 가릴 수 있어 저장된 값도 한 번 되돌린다
if (saved.rev !== 2) { delete saved.doubleTap; delete saved.fastInk; saved.rev = 2; }
export const cfg = { ...DEFAULTS, ...saved };
export function setCfg(patch) {
  Object.assign(cfg, patch);
  try { localStorage.setItem('monun', JSON.stringify(cfg)); } catch { /* 저장 불가 환경 */ }
}
