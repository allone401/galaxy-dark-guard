/* 검사 기록 · 정확도 대시보드 — 홈 · 검사 기록 · 팀 모아 보기 · 설정 */
import { openRecords, openTeam, openSync } from './records.js';
import { summarize, pct, RELIABLE_VERDICTS, mergeMembers, memberSummaries, whoByService } from './accuracy.js';
import { KIND_NAMES, exportRecords, parseExport, cleanName, sanitizeForTeam, serviceLabel, isAnonService } from './records-core.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const viewerLink = (url) => './?url=' + encodeURIComponent(url);
const SOURCE = { open: '주소 열기', reload: '다시 불러오기', record: '녹화', replay: '흐름 재생' };
const TODO_TAG = { failed: '검사 실패', unverified: '실기기 대조 전', remaining: '대응 후 남음' };
const OWNER_KEY = 'gdg-owner';

let store = null;   // 내 기록
let team = null;    // 팀원 기록(관리자 컴퓨터) — 파일로 넣은 것
let sync = null;    // GitHub 로 모으기(내 컴퓨터 서버가 있을 때만)
let remote = null;  // GitHub 에서 불러온 팀원 기록
let remoteLoading = false;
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
function ownerName() {
  try { return cleanName(localStorage.getItem(OWNER_KEY) || ''); } catch (e) { return ''; }
}

/* ── 홈과 팀 모아 보기가 같이 쓰는 조각 ── */
function metricsHTML(sum) {
  const { totals, accuracy, afterFix } = sum;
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
  return cards.map((c) => `<div class="metric${c.warn ? ' is-warn' : ''}"><span class="metric__k">${c.k}</span><b class="metric__v">${c.v}</b><span class="metric__d">${esc(c.d)}</span></div>`).join('');
}
function reliabilityNote(sum) {
  const n = sum.accuracy.judged;
  return n && !sum.accuracy.reliable ? `판정이 ${RELIABLE_VERDICTS}개는 넘어야 비율을 믿을 만해요. 지금 ${n}개예요.` : '';
}
/* 최근 8주 — 왼쪽 막대는 실기기 판정(맞음 · 틀림 · 놓침), 오른쪽 막대는 검사(성공 · 실패) */
function chartHTML(weekly) {
  const max = Math.max(1, ...weekly.map((w) => Math.max(w.hit + w.false + w.miss, w.ok + w.fail)));
  const seg = (n, cls) => (n ? `<i class="${cls}" style="height:${(n / max) * 100}%" title="${n}"></i>` : '');
  return weekly.map((w) => `<div class="week">
      <div class="week__bars">
        <div class="bar" aria-label="판정 맞음 ${w.hit} · 틀림 ${w.false} · 놓침 ${w.miss}">${seg(w.miss, 'is-miss')}${seg(w.false, 'is-false')}${seg(w.hit, 'is-hit')}</div>
        <div class="bar bar--thin" aria-label="검사 성공 ${w.ok} · 실패 ${w.fail}">${seg(w.fail, 'is-fail')}${seg(w.ok, 'is-ok')}</div>
      </div>
      <span class="week__label">${short(w.start)}</span>
    </div>`).join('');
}
function kindTableHTML(byKind) {
  if (!byKind.length) return '<tbody><tr><td class="empty-cell">실기기 판정이 쌓이면 보여요</td></tr></tbody>';
  return `<thead><tr><th>종류</th><th>맞음</th><th>틀림</th><th>놓침</th><th>놓친 비율</th><th>맞힌 비율</th></tr></thead><tbody>` +
    byKind.map((k) => `<tr><td>${KIND_NAMES[k.kind] || k.kind}</td><td>${k.hit}</td><td>${k.false}</td><td>${k.miss}</td>` +
      `<td><span class="ratio${k.missRate > 0.2 ? ' is-warn' : ''}"><i style="width:${(k.missRate || 0) * 100}%"></i></span>${pct(k.missRate)}</td><td>${pct(k.precision)}</td></tr>`).join('') + '</tbody>';
}
/* 기기별 — 갤럭시 칸은 한 기기(보정 기기)에 맞춘 근사라, 다른 기기에서 '틀림'이 몰리면 그 기기 보정이 필요하다는 뜻 */
function deviceTableHTML(byDevice) {
  if (!byDevice.some((d) => d.device)) return '<tbody><tr><td class="empty-cell">\'실기기 확인\'에서 확인한 기기를 적고 판정하면 기기별로 나눠 보여요</td></tr></tbody>';
  return `<thead><tr><th>확인한 기기</th><th>맞음</th><th>틀림</th><th>놓침</th><th>맞힌 비율</th><th>놓친 비율</th></tr></thead><tbody>` +
    byDevice.map((d) => `<tr><td>${d.device ? esc(d.device) : '<span class="muted">기기 미기록</span>'}</td><td>${d.hit}</td><td>${d.false}</td><td>${d.miss}</td>` +
      `<td>${pct(d.precision)}</td><td>${pct(d.missRate)}</td></tr>`).join('') + '</tbody>';
}
/* who — 서비스마다 검사한 팀원(팀 모아 보기에서만) */
function serviceTableHTML(byService, who) {
  if (!byService.length) return '<tbody><tr><td class="empty-cell">검사하면 보여요</td></tr></tbody>';
  return `<thead><tr><th>서비스</th>${who ? '<th>검사한 팀원</th>' : ''}<th>검사</th><th>마지막 검사</th><th>눌리는 요소<br><small>대응 전 → 후</small></th><th>판정<br><small>맞음 · 틀림 · 놓침</small></th><th>놓친 비율</th></tr></thead><tbody>` +
    byService.map((s) => {
      const last = s.last && s.last.outcome === 'ok' ? `${s.last.before ?? '–'} → ${s.last.after ?? '–'}` : '–';
      const names = who ? [...(who.get(s.service) || [])] : null;
      /* 팀 공유용 별명 서비스는 주소가 없어 열 수 없다 — 이름만 */
      const svc = isAnonService(s.service) ? `<span>${esc(serviceLabel(s.service))}</span>` : `<a href="${esc(s.last ? viewerLink(s.last.url) : './')}">${esc(s.service)}</a>`;
      return `<tr><td>${svc}</td>` +
        (names ? `<td>${names.length ? esc(names.join(', ')) : '<span class="muted">–</span>'}</td>` : '') +
        `<td>${s.inspections}${s.fail ? ` <span class="bad">(실패 ${s.fail})</span>` : ''}</td>` +
        `<td>${s.lastAt ? ago(s.lastAt) : '–'}</td><td>${last}</td>` +
        `<td>${s.judged ? `${s.hit} · ${s.false} · ${s.miss}` : '<span class="muted">대조 전</span>'}</td><td>${pct(s.missRate)}</td></tr>`;
    }).join('') + '</tbody>';
}
function missesHTML(misses) {
  return misses.map((m) => `<li><span class="tag tag--miss">${KIND_NAMES[m.kind] || m.kind}</span><code>${esc(m.label || m.sel)}</code>` +
    `<span class="muted">${m.who ? esc(m.who) + ' · ' : ''}${esc(serviceLabel(m.service))}${m.screen ? ' · ' + esc(m.screen) : ''} · ${ago(m.at)}</span></li>`).join('');
}

/* ── 홈 ── */
function renderHome(sum) {
  const { totals, accuracy, todo } = sum;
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
  $('#metrics').innerHTML = metricsHTML(sum);
  $('#metrics-note').textContent = reliabilityNote(sum);
  $('#chart').innerHTML = chartHTML(sum.weekly);
  $('#by-kind').innerHTML = kindTableHTML(sum.byKind);
  $('#by-device').innerHTML = deviceTableHTML(sum.byDevice);
  $('#by-service').innerHTML = serviceTableHTML(sum.byService);
  $('#misses-block').hidden = !sum.recentMisses.length;
  $('#misses').innerHTML = missesHTML(sum.recentMisses);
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
  const path = (u) => { try { const p = new URL(u).pathname; return p === '/' ? '' : p; } catch (e) { return ''; } };
  $('#records').innerHTML = rows.length
    ? `<thead><tr><th>시각</th><th>서비스</th><th>결과</th><th>눌리는 요소<br><small>대응 전 → 후</small></th><th>판정</th><th></th></tr></thead><tbody>` +
      rows.map((x) => `<tr>
        <td class="nowrap">${fmtDate(x.at)}<br><small class="muted">${SOURCE[x.source] || ''}${x.via ? ' · ' + (x.via === 'lib' ? '라이브러리' : '프록시') : ''}</small></td>
        <td><span class="url" title="${esc(x.url)}">${esc(x.service)}<small class="muted">${esc(path(x.url))}</small></span>${x.screen ? `<br><small class="muted">${esc(x.screen)}</small>` : ''}</td>
        <td>${x.outcome === 'ok' ? '<span class="tag tag--ok">성공</span>' : `<span class="tag tag--failed">실패</span><br><small class="muted">${esc(x.reason)}</small>`}${x.scan ? `<br><small class="muted">전체 검사 화면 ${x.scan.screens} · 요소 ${x.scan.items}</small>` : ''}</td>
        <td>${x.outcome === 'ok' ? `${x.before ?? '–'} → ${x.after ?? '–'}` : '–'}</td>
        <td>${judged.get(x.id) || '<span class="muted">–</span>'}</td>
        <td><a class="open" href="${esc(viewerLink(x.url))}">다시 열기</a></td>
      </tr>`).join('') + '</tbody>'
    : '';
}

/* ── 팀 모아 보기 ── */
/* 팀원 — GitHub 에서 불러온 것 + 파일로 넣은 것 + (고르면) 나. 내가 올린 GitHub 파일은 지금 기록과 겹치니 뺀다 */
function otherMembers() {
  const myLogin = sync && sync.view.status.login ? sync.view.status.login.toLowerCase() : '';
  const fromGithub = remote ? remote.members.filter((m) => !myLogin || String(m.login || '').toLowerCase() !== myLogin) : [];
  const fromFiles = team ? team.team.members.map((m) => ({ ...m, source: 'file' })) : [];
  return [...fromGithub, ...fromFiles];
}
function teamMembers() {
  const list = otherMembers();
  const mine = store && (store.data.inspections.length || store.data.verdicts.length);
  /* 팀원 기록은 걸러서(서비스 별명) 오므로, 내 기록도 같은 방식으로 걸러야 같은 서비스가 한 줄로 묶인다 */
  if ($('#team-me').checked && mine) { const safe = sanitizeForTeam(store.data); list.unshift({ id: '__me', me: true, name: ownerName() || '내 기록', exportedAt: null, inspections: safe.inspections, verdicts: safe.verdicts }); }
  return list;
}
function renderTeam() {
  if (!team) return;
  const others = otherMembers();
  const imported = others.length;
  const repo = sync && sync.view.config.repo;
  $('#team-sub').textContent = imported
    ? `팀원 ${imported}명의 기록을 모았어요.`
    : repo ? '아직 저장소에 올라온 팀원 기록이 없어요. 팀원이 설정에서 같은 저장소를 적고 자동 올리기를 켜면 여기에 모여요.'
    : '설정에서 팀 기록 저장소(GitHub)를 정하면 팀원 기록이 자동으로 모여요. 파일로 받은 기록은 아래에 넣어도 돼요.';
  /* 어디서 불러왔나 */
  $('#team-source').hidden = !repo;
  if (repo) {
    $('#team-source-text').textContent = remoteLoading ? `GitHub ${repo}에서 불러오는 중…`
      : remote ? (() => {
        const me = sync.view.status.login ? remote.members.some((m) => String(m.login || '').toLowerCase() === sync.view.status.login.toLowerCase()) : false;
        const n = remote.members.length - (me ? 1 : 0);
        return `GitHub ${repo}에서 팀원 ${n}명${me ? ' + 나' : ''} · ${remote.fetchedAt ? ago(remote.fetchedAt) + ' 불러옴' : ''}`;
      })() : `GitHub ${repo}`;
  }
  $('#team-remote-errors').innerHTML = remote && remote.errors && remote.errors.length ? remote.errors.map((e) => `<li class="is-bad">${esc(e)}</li>`).join('') : '';
  $('#drop-title').textContent = repo ? '파일로 넣기 — 저장소를 안 쓰는 팀원' : '팀원 기록 .json 넣기';
  $('#drop').classList.toggle('drop--small', !!repo);
  const members = teamMembers();
  $('#team-members-block').hidden = !imported;
  const rows = memberSummaries(members);
  $('#team-members').innerHTML = `<thead><tr><th>이름</th><th>검사</th><th>판정<br><small>맞음 · 틀림 · 놓침</small></th><th>놓친 비율</th><th>맞힌 비율</th><th>마지막 검사</th><th>내보낸 날</th><th></th></tr></thead><tbody>` +
    rows.map((r) => `<tr${r.me ? ' class="is-me"' : ''}>
      <td><b>${esc(r.name)}</b>${r.me ? ' <span class="tag tag--me">나</span>' : r.source === 'github' ? ' <span class="tag tag--src">GitHub</span>' : ' <span class="tag tag--src">파일</span>'}</td>
      <td>${r.inspections}${r.fail ? ` <span class="bad">(실패 ${r.fail})</span>` : ''}</td>
      <td>${r.judged ? `${r.hit} · ${r.false} · ${r.miss}` : '<span class="muted">대조 전</span>'}</td>
      <td>${pct(r.missRate)}</td><td>${pct(r.precision)}</td>
      <td>${r.lastAt ? ago(r.lastAt) : '–'}</td>
      <td>${r.me ? '<span class="muted">지금</span>' : r.exportedAt ? `${ago(r.exportedAt)}${r.stale ? ' <span class="tag tag--remaining">새로 받아 오세요</span>' : ''}` : '<span class="muted">모름</span>'}</td>
      <td>${r.source === 'file' ? `<button type="button" class="rm" data-rm="${esc(r.id)}" aria-label="${esc(r.name)} 기록 빼기"><svg class="icon" aria-hidden="true"><use href="#i-close"/></svg></button>` : ''}</td>
    </tr>`).join('') + '</tbody>';
  $('#team-members').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', async () => {
    const m = team.team.members.find((x) => x.id === b.dataset.rm);
    if (!m || !(await ask(`${m.name}의 기록을 뺄까요?`, '모아 둔 사본만 지워져요. 팀원의 컴퓨터에 있는 기록은 그대로예요. 다시 넣으려면 파일을 받아 오세요.', '빼기'))) return;
    await team.remove(m.id);
    renderTeam();
  }));

  const merged = mergeMembers(members);
  const has = merged.inspections.length || merged.verdicts.length;
  $('#team-body').hidden = !has || !imported;
  if (!has || !imported) return;
  const sum = summarize(merged);
  $('#team-metrics').innerHTML = metricsHTML(sum);
  $('#team-note').textContent = reliabilityNote(sum);
  $('#team-chart').innerHTML = chartHTML(sum.weekly);
  $('#team-kind').innerHTML = kindTableHTML(sum.byKind);
  $('#team-device').innerHTML = deviceTableHTML(sum.byDevice);
  $('#team-service').innerHTML = serviceTableHTML(sum.byService, whoByService(members));
  $('#team-misses-block').hidden = !sum.recentMisses.length;
  $('#team-misses').innerHTML = missesHTML(sum.recentMisses);
}

async function importFiles(files) {
  if (!team || !files.length) return;
  const out = [];
  for (const f of files) {
    try {
      if (f.size > 32 * 1024 * 1024) throw new Error('32MB 넘는 파일이에요');
      const m = parseExport(await f.text(), f.name);
      const existed = team.team.members.some((x) => x.id === m.name.toLowerCase());
      await team.add(m);
      out.push({ ok: true, text: `${m.name} — 검사 ${m.inspections.length}개 · 판정 ${m.verdicts.length}개를 넣었어요${existed ? ' (같은 이름이라 새 파일로 바꿨어요)' : ''}` });
    } catch (e) {
      out.push({ ok: false, text: `${f.name} — ${e.message}` });
    }
  }
  $('#team-msgs').innerHTML = out.map((m) => `<li class="${m.ok ? 'is-ok' : 'is-bad'}">${esc(m.text)}</li>`).join('');
  renderTeam();
}

/* ── 설정 ── */
function syncText() {
  if (!sync) return { t: '내 컴퓨터 서버(실행 파일 · npm start)로 켰을 때만 GitHub로 모을 수 있어요.', bad: true };
  const { config: c, status: s } = sync.view;
  if (s.gh === false) return { t: 'GitHub CLI(gh)가 없어요. 터미널에서 설치(Mac: brew install gh · Windows: winget install GitHub.cli)한 뒤 gh auth login 을 해 주세요.', bad: true };
  if (!s.login) return { t: 'GitHub에 로그인되어 있지 않아요. 터미널에서 gh auth login 을 해 주세요.', bad: true };
  if (!c.repo) return { t: `GitHub @${s.login} 계정으로 로그인돼 있어요. 팀 저장소를 적어 주세요.` };
  if (s.repoError) return { t: s.repoError, bad: true };
  if (s.canPush === false) return { t: `@${s.login} 계정은 이 저장소에 올릴 수 없어요. 관리자에게 저장소 초대를 받아 주세요.`, bad: true };
  let t = `@${s.login} · ${c.repo}에 올릴 수 있어요`;
  t += c.share ? (s.lastPush ? ` · 마지막으로 올린 때 ${ago(s.lastPush)}` : ' · 검사하면 1분 안에 올라가요') : ' · 자동 올리기는 꺼져 있어요';
  if (s.lastError) return { t: `${t} · 올리기 실패: ${s.lastError}`, bad: true };
  return { t, ok: true };
}
function renderSync() {
  const el = $('#sync-status');
  const st = syncText();
  el.textContent = st.t;
  el.className = 'sync-status' + (st.bad ? ' is-bad' : st.ok ? ' is-ok' : '');
  const off = !sync;
  for (const id of ['#team-repo', '#share', '#sync-now']) $(id).disabled = off;
  $('#team-repo-form button').disabled = off;
  if (sync) {
    if (document.activeElement !== $('#team-repo')) $('#team-repo').value = sync.view.config.repo || '';
    $('#share').checked = !!sync.view.config.share;
    $('#sync-now').disabled = !sync.view.config.repo || !sync.view.status.canPush;
  }
}
async function loadRemote(force) {
  if (!sync || !sync.view.config.repo) { remote = null; renderTeam(); return; }
  remoteLoading = true;
  renderTeam();
  try { remote = await sync.remote(force); } catch (e) { remote = { members: [], errors: ['저장소를 읽지 못했어요'], fetchedAt: null }; }
  remoteLoading = false;
  renderTeam();
}
function renderSettings(data) {
  $('#store-where').textContent = store.kind === 'file' ? store.where : '이 브라우저';
  $('#store-note').textContent = store.kind === 'file'
    ? '내 컴퓨터의 파일이에요. 브라우저를 바꾸거나 캐시를 지워도 남아요.'
    : '내 컴퓨터 서버(실행 파일 · npm start)로 켜면 파일에 쌓여서, 브라우저를 바꿔도 남아요.';
  $('#store-count').textContent = `검사 ${data.inspections.length}개 · 실기기 판정 ${data.verdicts.length}개`;
}

function render() {
  const data = store.data;
  $('#where').textContent = store.kind === 'file' ? '내 컴퓨터에 저장' : '이 브라우저에 저장';
  renderHome(summarize(data));
  renderRecords(data);
  renderSettings(data);
  renderTeam();
}

/* 확인 창 — 지우기 · 빼기처럼 되돌리기 어려운 일 앞에서 */
function ask(title, text, ok) {
  const dlg = $('#confirm');
  $('#confirm-title').textContent = title;
  $('#confirm-text').textContent = text;
  $('#confirm-ok').textContent = ok;
  dlg.returnValue = '';   // Esc 로 닫으면 지난 값이 남으니 열 때마다 비운다
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener('close', () => resolve(dlg.returnValue === 'ok'), { once: true }));
}

/* ── 탭 ── */
const TABS = ['home', 'records', 'team', 'settings'];
function route() {
  const tab = TABS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'home';
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== 'view-' + tab;
  for (const a of document.querySelectorAll('.tab')) {
    if (a.dataset.tab === tab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}
window.addEventListener('hashchange', () => {
  route();
  window.scrollTo(0, 0);
  if (location.hash === '#team') loadRemote(false);           // 서버가 1분 동안은 같은 결과를 준다
  if (location.hash === '#settings' && sync) sync.refresh().then(renderSync).catch(() => {});
});

document.querySelectorAll('[data-filter]').forEach((b) => b.addEventListener('click', () => {
  filter = b.dataset.filter;
  document.querySelectorAll('[data-filter]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  renderRecords(store.data);
}));
$('#search').addEventListener('input', () => renderRecords(store.data));

/* 팀 파일 넣기 — 눌러서 고르기 · 끌어 놓기 */
$('#team-file').addEventListener('change', (e) => { importFiles([...e.target.files]); e.target.value = ''; });
const drop = $('#drop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('is-over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, () => drop.classList.remove('is-over')));
drop.addEventListener('drop', (e) => { e.preventDefault(); importFiles([...(e.dataTransfer && e.dataTransfer.files || [])]); });
$('#team-me').addEventListener('change', renderTeam);

/* 내 이름 — 내보낸 파일과 GitHub 에 올리는 기록에 실린다 */
const owner = $('#owner');
owner.value = ownerName();
let ownerTimer = 0;
owner.addEventListener('input', () => {
  try { localStorage.setItem(OWNER_KEY, cleanName(owner.value)); } catch (e) { /* 이번만 */ }
  $('#export-msg').textContent = '';
  renderTeam();
  clearTimeout(ownerTimer);
  ownerTimer = setTimeout(() => { if (sync) sync.save({ name: cleanName(owner.value) }).then(renderSync).catch(() => {}); }, 600);
});

/* 팀 기록 저장소(GitHub) */
$('#team-repo-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!sync) return;
  $('#sync-status').textContent = '확인하는 중…';
  try { await sync.save({ repo: $('#team-repo').value }); } catch (err) { renderSync(); $('#sync-status').textContent = err.message; $('#sync-status').className = 'sync-status is-bad'; return; }
  renderSync();
  loadRemote(true);
});
$('#share').addEventListener('change', async (e) => {
  if (!sync) return;
  try { await sync.save({ share: e.target.checked }); } catch (err) { /* 아래 상태 글로 */ }
  renderSync();
});
$('#sync-now').addEventListener('click', async () => {
  if (!sync) return;
  $('#sync-status').textContent = '올리는 중…';
  try { await sync.push(); } catch (err) { /* 상태 글로 */ }
  renderSync();
  loadRemote(true);
});
$('#team-refresh').addEventListener('click', () => loadRemote(true));

$('#export').addEventListener('click', () => {
  const name = ownerName();
  if (!name) {
    $('#export-msg').textContent = '내 이름을 먼저 적어 주세요. 팀 모아 보기에서 누구 기록인지 알 수 있어요.';
    owner.focus();
    return;
  }
  const body = JSON.stringify(exportRecords(sanitizeForTeam(store.data), name), null, 1);   // 팀 공유용 — 걸러서
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }));
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  a.download = `galaxy-dark-guard-${name.replace(/[\\/:*?"<>|\s]+/g, '_')}-${ymd}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  $('#export-msg').textContent = '';
});
$('#clear').addEventListener('click', async () => {
  if (!(await ask('기록을 모두 지울까요?', '검사 기록과 실기기 판정이 모두 지워져요. 되돌릴 수 없어요. 필요하면 먼저 .json 으로 내보내 두세요.', '지우기'))) return;
  await store.clear();
  render();
});

/* 뷰어에서 검사하고 돌아오면 새 기록을 다시 읽는다 */
document.addEventListener('visibilitychange', async () => {
  if (document.visibilityState === 'visible' && store) { await store.reload(); render(); }
});

route();
Promise.all([openRecords(), openTeam(), openSync()]).then(([s, t, y]) => {
  store = s; team = t; sync = y;
  if (sync && !ownerName() && sync.view.config.name) { try { localStorage.setItem(OWNER_KEY, sync.view.config.name); } catch (e) { /* 이번만 */ } owner.value = sync.view.config.name; }
  if (sync && ownerName() && !sync.view.config.name) sync.save({ name: ownerName() }).catch(() => {});
  render();
  renderSync();
  loadRemote(false);
});
