// 펜 끝에서 열리는 빠른 메뉴. 누른 채 밀어서 고르거나, 떼고 나서 눌러 고른다.
import { S, setTool, run, emit, view } from './editor.js';
import { cfg, setCfg } from './store.js';

export const INKS = ['#1a1a1a', '#d33a2c', '#1f5fd0', '#1a8a5a', '#8a3fc0'];
const el = document.getElementById('radial');
let open = false, cx = 0, cy = 0, items = [], hot = -1, slid = false;

export const radial = {
  isOpen: () => open,
  open(x, y) {
    const { W, H } = view(), m = 124, { t, b } = S.inset;
    cx = Math.max(m, Math.min(W - m, x)); cy = Math.max(t + m, Math.min(H - b - m, y));
    const icon = (id, label, act) => ({ html: `<svg><use href="#i-${id}"/></svg>`, label, act, cls: 'ico', r: 88 });
    const outer = [
      icon('pen', '펜', () => setTool('pen')), icon('hl', '형광펜', () => setTool('hl')), icon('redo', '다시 실행', () => run('redo')),
      icon('formula', '수식 넣기', () => emit('cmd', 'formula')), icon('graph', '그래프 넣기', () => emit('cmd', 'graph')), icon('undo', '실행 취소', () => run('undo')),
      icon('lasso', '올가미', () => setTool('lasso')), icon('eraser', '지우개', () => setTool('eraser'))];
    const inner = INKS.map(c => ({ html: '<i></i>', label: '색 ' + c, color: c, cls: 'sw', r: 42, act: () => { setCfg({ color: c }); setTool('pen'); } }));
    items = [outer, inner].flatMap(l => l.map((it, i) => {
      const a = -Math.PI / 2 + i * 2 * Math.PI / l.length;
      return { ...it, x: Math.cos(a) * it.r, y: Math.sin(a) * it.r };
    }));
    el.replaceChildren(...items.map(it => {
      const b = document.createElement('button');
      b.className = it.cls; b.innerHTML = it.html; b.setAttribute('aria-label', it.label);
      b.style.cssText = `left:${it.x}px;top:${it.y}px;${it.color ? `--c:${it.color}` : ''}`;
      if (it.color === cfg.color && S.tool === 'pen') b.setAttribute('aria-pressed', 'true');
      b.onclick = () => { radial.close(); it.act(); };
      return b;
    }));
    el.style.left = cx + 'px'; el.style.top = cy + 'px';
    el.hidden = false; open = true; hot = -1; slid = false;
    navigator.vibrate?.(10);
  },
  move(x, y) {
    if (Math.hypot(x - cx, y - cy) > 22) slid = true;
    const i = slid ? items.findIndex(it => Math.hypot(x - cx - it.x, y - cy - it.y) < (it.color ? 19 : 26)) : -1;
    if (i === hot) return;
    el.children[hot]?.classList.remove('on'); el.children[i]?.classList.add('on'); hot = i;
  },
  release(x, y) {
    radial.move(x, y);
    const it = items[hot];
    if (it) { radial.close(); it.act(); }
    else if (slid) radial.close();
  },
  close() { if (open) { open = false; el.hidden = true; } },
};
