/* 비교 뷰어 프록시 — Galaxy Dark Guard 라이브러리를 붙이지 않은 사이트를 3칸에 띄울 때 쓴다.
 * 페이지 HTML 만 가져와 <base> · UA 바꾸기 · gdg-sim.js 를 넣는다. 하위 자원(CSS · 그림 · API)은 원래 주소에서 받는다.
 *
 * 안전장치
 *  - 뷰어 iframe 안에서만 열린다(Sec-Fetch-Dest: iframe). 주소창으로 직접 열면 거절한다.
 *  - 응답에 CSP sandbox 를 걸어 가져온 페이지는 고유 출처가 없다 — 뷰어 쿠키 · 저장소 · 화면에 손댈 수 없다.
 *  - 내부망 · 루프백 · 링크 로컬 주소는 거절한다(SSRF). 개발 중에만 GDG_ALLOW_LOCAL=1 로 localhost 를 연다.
 */
import { lookup } from 'node:dns/promises';
import { readFile } from 'node:fs/promises';
import net from 'node:net';

/* 시뮬레이터는 페이지 안에 직접 넣는다 — 샌드박스(고유 출처 없음) 문서가 다른 주소의 스크립트를 받다 막히는 일을 없앤다.
   배포: apps/viewer/lib/ (scripts/build-viewer.mjs 가 복사) · 개발: packages/sim/ */
let simCode = null;
async function loadSim() {
  if (simCode) return simCode;
  const tries = [new URL('../lib/gdg-sim.js', import.meta.url), new URL('../../../packages/sim/gdg-sim.js', import.meta.url)];
  for (const u of tries) {
    try { simCode = (await readFile(u, 'utf8')).replace(/<\/(script)/gi, '<\\/$1'); return simCode; } catch (e) { /* 다음 */ }
  }
  throw new Error('gdg-sim.js 를 찾지 못했어요');
}

const MODES = new Set(['orig', 'ios', 'sim', 'sim-nofix', 'sam-light']);   // sam-light — 삼성 인터넷이지만 어둡게 보기를 끈 상태(전 · 후 캡처의 '끔')
const UA = {
  sim: 'Mozilla/5.0 (Linux; Android 16; SM-S731N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
  'sim-nofix': 'Mozilla/5.0 (Linux; Android 16; SM-S731N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36',
  'sam-light': 'Mozilla/5.0 (Linux; Android 16; SM-S731N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
  ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1',
  orig: null
};
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function v4Private(ip) {
  const [a, b] = ip.split('.').map(Number);
  return a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}
export function isPrivateAddress(ip) {
  if (net.isIPv4(ip)) return v4Private(ip);
  const s = ip.toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (mapped) return v4Private(mapped[1]);
  return s === '::' || s === '::1' || s.startsWith('fc') || s.startsWith('fd') || s.startsWith('fe8') || s.startsWith('fe9') || s.startsWith('fea') || s.startsWith('feb');
}
async function checkHost(url) {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new Error('http · https 주소만 열 수 있어요');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const local = host === 'localhost' || host.endsWith('.localhost');
  if (local && process.env.GDG_ALLOW_LOCAL === '1') return;
  if (local) throw new Error('내부 주소는 열 수 없어요');
  const addrs = net.isIP(host) ? [{ address: host }] : await lookup(host, { all: true });
  if (addrs.some((a) => isPrivateAddress(a.address)) && process.env.GDG_ALLOW_LOCAL !== '1') throw new Error('내부 주소는 열 수 없어요');
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

/* 가져온 페이지 안에서 맨 먼저 도는 코드 — UA 바꾸기, 샌드박스(고유 출처 없음)에서 막힌 저장소 · 쿠키를 메모리로 대신 */
function shim(ua) {
  try { if (ua) Object.defineProperty(navigator, 'userAgent', { get: () => ua, configurable: true }); } catch (e) { /* 그대로 */ }
  const mem = () => {
    const m = new Map();
    return {
      getItem: (k) => (m.has(String(k)) ? m.get(String(k)) : null),
      setItem: (k, v) => { m.set(String(k), String(v)); },
      removeItem: (k) => { m.delete(String(k)); },
      clear: () => m.clear(),
      key: (i) => [...m.keys()][i] ?? null,
      get length() { return m.size; }
    };
  };
  for (const name of ['localStorage', 'sessionStorage']) {
    try { void window[name]; } catch (e) {
      try { Object.defineProperty(window, name, { value: mem(), configurable: true }); } catch (e2) { /* 그대로 */ }
    }
  }
  try { void document.cookie; } catch (e) {
    let jar = '';
    try { Object.defineProperty(document, 'cookie', { get: () => jar, set: (v) => { jar = String(v).split(';')[0]; }, configurable: true }); } catch (e2) { /* 그대로 */ }
  }
}

export function inject(html, { base, mode, viewer, sim }) {
  let baseHref = base;
  const own = /<base\b[^>]*\bhref\s*=\s*["']?([^"'\s>]+)[^>]*>/i.exec(html);
  if (own) {
    try { baseHref = new URL(own[1], base).href; } catch (e) { /* 원래 주소 */ }
    html = html.replace(own[0], '');
  }
  html = html.replace(/<meta\b[^>]*http-equiv\s*=\s*["']?content-security-policy["']?[^>]*>/gi, '');
  const tags =
    `<base href="${esc(baseHref)}">` +
    `<script>(${shim.toString()})(${JSON.stringify(UA[mode])});</script>` +
    `<script data-mode="${esc(mode)}" data-proxy="/api/proxy" data-base="${esc(baseHref)}" data-viewer-origin="${esc(viewer)}">${sim}</script>`;
  const head = /<head\b[^>]*>/i.exec(html);
  if (head) return html.slice(0, head.index + head[0].length) + tags + html.slice(head.index + head[0].length);
  const htmlTag = /<html\b[^>]*>/i.exec(html);
  if (htmlTag) return html.slice(0, htmlTag.index + htmlTag[0].length) + '<head>' + tags + '</head>' + html.slice(htmlTag.index + htmlTag[0].length);
  return '<!doctype html><head>' + tags + '</head>' + html;
}

/* 못 가져온 이유 — 검사 기록에 남으니 흔한 원인은 알아듣게 바꾼다 */
export function failReason(e) {
  if (e.name === 'TimeoutError') return '응답이 10초 안에 오지 않았어요.';
  const code = e.code || (e.cause && e.cause.code) || '';
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return '주소(도메인)를 찾지 못했어요.';
  if (code === 'ECONNREFUSED') return '서버가 연결을 받지 않았어요. 켜져 있는지 확인해 주세요.';
  if (code === 'ECONNRESET' || code === 'UND_ERR_SOCKET') return '서버가 연결을 끊었어요.';
  if (/CERT|SSL|TLS/.test(code)) return '보안 인증서 문제로 열지 못했어요.';
  return e.message || '가져오지 못했어요.';
}
function fail(res, code, msg) {
  res.statusCode = code;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  /* 뷰어에 실패 이유를 알린다 — 검사 기록의 '실패 이유'가 된다. 이 페이지는 뷰어와 같은 출처라 그 출처로만 보낸다 */
  const note = JSON.stringify({ type: 'gdg:error', code, message: String(msg) }).replace(/</g, '\\u003c');
  res.end(`<!doctype html><meta charset="utf-8"><body style="margin:0;display:grid;place-items:center;height:100vh;background:#0B0D12;color:#C9CED8;font:15px/1.6 system-ui,sans-serif;text-align:center;padding:24px"><div><b style="color:#fff">이 칸을 열지 못했어요</b><br>${esc(msg)}</div><script>try{parent.postMessage(${note},location.origin)}catch(e){}</script>`);
}

/* 그림 밝기 읽기용 — 시뮬레이터가 다른 출처 그림의 픽셀을 읽도록 CORS 를 붙여 돌려준다. 그림(image/*)만, 5MB 까지 */
async function image(req, res, raw) {
  const dest = req.headers['sec-fetch-dest'];
  if (dest && dest !== 'image' && dest !== 'empty') { res.statusCode = 403; return res.end(); }
  let target;
  try { target = new URL(raw); } catch (e) { res.statusCode = 400; return res.end(); }
  try {
    let resp;
    for (let i = 0; ; i++) {
      await checkHost(target);
      resp = await fetch(target, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers: { accept: 'image/*' } });
      const loc = resp.headers.get('location');
      if (resp.status >= 300 && resp.status < 400 && loc && i < MAX_REDIRECTS) { target = new URL(loc, target); continue; }
      break;
    }
    const type = resp.headers.get('content-type') || '';
    if (!resp.ok || !/^image\//i.test(type)) { res.statusCode = 415; return res.end(); }
    const buf = Buffer.from(await resp.arrayBuffer());
    if (buf.length > MAX_BYTES) { res.statusCode = 413; return res.end(); }
    res.statusCode = 200;
    res.setHeader('content-type', type);
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('cache-control', 'public, max-age=600');
    res.setHeader('content-security-policy', "sandbox; default-src 'none'; style-src 'unsafe-inline'");
    res.setHeader('x-content-type-options', 'nosniff');
    res.end(buf);
  } catch (e) {
    res.statusCode = 502;
    res.end();
  }
}

export default async function handler(req, res) {
  const u = new URL(req.url, 'http://local');
  if (u.searchParams.has('img')) return image(req, res, u.searchParams.get('img'));
  const mode = MODES.has(u.searchParams.get('mode')) ? u.searchParams.get('mode') : 'orig';
  const dest = req.headers['sec-fetch-dest'];
  if (dest && dest !== 'iframe') return fail(res, 403, '비교 뷰어 안에서만 열 수 있어요.');

  let target;
  try { target = new URL(u.searchParams.get('url') || ''); } catch (e) { return fail(res, 400, '주소가 올바르지 않아요.'); }

  const proto = (req.headers['x-forwarded-proto'] || (req.socket && req.socket.encrypted ? 'https' : 'http')).split(',')[0].trim();
  const viewer = `${proto}://${req.headers['x-forwarded-host'] || req.headers.host}`;

  let resp;
  try {
    for (let i = 0; ; i++) {
      await checkHost(target);
      resp = await fetch(target, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10000),
        headers: {
          accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
          'accept-language': req.headers['accept-language'] || 'ko-KR,ko;q=0.9',
          ...(UA[mode] ? { 'user-agent': UA[mode] } : {})
        }
      });
      const loc = resp.headers.get('location');
      if (resp.status >= 300 && resp.status < 400 && loc) {
        if (i >= MAX_REDIRECTS) throw new Error('리다이렉트가 너무 많아요');
        target = new URL(loc, target);
        continue;
      }
      break;
    }
  } catch (e) {
    return fail(res, 502, failReason(e));
  }

  const type = resp.headers.get('content-type') || '';
  if (!/text\/html|application\/xhtml/i.test(type)) {
    res.statusCode = 302;
    res.setHeader('location', target.href);
    return res.end();
  }
  const len = Number(resp.headers.get('content-length') || 0);
  if (len > MAX_BYTES) return fail(res, 413, '페이지가 너무 커요(5MB 넘음).');
  const buf = Buffer.from(await resp.arrayBuffer());
  if (buf.length > MAX_BYTES) return fail(res, 413, '페이지가 너무 커요(5MB 넘음).');
  const charset = (/charset=([\w-]+)/i.exec(type) || [])[1] || 'utf-8';
  let html;
  try { html = new TextDecoder(charset).decode(buf); } catch (e) { html = buf.toString('utf8'); }

  res.statusCode = resp.status;
  res.setHeader('content-type', 'text/html; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-security-policy', 'sandbox allow-scripts allow-forms allow-popups allow-modals');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-content-type-options', 'nosniff');
  res.end(inject(html, { base: target.href, mode, viewer, sim: await loadSim() }));
}
