import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRecordsStore } from '../../../scripts/records-store.mjs';
import { createTeamSync } from '../../../scripts/team-sync.mjs';

/* 가짜 GitHub — gh api 호출을 흉내 낸다(저장소 하나 · 파일은 메모리) */
function fakeGitHub({ login = 'kim', repo = 'team/gdg-records', canPush = true, installed = true } = {}) {
  const files = new Map();   // 'records/kim.json' → { content, sha }
  let seq = 0;
  const calls = [];
  const ok = (stdout) => ({ code: 0, stdout, stderr: '' });
  const nf = () => ({ code: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' });
  const run = async (args, input) => {
    calls.push(args.join(' '));
    if (!installed) return { code: -1, stdout: '', stderr: 'ENOENT' };
    const a = args.filter((x) => x !== 'api');
    if (a[0] === 'user') return login ? ok(login + '\n') : { code: 1, stdout: '', stderr: 'gh: To get started with GitHub CLI, please run: gh auth login' };
    const pathArg = a.find((x) => x.startsWith('repos/'));
    if (!pathArg || !pathArg.startsWith(`repos/${repo}`)) return nf();
    const rest = decodeURIComponent(pathArg.slice(`repos/${repo}`.length));
    if (rest === '') return ok(String(canPush) + '\n');
    const file = rest.replace(/^\/contents\//, '');
    if (a[0] === '-X' && a[1] === 'PUT') {
      const body = JSON.parse(input);
      const cur = files.get(file);
      if (cur && body.sha !== cur.sha) return { code: 1, stdout: '', stderr: 'gh: sha does not match (HTTP 409)' };
      if (!cur && body.sha) return { code: 1, stdout: '', stderr: 'gh: Invalid request (HTTP 422)' };
      files.set(file, { content: Buffer.from(body.content, 'base64').toString('utf8'), sha: 'sha' + (++seq) });
      return ok('{}');
    }
    if (file === 'records') {
      const names = [...files.keys()].filter((k) => k.startsWith('records/')).map((k) => k.slice(8));
      return names.length ? ok(JSON.stringify(names)) : nf();
    }
    const f = files.get(file);
    if (!f) return nf();
    if (args.includes('.sha')) return ok(f.sha + '\n');
    return ok(f.content);
  };
  return { run, files, calls, bump: (file, content) => files.set(file, { content, sha: 'sha' + (++seq) }) };
}

async function setup(gh, opts = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'gdg-sync-'));
  const records = createRecordsStore(dir);
  await records.putInspection({ id: 'i1', at: new Date().toISOString(), url: 'https://a.example/', outcome: 'ok', before: 3, after: 0 });
  await records.putVerdict({ service: 'a.example', sel: 'button.cta', kind: 'surface', verdict: 'hit' });
  const sync = createTeamSync({ dir, records, run: gh.run, debounceMs: 20, ...opts });
  return { dir, records, sync, done: () => rm(dir, { recursive: true, force: true }) };
}

test('저장소 이름 — owner/이름만 받고, 주소를 붙여 넣어도 알아듣는다', async () => {
  const gh = fakeGitHub();
  const t = await setup(gh);
  try {
    await assert.rejects(t.sync.saveConfig({ repo: 'not a repo' }), /owner\/이름/);
    await t.sync.saveConfig({ repo: 'https://github.com/team/gdg-records.git' });
    assert.equal(t.sync.config.repo, 'team/gdg-records');
  } finally { await t.done(); }
});

test('상태 — gh 없음 · 로그인 안 함 · 저장소 없음 · 쓰기 권한 없음을 구분한다', async () => {
  let t = await setup(fakeGitHub({ installed: false }));
  try { assert.equal((await t.sync.check(true)).gh, false); } finally { await t.done(); }
  t = await setup(fakeGitHub({ login: '' }));
  try { const s = await t.sync.check(true); assert.equal(s.gh, true); assert.equal(s.login, ''); } finally { await t.done(); }
  t = await setup(fakeGitHub());
  try {
    await t.sync.saveConfig({ repo: 'other/repo' });
    const s = await t.sync.check(true);
    assert.equal(s.canPush, false);
    assert.match(s.repoError, /찾지 못했어요/);
  } finally { await t.done(); }
  t = await setup(fakeGitHub({ canPush: false }));
  try {
    await t.sync.saveConfig({ repo: 'team/gdg-records' });
    assert.equal((await t.sync.check(true)).canPush, false);
  } finally { await t.done(); }
});

test('올리기 — records/<아이디>.json 에 이름과 함께, 바뀐 게 없으면 다시 올리지 않는다', async () => {
  const gh = fakeGitHub();
  const t = await setup(gh);
  try {
    await t.sync.saveConfig({ repo: 'team/gdg-records', share: true, name: '김디자' });
    const s = await t.sync.push(false);
    assert.ok(s.lastPush);
    const up = JSON.parse(gh.files.get('records/kim.json').content);
    assert.equal(up.owner, '김디자 (@kim)');
    assert.equal(up.inspections.length, 1);
    assert.ok(!gh.files.get('records/kim.json').content.includes('a.example'));     // 주소는 걸러져 올라간다
    assert.ok(!gh.files.get('records/kim.json').content.includes('button.cta'));
    assert.equal(up.verdicts[0].label, 'button');
    const puts = () => gh.calls.filter((c) => c.includes('PUT')).length;
    const before = puts();
    await t.sync.push(false);
    assert.equal(puts(), before);               // 같은 기록 — 건너뜀
    await t.records.putVerdict({ service: 'a.example', sel: 'div.card', kind: 'surface', verdict: 'miss' });
    await t.sync.push(false);
    assert.equal(puts(), before + 1);
    assert.equal(JSON.parse(gh.files.get('records/kim.json').content).verdicts.length, 2);
  } finally { await t.done(); }
});

test('자동 올리기를 끄면 저절로는 올리지 않고, 지금 올리기는 된다', async () => {
  const gh = fakeGitHub();
  const t = await setup(gh);
  try {
    await t.sync.saveConfig({ repo: 'team/gdg-records', share: false });
    await t.sync.push(false);
    assert.equal(gh.files.size, 0);
    await t.sync.push(true);
    assert.equal(gh.files.size, 1);
  } finally { await t.done(); }
});

test('기록이 바뀌면 잠시 모았다가 한 번 올린다', async () => {
  const gh = fakeGitHub();
  const t = await setup(gh);
  try {
    await t.sync.saveConfig({ repo: 'team/gdg-records', share: true });
    t.sync.schedule(); t.sync.schedule(); t.sync.schedule();
    await new Promise((r) => setTimeout(r, 2300));   // saveConfig 가 건 2초 예약까지 기다린다
    assert.equal(gh.calls.filter((c) => c.includes('PUT')).length, 1);
  } finally { await t.done(); }
});

test('불러오기 — 팀원 파일을 모두 읽고, 형식이 아닌 파일은 이유와 함께 건너뛴다', async () => {
  const gh = fakeGitHub({ login: 'admin' });
  const t = await setup(gh);
  try {
    gh.bump('records/kim.json', JSON.stringify({ owner: '김디자 (@kim)', exportedAt: new Date().toISOString(), inspections: [{ id: 'x', url: 'https://b.example/', outcome: 'ok' }], verdicts: [] }));
    gh.bump('records/lee.json', JSON.stringify({ owner: '@lee', inspections: [], verdicts: [{ service: 'b.example', sel: 'p', verdict: 'miss' }] }));
    gh.bump('records/bad.json', '{ 깨진');
    await t.sync.saveConfig({ repo: 'team/gdg-records' });
    const r = await t.sync.pull(true);
    assert.deepEqual(r.members.map((m) => m.name).sort(), ['@lee', '김디자 (@kim)']);
    assert.equal(r.members.find((m) => m.login === 'kim').source, 'github');
    assert.equal(r.errors.length, 1);
    assert.match(r.errors[0], /bad\.json/);
  } finally { await t.done(); }
});

test('누가 먼저 고쳤으면(sha 가 다르면) 새 sha 로 한 번 더 올린다', async () => {
  const gh = fakeGitHub();
  const t = await setup(gh);
  try {
    await t.sync.saveConfig({ repo: 'team/gdg-records', share: true });
    await t.sync.push(true);
    const realRun = gh.run;
    let first = true;
    const racing = async (args, input) => {
      if (first && args.includes('PUT')) { first = false; gh.bump('records/kim.json', '{}'); }   // 올리기 직전에 다른 곳에서 바뀜
      return realRun(args, input);
    };
    const t2 = createTeamSync({ dir: t.dir, records: t.records, run: racing, debounceMs: 20 });
    await t2.push(true);
    assert.equal(t2.status.lastError, '');
    assert.equal(JSON.parse(gh.files.get('records/kim.json').content).inspections.length, 1);
  } finally { await t.done(); }
});
