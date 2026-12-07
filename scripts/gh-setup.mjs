/* 실행 파일(start-mac.command · start-windows.bat · npm start)로 켤 때 — 웹 화면을 띄우기 전에 터미널에서
   GitHub 연결(GitHub CLI 설치 · 로그인)을 확인하고, 필요하면 그 자리에서 도와준다.
   - 이미 연결돼 있으면 한 줄만 보여 주고 넘어간다
   - 하나하나 물어보고(Y/n) 사람이 고른 것만 한다. 설치 · 로그인 화면은 공식 도구(brew · winget · gh)가 그대로 보여 준다
   - '다시 묻지 않기'를 고르면 다음부터는 묻지 않는다(~/.galaxy-dark-guard/launcher.json)
   연결하지 않아도 웹 화면은 그대로 켜진다 — 저장소는 내 컴퓨터에서 찾거나 직접 적으면 된다. */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInterface } from 'node:readline';

const GH_PAGE = 'https://cli.github.com';

/* gh 가 있는 곳 — PATH 의 gh, 아니면 흔히 깔리는 곳(더블클릭으로 연 창 · 방금 설치해서 PATH 가 아직 안 바뀐 창) */
export function ghCandidates(platform = process.platform, env = process.env) {
  if (env.GDG_GH) return [env.GDG_GH];   // 정해 둔 gh 만 — 보기용(--try-no-gh)에서는 없는 경로라 '설치 안 됨'이 된다
  if (platform === 'win32') {
    return ['gh', join(env.ProgramFiles || 'C:\\Program Files', 'GitHub CLI', 'gh.exe'), join(env.LOCALAPPDATA || '', 'Programs', 'GitHub CLI', 'gh.exe')];
  }
  return ['gh', '/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/home/linuxbrew/.linuxbrew/bin/gh'];
}

/* 명령 실행 — 결과만 받는다 */
export function runQuiet(bin, args) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { resolve({ code: -1, stdout: '', stderr: 'ENOENT' }); return; }
    let out = '', err = '';
    const t = setTimeout(() => p.kill(), 20000);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', () => { clearTimeout(t); resolve({ code: -1, stdout: '', stderr: 'ENOENT' }); });
    p.on('close', (code) => { clearTimeout(t); resolve({ code, stdout: out, stderr: err }); });
  });
}
/* 사람이 직접 보고 답하는 명령(설치 · 로그인) — 이 창을 그대로 넘겨준다 */
export function runInteractive(bin, args) {
  return new Promise((resolve) => {
    let p;
    try { p = spawn(bin, args, { stdio: 'inherit' }); } catch (e) { resolve(-1); return; }
    p.on('error', () => resolve(-1));
    p.on('close', (code) => resolve(code));
  });
}
function openUrl(url, platform = process.platform) {
  const [cmd, args] = platform === 'darwin' ? ['open', [url]] : platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
  try { spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); } catch (e) { /* 주소를 보고 직접 열면 된다 */ }
}

/* 지금 상태 — missing(설치 안 됨) · logged-out(로그인 전) · ok */
export async function ghStatus({ run = runQuiet, candidates = ghCandidates() } = {}) {
  for (const bin of candidates) {
    if (bin !== 'gh' && !existsSync(bin)) continue;
    const v = await run(bin, ['--version']);
    if (v.code !== 0) continue;
    /* gh auth status — 로그인돼 있으면 0. 계정 이름은 그 글에서 읽는다(API 를 한 번 더 부르지 않게) */
    const a = await run(bin, ['auth', 'status', '--hostname', 'github.com']);
    const text = a.stdout + a.stderr;
    const login = (text.match(/account\s+([A-Za-z0-9-]+)/) || text.match(/as\s+([A-Za-z0-9-]+)/) || [])[1] || '';
    if (a.code === 0) return { state: 'ok', bin, login: login || '로그인됨' };
    return { state: 'logged-out', bin };
  }
  return { state: 'missing' };
}

/* 한 글자 답 받기 — Enter 만 누르면 기본값 */
function asker(input, output) {
  return (q, dflt = 'y') => new Promise((resolve) => {
    const rl = createInterface({ input, output, terminal: false });
    output.write(q);
    rl.once('line', (line) => { resolve((line.trim()[0] || dflt).toLowerCase()); rl.close(); });   // 답을 먼저 — close 가 '건너뛰기'로 덮지 않게
    rl.once('close', () => resolve(dflt === 'y' ? 'n' : dflt));   // 입력이 끊기면 건너뛴다
  });
}
/* 설치를 기다리기 — 몇 초마다 gh 가 생겼는지 보고, Enter 를 누르면 그만 기다린다 */
function waitForInstall({ input, output, check, everyMs = 2000, maxMs = 10 * 60 * 1000 }) {
  return new Promise((resolve) => {
    const rl = createInterface({ input, output, terminal: false });
    let done = false;
    const end = (v) => { if (done) return; done = true; clearInterval(timer); clearTimeout(limit); rl.close(); resolve(v); };
    rl.once('line', () => end(null));
    const timer = setInterval(async () => { const s = await check(); if (s.state !== 'missing') end(s); }, everyMs);
    const limit = setTimeout(() => end(null), maxMs);
  });
}

async function readPrefs(dir) {
  try { return JSON.parse(await readFile(join(dir, 'launcher.json'), 'utf8')) || {}; } catch (e) { return {}; }
}
async function writePrefs(dir, prefs) {
  try { await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'launcher.json'), JSON.stringify(prefs, null, 1)); } catch (e) { /* 못 쓰면 다음에 또 묻는다 */ }
}

/* 터미널 안내 — 끝나면 { state, bin, login } 을 돌려준다. bin 이 PATH 밖이면 서버가 그 경로로 gh 를 부르게 GDG_GH 를 정한다 */
export async function runGhSetup({
  input = process.stdin, output = process.stdout, platform = process.platform, prefsDir,
  status = () => ghStatus({ candidates: ghCandidates(platform) }),
  quiet = runQuiet, interactive = runInteractive, open = (u) => openUrl(u, platform), wait = waitForInstall, everyMs, simulate = false
} = {}) {
  /* 보기용 — 묻는 것까지만 보여 주고, 설치 · 로그인 · 페이지 열기는 하지 않는다 */
  if (simulate) {
    interactive = async (bin, args) => { output.write(`  (보기용이라 실행하지 않아요: ${[bin, ...args].join(' ')})\n`); return 0; };
    open = (u) => output.write(`  (보기용이라 열지 않아요: ${u})\n`);
    wait = async () => null;
  }
  const say = (s = '') => output.write(s + '\n');
  const ask = asker(input, output);
  say('GitHub 연결을 확인해요…');
  let s = await status();
  const done = (st) => {
    if (st.bin && st.bin !== 'gh') process.env.GDG_GH = st.bin;
    return st;
  };
  if (s.state === 'ok') { say(`✓ GitHub 에 연결돼 있어요 (@${s.login})`); say(); return done(s); }

  const prefs = prefsDir ? await readPrefs(prefsDir) : {};
  if (prefs.skipGhSetup) {
    say('· GitHub 연결은 건너뛰고 있어요. 저장소는 웹 화면에서 내 컴퓨터에서 찾거나 직접 적을 수 있어요.');
    say(`  다시 물어보게 하려면 ${prefsDir ? join(prefsDir, 'launcher.json') : 'launcher.json'} 을 지우세요.`);
    say();
    return done(s);
  }
  const choice = async (q) => {
    const a = await ask(`${q} [Y 예 / n 이번엔 건너뛰기 / x 다시 묻지 않기] `);
    if (a === 'x' && prefsDir) await writePrefs(prefsDir, { ...prefs, skipGhSetup: true });
    return a === 'y';
  };

  if (s.state === 'missing') {
    say();
    say('GitHub CLI(gh)가 없어요. 프로젝트 저장소 목록 · 배포 주소 찾기 · 팀 기록 올리기에 써요.');
    if (!(await choice('지금 설치할까요?'))) { say('→ 건너뛰고 켜요.'); say(); return done(s); }
    const hasBrew = platform === 'darwin' && (await quiet('brew', ['--version'])).code === 0;
    const hasWinget = platform === 'win32' && (await quiet('winget', ['--version'])).code === 0;
    if (hasBrew || hasWinget) {
      say(hasBrew ? '→ Homebrew 로 설치해요(brew install gh). 몇 분 걸릴 수 있어요.' : '→ winget 으로 설치해요. 약관 확인을 물으면 직접 답해 주세요.');
      say();
      await interactive(hasBrew ? 'brew' : 'winget', hasBrew ? ['install', 'gh'] : ['install', '--id', 'GitHub.cli', '-e']);
      s = await status();
    }
    if (s.state === 'missing') {
      say();
      say(`→ 설치 페이지를 열어요: ${GH_PAGE}`);
      say(`  ${platform === 'win32' ? "'Download for Windows'" : "'Download for Mac'"} 을 눌러 설치해 주세요. 설치가 끝나면 자동으로 이어져요. (그만 기다리려면 Enter)`);
      open(GH_PAGE);
      s = (await wait({ input, output, check: status, ...(everyMs ? { everyMs } : {}) })) || s;
    }
    if (s.state === 'missing') { say('→ 설치를 확인하지 못했어요. 일단 켜요 — 웹 화면의 안내로 나중에 해도 돼요.'); say(); return done(s); }
    say('✓ GitHub CLI 를 설치했어요.');
  }

  if (s.state === 'logged-out') {
    say();
    say('GitHub 로그인이 필요해요. 브라우저에서 한 번만 로그인하면 돼요.');
    if (!(await choice('지금 로그인할까요?'))) { say('→ 건너뛰고 켜요.'); say(); return done(s); }
    say('→ 화면에 나오는 한 번용 코드를 복사하고 Enter 를 누르면 브라우저가 열려요. 거기에 코드를 붙여 넣고 승인해 주세요.');
    say('  "Authenticate Git with your GitHub credentials?" 를 물으면 Y 를 눌러도 돼요.');
    say();
    await interactive(s.bin, ['auth', 'login', '--hostname', 'github.com', '--git-protocol', 'https', '--web']);
    s = await status();
    if (s.state !== 'ok') { say('→ 로그인을 확인하지 못했어요. 일단 켜요 — 웹 화면의 안내로 나중에 해도 돼요.'); say(); return done(s); }
  }
  say(`✓ GitHub 에 연결됐어요 (@${s.login})`);
  say();
  return done(s);
}
