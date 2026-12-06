import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseOrigin, repoFromRemote, scanLocalRepos, createLocalRepos } from '../../../scripts/local-repos.mjs';
import { createRepoFinder } from '../../../scripts/repo-links.mjs';

const gitConfig = (url, name = 'origin') => `[core]\n\tbare = false\n[remote "${name}"]\n\turl = ${url}\n\tfetch = +refs/heads/*:refs/remotes/${name}/*\n`;

test('원격 주소 — origin 먼저, GitHub 주소만 owner/name 으로', () => {
  assert.equal(parseOrigin(gitConfig('https://github.com/a/b.git', 'upstream') + gitConfig('git@github.com:org/app.git')), 'git@github.com:org/app.git');
  assert.equal(parseOrigin(gitConfig('https://github.com/a/b.git', 'upstream')), 'https://github.com/a/b.git');
  assert.equal(repoFromRemote('https://github.com/org/app.git'), 'org/app');
  assert.equal(repoFromRemote('https://user@github.com/org/app'), 'org/app');
  assert.equal(repoFromRemote('git@github.com:org/app.git'), 'org/app');
  assert.equal(repoFromRemote('ssh://git@github.com/org/app.git'), 'org/app');
  assert.equal(repoFromRemote('https://gitlab.com/org/app.git'), '');
});

test('내 컴퓨터 훑기 — 저장소 폴더를 찾고, 그 안 · node_modules · 숨은 폴더로는 들어가지 않는다', async () => {
  const home = await mkdtemp(join(tmpdir(), 'gdg-local-'));
  try {
    const mk = async (rel, url) => { await mkdir(join(home, rel, '.git'), { recursive: true }); await writeFile(join(home, rel, '.git', 'config'), gitConfig(url)); };
    await mk('Documents/work/visitor-app', 'https://github.com/org/visitor.git');
    await mk('Documents/work/visitor-app/packages/inner', 'https://github.com/org/inner.git');   // 저장소 안 — 건너뜀
    await mk('Desktop/node_modules/lib', 'https://github.com/x/lib.git');                        // node_modules — 건너뜀
    await mk('Documents/.hidden/secret', 'https://github.com/x/secret.git');                      // 숨은 폴더 — 건너뜀
    await mk('GitHub/design-system', 'git@github.com:org/design.git');
    await mk('Documents/gitlab-thing', 'https://gitlab.com/org/other.git');                       // GitHub 아님
    const r = await scanLocalRepos({ roots: ['Documents', 'Desktop', 'GitHub', 'Nope'].map((d) => join(home, d)) });
    assert.deepEqual(r.repos.map((x) => x.repo).sort(), ['org/design', 'org/visitor']);
    assert.equal(r.repos.find((x) => x.repo === 'org/visitor').folder, 'visitor-app');
    const local = createLocalRepos({ scan: () => scanLocalRepos({ roots: [join(home, 'Documents')] }) });
    assert.equal(local.pathOf('org/visitor'), '');                 // 찾기 전에는 모른다
    await local.list();
    assert.equal(local.pathOf('ORG/Visitor'), join(home, 'Documents/work/visitor-app'));
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});

test('GitHub 에 연결하지 못하면 내 컴퓨터의 저장소 폴더 파일로 주소 · 스택을 찾는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gdg-local-links-'));
  try {
    await mkdir(join(dir, 'ops/pages'), { recursive: true });
    await mkdir(join(dir, 'visitor'), { recursive: true });
    await mkdir(join(dir, 'node_modules/big'), { recursive: true });
    await writeFile(join(dir, 'ops/pages/hosts.json'), JSON.stringify({ visitor: ['visitor.sample.kr'], admin: ['admin.sample.kr'] }));
    await writeFile(join(dir, 'package.json'), JSON.stringify({ dependencies: { vue: '^3.4.0' } }));
    await writeFile(join(dir, 'node_modules/big/README.md'), 'https://should-not.sample.kr/');
    const f = createRepoFinder({ run: async () => ({ code: -1, stdout: '', stderr: 'ENOENT' }) });
    const v = await f.links('org/visitor', { localPath: dir });
    assert.equal(v.ok, true);
    assert.equal(v.source, 'local');
    assert.equal(v.code, 'no-gh');
    assert.equal(v.stack.id, 'vue');
    assert.deepEqual(v.links.map((l) => [l.label, l.url, l.folder]), [['visitor', 'https://visitor.sample.kr/', 'visitor'], ['admin', 'https://admin.sample.kr/', '']]);
    const none = await f.links('org/visitor');                     // 폴더가 없으면 예전처럼 안내
    assert.equal(none.ok, false);
    assert.equal(none.code, 'no-gh');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('접근 허락을 기다리며 멈춘 폴더는 건너뛰고 이름을 알려 준다', async () => {
  const never = new Promise(() => {});
  const list = async (d) => {
    if (d.endsWith('Documents')) return never;   // macOS 가 '허용할까요?' 를 묻는 중
    return [];
  };
  const t = Date.now();
  const r = await scanLocalRepos({ roots: ['/x/Documents', '/x/GitHub'], list, dirWaitMs: 50 });
  assert.deepEqual(r.waiting, ['Documents']);
  assert.ok(Date.now() - t < 1000);
});

test('훑기는 따로 떨어진 프로세스에서 — 결과를 받아 오고, 서버 쪽에는 아무것도 남기지 않는다', async () => {
  const { scanInChild } = await import('../../../scripts/local-repos.mjs');
  const { delimiter } = await import('node:path');
  const home = await mkdtemp(join(tmpdir(), 'gdg-child-'));
  try {
    await mkdir(join(home, 'GitHub/app/.git'), { recursive: true });
    await writeFile(join(home, 'GitHub/app/.git/config'), gitConfig('https://github.com/org/app.git'));
    const r = await scanInChild({ env: { ...process.env, GDG_SCAN_ROOTS: [join(home, 'GitHub'), join(home, 'Nope')].join(delimiter) } });
    assert.deepEqual(r.repos.map((x) => [x.repo, x.folder]), [['org/app', 'app']]);
    assert.equal(r.partial, false);
  } finally {
    await rm(home, { recursive: true, force: true });
  }
});
