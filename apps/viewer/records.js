/* 검사 기록 — 브라우저 쪽. 내 컴퓨터 서버(npm start · 실행 파일)로 켰으면 파일(~/.galaxy-dark-guard)에,
   아니면(공개 배포 · 다른 컴퓨터에서 접속) 이 브라우저에 둔다. 뷰어와 대시보드가 같이 쓴다. */
import { emptyRecords, normalizeRecords, upsertInspection, upsertVerdict, upsertService, upsertProject, emptyTeam, normalizeTeam, upsertMember, removeMember } from './records-core.js';

const LOCAL_KEY = 'gdg-records';

function readLocal() {
  try { return normalizeRecords(JSON.parse(localStorage.getItem(LOCAL_KEY) || 'null')); } catch (e) { return emptyRecords(); }
}
function writeLocal(data) {
  try { localStorage.setItem(LOCAL_KEY, JSON.stringify(data)); } catch (e) { /* 저장 못 해도 이번 화면은 된다 */ }
}

async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || r.statusText);
  return r.json();
}

/* 서버에 기록 길이 있으면 파일, 없으면 브라우저 */
export async function openRecords() {
  try {
    const r = await fetch('/api/records', { cache: 'no-store' });
    if (r.ok && /json/.test(r.headers.get('content-type') || '')) {
      const body = await r.json();
      const data = normalizeRecords(body);
      return {
        kind: 'file',
        where: body.where || '내 컴퓨터',
        data,
        async putInspection(x) { const v = upsertInspection(data, x); if (v) await post('/api/records/inspection', v).catch(() => {}); return v; },
        async putVerdict(x) { const v = upsertVerdict(data, x); if (v) await post('/api/records/verdict', v).catch(() => {}); return v; },
        async putService(x) { const v = upsertService(data, x); if (v) await post('/api/records/service', { ...x, ...v }); return v; },
        async putProject(x) { const v = upsertProject(data, x); if (v) await post('/api/records/project', { ...x, ...v }); return v; },
        async clear() { await post('/api/records/clear', { confirm: true }); data.inspections = []; data.verdicts = []; },
        async reload() { const b = await (await fetch('/api/records', { cache: 'no-store' })).json(); const n = normalizeRecords(b); data.inspections = n.inspections; data.verdicts = n.verdicts; data.services = n.services; data.projects = n.projects; return data; }
      };
    }
  } catch (e) { /* 서버가 없으면 아래 */ }
  const data = readLocal();
  return {
    kind: 'browser',
    where: '이 브라우저',
    data,
    async putInspection(x) { const v = upsertInspection(data, x); if (v) writeLocal(data); return v; },
    async putVerdict(x) { const v = upsertVerdict(data, x); if (v) writeLocal(data); return v; },
    async putService(x) { const v = upsertService(data, x); if (v) writeLocal(data); return v; },
    async putProject(x) { const v = upsertProject(data, x); if (v) writeLocal(data); return v; },
    async clear() { data.inspections = []; data.verdicts = []; writeLocal(data); },
    async reload() { const n = readLocal(); data.inspections = n.inspections; data.verdicts = n.verdicts; data.services = n.services; data.projects = n.projects; return data; }
  };
}

/* 팀 모아 보기 — 관리자 컴퓨터에 팀원 기록을 모아 둔다. 서버가 있으면 ~/.galaxy-dark-guard/team.json, 없으면 이 브라우저 */
const TEAM_KEY = 'gdg-team';
export async function openTeam() {
  try {
    const r = await fetch('/api/records/team', { cache: 'no-store' });
    if (r.ok && /json/.test(r.headers.get('content-type') || '')) {
      const body = await r.json();
      const team = normalizeTeam(body);
      return {
        kind: 'file',
        where: body.where || '내 컴퓨터',
        team,
        async add(m) {
          const before = team.members.slice();
          const c = upsertMember(team, { ...m, importedAt: new Date().toISOString() });
          if (!c) throw new Error('팀원은 100명까지 모을 수 있어요');
          try { await post('/api/records/team', c); } catch (e) { team.members = before; throw e; }
          return c;
        },
        async remove(id) { removeMember(team, id); await post('/api/records/team/remove', { id }); }
      };
    }
  } catch (e) { /* 서버가 없으면 아래 */ }
  let team;
  try { team = normalizeTeam(JSON.parse(localStorage.getItem(TEAM_KEY) || 'null')); } catch (e) { team = emptyTeam(); }
  const write = () => { localStorage.setItem(TEAM_KEY, JSON.stringify(team)); };
  return {
    kind: 'browser',
    where: '이 브라우저',
    team,
    async add(m) {
      const before = team.members.slice();
      const c = upsertMember(team, { ...m, importedAt: new Date().toISOString() });
      if (!c) throw new Error('팀원은 100명까지 모을 수 있어요');
      try { write(); } catch (e) {
        team.members = before;
        throw new Error('브라우저 저장 공간이 부족해요. 내 컴퓨터 서버(실행 파일 · npm start)로 켜면 파일에 모아요');
      }
      return c;
    },
    async remove(id) { removeMember(team, id); try { write(); } catch (e) { /* 지우기는 줄이기라 실패하지 않는다 */ } }
  };
}

/* GitHub 로 팀 기록 모으기 — 내 컴퓨터 서버가 있을 때만(gh 는 서버가 부른다). 없으면 null */
export async function openSync() {
  const call = async (path, body) => {
    const r = await fetch(path, body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    const b = await r.json().catch(() => ({}));
    return { ok: r.ok, body: b };
  };
  try {
    const first = await call('/api/records/sync');
    if (!first.ok || !first.body.config) return null;
    let view = { config: first.body.config, status: first.body.status };
    const apply = (res) => { if (res.body.config) view = { config: res.body.config, status: res.body.status }; if (!res.ok) throw new Error(res.body.error || '저장하지 못했어요'); return view; };
    return {
      get view() { return view; },
      async save(patch) { return apply(await call('/api/records/sync/config', patch)); },
      async push() { return apply(await call('/api/records/sync/push', {})); },
      async refresh() { return apply(await call('/api/records/sync')); },
      async remote(force) { return (await call('/api/records/team-remote' + (force ? '?force=1' : ''))).body; }
    };
  } catch (e) { return null; }
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

/* 프로젝트 연결 — 내 컴퓨터 서버(gh 로그인)가 있을 때만. 없으면 ok:false 로 주소를 직접 넣게 한다 */
async function getJson(path) {
  try {
    const r = await fetch(path, { cache: 'no-store' });
    if (!/json/.test(r.headers.get('content-type') || '')) return { ok: false, error: '내 컴퓨터에서 켠 서버에서만 저장소를 읽을 수 있어요' };
    return await r.json();
  } catch (e) { return { ok: false, error: '서버에 연결하지 못했어요' }; }
}
export const listRepos = () => getJson('/api/records/repos');
export const findRepoLinks = (repo, local = false) => getJson('/api/records/repo-links?repo=' + encodeURIComponent(repo) + (local ? '&local=1' : ''));
export const findLocalRepos = (force = false) => getJson('/api/records/local-repos' + (force ? '?force=1' : ''));
export const toolInfo = () => getJson('/api/records/tool');
