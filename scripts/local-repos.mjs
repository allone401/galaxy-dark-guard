/* 내 컴퓨터에 받아 둔 저장소 찾기 — GitHub CLI(gh) 없이도 프로젝트를 고를 수 있게.
   문서 · 바탕화면 · GitHub(GitHub Desktop 기본 폴더) 같은 흔한 곳을 몇 단계만 훑어서, .git/config 의 GitHub 주소로
   owner/name 을 알아낸다. 사람이 '내 컴퓨터에서 찾기'를 눌렀을 때만 돈다. 읽기만 하고, 결과는 이 컴퓨터 화면에만 준다. */
import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { delimiter } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { join, basename } from 'node:path';
import { cleanRepo } from '../apps/viewer/records-core.js';

const SKIP = new Set(['node_modules', 'Library', 'Applications', 'Pictures', 'Music', 'Movies', 'Public', 'dist', 'build', 'out', 'vendor', 'Pods', 'DerivedData', 'target', 'venv', '__pycache__', 'coverage', 'tmp', 'temp', 'cache']);
const CACHE_MS = 2 * 60 * 1000;
const WAIT = Symbol('wait');
/* macOS 는 문서 · 바탕화면 · 다운로드 폴더를 처음 열 때 '접근을 허용할까요?' 를 묻고, 답할 때까지 읽기가 멈춘다.
   한 폴더에서 오래 기다리지 않고 건너뛴 뒤, 어느 폴더가 기다리는 중인지 알려 준다 */
function withTimeout(p, ms) {
  let t;
  return Promise.race([p, new Promise((r) => { t = setTimeout(() => r(WAIT), ms); })]).finally(() => clearTimeout(t));
}

/* .git/config 에서 원격 주소 — origin 이 먼저, 없으면 첫 원격 */
export function parseOrigin(config) {
  let first = '';
  for (const sec of String(config || '').split(/^\s*\[/m)) {
    const m = sec.match(/^remote\s+"([^"]+)"\s*\]([\s\S]*)/);
    if (!m) continue;
    const u = (m[2].match(/^\s*url\s*=\s*(.+)$/m) || [])[1];
    if (!u) continue;
    if (m[1] === 'origin') return u.trim();
    if (!first) first = u.trim();
  }
  return first;
}
/* GitHub 원격만 owner/name 으로 — https · git@ · ssh:// 모두 */
export function repoFromRemote(url) {
  const t = String(url || '').trim();
  const m = t.match(/^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^?#\s]+)$/i);
  return m ? cleanRepo(m[1]) : '';
}

export function defaultRoots(home = homedir()) {
  return ['Documents', 'Desktop', 'GitHub', 'github', 'Developer', 'Projects', 'projects', 'code', 'Code', 'dev', 'src', 'workspace', 'repos', 'Sites', 'Downloads']
    .map((d) => join(home, d));
}

/* 너비 우선으로 훑는다 — 저장소를 찾으면 그 안으로는 더 들어가지 않는다. 폴더 수 · 시간에 상한 */
export async function scanLocalRepos({ roots = defaultRoots(), maxDepth = 5, maxDirs = 6000, timeMs = 6000, dirWaitMs = 1500, now = () => Date.now(), list = (d) => readdir(d, { withFileTypes: true }), onFound = () => {} } = {}) {
  const start = now();
  const found = [];
  const waiting = [];
  const seen = new Set();
  const queue = roots.map((r) => [r, 0]);
  let scanned = 0;
  let partial = false;
  while (queue.length) {
    if (scanned >= maxDirs || now() - start > timeMs) { partial = true; break; }
    const [dir, depth] = queue.shift();
    if (seen.has(dir)) continue;
    seen.add(dir);
    scanned++;
    let entries;
    try { entries = await withTimeout(list(dir), dirWaitMs); } catch (e) { continue; }   // 없는 폴더 · 권한 없음
    if (entries === WAIT) { waiting.push(basename(dir)); continue; }               // 접근 허락을 기다리는 중
    if (entries.some((e) => e.name === '.git' && e.isDirectory())) {
      let config = '';
      try { config = await readFile(join(dir, '.git', 'config'), 'utf8'); } catch (e) { /* 깨진 저장소 */ }
      const repo = repoFromRemote(parseOrigin(config));
      /* 같은 저장소를 여러 번 받아 둔 경우 — 최근에 쓴(.git/index 가 바뀐) 폴더를 앞에 */
      let touched = 0;
      try { touched = (await stat(join(dir, '.git', 'index'))).mtimeMs; } catch (e) { /* 아직 커밋 전 */ }
      if (repo) { const x = { repo, path: dir, folder: basename(dir), touched }; found.push(x); onFound(x); }
      continue;
    }
    if (depth >= maxDepth) continue;
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || SKIP.has(e.name)) continue;
      queue.push([join(dir, e.name), depth + 1]);
    }
  }
  found.sort((a, b) => b.touched - a.touched);
  return { repos: found, scanned, partial, waiting };
}

/* 따로 떨어진 프로세스에서 훑는다 — macOS 가 폴더 접근을 묻는 동안 멈춘 읽기가 서버의 파일 일꾼(스레드)을
   붙잡지 않게. 정해진 시간이 지나면 그 프로세스를 끝내고, 그때까지 찾은 것만 쓴다 */
const SELF = fileURLToPath(import.meta.url);
export function scanInChild({ timeMs = 10000, env = process.env, node = process.execPath } = {}) {
  return new Promise((resolve) => {
    const streamed = [];
    let final = null;
    let buf = '';
    let settled = false;
    let p;
    const finish = (partial) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (final) resolve({ repos: final.repos, waiting: final.waiting || [], partial: Boolean(final.partial) });
      else resolve({ repos: streamed.sort((a, b) => b.touched - a.touched), waiting: [], partial });
    };
    const timer = setTimeout(() => { if (p) p.kill(); finish(true); }, timeMs);
    try { p = spawn(node, [SELF, '--scan'], { stdio: ['ignore', 'pipe', 'ignore'], env }); } catch (e) { finish(true); return; }
    p.stdout.on('data', (c) => {
      buf += c;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        try {
          const m = JSON.parse(line);
          if (m.repo && !m.done) streamed.push(m);
          /* 다 찾았으면 바로 돌려준다 — macOS 에서는 접근을 묻는 중인 읽기 때문에 자식이 늦게 끝날 수 있어서 기다리지 않는다 */
          if (m.done) { final = m; finish(false); p.kill(); }
        } catch (e) { /* 깨진 줄 */ }
      }
    });
    p.on('error', () => finish(true));
    p.on('close', () => finish(!final));
  });
}

/* 서버가 쓰는 묶음 — 마지막으로 찾은 결과를 잠깐 기억하고, 주소 찾기에서 그 저장소의 폴더를 알려 준다.
   화면이 보낸 경로는 믿지 않는다 — 여기서 찾은 경로만 쓴다 */
export function createLocalRepos({ scan = scanInChild, now = () => Date.now() } = {}) {
  let last = null;
  return {
    async list(force = false) {
      if (!force && last && now() - last.at < CACHE_MS) return last.value;
      const r = await scan();
      const value = { ok: true, repos: r.repos.map(({ repo, path, folder }) => ({ repo, path, folder })), partial: r.partial, waiting: r.waiting || [] };
      last = { at: now(), value };
      return value;
    },
    pathOf(repo) {
      const key = String(repo || '').toLowerCase();
      const hit = last && last.value.repos.find((x) => x.repo.toLowerCase() === key);
      return hit ? hit.path : '';
    }
  };
}

/* node scripts/local-repos.mjs --scan — 서버가 띄우는 자식 프로세스. 찾는 대로 한 줄씩, 끝나면 정리한 결과를 쓰고 바로 끝낸다
   (멈춘 폴더 읽기가 남아 있어도 프로세스째 끝나서 아무것도 붙잡지 않는다). GDG_SCAN_ROOTS 로 훑을 곳을 바꿀 수 있다(시험용) */
if (process.argv[1] === SELF && process.argv[2] === '--scan') {
  const roots = process.env.GDG_SCAN_ROOTS ? process.env.GDG_SCAN_ROOTS.split(delimiter).filter(Boolean) : defaultRoots();
  const r = await scanLocalRepos({ roots, onFound: (x) => process.stdout.write(JSON.stringify(x) + '\n') });
  process.stdout.write(JSON.stringify({ done: true, repos: r.repos, waiting: r.waiting, partial: r.partial }) + '\n', () => process.exit(0));
}
