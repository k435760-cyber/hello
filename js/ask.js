// 제미나이에게 묻기: 범위 고르기, 대화, 답을 노트에 넣기
import { h, icon, modal } from './dialogs.js';
import { cfg } from './store.js';
import { ask } from './gemini.js';
import { show, whole, cleanTex } from './answer.js';
import { pageCanvas, PW, PH } from './render.js';

const SYSTEM = `너는 수학 노트 앱 안에서 학생의 질문에 답한다. 첨부한 그림은 학생이 노트에서 고른 부분이고 손글씨, 인쇄된 문제, 그래프가 섞여 있을 수 있다.
- 한국어 존댓말로, 한국 교과 과정의 용어와 표기로 쓴다. 인사말과 맺음말 없이 바로 답한다.
- 먼저 그림의 식을 정확히 읽는다. 읽기 어려운 글자가 답에 영향을 주면 어떻게 읽었는지 한 줄로 밝힌다.
- 답하기 전에 계산을 검산한다. 확실하지 않으면 확실하지 않다고 말한다.
- 수식은 모두 LaTeX 로 쓴다. 문장 안에서는 $...$, 따로 보일 식은 줄을 바꿔 $$...$$ 로 쓴다. 수식 안의 한글은 \\text{} 에 넣는다.
- 꾸밈은 짧은 제목(##), 굵게(**), 목록만 쓴다. 표, 코드 블록, 이모지는 쓰지 않는다.`;
const ASKS = {
  풀이: '이 문제를 풀어 줘. 단계마다 왜 그렇게 하는지 짧게 쓰고, 마지막에 답을 써 줘.',
  힌트: '답과 전체 풀이는 말하지 말고, 다음으로 할 일 한 가지만 힌트로 줘.',
  '틀린 곳 찾기': '내 풀이를 한 줄씩 확인해서 처음 틀린 곳과 이유, 고친 식을 알려 줘. 틀린 곳이 없으면 맞다고만 해 줘.',
  '비슷한 문제': '비슷한 연습 문제 3개를 만들어 줘. 답은 맨 끝에 따로 모아 줘.',
};
const TEX = '그림에 있는 식을 LaTeX 로 옮겨 줘. 계산하거나 고치지 말고 보이는 그대로 옮겨. 여러 줄이면 \\begin{aligned} 안에서 &= 로 줄을 맞춰. 설명, 달러 기호, 코드 블록 없이 LaTeX 만 답해. 식이 없으면 없음 이라고만 답해.';
const WHOLE = [0, 0, PW, PH];

function session(id) {
  let full, frame = WHOLE, given = null, contents = [], run = null, close, seen = null, stale = false; // stale: 보낸 뒤에 노트를 고쳤다
  const btn = (t, onclick, cls = '') => h('button', { type: 'button', className: cls, onclick }, t);

  /* 보낼 범위 */
  const view = h('canvas', { width: PW, height: PH, 'aria-label': '보낼 범위. 끌어서 고르기' }), tip = h('small');
  const redo = btn('범위 다시 고르기', () => { contents = []; pick(true); }), pic = h('div', { className: 'shot' }, view, h('div', {}, tip, redo));
  const crop = max => {
    const [l, t, r, b] = frame, k = full.width / PW, z = Math.min(1, max / (Math.max(r - l, b - t) * k)), c = h('canvas', { width: Math.max(1, Math.round((r - l) * k * z)), height: Math.max(1, Math.round((b - t) * k * z)) });
    c.getContext('2d').drawImage(full, l * k, t * k, (r - l) * k, (b - t) * k, 0, 0, c.width, c.height);
    return c;
  };
  let picking = true;
  redo.hidden = true;
  function pick(on) { picking = on; pic.classList.toggle('sent', !on); redo.hidden = on; draw(); }
  function draw() {
    const x = view.getContext('2d'), [l, t, r, b] = frame;
    if (!picking) { const c = crop(500); view.width = c.width; view.height = c.height; view.getContext('2d').drawImage(c, 0, 0); tip.textContent = '보낸 범위'; return; }
    view.width = PW; view.height = PH;
    x.drawImage(full, 0, 0, PW, PH);
    tip.textContent = '문제만 보내려면 끌어서 고르세요';
    if (frame === WHOLE) return;
    x.fillStyle = 'rgba(20, 20, 30, .42)'; x.fillRect(0, 0, PW, t); x.fillRect(0, b, PW, PH - b); x.fillRect(0, t, l, b - t); x.fillRect(r, t, PW - r, b - t);
    x.strokeStyle = '#2b6cf6'; x.lineWidth = 5; x.strokeRect(l, t, r - l, b - t);
  }
  let drag = null;
  const at = e => { const q = view.getBoundingClientRect(); return [Math.max(0, Math.min(PW, (e.clientX - q.left) / q.width * PW)), Math.max(0, Math.min(PH, (e.clientY - q.top) / q.height * PH))]; };
  view.onpointerdown = e => {
    if (!picking || run || (drag && e.pointerType !== 'pen')) return; // 손바닥보다 펜이 먼저다
    drag = { id: e.pointerId, from: at(e) };
    try { view.setPointerCapture(e.pointerId); } catch { /* 이미 떨어진 포인터 */ }
  };
  view.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const [x, y] = at(e), [a, b] = drag.from;
    drag.far ||= Math.hypot(x - a, y - b) > 24;
    if (drag.far) { frame = [Math.min(a, x), Math.min(b, y), Math.max(a, x), Math.max(b, y)]; draw(); }
  };
  view.onpointerup = view.onpointercancel = e => {
    if (drag?.id !== e.pointerId) return;
    if (!drag.far || frame[2] - frame[0] < 24 || frame[3] - frame[1] < 24) frame = WHOLE; // 톡 누르면 쪽 전체
    drag = null; draw();
  };

  /* 대화 */
  const thread = h('div', { className: 'thread', role: 'log' });
  const input = h('textarea', { rows: 1, placeholder: '질문 쓰기', 'aria-label': '질문' }), go = h('button', { type: 'button', className: 'send' });
  const grow = () => { input.style.height = 'auto'; input.style.height = Math.min(130, input.scrollHeight) + 'px'; go.disabled = !run && !input.value.trim(); };
  input.oninput = grow;
  input.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!run) go.click(); } };
  go.onclick = () => { if (run) return run.abort(); const t = input.value.trim(); if (t) { input.value = ''; send(t); } };
  const chips = h('div', { className: 'chips' }, Object.entries(ASKS).map(([k, t]) => btn(k, () => send(t, k))), btn('수식으로 바꾸기', () => toTex()));
  const busy = ctl => {
    run = ctl;
    for (const b of chips.children) b.disabled = !!run;
    redo.disabled = !!run;
    go.replaceChildren(run ? '멈추기' : '보내기'); grow();
  };
  /** 질문 하나를 보내고 끝까지 받는다 */
  async function turn(label, parts, { system, old = [], paint }) {
    const image = () => ({ inlineData: { mimeType: 'image/jpeg', data: crop(1600).toDataURL('image/jpeg', .9).split(',')[1] } });
    const wait = h('p', { className: 'wait', role: 'status' }, '읽는 중'), out = h('div', { className: 'ans' }), box = h('section', {}, h('p', { className: 'q' }, label), out, wait), t0 = Date.now();
    thread.append(box); box.scrollIntoView({ block: 'start' });
    const ask1 = { role: 'user', parts: !old.length ? [image(), ...parts] : stale ? [{ text: '그사이 노트를 고쳤다. 이 그림이 지금 모습이다.' }, image(), ...parts] : parts };
    if (picking) pick(false);
    const ctl = new AbortController(), clock = setInterval(() => { wait.textContent = `읽는 중 ${Math.round((Date.now() - t0) / 1000)}초`; }, 1000);
    busy(ctl);
    let text = '', shown = '', painting = false;
    const tick = setInterval(async () => { // 받는 대로 다 그리면 휴대폰이 버거우므로 조금씩 모아서 그린다
      if (!paint || painting || shown === text) return;
      painting = true; shown = text; wait.hidden = true;
      await show(out, whole(shown)).catch(console.error);
      painting = false;
    }, 140);
    try {
      const r = await ask({ system, contents: [...old, ask1], model: cfg.gemini, signal: ctl.signal, onText: t => { text = t; } });
      text = r.text;
      if (paint) await show(out, text);
      return { text, box, note: r.note, sent: [...old, ask1, { role: 'model', parts: [{ text }] }] };
    } catch (e) {
      if (!e.stopped) console.warn(e);
      if (e.text && paint) await show(out, e.text);
      box.append(h('p', { className: 'err' }, e.message), h('div', { className: 'acts' }, e.key ? btn('API 키 입력', () => close({ key: true })) : btn('다시', () => { if (run) return; box.remove(); paint ? send(parts[0].text, label) : toTex(); })));
      return { box, text: paint && e.text };
    } finally { clearInterval(tick); clearInterval(clock); wait.remove(); busy(null); }
  }
  async function send(text, label = text) {
    if (run) return;
    const mine = contents, r = await turn(label, [{ text }], { system: SYSTEM, old: mine, paint: true });
    if (r.sent && contents === mine) { contents = r.sent; stale = false; }
    if (!r.text) return;
    const copy = btn('복사', async () => { try { await navigator.clipboard.writeText(r.text); copy.textContent = '복사됨'; } catch { copy.textContent = '복사 실패'; } });
    r.box.append(h('div', { className: 'acts' }, btn('노트에 넣기', () => close({ answer: r.text })), copy), r.note ? h('p', { className: 'wait' }, r.note) : '');
  }
  async function toTex() {
    if (run) return;
    const same = frame === given, r = await turn('수식으로 바꾸기', [{ text: TEX }], { system: '너는 손글씨와 인쇄된 수식을 LaTeX 로 정확히 옮긴다.' });
    if (!r.text) return;
    const tex = cleanTex(r.text);
    if (tex) { r.box.remove(); if (!contents.length && !thread.children.length) pick(true); close({ tex, same }); } else r.box.append(h('p', { className: 'err' }, '고른 범위에서 식을 찾지 못했습니다'));
  }
  busy(null);

  return {
    id,
    async open(page, box) {
      full = await pageCanvas(page, 2);
      if (box) { given = frame = [Math.max(0, box[0] - 10), Math.max(0, box[1] - 10), Math.min(PW, box[2] + 10), Math.min(PH, box[3] + 10)]; }
      if (seen && seen !== page) stale = true;
      seen = page; draw();
      const r = await modal('제미나이', c => { close = c; queueMicrotask(grow); return [pic, thread, h('div', { className: 'askbar' }, chips, h('div', {}, input, go), h('small', {}, '답이 틀릴 수 있으니 확인하세요'))]; }, 'full ask');
      run?.abort(); drag = null;
      full.width = full.height = 0; // 큰 캔버스를 바로 돌려준다
      return r;
    },
  };
}
let last = null;
/** 결과: { answer } 노트에 넣기, { tex, same } 수식으로 바꾸기, { key } 키 입력 필요, 없음 */
export function askBox(page, box) {
  // 고른 것 없이 같은 쪽에서 다시 열면 하던 대화를 이어 간다
  if (box || last?.id !== page.id) last = session(page.id);
  return last.open(page, box);
}
