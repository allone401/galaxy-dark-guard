const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sim = require('../gdg-sim.js');

const C = (s) => sim.parseColor(s);
const L = (c) => sim.lightness(c);

test('보정값이 calibration.json 과 같다', () => {
  const json = JSON.parse(fs.readFileSync(path.join(__dirname, '../calibration.json'), 'utf8'));
  for (const k of ['surface', 'text', 'line', 'shadow', 'image', 'svgCanvas', 'clipText', 'invertDarkText', 'risk', 'version']) {
    assert.deepEqual(sim.CAL[k], json[k], k);
  }
});

test('색 읽기 — hex · rgb · rgba · color(srgb)', () => {
  assert.deepEqual(C('#FEE500'), { r: 254, g: 229, b: 0, a: 1 });
  assert.deepEqual(C('#fff'), { r: 255, g: 255, b: 255, a: 1 });
  assert.deepEqual(C('rgba(255, 255, 255, 0.84)'), { r: 255, g: 255, b: 255, a: 0.84 });
  assert.deepEqual(C('rgb(1 2 3 / 50%)'), { r: 1, g: 2, b: 3, a: 0.5 });
  assert.equal(Math.round(C('color(srgb 1 0.5 0)').g), 128);
  assert.equal(C('transparent').a, 0);
});

test('OKLab 왕복', () => {
  for (const hex of ['#FEE500', '#03C75A', '#D7D7D7', '#0A1020', '#94B7D6']) {
    const c = C(hex);
    const back = sim.fromOklab(sim.toOklab(c));
    for (const k of ['r', 'g', 'b']) assert.ok(Math.abs(back[k] - c[k]) < 0.6, hex + k);
  }
});

test('흰 면은 실기기 검사값 179 근처로 눌린다', () => {
  const w = sim.mapSurface(C('#ffffff'));
  const avg = (w.r + w.g + w.b) / 3;
  assert.ok(avg > 170 && avg < 190, 'avg ' + avg);
  assert.ok(w.b > w.r, '회청색 — 파랑이 더 높다');
});

test('카카오 노랑은 올리브색으로 (밝기 · 채도가 내려간다)', () => {
  const k = sim.mapSurface(C('#FEE500'));
  assert.ok(L(k) < L(C('#FEE500')) - 0.1);
  assert.ok(k.r > k.b && k.g > k.b, '노란 기운은 남는다');
});

test('어두운 면은 그대로', () => {
  assert.equal(sim.mapSurface(C('#0A1020')), null);
  assert.equal(sim.mapSurface(C('#3A4660')), null);
});

test('글자 — 흰 글자 · 흰색+투명도는 그대로, 연한 회색은 눌린다', () => {
  assert.equal(sim.mapText(C('#ffffff')), null);
  assert.equal(sim.mapText(C('rgba(255,255,255,0.84)')), null);
  assert.ok(sim.mapText(C('#D7D7D7')));
  assert.equal(sim.mapText(C('#111111')), null, 'invertDarkText:false');
});

test('테두리 — 밝으면 누르고 어두우면 들어 올린다', () => {
  const dark = sim.mapLine(C('#000517'));
  assert.ok(L(dark) > 0.5);
  assert.ok(sim.mapLine(C('#ffffff')));
  assert.equal(sim.mapLine(C('#7A8499')), null, '중간 밝기는 그대로');
});

test('그라데이션 · 그림자 문자열 안의 색만 바뀐다', () => {
  const g = sim.mapGradient('linear-gradient(90deg, rgb(255, 255, 255) 0%, rgb(10, 16, 32) 100%)');
  assert.match(g, /^linear-gradient\(90deg, rgb\(\d+, \d+, \d+\) 0%, rgb\(10, 16, 32\) 100%\)$/);
  assert.equal(sim.mapGradient('url("a.png")'), null);
  const s = sim.mapShadow('rgba(0, 5, 23, 0.8) 0px 0px 0px 9999px');
  assert.match(s, /0px 0px 0px 9999px$/);
  assert.notEqual(s, 'rgba(0, 5, 23, 0.8) 0px 0px 0px 9999px');
  assert.equal(sim.mapShadow('none'), null);
});

test('그림 밝기 — 밝은 픽셀이 12% 넘으면 bright, 투명은 빼고 센다', () => {
  const px = (list) => Uint8ClampedArray.from(list.flat());
  assert.equal(sim.classifyPixels(px([[255, 255, 255, 255], [0, 0, 0, 255], [0, 0, 0, 255], [0, 0, 0, 255]])), 'bright');
  assert.equal(sim.classifyPixels(px(Array.from({ length: 20 }, (_, i) => (i === 0 ? [255, 255, 255, 255] : [10, 12, 20, 255])))), 'dark');
  assert.equal(sim.classifyPixels(px([[255, 220, 120, 255], [0, 0, 0, 0], [0, 0, 0, 0]])), 'bright', '투명 바탕 위 금색 로고');
  assert.equal(sim.classifyPixels(px([[0, 0, 0, 0]])), 'dark');
});

test('배경의 첫 url() — 따옴표 · 괄호가 든 data: SVG 도', () => {
  assert.equal(sim.firstUrl('url("a.png")'), 'a.png');
  assert.equal(sim.firstUrl("url(b.webp), linear-gradient(red, blue)"), 'b.webp');
  const svg = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'%3E%3Cpath d='M0 0H9Z' fill='%23D7D7D7'/%3E%3C/svg%3E")`;
  assert.match(sim.firstUrl(svg), /^data:image\/svg\+xml,.*%3C\/svg%3E$/);
  assert.equal(sim.firstUrl('url("say \\"hi\\".png")'), 'say "hi".png');
  assert.equal(sim.firstUrl('none'), null);
});

test('시트 경계 — 어두운 막 위의 어두운 판은 경계가 사라진다(폴드 동의 시트)', () => {
  const panel = C('rgb(20, 20, 23)');
  const scrim = C('rgba(10, 10, 10, 0.7)');
  assert.equal(sim.edgeLost(panel, scrim, []), true);
  /* 흰색+투명도 █ 고리(런타임 .gdg-ring)나 밝은 테두리가 있으면 경계가 남는다 */
  assert.equal(sim.edgeLost(panel, scrim, [C('rgba(255, 255, 255, 0.14)')]), false);
  assert.equal(sim.edgeLost(panel, scrim, [C('#3A3A44')]), false);
  /* 어두운 그림자는 검어진 막 위에서 도움이 안 된다 */
  assert.equal(sim.edgeLost(panel, scrim, [C('rgba(0, 0, 0, 0.5)')]), true);
  /* 판이 막보다 충분히 밝으면 · 막이 아니면 · 판이 밝으면 해당 없음 */
  assert.equal(sim.edgeLost(C('#33333B'), scrim, []), false);
  assert.equal(sim.edgeLost(panel, C('rgba(10, 10, 10, 0)'), []), false);
  assert.equal(sim.edgeLost(C('#FFFFFF'), scrim, []), false);
  assert.equal(sim.edgeLost(C('rgba(20, 20, 23, 0.5)'), scrim, []), false);
});
