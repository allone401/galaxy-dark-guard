/* 확인한 기기 — 판정을 기기별로 남기고, 정확도를 기기별로 나눠 본다(보정 기기 S26 FE 밖의 기기 결과를 모으려고) */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyRecords, upsertVerdict, cleanVerdict, cleanDevice, verdictKey, sanitizeForTeam } from '../records-core.js';
import { summarize } from '../accuracy.js';

const at = new Date('2026-12-07T03:00:00Z').toISOString();
const verdict = (sel, v, extra = {}) => ({ service: 'a.example', screen: '시작', screenKey: 'k', state: 'after', kind: 'image', sel, path: 'body/' + sel, label: sel, verdict: v, at, ...extra });

test('기기 이름은 한 줄 60자까지 — 태그 · 줄바꿈은 지운다', () => {
  assert.equal(cleanDevice('  Galaxy   Z Fold5 \n'), 'Galaxy Z Fold5');
  assert.equal(cleanDevice('<b>Fold</b>'), 'bFold/b');
  assert.equal(cleanDevice('x'.repeat(80)).length, 60);
  assert.equal(cleanDevice(null), '');
});

test('기기를 안 적은 판정은 열쇠가 예전과 같고 device 칸도 없다', () => {
  const v = cleanVerdict(verdict('img.globe', 'hit'));
  assert.equal(v.device, undefined);
  assert.equal(v.key, ['a.example', 'k', 'after', 'img.globe', 'image', 'body/img.globe'].join('|'));
  assert.equal(verdictKey({ ...v, device: '' }), v.key);
});

test('같은 요소라도 기기가 다르면 판정이 따로 남는다', () => {
  const r = emptyRecords();
  upsertVerdict(r, verdict('img.globe', 'false', { device: 'Galaxy S26 FE' }));
  upsertVerdict(r, verdict('img.globe', 'hit', { device: 'Galaxy Fold 5G' }));
  upsertVerdict(r, verdict('img.globe', 'hit', { device: 'Galaxy Fold 5G' }));   // 같은 기기에서 다시 누르면 바뀔 뿐
  assert.equal(r.verdicts.length, 2);
  assert.deepEqual(r.verdicts.map((v) => v.device).sort(), ['Galaxy Fold 5G', 'Galaxy S26 FE']);
});

test('정확도 — 기기별로 나누고, 기기를 안 적은 판정은 맨 끝 묶음', () => {
  const r = emptyRecords();
  upsertVerdict(r, verdict('img.globe', 'hit', { device: 'Galaxy Fold 5G' }));
  upsertVerdict(r, verdict('span.glow', 'hit', { device: 'Galaxy Fold 5G', kind: 'shadow' }));
  upsertVerdict(r, verdict('img.snitch', 'false', { device: 'Galaxy Fold 5G' }));
  upsertVerdict(r, verdict('span.hint', 'hit', { device: 'Galaxy S26 FE', kind: 'text' }));
  upsertVerdict(r, verdict('a.old', 'false'));
  const { byDevice } = summarize(r, { now: Date.parse(at) });
  assert.deepEqual(byDevice.map((d) => d.device), ['Galaxy Fold 5G', 'Galaxy S26 FE', '']);
  const fold = byDevice[0];
  assert.equal(fold.hit, 2);
  assert.equal(fold.false, 1);
  assert.equal(Math.round(fold.precision * 100), 67);
});

test('팀 기록으로 내보내도 기기 이름은 남는다(어느 기기에서 어긋났는지가 보정에 필요)', () => {
  const r = emptyRecords();
  upsertVerdict(r, verdict('img.globe', 'hit', { device: 'Galaxy Fold 5G' }));
  const team = sanitizeForTeam(r);
  assert.equal(team.verdicts[0].device, 'Galaxy Fold 5G');
  assert.notEqual(team.verdicts[0].service, 'a.example');
});
