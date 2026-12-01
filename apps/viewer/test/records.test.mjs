import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyRecords, upsertInspection, upsertVerdict, cleanUrl, normalizeRecords, MAX_INSPECTIONS } from '../records-core.js';
import { summarize, weekStart, pct } from '../accuracy.js';
import { createRecordsStore, checkRecordsRequest } from '../../../scripts/records-store.mjs';

const NOW = Date.parse('2026-12-01T12:00:00');
const day = (n) => new Date(NOW - n * 86400000).toISOString();
const insp = (id, outcome, extra = {}) => ({ id, at: day(0), url: 'https://a.example/app?token=secret#x', outcome, ...extra });
const verdict = (sel, v, extra = {}) => ({ service: 'a.example', screen: '홈', screenKey: 'k', state: 'before', kind: 'surface', sel, path: 'body/' + sel, label: sel, verdict: v, at: day(0), ...extra });

test('주소는 출처 + 경로까지만 남긴다 — 쿼리 · 해시의 토큰을 버린다', () => {
  assert.equal(cleanUrl('https://a.example/app?token=secret#x'), 'https://a.example/app');
  assert.equal(cleanUrl('javascript:alert(1)'), '');
  const r = emptyRecords();
  const x = upsertInspection(r, insp('1', 'ok'));
  assert.equal(x.url, 'https://a.example/app');
  assert.equal(x.service, 'a.example');
});

test('검사는 같은 id 면 덮어쓰고, 판정은 같은 요소면 바뀌고 null 이면 지워진다', () => {
  const r = emptyRecords();
  upsertInspection(r, insp('1', 'pending'));
  upsertInspection(r, insp('1', 'fail', { reason: '시간 초과' }));
  assert.equal(r.inspections.length, 1);
  assert.equal(r.inspections[0].outcome, 'fail');
  upsertVerdict(r, verdict('button.a', 'hit'));
  upsertVerdict(r, verdict('button.a', 'false'));
  assert.equal(r.verdicts.length, 1);
  assert.equal(r.verdicts[0].verdict, 'false');
  upsertVerdict(r, verdict('button.a', null));
  assert.equal(r.verdicts.length, 0);
});

test('형식이 아닌 값은 받지 않고, 모르는 값은 안전한 기본값으로', () => {
  const r = emptyRecords();
  assert.equal(upsertInspection(r, { id: '', url: 'https://a.example' }), null);
  assert.equal(upsertVerdict(r, { service: 'a.example' }), null);
  const v = upsertVerdict(r, verdict('x', 'hit', { kind: '<script>', state: 'weird' }));
  assert.equal(v.kind, 'other');
  assert.equal(v.state, 'before');
});

test('검사 기록은 정해진 수를 넘으면 오래된 것부터 버린다', () => {
  const r = emptyRecords();
  for (let i = 0; i < MAX_INSPECTIONS + 3; i++) upsertInspection(r, insp('i' + i, 'ok'));
  assert.equal(r.inspections.length, MAX_INSPECTIONS);
  assert.equal(r.inspections[0].id, 'i3');
});

test('정확도 — 놓친 비율 · 맞힌 비율 · 검사 실패율', () => {
  const r = emptyRecords();
  upsertInspection(r, insp('1', 'ok', { before: 5, after: 5 }));
  upsertInspection(r, insp('2', 'ok'));
  upsertInspection(r, insp('3', 'fail', { reason: '응답이 10초 안에 오지 않았어요.' }));
  upsertInspection(r, insp('4', 'pending'));   // 끝나지 않은 검사는 세지 않는다
  for (const s of ['a', 'b', 'c']) upsertVerdict(r, verdict(s, 'hit'));
  upsertVerdict(r, verdict('d', 'false'));
  upsertVerdict(r, verdict('e', 'miss', { kind: 'gradient' }));
  const sum = summarize(r, { now: NOW });
  assert.equal(sum.totals.inspections, 3);
  assert.equal(sum.totals.fail, 1);
  assert.equal(pct(sum.totals.failRate), '33%');
  assert.equal(sum.accuracy.hit, 3);
  assert.equal(pct(sum.accuracy.missRate), '25%');     // 놓침 1 ÷ (맞음 3 + 놓침 1)
  assert.equal(pct(sum.accuracy.precision), '75%');    // 맞음 3 ÷ (맞음 3 + 틀림 1)
  assert.equal(sum.accuracy.reliable, false);
  assert.equal(sum.byKind[0].kind, 'gradient');        // 놓친 게 많은 종류가 먼저
  assert.deepEqual(sum.failReasons, [{ reason: '응답이 10초 안에 오지 않았어요.', n: 1 }]);
});

test('판정이 없으면 비율은 없음(–)으로', () => {
  const sum = summarize(emptyRecords(), { now: NOW });
  assert.equal(pct(sum.accuracy.missRate), '–');
  assert.equal(pct(sum.totals.failRate), '–');
  assert.equal(sum.weekly.length, 8);
});

test('지금 확인할 것 — 실패한 서비스 · 대조 전 서비스 · 대응 후 남은 서비스', () => {
  const r = emptyRecords();
  upsertInspection(r, { id: '1', at: day(1), url: 'https://ok.example/', outcome: 'ok', hasFix: true, after: 2 });
  upsertInspection(r, { id: '2', at: day(1), url: 'https://bad.example/', outcome: 'fail', reason: '내부 주소는 열 수 없어요' });
  const sum = summarize(r, { now: NOW });
  const types = sum.todo.map((t) => `${t.service}:${t.type}`).sort();
  assert.deepEqual(types, ['bad.example:failed', 'ok.example:remaining', 'ok.example:unverified']);
});

test('주 묶음은 월요일부터 — 8주 밖의 기록은 그래프에 넣지 않는다', () => {
  const mon = weekStart(NOW);
  assert.equal(new Date(mon).getDay(), 1);
  const r = emptyRecords();
  upsertInspection(r, { id: 'old', at: day(70), url: 'https://a.example/', outcome: 'ok' });
  upsertInspection(r, { id: 'new', at: day(0), url: 'https://a.example/', outcome: 'fail' });
  const sum = summarize(r, { now: NOW });
  assert.equal(sum.weekly.reduce((a, w) => a + w.ok + w.fail, 0), 1);
  assert.equal(sum.weekly[7].fail, 1);
});

test('파일 저장소 — 쓰고 다시 읽으면 같고, 깨진 파일은 빈 기록으로 시작한다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gdg-records-'));
  try {
    const a = createRecordsStore(dir);
    await a.putInspection(insp('1', 'ok'));
    await a.putVerdict(verdict('x', 'miss'));
    const b = createRecordsStore(dir);
    const data = await b.read();
    assert.equal(data.inspections.length, 1);
    assert.equal(data.verdicts[0].verdict, 'miss');
    assert.ok((await readFile(join(dir, 'records.json'), 'utf8')).includes('"miss"'));
    await b.clear();
    assert.equal((await createRecordsStore(dir).read()).inspections.length, 0);
    assert.deepEqual(normalizeRecords('깨진 값'), emptyRecords());
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('요청 검사 — 이 서버 화면에서 온 요청만 받는다', () => {
  const req = (headers, method = 'POST') => ({ method, headers: { host: 'localhost:5178', origin: 'http://localhost:5178', 'content-type': 'application/json', 'sec-fetch-site': 'same-origin', ...headers } });
  assert.equal(checkRecordsRequest(req({}), 5178), null);
  assert.equal(checkRecordsRequest(req({ host: '127.0.0.1:5178', origin: 'http://127.0.0.1:5178' }), 5178), null);
  assert.ok(checkRecordsRequest(req({ host: 'evil.example:5178' }), 5178));              // 다른 이름으로 부르기(DNS 바꿔치기)
  assert.ok(checkRecordsRequest(req({ origin: 'https://evil.example' }), 5178));          // 다른 사이트가 보낸 쓰기
  assert.ok(checkRecordsRequest(req({ origin: undefined }), 5178));                       // 출처 없는 쓰기
  assert.ok(checkRecordsRequest(req({ 'content-type': 'text/plain' }), 5178));            // 사전 확인 없이 보낼 수 있는 형식
  assert.ok(checkRecordsRequest(req({ 'sec-fetch-site': 'cross-site' }, 'GET'), 5178));   // 다른 사이트에서 읽기
  assert.equal(checkRecordsRequest(req({ origin: undefined, 'content-type': undefined }, 'GET'), 5178), null);
});

import { isDemoUrl } from '../records-core.js';

test('내장 데모(Nightfall Pass)는 목업 — 기록하지 않고, 이미 쌓인 것도 읽을 때 뺀다', () => {
  for (const u of ['http://localhost:5178/demo/', 'http://127.0.0.1:5190/demo/?gdg=sim', 'http://localhost:5183/demo', 'http://localhost:5178/demo/|Nightfall Pass']) assert.equal(isDemoUrl(u), true, u);
  for (const u of ['http://localhost:3000/demo/page', 'https://shop.example.com/demo/', 'http://localhost:3000/', 'https://demo.example.com/']) assert.equal(isDemoUrl(u), false, u);
  const r = emptyRecords();
  assert.equal(upsertInspection(r, { id: 'd', url: 'http://localhost:5190/demo/', outcome: 'ok' }), null);
  assert.equal(upsertVerdict(r, verdict('x', 'hit', { screenKey: 'http://localhost:5190/demo/?gdg=sim|Nightfall Pass' })), null);
  const old = normalizeRecords({
    inspections: [{ id: 'd', url: 'http://localhost:5190/demo/', outcome: 'ok' }, { id: 'real', url: 'https://shop.example.com/', outcome: 'ok' }],
    verdicts: [verdict('demo-el', 'hit', { screenKey: 'http://localhost:5190/demo/|Nightfall Pass' }), verdict('real-el', 'miss')]
  });
  assert.deepEqual(old.inspections.map((x) => x.id), ['real']);
  assert.deepEqual(old.verdicts.map((v) => v.sel), ['real-el']);
});
