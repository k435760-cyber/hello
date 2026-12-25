// 제미나이 호출. 키는 이 기기에만 저장한다. 코드, 백업, 주소에는 절대 넣지 않는다
const API = 'https://generativelanguage.googleapis.com/v1beta/models', SLOT = 'monun-gemini';
export const getKey = () => { try { return localStorage.getItem(SLOT) || ''; } catch { return ''; } };
export function setKey(k) { if (k) localStorage.setItem(SLOT, k); else localStorage.removeItem(SLOT); }

// 앞의 모델이 바쁘거나 늦으면 다음 모델로 넘어간다
const FLASH = 'gemini-flash-latest', SPARE = 'gemini-3-flash-preview', LITE = 'gemini-flash-lite-latest', PRO = 'gemini-pro-latest';
export const MODELS = { flash: '자세하게', lite: '빠르게', pro: 'Pro (유료 키)' };
const ORDER = { flash: [FLASH, SPARE, LITE], lite: [LITE, SPARE], pro: [PRO, FLASH, SPARE, LITE] };
const WAIT = 7000, WAIT_LAST = 90000;
const slow = new Map(); // 방금 답하지 못한 모델은 10분 동안 뒤로 미룬다

const fail = (msg, more) => Object.assign(new Error(msg), more);
async function refused(r) {
  const e = (await r.json().catch(() => null))?.error, m = e?.message ?? '';
  if (r.status === 401 || r.status === 403 || /api key/i.test(m)) return fail('API 키가 맞지 않습니다. 설정에서 확인하세요.', { key: true });
  if (r.status === 429) return fail('무료 사용 한도를 넘었습니다. 잠시 뒤에 다시 해 보세요.', { next: true });
  if (r.status === 404 || r.status >= 500) return fail('제미나이 서버가 바쁩니다. 잠시 뒤에 다시 해 보세요.', { next: true });
  return fail(/location/i.test(m) ? '이 지역에서는 제미나이를 쓸 수 없습니다.' : '요청이 거절됐습니다. ' + m.slice(0, 120), { next: r.status === 400 }); // 모델마다 받는 설정이 다를 수 있다
}
const OFFLINE = '연결하지 못했습니다. 인터넷을 확인하세요.';

/** 키가 되는지 확인한다. 사용량은 들지 않는다 */
export async function checkKey(key) {
  if (!/^[\w.-]{20,}$/.test(key)) throw fail('API 키가 아닙니다. 전체를 복사했는지 확인하세요.');
  let r;
  try { r = await fetch(API + '?pageSize=1', { headers: { 'x-goog-api-key': key } }); } catch { throw fail(OFFLINE); }
  if (!r.ok) throw await refused(r);
}

async function stream(model, body, signal, wait, onText) {
  const ctl = new AbortController(), stop = () => ctl.abort();
  signal.addEventListener('abort', stop);
  let late = false, timer = setTimeout(() => { late = true; stop(); }, wait), text = '';
  try {
    const r = await fetch(`${API}/${model}:streamGenerateContent?alt=sse`, { method: 'POST', signal: ctl.signal, headers: { 'content-type': 'application/json', 'x-goog-api-key': getKey() }, body });
    if (!r.ok) throw await refused(r);
    const read = r.body.pipeThrough(new TextDecoderStream()).getReader();
    let buf = '', why = '';
    for (;;) {
      const { done, value } = await read.read();
      buf += value ?? '';
      const lines = buf.split('\n');
      buf = done ? '' : lines.pop();
      for (const l of lines) {
        if (!l.startsWith('data:')) continue;
        const d = JSON.parse(l.slice(5)), c = d.candidates?.[0];
        if (d.error) throw fail('답을 받다가 끊겼습니다. 다시 해 보세요.', { next: true });
        why = d.promptFeedback?.blockReason ?? c?.finishReason ?? why;
        // 생각하는 중이라는 신호만 와도 멈춘 것은 아니다
        clearTimeout(timer); timer = setTimeout(() => { late = true; stop(); }, WAIT_LAST);
        const add = (c?.content?.parts ?? []).filter(p => !p.thought).map(p => p.text ?? '').join('');
        if (add) { text += add; onText(text); }
      }
      if (done) break;
    }
    if (!text.trim()) throw fail(why && why !== 'STOP' ? '제미나이가 이 내용에는 답하지 않았습니다.' : '빈 답이 왔습니다. 다시 해 보세요.', { next: !why || why === 'STOP' });
    if (why === 'MAX_TOKENS') text += '\n\n(답이 길어 여기서 잘렸습니다)';
    return text;
  } catch (e) {
    if (signal.aborted) throw fail('멈췄습니다', { stopped: true, text });
    if (late) throw fail('답이 너무 늦어 멈췄습니다. 다시 해 보세요.', { next: true, text });
    if (e instanceof TypeError || e.name === 'AbortError') throw fail(OFFLINE, { text });
    throw Object.assign(e, { text });
  } finally { clearTimeout(timer); signal.removeEventListener('abort', stop); }
}
/** contents: 지금까지의 대화. onText(지금까지 받은 글). 결과: { text, note: 고른 모델이 아닌 것이 답했을 때의 안내 } */
export async function ask({ system, contents, model = 'flash', signal, onText = () => {} }) {
  const body = JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { thinkingConfig: { includeThoughts: true } } });
  const lag = m => Date.now() - (slow.get(m) ?? -1e9) < 6e5, list = [...ORDER[model] ?? ORDER.flash].sort((a, b) => lag(a) - lag(b));
  let first;
  for (const [i, m] of list.entries()) {
    try {
      const text = await stream(m, body, signal, i < list.length - 1 ? WAIT : WAIT_LAST, onText);
      return { text, note: model === 'pro' && m !== PRO ? 'Pro를 쓸 수 없어 다른 모델이 답했습니다' : model === 'flash' && m === LITE ? '자세한 모델이 붐벼 빠른 모델이 답했습니다' : '' };
    } catch (e) {
      if (!e.next || e.text) throw e;
      first ??= e; slow.set(m, Date.now());
    }
  }
  throw first;
}
