#!/usr/bin/env node
/* 내 컴퓨터용 서버 — 뷰어 + 데모 + 라이브러리 + 프록시를 한 주소에서.
   npm run dev          → http://localhost:5178 (이 컴퓨터에서만 열려요)
   npm start            → 같은 서버 + 브라우저 자동 열기 (더블클릭 실행 파일도 이걸 써요)
   HOST=0.0.0.0 npm run dev → 같은 와이파이의 다른 컴퓨터에서도 열려요. 이때는 프록시가 내부 주소를 열지 않아요 */
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 5178);
const HOST = process.env.HOST || '127.0.0.1';
const LOOPBACK = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
const OPEN = process.argv.includes('--open');
const URL_HERE = `http://localhost:${PORT}`;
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
if (sync) sync.loadConfig().then((c) => { if (c.share && c.repo) sync.schedule(5000); }).catch(() => {});

function openBrowser(url) {
  const [cmd, args] = process.platform === 'darwin' ? ['open', [url]]
    : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]]
    : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch (e) { /* 주소를 직접 열면 된다 */ }
}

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
    return handleRecords(req, res, records, PORT, team, sync).catch((e) => { res.statusCode = 500; res.end(String(e)); });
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

server.on('error', async (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  /* 이미 켜져 있으면(실행 파일을 두 번 누른 경우) 그 창을 그대로 쓴다 */
  const ours = await fetch(URL_HERE).then((r) => r.text()).then((t) => t.includes('Galaxy Dark Guard')).catch(() => false);
  if (ours) {
    console.log(`이미 켜져 있어요 → ${URL_HERE}`);
    if (OPEN) openBrowser(URL_HERE);
    process.exit(0);
  }
  console.error(`${PORT}번 포트를 다른 프로그램이 쓰고 있어요. 다른 번호로 실행해 주세요. 예) PORT=5190 npm start`);
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Galaxy Dark Guard → ${URL_HERE}`);
  console.log(LOOPBACK ? '이 컴퓨터에서만 열려요. 이 창을 닫거나 Ctrl+C 를 누르면 꺼져요.' : `같은 네트워크의 다른 컴퓨터에서도 열려요(${HOST}). 내부 주소는 열지 않아요.`);
  if (records) console.log(`검사 기록 → ${records.file}`);
  if (OPEN) openBrowser(URL_HERE);
});
