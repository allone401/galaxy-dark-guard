#!/usr/bin/env node
/* 내 컴퓨터용 서버 — 뷰어 + 데모 + 라이브러리 + 프록시를 한 주소에서.
   npm run dev          → http://localhost:5178 (이 컴퓨터에서만 열려요)
   npm start            → 같은 서버 + 브라우저 자동 열기 (더블클릭 실행 파일도 이걸 써요)
   HOST=0.0.0.0 npm run dev → 같은 와이파이의 다른 컴퓨터에서도 열려요. 이때는 프록시가 내부 주소를 열지 않아요 */
import http from 'node:http';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const HOST = process.env.HOST || '127.0.0.1';
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const OPEN = process.argv.includes('--open');
/* 보기용 — 팀원이 처음 켰을 때를 내 컴퓨터에서 확인한다. 내 기록은 건드리지 않는다
   --try-new   : 빈 기록(임시 폴더)으로 켠다 → 처음 설정(소개 → 저장소 → 주소)이 뜬다
   --try-no-gh : GitHub CLI 가 없는 컴퓨터처럼 켠다 → 터미널 · 웹의 연결 안내가 뜬다(실제로 설치 · 로그인하지 않는다) */
const TRY_NO_GH = process.argv.includes('--try-no-gh');
if (process.argv.includes('--try-new')) {
  const { mkdtemp } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  process.env.GDG_HOME = await mkdtemp(join(tmpdir(), 'gdg-try-'));
  process.env.PORT ??= TRY_NO_GH ? '5302' : '5301';
  console.log('[보기용] 처음 쓰는 사람처럼 빈 기록으로 켜요 — 내 기록은 그대로예요.');
}
if (TRY_NO_GH) {
  process.env.GDG_GH = join(dirname(fileURLToPath(import.meta.url)), '..', '.no-gh-for-preview');
  console.log('[보기용] GitHub CLI 가 없는 컴퓨터처럼 켜요 — 설치 · 로그인은 실제로 하지 않아요.');
}
if (process.argv.includes('--try-new') || TRY_NO_GH) console.log();

/* 실행 파일로 켤 때(--setup) — 웹 화면을 띄우기 전에 터미널에서 GitHub 연결을 확인하고 도와준다. 사람이 보는 창일 때만 */
if (process.argv.includes('--setup') && process.stdin.isTTY && LOOPBACK) {
  const { runGhSetup } = await import('./gh-setup.mjs');
  const { recordsDir } = await import('./records-store.mjs');
  await runGhSetup({ prefsDir: recordsDir(), simulate: TRY_NO_GH }).catch(() => {});
}
/* 내 컴퓨터에서만 열릴 때만 localhost · 사내 주소(개발 중인 화면)를 프록시로 열어 준다.
   다른 컴퓨터에서도 열리게 띄우면, 남이 이 서버를 거쳐 내부망을 들여다보지 못하게 막는다 */
process.env.GDG_ALLOW_LOCAL ??= LOOPBACK ? '1' : '0';
const { default: proxy } = await import('../apps/viewer/api/proxy.js');
const { createRecordsStore, createTeamStore, handleRecords } = await import('./records-store.mjs');
/* 검사 기록 — 내 컴퓨터에서만 열린 서버일 때만 파일에 쌓는다. 다른 컴퓨터에도 열면 남의 검사가 내 기록에 섞이니 끈다
   (그때 뷰어는 기록을 각자 브라우저에 둔다) */
const records = LOOPBACK ? createRecordsStore() : null;
const team = LOOPBACK ? createTeamStore() : null;
/* 팀 기록 자동 모으기(GitHub) — 켜 두었으면 시작하고 조금 뒤 한 번 올린다 */
const { createTeamSync } = await import('./team-sync.mjs');
const sync = records ? createTeamSync({ dir: records.dir, records }) : null;
const { createRepoFinder } = await import('./repo-links.mjs');
const finder = records ? createRepoFinder() : null;   // 프로젝트 연결 — 저장소에서 배포 주소 찾기
const { createLocalRepos } = await import('./local-repos.mjs');
const local = records ? createLocalRepos() : null;   // gh 없이도 — 내 컴퓨터에 받아 둔 저장소 찾기(누를 때만)
if (sync) sync.loadConfig().then((c) => { if (c.share && c.repo) sync.schedule(5000); }).catch(() => {});

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch (e) { /* 주소를 직접 열면 된다 */ }
}

/* 포트 고르기 — 5178 을 다른 프로그램(다른 프로젝트의 미리보기 서버 등)이 쓰고 있으면 다음 번호로.
   PORT 를 직접 정했으면 그 번호만 쓴다. 이미 켜진 Galaxy Dark Guard 가 있으면 새로 켜지 않고 그 창을 연다.
   localhost 는 IPv4 · IPv6 둘 다 볼 수 있어서 두 쪽을 다 확인한다(한쪽만 비어 있으면 브라우저가 남의 서버로 갈 수 있다) */
function answers(host, port) {
  return new Promise((resolve) => {
    const s = net.connect({ host, port });
    const done = (v) => { s.destroy(); resolve(v); };
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
    s.setTimeout(400, () => done(false));
  });
}
const inUse = async (port) => (await Promise.all([answers('127.0.0.1', port), answers('::1', port)])).some(Boolean);
async function isOurs(port) {
  for (const h of ['127.0.0.1', '[::1]']) {
    try {
      const t = await (await fetch(`http://${h}:${port}/`, { signal: AbortSignal.timeout(800) })).text();
      if (t.includes('<title>Galaxy Dark Guard</title>')) return true;
    } catch (e) { /* 이 쪽은 아님 */ }
  }
  return false;
}
const FIXED = !!process.env.PORT;
let PORT = Number(process.env.PORT || 5178);
for (let i = 0; ; i++, PORT++) {
  if (await isOurs(PORT)) {
    console.log(`이미 켜져 있어요 → http://localhost:${PORT}`);
    if (OPEN) openBrowser(`http://localhost:${PORT}`);
    process.exit(0);
  }
  if (!(await inUse(PORT))) break;
  if (FIXED || i >= 11) {
    console.error(FIXED ? `${PORT}번 포트를 다른 프로그램이 쓰고 있어요. 다른 번호로 실행해 주세요. 예) PORT=5190 npm start`
      : `5178 ~ ${PORT}번 포트를 모두 다른 프로그램이 쓰고 있어요. 번호를 정해 실행해 주세요. 예) PORT=6178 npm start`);
    process.exit(1);
  }
}
const URL_HERE = `http://localhost:${PORT}`;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };
const MOUNTS = [
  ['/lib/gdg-sim.js', 'packages/sim/gdg-sim.js'],
  ['/lib/calibration.json', 'packages/sim/calibration.json'],
  ['/lib/', 'packages/runtime/'],
  ['/demo/', 'examples/demo/'],
  ['/', 'apps/viewer/']
];

const server = http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/api/proxy') return proxy(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); });
  if (path.startsWith('/api/records')) {
    if (!records) { res.statusCode = 404; return res.end('not found'); }
    return handleRecords(req, res, records, PORT, team, sync, finder, local).catch((e) => { res.statusCode = 500; res.end(String(e)); });
  }
  for (const [prefix, dir] of MOUNTS) {
    if (!(path === prefix || path.startsWith(prefix))) continue;
    let rel = prefix.endsWith('/') ? path.slice(prefix.length) : '';
    let file = normalize(join(root, dir, rel));
    if (!file.startsWith(join(root, dir.replace(/[^/]*$/, '')))) break;
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      const body = await readFile(file);
      res.setHeader('content-type', TYPES[extname(file)] || 'application/octet-stream');
      res.setHeader('cache-control', 'no-store');
      return res.end(body);
    } catch (e) { break; }
  }
  res.statusCode = 404;
  res.end('not found');
});

server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  /* 확인한 사이에 누가 먼저 잡은 경우 */
  console.error(`${PORT}번 포트를 방금 다른 프로그램이 잡았어요. 다시 실행해 주세요.`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Galaxy Dark Guard → ${URL_HERE}${PORT !== 5178 && !FIXED ? '  (5178번은 다른 프로그램이 쓰고 있어서 이 번호로 켰어요)' : ''}`);
  console.log(LOOPBACK ? '이 컴퓨터에서만 열려요. 이 창을 닫거나 Ctrl+C 를 누르면 꺼져요.' : `같은 네트워크의 다른 컴퓨터에서도 열려요(${HOST}). 내부 주소는 열지 않아요.`);
  if (records) console.log(`검사 기록 → ${records.file}`);
  if (OPEN) openBrowser(URL_HERE);
});
