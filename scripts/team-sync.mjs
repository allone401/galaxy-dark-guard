/* 팀 기록 자동 모으기 — GitHub 비공개 저장소를 같이 쓴다. 늘 켜 둘 서버가 필요 없다.
   - 팀원: 내 기록을 records/<GitHub 아이디>.json 으로 올린다(바뀐 뒤 1분 모아서 한 번)
   - 관리자: records/ 아래 파일을 모두 읽어 팀 모아 보기에 보여 준다
   GitHub 일은 팀원 컴퓨터에 로그인된 gh(GitHub CLI)로 한다 — 토큰을 따로 받거나 저장하지 않는다. */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exportRecords, parseExport, cleanMember, cleanName, sanitizeForTeam } from '../apps/viewer/records-core.js';

export const REPO_RE = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const RECORDS_DIR = 'records';
const MAX_REMOTE = 100;

/* gh 실행 — 결과와 오류 글을 그대로 돌려준다. 없으면 code -1 · ENOENT */
export function ghRunner(bin = process.env.GDG_GH || 'gh') {
  return (args, input) => new Promise((resolve) => {
    let p;
    try { p = spawn(bin, args, { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (e) { resolve({ code: -1, stdout: '', stderr: 'ENOENT' }); return; }
    let out = '', err = '';
    const timer = setTimeout(() => p.kill(), 30000);
    p.stdout.on('data', (c) => { out += c; });
    p.stderr.on('data', (c) => { err += c; });
    p.on('error', (e) => { clearTimeout(timer); resolve({ code: -1, stdout: '', stderr: e.code === 'ENOENT' ? 'ENOENT' : String(e) }); });
    p.on('close', (code) => { clearTimeout(timer); resolve({ code, stdout: out, stderr: err }); });
    p.stdin.on('error', () => { /* 끝난 뒤 쓰기 */ });
    p.stdin.end(input === undefined ? '' : input);
  });
}

const notFound = (r) => /HTTP 404|Not Found/i.test(r.stderr);

export function createTeamSync({ dir, records, run = ghRunner(), debounceMs = 60000, now = () => Date.now() }) {
  const file = join(dir, 'config.json');
  let config = { repo: '', share: false, name: '' };
  let loaded = false;
  const status = { gh: null, login: '', canPush: null, repoError: '', checkedAt: 0, lastPush: null, lastError: '', pushing: false };
  let timer = null, lastHash = '', remoteCache = null;

  async function loadConfig() {
    if (loaded) return config;
    try {
      const raw = JSON.parse(await readFile(file, 'utf8'));
      config = { repo: REPO_RE.test(raw.repo || '') ? raw.repo : '', share: !!raw.share, name: cleanName(raw.name) };
    } catch (e) { /* 처음이면 빈 설정 */ }
    loaded = true;
    return config;
  }
  async function saveConfig(patch) {
    await loadConfig();
    const next = { ...config };
    if ('repo' in patch) {
      const repo = String(patch.repo || '').trim().replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '');
      if (repo && !REPO_RE.test(repo)) throw new Error('저장소는 owner/이름 형식으로 적어 주세요');
      if (repo !== next.repo) { status.canPush = null; status.repoError = ''; status.checkedAt = 0; remoteCache = null; lastHash = ''; }
      next.repo = repo;
    }
    if ('share' in patch) next.share = !!patch.share;
    if ('name' in patch) { next.name = cleanName(patch.name); lastHash = ''; }
    config = next;
    await mkdir(dir, { recursive: true });
    await writeFile(file + '.tmp', JSON.stringify(config, null, 1));
    await rename(file + '.tmp', file);
    if (config.share && config.repo) schedule(2000);
    return config;
  }

  /* gh 가 있나 · 로그인했나 · 저장소에 쓸 수 있나 — 1분에 한 번만 묻는다 */
  async function check(force) {
    await loadConfig();
    if (!force && status.checkedAt && now() - status.checkedAt < 60000) return status;
    const u = await run(['api', 'user', '--jq', '.login']);
    if (u.code === -1) { status.gh = false; status.login = ''; }
    else if (u.code !== 0) { status.gh = true; status.login = ''; }
    else { status.gh = true; status.login = u.stdout.trim(); }
    status.canPush = null;
    status.repoError = '';
    if (status.login && config.repo) {
      const r = await run(['api', `repos/${config.repo}`, '--jq', '.permissions.push']);
      if (r.code === 0) status.canPush = r.stdout.trim() === 'true';
      else { status.canPush = false; status.repoError = notFound(r) ? '저장소를 찾지 못했어요. 이름과 초대를 확인해 주세요' : (r.stderr.trim().split('\n')[0] || '저장소를 열지 못했어요').slice(0, 200); }
    }
    status.checkedAt = now();
    return status;
  }

  function owner() {
    return config.name ? `${config.name} (@${status.login})` : `@${status.login}`;
  }
  const pathOf = (login) => `repos/${config.repo}/contents/${RECORDS_DIR}/${encodeURIComponent(login)}.json`;

  /* 올리기 — 바뀐 게 없으면 건너뛴다. 동시에 누가 고쳤으면(sha 가 다르면) 새 sha 로 한 번 더 */
  async function push(force) {
    await loadConfig();
    if (!config.repo || (!config.share && !force) || status.pushing) return status;
    await check(false);
    if (!status.login || !status.canPush) return status;
    const data = await records.read();
    const hash = createHash('sha1').update(JSON.stringify([config.name, data])).digest('hex');
    if (!force && hash === lastHash) return status;
    status.pushing = true;
    try {
      /* 팀에는 걸러낸 기록만 — 서비스 주소 · 화면 제목 · 요소 글자 · 클래스는 빼고 서비스는 별명으로 */
      const body = JSON.stringify(exportRecords(sanitizeForTeam(data), owner(), new Date(now())));
      for (let attempt = 0; attempt < 2; attempt++) {
        const cur = await run(['api', pathOf(status.login), '--jq', '.sha']);
        const sha = cur.code === 0 ? cur.stdout.trim() : null;
        const payload = { message: `records: ${status.login} — 검사 ${data.inspections.length} · 판정 ${data.verdicts.length}`, content: Buffer.from(body).toString('base64'), ...(sha ? { sha } : {}) };
        const r = await run(['api', '-X', 'PUT', pathOf(status.login), '--input', '-'], JSON.stringify(payload));
        if (r.code === 0) {
          lastHash = hash;
          status.lastPush = new Date(now()).toISOString();
          status.lastError = '';
          remoteCache = null;
          return status;
        }
        status.lastError = (r.stderr.trim().split('\n')[0] || '올리지 못했어요').slice(0, 200);
        if (!/409|422|sha/i.test(r.stderr)) break;
      }
      return status;
    } finally {
      status.pushing = false;
    }
  }
  function schedule(ms = debounceMs) {
    if (!config.share || !config.repo) return;
    clearTimeout(timer);
    timer = setTimeout(() => { push(false).catch(() => {}); }, ms);
    if (timer.unref) timer.unref();
  }

  /* 불러오기(관리자) — records/ 의 파일을 모두 읽는다. 1분 동안은 같은 결과를 쓴다 */
  async function pull(force) {
    await loadConfig();
    if (!config.repo) return { repo: '', members: [], errors: [], fetchedAt: null };
    if (!force && remoteCache && now() - remoteCache.at < 60000) return remoteCache.value;
    await check(false);
    const errors = [];
    const members = [];
    if (status.gh === false) errors.push('gh(GitHub CLI)가 없어요');
    else if (!status.login) errors.push('GitHub 로그인이 필요해요');
    else {
      const list = await run(['api', `repos/${config.repo}/contents/${RECORDS_DIR}`, '--jq', '[.[] | select(.type == "file") | .name]']);
      let names = [];
      if (list.code === 0) { try { names = JSON.parse(list.stdout || '[]'); } catch (e) { names = []; } }
      else if (!notFound(list)) errors.push((list.stderr.trim().split('\n')[0] || '저장소를 읽지 못했어요').slice(0, 200));
      for (const n of names.filter((x) => /\.json$/i.test(x)).slice(0, MAX_REMOTE)) {
        const r = await run(['api', '-H', 'Accept: application/vnd.github.raw', `repos/${config.repo}/contents/${RECORDS_DIR}/${encodeURIComponent(n)}`]);
        if (r.code !== 0) { errors.push(`${n}: 읽지 못했어요`); continue; }
        try {
          const m = cleanMember({ ...parseExport(r.stdout, n), importedAt: new Date(now()).toISOString() });
          if (m) members.push({ ...m, login: n.replace(/\.json$/i, ''), source: 'github' });
        } catch (e) { errors.push(`${n}: ${e.message}`); }
      }
    }
    const value = { repo: config.repo, members, errors, fetchedAt: new Date(now()).toISOString() };
    remoteCache = { at: now(), value };
    return value;
  }

  return {
    loadConfig, saveConfig, check, push, schedule, pull, status,
    get config() { return config; }
  };
}
