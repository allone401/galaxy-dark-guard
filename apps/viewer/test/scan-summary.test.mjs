import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeScan } from '../scan-summary.js';

const it = (sel, kind = 'surface') => ({ sel, kind, orig: '', path: 'body/' + sel, label: sel });
const scr = (key, hidden, items, heading = key) => ({ key, heading, hidden, items });

test('숨은 화면 포함 — 같은 요소는 한 번, 대응 전 → 후, 해결되는 요소 · 깨끗해지는 화면', () => {
  const header = it('img.logo', 'image');
  const before = [
    scr('visible', false, [header, it('button.cta'), it('p.sub', 'text')], '위로 쓸어올려서'),
    scr('modal', true, [header, it('div.card')], '티켓'),
    scr('done', true, [it('div.badge')], '완료')
  ];
  const after = [
    scr('visible', false, [header, it('p.sub', 'text')], '위로 쓸어올려서'),
    scr('modal', true, [header], '티켓')
  ];
  const s = summarizeScan(before, after);
  assert.equal(s.screens, 3);
  assert.equal(s.hidden, 2);
  assert.equal(s.before, 5);          // img.logo 는 두 화면에 있어도 한 번
  assert.equal(s.after, 2);
  assert.equal(s.fixed, 3);           // button.cta · div.card · div.badge
  assert.equal(s.clean, 1);           // '완료' 화면은 대응 후 깨끗
  assert.equal(s.remaining[0].common, true);   // 두 화면에 남은 img.logo 는 공통 요소로 맨 앞
  assert.deepEqual(s.remaining[0].items.map((x) => x.sel), ['img.logo']);
  assert.deepEqual(s.solved.flatMap((g) => g.items.map((x) => x.sel)).sort(), ['button.cta', 'div.badge', 'div.card']);
});

test('대응 전 칸 결과가 없으면 후 숫자만', () => {
  const s = summarizeScan(null, [scr('visible', false, [it('a')])]);
  assert.equal(s.before, null);
  assert.equal(s.after, 1);
  assert.equal(s.fixed, null);
  assert.deepEqual(s.solved, []);
});
