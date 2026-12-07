/* 숨은 화면까지 검사한 결과 합치기 — 대응 전 칸과 대응 후 칸을 같은 방식으로 훑은 두 결과를 한 숫자로.
   - 화면: 지금 보이는 화면 + 숨어 있는 화면(모달 · 단계 화면 등). 위험 요소가 하나라도 있던 화면만 들어온다
   - 요소: 여러 화면에 같은 요소(머리 · 버튼 등)가 있으면 한 번만 센다 — 고칠 곳 기준
   - 해결되는 요소: 대응 전에는 눌렸는데 대응 후에는 안 눌리는 것 */
import { groupCommon } from './fix-prompt.js';

const itemKey = (it) => `${it.sel}|${it.kind}|${it.orig}`;
const screenId = (s) => (s.hidden ? 'h:' + s.key : 'visible');

export function summarizeScan(beforeScreens, afterScreens) {
  const screens = new Map();
  const put = (list, side) => {
    for (const s of list || []) {
      const id = screenId(s);
      const e = screens.get(id) || { id, key: s.key, heading: s.heading || '', where: s.where || '', href: s.href || '', hidden: !!s.hidden, before: [], after: [] };
      e[side] = s.items || [];
      screens.set(id, e);
    }
  };
  put(beforeScreens, 'before');
  put(afterScreens, 'after');
  const list = [...screens.values()];
  const uniq = (side) => {
    const m = new Map();
    for (const s of list) for (const it of s[side]) if (!m.has(itemKey(it))) m.set(itemKey(it), it);
    return m;
  };
  const hasBefore = Array.isArray(beforeScreens);
  const B = hasBefore ? uniq('before') : null;
  const A = uniq('after');
  /* 목록용 — 화면별로, 여러 화면에 걸친 것은 '공통 요소'로 한 번 */
  const view = (side, keep) => groupCommon(list.map((s) => ({ key: s.id, heading: s.heading, where: s.where, hidden: s.hidden, items: s[side].filter(keep) })));
  return {
    screens: list.length,
    hidden: list.filter((s) => s.hidden).length,
    before: B ? B.size : null,
    after: A.size,
    fixed: B ? [...B.keys()].filter((k) => !A.has(k)).length : null,
    clean: hasBefore ? list.filter((s) => s.before.length && !s.after.length).length : null,
    remaining: view('after', () => true),
    beforeAll: hasBefore ? view('before', () => true) : [],
    solved: hasBefore ? view('before', (it) => !A.has(itemKey(it))) : []
  };
}
