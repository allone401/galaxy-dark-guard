/* 홈 — '내 서비스' 카드. 등록한 서비스와 검사 기록에 있는 서비스를 합쳐, 서비스마다 마지막 검사 결과를 붙인다.
   화면 없이 계산만 해서 테스트할 수 있게 뷰어와 떼어 둔다 */

/* 카드 상태 — 한 카드에 하나만 보인다. 손볼 게 있는 상태가 attention */
export const STATUS = {
  new: { label: '비교 전', tone: 'neutral' },
  failed: { label: '열지 못함', tone: 'negative', attention: true },
  remaining: { label: '대응 후 남음', tone: 'cautionary', attention: true },
  pressed: { label: '대응 필요', tone: 'negative', attention: true },
  clean: { label: '문제 없음', tone: 'positive' }
};

function statusOf(last) {
  if (!last) return 'new';
  if (last.outcome === 'fail') return 'failed';
  if (last.hasFix && last.after > 0) return 'remaining';
  if (!last.hasFix && last.before > 0) return 'pressed';
  return 'clean';
}

export function listServices(data, { now = Date.now() } = {}) {
  const services = (data && data.services) || [];
  const done = ((data && data.inspections) || []).filter((x) => x.outcome === 'ok' || x.outcome === 'fail');
  const verdicts = ((data && data.verdicts) || []).filter((v) => v.verdict);

  const byHost = new Map();
  for (const x of done) {
    const h = byHost.get(x.service) || { n: 0, last: null };
    h.n++;
    if (!h.last || x.at > h.last.at) h.last = x;
    byHost.set(x.service, h);
  }
  const judged = new Map();
  for (const v of verdicts) judged.set(v.service, (judged.get(v.service) || 0) + 1);

  const known = new Set(services.map((s) => s.service));
  const cards = [];
  const card = (service, url, name, registered, addedAt, project = '', folder = '') => {
    const h = byHost.get(service) || { n: 0, last: null };
    const last = h.last;
    const status = statusOf(last);
    cards.push({
      service,
      url: url || (last && last.url) || `https://${service}/`,
      name: name || service,
      named: Boolean(name),
      registered,
      project,
      folder,
      addedAt: addedAt || null,
      inspections: h.n,
      lastAt: last ? last.at : null,
      last: last ? { outcome: last.outcome, reason: last.reason || '', before: last.before, after: last.after, hasFix: last.hasFix, screen: last.screen || '' } : null,
      judged: judged.get(service) || 0,
      status,
      attention: Boolean(STATUS[status].attention)
    });
  };
  for (const s of services) if (!s.hidden) card(s.service, s.url, s.name, true, s.addedAt, s.project || '', s.folder || '');
  for (const [service, h] of byHost) if (!known.has(service)) card(service, h.last.url, '', false, null);

  /* 최근에 손댄 것부터 — 검사한 적 없으면 등록한 때 */
  const when = (c) => c.lastAt || c.addedAt || '';
  return cards.sort((a, b) => when(b).localeCompare(when(a)));
}

/* 홈 — 프로젝트(저장소)별로 묶는다. 연결한 프로젝트는 주소가 없어도 보이고(주소 찾기로 채운다),
   저장소에 묶이지 않은 주소는 맨 끝 '저장소 연결 안 됨' 묶음으로. 최근에 손댄 묶음부터 */
export function groupServices(data, opts) {
  const cards = listServices(data, opts);
  const projects = ((data && data.projects) || []).filter((p) => !p.hidden);
  const key = (r) => String(r || '').toLowerCase();
  const known = new Set(projects.map((p) => key(p.repo)));
  const when = (c) => c.lastAt || c.addedAt || '';
  const groups = projects.map((p) => {
    const mine = cards.filter((c) => key(c.project) === key(p.repo));
    const latest = mine.map(when).sort().pop() || p.addedAt || '';
    return { project: p, cards: mine, latest, attention: mine.filter((c) => c.attention).length };
  }).sort((a, b) => b.latest.localeCompare(a.latest));
  const loose = cards.filter((c) => !c.project || !known.has(key(c.project)));
  if (loose.length) groups.push({ project: null, cards: loose, latest: '', attention: loose.filter((c) => c.attention).length });
  return groups;
}

/* 처음 쓰는 사람 — 연결한 프로젝트도, 등록한 서비스도(뺀 것 포함), 검사 기록도 없다 */
export function isFirstRun(data) {
  return !((data && data.services) || []).length && !((data && data.inspections) || []).length && !((data && data.projects) || []).length;
}

/* '3시간 전' 처럼 */
export function ago(at, now = Date.now()) {
  const t = Date.parse(at);
  if (!Number.isFinite(t)) return '';
  const s = Math.max(0, (now - t) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  if (s < 86400 * 2) return '어제';
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}일 전`;
  const d = new Date(t);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

/* 카드 한 줄 요약 — 마지막 검사의 눌리는 요소 수 */
export function summaryLine(c) {
  if (!c.last) return '아직 비교하지 않았어요';
  if (c.last.outcome === 'fail') return c.last.reason || '이유를 모르는 실패';
  const b = c.last.before, a = c.last.after;
  if (b == null) return '검사를 마쳤어요';
  if (c.last.hasFix) return `눌리는 요소 ${b} → ${a ?? '?'}`;
  return b ? `눌리는 요소 ${b} · 대응 코드 없음` : '눌리는 요소 없음';
}

/* 이미 검사한 주소가 이 저장소의 것 같은지 — 저장소 이름의 낱말이 주소의 호스트에 모두 들어 있으면
   (예: Shop-Scan-WebApp → shop-scanning.vercel.app). 프로젝트 연결에서 미리 골라 둘지 정할 때만 쓴다 */
const GENERIC_TOKENS = new Set(['web', 'app', 'webapp', 'site', 'front', 'frontend', 'client', 'repo', 'main', 'www', 'dev', 'prod', 'the']);
export function looksLike(repo, url) {
  const tokens = (String(repo).split('/')[1] || '').toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length >= 3 && !GENERIC_TOKENS.has(t));
  let host = '';
  try { host = new URL(url).host.toLowerCase(); } catch (e) { return false; }
  return tokens.length > 0 && tokens.every((t) => host.includes(t));
}
