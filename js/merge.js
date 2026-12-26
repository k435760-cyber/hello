// 두 기기의 내용을 합치는 규칙. base = 마지막으로 서버와 맞춘 상태, mine = 이 기기, theirs = 서버
export const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const FIELDS = ['title', 'fav', 'folder', 'trash'];
export const metaOf = n => ({ title: n.title, fav: !!n.fav, folder: n.folder ?? null, trash: n.trash ?? null, updated: n.updated ?? 0, order: n.order });

/** 한쪽만 바꾼 값은 그쪽을, 둘 다 바꿨으면 나중에 고친 쪽을 쓴다. edited: 각 쪽이 내용을 고쳤는지 */
export function mergeMeta(base, mine, theirs, edited = {}) {
  const out = {};
  for (const k of FIELDS) {
    const m = !same(mine[k], base?.[k]), t = !same(theirs[k], base?.[k]);
    out[k] = m && (!t || mine.updated > theirs.updated) ? mine[k] : theirs[k];
  }
  // 한 기기에서 휴지통에 넣은 노트를 다른 기기에서 계속 썼으면 되살린다
  if (out.trash && !(mine.trash && theirs.trash) && (mine.trash ? edited.theirs : edited.mine)) out.trash = null;
  return { ...out, updated: Math.max(mine.updated, theirs.updated) };
}
/** 쪽 순서. 한쪽에만 있는 쪽은 그쪽에서 바로 앞에 있던 쪽 뒤에 넣는다. 지워진 쪽은 부르는 쪽에서 거른다 */
export function mergeOrder(base, mine, theirs) {
  const [a, b] = same(theirs, base) ? [mine, theirs] : [theirs, mine], out = [...a];
  b.forEach((id, i) => { if (!out.includes(id)) out.splice(out.indexOf(b[i - 1]) + 1, 0, id); });
  return out;
}
/** 폴더 목록. moved: 이름이 같아 합친 폴더 (이 기기의 id → 서버의 id) */
export function mergeFolders(base, mine, theirs) {
  const by = l => new Map(l.map(f => [f.id, f])), b = by(base), m = by(mine), t = by(theirs), list = [], moved = new Map();
  for (const f of theirs) {
    const q = m.get(f.id), o = b.get(f.id);
    if (!q && o && same(o, f)) continue; // 이 기기에서 지웠다
    list.push(q && !same(q, o) ? q : f);
  }
  for (const f of mine) {
    if (t.has(f.id) || (b.has(f.id) && same(f, b.get(f.id)))) continue; // 이미 넣었거나 다른 기기에서 지웠다
    const twin = !b.has(f.id) && theirs.find(q => q.name === f.name && list.some(l => l.id === q.id));
    if (twin) moved.set(f.id, twin.id); else list.push(f);
  }
  return { list, moved };
}

/* 서버에서 온 값은 모양을 확인하고 쓴다 */
const ID = /^[A-Za-z0-9_-]{1,80}$/, text = (v, d) => (typeof v === 'string' && v.trim().slice(0, 80)) || d, num = v => Number.isFinite(v) ? v : null;
export const okId = v => typeof v === 'string' && ID.test(v);
export function tidyRow(r) {
  const m = r.meta ?? {}, pages = r.pages ?? {}, ids = Object.keys(pages);
  if (!ids.length || !ids.every(id => okId(id) && okId(pages[id]))) return null;
  const order = [...new Set(Array.isArray(m.order) ? m.order : [])].filter(id => typeof id === 'string' && Object.hasOwn(pages, id));
  return { ver: r.ver, pages, meta: { title: text(m.title, '제목 없음'), fav: !!m.fav, folder: okId(m.folder) ? m.folder : null, trash: num(m.trash), updated: num(m.updated) ?? 0, order: [...order, ...ids.filter(id => !order.includes(id))] } };
}
export const tidyFolders = l => (Array.isArray(l) ? l : []).filter(f => okId(f?.id)).map(f => ({ id: f.id, name: text(f.name, '폴더'), c: /^#[\da-f]{6}$/i.test(f.c) ? f.c : '#7b7f88' }));
