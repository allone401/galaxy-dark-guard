/* 검사 기록 — 브라우저 쪽. 내 컴퓨터 서버(npm start · 실행 파일)로 켰으면 파일(~/.galaxy-dark-guard)에,
   아니면(공개 배포 · 다른 컴퓨터에서 접속) 이 브라우저에 둔다. 뷰어와 대시보드가 같이 쓴다. */
import { emptyRecords, normalizeRecords, upsertInspection, upsertVerdict } from './records-core.js';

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
        async clear() { await post('/api/records/clear', { confirm: true }); data.inspections = []; data.verdicts = []; },
        async reload() { const b = await (await fetch('/api/records', { cache: 'no-store' })).json(); const n = normalizeRecords(b); data.inspections = n.inspections; data.verdicts = n.verdicts; return data; }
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
    async clear() { data.inspections = []; data.verdicts = []; writeLocal(data); },
    async reload() { const n = readLocal(); data.inspections = n.inspections; data.verdicts = n.verdicts; return data; }
  };
}

export function newId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}
