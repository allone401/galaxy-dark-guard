import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseArgs, plannedShots, shotsMarkdown, uploadShots, chromeCandidates, serveDir, SHOTS_BRANCH } from '../../../scripts/shots.mjs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('인자 읽기 — 전 · 후 주소, 요청서, 올릴 곳', () => {
  const o = parseArgs(['--before', 'https://a.kr/', '--after', 'http://localhost:4321/', '--report', '/tmp/r.md', '--upload', 'org/app', '--folder', 'gdg/galaxy-dark-20261207']);
  assert.deepEqual(o, { out: '', off: true, before: 'https://a.kr/', after: 'http://localhost:4321/', report: '/tmp/r.md', upload: 'org/app', folder: 'gdg/galaxy-dark-20261207' });
  assert.equal(parseArgs(['--no-off']).off, false);
  assert.equal(parseArgs(['--serve', './visitor']).serve, './visitor');
  assert.equal(parseArgs(['--motion']).motion, true);   // 기본은 동작 줄이기로 찍는다
});

test('찍을 화면 — 요청서의 화면 주소(경로 + 해시)를 전 · 후 주소에 똑같이, 같은 주소는 한 번, 숨은 화면은 따로 밝힌다', () => {
  const report = { screens: [
    { heading: '로그인', href: 'https://a.kr/login#step2', key: 'x' },
    { heading: '공통 요소', common: true },
    { heading: '로그인 다시', href: 'https://a.kr/login#step2', key: 'y' },
    { heading: '약관 모달', href: 'https://a.kr/', key: 'scan:terms' }
  ] };
  const { shots, hidden } = plannedShots({ before: 'https://a.kr/', after: 'http://localhost:4321/', report });
  assert.deepEqual(shots.map((s) => [s.heading, s.before, s.after]), [
    ['로그인', 'https://a.kr/login#step2', 'http://localhost:4321/login#step2'],
    ['약관 모달', 'https://a.kr/', 'http://localhost:4321/']
  ]);
  assert.deepEqual(hidden, ['약관 모달']);
  assert.equal(plannedShots({ before: 'https://a.kr/x', after: 'http://localhost:1/' }).shots.length, 1);   // 요청서가 없으면 시작 주소 한 장
});

test('PR 본문 마크다운 — gdg-shots 브랜치의 그림을 보여 주고, 숨은 화면 · 시뮬레이터 한계를 밝힌다', () => {
  const md = shotsMarkdown({ repo: 'org/app', folder: 'gdg/galaxy-dark-20261207', files: [{ name: 'compare-1.png', heading: '로그인' }], hidden: ['약관 모달'] });
  assert.match(md, /!\[로그인 — 어둡게 보기 켬 · 대응 전 · 후\]\(https:\/\/github\.com\/org\/app\/blob\/gdg-shots\/gdg\/galaxy-dark-20261207\/compare-1\.png\?raw=true\)/);
  assert.match(md, /숨은 화면\(약관 모달\)/);
  assert.match(md, /실기기/);
  assert.match(md, /이 PR 로 새로 지킨 요소/);
  assert.match(md, /동작 줄이기/);
});

test('올리기 — gdg-shots 브랜치가 없으면 이력 없는 브랜치로 만들고, 그림을 그 브랜치에만 올린다', async () => {
  const calls = [];
  const run = async (args, input) => {
    const body = input ? JSON.parse(input) : null;
    calls.push({ args: args.join(' '), body });
    const a = args.join(' ');
    if (a.includes(`git/ref/heads/${SHOTS_BRANCH}`)) return { code: 1, stdout: '', stderr: 'gh: Not Found (HTTP 404)' };
    if (a.includes('git/blobs')) return { code: 0, stdout: '{"sha":"b1"}', stderr: '' };
    if (a.includes('git/trees')) return { code: 0, stdout: '{"sha":"t1"}', stderr: '' };
    if (a.includes('git/commits')) return { code: 0, stdout: '{"sha":"c1"}', stderr: '' };
    if (a.includes('git/refs')) return { code: 0, stdout: '{}', stderr: '' };
    if (a.includes('contents/') && !a.includes('-X PUT')) return { code: 1, stdout: '', stderr: 'HTTP 404' };
    return { code: 0, stdout: '{}', stderr: '' };
  };
  await uploadShots({ repo: 'org/app', folder: 'gdg/galaxy-dark-20261207', files: [{ name: 'compare-1.png', data: Buffer.from('png') }], run });
  const commit = calls.find((c) => c.args.includes('git/commits'));
  assert.deepEqual(commit.body.parents, []);                                   // main 과 이어지지 않은 브랜치
  assert.equal(calls.find((c) => c.args.includes('git/refs')).body.ref, 'refs/heads/gdg-shots');
  const put = calls.find((c) => c.args.includes('-X PUT'));
  assert.match(put.args, /contents\/gdg\/galaxy-dark-20261207\/compare-1\.png/);
  assert.equal(put.body.branch, 'gdg-shots');
  assert.equal(put.body.content, Buffer.from('png').toString('base64'));
  await assert.rejects(uploadShots({ repo: 'nope', folder: 'x', files: [], run }), /저장소 이름/);
});

test('크롬 찾기 — CHROME_PATH 가 있으면 그것만', () => {
  assert.deepEqual(chromeCandidates('darwin', { CHROME_PATH: '/x/chrome' }), ['/x/chrome']);
  assert.ok(chromeCandidates('darwin', {})[0].includes('Google Chrome'));
});

test('PR 본문 — 어둡게 보기 켬(전 · 후)과 끔(시안 · 전 · 후)을 나눠 보여 준다', () => {
  const md = shotsMarkdown({ repo: 'org/app', folder: 'b', files: [{ name: 'compare-1.png', heading: '로그인', kind: 'on' }, { name: 'off-1.png', heading: '로그인', kind: 'off' }] });
  assert.ok(md.indexOf('### 어둡게 보기 켬') < md.indexOf('### 어둡게 보기 끔'));
  assert.match(md, /off-1\.png\?raw=true/);
  assert.match(md, /세 화면이 같아야 해요/);
});

test('고친 앱 폴더 서버 — 모든 응답에 CORS 허용, 폴더 밖은 막는다', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'gdg-serve-'));
  await writeFile(join(dir, 'index.html'), '<h1>ok</h1>');
  await writeFile(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const s = await serveDir(dir);
  try {
    const home = await fetch(s.url);
    assert.equal(await home.text(), '<h1>ok</h1>');
    const svg = await fetch(s.url + 'icon.svg');
    assert.equal(svg.headers.get('access-control-allow-origin'), '*');
    assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
    assert.equal((await fetch(s.url + '%2e%2e/%2e%2e/etc/hosts')).status === 200, false);
  } finally {
    s.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test('PR 본문 비교 칸 — 있으면 그 칸만 바꾸고(사람이 쓴 글은 그대로), 없으면 기계용 리포트 앞에 넣는다', async () => {
  const { upsertShotsSection, SECTION_START, SECTION_END, shotStamp } = await import('../../../scripts/shots.mjs');
  const md = `${SECTION_START}\n새 그림\n${SECTION_END}`;
  const first = upsertShotsSection('## 무엇을 바꿨나\n\n<details><summary>기계용 리포트 (Galaxy Dark Guard)</summary>\n</details>', md);
  assert.equal(first.replaced, false);
  assert.ok(first.body.indexOf('새 그림') < first.body.indexOf('<details>'));
  const again = upsertShotsSection(first.body.replace('새 그림', '옛 그림') + '\n\n리뷰 답: 고쳤어요', md);
  assert.equal(again.replaced, true);
  assert.ok(!again.body.includes('옛 그림'));
  assert.ok(again.body.includes('리뷰 답: 고쳤어요'));
  assert.equal(upsertShotsSection('', md).body, md);
  assert.equal(shotStamp(new Date(2026, 11, 7, 9, 5, 3)), '20261207-090503');
});

test('PR 에 싣기 — 처음엔 본문만, 다시 찍으면 본문을 바꾸고 댓글을 남긴다', async () => {
  const { publishToPr, shotsMarkdown } = await import('../../../scripts/shots.mjs');
  const files = [{ name: 'compare-1-20261207-090503.png', heading: '로그인', kind: 'on' }];
  const md = shotsMarkdown({ repo: 'org/app', folder: 'gdg/x', files });
  let body = '## 무엇을 바꿨나';
  const calls = [];
  const run = async (args, input) => {
    const a = args.join(' ');
    calls.push(a);
    if (a.includes('-X PATCH')) { body = JSON.parse(input).body; return { code: 0, stdout: '{}', stderr: '' }; }
    if (a.includes('/comments')) return { code: 0, stdout: '{}', stderr: '' };
    return { code: 0, stdout: JSON.stringify({ body, head: { sha: 'abcdef1234' } }), stderr: '' };
  };
  assert.equal((await publishToPr({ repo: 'org/app', pr: 12, md, files, folder: 'gdg/x', run })).replaced, false);
  assert.equal(calls.filter((c) => c.includes('/comments')).length, 0);
  assert.match(body, /compare-1-20261207-090503\.png/);
  assert.equal((await publishToPr({ repo: 'org/app', pr: 12, md, files, folder: 'gdg/x', run })).replaced, true);
  assert.equal(calls.filter((c) => c.includes('/comments')).length, 1);
  await assert.rejects(publishToPr({ repo: 'org/app', pr: 'x', md, files, folder: 'gdg/x', run }), /PR 번호/);
});
