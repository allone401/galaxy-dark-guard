/* 검사 기록 · 정확도 대시보드 — 홈(지금 확인할 것 · 정확도 · 종류별 · 서비스별) · 검사 기록 · 설정 */
import { openRecords } from './records.js';
import { summarize, pct, RELIABLE_VERDICTS } from './accuracy.js';
import { KIND_NAMES } from './records-core.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const viewerLink = (url) => './?url=' + encodeURIComponent(url);
const SOURCE = { open: '주소 열기', reload: '다시 불러오기', record: '녹화', replay: '흐름 재생' };
const TODO_TAG = { failed: '검사 실패', unverified: '실기기 대조 전', remaining: '대응 후 남음' };

let store = null;
let filter = 'all';

function fmtDate(iso) {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function ago(iso) {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
  if (m < 1) return '방금';
  if (m < 60) return `${m}분 전`;
  if (m < 60 * 24) return `${Math.round(m / 60)}시간 전`;
  return `${Math.round(m / 60 / 24)}일 전`;
}
const short = (d) => `${new Date(d).getMonth() + 1}/${new Date(d).getDate()}`;

/* ── 홈 ── */
function renderHome(sum) {
  const { totals, accuracy, todo, afterFix } = sum;
  if (!totals.inspections && !accuracy.judged) {
    $('#lead').textContent = '아직 검사 기록이 없어요.';
    $('#sub').textContent = '비교 뷰어에서 주소를 넣어 검사하고, 실기기 확인에서 찾은 요소를 대조하면 여기에 쌓여요.';
  } else {
    $('#lead').innerHTML = todo.length ? `지금 확인할 것이 <mark>${todo.length}개</mark> 있어요.` : '지금 확인할 것이 없어요.';
    $('#sub').textContent = `검사 ${totals.inspections}번 · 실기기 판정 ${accuracy.judged}개가 쌓였어요.`;
  }
  const badge = $('#todo-badge');
  badge.hidden = !todo.length;
  badge.textContent = todo.length;

  $('#todo-block').hidden = !todo.length;
  $('#todo').innerHTML = todo.map((t) => `<li class="todo__item is-${t.type}">
      <span class="tag tag--${t.type}">${TODO_TAG[t.type]}</span>
      <a class="todo__svc" href="${esc(t.url ? viewerLink(t.url) : './')}">${esc(t.service)}</a>
      <span class="todo__text">${esc(t.text)}</span>
    </li>`).join('');

  const hm = accuracy.hit + accuracy.miss, hf = accuracy.hit + accuracy.false;
  const cards = [
    { k: '놓친 비율', v: pct(accuracy.missRate), warn: accuracy.missRate > 0.2,
      d: hm ? `실기기에서 눌린 ${hm}개 중 ${accuracy.miss}개를 못 찾았어요` : '실기기 판정이 아직 없어요' },
    { k: '맞힌 비율', v: pct(accuracy.precision), warn: accuracy.precision !== null && accuracy.precision < 0.8,
      d: hf ? `찾은 ${hf}개 중 ${accuracy.hit}개가 실기기에서도 눌렸어요` : '실기기 판정이 아직 없어요' },
    { k: '검사 실패율', v: pct(totals.failRate), warn: totals.failRate > 0.2,
      d: totals.inspections ? `검사 ${totals.inspections}번 중 ${totals.fail}번 열지 못했어요` : '검사 기록이 아직 없어요' },
    { k: '대응 후에도 눌림', v: afterFix.judged ? `${afterFix.pressed}개` : '–', warn: afterFix.pressed > 0,
      d: afterFix.judged ? `대응 코드가 있는 사이트에서 확인한 ${afterFix.judged}개 중` : '대응 코드가 있는 사이트를 실기기로 대조하면 보여요' }
  ];
  $('#metrics').innerHTML = cards.map((c) => `<div class="metric${c.warn ? ' is-warn' : ''}"><span class="metric__k">${c.k}</span><b class="metric__v">${c.v}</b><span class="metric__d">${esc(c.d)}</span></div>`).join('');
  $('#metrics-note').textContent = accuracy.judged && !accuracy.reliable ? `판정이 ${RELIABLE_VERDICTS}개는 넘어야 비율을 믿을 만해요. 지금 ${accuracy.judged}개예요.` : '';

  /* 최근 8주 — 왼쪽 막대는 실기기 판정(맞음 · 틀림 · 놓침), 오른쪽 막대는 검사(성공 · 실패) */
  const max = Math.max(1, ...sum.weekly.map((w) => Math.max(w.hit + w.false + w.miss, w.ok + w.fail)));
  const seg = (n, cls) => (n ? `<i class="${cls}" style="height:${(n / max) * 100}%" title="${n}"></i>` : '');
  document.querySelector('.legend').innerHTML = '<i class="is-hit"></i>맞음<i class="is-false"></i>틀림<i class="is-miss"></i>놓침<i class="is-ok"></i>검사 성공<i class="is-fail"></i>검사 실패';
  $('#chart').innerHTML = sum.weekly.map((w) => `<div class="week">
      <div class="week__bars">
        <div class="bar" aria-label="판정 맞음 ${w.hit} · 틀림 ${w.false} · 놓침 ${w.miss}">${seg(w.miss, 'is-miss')}${seg(w.false, 'is-false')}${seg(w.hit, 'is-hit')}</div>
        <div class="bar bar--thin" aria-label="검사 성공 ${w.ok} · 실패 ${w.fail}">${seg(w.fail, 'is-fail')}${seg(w.ok, 'is-ok')}</div>
      </div>
      <span class="week__label">${short(w.start)}</span>
    </div>`).join('');

  /* 종류별 */
  $('#by-kind').innerHTML = sum.byKind.length
    ? `<thead><tr><th>종류</th><th>맞음</th><th>틀림</th><th>놓침</th><th>놓친 비율</th><th>맞힌 비율</th></tr></thead><tbody>` +
      sum.byKind.map((k) => `<tr><td>${KIND_NAMES[k.kind] || k.kind}</td><td>${k.hit}</td><td>${k.false}</td><td>${k.miss}</td>` +
        `<td><span class="ratio${k.missRate > 0.2 ? ' is-warn' : ''}"><i style="width:${(k.missRate || 0) * 100}%"></i></span>${pct(k.missRate)}</td><td>${pct(k.precision)}</td></tr>`).join('') + '</tbody>'
    : '<tbody><tr><td class="empty-cell">실기기 판정이 쌓이면 보여요</td></tr></tbody>';

  /* 서비스별 */
  $('#by-service').innerHTML = sum.byService.length
    ? `<thead><tr><th>서비스</th><th>검사</th><th>마지막 검사</th><th>눌리는 요소<br><small>대응 전 → 후</small></th><th>판정<br><small>맞음 · 틀림 · 놓침</small></th><th>놓친 비율</th></tr></thead><tbody>` +
      sum.byService.map((s) => {
        const last = s.last && s.last.outcome === 'ok' ? `${s.last.before ?? '–'} → ${s.last.after ?? '–'}` : '–';
        return `<tr><td><a href="${esc(s.last ? viewerLink(s.last.url) : './')}">${esc(s.service)}</a></td>` +
          `<td>${s.inspections}${s.fail ? ` <span class="bad">(실패 ${s.fail})</span>` : ''}</td>` +
          `<td>${s.lastAt ? ago(s.lastAt) : '–'}</td><td>${last}</td>` +
          `<td>${s.judged ? `${s.hit} · ${s.false} · ${s.miss}` : '<span class="muted">대조 전</span>'}</td><td>${pct(s.missRate)}</td></tr>`;
      }).join('') + '</tbody>'
    : '<tbody><tr><td class="empty-cell">검사하면 보여요</td></tr></tbody>';

  $('#misses-block').hidden = !sum.recentMisses.length;
  $('#misses').innerHTML = sum.recentMisses.map((m) => `<li><span class="tag tag--miss">${KIND_NAMES[m.kind] || m.kind}</span><code>${esc(m.label || m.sel)}</code><span class="muted">${esc(m.service)}${m.screen ? ' · ' + esc(m.screen) : ''} · ${ago(m.at)}</span></li>`).join('');
  $('#fails-block').hidden = !sum.failReasons.length;
  $('#fails').innerHTML = sum.failReasons.map((f) => `<li><span class="count">${f.n}번</span>${esc(f.reason)}</li>`).join('');
}

/* ── 검사 기록 ── */
function renderRecords(data) {
  const q = $('#search').value.trim().toLowerCase();
  const judged = new Map();
  for (const v of data.verdicts) if (v.verdict && v.inspectionId) judged.set(v.inspectionId, (judged.get(v.inspectionId) || 0) + 1);
  const rows = data.inspections
    .filter((x) => x.outcome !== 'pending' && (filter === 'all' || x.outcome === filter) && (!q || x.url.toLowerCase().includes(q)))
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 500);
  $('#records-empty').hidden = rows.length > 0;
  $('#records').innerHTML = rows.length
    ? `<thead><tr><th>시각</th><th>서비스</th><th>결과</th><th>눌리는 요소<br><small>대응 전 → 후</small></th><th>판정</th><th></th></tr></thead><tbody>` +
      rows.map((x) => `<tr>
        <td class="nowrap">${fmtDate(x.at)}<br><small class="muted">${SOURCE[x.source] || ''}${x.via ? ' · ' + (x.via === 'lib' ? '라이브러리' : '프록시') : ''}</small></td>
        <td><span class="url" title="${esc(x.url)}">${esc(x.service)}<small class="muted">${esc(new URL(x.url).pathname === '/' ? '' : new URL(x.url).pathname)}</small></span>${x.screen ? `<br><small class="muted">${esc(x.screen)}</small>` : ''}</td>
        <td>${x.outcome === 'ok' ? '<span class="tag tag--ok">성공</span>' : `<span class="tag tag--failed">실패</span><br><small class="muted">${esc(x.reason)}</small>`}${x.scan ? `<br><small class="muted">전체 검사 화면 ${x.scan.screens} · 요소 ${x.scan.items}</small>` : ''}</td>
        <td>${x.outcome === 'ok' ? `${x.before ?? '–'} → ${x.after ?? '–'}` : '–'}</td>
        <td>${judged.get(x.id) || '<span class="muted">–</span>'}</td>
        <td><a class="open" href="${esc(viewerLink(x.url))}">다시 열기</a></td>
      </tr>`).join('') + '</tbody>'
    : '';
}

/* ── 설정 ── */
function renderSettings(data) {
  $('#store-where').textContent = store.kind === 'file' ? store.where : '이 브라우저';
  $('#store-note').textContent = store.kind === 'file'
    ? '내 컴퓨터의 파일이에요. 브라우저를 바꾸거나 캐시를 지워도 남아요.'
    : '내 컴퓨터 서버(실행 파일 · npm start)로 켜면 파일에 쌓여서, 브라우저를 바꿔도 남아요.';
  $('#store-count').textContent = `검사 ${data.inspections.length}개 · 실기기 판정 ${data.verdicts.length}개`;
}

function render() {
  const data = store.data;
  const sum = summarize(data);
  $('#where').textContent = store.kind === 'file' ? '내 컴퓨터에 저장' : '이 브라우저에 저장';
  renderHome(sum);
  renderRecords(data);
  renderSettings(data);
}

/* ── 탭 ── */
function route() {
  const tab = ['home', 'records', 'settings'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== 'view-' + tab;
  for (const a of document.querySelectorAll('.tab')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', () => { route(); window.scrollTo(0, 0); });

document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
  filter = b.dataset.filter;
  document.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderRecords(store.data);
}));
$('#search').addEventListener('input', () => renderRecords(store.data));

$('#export').addEventListener('click', () => {
  const body = JSON.stringify({ exportedAt: new Date().toISOString(), ...store.data }, null, 1);
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const d = new Date();
  a.download = `galaxy-dark-guard-records-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
});
/* 지우기 확인 — Esc 로 닫으면 returnValue 가 지난 값으로 남으니 열 때마다 비운다 */
$('#clear').addEventListener('click', () => { $('#confirm').returnValue = ''; $('#confirm').showModal(); });
$('#confirm').addEventListener('close', async () => {
  if ($('#confirm').returnValue !== 'ok') return;
  await store.clear();
  render();
});

/* 뷰어에서 검사하고 돌아오면 새 기록을 다시 읽는다 */
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && store) { await store.reload(); render(); }
});

route();
openRecords().then((s) => { store = s; render(); });
