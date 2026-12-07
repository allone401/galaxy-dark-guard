#!/usr/bin/env node
/* 전 · 후 비교 캡처 — PR 에 "어디가 어떻게 대응됐는지" 그림으로 붙이려고.
   비교 뷰어를 크롬(헤드리스)으로 열어 갤럭시 '어둡게 보기' 칸만 찍고, 대응 전(지금 배포본) · 대응 후(고친 코드)를 나란히 붙인다.
   빨간 테두리 = 어둡게 눌리는 요소, 초록 테두리 = 대응으로 지킨 요소(뷰어의 위험 표시 · 바뀐 곳 표시 그대로).

   node scripts/shots.mjs --before <지금 배포본 주소> --after <고친 코드를 띄운 주소> [옵션]
     --report <파일>     수정 요청서(.md) — 담은 화면의 주소마다 찍는다(없으면 시작 주소 한 장)
     --out <폴더>        그림을 둘 곳(기본: 임시 폴더 — 프로젝트 폴더에 그림이 남아 커밋되지 않게)
     --motion            움직임을 그대로 두고 찍기(기본은 '동작 줄이기'로 찍어 두 장이 같은 순간이 되게)
     --serve <폴더>      고친 앱 폴더를 CORS 를 허용한 서버로 직접 띄워 '대응 후'로 쓴다(마스크 · 글꼴이 실기기처럼 보이게)
     --no-off            어둡게 보기 '끔' 비교(시안 · 대응 전 · 대응 후)를 찍지 않기
     --pr <번호>         (--upload 와 함께) 그 PR 본문의 '전 · 후 비교' 칸을 새 그림으로 바꾸고, 다시 찍은 거면 PR 에 댓글을 남긴다
     --upload <owner/repo> --folder <이름>
                         그 저장소의 gdg-shots 브랜치(그림 전용, main 과 섞이지 않음)에 올리고 PR 본문용 마크다운을 낸다
   크롬 · 엣지 · 크로미움 중 하나가 있어야 해요(CHROME_PATH 로 직접 정할 수도 있어요). */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, extname, join, resolve, sep } from 'node:path';
import http from 'node:http';
import { stat } from 'node:fs/promises';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { parseFixReport } from '../apps/viewer/fix-prompt.js';
import { ghRunner, REPO_RE } from './team-sync.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const SHOTS_BRANCH = 'gdg-shots';
const MAX_SCREENS = 6;

/* ── 인자 ── */
export function parseArgs(argv) {
  const o = { out: '', off: true };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = argv[i + 1];
    if (k === '--before') { o.before = v; i++; }
    else if (k === '--after') { o.after = v; i++; }
    else if (k === '--report') { o.report = v; i++; }
    else if (k === '--out') { o.out = v; i++; }
    else if (k === '--upload') { o.upload = v; i++; }
    else if (k === '--folder') { o.folder = v; i++; }
    else if (k === '--pr') { o.pr = v; i++; }
    else if (k === '--motion') o.motion = true;
    else if (k === '--no-off') o.off = false;
    else if (k === '--serve') { o.serve = v; i++; }
    else if (k === '--help' || k === '-h') o.help = true;
  }
  return o;
}

/* 찍을 화면 — 요청서에 담긴 화면의 주소(경로 + 해시)를 대응 전 · 후 주소에 똑같이 붙인다. 같은 주소는 한 번 */
export function plannedShots({ before, after, report }) {
  const base = (u) => new URL(u);
  const shots = [];
  const seen = new Set();
  const screens = (report && report.screens) || [];
  for (const s of screens) {
    if (s.common || !s.href) continue;
    let rel;
    try { const u = new URL(s.href); rel = u.pathname + u.search + u.hash; } catch (e) { continue; }
    if (seen.has(rel)) continue;
    seen.add(rel);
    const join2 = (b) => { const u = base(b); const r = new URL(rel, u.origin); return r.href; };
    shots.push({ heading: s.heading || rel, before: join2(before), after: join2(after) });
    if (shots.length >= MAX_SCREENS) break;
  }
  if (!shots.length) shots.push({ heading: (screens[0] && screens[0].heading) || '첫 화면', before: base(before).href, after: base(after).href });
  /* 숨은 화면(모달 · 단계 화면)은 주소로 열 수 없어 찍지 못한다 — PR 에 밝힌다 */
  const hidden = screens.filter((s) => !s.common && s.key && String(s.key).startsWith('scan:')).map((s) => s.heading).filter(Boolean);
  return { shots, hidden: [...new Set(hidden)] };
}

/* PR 본문의 '전 · 후 비교' 칸 — 이 두 표시 사이만 도구가 바꾼다(사람이 쓴 본문은 그대로) */
export const SECTION_START = '<!-- gdg-shots:start -->';
export const SECTION_END = '<!-- gdg-shots:end -->';
/* 본문에 칸이 있으면 바꾸고, 없으면 기계용 리포트 앞(없으면 맨 끝)에 넣는다. replaced = 예전 그림이 있었나 */
export function upsertShotsSection(body, md) {
  const text = String(body || '');
  const a = text.indexOf(SECTION_START), b = text.indexOf(SECTION_END);
  if (a >= 0 && b > a) return { body: text.slice(0, a) + md + text.slice(b + SECTION_END.length), replaced: true };
  const at = text.indexOf('<details><summary>기계용 리포트');
  if (at >= 0) return { body: text.slice(0, at) + md + '\n\n' + text.slice(at), replaced: false };
  return { body: (text ? text.replace(/\s*$/, '') + '\n\n' : '') + md, replaced: false };
}
/* 찍은 때를 파일 이름에 — 다시 찍어도 예전 그림을 덮어쓰지 않는다(리뷰어가 보던 그림이 예고 없이 바뀌지 않게) */
export function shotStamp(d = new Date()) {
  const z = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

/* PR 에 싣기 — 본문의 비교 칸을 새 그림으로 바꾸고, 다시 찍은 거면 타임라인에 보이게 댓글을 남긴다 */
export async function publishToPr({ repo, pr, md, files, folder, run = ghRunner() }) {
  if (!REPO_RE.test(repo) || !/^\d+$/.test(String(pr))) throw new Error('PR 번호나 저장소 이름이 올바르지 않아요');
  const api = (args, input) => run(['api', ...args], input === undefined ? undefined : JSON.stringify(input));
  const got = await api([`repos/${repo}/pulls/${pr}`]);
  if (got.code !== 0) throw new Error(`PR #${pr} 를 읽지 못했어요`);
  const info = JSON.parse(got.stdout);
  const { body, replaced } = upsertShotsSection(info.body, md);
  const put = await api(['-X', 'PATCH', `repos/${repo}/pulls/${pr}`, '--input', '-'], { body });
  if (put.code !== 0) throw new Error(`PR #${pr} 본문을 바꾸지 못했어요`);
  if (replaced) {
    const sha = info.head && info.head.sha ? String(info.head.sha).slice(0, 7) : '';
    const url = (f) => `https://github.com/${repo}/blob/${SHOTS_BRANCH}/${folder}/${f.name}?raw=true`;
    const lines = [`**전 · 후 비교 그림을 다시 찍었어요**${sha ? ` — 이때 PR 최신 커밋 \`${sha}\`` : ''}. 본문의 비교 칸도 새 그림으로 바꿨어요(예전 그림은 \`${SHOTS_BRANCH}\` 브랜치에 그대로 있어요).`, ''];
    for (const f of files) lines.push(`${f.kind === 'off' ? '어둡게 보기 끔' : '어둡게 보기 켬'} · ${f.heading}`, '', `![${f.heading}](${url(f)})`, '');
    const c = await api(['-X', 'POST', `repos/${repo}/issues/${pr}/comments`, '--input', '-'], { body: lines.join('\n') });
    if (c.code !== 0) throw new Error('다시 찍었다는 댓글을 남기지 못했어요(본문은 바꿨어요)');
  }
  return { replaced };
}

/* PR 본문에 붙일 마크다운 — 어둡게 보기 켬(전 · 후) · 끔(시안 · 전 · 후) */
export function shotsMarkdown({ repo, folder, files, hidden = [] }) {
  const url = (f) => `https://github.com/${repo}/blob/${SHOTS_BRANCH}/${folder}/${f.name}?raw=true`;
  const on = files.filter((f) => f.kind !== 'off');
  const off = files.filter((f) => f.kind === 'off');
  const L = [SECTION_START, '## 전 · 후 비교 (갤럭시 삼성 인터넷 · 시뮬레이터)', ''];
  L.push('### 어둡게 보기 켬', '', '왼쪽은 지금 배포본(이미 있던 삼성 대응 포함), 오른쪽은 이 PR 이에요. 빨간 테두리 = 어둡게 눌리는 요소 · 초록 테두리 = **이 PR 로 새로 지킨 요소**.', '');
  for (const f of on) L.push(`**${f.heading}**`, '', `![${f.heading} — 어둡게 보기 켬 · 대응 전 · 후](${url(f)})`, '');
  if (off.length) {
    L.push('### 어둡게 보기 끔 — 시안과 같아야 해요', '', '삼성 인터넷에서 어둡게 보기를 끈 화면이에요. 색 · 그림자 규칙은 어둡게 보기 켬에서만 걸려야 해서, 세 화면이 같아야 해요.', '');
    for (const f of off) L.push(`**${f.heading}**`, '', `![${f.heading} — 어둡게 보기 끔 · 시안 · 대응 전 · 후](${url(f)})`, '');
  }
  if (hidden.length) L.push(`숨은 화면(${hidden.join(' · ')})은 주소로 바로 열 수 없어 찍지 못했어요.`, '');
  L.push("> 시뮬레이터로 그린 근사 화면이에요(보정 기기 Galaxy S26 FE · 삼성 인터넷 29 — 폴드 등 다른 기기에서는 눌리는 정도가 조금 달라요). 두 장을 같은 순간으로 맞추려고 '동작 줄이기' 상태로 찍어서 날아다니는 그림 같은 움직이는 요소는 빠질 수 있어요. 최종 확인은 갤럭시 실기기(어둡게 보기 켬 · 끔)로 해 주세요.");
  L.push(SECTION_END);
  return L.join('\n');
}

/* 고친 앱 폴더를 띄우는 정적 서버 — 모든 응답에 CORS 허용. 뷰어가 <base> 로 원래 주소의 자원을 받는데,
   CSS 마스크 그림 · 웹 글꼴은 CORS 로 받아서 보통 정적 서버(python -m http.server 등)로는 막힌다 */
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf', '.otf': 'font/otf', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
export async function serveDir(dir) {
  const root = resolve(dir);
  const server = http.createServer(async (req, res) => {
    let file;
    try { file = resolve(root, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch (e) { res.statusCode = 400; return res.end(); }
    if (file !== root && !file.startsWith(root + sep)) { res.statusCode = 403; return res.end(); }
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      const data = await readFile(file);
      res.setHeader('content-type', TYPES[extname(file).toLowerCase()] || 'application/octet-stream');
      res.setHeader('access-control-allow-origin', '*');
      res.setHeader('cache-control', 'no-store');
      res.end(data);
    } catch (e) { res.statusCode = 404; res.end('not found'); }
  });
  const port = await freePort();
  await new Promise((ok) => server.listen(port, '127.0.0.1', ok));
  return { url: `http://127.0.0.1:${port}/`, stop: () => server.close() };
}

/* ── 크롬 찾기 ── */
export function chromeCandidates(platform = process.platform, env = process.env) {
  if (env.CHROME_PATH) return [env.CHROME_PATH];
  if (platform === 'darwin') return ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  if (platform === 'win32') {
    const pf = env.ProgramFiles || 'C:\\Program Files', pf86 = env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', la = env.LOCALAPPDATA || '';
    return [join(pf, 'Google/Chrome/Application/chrome.exe'), join(pf86, 'Google/Chrome/Application/chrome.exe'), join(la, 'Google/Chrome/Application/chrome.exe'), join(pf86, 'Microsoft/Edge/Application/msedge.exe')];
  }
  return ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium'];
}

/* ── 크롬 개발자 도구 연결(파이프) — 따로 깔 것 없이 Node 20 에서도 돈다 ── */
function openChrome(bin, profile) {
  /* 사이트 칸(iframe)까지 같은 프로세스에 두어 화면 흉내(동작 줄이기 등)가 칸 안에도 걸리게 */
  const p = spawn(bin, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check', '--disable-site-isolation-trials', '--disable-features=IsolateOrigins,site-per-process', `--user-data-dir=${profile}`, '--remote-debugging-pipe', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const toChrome = p.stdio[3], fromChrome = p.stdio[4];
  let id = 0, buf = '';
  const pending = new Map();
  fromChrome.on('data', (c) => {
    buf += c;
    let i;
    while ((i = buf.indexOf('\0')) >= 0) {
      const msg = JSON.parse(buf.slice(0, i));
      buf = buf.slice(i + 1);
      if (msg.id && pending.has(msg.id)) { const { ok, no } = pending.get(msg.id); pending.delete(msg.id); msg.error ? no(new Error(msg.error.message)) : ok(msg.result); }
    }
  });
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => {
    const n = ++id;
    pending.set(n, { ok, no });
    toChrome.write(JSON.stringify({ id: n, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
  });
  return { proc: p, send, close: () => { try { p.kill(); } catch (e) { /* 이미 꺼짐 */ } } };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => ok(port)); }); });

/* 비교 뷰어 서버 — 내 기록을 건드리지 않게 빈 임시 폴더로 */
async function startViewer(home) {
  const port = await freePort();
  const p = spawn(process.execPath, [join(ROOT, 'scripts/dev.mjs')], { env: { ...process.env, PORT: String(port), GDG_HOME: home, GDG_ALLOW_LOCAL: '1' }, stdio: 'ignore' });
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`http://localhost:${port}/`); if (r.ok) return { port, stop: () => p.kill() }; } catch (e) { /* 켜지는 중 */ }
    await sleep(200);
  }
  p.kill();
  throw new Error('비교 뷰어를 켜지 못했어요');
}

/* 한 주소의 갤럭시 칸 찍기 — '대응 후' 보기(사이트의 삼성 대응이 켜진 상태)로, 위험 표시를 켠 채.
   대응 전(지금 배포본)은 초록 표시를 끄고, 그때 지키던 요소 목록을 돌려준다.
   대응 후(이 PR)는 그 목록을 기준으로 넘겨 받아, 초록 = 이 PR 로 새로 지킨 요소만 */
async function shootGalaxy(cdp, sessionId, viewerUrl, target, { keptOn = true, baseline = null } = {}) {
  const ev = async (expression) => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  await cdp.send('Page.navigate', { url: `${viewerUrl}/?shots=1&url=${encodeURIComponent(target)}` }, sessionId);
  const ready = await ev(`(async () => {
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      const b = document.querySelector('#scan-all');
      if (b && !b.disabled) return true;
      await new Promise((r) => setTimeout(r, 300));
    }
    return false;
  })()`);
  if (!ready) throw new Error(`${target} 를 열지 못했어요(30초)`);
  await ev(`document.querySelector('[data-view="after"]').click(); true`);
  await sleep(3500);   // 늦게 뜨는 그림 · 다시 재기
  const keptKeys = await ev(`window.gdgShots ? window.gdgShots.kept() : []`);
  const riskPaths = await ev(`window.gdgShots ? window.gdgShots.risks() : []`);
  if (baseline) await ev(`window.gdgShots && window.gdgShots.setBaseline(${JSON.stringify(baseline.keptKeys)}, ${JSON.stringify(baseline.riskPaths)}); true`);
  if (!keptOn) await ev(`(() => { const b = document.querySelector('[data-opt="kept"]'); if (b && b.getAttribute('aria-pressed') === 'true') b.click(); return true; })()`);
  await sleep(500);
  const rect = await ev(`(() => { const el = document.querySelector('.device--galaxy .device__body') || document.querySelector('.device--galaxy'); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 } }, sessionId);
  return { png: Buffer.from(shot.data, 'base64'), keptKeys, riskPaths };
}

/* 두 장을 나란히 — 같은 크롬에서 작은 HTML 을 그려 찍는다 */
async function compose(cdp, sessionId, { heading, site, before, after, motion = false }) {
  const b64 = (buf) => 'data:image/png;base64,' + buf.toString('base64');
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#0F1218} #card{display:inline-block;padding:28px 32px 24px;background:#0F1218;color:#EDF0F6;font:15px/1.5 -apple-system,'Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif}
    h1{margin:0 0 4px;font-size:20px} p{margin:0 0 20px;color:#AEB5C4;font-size:13px}
    .row{display:flex;gap:28px;align-items:flex-start} figure{margin:0;text-align:center}
    figcaption{margin:0 0 10px;font-weight:600} figcaption small{display:block;margin-top:2px;color:#8890A0;font-weight:400;font-size:12px} figcaption span{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:6px;font-size:12px}
    .b span{background:#3A1D22;color:#FF9AA2} .a span{background:#14331F;color:#7EE2A0} img{display:block;height:780px}
    .legend{margin-top:16px;color:#8890A0;font-size:12px}</style>
    <div id="card"><h1>${esc(heading)}</h1><p>${esc(site)} · 갤럭시 삼성 인터넷 '어둡게 보기' 시뮬레이터</p>
    <div class="row"><figure class="b"><figcaption>대응 전<span>지금 배포본</span><small>이미 있던 삼성 대응은 켜진 상태</small></figcaption><img src="${b64(before)}"></figure>
    <figure class="a"><figcaption>대응 후<span>이 PR</span><small>초록 = 이 PR 로 새로 지킨 요소</small></figcaption><img src="${b64(after)}"></figure></div>
    <p class="legend">빨간 테두리 = 어둡게 눌리는 요소 · 초록 테두리 = 이 PR 로 새로 지킨 요소 · ${motion ? '움직임 그대로 찍음 — 두 장의 순간이 다를 수 있어요' : '동작 줄이기 상태로 찍음 — 움직이는 요소는 빠질 수 있어요'} · 최종 확인은 실기기로</p></div>`;
  await cdp.send('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) }, sessionId);
  await sleep(600);
  /* 내용 상자만큼만 — 화면 크기대로 찍으면 오른쪽 · 아래에 빈 자리가 남는다 */
  const box = (await cdp.send('Runtime.evaluate', { expression: '(() => { const r = document.getElementById("card").getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; })()', returnByValue: true }, sessionId)).result.value;
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: box.w, height: box.h, scale: 1 }, captureBeyondViewport: true }, sessionId);
  return Buffer.from(shot.data, 'base64');
}

/* 어둡게 보기 끔 — 시안(일반 브라우저) · 끔 대응 전 · 끔 대응 후 세 칸을 한 장에. 갤럭시 크기(412 × 915)로 프록시 화면을 띄워 찍는다 */
async function shootOff(cdp, sessionId, viewerUrl, { heading, site, before, after }) {
  const px = (mode, u) => `${viewerUrl}/api/proxy?mode=${mode}&url=${encodeURIComponent(u)}`;
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cell = (cls, title, tag, note, src) => `<figure class="${cls}"><figcaption>${title}<span>${tag}</span><small>${note}</small></figcaption><div class="ph"><iframe src="${esc(src)}" onload="window.__n=(window.__n||0)+1"></iframe></div></figure>`;
  const html = `<!doctype html><meta charset="utf-8"><style>
    body{margin:0;background:#0F1218} #card{display:inline-block;padding:28px 32px 24px;color:#EDF0F6;font:15px/1.5 -apple-system,'Apple SD Gothic Neo','Malgun Gothic',system-ui,sans-serif}
    h1{margin:0 0 4px;font-size:20px} p{margin:0 0 20px;color:#AEB5C4;font-size:13px} .row{display:flex;gap:24px;align-items:flex-start}
    figure{margin:0;text-align:center} figcaption{margin:0 0 10px;font-weight:600} figcaption span{display:inline-block;margin-left:6px;padding:1px 8px;border-radius:6px;font-size:12px;background:#232836;color:#C9CED8}
    figcaption small{display:block;margin-top:2px;color:#8890A0;font-weight:400;font-size:12px} .b span{background:#3A1D22;color:#FF9AA2} .a span{background:#14331F;color:#7EE2A0}
    .ph{width:412px;height:915px;border-radius:28px;overflow:hidden;box-shadow:0 0 0 10px #1C1D21,0 0 0 11px #34363c;margin:12px} iframe{width:412px;height:915px;border:0;display:block;background:#fff}
    .legend{margin-top:18px;color:#8890A0;font-size:12px}</style>
    <div id="card"><h1>${esc(heading)} — 어둡게 보기 끔</h1><p>${esc(site)} · 삼성 인터넷에서 어둡게 보기를 끈 화면 · 세 화면이 같아야 해요</p>
    <div class="row">${cell('o', '시안', '일반 브라우저', '지금 배포본 · 삼성 아님', px('orig', before))}${cell('b', '끔 · 대응 전', '지금 배포본', '삼성 인터넷 · 어둡게 보기 끔', px('sam-light', before))}${cell('a', '끔 · 대응 후', '이 PR', '삼성 인터넷 · 어둡게 보기 끔', px('sam-light', after))}</div>
    <p class="legend">색 · 그림자를 바꾸는 규칙은 어둡게 보기 켬(.is-fdark)에서만 걸려야 해요 — 끔 화면이 시안과 다르면 규칙이 새는 거예요</p></div>`;
  /* 틀 페이지는 뷰어 서버 주소(localhost)에서 그린다 — data: 주소에서는 크롬이 localhost 화면을 칸에 넣지 못하게 막는다(사설망 접근 보호) */
  const ev = async (expression) => (await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, sessionId)).result.value;
  await cdp.send('Page.navigate', { url: `${viewerUrl}/__gdg-shots-off` }, sessionId);
  await sleep(400);
  await ev(`(() => { document.open(); document.write(${JSON.stringify(html)}); document.close(); return true; })()`);
  await ev(`(async () => { const t0 = Date.now(); while ((window.__n || 0) < 3 && Date.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 300)); return window.__n || 0; })()`);
  await sleep(3500);   // 늦게 뜨는 그림 · 글꼴
  const box = await ev('(() => { const r = document.getElementById("card").getBoundingClientRect(); return { w: Math.ceil(r.width), h: Math.ceil(r.height) }; })()');
  const shot = await cdp.send('Page.captureScreenshot', { format: 'png', clip: { x: 0, y: 0, width: box.w, height: box.h, scale: 1 }, captureBeyondViewport: true }, sessionId);
  return Buffer.from(shot.data, 'base64');
}

/* ── gdg-shots 브랜치에 올리기 — 그림만 담는 브랜치라 main · PR 의 바뀐 파일에 섞이지 않는다 ── */
export async function uploadShots({ repo, folder, files, run = ghRunner() }) {
  if (!REPO_RE.test(repo)) throw new Error('저장소 이름이 올바르지 않아요(owner/name)');
  const api = (args, input) => run(['api', ...args], input === undefined ? undefined : JSON.stringify(input));
  const ref = await api([`repos/${repo}/git/ref/heads/${SHOTS_BRANCH}`]);
  if (ref.code !== 0) {
    if (!/HTTP 404|Not Found/i.test(ref.stderr)) throw new Error('GitHub 에 연결하지 못했어요 — gh auth login 을 확인해 주세요');
    /* 처음이면 아무 이력 없는 브랜치를 만든다(설명 파일 하나) */
    const readme = '# gdg-shots\n\nGalaxy Dark Guard 가 PR 마다 올리는 전 · 후 비교 그림이에요. 앱 코드와 섞이지 않게 이 브랜치에만 둬요.\n';
    const blob = JSON.parse((await api(['-X', 'POST', `repos/${repo}/git/blobs`, '--input', '-'], { content: readme, encoding: 'utf-8' })).stdout);
    const tree = JSON.parse((await api(['-X', 'POST', `repos/${repo}/git/trees`, '--input', '-'], { tree: [{ path: 'README.md', mode: '100644', type: 'blob', sha: blob.sha }] })).stdout);
    const commit = JSON.parse((await api(['-X', 'POST', `repos/${repo}/git/commits`, '--input', '-'], { message: 'gdg-shots: 전 · 후 비교 그림 브랜치', tree: tree.sha, parents: [] })).stdout);
    const made = await api(['-X', 'POST', `repos/${repo}/git/refs`, '--input', '-'], { ref: `refs/heads/${SHOTS_BRANCH}`, sha: commit.sha });
    if (made.code !== 0) throw new Error(`${SHOTS_BRANCH} 브랜치를 만들지 못했어요`);
  }
  for (const f of files) {
    const path = `${folder}/${f.name}`;
    const old = await api([`repos/${repo}/contents/${path}?ref=${SHOTS_BRANCH}`]);
    const sha = old.code === 0 ? JSON.parse(old.stdout).sha : undefined;
    const put = await api(['-X', 'PUT', `repos/${repo}/contents/${path}`, '--input', '-'], { message: `gdg-shots: ${path}`, content: f.data.toString('base64'), branch: SHOTS_BRANCH, ...(sha ? { sha } : {}) });
    if (put.code !== 0) throw new Error(`${path} 를 올리지 못했어요`);
  }
}

/* ── 실행 ── */
async function main() {
  const o = parseArgs(process.argv.slice(2));
  if (o.help || !o.before || (!o.after && !o.serve)) {
    console.log('사용: node scripts/shots.mjs --before <지금 배포본 주소> (--after <고친 코드 주소> | --serve <고친 앱 폴더>) [--report 요청서.md] [--out 폴더] [--no-off] [--motion] [--upload owner/repo --folder 이름 [--pr 번호]]');
    process.exit(o.help ? 0 : 1);
  }
  const report = o.report ? parseFixReport(await readFile(o.report, 'utf8')) : null;
  /* --serve — 고친 앱 폴더를 CORS 를 허용한 서버로 띄워 '대응 후' 주소로 쓴다 */
  const served = o.serve ? await serveDir(o.serve) : null;
  if (served) { o.after = o.after ? new URL(new URL(o.after).pathname + new URL(o.after).search + new URL(o.after).hash, served.url).href : served.url; console.log(`· 고친 앱 폴더를 띄웠어요 → ${o.after}`); }
  const { shots, hidden } = plannedShots({ before: o.before, after: o.after, report });
  const bin = chromeCandidates().find((p) => existsSync(p));
  if (!bin) { console.error('크롬 · 엣지 · 크로미움을 찾지 못했어요. 설치하거나 CHROME_PATH 로 경로를 알려 주세요.'); process.exit(2); }

  const tmp = await mkdtemp(join(tmpdir(), 'gdg-shots-'));
  const viewer = await startViewer(join(tmp, 'home'));
  const cdp = openChrome(bin, join(tmp, 'profile'));
  const out = o.out ? resolve(o.out) : join(tmpdir(), `gdg-shots-${Date.now()}`);
  await mkdir(out, { recursive: true });
  const files = [];
  const stamp = shotStamp();
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1500, height: 1250, deviceScaleFactor: 2, mobile: false }, sessionId);
    /* 동작 줄이기 — 날아다니는 그림 · 반짝임이 멈춰 대응 전 · 후 두 장이 같은 순간이 된다(사이트가 이 설정을 따를 때) */
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, ...(o.motion ? [] : [{ name: 'prefers-reduced-motion', value: 'reduce' }])] }, sessionId);
    const site = new URL(o.before).host;
    for (const [i, s] of shots.entries()) {
      console.log(`· ${s.heading} — 대응 전 찍는 중…`);
      const b = await shootGalaxy(cdp, sessionId, `http://localhost:${viewer.port}`, s.before, { keptOn: false });
      console.log(`· ${s.heading} — 대응 후 찍는 중…`);
      const a = await shootGalaxy(cdp, sessionId, `http://localhost:${viewer.port}`, s.after, { keptOn: true, baseline: { keptKeys: b.keptKeys, riskPaths: b.riskPaths } });
      const before = b.png, after = a.png;
      const both = await compose(cdp, sessionId, { heading: s.heading, site, before, after, motion: !!o.motion });
      const n = i + 1;
      for (const [name, data] of [[`before-${n}.png`, before], [`after-${n}.png`, after], [`compare-${n}.png`, both]]) await writeFile(join(out, name), data);
      files.push({ name: `compare-${n}-${stamp}.png`, heading: s.heading, data: both, kind: 'on' });
      if (o.off) {
        console.log(`· ${s.heading} — 어둡게 보기 끔(시안 · 대응 전 · 후) 찍는 중…`);
        const offPng = await shootOff(cdp, sessionId, `http://localhost:${viewer.port}`, { heading: s.heading, site, before: s.before, after: s.after });
        await writeFile(join(out, `off-${n}.png`), offPng);
        files.push({ name: `off-${n}-${stamp}.png`, heading: s.heading, data: offPng, kind: 'off' });
      }
    }
  } finally {
    cdp.close();
    viewer.stop();
    if (served) served.stop();
    await rm(tmp, { recursive: true, force: true }).catch(() => {});
  }
  console.log(`✓ 비교 그림 ${files.length}장 → ${out}`);
  if (o.upload) {
    const folder = (o.folder || `pr-${Date.now()}`).replace(/[^A-Za-z0-9._/-]/g, '-');
    await uploadShots({ repo: o.upload, folder, files });
    const md = shotsMarkdown({ repo: o.upload, folder, files, hidden });
    await writeFile(join(out, 'pr-shots.md'), md);
    if (o.pr) {
      const { replaced } = await publishToPr({ repo: o.upload, pr: o.pr, md, files, folder });
      console.log(`✓ ${o.upload} 의 ${SHOTS_BRANCH} 브랜치에 올리고 PR #${o.pr} 본문의 비교 칸을 ${replaced ? '새 그림으로 바꿨어요 — 다시 찍었다는 댓글도 남겼어요' : '넣었어요'}.`);
    } else {
      console.log(`✓ ${o.upload} 의 ${SHOTS_BRANCH} 브랜치에 올렸어요 — PR 본문에 붙일 마크다운:\n`);
      console.log(md);
    }
  } else if (hidden.length) {
    console.log(`숨은 화면(${hidden.join(' · ')})은 주소로 열 수 없어 찍지 못했어요.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error('✗ ' + e.message); process.exit(1); });
}
