// 노트 백업·동기화. 노트마다 먼저 서버의 변경을 내려받아 합치고, 그다음 이 기기의 변경을 올린다
import { S, on, emit, makeThumb } from './editor.js';
import { listNotes, listFolders, deleteNote, bases, setBase, peek, getPage, pullNote, putThumb, pullFolders, editFolders, FOLDERS } from './store.js';
import { me, cloud, onGone, signOut, fail } from './cloud.js';
import { cleanPage } from './export.js';
import { same, metaOf, tidyRow, tidyFolders, okId } from './merge.js';

/** k: off(로그인 안 함) busy ok wait(연결 기다림) bad */
export const state = { k: me() ? 'wait' : 'off', at: +localStorage.getItem('monun-synced') || 0, msg: '', apart: 0 };
const tell = patch => { Object.assign(state, patch); emit('sync', state); };
const wire = 'BroadcastChannel' in window ? new BroadcastChannel('monun') : null; // 열려 있는 편집기와 목록이 따라온다

const bare = ({ paper, objs, mark }) => ({ paper, objs, ...(mark && { mark: true }) });
const shape = rec => { try { return cleanPage(rec); } catch { return null; } };
/** 여러 개를 네 개씩 나눠 한다 */
async function each(list, fn) {
  const q = [...list];
  await Promise.all(Array.from({ length: 4 }, async () => { while (q.length) await fn(q.shift()); }));
}

/* 올리다 끊기면 아무 노트도 가리키지 않는 파일이 남는다. 그런 노트를 적어 두었다가 하루 뒤에 치운다 */
const LOOSE = 'monun-loose', loose = () => { try { return new Map(Object.entries(JSON.parse(localStorage.getItem(LOOSE)) ?? {})); } catch { return new Map(); } };
const mark = (key, at) => { const l = loose(); if (at) l.set(key, at); else l.delete(key); try { localStorage.setItem(LOOSE, JSON.stringify(Object.fromEntries(l))); } catch { /* 다음에 */ } };
async function sweep(user, api) {
  for (const [key, at] of loose()) {
    const [who, id] = key.split('|');
    if (who !== user || !okId(id) || Date.now() - at < 864e5) continue;
    const files = await api.files(id), row = await api.row(id), used = new Set(Object.values(row?.pages ?? {})); // 파일을 먼저 읽어야 방금 올라온 것을 지우지 않는다
    const lost = files.filter(f => !used.has(f.name)), old = lost.filter(f => Date.now() - f.at > 864e5);
    if (old.length) await api.dropFiles(id, old.map(f => f.name));
    mark(key, lost.length === old.length ? 0 : Date.now());
  }
}

function needs(note, base, head, others) {
  if (base?.gone) return true;
  if (!note) return !!head && !head.deleted;
  if (!base && others && (!head || head.deleted)) return false; // 다른 계정에 올린 노트는 섞지 않는다
  return !base || head?.ver !== base.ver || head.deleted || base.rev !== (note.rev ?? null) || !same(metaOf(note), base.meta);
}

/** 노트 하나를 맞춘다. head: 목록에서 본 서버의 판 */
async function one(user, api, id, head) {
  const sent = new Map(), key = `${user}|${id}`, before = loose().get(key); // 전에 남은 것이 있으면 sweep 이 확인할 때까지 표시를 지우지 않는다
  const tidy = p => p.then(() => { if (!before) mark(key, 0); }, console.warn);
  let seen = head?.deleted ? -1 : head?.ver ?? 0, clash = false;
  for (let turn = 0; turn < 6; turn++) {
    let { note, base, keys } = await peek(user, id);
    if (base?.gone) {
      if (note) { await setBase(user, id, base); continue; } // 지웠는데 다른 창에서 계속 썼다
      const row = await api.row(id);
      if (row && !row.deleted) {
        if (row.ver !== base.ver) { await setBase(user, id, null); seen = -1; continue; } // 그사이 다른 기기에서 고친 노트는 되살린다
        if (!await api.save(id, row.ver, { deleted: true, meta: {}, pages: {} })) continue;
        mark(key, before ?? Date.now());
        await tidy(api.dropFiles(id, Object.values(row.pages)));
      }
      return setBase(user, id, null);
    }
    if (seen !== (base?.ver ?? 0)) {
      const row = await api.row(id);
      if (row?.deleted) {
        if (!note) return base && setBase(user, id, null);
        if (base && base.rev === (note.rev ?? null) && same(metaOf(note), base.meta)) { // 다른 기기에서 완전히 지웠고 여기서는 고친 것이 없다
          if (S.note?.id !== id) await deleteNote(note);
          return true;
        }
        base = { ver: row.ver, pages: {} };
      } else if (row) {
        const R = tidyRow(row), got = new Map();
        if (!R) throw fail('서버의 노트를 읽지 못했습니다');
        try {
          await each(Object.entries(R.pages).filter(([k, f]) => !note || base?.pages[k]?.f !== f), async ([k, f]) => { got.set(k, cleanPage(await api.getFile(id, f))); });
        } catch (e) { if ((e.status === 404 || e.status >= 500) && turn < 4) { seen = -1; continue; } throw e; } // 읽는 사이에 다른 기기가 새로 올리고 옛것을 지웠다
        const done = await pullNote(user, id, R, got, shape);
        if (done) {
          clash ||= done.clash; seen = R.ver;
          if (done.fresh) { const n = await peek(user, id), first = n.note && await getPage(n.note.order[0]); if (first) await putThumb(id, first, await makeThumb(first)); }
          wire?.postMessage(id);
          if (done.clash) emit('toast', '두 기기에서 함께 고친 쪽은 둘 다 남겼습니다');
        }
        continue;
      } else base = { ver: 0, pages: {} };
    }
    if (!note) return base && setBase(user, id, null);
    // 바뀐 쪽만 올린다
    const old = base?.pages ?? {}, pages = {}, revs = new Map();
    let news = 0;
    await each(keys, async k => {
      const rec = await getPage(k);
      if (!rec) return;
      const r = rec.rev ?? null, it = k + '|' + r;
      if (old[k] && old[k].r === r) { pages[k] = old[k]; return; }
      if (!sent.has(it)) { mark(key, before ?? Date.now()); sent.set(it, await api.putFile(id, bare(rec))); }
      pages[k] = { f: sent.get(it), r }; news++;
    });
    if (!Object.keys(pages).length) continue; // 그사이 지웠다
    const order = [...note.order, ...keys].filter((k, i, a) => pages[k] && a.indexOf(k) === i), meta = { ...metaOf(note), order };
    if (base?.ver && !news && same(meta, base.meta) && Object.keys(old).length === order.length) return setBase(user, id, { ...base, rev: note.rev });
    const ver = await api.save(id, base?.ver ?? 0, { deleted: false, meta, pages: Object.fromEntries(order.map(k => [k, pages[k].f])) });
    if (!ver) { seen = -1; continue; } // 다른 기기가 먼저 올렸다. 합치고 다시
    await setBase(user, id, { ver, rev: note.rev, meta, pages });
    const used = new Set(Object.values(pages).map(q => q.f)), lost = [...Object.values(old).map(q => q.f), ...sent.values()].filter(f => !used.has(f));
    if (lost.length) mark(key, before ?? Date.now());
    if (news || lost.length) await tidy(lost.length ? api.dropFiles(id, lost) : Promise.resolve());
    return;
  }
  throw fail('다른 기기에서 계속 고치고 있어 다음에 맞춥니다');
}

async function folders(user, api, head) {
  let seen = head?.ver ?? 0;
  for (let turn = 0; turn < 4; turn++) {
    const { base } = await peek(user, FOLDERS), list = tidyFolders(await listFolders());
    if (seen !== (base?.ver ?? 0)) {
      const row = await api.row(FOLDERS);
      if (row) { await pullFolders(user, { ver: row.ver, meta: { list: tidyFolders(row.meta?.list) } }); seen = row.ver; continue; }
    }
    if (same(list, base?.meta.list ?? []) && (base?.ver === seen)) return;
    if (!list.length && !base) return;
    const ver = await api.save(FOLDERS, seen, { meta: { list }, pages: {}, deleted: false });
    if (ver) { await setBase(user, FOLDERS, { ver, meta: { list } }); return; }
    seen = -1;
  }
}

/** 전부 맞춘다. 노트 하나가 안 되면 나머지를 계속하고, 연결이나 로그인 문제면 멈춘다 */
async function pass(user) {
  const api = cloud(user), heads = await api.heads();
  await folders(user, api, heads.get(FOLDERS));
  const [notes, { mine, others }] = await Promise.all([listNotes(), bases(user)]), local = new Map(notes.map(n => [n.id, n]));
  const jobs = [...new Set([...local.keys(), ...heads.keys(), ...mine.keys()])].filter(id => id !== FOLDERS && needs(local.get(id), mine.get(id), heads.get(id), others.has(id)));
  let bad = null, n = 0, down = 0;
  for (const id of jobs) {
    tell({ k: 'busy', msg: jobs.length > 1 ? `${jobs.length}개 중 ${++n}개` : '' });
    try { if (await one(user, api, id, heads.get(id))) wire?.postMessage(id); down = 0; } catch (e) {
      if (e.offline || e.signedOut || e.status === 429 || (e.status >= 500 && ++down > 2)) throw e;
      console.error(e); bad ??= e;
    }
  }
  if (!bad) await sweep(user, api);
  tell({ apart: notes.filter(q => others.has(q.id) && !mine.has(q.id)).length });
  if (bad) throw bad;
}

let running = null, again = null, timer = 0, due = 0, first = 0;
/** 지금 맞춘다. 이미 하는 중이면 그것이 끝난 뒤 한 번 더 한다 */
export function syncNow() {
  clearTimeout(timer); timer = first = 0;
  const user = me()?.id;
  if (!user) { tell({ k: 'off', msg: '' }); return Promise.resolve(); }
  if (running) return again ??= running.then(() => { again = null; return syncNow(); });
  const work = async () => {
    tell({ k: 'busy', msg: '' });
    try {
      await pass(user);
      localStorage.setItem('monun-synced', Date.now());
      tell({ k: 'ok', at: Date.now(), msg: '' });
    } catch (e) {
      if (!me()) return tell({ k: 'off', msg: '' });
      if (!e.offline) console.error(e);
      tell({ k: e.offline ? 'wait' : 'bad', msg: e?.name === 'QuotaExceededError' ? '기기 저장 공간이 부족합니다' : e?.name === 'Error' && e.message ? e.message : '동기화하지 못했습니다' });
      if (e.offline || e.status === 429 || e.status >= 500) nudge(60);
    }
  };
  // 창이 여럿이면 한 창만 한다. 다른 창이 끝내면 이어서 확인한다
  return running = (navigator.locks ? navigator.locks.request('monun-sync', work) : work()).catch(console.error).finally(() => { running = null; });
}
/** sec 초 뒤에 맞춘다. 쓰는 동안에는 계속 미루되 3분을 넘기지 않는다 */
export function nudge(sec) {
  if (!me()) return;
  const now = Date.now();
  first ||= now;
  const at = Math.min(now + sec * 1000, Math.max(now, first + 18e4));
  if (timer && sec <= 5 && due <= at) return;
  clearTimeout(timer); due = at; timer = setTimeout(syncNow, at - now);
}

/** 로그아웃. wipe: 서버에 다 올라간 노트는 이 기기에서 지운다 */
export async function leave(wipe) {
  const user = me()?.id;
  if (wipe && user) {
    await syncNow();
    if (state.k !== 'ok') throw fail('노트를 모두 올리지 못해 지우지 않았습니다. ' + state.msg);
    const { mine, others } = await bases(user);
    for (const n of await listNotes()) if (mine.has(n.id) && !others.has(n.id) && !needs(n, mine.get(n.id), { ver: mine.get(n.id).ver })) await deleteNote(n);
    await setBase(user, FOLDERS, null);
    if (!(await listNotes()).length) await editFolders(() => []);
  }
  await signOut();
  localStorage.removeItem('monun-synced');
  tell({ k: 'off', at: 0, msg: '', apart: 0 });
}

onGone(() => { tell({ k: 'off', msg: '' }); emit('toast', '로그인이 풀렸습니다. 다시 로그인하세요.'); });
on('save', m => { if (m === '저장됨') nudge(20); });
addEventListener('online', () => nudge(1));
addEventListener('storage', e => { if (e.key === 'monun-login') me() ? nudge(1) : tell({ k: 'off', msg: '' }); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - state.at > 15000) nudge(1); });
setInterval(() => { if (!document.hidden && !timer && !running) nudge(1); }, 12e4); // 다른 기기에서 고친 것을 받아 온다
