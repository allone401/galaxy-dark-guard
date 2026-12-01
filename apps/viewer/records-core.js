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
export const KINDS = ['surface', 'text', 'gradient', 'clip-text', 'line', 'shadow', 'image', 'image-unknown', 'svg', 'other'];
/* 종류 이름 — 판정 목록 · 대시보드에서 쓰는 짧은 이름 */
export const KIND_NAMES = { surface: '밝은 면', text: '연한 글자', gradient: '그라데이션', 'clip-text': '그림 글자', line: '테두리', shadow: '그림자', image: '그림', 'image-unknown': '그림(밝기 모름)', svg: 'SVG', other: '기타' };

export function emptyRecords() {
  return { version: RECORDS_VERSION, inspections: [], verdicts: [] };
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

export function cleanInspection(x) {
  if (!x || typeof x !== 'object') return null;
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

/* 판정 열쇠 — 같은 서비스 · 같은 화면 · 같은 요소 · 같은 상태는 판정이 하나다(다시 누르면 바뀐다) */
export function verdictKey(v) {
  return [v.service, v.screenKey, v.state, v.sel, v.kind, v.path].map((s) => String(s || '')).join('|').slice(0, 600);
}

export function cleanVerdict(x) {
  if (!x || typeof x !== 'object') return null;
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
    verdict: x.verdict === null ? null : oneOf(x.verdict, VERDICTS, null)
  };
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

/* 파일에서 읽은 값을 믿지 않고 한 번 더 정리한다(손으로 고친 파일 · 예전 형식) */
export function normalizeRecords(raw) {
  const out = emptyRecords();
  if (!raw || typeof raw !== 'object') return out;
  for (const x of Array.isArray(raw.inspections) ? raw.inspections : []) upsertInspection(out, x);
  for (const x of Array.isArray(raw.verdicts) ? raw.verdicts : []) upsertVerdict(out, x);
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
