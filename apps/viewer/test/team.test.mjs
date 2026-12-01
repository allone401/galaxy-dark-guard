import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { emptyRecords, upsertInspection, upsertVerdict, exportRecords, parseExport, emptyTeam, upsertMember, removeMember, normalizeTeam, MAX_MEMBERS } from '../records-core.js';
import { mergeMembers, memberSummaries, whoByService, summarize } from '../accuracy.js';
import { createTeamStore } from '../../../scripts/records-store.mjs';

const NOW = Date.parse('2026-12-01T12:00:00');
function records(name, { ok = 2, fail = 0, hit = 0, miss = 0, falseN = 0, host = 'a.example' } = {}) {
  const r = emptyRecords();
  let i = 0;
  for (let k = 0; k < ok; k++) upsertInspection(r, { id: `${name}-ok-${k}`, at: new Date(NOW - k * 3600000).toISOString(), url: `https://${host}/`, outcome: 'ok', before: 3, after: 1 });
  for (let k = 0; k < fail; k++) upsertInspection(r, { id: `${name}-f-${k}`, at: new Date(NOW).toISOString(), url: `https://${host}/`, outcome: 'fail', reason: '시간 초과' });
  const v = (verdict) => upsertVerdict(r, { service: host, screen: '홈', screenKey: 'k', state: 'before', kind: 'surface', sel: `${name}-${i++}`, verdict, at: new Date(NOW).toISOString() });
  for (let k = 0; k < hit; k++) v('hit');
  for (let k = 0; k < miss; k++) v('miss');
  for (let k = 0; k < falseN; k++) v('false');
  return r;
}

test('내보낸 파일에는 이름이 실리고, 다시 읽으면 같은 기록이다', () => {
  const r = records('a', { hit: 2, miss: 1 });
  const text = JSON.stringify(exportRecords(r, '  김디자  ', new Date(NOW)));
  const m = parseExport(text, 'x.json');
  assert.equal(m.name, '김디자');
  assert.equal(m.inspections.length, 2);
  assert.equal(m.verdicts.length, 3);
  assert.equal(m.exportedAt, new Date(NOW).toISOString());
});

test('이름이 없는 예전 파일은 파일 이름으로, 형식이 아니면 알아듣게 거절한다', () => {
  const old = JSON.stringify({ exportedAt: new Date(NOW).toISOString(), ...records('b') });
  assert.equal(parseExport(old, 'galaxy-dark-guard-records-20261201.json').name, 'galaxy-dark-guard-records-20261201');
  assert.throws(() => parseExport('{ 깨진', 'a.json'), /JSON 파일이 아니에요/);
  assert.throws(() => parseExport('{"hello":1}', 'a.json'), /검사 기록 파일이 아니에요/);
});

test('팀원은 이름(대소문자 무시)으로 하나 — 다시 넣으면 새 파일로 바뀐다', () => {
  const t = emptyTeam();
  upsertMember(t, { name: 'Kim', ...records('k1', { ok: 1 }) });
  upsertMember(t, { name: 'kim', ...records('k2', { ok: 3 }) });
  assert.equal(t.members.length, 1);
  assert.equal(t.members[0].inspections.length, 3);
  assert.equal(removeMember(t, 'kim'), true);
  assert.equal(t.members.length, 0);
  assert.equal(upsertMember(t, { name: '   ' }), null);
});

test('팀원 수는 정해진 만큼까지', () => {
  const t = emptyTeam();
  for (let i = 0; i < MAX_MEMBERS; i++) upsertMember(t, { name: 'm' + i });
  assert.equal(upsertMember(t, { name: 'one-more' }), null);
  assert.equal(normalizeTeam(t).members.length, MAX_MEMBERS);
});

test('팀 합산 — 놓친 비율은 모든 팀원의 판정을 합쳐서, 놓친 곳에는 누구인지가 붙는다', () => {
  const a = { name: '가', ...records('a', { hit: 3, miss: 1 }) };
  const b = { name: '나', ...records('b', { hit: 1, miss: 3, host: 'b.example', fail: 1 }) };
  const sum = summarize(mergeMembers([a, b]), { now: NOW });
  assert.equal(sum.accuracy.hit, 4);
  assert.equal(sum.accuracy.miss, 4);
  assert.equal(Math.round(sum.accuracy.missRate * 100), 50);
  assert.ok(sum.recentMisses.every((m) => m.who === '가' || m.who === '나'));
  const rows = memberSummaries([a, b], { now: NOW });
  const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
  assert.equal(Math.round(byName['가'].missRate * 100), 25);
  assert.equal(Math.round(byName['나'].missRate * 100), 75);
  assert.equal(byName['나'].fail, 1);
  const who = whoByService([a, b]);
  assert.deepEqual([...who.get('a.example')], ['가']);
  assert.deepEqual([...who.get('b.example')], ['나']);
});

test('오래 전에 내보낸 파일은 새로 받아 오라고 표시한다', () => {
  const old = { name: '오래', exportedAt: new Date(NOW - 20 * 86400000).toISOString(), ...records('o') };
  const fresh = { name: '최근', exportedAt: new Date(NOW - 2 * 86400000).toISOString(), ...records('f') };
  const rows = memberSummaries([old, fresh], { now: NOW });
  assert.equal(rows.find((r) => r.name === '오래').stale, true);
  assert.equal(rows.find((r) => r.name === '최근').stale, false);
});

test('팀 저장소 — 넣고 다시 읽고 빼기', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gdg-team-'));
  try {
    const a = createTeamStore(dir);
    await a.put({ name: '가', ...records('a', { hit: 1 }) });
    await a.put({ name: '나', ...records('b') });
    const b = createTeamStore(dir);
    assert.deepEqual((await b.read()).members.map((m) => m.name), ['가', '나']);
    assert.equal(await b.remove('가'), true);
    assert.deepEqual((await createTeamStore(dir).read()).members.map((m) => m.name), ['나']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
