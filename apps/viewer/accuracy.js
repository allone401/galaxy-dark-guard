/* 검사 정확도 — 기록(records-core.js 형식)에서 대시보드 숫자를 계산한다. 화면과 무관한 순수 함수라 테스트로 확인한다.
   - 놓친 비율 = 놓침 ÷ (맞음 + 놓침)       실기기에서 눌린 요소 중 도구가 못 찾은 비율
   - 맞힌 비율 = 맞음 ÷ (맞음 + 틀림)       도구가 찾은 요소 중 실기기에서도 눌린 비율
   - 검사 실패율 = 실패 ÷ (성공 + 실패)     주소를 열었는데 3칸 검사를 끝내지 못한 비율 */

export const RELIABLE_VERDICTS = 10;   // 판정이 이만큼은 쌓여야 비율을 믿을 만하다
const DAY = 86400000;

const rate = (a, b) => (b > 0 ? a / b : null);
const tally = () => ({ hit: 0, false: 0, miss: 0 });
function rates(t) {
  return { ...t, judged: t.hit + t.false + t.miss, missRate: rate(t.miss, t.hit + t.miss), precision: rate(t.hit, t.hit + t.false) };
}

/* 그 주 월요일 0시(이 컴퓨터 시간) */
export function weekStart(t) {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

export function summarize(data, { now = Date.now(), weeks = 8 } = {}) {
  const inspections = (data && data.inspections) || [];
  const verdicts = ((data && data.verdicts) || []).filter((v) => v.verdict);
  const done = inspections.filter((x) => x.outcome === 'ok' || x.outcome === 'fail');

  const ok = done.filter((x) => x.outcome === 'ok').length;
  const fail = done.length - ok;
  const totals = { inspections: done.length, ok, fail, failRate: rate(fail, done.length) };

  const reasons = new Map();
  for (const x of done) if (x.outcome === 'fail') { const r = x.reason || '이유를 모르는 실패'; reasons.set(r, (reasons.get(r) || 0) + 1); }
  const failReasons = [...reasons].map(([reason, n]) => ({ reason, n })).sort((a, b) => b.n - a.n);

  const all = tally();
  const kinds = new Map();
  const devices = new Map();
  for (const v of verdicts) {
    all[v.verdict]++;
    if (!kinds.has(v.kind)) kinds.set(v.kind, tally());
    kinds.get(v.kind)[v.verdict]++;
    const d = v.device || '';
    if (!devices.has(d)) devices.set(d, tally());
    devices.get(d)[v.verdict]++;
  }
  const accuracy = rates(all);
  accuracy.reliable = accuracy.judged >= RELIABLE_VERDICTS;
  const byKind = [...kinds].map(([kind, t]) => ({ kind, ...rates(t) }))
    .sort((a, b) => b.miss - a.miss || b.judged - a.judged);
  /* 기기별 — 보정 기기(S26 FE) 밖의 기기에서 얼마나 어긋나는지. 기기를 안 적은 판정은 '기기 미기록'(device: '') */
  const byDevice = [...devices].map(([device, t]) => ({ device, ...rates(t) }))
    .sort((a, b) => (a.device ? 0 : 1) - (b.device ? 0 : 1) || b.judged - a.judged);

  /* 대응 코드가 있는 사이트(실기기 = 대응 후 상태)에서 실기기에 눌린 요소 — 런타임이 못 지킨 것 */
  const afterVerdicts = verdicts.filter((v) => v.state === 'after');
  const afterFix = { pressed: afterVerdicts.filter((v) => v.verdict !== 'false').length, judged: afterVerdicts.length };

  /* 서비스별 */
  const services = new Map();
  const svc = (name) => {
    if (!services.has(name)) services.set(name, { service: name, inspections: 0, ok: 0, fail: 0, lastAt: null, last: null, ...tally(), screens: new Set() });
    return services.get(name);
  };
  for (const x of done) {
    const s = svc(x.service);
    s.inspections++;
    s[x.outcome === 'ok' ? 'ok' : 'fail']++;
    if (!s.lastAt || x.at > s.lastAt) { s.lastAt = x.at; s.last = x; }
  }
  for (const v of verdicts) {
    const s = svc(v.service);
    s[v.verdict]++;
    s.screens.add(v.screenKey || v.screen);
  }
  const byService = [...services.values()].map((s) => {
    const r = rates({ hit: s.hit, false: s.false, miss: s.miss });
    return { service: s.service, inspections: s.inspections, ok: s.ok, fail: s.fail, lastAt: s.lastAt, last: s.last, judgedScreens: s.screens.size, ...r };
  }).sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')));

  /* 최근 n주 */
  const first = weekStart(now) - (weeks - 1) * 7 * DAY;
  const weekly = Array.from({ length: weeks }, (_, i) => ({ start: first + i * 7 * DAY, ok: 0, fail: 0, ...tally() }));
  const bucket = (at) => {
    const t = Date.parse(at);
    if (!Number.isFinite(t) || t < first) return null;
    return weekly[Math.min(weeks - 1, Math.floor((weekStart(t) - first) / (7 * DAY)))] || null;
  };
  for (const x of done) { const b = bucket(x.at); if (b) b[x.outcome === 'ok' ? 'ok' : 'fail']++; }
  for (const v of verdicts) { const b = bucket(v.at); if (b) b[v.verdict]++; }

  const recentMisses = verdicts.filter((v) => v.verdict === 'miss').sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);

  /* 지금 확인할 것 — 실기기로 대조하지 않은 서비스, 대응 후에도 남은 서비스, 마지막 검사가 실패한 서비스 */
  const todo = [];
  for (const s of byService) {
    if (s.last && s.last.outcome === 'fail') todo.push({ type: 'failed', service: s.service, text: s.last.reason || '이유를 모르는 실패', url: s.last.url });
    else if (s.ok && !s.judged) todo.push({ type: 'unverified', service: s.service, text: '실기기로 대조하지 않았어요', url: s.last && s.last.url });
    if (s.last && s.last.outcome === 'ok' && s.last.hasFix && s.last.after > 0) todo.push({ type: 'remaining', service: s.service, text: `대응 후에도 눌리는 요소 ${s.last.after}개`, url: s.last.url });
  }

  return { totals, failReasons, accuracy, byKind, byDevice, afterFix, byService, weekly, recentMisses, todo };
}

/* 표시용 — 비율을 "12%" 로, 없으면 "–" */
export function pct(v) {
  return v === null || v === undefined ? '–' : Math.round(v * 100) + '%';
}

/* ═══════════ 팀 모아 보기 ═══════════ */
const STALE_DAYS = 14;   // 이보다 오래 전에 내보낸 파일은 '새로 받아 오세요'

/* 팀원 기록을 하나로 — 누구 기록인지(who)를 붙여 둔다 */
export function mergeMembers(members) {
  const inspections = [], verdicts = [];
  for (const m of members) {
    for (const x of m.inspections || []) inspections.push({ ...x, who: m.name });
    for (const v of m.verdicts || []) verdicts.push({ ...v, who: m.name });
  }
  return { inspections, verdicts };
}

/* 팀원별 한 줄 — 검사 · 실패 · 판정 · 놓친 비율 · 맞힌 비율 · 마지막 검사 · 내보낸 날 */
export function memberSummaries(members, { now = Date.now() } = {}) {
  return members.map((m) => {
    const s = summarize(m, { now });
    const lastAt = s.byService.reduce((a, x) => (x.lastAt && x.lastAt > a ? x.lastAt : a), '') || null;
    const exported = m.exportedAt ? Date.parse(m.exportedAt) : NaN;
    return {
      id: m.id, name: m.name, me: !!m.me, source: m.source || null,
      exportedAt: m.exportedAt || null,
      stale: Number.isFinite(exported) && now - exported > STALE_DAYS * DAY,
      inspections: s.totals.inspections, fail: s.totals.fail, failRate: s.totals.failRate,
      judged: s.accuracy.judged, hit: s.accuracy.hit, false: s.accuracy.false, miss: s.accuracy.miss,
      missRate: s.accuracy.missRate, precision: s.accuracy.precision,
      services: s.byService.length, lastAt
    };
  }).sort((a, b) => String(b.lastAt || '').localeCompare(String(a.lastAt || '')));
}

/* 서비스마다 검사한 팀원 */
export function whoByService(members) {
  const map = new Map();
  for (const m of members) {
    for (const x of m.inspections || []) {
      if (!x.service) continue;
      if (!map.has(x.service)) map.set(x.service, new Set());
      map.get(x.service).add(m.name);
    }
  }
  return map;
}
