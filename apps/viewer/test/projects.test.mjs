import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyRecords, upsertProject, upsertService, upsertInspection, cleanRepo, cleanFolder, normalizeRecords, sanitizeForTeam, exportRecords } from '../records-core.js';
import { groupServices, isFirstRun, looksLike } from '../services.js';
import { extractUrls, pagesAlias, isVercelDeployUrl, hostsFrom, mergeLinks, createRepoFinder } from '../../../scripts/repo-links.mjs';

const NOW = Date.parse('2026-12-06T12:00:00Z');
const at = (h) => new Date(NOW - h * 3600000).toISOString();

test('저장소 이름 — owner/name · GitHub 주소 · .git 을 같은 모양으로, 이상한 건 거절', () => {
  assert.equal(cleanRepo('my-org/my-app'), 'my-org/my-app');
  assert.equal(cleanRepo('https://github.com/a/b/tree/main/web'), 'a/b');
  assert.equal(cleanRepo('git@github.com:a/b.git'), 'a/b');
  assert.equal(cleanRepo('a'), '');
  assert.equal(cleanRepo('../etc/passwd'), '');
  assert.equal(cleanFolder('/visitor/'), 'visitor');
  assert.equal(cleanFolder('apps/web'), 'apps/web');
  assert.equal(cleanFolder('../x'), '');
});

test('프로젝트 — 저장소마다 하나, 고칠 때 보낸 칸만 바뀐다, 빼면 첫 실행이 아니다', () => {
  const r = emptyRecords();
  upsertProject(r, { repo: 'Org/App', name: '앱', stack: 'react', stackName: 'React', stackWhy: 'package.json 의 react' });
  upsertProject(r, { repo: 'org/app', name: '새 이름' });   // 대소문자만 다른 같은 저장소
  assert.equal(r.projects.length, 1);
  assert.equal(r.projects[0].name, '새 이름');
  assert.equal(r.projects[0].stack, 'react');                 // 안 보낸 스택은 지킨다
  upsertProject(r, { repo: 'org/app', hidden: true });
  assert.equal(r.projects[0].hidden, true);
  assert.equal(r.projects[0].name, '새 이름');
  assert.equal(isFirstRun(r), false);
  assert.equal(upsertProject(r, { repo: 'nope' }), null);
  assert.equal(normalizeRecords(JSON.parse(JSON.stringify(r))).projects[0].repo, 'Org/App');
});

test('주소의 프로젝트 연결은 빼기 · 이름 고치기에서 지켜진다', () => {
  const r = emptyRecords();
  upsertService(r, { url: 'https://a.example/', project: 'org/app', folder: 'visitor' });
  upsertService(r, { url: 'https://a.example/', hidden: true });
  assert.equal(r.services[0].project, 'org/app');
  assert.equal(r.services[0].folder, 'visitor');
  upsertService(r, { url: 'https://a.example/', project: '' });   // 일부러 끊기
  assert.equal(r.services[0].project, '');
});

test('홈 묶음 — 프로젝트별, 주소 없는 프로젝트도 보이고, 묶이지 않은 주소는 맨 끝', () => {
  const r = emptyRecords();
  upsertProject(r, { repo: 'org/visitor', name: '관람객 앱', addedAt: at(100) });
  upsertProject(r, { repo: 'org/design', name: '디자인 시스템', addedAt: at(1) });
  upsertProject(r, { repo: 'org/gone', hidden: true });
  upsertService(r, { url: 'https://visitor.example/', project: 'org/visitor', folder: 'visitor', addedAt: at(90) });
  upsertInspection(r, { id: '1', url: 'https://visitor.example/', outcome: 'ok', at: at(0.5), before: 3, after: 0, hasFix: true });
  upsertInspection(r, { id: '2', url: 'https://loose.example/', outcome: 'ok', at: at(2), before: 2, hasFix: false });
  const g = groupServices(r, { now: NOW });
  assert.deepEqual(g.map((x) => x.project ? x.project.name : '(없음)'), ['관람객 앱', '디자인 시스템', '(없음)']);
  assert.equal(g[0].cards[0].folder, 'visitor');
  assert.equal(g[1].cards.length, 0);
  assert.equal(g[2].cards[0].service, 'loose.example');
  assert.equal(g[2].attention, 1);
});

test('팀으로 올리는 기록에는 프로젝트(저장소 이름)가 실리지 않는다', () => {
  const r = emptyRecords();
  upsertProject(r, { repo: 'SecretOrg/secret-app' });
  upsertService(r, { url: 'https://secret.example/', project: 'SecretOrg/secret-app' });
  upsertInspection(r, { id: '1', url: 'https://secret.example/', outcome: 'ok', at: at(1) });
  const text = JSON.stringify(exportRecords(sanitizeForTeam(r), '나'));
  assert.ok(!/SecretOrg|secret-app|secret\.example/.test(text));
});

test('주소 찾기 — 글 속 주소는 서비스만, Cloudflare 배포 주소는 고정 주소로, Vercel 배포 하나 주소는 알아본다', () => {
  const urls = extractUrls('문서 https://github.com/a/b 배포 https://app.example.kr/login). 글꼴 https://fonts.googleapis.com/css 또 https://app.example.kr/login 템플릿 https://${HOST}/x');
  assert.deepEqual(urls, ['https://app.example.kr/login']);
  assert.equal(pagesAlias('https://e233a463.ds-viewer.pages.dev'), 'https://ds-viewer.pages.dev/');
  assert.equal(pagesAlias('https://ds-viewer.pages.dev'), null);
  assert.equal(isVercelDeployUrl('https://shop-ci4nltyy5-team-1234s-projects.vercel.app'), true);
  assert.equal(isVercelDeployUrl('https://event-pass.vercel.app'), false);
  assert.deepEqual(hostsFrom({ $comment: 'x', admin: ['admin.sample.kr'], visitor: ['sample.kr'], bad: [1, 'localhost', 'example.com'] }), [
    { label: 'admin', url: 'https://admin.sample.kr/' }, { label: 'visitor', url: 'https://sample.kr/' }
  ]);
  const merged = mergeLinks([
    { url: 'https://sample.kr', label: '홈페이지', source: 'homepage', note: '홈', pick: true },
    { url: 'https://sample.kr/', label: 'visitor', folder: 'visitor', source: 'file', note: 'hosts.json', pick: true }
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].label, 'visitor');
  assert.equal(merged[0].folder, 'visitor');
});

test('주소 찾기 — gh 로 저장소 정보 · 배포 기록 · 파일을 읽어 후보와 스택을 낸다', async () => {
  const replies = {
    'repos/org/app': { full_name: 'org/app', default_branch: 'main', homepage: 'https://app.sample.kr', has_pages: false, private: true },
    'repos/org/app/deployments?per_page=30': [
      { environment: 'preview', statuses_url: 'https://api.github.com/repos/org/app/deployments/2/statuses', created_at: '2026-11-30T00:00:00Z', creator: { login: 'github-actions[bot]' } },
      { environment: 'production', statuses_url: 'https://api.github.com/repos/org/app/deployments/1/statuses', created_at: '2026-11-29T00:00:00Z', creator: { login: 'github-actions[bot]' } }
    ],
    'repos/org/app/deployments/1/statuses?per_page=1': [{ environment_url: 'https://1234abcd.app-web.pages.dev' }],
    'repos/org/app/deployments/2/statuses?per_page=1': [{ environment_url: 'https://9999ffff.app-web.pages.dev' }],
    'repos/org/app/git/trees/main?recursive=1': { tree: [
      { path: 'package.json', type: 'blob', size: 100 }, { path: 'web', type: 'tree' }, { path: 'web/README.md', type: 'blob', size: 100 }
    ] }
  };
  const files = {
    'repos/org/app/contents/package.json?ref=main': JSON.stringify({ dependencies: { react: '^18.3.1' } }),
    'repos/org/app/contents/web/README.md?ref=main': '스테이징: https://staging.sample.kr/ 문서: https://react.dev/learn 예시 https://example.com/x'
  };
  const calls = [];
  const run = async (args) => {
    calls.push(args.join(' '));
    const raw = args.includes('Accept: application/vnd.github.raw');
    const path = args[args.length - 1];
    if (raw && files[path] !== undefined) return { code: 0, stdout: files[path], stderr: '' };
    if (!raw && replies[path] !== undefined) return { code: 0, stdout: JSON.stringify(replies[path]), stderr: '' };
    return { code: 1, stdout: '', stderr: 'HTTP 404: Not Found' };
  };
  const f = createRepoFinder({ run, now: () => NOW });
  const v = await f.links('org/app');
  assert.equal(v.ok, true);
  assert.equal(v.stack.id, 'react');
  assert.deepEqual(v.links.map((l) => l.url), ['https://app.sample.kr', 'https://app-web.pages.dev/', 'https://staging.sample.kr/']);
  assert.equal(v.links[1].label, 'production');                  // 같은 고정 주소면 production 이 이긴다
  assert.equal(v.links[2].folder, 'web');
  assert.equal(v.links[2].pick, false);                          // 글에서 찾은 건 미리 고르지 않는다
  const n = calls.length;
  await f.links('org/app');
  assert.equal(calls.length, n);                                 // 5분 안에는 다시 묻지 않는다
  assert.equal((await f.links('../x')).ok, false);
  const bad = createRepoFinder({ run: async () => ({ code: -1, stdout: '', stderr: 'ENOENT' }) });
  assert.match((await bad.repos()).error, /gh/);
});

test('검사한 주소가 저장소의 것 같은지 — 저장소 이름 낱말이 주소에 다 있으면(흔한 낱말은 빼고)', () => {
  assert.equal(looksLike('org/Shop-Scan-WebApp', 'https://shop-scanning.vercel.app/'), true);
  assert.equal(looksLike('org/VisitorApp', 'https://visitorappkorea.com/'), true);
  assert.equal(looksLike('org/Shop-Console', 'https://shop-scanning.vercel.app/'), false);
  assert.equal(looksLike('org/web-app', 'https://web-app.example.com/'), false);   // 흔한 낱말뿐이면 고르지 않는다
  assert.equal(looksLike('org/x', '아님'), false);
});
