import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyRecords, upsertInspection, upsertService, normalizeRecords, sanitizeForTeam, exportRecords } from '../records-core.js';
import { listServices, isFirstRun, ago, summaryLine } from '../services.js';
import { createRecordsStore } from '../../../scripts/records-store.mjs';

const NOW = Date.parse('2026-12-01T12:00:00Z');
const at = (h) => new Date(NOW - h * 3600000).toISOString();

test('처음 쓰는 사람 — 등록한 서비스도 검사 기록도 없을 때만', () => {
  const r = emptyRecords();
  assert.equal(isFirstRun(r), true);
  upsertService(r, { url: 'https://a.example/app' });
  assert.equal(isFirstRun(r), false);
  const r2 = emptyRecords();
  upsertInspection(r2, { id: '1', url: 'https://b.example/', outcome: 'ok', at: at(1) });
  assert.equal(isFirstRun(r2), false);
  assert.equal(isFirstRun(normalizeRecords({ inspections: [], verdicts: [] })), true);   // 예전 파일(서비스 칸 없음)
});

test('서비스 등록 — 주소는 출처 + 경로만, 호스트마다 하나, 데모 · 이상한 주소는 거절', () => {
  const r = emptyRecords();
  const s = upsertService(r, { url: 'https://a.example/app?token=x#y', name: '  이벤트   앱 ' });
  assert.equal(s.url, 'https://a.example/app');
  assert.equal(s.service, 'a.example');
  assert.equal(s.name, '이벤트 앱');
  upsertService(r, { url: 'https://a.example/other', name: '새 이름' });
  assert.equal(r.services.length, 1);
  assert.equal(r.services[0].url, 'https://a.example/other');
  assert.equal(upsertService(r, { url: 'http://localhost:5178/demo/' }), null);
  assert.equal(upsertService(r, { url: 'javascript:alert(1)' }), null);
});

test('홈 카드 — 등록한 서비스 + 기록에만 있는 서비스, 최근 것부터, 뺀 것은 안 보인다', () => {
  const r = emptyRecords();
  upsertService(r, { url: 'https://new.example/', name: '새 서비스', addedAt: at(0.5) });
  upsertService(r, { url: 'https://event.example/app', name: '이벤트 앱', addedAt: at(100) });
  upsertInspection(r, { id: '1', url: 'https://event.example/app', outcome: 'ok', at: at(3), before: 7, after: 0, hasFix: true });
  upsertInspection(r, { id: '2', url: 'https://shop.example/', outcome: 'ok', at: at(30), before: 4, after: 4, hasFix: false });
  upsertInspection(r, { id: '3', url: 'https://bad.example/', outcome: 'fail', at: at(50), reason: '응답이 없어요' });
  upsertInspection(r, { id: '4', url: 'https://gone.example/', outcome: 'ok', at: at(1) });
  upsertService(r, { url: 'https://gone.example/', hidden: true });

  const cards = listServices(r, { now: NOW });
  assert.deepEqual(cards.map((c) => c.service), ['new.example', 'event.example', 'shop.example', 'bad.example']);
  const by = Object.fromEntries(cards.map((c) => [c.service, c]));
  assert.equal(by['new.example'].status, 'new');
  assert.equal(by['event.example'].status, 'clean');
  assert.equal(by['event.example'].name, '이벤트 앱');
  assert.equal(by['shop.example'].status, 'pressed');
  assert.equal(by['shop.example'].registered, false);
  assert.equal(by['shop.example'].name, 'shop.example');
  assert.equal(by['bad.example'].status, 'failed');
  assert.equal(cards.filter((c) => c.attention).length, 2);
  assert.equal(summaryLine(by['event.example']), '눌리는 요소 7 → 0');
  assert.equal(summaryLine(by['shop.example']), '눌리는 요소 4 · 대응 코드 없음');
  assert.equal(summaryLine(by['new.example']), '아직 비교하지 않았어요');
});

test('대응 후에도 남으면 remaining, 다시 등록하면 뺀 것이 돌아온다', () => {
  const r = emptyRecords();
  upsertInspection(r, { id: '1', url: 'https://a.example/', outcome: 'ok', at: at(1), before: 5, after: 2, hasFix: true });
  assert.equal(listServices(r, { now: NOW })[0].status, 'remaining');
  upsertService(r, { url: 'https://a.example/', name: '에이', hidden: true });
  assert.equal(listServices(r, { now: NOW }).length, 0);
  upsertService(r, { url: 'https://a.example/' , name: '에이' });
  assert.equal(listServices(r, { now: NOW })[0].name, '에이');
});

test('팀으로 올리는 기록 · 내보내기에는 서비스 목록(주소)이 실리지 않는다', () => {
  const r = emptyRecords();
  upsertService(r, { url: 'https://secret.example/app', name: '비밀 앱' });
  upsertInspection(r, { id: '1', url: 'https://secret.example/app', outcome: 'ok', at: at(1) });
  const text = JSON.stringify(exportRecords(sanitizeForTeam(r), '나'));
  assert.ok(!text.includes('secret.example'));
  assert.ok(!text.includes('비밀 앱'));
});

test('파일 저장소 — 서비스를 쓰고 다시 읽고, 기록을 지워도 서비스는 남는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gdg-svc-'));
  try {
    const a = createRecordsStore(dir);
    await a.putService({ url: 'https://a.example/', name: '에이' });
    await a.putInspection({ id: '1', url: 'https://a.example/', outcome: 'ok' });
    const b = createRecordsStore(dir);
    assert.equal((await b.read()).services[0].name, '에이');
    await b.clear();
    const c = await createRecordsStore(dir).read();
    assert.equal(c.inspections.length, 0);
    assert.equal(c.services.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('지난 시간 — 방금 · 분 · 시간 · 어제 · 일', () => {
  assert.equal(ago(at(0), NOW), '방금');
  assert.equal(ago(new Date(NOW - 5 * 60000).toISOString(), NOW), '5분 전');
  assert.equal(ago(at(3), NOW), '3시간 전');
  assert.equal(ago(at(30), NOW), '어제');
  assert.equal(ago(at(24 * 5), NOW), '5일 전');
  assert.equal(ago('', NOW), '');
});
