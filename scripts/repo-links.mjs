/* 저장소에서 배포 주소 찾기 — 프로젝트(GitHub 저장소)를 먼저 연결하고, 그 저장소가 어디에 배포됐는지 후보를 모은다.
   저장소마다 배포 방식이 달라서 한 곳만 보지 않는다. 찾은 것은 '후보'일 뿐이고, 사람이 골라서 등록한다.
   ① 저장소 홈페이지 칸 ② GitHub 배포 기록(Vercel · Cloudflare Pages · Actions 가 남긴 것) ③ GitHub Pages
   ④ 저장소 파일(README · package.json · 워크플로 · hosts.json · CNAME · wrangler)에 적힌 주소
   GitHub 일은 이 컴퓨터에 로그인된 gh 로 한다(읽기만). 내 컴퓨터에서만 열린 서버일 때만 쓴다. */
import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { ghRunner, REPO_RE } from './team-sync.mjs';
import { stackFromPackage } from '../apps/viewer/fix-prompt.js';

const MAX_LINKS = 16;
const MAX_FILES = 14;
const CACHE_MS = 5 * 60 * 1000;

/* 주소처럼 보여도 서비스가 아닌 곳 — 문서 · 도구 · 글꼴 · 저장소 사이트 */
const NOISE = /(^|\.)(github\.com|githubusercontent\.com|npmjs\.(com|org)|yarnpkg\.com|shields\.io|figma\.com|notion\.(so|site)|google\.com|googleapis\.com|gstatic\.com|w3\.org|schema\.org|example\.(com|org|net)|vercel\.com|cloudflare\.com|netlify\.com|jsdelivr\.net|unpkg\.com|cdnjs\.cloudflare\.com|mozilla\.org|wikipedia\.org|youtube\.com|youtu\.be|apple\.com|microsoft\.com|anthropic\.com|claude\.(ai|com)|openai\.com|slack\.com|atlassian\.net|stackoverflow\.com|medium\.com|nodejs\.org|reactjs\.org|react\.dev|vuejs\.org|nextjs\.org|vitejs\.dev|tailwindcss\.com|supabase\.(co|com)|sentry\.io|amazonaws\.com|docker\.com|localhost|127\.0\.0\.1|0\.0\.0\.0)$/i;

/* 글 속의 주소 — 출처 + 경로만, 서비스가 아닌 곳은 뺀다 */
export function extractUrls(text) {
  const out = [];
  const seen = new Set();
  for (const m of String(text || '').matchAll(/https?:\/\/[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?::\d+)?(?:\/[A-Za-z0-9._~%!$&'()*+,;=:@/-]*)?/g)) {
    let u;
    try { u = new URL(m[0].replace(/[).,;:'"]+$/, '')); } catch (e) { continue; }
    if (NOISE.test(u.hostname) || /\$\{|\{\{/.test(m[0])) continue;
    const key = u.origin + u.pathname.replace(/\/+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u.origin + u.pathname);
  }
  return out;
}

/* Cloudflare Pages 는 배포마다 <해시>.<프로젝트>.pages.dev 를 만든다 — 늘 같은 <프로젝트>.pages.dev 로 바꾼다 */
export function pagesAlias(url) {
  try {
    const u = new URL(url);
    const m = u.hostname.match(/^[0-9a-f]{8}\.([a-z0-9-]+)\.pages\.dev$/i);
    return m ? `https://${m[1]}.pages.dev/` : null;
  } catch (e) { return null; }
}
/* Vercel 배포 하나의 주소(<프로젝트>-<해시9>-<팀>.vercel.app) — 로그인을 요구하거나 옛 화면일 수 있다 */
export function isVercelDeployUrl(url) {
  try { return /-[a-z0-9]{9}-[a-z0-9-]+\.vercel\.app$/i.test(new URL(url).hostname); } catch (e) { return false; }
}

/* hosts.json 처럼 { 앱 이름: [호스트 …] } 모양이면 앱 이름을 이름표로 */
export function hostsFrom(json) {
  const out = [];
  if (!json || typeof json !== 'object' || Array.isArray(json)) return out;
  for (const [key, val] of Object.entries(json)) {
    if (key.startsWith('$')) continue;
    for (const h of Array.isArray(val) ? val : [val]) {
      if (typeof h !== 'string') continue;
      const host = h.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
      if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host) && !NOISE.test(host)) out.push({ label: key, url: `https://${host}/` });
    }
  }
  return out;
}

/* 같은 주소는 하나로 — 먼저 들어온(더 믿을 만한) 것을 남기되, 나중 것이 앱 폴더를 알면 이름표 · 폴더를 받아 온다
   (예: 홈페이지 칸의 주소 = hosts.json 의 visitor 주소) */
export function mergeLinks(list) {
  const out = [];
  const seen = new Map();
  for (const l of list) {
    let key;
    try { const u = new URL(l.url); key = (u.host + u.pathname.replace(/\/+$/, '')).toLowerCase(); } catch (e) { continue; }
    const ex = seen.get(key);
    if (ex) {
      if (!ex.folder && l.folder) Object.assign(ex, { folder: l.folder, label: l.label, note: `${ex.note} · ${l.note}`, pick: ex.pick || l.pick });
      continue;
    }
    const copy = { ...l };
    seen.set(key, copy);
    out.push(copy);
  }
  return out.slice(0, MAX_LINKS);
}

/* gh 가 막힌 이유 — 화면이 고르게 code 도 같이 준다. no-gh: 설치 안 됨, no-login: 로그인 안 됨 */
const ghCode = (r) => {
  if (r.stderr === 'ENOENT') return 'no-gh';
  if (/auth login|not logged|authentication/i.test(r.stderr)) return 'no-login';
  if (/HTTP 404|Not Found/i.test(r.stderr)) return 'not-found';
  if (/HTTP 403/i.test(r.stderr)) return 'forbidden';
  return 'other';
};
const GH_ERRORS = {
  'no-gh': 'GitHub CLI(gh)가 없어요. 설치하고 gh auth login 으로 로그인해 주세요',
  'no-login': 'GitHub 로그인이 필요해요 — 터미널에서 gh auth login',
  'not-found': '저장소를 찾지 못했어요 — 이름이 맞는지, 이 계정에 권한이 있는지 확인해 주세요',
  forbidden: 'GitHub 이 요청을 막았어요(권한 · 요청 한도)',
  other: 'GitHub 에서 읽지 못했어요'
};
const ghFail = (r, extra = {}) => { const code = ghCode(r); return { ok: false, code, error: GH_ERRORS[code], ...extra }; };

/* 저장소 파일에서 주소 · 스택 — GitHub 에서 읽든 내 컴퓨터 폴더에서 읽든 같은 규칙 */
const WANTED = [[/(^|\/)hosts\.json$/, 3], [/(^|\/)CNAME$/, 2], [/(^|\/)wrangler\.(toml|jsonc?)$/, 2], [/^README\.md$/i, 1], [/^package\.json$/, 1], [/^\.github\/workflows\/[^/]+\.ya?ml$/, 6], [/^[^/]+\/README\.md$/i, 2]];
export function wantedFiles(paths) {
  const out = [];
  for (const [re, n] of WANTED) out.push(...paths.filter((p) => re.test(p)).slice(0, n));
  return [...new Set(out)].slice(0, MAX_FILES);
}
async function fromFiles(paths, dirs, read) {
  let pkg = null;
  const fileLinks = [];
  for (const path of wantedFiles(paths)) {
    const text = await read(path);
    if (text == null) continue;
    const top = path.includes('/') && !path.startsWith('.') ? path.split('/')[0] : '';
    if (/(^|\/)hosts\.json$/.test(path)) {
      let j = null; try { j = JSON.parse(text); } catch (e) { /* 아니면 글로 */ }
      for (const h of hostsFrom(j)) fileLinks.push({ ...h, source: 'file', note: path, folder: dirs.has(h.label) ? h.label : '', pick: true });
      continue;
    }
    if (/(^|\/)CNAME$/.test(path)) {
      const host = text.trim().split(/\s/)[0];
      if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host)) fileLinks.push({ url: `https://${host}/`, label: top || '사이트', source: 'file', note: path, folder: top, pick: true });
      continue;
    }
    if (path === 'package.json') {
      try { pkg = JSON.parse(text); } catch (e) { pkg = null; }
      if (pkg && typeof pkg.homepage === 'string' && /^https?:\/\//.test(pkg.homepage)) fileLinks.push({ url: pkg.homepage, label: 'package.json', source: 'file', note: 'package.json 의 homepage', pick: false });
      continue;
    }
    for (const url of extractUrls(text)) fileLinks.push({ url, label: top || '', source: 'file', note: path, folder: top && dirs.has(top) ? top : '', pick: false });
  }
  return { fileLinks, pkg };
}
/* 내 컴퓨터의 저장소 폴더 파일 목록 — git 이 있으면 git ls-files(GitHub 의 파일 목록과 같다), 없으면 몇 단계만 훑는다 */
export function gitFiles(root, bin = 'git') {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(bin, ['-C', root, 'ls-files', '-z'], { stdio: ['ignore', 'pipe', 'ignore'] }); } catch (e) { resolve(null); return; }
    let out = '';
    const timer = setTimeout(() => p.kill(), 8000);
    p.stdout.on('data', (c) => { if (out.length < 20e6) out += c; });
    p.on('error', () => { clearTimeout(timer); resolve(null); });
    p.on('close', (code) => { clearTimeout(timer); resolve(code === 0 ? out.split('\0').filter(Boolean) : null); });
  });
}
async function localTree(root) {
  const tracked = await gitFiles(root);
  if (tracked) return { files: tracked, dirs: new Set(tracked.filter((p) => p.includes('/')).map((p) => p.split('/')[0])) };
  return walkTree(root);
}
async function walkTree(root, { maxDepth = 4, maxEntries = 20000 } = {}) {
  const files = [];
  const dirs = new Set();
  const queue = [['', 0]];
  let n = 0;
  while (queue.length && n < maxEntries) {
    const [rel, depth] = queue.shift();
    let entries;
    try { entries = await readdir(join(root, rel), { withFileTypes: true }); } catch (e) { continue; }
    for (const e of entries) {
      if (++n > maxEntries) break;
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (e.name === 'node_modules' || e.name === '.git' || (e.name.startsWith('.') && e.name !== '.github')) continue;
        if (!rel) dirs.add(e.name);
        if (depth < maxDepth) queue.push([p, depth + 1]);
      } else if (e.isFile()) files.push(p);
    }
  }
  return { files, dirs };
}
async function readSmall(path) {
  try {
    const st = await stat(path);
    return st.size < 200000 ? await readFile(path, 'utf8') : null;
  } catch (e) { return null; }
}

const json = (r) => { try { return JSON.parse(r.stdout); } catch (e) { return null; } };
const ymd = (s) => String(s || '').slice(0, 10);

export function createRepoFinder({ run = ghRunner(), now = () => Date.now() } = {}) {
  const cache = new Map();
  const api = (path, raw) => run(['api', ...(raw ? ['-H', 'Accept: application/vnd.github.raw'] : []), path]);

  /* 이 계정이 쓸 수 있는 저장소 — 최근에 푸시한 것부터 */
  async function repos() {
    const r = await api('user/repos?per_page=100&sort=pushed&affiliation=owner,collaborator,organization_member');
    if (r.code !== 0) return ghFail(r, { repos: [] });
    const list = (json(r) || []).filter((x) => x && x.full_name).map((x) => ({
      repo: x.full_name,
      private: Boolean(x.private),
      pushedAt: x.pushed_at || null,
      homepage: x.homepage || '',
      description: String(x.description || '').slice(0, 100),
      push: Boolean(x.permissions && x.permissions.push)
    }));
    return { ok: true, repos: list };
  }

  /* GitHub 에 연결하지 못했을 때 — 내 컴퓨터에 받아 둔 저장소 폴더의 파일로만 찾는다(배포 기록 · 홈페이지 칸은 못 본다) */
  async function localLinks(repo, root, why) {
    const { files, dirs } = await localTree(root);
    const { fileLinks, pkg } = await fromFiles(files, dirs, (p) => readSmall(join(root, ...p.split('/'))));
    return {
      ok: true,
      source: 'local',
      code: why.code,
      repo,
      stack: pkg ? stackFromPackage(pkg) : { id: 'vanilla', name: '바닐라 HTML · CSS · JS', why: '맨 위에 package.json 이 없어요' },
      folders: [...dirs].filter((d) => !d.startsWith('.')).slice(0, 40),
      links: mergeLinks(fileLinks)
    };
  }

  async function links(repoRaw, { localPath = '' } = {}) {
    const repo = String(repoRaw || '');
    if (!REPO_RE.test(repo) || repo.includes('..')) return { ok: false, error: '저장소 이름이 올바르지 않아요(예: my-org/my-app)' };
    const hit = cache.get(repo.toLowerCase());
    if (hit && now() - hit.at < CACHE_MS) return hit.value;

    const info = await api(`repos/${repo}`);
    if (info.code !== 0) return localPath ? localLinks(repo, localPath, ghFail(info)) : ghFail(info);
    const meta = json(info) || {};
    const branch = meta.default_branch || 'HEAD';
    const found = [];

    /* ① 홈페이지 칸 */
    if (meta.homepage && /^https?:\/\//i.test(meta.homepage)) found.push({ url: meta.homepage, label: '홈페이지', source: 'homepage', note: '저장소 정보의 홈페이지', pick: true });

    /* ② 배포 기록 — 환경마다 가장 최근 것 */
    const dep = await api(`repos/${repo}/deployments?per_page=30`);
    const envs = new Map();
    for (const d of (dep.code === 0 && json(dep)) || []) if (d && d.environment && !envs.has(d.environment) && envs.size < 5) envs.set(d.environment, d);
    const prodFirst = [...envs].sort(([a], [b]) => Number(/prod/i.test(b)) - Number(/prod/i.test(a)));
    for (const [env, d] of prodFirst) {
      const path = String(d.statuses_url || '').replace(/^https:\/\/api\.github\.com\//, '');
      if (!/^repos\/[^?]+\/statuses$/.test(path)) continue;
      const st = await api(`${path}?per_page=1`);
      const s = st.code === 0 && (json(st) || [])[0];
      const url = s && (s.environment_url || s.target_url);
      if (!url || !/^https?:\/\//i.test(url)) continue;
      const by = d.creator && d.creator.login ? d.creator.login.replace(/\[bot\]$/, '') : '';
      const alias = pagesAlias(url);
      const prod = /prod/i.test(env);
      if (alias) found.push({ url: alias, label: env, source: 'deploy', note: `${by || '배포'} · ${ymd(d.created_at)} · 늘 같은 주소`, pick: prod });
      else if (isVercelDeployUrl(url)) found.push({ url, label: env, source: 'deploy', note: `${ymd(d.created_at)} 배포 하나의 주소 — 로그인을 요구하거나 옛 화면일 수 있어요`, pick: false });
      else found.push({ url, label: env, source: 'deploy', note: `${by || '배포'} · ${ymd(d.created_at)}`, pick: prod });
    }

    /* ③ GitHub Pages */
    if (meta.has_pages) {
      const pg = await api(`repos/${repo}/pages`);
      const p = pg.code === 0 && json(pg);
      if (p && p.html_url) found.push({ url: p.html_url, label: 'GitHub Pages', source: 'pages', note: 'GitHub Pages', pick: true });
    }

    /* ④ 저장소 파일 */
    const tree = await api(`repos/${repo}/git/trees/${encodeURIComponent(branch)}?recursive=1`);
    const items = ((tree.code === 0 && json(tree)) || {}).tree || [];
    const files = items.filter((t) => t.type === 'blob' && (t.size || 0) < 200000).map((t) => t.path);
    const dirs = new Set(items.filter((t) => t.type === 'tree' && !t.path.includes('/')).map((t) => t.path));
    const { fileLinks, pkg } = await fromFiles(files, dirs, async (path) => {
      const r = await api(`repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(branch)}`, true);
      return r.code === 0 ? r.stdout : null;
    });
    found.push(...fileLinks);

    const stack = pkg ? stackFromPackage(pkg) : { id: 'vanilla', name: '바닐라 HTML · CSS · JS', why: '맨 위에 package.json 이 없어요' };
    const value = {
      ok: true,
      repo: meta.full_name || repo,
      private: Boolean(meta.private),
      defaultBranch: branch,
      stack,
      folders: [...dirs].filter((d) => !d.startsWith('.')).slice(0, 40),
      links: mergeLinks(found)
    };
    cache.set(repo.toLowerCase(), { at: now(), value });
    return value;
  }

  return { repos, links };
}
