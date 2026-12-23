// IndexedDB: notes(메타) / pages(내용)
let db;
const open = () => db ??= new Promise((ok, no) => {
  const r = indexedDB.open('monun', 1);
  r.onupgradeneeded = () => {
    r.result.createObjectStore('notes', { keyPath: 'id' });
    r.result.createObjectStore('pages', { keyPath: 'id' }).createIndex('note', 'note');
  };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => { db = null; no(r.error); };
});
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
async function tx(fn) {
  const t = (await open()).transaction(['notes', 'pages'], 'readwrite');
  const done = new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
  fn(t.objectStore('notes'), t.objectStore('pages'));
  return done;
}
const store = async n => (await open()).transaction(n).objectStore(n);

export const uid = () => crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2);
export const listNotes = async () => (await req((await store('notes')).getAll())).sort((a, b) => b.updated - a.updated);

export async function loadPages(note) {
  const all = await req((await store('pages')).index('note').getAll(note.id));
  const by = new Map(all.map(p => [p.id, p]));
  return note.order.map(id => by.get(id)).filter(Boolean);
}
/** 바뀐 페이지만 쓴다. 메타와 페이지는 한 트랜잭션이라 반쪽 저장이 없다. */
export const saveNote = (note, changed = [], removed = []) => tx((n, p) => {
  n.put(note);
  for (const c of changed) p.put({ ...c, note: note.id });
  for (const id of removed) p.delete(id);
});
export const deleteNote = note => tx((n, p) => { n.delete(note.id); for (const id of note.order) p.delete(id); });

const DEFAULTS = {
  finger: 'auto', penSeen: false, palm: 60, pressure: 1,
  sideButton: 'eraser', buttonClick: 'toggleEraser', doubleTap: 'none',
  longPress: true, holdShape: true, fastInk: false, scratch: true, fingerTaps: true,
  penKind: 'ball', color: '#1a1a1a', hlColor: '#ffd84d', size: 2.4, hlSize: 16, eraserSize: 14, eraserMode: 'stroke', paper: 'grid',
};
let saved = {};
try { saved = JSON.parse(localStorage.getItem('monun') || '{}'); } catch { /* 손상된 설정은 기본값으로 */ }
// 1판의 기본값(더블탭·저지연)은 필기를 지우거나 가릴 수 있어 저장된 값도 한 번 되돌린다
if (saved.rev !== 2) { delete saved.doubleTap; delete saved.fastInk; saved.rev = 2; }
export const cfg = { ...DEFAULTS, ...saved };
export function setCfg(patch) {
  Object.assign(cfg, patch);
  try { localStorage.setItem('monun', JSON.stringify(cfg)); } catch { /* 저장 불가 환경 */ }
}
