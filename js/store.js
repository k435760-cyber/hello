// IndexedDB: notes(메타) / pages(내용)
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
export const deleteNote = note => tx(async (n, p) => {
  n.delete(note.id);
  for (const key of [note.id, OLD + note.id]) for (const id of await req(p.index('note').getAllKeys(key))) p.delete(id);
});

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
