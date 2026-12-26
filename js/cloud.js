// 로그인과 서버 통신 (Supabase). 아래 키는 공개용이라 코드에 있어도 된다. 누가 무엇을 볼 수 있는지는 서버의 규칙이 정한다
const BASE = 'https://dbneonomwrqwlbitwdtr.supabase.co', KEY = 'sb_publishable_Smg0o4U5qYTkrLygwhVUSA_YM7HwKjM';
const SLOT = 'monun-login', STEP = 'monun-login-step';
const home = () => new URL('./', location.href).href;

const read = k => { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } };
const write = (k, v) => v ? localStorage.setItem(k, JSON.stringify(v)) : localStorage.removeItem(k);
/** 로그인한 사람 { id, email } 또는 null */
export const me = () => { const s = read(SLOT); return s?.rt && s.id ? { id: s.id, email: s.email } : null; };
let gone = () => {};
export const onGone = f => { gone = f; };

export const fail = (msg, more) => Object.assign(new Error(msg), more);
const OFFLINE = '연결하지 못했습니다. 인터넷을 확인하세요.';
const WHY = {
  invalid_credentials: '이메일이나 비밀번호가 맞지 않습니다. Google로 가입했다면 Google로 로그인하세요.', email_not_confirmed: '메일 인증이 끝나지 않았습니다. 받은 메일의 링크를 누르세요.',
  user_already_exists: '이미 가입한 이메일입니다. 로그인하세요.', email_exists: '이미 가입한 이메일입니다. 로그인하세요.',
  weak_password: '비밀번호가 너무 쉽습니다. 더 길게, 여러 종류의 글자를 섞어 정하세요.', same_password: '지금과 다른 비밀번호를 쓰세요',
  over_email_send_rate_limit: '메일을 너무 자주 보냈습니다. 한 시간쯤 뒤에 다시 해 보세요.', over_request_rate_limit: '너무 자주 시도했습니다. 잠시 뒤에 다시 해 보세요.',
  signup_disabled: '지금은 새로 가입할 수 없습니다', email_provider_disabled: '이메일 로그인이 꺼져 있습니다', provider_disabled: 'Google 로그인이 꺼져 있습니다',
  email_address_not_authorized: '이 주소로는 인증 메일을 보낼 수 없습니다. Google로 로그인하세요.', email_address_invalid: '쓸 수 없는 이메일 주소입니다', validation_failed: '이메일 주소를 확인하세요',
  user_banned: '이용이 정지된 계정입니다', captcha_failed: '자동 가입 방지 확인을 통과하지 못했습니다', reauthentication_needed: '로그인한 지 오래됐습니다. 로그아웃한 뒤 다시 로그인하세요.',
  flow_state_not_found: '링크가 만료됐습니다. 다시 해 보세요.', flow_state_expired: '링크가 만료됐습니다. 다시 해 보세요.', bad_code_verifier: '링크가 만료됐습니다. 다시 해 보세요.', otp_expired: '링크가 만료됐습니다. 다시 해 보세요.',
};
async function send(path, { method = 'GET', body, token, headers = {}, raw } = {}) {
  let r;
  try {
    r = await fetch(BASE + path, { method, cache: 'no-store', headers: { apikey: KEY, ...(token && { authorization: 'Bearer ' + token }), ...(body && !raw && { 'content-type': 'application/json' }), ...headers }, body: raw ? body : body && JSON.stringify(body) });
  } catch { throw fail(OFFLINE, { offline: true }); }
  if (r.ok) return r;
  const e = await r.json().catch(() => ({})), code = e.error_code ?? e.code ?? e.error ?? '', status = +(e.statusCode ?? 0) || r.status;
  throw fail(WHY[code] ?? (status === 429 ? WHY.over_request_rate_limit : r.status >= 500 ? '서버가 바쁩니다. 잠시 뒤에 다시 해 보세요.' : '요청이 거절됐습니다'), { status, code: String(code), detail: String(e.msg ?? e.message ?? e.error_description ?? '') });
}

/* ---------- 로그인 ---------- */
const keep = d => { write(SLOT, { at: d.access_token, rt: d.refresh_token, exp: Date.now() + d.expires_in * 1000, id: d.user.id, email: d.user.email ?? '' }); return me(); };
const b64 = a => btoa(String.fromCharCode(...a)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
/** 링크를 눌러 돌아왔을 때 이 기기에서 시작한 것이 맞는지 확인할 값(PKCE)을 만든다 */
async function challenge(why) {
  const v = b64(crypto.getRandomValues(new Uint8Array(48)));
  write(STEP, { v, why, at: Date.now() });
  return { code_challenge: b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v)))), code_challenge_method: 's256' };
}
const auth = async (path, body, more) => (await send('/auth/v1/' + path, { method: 'POST', body, ...more })).json().catch(() => ({}));
const link = () => '?redirect_to=' + encodeURIComponent(home());

export const signIn = async (email, password) => keep(await auth('token?grant_type=password', { email, password }));
/** 결과: 로그인한 사람, 또는 메일 인증이 필요하면 null */
export async function signUp(email, password) {
  const d = await auth('signup' + link(), { email, password, ...await challenge('signup') });
  if (d.access_token) { write(STEP); return keep(d); }
  // 서버는 가입 여부를 숨기려고 이미 있는 이메일에도 성공처럼 답한다
  if ((d.user ?? d).identities?.length === 0) throw fail(WHY.user_already_exists, { code: 'user_already_exists' });
  return null;
}
export async function withGoogle() { location.assign(`${BASE}/auth/v1/authorize?${new URLSearchParams({ provider: 'google', redirect_to: home(), prompt: 'select_account', ...await challenge('google') })}`); }
export const sendReset = async email => { await auth('recover' + link(), { email, ...await challenge('reset') }); };
export const setPassword = async password => { await send('/auth/v1/user', { method: 'PUT', body: { password }, token: (await token()).at }); };
export async function signOut() {
  const s = read(SLOT);
  write(SLOT);
  if (s) await send('/auth/v1/logout?scope=local', { method: 'POST', token: s.at }).catch(() => {}); // 이 앱에서만 나간다
}
/** 메일이나 Google 에서 돌아온 주소를 처리한다. 결과: null 또는 { why, user } */
export async function comeBack() {
  const q = new URLSearchParams(location.search), code = q.get('code'), bad = q.get('error_code') ?? q.get('error');
  if (!code && !bad) return null;
  const step = read(STEP);
  write(STEP); window.history.replaceState(window.history.state, '', home());
  if (bad) throw fail(WHY[bad] ?? (bad === 'access_denied' ? '로그인을 취소했습니다' : '로그인하지 못했습니다. 다시 해 보세요.'));
  if (!step?.v) throw fail('이 링크는 모눈에서 시작한 브라우저에서 열어야 합니다. 가입 확인이었다면 이제 로그인하세요.');
  return { why: step.why, user: keep(await auth('token?grant_type=pkce', { auth_code: code, code_verifier: step.v })) };
}

let asking = null;
/** 쓸 수 있는 로그인 정보. 끝나 가면 새로 받는다. 창이 여럿이어도 한 번만 받는다 */
function token(force) {
  const s = read(SLOT);
  if (!s) return Promise.reject(fail('로그인하세요', { signedOut: true }));
  if (!force && s.exp - Date.now() > 60000) return Promise.resolve(s);
  const lock = f => navigator.locks ? navigator.locks.request('monun-login', f) : f();
  return asking ??= lock(async () => {
    const now = read(SLOT);
    if (!now) throw fail('로그인하세요', { signedOut: true });
    if (now.at !== s.at && now.exp - Date.now() > 60000) return now; // 그사이 다른 창이 받았다
    try {
      const d = await auth('token?grant_type=refresh_token', { refresh_token: now.rt });
      if (read(SLOT)?.rt !== now.rt) throw fail('로그인하세요', { signedOut: true }); // 받는 사이에 로그아웃했다
      keep(d);
      return read(SLOT);
    } catch (e) {
      if (e.signedOut || e.offline || e.status === 429 || e.status >= 500) throw e;
      if (read(SLOT)?.rt === now.rt) { write(SLOT); gone(); }
      throw fail('로그인이 풀렸습니다. 다시 로그인하세요.', { signedOut: true });
    }
  }).finally(() => { asking = null; });
}

const FULL = '계정의 저장 공간이 가득 찼습니다', T = '/rest/v1/monun_notes', F = '/storage/v1/object/', eq = v => 'eq.' + encodeURIComponent(v);
const pipe = (data, s) => new Response(new Blob([data]).stream().pipeThrough(s)).arrayBuffer();
/** 한 사람의 노트를 읽고 쓰는 창구. 도중에 로그아웃하거나 계정이 바뀌면 더 보내지 않는다 */
export function cloud(user) {
  async function call(path, o = {}) {
    const go = async force => {
      const s = await token(force);
      if (s.id !== user) throw fail('로그인하세요', { signedOut: true });
      return send(path, { ...o, token: s.at });
    };
    try { return await go(); } catch (e) { if (e.status !== 401 || e.signedOut) throw e; return go(true); }
  }
  const files = (note, names) => names.map(n => `${user}/${note}/${n}`);
  return {
    /** 서버에 있는 것들의 id → { ver, deleted } */
    async heads() {
      const out = new Map();
      for (let at = 0; ; at += 1000) {
        const l = await (await call(`${T}?select=id,ver,deleted&order=id&limit=1000&offset=${at}`)).json();
        for (const r of l) out.set(r.id, r);
        if (l.length < 1000) return out;
      }
    },
    row: async id => (await (await call(`${T}?id=${eq(id)}&select=id,meta,pages,deleted,ver`)).json())[0] ?? null,
    /** 읽은 판(ver)이 그대로일 때만 고친다. 결과: 새 판 번호, 그사이 바뀌었으면 0 */
    async save(id, ver, body) {
      const headers = { prefer: 'return=representation' };
      try {
        const r = ver ? await call(`${T}?id=${eq(id)}&ver=${eq(ver)}&select=ver`, { method: 'PATCH', body, headers }) : await call(T + '?select=ver', { method: 'POST', body: { id, ...body }, headers });
        return (await r.json())[0]?.ver ?? 0;
      } catch (e) {
        if (e.code === '23505') return 0; // 다른 기기가 먼저 만들었다
        throw e.code === '53100' ? fail(FULL, { full: true }) : e;
      }
    },
    /** 쪽 하나를 압축해 올리고 파일 이름을 돌려준다. 이름은 늘 새로 지어, 다른 기기가 읽는 중인 것을 바꾸지 않는다 */
    async putFile(note, data) {
      const name = crypto.randomUUID(), body = await pipe(JSON.stringify(data), new CompressionStream('gzip'));
      try { await call(`${F}monun/${user}/${note}/${name}`, { method: 'POST', raw: true, body, headers: { 'content-type': 'application/gzip' } }); } catch (e) {
        throw e.status === 413 ? fail('쪽 하나가 너무 커서 올리지 못했습니다') : e.status === 403 ? fail(FULL, { full: true }) : e;
      }
      return name;
    },
    async getFile(note, name) {
      const r = await call(`${F}authenticated/monun/${user}/${note}/${name}`);
      return JSON.parse(await new Response(await pipe(await r.arrayBuffer(), new DecompressionStream('gzip'))).text());
    },
    async dropFiles(note, names) { for (let i = 0; i < names.length; i += 100) await call(F + 'monun', { method: 'DELETE', body: { prefixes: files(note, names.slice(i, i + 100)) } }); },
    /** 노트 하나의 파일들 [{ name, at }] */
    async files(note) {
      for (let out = []; ;) {
        const l = await (await call(F + 'list/monun', { method: 'POST', body: { prefix: `${user}/${note}`, limit: 1000, offset: out.length, sortBy: { column: 'name', order: 'asc' } } })).json();
        out = out.concat(l.map(f => ({ name: f.name, at: Date.parse(f.created_at) })));
        if (l.length < 1000) return out;
      }
    },
  };
}
