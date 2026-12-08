/* 검사 기록 — 형식과 정리 규칙. 내 컴퓨터 서버(scripts/records-store.mjs)와 브라우저(records.js)가 같이 쓴다.
   기록은 두 가지예요.
   - 검사(inspection): 주소를 열 때마다 하나. 3칸이 다 열려 시뮬레이터가 결과를 냈으면 성공, 아니면 실패와 이유.
   - 판정(verdict): 실기기와 대조한 결과. 도구가 찾은 요소가 실기기에서도 눌렸으면 hit(맞음), 괜찮았으면 false(틀림),
     도구가 못 찾았는데 실기기에서 눌렸으면 miss(놓침). */

export const RECORDS_VERSION = 1;
export const MAX_INSPECTIONS = 5000;
export const MAX_VERDICTS = 20000;

export const OUTCOMES = ['pending', 'ok', 'fail'];
export const SOURCES = ['open', 'reload', 'record', 'replay'];
export const VERDICTS = ['hit', 'false', 'miss'];
export const STATES = ['before', 'after'];   // 실기기가 어느 갤럭시 칸과 같은 상태인가 — 대응 코드 없음 · 있음
export const KINDS = ['surface', 'text', 'gradient', 'clip-text', 'line', 'shadow', 'image', 'image-unknown', 'svg', 'canvas-svg', 'edge', 'dark-gradient', 'other'];
/* 종류 이름 — 판정 목록 · 대시보드에서 쓰는 짧은 이름 */
export const KIND_NAMES = { surface: '밝은 면', text: '연한 글자', gradient: '그라데이션', 'clip-text': '그림 글자', line: '테두리', shadow: '그림자', image: '그림', 'image-unknown': '그림(밝기 모름)', svg: 'SVG', 'canvas-svg': '캔버스 속 SVG', edge: '시트 경계', 'dark-gradient': '어두운 그라데이션', other: '기타' };

export function emptyRecords() {
  return { version: RECORDS_VERSION, inspections: [], verdicts: [], services: [], projects: [] };
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const int = (v) => (Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), 1e6) : null);
const oneOf = (v, list, dflt) => (list.includes(v) ? v : dflt);
const iso = (v) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : new Date().toISOString();
};

/* 주소는 출처 + 경로까지만 — 쿼리 · 해시에는 토큰 같은 게 실릴 수 있어서 남기지 않는다 */
export function cleanUrl(raw) {
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return (u.origin + u.pathname).slice(0, 300);
  } catch (e) { return ''; }
}
export function serviceOf(raw) {
  try { return new URL(raw).host.slice(0, 120); } catch (e) { return ''; }
}

/* 내장 데모(examples/demo · Nightfall Pass)는 목업이라 검사 기록 · 판정에 넣지 않는다.
   뷰어가 /demo/ 로 띄우는 주소 — 이 컴퓨터(localhost · 127.0.0.1)의 /demo/ 경로 */
export const DEMO_URL = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?\/demo\/?(?:[?#|]|$)/i;   // 판정 열쇠는 '주소|제목' 이라 | 도 끝으로 본다
export const isDemoUrl = (u) => DEMO_URL.test(String(u || ''));

export function cleanInspection(x) {
  if (!x || typeof x !== 'object') return null;
  if (isDemoUrl(x.url)) return null;
  const id = str(x.id, 40);
  const url = cleanUrl(x.url);
  if (!id || !url) return null;
  const scan = x.scan && typeof x.scan === 'object' ? { screens: int(x.scan.screens) ?? 0, items: int(x.scan.items) ?? 0 } : null;
  return {
    id,
    at: iso(x.at),
    url,
    service: serviceOf(url),
    via: oneOf(x.via, ['lib', 'proxy'], null),
    source: oneOf(x.source, SOURCES, 'open'),
    outcome: oneOf(x.outcome, OUTCOMES, 'pending'),
    reason: str(x.reason, 200),
    before: int(x.before),
    after: int(x.after),
    kept: int(x.kept),
    hasFix: typeof x.hasFix === 'boolean' ? x.hasFix : null,
    screen: str(x.screen, 120),
    scan
  };
}

/* 판정 열쇠 — 같은 서비스 · 같은 화면 · 같은 요소 · 같은 상태는 판정이 하나다(다시 누르면 바뀐다).
   확인한 기기를 적었으면 기기마다 따로 — 같은 요소가 S26 FE 에선 눌리고 폴드에선 괜찮을 수 있다(기기를 안 적은 옛 판정의 열쇠는 그대로) */
export function verdictKey(v) {
  const key = [v.service, v.screenKey, v.state, v.sel, v.kind, v.path].map((s) => String(s || '')).join('|');
  return (v.device ? key + '|@' + v.device : key).slice(0, 600);
}

/* 확인한 기기 이름 — 한 줄, 60자까지 */
export function cleanDevice(s) {
  return String(s || '').replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 60);
}

export function cleanVerdict(x) {
  if (!x || typeof x !== 'object') return null;
  if (isDemoUrl(x.screenKey)) return null;   // 판정 열쇠의 화면 주소가 데모면
  const service = str(x.service, 120);
  const sel = str(x.sel, 200);
  if (!service || !sel) return null;
  const v = {
    at: iso(x.at),
    inspectionId: str(x.inspectionId, 40),
    service,
    screen: str(x.screen, 120),
    screenKey: str(x.screenKey, 300),
    state: oneOf(x.state, STATES, 'before'),
    kind: oneOf(x.kind, KINDS, 'other'),
    sel,
    path: str(x.path, 200),
    label: str(x.label, 120),
    device: cleanDevice(x.device),
    verdict: x.verdict === null ? null : oneOf(x.verdict, VERDICTS, null)
  };
  if (!v.device) delete v.device;
  v.key = verdictKey(v);
  return v;
}

/* 검사 한 건 넣기 — 같은 id 면 덮어쓴다(열기 → 성공 · 실패로 바뀐다). 오래된 것부터 버린다 */
export function upsertInspection(records, raw) {
  const rec = cleanInspection(raw);
  if (!rec) return null;
  const i = records.inspections.findIndex((x) => x.id === rec.id);
  if (i >= 0) records.inspections[i] = { ...records.inspections[i], ...rec, at: records.inspections[i].at };
  else records.inspections.push(rec);
  if (records.inspections.length > MAX_INSPECTIONS) records.inspections.splice(0, records.inspections.length - MAX_INSPECTIONS);
  return i >= 0 ? records.inspections[i] : rec;
}

/* 판정 넣기 — verdict 가 null 이면 그 판정을 지운다(선택 해제) */
export function upsertVerdict(records, raw) {
  const v = cleanVerdict(raw);
  if (!v) return null;
  const i = records.verdicts.findIndex((x) => x.key === v.key);
  if (v.verdict === null) {
    if (i >= 0) records.verdicts.splice(i, 1);
    return v;
  }
  if (i >= 0) records.verdicts[i] = v;
  else records.verdicts.push(v);
  if (records.verdicts.length > MAX_VERDICTS) records.verdicts.splice(0, records.verdicts.length - MAX_VERDICTS);
  return v;
}

/* 프로젝트 — 고칠 코드가 있는 GitHub 저장소. 홈은 프로젝트별로 묶고, 수정 요청은 이 저장소로 보낸다.
   저장소를 먼저 연결하면 그 저장소에서 배포된 주소를 찾아 서비스로 등록한다(scripts/repo-links.mjs) */
export const REPO_NAME = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/;
export const MAX_PROJECTS = 30;
export const STACK_IDS = ['vanilla', 'react', 'vue', 'other'];
export function cleanRepo(raw) {
  const t = String(raw ?? '').trim()
    .replace(/^https?:\/\/(www\.)?github\.com\//i, '')
    .replace(/^git@github\.com:/i, '')
    .split(/[?#\s]/)[0];
  const [owner, name] = t.split('/');
  const repo = owner && name ? `${owner}/${name.replace(/\.git$/i, '')}` : '';
  return REPO_NAME.test(repo) && !repo.includes('..') ? repo : '';
}
/* 저장소 안의 앱 폴더 — 'visitor' 처럼 앞뒤 / 없이 */
export function cleanFolder(raw) {
  const t = String(raw ?? '').trim().replace(/^\.?\/+|\/+$/g, '');
  return /^[A-Za-z0-9._\/-]{1,120}$/.test(t) && !t.split('/').includes('..') ? t : '';
}
const sameRepo = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
export function cleanProject(x) {
  if (!x || typeof x !== 'object') return null;
  const repo = cleanRepo(x.repo);
  if (!repo) return null;
  return {
    repo,
    name: cleanName(x.name),
    stack: oneOf(x.stack, STACK_IDS, ''),
    stackName: str(x.stackName, 60),
    stackWhy: str(x.stackWhy, 160),
    addedAt: iso(x.addedAt),
    hidden: x.hidden === true
  };
}
export function upsertProject(records, raw) {
  const p = cleanProject(raw);
  if (!p) return null;
  if (!Array.isArray(records.projects)) records.projects = [];
  const i = records.projects.findIndex((x) => sameRepo(x.repo, p.repo));
  if (i >= 0) {
    const old = records.projects[i];
    const has = (k) => Object.prototype.hasOwnProperty.call(raw, k);
    records.projects[i] = {
      ...old,
      ...p,
      repo: old.repo,
      addedAt: old.addedAt,
      name: has('name') ? p.name : old.name,
      stack: has('stack') ? p.stack : old.stack,
      stackName: has('stackName') ? p.stackName : old.stackName,
      stackWhy: has('stackWhy') ? p.stackWhy : old.stackWhy
    };
    return records.projects[i];
  }
  if (records.projects.filter((x) => !x.hidden).length >= MAX_PROJECTS && !p.hidden) return null;
  records.projects.push(p);
  return p;
}
export const findProject = (records, repo) => ((records && records.projects) || []).find((p) => sameRepo(p.repo, repo)) || null;

/* 내 서비스 — 시작 화면(홈)에 카드로 띄울 서비스(주소). 서비스(호스트)마다 하나.
   처음 쓰는 사람이 설정에서 등록하거나, 홈에서 더하고 고친다. 검사 기록에만 있는 서비스도 홈에 뜨는데,
   홈에서 빼면 hidden 으로 남겨서 기록이 있어도 다시 뜨지 않게 한다. project 는 연결한 저장소, folder 는 그 안의 앱 폴더.
   팀으로는 올리지 않는다(주소 · 저장소 이름이 그대로라서) */
export const MAX_SERVICES = 60;
export function cleanService(x) {
  if (!x || typeof x !== 'object') return null;
  const url = cleanUrl(x.url);
  if (!url || isDemoUrl(url)) return null;
  return { service: serviceOf(url), url, name: cleanName(x.name), project: cleanRepo(x.project), folder: cleanFolder(x.folder), addedAt: iso(x.addedAt), hidden: x.hidden === true };
}
export function upsertService(records, raw) {
  const s = cleanService(raw);
  if (!s) return null;
  if (!Array.isArray(records.services)) records.services = [];
  const i = records.services.findIndex((x) => x.service === s.service);
  if (i >= 0) {
    const old = records.services[i];
    const has = (k) => Object.prototype.hasOwnProperty.call(raw, k);
    records.services[i] = {
      ...s,
      addedAt: old.addedAt,
      name: s.hidden && !s.name ? old.name : s.name,
      /* 빼기 · 이름만 고치기처럼 프로젝트를 안 보낸 요청은 예전 연결을 지킨다 */
      project: has('project') ? s.project : old.project || '',
      folder: has('folder') ? s.folder : old.folder || ''
    };
    return records.services[i];
  }
  if (records.services.filter((x) => !x.hidden).length >= MAX_SERVICES && !s.hidden) return null;
  records.services.push(s);
  return s;
}

/* 파일에서 읽은 값을 믿지 않고 한 번 더 정리한다(손으로 고친 파일 · 예전 형식) */
export function normalizeRecords(raw) {
  const out = emptyRecords();
  if (!raw || typeof raw !== 'object') return out;
  for (const x of Array.isArray(raw.inspections) ? raw.inspections : []) upsertInspection(out, x);
  for (const x of Array.isArray(raw.verdicts) ? raw.verdicts : []) upsertVerdict(out, x);
  for (const x of Array.isArray(raw.services) ? raw.services : []) upsertService(out, x);
  for (const x of Array.isArray(raw.projects) ? raw.projects : []) upsertProject(out, x);
  return out;
}

/* ═══════════ 팀 모아 보기 — 팀원이 내보낸 .json 을 관리자 컴퓨터에서 합쳐 본다 ═══════════ */
export const EXPORT_KIND = 'galaxy-dark-guard/records';
export const MAX_MEMBERS = 100;

export function cleanName(s) {
  return String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
}
const isoOrNull = (v) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

/* 내보낼 파일 — 누구 기록인지(owner)를 같이 싣는다 */
export function exportRecords(data, owner, now = new Date()) {
  return { kind: EXPORT_KIND, version: RECORDS_VERSION, owner: cleanName(owner), exportedAt: now.toISOString(), inspections: data.inspections, verdicts: data.verdicts };
}

/* 받은 파일 읽기 — 형식이 아니면 알아듣게 거절하고, 안의 값은 다시 정리한다.
   이름이 없는 예전 파일은 파일 이름으로 부른다 */
export function parseExport(text, fileName = '') {
  let raw;
  try { raw = JSON.parse(text); } catch (e) { throw new Error('JSON 파일이 아니에요'); }
  if (!raw || typeof raw !== 'object' || (!Array.isArray(raw.inspections) && !Array.isArray(raw.verdicts))) {
    throw new Error('Galaxy Dark Guard 검사 기록 파일이 아니에요');
  }
  const data = normalizeRecords(raw);
  const file = cleanName(fileName);
  const name = cleanName(raw.owner) || cleanName(file.replace(/\.json$/i, '')) || '이름 없음';
  return { name, file, exportedAt: isoOrNull(raw.exportedAt), inspections: data.inspections, verdicts: data.verdicts };
}

export function emptyTeam() {
  return { version: RECORDS_VERSION, members: [] };
}
export function cleanMember(m) {
  if (!m || typeof m !== 'object') return null;
  const name = cleanName(m.name);
  if (!name) return null;
  const data = normalizeRecords(m);
  return {
    id: name.toLowerCase(),
    name,
    file: cleanName(m.file),
    exportedAt: isoOrNull(m.exportedAt),
    importedAt: isoOrNull(m.importedAt) || new Date().toISOString(),
    inspections: data.inspections,
    verdicts: data.verdicts
  };
}
/* 같은 이름이면 새 파일로 바꾼다(팀원이 다시 내보낸 최신 기록) */
export function upsertMember(team, m) {
  const c = cleanMember(m);
  if (!c) return null;
  const i = team.members.findIndex((x) => x.id === c.id);
  if (i >= 0) team.members[i] = c;
  else {
    if (team.members.length >= MAX_MEMBERS) return null;
    team.members.push(c);
  }
  return c;
}
export function removeMember(team, id) {
  const before = team.members.length;
  team.members = team.members.filter((x) => x.id !== id);
  return team.members.length !== before;
}
export function normalizeTeam(raw) {
  const t = emptyTeam();
  for (const m of raw && Array.isArray(raw.members) ? raw.members : []) upsertMember(t, m);
  return t;
}

/* ═══════════ 팀 공유용 걸러내기 — 정확도 확인 · 도구 개선에 필요한 것만 남긴다 ═══════════
   남기는 것: 판정 · 종류 · 요소 태그 · 눌리는 요소 수 · 성공 · 실패 · 날짜 · 대응 코드 유무
   빼는 것:   서비스 주소 · 경로 · 화면 제목 · 요소 글자 · 클래스 · id · 주소가 섞인 오류 글
   서비스는 별명(anon)으로 — 같은 서비스는 팀원 모두에게 같은 별명이라 팀 합산에서 하나로 묶인다 */
const ANON_SALT = 'galaxy-dark-guard/v1';
export const ANON_HOST = /^([0-9a-f]{6})\.(web|dev)\.anon\.invalid$/;

/* 짧은 별명용 해시(FNV-1a) — 암호용이 아니라 이름을 바로 드러내지 않으려는 것 */
function hash6(s) {
  let h = 0x811c9dc5;
  const str = ANON_SALT + '|' + s;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0').slice(0, 6);
}
const LOCALISH = /^(localhost|.*\.localhost|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|.*\.(local|internal|lan|test)$)/i;
export function anonHost(host) {
  const h = String(host || '').toLowerCase();
  if (ANON_HOST.test(h)) return h;
  return `${hash6(h)}.${LOCALISH.test(h) ? 'dev' : 'web'}.anon.invalid`;
}
/* 화면에 보일 이름 — 별명이면 "서비스 a1b2c3 · 개발 중" */
export function serviceLabel(host) {
  const m = ANON_HOST.exec(String(host || ''));
  return m ? `서비스 ${m[1]}${m[2] === 'dev' ? ' · 개발 중' : ''}` : String(host || '');
}
export const isAnonService = (host) => ANON_HOST.test(String(host || ''));

/* 오류 글에 주소 · 도메인 · IP 가 섞여 있으면 통째로 바꾼다 */
function cleanReason(r) {
  const s = String(r || '');
  return /https?:\/\/|[a-z0-9-]+\.[a-z]{2,}(?:[:/]|\b)|\b\d{1,3}(?:\.\d{1,3}){3}\b|localhost|\[[0-9a-f:]+\]/i.test(s) ? '기타 오류' : s.slice(0, 120);
}
const tagOf = (sel) => (String(sel || '').match(/^[a-z][a-z0-9-]*/i) || ['요소'])[0].toLowerCase();

export function sanitizeForTeam(data) {
  const src = normalizeRecords(data);
  const out = emptyRecords();
  for (const x of src.inspections) {
    upsertInspection(out, {
      ...x,
      url: `https://${anonHost(x.service)}/`,
      screen: '',
      reason: cleanReason(x.reason)
    });
  }
  for (const v of src.verdicts) {
    const tag = tagOf(v.sel);
    upsertVerdict(out, {
      ...v,
      service: anonHost(v.service),
      screen: '',
      screenKey: v.screenKey ? hash6('screen|' + v.screenKey) : '',
      sel: `${tag}·${hash6('el|' + v.sel + '|' + v.path)}`,   // 요소마다 다른 열쇠는 지키되, 이름은 태그만
      path: '',
      label: tag
    });
  }
  return out;
}
