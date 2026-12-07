/* 검사 기록을 내 컴퓨터 파일(~/.galaxy-dark-guard/records.json)에 쌓는다.
   서버(dev.mjs)가 /api/records 로 열어 주고, 내 컴퓨터에서만 열린 서버일 때만 켜진다. */
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { emptyRecords, normalizeRecords, upsertInspection, upsertVerdict, upsertService, upsertProject, emptyTeam, normalizeTeam, upsertMember, removeMember } from '../apps/viewer/records-core.js';

export function recordsDir() {
  return process.env.GDG_HOME || join(homedir(), '.galaxy-dark-guard');
}

export function createRecordsStore(dir = recordsDir()) {
  const file = join(dir, 'records.json');
  let data = null;
  let queue = Promise.resolve();

  async function load() {
    if (data) return data;
    try { data = normalizeRecords(JSON.parse(await readFile(file, 'utf8'))); }
    catch (e) { data = emptyRecords(); }
    return data;
  }
  /* 쓰기는 하나씩 — 임시 파일에 쓰고 바꿔 끼워서, 쓰다 꺼져도 파일이 깨지지 않게 */
  function save() {
    queue = queue.then(async () => {
      await mkdir(dir, { recursive: true });
      const tmp = file + '.tmp';
      await writeFile(tmp, JSON.stringify(data, null, 1));
      await rename(tmp, file);
    }).catch(() => { /* 다음 쓰기에서 다시 */ });
    return queue;
  }

  return {
    dir,
    file,
    async read() { return load(); },
    async putInspection(x) { await load(); const r = upsertInspection(data, x); if (r) await save(); return r; },
    async putVerdict(x) { await load(); const r = upsertVerdict(data, x); if (r) await save(); return r; },
    async putService(x) { await load(); const r = upsertService(data, x); if (r) await save(); return r; },
    async putProject(x) { await load(); const r = upsertProject(data, x); if (r) await save(); return r; },
    /* 기록을 지워도 내 서비스 · 프로젝트 목록(설정)은 남긴다 */
    async clear() { await load(); data = { ...emptyRecords(), services: data.services, projects: data.projects }; await save(); return data; }
  };
}

/* 팀 모아 보기 — 팀원이 내보낸 기록을 관리자 컴퓨터의 team.json 에 모아 둔다 */
export function createTeamStore(dir = recordsDir()) {
  const file = join(dir, 'team.json');
  let data = null;
  let queue = Promise.resolve();
  async function load() {
    if (data) return data;
    try { data = normalizeTeam(JSON.parse(await readFile(file, 'utf8'))); }
    catch (e) { data = emptyTeam(); }
    return data;
  }
  function save() {
    queue = queue.then(async () => {
      await mkdir(dir, { recursive: true });
      const tmp = file + '.tmp';
      await writeFile(tmp, JSON.stringify(data));
      await rename(tmp, file);
    }).catch(() => { /* 다음 쓰기에서 다시 */ });
    return queue;
  }
  return {
    dir,
    file,
    async read() { return load(); },
    async put(m) { await load(); const r = upsertMember(data, m); if (r) await save(); return r; },
    async remove(id) { await load(); const ok = removeMember(data, String(id || '')); if (ok) await save(); return ok; }
  };
}

/* 요청 검사 — 이 서버 화면에서 보낸 요청만 받는다.
   Host 를 보면 DNS 바꿔치기(다른 이름으로 이 서버를 부르기)를 막고, Origin 을 보면 다른 사이트가 브라우저를 시켜 쓰는 걸 막는다 */
export function checkRecordsRequest(req, port) {
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
  if (!hosts.includes(req.headers.host)) return '이 컴퓨터의 주소로만 열 수 있어요';
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return '다른 사이트에서 온 요청이에요';
  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (!origin || !hosts.map((h) => 'http://' + h).includes(origin)) return '다른 사이트에서 온 요청이에요';
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return 'JSON 으로 보내 주세요';
  }
  return null;
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res, code, body) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/* /api/records 길 — 처리했으면 true. team 이 있으면 팀 모아 보기 길도, finder 가 있으면 저장소 주소 찾기 길도 연다 */
export async function handleRecords(req, res, store, port, team, sync, finder, local) {
  const path = new URL(req.url, 'http://x').pathname;
  if (!path.startsWith('/api/records')) return false;
  const bad = checkRecordsRequest(req, port);
  if (bad) { json(res, 403, { error: bad }); return true; }

  if (req.method === 'GET' && path === '/api/records') {
    const data = await store.read();
    json(res, 200, { where: store.file, ...data });
    return true;
  }
  /* 이 도구가 놓인 곳 — 수정 요청서에 전 · 후 비교 캡처 명령(node "<여기>/scripts/shots.mjs")을 적는다 */
  if (req.method === 'GET' && path === '/api/records/tool') {
    const root = join(dirname(fileURLToPath(import.meta.url)), '..');
    json(res, 200, { ok: true, root, shots: `node "${join(root, 'scripts', 'shots.mjs')}"` });
    return true;
  }
  if (req.method === 'GET' && path === '/api/records/team') {
    if (!team) { json(res, 404, { error: '없는 길이에요' }); return true; }
    json(res, 200, { where: team.file, ...(await team.read()) });
    return true;
  }
  /* GitHub 로 팀 기록 모으기 — 설정 · 상태 · 불러오기 */
  const syncView = () => ({ config: sync.config, status: { ...sync.status } });
  if (req.method === 'GET' && (path === '/api/records/sync' || path === '/api/records/team-remote')) {
    if (!sync) { json(res, 404, { error: '없는 길이에요' }); return true; }
    if (path === '/api/records/sync') { await sync.check(false); json(res, 200, syncView()); }
    else json(res, 200, await sync.pull(new URL(req.url, 'http://x').searchParams.get('force') === '1'));
    return true;
  }
  /* 프로젝트 연결 — 이 계정이 쓸 수 있는 저장소 목록, 한 저장소에서 찾은 배포 주소 후보(읽기만) */
  if (req.method === 'GET' && (path === '/api/records/repos' || path === '/api/records/repo-links' || path === '/api/records/local-repos')) {
    const q = new URL(req.url, 'http://x').searchParams;
    if (path === '/api/records/local-repos') {
      if (!local) { json(res, 404, { error: '없는 길이에요' }); return true; }
      json(res, 200, await local.list(q.get('force') === '1'));
      return true;
    }
    if (!finder) { json(res, 404, { error: '없는 길이에요' }); return true; }
    if (path === '/api/records/repos') json(res, 200, await finder.repos());
    else {
      const repo = q.get('repo') || '';
      /* 내 컴퓨터에서 찾은 저장소면 그 폴더도 — 경로는 화면이 아니라 서버가 찾은 목록에서 */
      const localPath = q.get('local') === '1' && local ? local.pathOf(repo) : '';
      json(res, 200, await finder.links(repo, { localPath }));
    }
    return true;
  }
  if (req.method !== 'POST') { json(res, 405, { error: '지원하지 않는 요청이에요' }); return true; }

  /* 팀원 한 명의 기록은 클 수 있어서(검사 수천 건) 팀 길만 넉넉히 받는다 */
  let body;
  try { body = JSON.parse(await readBody(req, path === '/api/records/team' ? 32 * 1024 * 1024 : 64 * 1024)); }
  catch (e) { json(res, 400, { error: '내용을 읽지 못했어요(32MB 넘는 파일이거나 형식 오류)' }); return true; }
  if (path === '/api/records/team' || path === '/api/records/team/remove') {
    if (!team) { json(res, 404, { error: '없는 길이에요' }); return true; }
    if (path === '/api/records/team') {
      const r = await team.put(body);
      json(res, r ? 200 : 400, r ? { ok: true, member: { id: r.id, name: r.name } } : { error: '팀원 기록 형식이 아니거나 100명을 넘었어요' });
    } else {
      json(res, 200, { ok: await team.remove(body && body.id) });
    }
    return true;
  }
  if (path === '/api/records/sync/config' || path === '/api/records/sync/push') {
    if (!sync) { json(res, 404, { error: '없는 길이에요' }); return true; }
    try {
      if (path === '/api/records/sync/config') { await sync.saveConfig(body || {}); await sync.check(true); }
      else await sync.push(true);
      json(res, 200, syncView());
    } catch (e) { json(res, 400, { error: e.message, ...syncView() }); }
    return true;
  }
  if (path === '/api/records/inspection') {
    const r = await store.putInspection(body);
    if (r && sync) sync.schedule();   // 자동 올리기를 켰으면 1분 모아서 한 번
    json(res, r ? 200 : 400, r ? { ok: true, inspection: r } : { error: '검사 기록 형식이 아니에요' });
  } else if (path === '/api/records/verdict') {
    const r = await store.putVerdict(body);
    if (r && sync) sync.schedule();
    json(res, r ? 200 : 400, r ? { ok: true, verdict: r } : { error: '판정 형식이 아니에요' });
  } else if (path === '/api/records/project') {
    const r = await store.putProject(body);
    json(res, r ? 200 : 400, r ? { ok: true, project: r } : { error: '저장소 이름이 올바르지 않거나 프로젝트가 너무 많아요' });
  } else if (path === '/api/records/service') {
    const r = await store.putService(body);
    json(res, r ? 200 : 400, r ? { ok: true, service: r } : { error: '서비스 주소가 올바르지 않거나 너무 많아요' });
  } else if (path === '/api/records/clear') {
    if (!body || body.confirm !== true) { json(res, 400, { error: '지우려면 확인이 필요해요' }); return true; }
    await store.clear();
    json(res, 200, { ok: true });
  } else {
    json(res, 404, { error: '없는 길이에요' });
  }
  return true;
}
