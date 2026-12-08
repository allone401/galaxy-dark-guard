import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFixPrompt, parseFixReport, whiteAlphaFor, fixFor, REPORT_VERSION } from '../fix-prompt.js';

const report = {
  site: 'https://example.com/',
  viewer: 'https://viewer.test/?url=https%3A%2F%2Fexample.com%2F',
  hasRuntime: false,
  project: { name: '전시 웹앱', repo: 'my-org/example', stack: 'react', note: '' },
  createdAt: '2026-11-30T00:00:00.000Z',
  screens: [
    { heading: '로그인', href: 'https://example.com/#login', items: [
      { kind: 'surface', sel: 'button.btn-kakao', text: '카카오로 시작하기', orig: '#FEE500', path: 'body/0/1' },
      { kind: 'text', sel: 'p.lead', text: '안내 문구', orig: '#D7D7D7', path: 'body/0/2' },
      { kind: 'image', sel: 'img.hero', text: '', orig: 'https://example.com/assets/hero.svg', path: 'body/0/0' }
    ] },
    { heading: '빈 화면', href: 'https://example.com/#empty', items: [] }
  ]
};

test('연한 글자 → 흰색 투명도는 실기기 맞춘 값과 같다', () => {
  assert.equal(whiteAlphaFor('#D7D7D7'), 0.84);
  assert.equal(whiteAlphaFor('#AAAAAA'), 0.67);
  assert.equal(whiteAlphaFor('nope'), null);
});

test('종류별 고치는 법에 원래 값이 들어간다', () => {
  assert.match(fixFor({ kind: 'surface', sel: 'button.cta', orig: '#E8ECFF' }), /\.is-samsung button\.cta \{ --face: #E8ECFF; \}/);
  assert.match(fixFor({ kind: 'text', sel: 'p', orig: '#D7D7D7' }), /rgba\(255, 255, 255, 0\.84\)/);
  assert.match(fixFor({ kind: 'image', sel: 'img', orig: 'https://x/y/logo.svg' }), /data-gdg="logo".*logo\.svg/);
  assert.match(fixFor({ kind: 'surface', sel: 'a', orig: 'data:image/svg+xml,…' }), /원래 배경 대표색/);
});

test('지시서 — 빈 화면은 빼고, 스택 안내와 요소가 들어간다', () => {
  const md = buildFixPrompt(report);
  assert.match(md, /1개 화면 · 모두 3개 요소/);
  assert.match(md, /### 화면 1 — 로그인/);
  assert.doesNotMatch(md, /빈 화면/);
  assert.match(md, /React \/ Next\.js: 두 파일을 `public\/`/);
  assert.match(md, /<script src="gdg\.js"><\/script>/);
  assert.match(md, /`button\.btn-kakao` “카카오로 시작하기” — 밝은 면이 눌려요 \(원래 #FEE500\)/);
});

test('런타임이 이미 있으면 붙이는 단계를 건너뛴다', () => {
  const md = buildFixPrompt({ ...report, hasRuntime: true });
  assert.match(md, /이미 붙어 있어요/);
  assert.doesNotMatch(md, /<script src="gdg\.js">/);
});

test('기계용 리포트를 다시 읽을 수 있다', () => {
  const back = parseFixReport(buildFixPrompt(report));
  assert.equal(back.gdgReport, REPORT_VERSION);
  assert.equal(back.project.stack, 'react');
  assert.equal(back.screens.length, 1);
  assert.deepEqual(back.screens[0].items.map((i) => i.kind), ['surface', 'text', 'image']);
});

test('그림자 — 밝은 빛과 어두운 막을 다르게 안내한다', () => {
  assert.match(fixFor({ kind: 'shadow', sel: 'span.glow', orig: 'rgba(153, 228, 255, 0.6) 0px 0px 10px 0px' }), /밝은 빛 그림자/);
  assert.match(fixFor({ kind: 'shadow', sel: 'div.spot', orig: 'rgba(0, 5, 23, 0.8) 0px 0px 0px 9999px' }), /data-gdg="dim"/);
});

test('자체 대응이 있는지 먼저 보라고 한다', () => {
  assert.match(buildFixPrompt(report), /자체 삼성 인터넷 대응/);
});

test('공통 요소 — 두 화면 이상에 같은 요소는 한 묶음으로', async () => {
  const { groupCommon } = await import('../fix-prompt.js');
  const icon = { kind: 'image', sel: 'img.header__icon--24', text: '', orig: 'https://x/icon-globe.svg' };
  const out = groupCommon([
    { key: 'splash', heading: '스플래시', items: [icon, { kind: 'text', sel: 'p.hint', text: '시작', orig: '#DEE9FF' }] },
    { key: 'login', heading: '로그인', items: [icon] },
    { key: 'email', heading: '이메일', items: [icon, { kind: 'surface', sel: 'button.cta', text: '다음', orig: '#D7D7D7' }] }
  ]);
  assert.equal(out[0].common, true);
  assert.deepEqual(out[0].items[0].screens, ['스플래시', '로그인', '이메일']);
  assert.deepEqual(out.slice(1).map((s) => s.key), ['splash', 'email'], '공통만 있던 로그인은 빠진다');
  const md = buildFixPrompt({ site: 'https://x/', screens: out });
  assert.match(md, /2개 화면 · 공통 요소 1개 · 모두 3개 요소/);
  assert.match(md, /### 공통 요소/);
  assert.match(md, /3개 화면\(스플래시, 로그인, 이메일\)/);
});

test('숨은 화면 위치가 지시서에 들어간다', () => {
  const md = buildFixPrompt({ site: 'https://x/', screens: [{ heading: '로그인', href: 'https://x/', where: 'section.screen[data-step="login"]', items: [{ kind: 'surface', sel: 'a', orig: '#FFFFFF' }] }] });
  assert.match(md, /위치: `section\.screen\[data-step="login"\]`/);
});

test('범위 — 어떤 길로 모은 화면인지 지시서에 적는다', async () => {
  const { scopeLine, sourceLabel } = await import('../fix-prompt.js');
  assert.equal(sourceLabel('flow:가입 흐름'), '흐름 · 가입 흐름');
  assert.equal(scopeLine([{ sources: ['manual'] }]), '직접 담은 화면');
  assert.equal(
    scopeLine([{ sources: ['scan'] }, { sources: ['flow:가입', 'manual'] }]),
    "앱이 미리 만들어 둔 모든 화면(숨은 화면까지 전체 검사) + 녹화한 흐름 '가입'을 재생하며 지나간 화면 + 직접 담은 화면"
  );
  const md = buildFixPrompt({ site: 'https://x/', screens: [{ heading: 'A', href: 'https://x/', sources: ['scan'], items: [{ kind: 'text', sel: 'p', orig: '#D7D7D7' }] }] });
  assert.match(md, /- 범위: 앱이 미리 만들어 둔 모든 화면\(숨은 화면까지 전체 검사\) — 여기 없는 화면은 검사하지 않았어요/);
  assert.deepEqual(parseFixReport(md).screens[0].sources, ['scan']);
});

test('저장소 칸 글을 GitHub owner · repo · 폴더로 읽는다', async () => {
  const { parseRepo } = await import('../fix-prompt.js');
  assert.deepEqual(parseRepo('my-org/my-app · web/'), { owner: 'my-org', repo: 'my-app', path: 'web' });
  assert.deepEqual(parseRepo('https://github.com/allone401/galaxy-dark-guard/tree/main/apps/viewer'), { owner: 'allone401', repo: 'galaxy-dark-guard', path: 'apps/viewer' });
  assert.deepEqual(parseRepo('owner/repo.git'), { owner: 'owner', repo: 'repo', path: '' });
  assert.equal(parseRepo('전시 앱'), null);
  assert.equal(parseRepo(''), null);
});

test('package.json 으로 스택을 정한다', async () => {
  const { stackFromPackage } = await import('../fix-prompt.js');
  assert.equal(stackFromPackage({ dependencies: { next: '^14.2.0', react: '18' } }).name, 'Next.js (React)');
  assert.match(stackFromPackage({ dependencies: { next: '^14.2.0' } }).why, /next 14\.2\.0/);
  assert.equal(stackFromPackage({ devDependencies: { vue: '3' } }).id, 'vue');
  assert.equal(stackFromPackage({ dependencies: { '@supabase/supabase-js': '2' } }).id, 'vanilla');
});

test('지시서에 스택과 근거가 들어간다', () => {
  const md = buildFixPrompt({ site: 'https://x/', project: { stack: 'react', stackName: 'Next.js (React)', stackSource: 'site', stackWhy: 'Next.js 흔적' }, screens: [{ heading: 'A', href: 'https://x/', items: [{ kind: 'surface', sel: 'a', orig: '#FFFFFF' }] }] });
  assert.match(md, /- 스택: Next\.js \(React\) — 사이트에서 자동으로 알아냄 · 근거: Next\.js 흔적\. 프로젝트를 보고 다르면 실제에 맞춰 주세요/);
  assert.equal(parseFixReport(md).project.stackSource, 'site');
});

test('저장소에 올리기 — 기본 브랜치에 바로 커밋하지 않고 새 브랜치 → 커밋 → PR, 막히면 커밋까지', () => {
  const t = buildFixPrompt(report);
  const step = t.slice(t.indexOf('## 5. 저장소에 올리기'), t.indexOf('<details>'));
  assert.ok(step.startsWith('## 5. 저장소에 올리기'));
  assert.match(step, /기본 브랜치\(main 등\)에 바로 커밋하지 말고/);
  assert.match(step, /`gdg\/galaxy-dark-20261130`/);
  assert.match(step, /`my-org\/example` 에 PR 을 열어요/);
  assert.match(step, /커밋까지만 하고/);
  assert.ok(t.indexOf('## 4. 확인') < t.indexOf('## 5. 저장소에 올리기'));
});

test('전 · 후 비교 그림 — 캡처 명령에 사이트 · 저장소 · 브랜치를 채우고, 그림은 커밋하지 않게', () => {
  const t = buildFixPrompt({ ...report, shots: 'node "/opt/gdg/scripts/shots.mjs"' });
  assert.match(t, /`node "\/opt\/gdg\/scripts\/shots\.mjs" --before https:\/\/example\.com\/ --serve <앱 폴더> --report <2의 파일> --upload my-org\/example --folder gdg\/galaxy-dark-20261130 --pr <PR 번호>`/);
  assert.match(t, /그림 파일은 이 브랜치에 커밋하지 않아요/);
  assert.match(buildFixPrompt(report), /<Galaxy Dark Guard 폴더>\/scripts\/shots\.mjs/);   // 경로를 모르면 자리 표시
});

test('어둡게 보기 켬 · 끔 나누기 — 색 · 그림자 규칙은 .is-samsung.is-fdark, 캔버스 교체 함정 · 끔 확인을 안내', () => {
  const t = buildFixPrompt(report);
  assert.match(t, /`is-fdark` 는 \*\*어둡게 보기가 켜졌을 때만\*\*/);
  assert.match(t, /`\.is-samsung\.is-fdark` 아래에 둬요/);
  assert.match(t, /html\.is-samsung\.is-fdark/);          // 연한 글자 토큰 덮어쓰기
  assert.match(t, /:is\(img, canvas\)/);                   // 캔버스 교체 함정
  assert.match(t, /\*\*어둡게 보기를 끈\*\* 삼성 인터넷에서도 시안과 같은지/);
  assert.match(fixFor({ kind: 'shadow', sel: '.glow', orig: 'rgba(153, 228, 255, 0.6) 0px 0px 10px' }), /\.is-samsung\.is-fdark \.glow \{ box-shadow: none; \}/);
});

test('시트 경계 — 같은 색 캔버스 면 먼저, 스크롤 판은 감싸는 요소에, 약하면 █ 고리(어둡게 보기 켬에서만)', () => {
  const t = fixFor({ kind: 'edge', sel: '.consent__panel', orig: '#141417' });
  assert.match(t, /\.is-samsung \.consent__panel \{ --face: #141417; \}/);
  assert.match(t, /감싸는/);
  assert.match(t, /\.is-samsung \.consent__panel \{ background: transparent; \}/);
  assert.match(t, /html\.is-samsung\.is-fdark \.consent__panel \{ --ring-c: rgba\(255, 255, 255, 0\.14\); \}/);
  assert.ok(t.indexOf('--face') < t.indexOf('gdg-ring'), '캔버스 면이 먼저');
});

test('시트 경계가 여러 화면에 흩어져 있으면 2단계 맨 위에 한 줄로 모은다', () => {
  const edge = (sel) => ({ kind: 'edge', sel, text: '', orig: '#141417', path: 'body/9' });
  const md = buildFixPrompt({ ...report, screens: [
    { key: 'common', common: true, heading: '공통 요소', items: [edge('div.consent__panel'), edge('div.dialog')] },
    { heading: '계정관리', href: 'https://example.com/#account', items: [edge('div.acnick__panel')] },
    { heading: '여는 버튼: 이용약관 · 개인정보처리방침', href: 'https://example.com/', items: [edge('div.docsheet__panel'), edge('div.dialog')] }
  ] });
  assert.match(md, /> 어두운 시트 · 창 4곳이 같은 문제예요 — `div\.consent__panel` · `div\.dialog` · `div\.acnick__panel` · `div\.docsheet__panel`/);
  assert.match(md, /### 화면 2 — 여는 버튼: 이용약관 · 개인정보처리방침/);
  assert.doesNotMatch(buildFixPrompt({ ...report, screens: [{ heading: 'a', items: [edge('div.dialog')] }] }), /곳이 같은 문제예요/);   // 하나면 모으지 않는다
});

test('SVG 그림 · SVG 를 옮긴 캔버스는 logo 대신 icon(마스크) · 래스터 사본 · █ 글자로 안내한다', () => {
  const svg = fixFor({ kind: 'image', sel: 'img.mark', orig: 'https://x/assets/account.svg' });
  assert.match(svg, /캔버스로 옮겨 그려도 눌려요/);
  assert.match(svg, /data-gdg="icon"/);
  assert.match(svg, /PNG · WebP 사본/);
  const png = fixFor({ kind: 'image', sel: 'img.logo', orig: 'https://x/assets/logo.webp' });
  assert.match(png, /data-gdg="logo"/);
  assert.doesNotMatch(png, /옮겨 그려도 눌려요/);
  const cv = fixFor({ kind: 'canvas-svg', sel: 'canvas.rail', orig: 'https://x/assets/rail/icon.svg' });
  assert.match(cv, /색으로 칠한 것/);
  assert.match(cv, /html\.is-samsung\.is-fdark canvas\.rail::before \{ content: "\\2588"/);
  const md = buildFixPrompt(report);
  assert.match(md, /SVG 그림을 캔버스에 옮겨 그린 것은 같이 눌려요/);
});

test('어두운 그라데이션 — 어둡게 보기 켬에서만 █ 글자 + 그라데이션 마스크로', () => {
  const t = fixFor({ kind: 'dark-gradient', sel: '.kiosk__neck', orig: 'linear-gradient(90deg, rgb(10, 15, 30), rgb(43, 56, 88))' });
  assert.match(t, /html\.is-samsung\.is-fdark \.kiosk__neck \{ background: none; \}/);
  assert.match(t, /mask-composite: intersect/);
});
