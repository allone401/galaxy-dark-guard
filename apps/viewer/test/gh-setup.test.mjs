import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runGhSetup, ghStatus } from '../../../scripts/gh-setup.mjs';

/* 터미널 흉내 — 물을 때마다 미리 정한 답을 한 줄씩 넣는다 */
function term(answers) {
  const input = new PassThrough();
  const out = [];
  const output = { write: (s) => { out.push(s); if (/\[Y 예/.test(s)) setImmediate(() => input.write((answers.shift() ?? '') + '\n')); return true; } };
  return { input, output, text: () => out.join('') };
}
const states = (...list) => { const q = [...list]; return async () => q.length > 1 ? q.shift() : q[0]; };

test('이미 연결돼 있으면 한 줄만 보여 주고 넘어간다', async () => {
  const t = term([]);
  const r = await runGhSetup({ ...t, status: states({ state: 'ok', bin: 'gh', login: 'designer-a' }) });
  assert.equal(r.state, 'ok');
  assert.match(t.text(), /✓ GitHub 에 연결돼 있어요 \(@designer-a\)/);
  assert.doesNotMatch(t.text(), /\[Y/);
});

test('설치 안 됨 → Y → brew 로 설치 → 로그인 Y → gh auth login --web → 연결됨', async () => {
  const t = term(['y', '']);   // 설치: y, 로그인: Enter(기본 Y)
  const ran = [];
  const r = await runGhSetup({
    ...t, platform: 'darwin',
    status: states({ state: 'missing' }, { state: 'logged-out', bin: '/opt/homebrew/bin/gh' }, { state: 'ok', bin: '/opt/homebrew/bin/gh', login: 'designer-b' }),
    quiet: async (bin) => ({ code: bin === 'brew' ? 0 : 1, stdout: '', stderr: '' }),
    interactive: async (bin, args) => { ran.push([bin, ...args].join(' ')); return 0; }
  });
  assert.deepEqual(ran, ['brew install gh', '/opt/homebrew/bin/gh auth login --hostname github.com --git-protocol https --web']);
  assert.equal(r.state, 'ok');
  assert.equal(process.env.GDG_GH, '/opt/homebrew/bin/gh');   // PATH 밖이면 서버가 이 경로로 부른다
  delete process.env.GDG_GH;
});

test('brew 가 없으면 설치 페이지를 열고 설치될 때까지 기다린다', async () => {
  const t = term(['y', 'n']);
  const opened = [];
  const r = await runGhSetup({
    ...t, platform: 'darwin',
    status: states({ state: 'missing' }, { state: 'logged-out', bin: 'gh' }),   // 처음 확인 → 설치를 기다리다 생김
    quiet: async () => ({ code: 1, stdout: '', stderr: '' }),
    interactive: async () => 0,
    open: (u) => opened.push(u),
    wait: async ({ check }) => check()
  });
  assert.deepEqual(opened, ['https://cli.github.com']);
  assert.match(t.text(), /Download for Mac/);
  assert.equal(r.state, 'logged-out');               // 로그인은 n — 건너뛰고 켠다
  assert.match(t.text(), /건너뛰고 켜요/);
});

test('다시 묻지 않기(x) — 다음부터는 묻지 않는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gdg-launcher-'));
  try {
    const t1 = term(['x']);
    await runGhSetup({ ...t1, prefsDir: dir, status: states({ state: 'logged-out', bin: 'gh' }), interactive: async () => { throw new Error('부르면 안 돼요'); } });
    assert.deepEqual(JSON.parse(await readFile(join(dir, 'launcher.json'), 'utf8')), { skipGhSetup: true });
    const t2 = term([]);
    await runGhSetup({ ...t2, prefsDir: dir, status: states({ state: 'logged-out', bin: 'gh' }) });
    assert.doesNotMatch(t2.text(), /\[Y/);
    assert.match(t2.text(), /건너뛰고 있어요/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('상태 읽기 — 설치 · 로그인 여부와 계정 이름', async () => {
  const run = (auth) => async (bin, args) => args[0] === '--version' ? { code: 0, stdout: 'gh 2.60', stderr: '' } : auth;
  assert.deepEqual(await ghStatus({ candidates: ['gh'], run: run({ code: 0, stdout: '', stderr: 'github.com\n  ✓ Logged in to github.com account designer-c (keyring)' }) }), { state: 'ok', bin: 'gh', login: 'designer-c' });
  assert.equal((await ghStatus({ candidates: ['gh'], run: run({ code: 1, stdout: '', stderr: 'You are not logged into any GitHub hosts.' }) })).state, 'logged-out');
  assert.equal((await ghStatus({ candidates: ['gh'], run: async () => ({ code: -1, stdout: '', stderr: 'ENOENT' }) })).state, 'missing');
});

test('보기용(simulate) — 묻기까지만 하고 설치 · 로그인 · 페이지 열기는 하지 않는다, GDG_GH 로 정한 gh 만 본다', async () => {
  const { ghCandidates } = await import('../../../scripts/gh-setup.mjs');
  assert.deepEqual(ghCandidates('darwin', { GDG_GH: '/no/gh' }), ['/no/gh']);
  const t = term(['y']);
  let ran = 0, opened = 0;
  const r = await runGhSetup({
    ...t, platform: 'darwin', simulate: true,
    status: states({ state: 'missing' }),
    quiet: async (bin) => ({ code: bin === 'brew' ? 0 : 1, stdout: '', stderr: '' }),
    interactive: async () => { ran++; return 0; }, open: () => { opened++; }
  });
  assert.equal(ran + opened, 0);
  assert.match(t.text(), /보기용이라 실행하지 않아요: brew install gh/);
  assert.equal(r.state, 'missing');
});
