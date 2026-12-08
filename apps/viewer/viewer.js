/* Galaxy Dark Guard 비교 뷰어 — 시안 · 아이폰 · 갤럭시(어둡게 보기 시뮬레이션) 3칸 */
import { buildFixPrompt, groupCommon, sourceLabel, parseRepo, stackFromPackage, STACKS } from './fix-prompt.js';
import { openRecords, newId, listRepos, findRepoLinks, findLocalRepos, toolInfo } from './records.js';
import { cleanVerdict, cleanDevice, KIND_NAMES, isDemoUrl, cleanUrl, serviceOf, cleanRepo, cleanFolder, findProject } from './records-core.js';
import { groupServices, isFirstRun, ago, summaryLine, STATUS, looksLike } from './services.js';
import { summarizeScan } from './scan-summary.js';

const DEVICES = [
  { key: 'orig', mode: 'orig', title: '시안', sub: '', w: 390, h: 844, pad: 0 },
  { key: 'ios', mode: 'ios', title: 'iPhone', sub: '', w: 390, h: 844, pad: 12 },
  { key: 'galaxy', mode: 'sim', title: 'Galaxy · 어둡게 보기', sub: '', w: 412, h: 915, pad: 10 }
];
const KIND = {
  surface: { t: '밝은 면이 눌려요', fix: '<code>data-gdg="face"</code> + <code>--face: 원래색</code> — 캔버스로 한 번 더 칠해요' },
  text: { t: '연한 색 글자가 눌려요', fix: '토큰으로 쓰고 <code>html.is-samsung</code>에서 흰색 + 투명도로, 정확한 색이면 <code>data-gdg="tint"</code>' },
  gradient: { t: '그라데이션이 눌려요', fix: '단색 면이면 <code>data-gdg="face"</code>, 아니면 단색 + 투명도 마스크로 바꿔요' },
  'clip-text': { t: '그림 글자가 지워져요', fix: '<code>.is-samsung</code>에서 <code>background: none; color: 단색</code>' },
  line: { t: '테두리 색이 바뀌어요', fix: '<code>.gdg-ring</code> + <code>--ring-c</code> — 글자(█)로 칠한 1px 고리' },
  shadow: { t: '그림자가 회청색이 돼요', fix: '어두운 막이면 <code>data-gdg="dim"</code> + <code>[data-gdg-hole]</code>' },
  image: { t: '밝은 그림이 눌려요', fix: 'PNG · WebP 면 <code>data-gdg="logo"</code>(캔버스로 바꿔 끼워요). SVG 는 캔버스로 옮겨도 눌려요 — 한 색이면 <code>data-gdg="icon"</code>(마스크), 여러 색이면 PNG · WebP 사본으로' },
  'image-unknown': { t: '그림 밝기를 읽지 못했어요', fix: '밝은 그림이면 눌려요. 밝다면 <code>data-gdg="logo"</code>' },
  svg: { t: 'SVG 칠이 눌려요', fix: '한 색이면 <code>&lt;img&gt;</code>로 빼서 <code>data-gdg="icon"</code>(마스크), 여러 색이면 PNG · WebP 사본 + <code>data-gdg="logo"</code>. 그라데이션 SVG 는 단색 + 투명도 마스크 사본' },
  'canvas-svg': { t: 'SVG 를 옮긴 캔버스도 눌려요', fix: '캔버스는 색으로 칠한 것만 그대로예요(흰 → 179). 한 색 모양은 <code>data-gdg="icon"</code>(마스크), 옅은 바탕은 흰색 · 연한 색 반투명 █ 글자, 여러 색 그림은 PNG · WebP 로 옮겨 그려요' },
  'dark-gradient': { t: '어두운 그라데이션 그림이 바탕에 묻혀요', fix: '어두운 CSS 칠도 더 검게 눌려요(폴드). 흰색 반투명 █ 글자에 그라데이션 마스크를 걸거나, 캔버스에 같은 그라데이션을 그려요' },
  edge: { t: '시트 · 창이 뒤 막과 구분되지 않아요', fix: '어두운 판 바탕도 더 검게 눌려요. 같은 색 캔버스 면 <code>data-gdg="face"</code> + <code>--face: 판 색</code>(스크롤되는 판이면 감싸는 요소에), 약하면 <code>.gdg-ring</code> 고리' }
};
const READY_WAIT = 3500;

const $ = (s) => document.querySelector(s);
const stage = $('#stage');
const state = {
  url: '',
  via: null,              // 'lib' | 'proxy'
  view: 'compare',        // 갤럭시 칸 — 'before'(대응 전) · 'compare'(좌우 비교, 기본) · 'after'(대응 후)
  split: 50,              // 비교 손잡이 자리(%) — 왼쪽이 대응 전, 오른쪽이 대응 후
  risk: true, kept: true, syncScroll: true, syncClick: true,
  frames: {},             // key → { key, dev, mode, el, iframe, ready, hello, risks, protected, kept }
  scan: null,             // 숨은 화면까지 검사한 결과 { url, before, after } — 다른 주소를 열거나 다시 불러오면 지운다
  scope: 'screen',        // 오른쪽 숫자의 범위 — 'screen'(지금 화면) · 'all'(숨은 화면 포함)
  scanKind: '',           // 숨은 화면 포함 목록을 한 종류만 볼 때(예: 'edge' — 시트 경계만). '' 이면 전부
  nodes: {}              // 기기 key → 틀 요소
};
/* 갤럭시 칸은 iframe 두 개 — 대응 켬(gfix)과 대응 끔(graw). 둘 다 늘 같은 흐름을 따라가고, 토글은 보이는 쪽만 바꾼다.
   그래서 흐름 중간에 대응을 켜고 꺼도 처음으로 돌아가지 않고 같은 화면에서 전후를 비교한다. */
const isGalaxy = (f) => f.key === 'gfix' || f.key === 'graw';
const activeGalaxy = () => state.frames[state.view === 'before' ? 'graw' : 'gfix'];
const twinOf = (f) => state.frames[f.key === 'gfix' ? 'graw' : 'gfix'];
const visibleFrames = () => [state.frames.orig, state.frames.ios, activeGalaxy()].filter(Boolean);

/* ── 기기 틀 ── */
function chromeFor(dev, host) {
  const top = document.createElement('div');
  const bottom = document.createElement('div');
  if (dev.key === 'ios') {
    bottom.innerHTML = `<div class="pill">${host}</div>`;
  } else if (dev.key === 'galaxy') {
    top.innerHTML = `<div class="sb"><span>9:41</span><span>5G ▮▮▮ 88%</span></div><div class="bar"><div class="addr">${host}</div><span class="moon" title="어둡게 보기 켬"></span></div>`;
    bottom.innerHTML = '<span>‹</span><span>›</span><span>⌂</span><span>❐</span><span>≡</span>';
  }
  return { top: top.innerHTML, bottom: bottom.innerHTML };
}

function build() {
  stage.innerHTML = '';
  const tpl = $('#device-tpl');
  for (const dev of DEVICES) {
    const node = tpl.content.firstElementChild.cloneNode(true);
    node.classList.add(`device--${dev.key}`);
    node.querySelector('.device__cap b').textContent = dev.title;
    node.querySelector('.device__cap span').textContent = dev.sub;
    const screen = node.querySelector('.device__screen');
    screen.style.width = dev.w + 'px';
    screen.style.height = dev.h + 'px';
    const iframe = node.querySelector('iframe');
    iframe.title = `${dev.title} 화면`;
    stage.append(node);
    state.nodes[dev.key] = node;
    const add = (key, mode, el) => {
      el.name = `gdg:${mode}`;   // 칸 안에서 페이지를 넘겨도 런타임이 모드를 기억한다
      state.frames[key] = { key, dev, mode, el: node, iframe: el, ready: false, hello: null, risks: [], protected: 0 };
    };
    if (dev.key === 'galaxy') {
      const raw = document.createElement('iframe');
      raw.title = `${dev.title} 화면 (대응 끔)`;
      iframe.title = `${dev.title} 화면 (대응 켬)`;
      iframe.after(raw);
      add('gfix', 'sim', iframe);
      add('graw', 'sim-nofix', raw);
      /* 좌우 비교 — 위 화면(대응 후)을 손잡이 자리에서 잘라 아래 화면(대응 전)이 왼쪽에 보이게 한다 */
      const cmp = document.createElement('div');
      cmp.className = 'cmp';
      cmp.hidden = true;
      cmp.innerHTML = '<span class="cmp__tag cmp__tag--l">대응 전</span><span class="cmp__tag cmp__tag--r">대응 후</span>' +
        '<div class="cmp__handle" role="slider" tabindex="0" aria-label="비교 위치 — 왼쪽 대응 전 · 오른쪽 대응 후" aria-valuemin="0" aria-valuemax="100" aria-valuenow="50">' +
        '<span class="cmp__line"></span><span class="cmp__knob"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 7 4 12l5 5M15 7l5 5-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></span></div>';
      node.querySelector('.device__view').append(cmp);
      wireCompare(cmp);
    } else add(dev.key, dev.mode, iframe);
  }
  showGalaxy();
  fit();
}

/* 갤럭시 칸 보이기 — 대응 전 · 후는 한쪽만 앞에, 비교는 둘 다 보이고 위(대응 후)를 손잡이 자리에서 자른다.
   숨은 쪽도 화면은 그대로 살아 있고 같은 흐름을 따라간다 */
function showGalaxy() {
  const fix = state.frames.gfix, raw = state.frames.graw;
  const shown = (f, on) => {
    f.iframe.classList.toggle('is-standby', !on);
    if (on) { f.iframe.removeAttribute('aria-hidden'); f.iframe.removeAttribute('tabindex'); }
    else { f.iframe.setAttribute('aria-hidden', 'true'); f.iframe.setAttribute('tabindex', '-1'); }
  };
  shown(fix, state.view !== 'before');
  shown(raw, state.view !== 'after');
  fix.iframe.style.clipPath = state.view === 'compare' ? `inset(0 0 0 ${state.split}%)` : '';
  fix.iframe.style.zIndex = state.view === 'compare' ? '2' : '';   // 비교 — 대응 후를 대응 전 위에
  const node = state.nodes.galaxy;
  const cmp = node.querySelector('.cmp');
  cmp.hidden = state.view !== 'compare';
  cmp.style.setProperty('--split', state.split + '%');
  cmp.querySelector('.cmp__handle').setAttribute('aria-valuenow', String(Math.round(state.split)));
}

/* 비교 손잡이 — 끌거나(포인터 캡처) 방향키로 옮긴다 */
function wireCompare(cmp) {
  const handle = cmp.querySelector('.cmp__handle');
  const view = cmp.parentElement;
  const move = (clientX) => {
    const r = view.getBoundingClientRect();
    state.split = Math.min(100, Math.max(0, ((clientX - r.left) / r.width) * 100));
    showGalaxy();
  };
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    cmp.classList.add('is-dragging');
    move(e.clientX);
  });
  handle.addEventListener('pointermove', (e) => { if (handle.hasPointerCapture(e.pointerId)) move(e.clientX); });
  const end = (e) => { if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId); cmp.classList.remove('is-dragging'); };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  handle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 20 : 5;
    if (e.key === 'ArrowLeft') state.split = Math.max(0, state.split - step);
    else if (e.key === 'ArrowRight') state.split = Math.min(100, state.split + step);
    else if (e.key === 'Home') state.split = 0;
    else if (e.key === 'End') state.split = 100;
    else return;
    e.preventDefault();
    showGalaxy();
  });
}

function fit() {
  const dockH = document.body.classList.contains('is-landing') ? 0 : ($('#dock').offsetHeight || 0) + 24;
  const H = stage.clientHeight - 48 - 64 - dockH;   // 위아래 여백 · 이름표 · 아래 배지 · 떠 있는 막대
  const W = stage.clientWidth - 64 - 32 * (DEVICES.length - 1);
  const totalW = DEVICES.reduce((s, d) => s + d.w + d.pad * 2, 0);
  const maxH = Math.max(...DEVICES.map((d) => d.h + d.pad * 2));
  const narrow = window.innerWidth <= 1100;
  let k = Math.min(1, H / maxH, W / totalW);
  if (window.innerWidth <= 760) {
    /* 휴대폰 — 기기 하나가 화면 폭에 맞게. 옆으로 넘기면 다음 기기에 딱 맞춰 선다(scroll-snap) */
    const maxW = Math.max(...DEVICES.map((d) => d.w + d.pad * 2));
    k = Math.min(0.9, (stage.clientWidth - 48) / maxW);
  } else if (narrow) {
    /* 좁은 창 — 세 칸이 가로폭에 들어오게 줄인다(너무 작아지면 가로로 밀어 본다) */
    k = Math.min(0.62, (stage.clientWidth - 32 - 32 * (DEVICES.length - 1)) / totalW);
    k = Math.max(0.3, k);
  } else k = Math.max(0.36, k);
  for (const dev of DEVICES) {
    const el = state.nodes[dev.key];
    const fitBox = el.querySelector('.device__fit');
    const body = el.querySelector('.device__body');
    fitBox.style.width = (dev.w + dev.pad * 2) * k + 'px';
    fitBox.style.height = (dev.h + dev.pad * 2) * k + 'px';
    body.style.transform = `scale(${k})`;
  }
}

/* ── 불러오기 ── */
const LOCAL_HOST = /^(localhost(?=[:/]|$)|[^/:]+\.localhost(?=[:/]|$)|127\.|0\.0\.0\.0|\[::1\]|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i;
function normalize(raw) {
  raw = raw.trim();
  if (!raw) return location.origin + '/demo/';
  if (raw.startsWith('/')) return location.origin + raw;
  /* 개발 중인 화면(localhost · 사내 주소)은 보통 http 라 그쪽으로, 나머지는 https 로 붙인다 */
  if (!/^https?:\/\//i.test(raw)) raw = (LOCAL_HOST.test(raw) ? 'http://' : 'https://') + raw;
  return new URL(raw).href;
}
function libSrc(url, mode) {
  const u = new URL(url);
  u.searchParams.set('gdg', mode);
  return u.href;
}
function proxySrc(url, mode) {
  return `/api/proxy?mode=${encodeURIComponent(mode)}&url=${encodeURIComponent(url)}`;
}

/* 칸을 열 때마다 iframe 을 새로 만들어 끼운다. 같은 주소는 다시 열리지 않고, 막힌 주소(X-Frame-Options 등)를
   한 번 시도한 iframe 은 일부 브라우저에서 다음 주소도 열지 않았다(앱 내장 브라우저에서 흰 화면) */
function navigate(f, src) {
  const old = f.iframe;
  const fresh = document.createElement('iframe');
  fresh.title = old.title;
  fresh.name = old.name;
  fresh.className = old.className;
  for (const a of ['aria-hidden', 'tabindex']) if (old.hasAttribute(a)) fresh.setAttribute(a, old.getAttribute(a));
  fresh.setAttribute('loading', 'eager');
  fresh.src = src;
  old.replaceWith(fresh);
  f.iframe = fresh;
}

let loadSeq = 0;
/* source — open(주소 넣기) · reload(다시 불러오기) · record(녹화 시작) · replay(재생) · continue(라이브러리가 없어 프록시로 다시 여는 같은 검사) */
function load(url, via, source = 'open') {
  const seq = ++loadSeq;
  startInspection(url, via, source);
  /* 숨은 화면 검사 결과는 그 주소 · 그때 화면 기준 — 다시 열면 지운다(라이브러리가 없어 프록시로 다시 여는 것만 같은 검사) */
  if (source !== 'continue' || url !== state.url) { state.scan = null; state.scope = 'screen'; state.scanKind = ''; }
  state.url = url;
  state.via = via || null;
  const host = new URL(url).host;
  for (const f of Object.values(state.frames)) {
    const mode = f.mode;
    f.ready = false; f.hello = null; f.risks = []; f.protected = 0; f.kept = []; f.screen = null; f.gotRisks = false; f.error = null;
    f.iframe.name = `gdg:${mode}`;
    const c = chromeFor(f.dev, host);
    f.el.querySelector('.chrome--top').innerHTML = c.top;
    f.el.querySelector('.chrome--bottom').innerHTML = c.bottom;
    f.el.querySelector('.device__badge').textContent = '';
    /* 프록시 칸의 격리는 응답 헤더(Content-Security-Policy: sandbox)가 맡는다. iframe sandbox 속성은 쓰지 않는다 —
       일부 브라우저 환경(앱 내장 브라우저 등)이 sandbox 속성이 붙은 칸의 문서 요청을 막아 흰 화면이 됐다. */
    navigate(f, state.via === 'proxy' ? proxySrc(url, mode) : libSrc(url, mode));
  }
  showGalaxy();   // 새 iframe 에 보이기 · 자르기를 다시 건다
  basket = loadBasket(url);
  if (!rec && !play) flows = loadFlows(url);
  renderRisks();
  renderBasket();
  renderFlows();
  setStatus('불러오는 중…');
  const q = new URLSearchParams(location.search);
  q.set('url', url);
  history.replaceState(null, '', '?' + q.toString());

  if (!state.via) {
    /* 라이브러리가 붙어 있으면 gdg:ready 가 온다. 안 오면 프록시로 다시 연다 */
    setTimeout(() => {
      if (seq !== loadSeq) return;
      const any = Object.values(state.frames).some((f) => f.ready);
      if (any) { state.via = 'lib'; setStatus(); }
      else load(url, 'proxy', 'continue');
    }, READY_WAIT);
  } else {
    setTimeout(() => { if (seq === loadSeq) setStatus(); }, READY_WAIT);
  }
}

function setStatus(text) {
  const el = $('#status');
  if (text) { el.innerHTML = `<span class="dot busy"></span>${text}`; return; }
  const ok = visibleFrames().filter((f) => f.ready).length;
  if (state.via === 'lib') { el.innerHTML = `<span class="dot on"></span>${ok}/3`; el.title = '라이브러리 연동으로 열었어요'; }
  else if (state.via === 'proxy') { el.innerHTML = `<span class="dot proxy"></span>${ok}/3`; el.title = '라이브러리가 없어 프록시로 열었어요'; }
  else { el.innerHTML = '<span class="dot"></span>'; el.title = ''; }
}

/* ── 칸과 대화 ── */
function post(f, msg) {
  if (f.iframe.contentWindow) f.iframe.contentWindow.postMessage(msg, '*');   // 명령에는 요소 주소만 싣는다
}
/* all: 다른 칸 모두에게(동기화 켬). 아니면 갤럭시 두 칸끼리만 — 숨은 쪽이 보이는 쪽과 늘 같은 화면에 있어야 한다 */
function relay(from, d, all) {
  const msg = JSON.parse(JSON.stringify(d));   // 받은 그대로 — 요소 주소 · 지문 · 좌표 비율
  const to = all ? Object.values(state.frames).filter((o) => o !== from) : isGalaxy(from) ? [twinOf(from)] : [];
  for (const o of to) post(o, msg);
}
function frameOf(source) {
  return Object.values(state.frames).find((f) => f.iframe.contentWindow === source);
}
window.addEventListener('message', (e) => {
  const f = frameOf(e.source);
  const d = e.data;
  if (!f || !d || typeof d.type !== 'string') return;
  switch (d.type) {
    case 'gdg:ready':
      f.ready = true;
      post(f, { type: 'gdg:hello' });
      if (isGalaxy(f)) { post(f, { type: 'gdg:risk', show: state.risk }); renderRisks(); }
      setStatus();
      checkInspection();
      break;
    case 'gdg:error':   // 프록시가 칸을 열지 못했다 — 검사 실패 이유
      f.error = String(d.message || '칸을 열지 못했어요').slice(0, 200);
      checkInspection();
      break;
    case 'gdg:picked':
      if (isGalaxy(f)) picked(d.item);
      break;
    case 'gdg:hello':
      f.hello = d;
      if (isGalaxy(f)) post(f, { type: 'gdg:risk', show: state.risk });
      break;
    case 'gdg:scroll':
      if (rec && rec.armed) record(d);
      relay(f, d, state.syncScroll);
      break;
    /* 한 칸에서 한 조작 — 다른 두 칸이 같은 흐름으로 따라간다 */
    case 'gdg:click':
    case 'gdg:pointer':
    case 'gdg:wheel':
    case 'gdg:input':
    case 'gdg:key':
    case 'gdg:submit':
      if (rec && rec.armed) record(d);
      relay(f, d, state.syncClick);
      break;
    case 'gdg:fullscan':
      if (isGalaxy(f) && scanWait && d.id === scanWait.id) scanWait.got(f.key, d);
      break;
    case 'gdg:risks':
      if (!isGalaxy(f)) break;
      f.risks = Array.isArray(d.items) ? d.items : [];
      f.protected = d.protected || 0;
      f.kept = Array.isArray(d.kept) ? d.kept : [];
      if (d.screen && typeof d.screen === 'object') f.screen = d.screen;
      if (typeof d.fix === 'boolean') f.hasFix = d.fix;
      if (d.stack && typeof d.stack === 'object') f.stack = d.stack;
      f.gotRisks = true;
      renderRisks();
      renderBasket();
      checkInspection();
      refreshInspection();
      break;
  }
});

/* ── 위험 목록 ── */
function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
const KEPT = {
  face: { t: '캔버스 면으로 지켰어요', d: '밝은 면 밑에 캔버스를 깔아 원래 색으로 칠했어요' },
  logo: { t: '캔버스 그림으로 바꿨어요', d: '그림을 같은 모양의 캔버스로 바꿔 끼웠어요' },
  text: { t: '캔버스 글자로 그렸어요', d: '연한 색 글자를 캔버스에 그리고 원래 글자는 투명하게 뒀어요' },
  dim: { t: '캔버스 막으로 그렸어요', d: '어두운 막을 캔버스에 그리고 구멍 자리만 지웠어요' }
};

/* 대응으로 바뀐 곳 — 대응 후 칸의 캔버스 가운데, 대응 전 칸에는 없는 것(앱이 원래 쓰던 캔버스는 양쪽에 다 있다) */
function keptDiff() {
  const fix = state.frames.gfix, raw = state.frames.graw;
  if (!fix || !fix.ready) return [];
  const before = new Set((raw && raw.kept || []).map((k) => k.path + '|' + k.kind));
  /* 전 · 후 캡처(scripts/shots.mjs)에서는 '지금 배포본이 이미 지키던 것'도 뺀다 — 초록 = 이번 PR 로 새로 지킨 것 */
  const base = state.keptBaseline || new Set();
  return (fix.kept || []).filter((k) => !before.has(k.path + '|' + k.kind) && !base.has(k.path + '|' + k.kind));
}
/* 전 · 후 캡처용 손잡이 — ?shots=1 로 열었을 때만. 대응 후 칸이 지키는 요소 목록을 읽고, 비교 기준을 정한다 */
if (new URLSearchParams(location.search).has('shots')) {
  window.gdgShots = {
    kept: () => ((state.frames.gfix && state.frames.gfix.kept) || []).map((k) => k.path + '|' + k.kind),
    risks: () => ((state.frames.gfix && state.frames.gfix.risks) || []).filter((r) => r.visible !== false).map((r) => r.path),
    setBaseline: (keys, riskPaths) => { state.keptBaseline = new Set(keys || []); state.solvedFrom = riskPaths ? new Set(riskPaths) : null; renderRisks(); }
  };
}

let keptTimer = 0;
function postKept(diff) {
  clearTimeout(keptTimer);
  keptTimer = setTimeout(() => {
    const show = state.kept && state.view !== 'before';
    const paths = diff.map((k) => ({ path: k.path, kind: k.kind }));
    /* 전 · 후 캡처 — 지금 배포본에서 눌리던 요소가 이 PR 에서 안 눌리면(색만 바꾼 대응 등) 그것도 초록으로 */
    if (state.solvedFrom) {
      const now = new Set(((state.frames.gfix && state.frames.gfix.risks) || []).filter((r) => r.visible !== false).map((r) => r.path));
      const have = new Set(paths.map((p) => p.path));
      for (const p of state.solvedFrom) if (!now.has(p) && !have.has(p)) paths.push({ path: p, kind: 'solved' });
    }
    post(state.frames.gfix, { type: 'gdg:kept', show, paths });
    post(state.frames.graw, { type: 'gdg:kept', show: false, paths: [] });
  }, 120);
}

function renderRisks() {
  const fix = state.frames.gfix, raw = state.frames.graw;
  const g = activeGalaxy();
  const list = (g ? g.risks : []).filter((r) => r.visible !== false);
  const n = list.length;
  const nBefore = raw ? (raw.risks || []).filter((r) => r.visible !== false).length : 0;
  const diff = state.view === 'before' ? [] : keptDiff();
  const ready = g && g.ready;
  const bothReady = fix && fix.ready && raw && raw.ready;

  const count = $('#risk-count');
  count.textContent = n;
  count.classList.toggle('hot', n > 0);
  $('#kept-count').textContent = diff.length;

  /* 요약 — 숫자의 범위는 "지금 갤럭시 칸에 보이는 한 화면"이다. 그 사실을 화면 이름과 함께 먼저 밝힌다.
     서비스 전체 · 흐름 단위는 수정 목록(전체 검사 · 흐름 재생)에서 모은다 */
  const sc = (g && g.screen) || (fix && fix.screen) || null;
  /* 대응 후 칸에 삼성 표시(is-samsung)가 없으면 사이트에 대응 코드가 아직 없다 — 전후가 같은 이유 */
  const noFix = state.view !== 'before' && fix && fix.ready && fix.hasFix === false && n > 0;
  let riskCell;
  if (state.view === 'compare') {
    riskCell = `<div class="stat stat--risk${n ? '' : ' is-zero'}"><b>${bothReady ? `${nBefore}<i>→</i>${n}` : '–'}</b><span>눌리는 요소 · 대응 전 → 후</span></div>`;
  } else {
    riskCell = `<div class="stat stat--risk${n ? '' : ' is-zero'}"><b>${ready ? n : '–'}</b><span>${state.view === 'after' ? '대응 후에도 눌리는 요소' : '대응 전 · 눌리는 요소'}</span></div>`;
  }
  const keptCell = `<div class="stat stat--safe"><b>${state.view === 'before' ? '–' : (fix && fix.ready ? diff.length : '–')}</b><span>${state.view === 'before' ? '대응 코드가 꺼져 있어요' : '대응으로 지킨 요소'}</span></div>`;
  const scope = `<div class="scope">
      <span class="scope__tag">지금 화면</span>
      <b class="scope__name" title="${esc(sc ? [sc.where, sc.href].filter(Boolean).join(' · ') : '')}">${esc(sc ? sc.heading : '여는 중…')}</b>
    </div>`;
  const note = noFix
    ? `<p class="stats__note is-warn">아직 갤럭시 대응 코드가 없는 사이트예요. 대응 전 · 후가 같아요.</p>`
    : '';
  $('#summary').innerHTML = state.url ? scope + riskCell + keptCell + note : '';
  const hasScan = Boolean(state.url && state.scan && state.scan.url === state.url);
  if (hasScan && state.scope !== 'all') $('#summary .scope__tag').outerHTML = scopeSwitch(summarizeScan(state.scan.before, state.scan.after).screens, false);

  const empty = $('#risk-empty');
  empty.hidden = n > 0;
  const allClear = !n && ready && state.view !== 'before' && diff.length;
  empty.classList.toggle('is-ok', !!allClear);
  empty.textContent = allClear ? '눌리는 요소가 없어요' : ready && !n ? '눌리는 요소가 없어요' : '여는 중…';

  const node = state.nodes.galaxy;
  if (node) {
    const badge = node.querySelector('.device__badge');
    const kept = diff.length;
    badge.textContent = !state.url || !ready ? ''
      : state.view === 'compare' ? (bothReady ? `위험 ${nBefore} → ${n}` : '')
      : n ? `위험 ${n}` : '위험 없음';
    badge.title = state.url && ready ? `이 화면 기준 · 지킨 요소 ${kept}` : '';
    badge.classList.toggle('is-risk', n > 0);
    badge.classList.toggle('is-ok', !n && !!ready);
  }

  $('#risk-filter').hidden = true;   // 종류별로 보기는 숨은 화면 포함 목록에서만(아래 renderScanScope)
  $('#risks').innerHTML = list.map((r, i) => {
    const k = KIND[r.kind] || { t: r.kind, fix: '' };
    return `<li><button type="button" class="risk" data-i="${i}"><span class="risk__kind${/^image|svg/.test(r.kind) ? ' is-image' : ''}">${k.t}</span><span class="risk__label">${esc(r.label)}</span><span class="risk__fix">${k.fix}</span></button></li>`;
  }).join('');
  $('#risks').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    const r = list[+b.dataset.i];
    for (const f of Object.values(state.frames)) post(f, { type: 'gdg:focus', path: r.path });
  }));

  /* 지킨 요소 목록 */
  $('#kept').innerHTML = diff.map((k, i) => {
    const m = KEPT[k.kind] || KEPT.face;
    return `<li><button type="button" class="risk risk--kept" data-i="${i}"><span class="risk__kind is-kept">${m.t}</span><span class="risk__label">${esc(k.label)}</span><span class="risk__fix">${m.d}</span></button></li>`;
  }).join('');
  $('#kept').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    const k = diff[+b.dataset.i];
    for (const f of Object.values(state.frames)) post(f, { type: 'gdg:focus', path: k.path });
  }));
  const keptEmpty = $('#kept-empty');
  keptEmpty.hidden = diff.length > 0;
  keptEmpty.textContent = state.view === 'before' ? '대응 전에는 없어요' : fix && fix.ready ? '바뀐 요소가 없어요' : '여는 중…';

  /* 숨은 화면 포함이면 숫자 · 목록만 바꾼다 — 기기 칸의 배지 · 지킨 표시는 지금 화면 그대로 */
  if (hasScan && state.scope === 'all') renderScanScope();
  finishRisks(diff);
}
function finishRisks(diff) {
  postKept(diff);
  renderJudge();
}

/* ── 숨은 화면 포함 — 숨은 화면까지 검사한 결과로 숫자 · 목록을 바꾼다(배지 · 기기 칸의 표시는 지금 화면 그대로) ── */
function scopeSwitch(n, all) {
  return `<span class="scope-switch" role="group" aria-label="숫자 범위">
      <button type="button" data-scope="screen" aria-pressed="${!all}">지금 화면</button>
      <button type="button" data-scope="all" aria-pressed="${all}">숨은 화면 포함 · ${n}</button>
    </span>`;
}
function scanGroupsHtml(groups, solved) {
  return groups.map((g) => `<li class="rgroup">
      <p class="rgroup__head"><b>${esc(g.common ? '공통 요소' : g.heading || '이름 없는 화면')}</b><span>${g.common ? '여러 화면에 반복' : g.hidden ? '숨은 화면' : '지금 화면'} · ${g.items.length}</span></p>
      <ol class="risks">${g.items.map((it) => {
        const k = KIND[it.kind] || { t: it.kind, fix: '' };
        return `<li><button type="button" class="risk${solved ? ' risk--kept' : ''}" data-path="${esc(it.path || '')}"><span class="risk__kind${solved ? ' is-kept' : /^image|svg/.test(it.kind) ? ' is-image' : ''}">${solved ? '대응으로 해결돼요' : k.t}</span><span class="risk__label">${esc(it.label || it.sel)}</span><span class="risk__fix">${solved ? `대응 전: ${k.t}` : k.fix}</span></button></li>`;
      }).join('')}</ol>
    </li>`).join('');
}
function renderScanScope() {
  const s = summarizeScan(state.scan.before, state.scan.after);
  const view = state.view;
  const riskN = view === 'before' ? s.before : s.after;
  const riskCell = view === 'compare'
    ? `<div class="stat stat--risk${s.after ? '' : ' is-zero'}"><b>${s.before ?? '–'}<i>→</i>${s.after}</b><span>눌리는 요소 · 대응 전 → 후</span></div>`
    : `<div class="stat stat--risk${riskN ? '' : ' is-zero'}"><b>${riskN ?? '–'}</b><span>${view === 'after' ? '대응 후에도 눌리는 요소' : '대응 전 · 눌리는 요소'}</span></div>`;
  const keptCell = `<div class="stat stat--safe"><b>${view === 'before' ? '–' : s.fixed ?? '–'}</b><span>${view === 'before' ? '대응 코드가 꺼져 있어요' : '대응으로 해결되는 요소'}</span></div>`;
  const where = `위험이 있던 화면 ${s.screens}개${s.hidden ? ` · 숨은 화면 ${s.hidden}` : ''}`;
  const note = `<p class="stats__note">같은 요소가 여러 화면에 있으면 한 번만 셌어요.${s.clean ? ` 대응 후 깨끗해지는 화면 ${s.clean}개.` : ''} 숨은 화면은 열지 않고 페이지 안에 있는 그대로 봐서, 실제로 열었을 때와 다를 수 있어요.</p>`;
  $('#summary').innerHTML = `<div class="scope">${scopeSwitch(s.screens, true)}<b class="scope__name">${esc(where)}</b></div>` + riskCell + keptCell + note;

  const groups = view === 'before' ? s.beforeAll : s.remaining;
  const count = $('#risk-count');
  count.textContent = riskN ?? 0;
  count.classList.toggle('hot', (riskN || 0) > 0);
  /* 종류별로 보기 — 같은 방식으로 고치는 것(시트 경계 등)을 화면을 넘나들지 않고 한 번에 */
  /* 위 숫자와 같게 센다 — 같은 요소(선택자 · 종류 · 원래 값)는 한 번 */
  const kinds = new Map(), counted = new Set();
  for (const g of groups) for (const it of g.items) {
    const key = `${it.sel}|${it.kind}|${it.orig}`;
    if (counted.has(key)) continue;
    counted.add(key);
    kinds.set(it.kind, (kinds.get(it.kind) || 0) + 1);
  }
  if (state.scanKind && !kinds.has(state.scanKind)) state.scanKind = '';
  const filter = $('#risk-filter');
  filter.hidden = kinds.size < 2;
  const chip = (k, name, n) => `<button type="button" data-kind="${esc(k)}" aria-pressed="${state.scanKind === k}">${esc(name)}<i>${n}</i></button>`;
  filter.innerHTML = filter.hidden ? '' : chip('', '전체', [...kinds.values()].reduce((a, n) => a + n, 0)) +
    [...kinds].sort((a, b) => b[1] - a[1]).map(([k, n]) => chip(k, KIND_NAMES[k] || k, n)).join('');
  const shown = state.scanKind
    ? groups.map((g) => ({ ...g, items: g.items.filter((it) => it.kind === state.scanKind) })).filter((g) => g.items.length)
    : groups;
  $('#risks').innerHTML = scanGroupsHtml(shown, false);
  $('#risk-empty').hidden = (riskN || 0) > 0;
  $('#risk-empty').classList.toggle('is-ok', !riskN);
  $('#risk-empty').textContent = '숨은 화면까지 눌리는 요소가 없어요';

  const solved = view === 'before' ? [] : s.solved;
  $('#kept-count').textContent = view === 'before' ? 0 : s.fixed || 0;
  $('#kept').innerHTML = scanGroupsHtml(solved, true);
  $('#kept-empty').hidden = solved.length > 0;
  $('#kept-empty').textContent = view === 'before' ? '대응 전에는 없어요' : s.fixed === null ? '대응 전 칸 결과가 없어 비교하지 못했어요' : '대응으로 해결되는 요소가 없어요';

  for (const id of ['#risks', '#kept']) $(id).querySelectorAll('[data-path]').forEach((b) => b.addEventListener('click', () => {
    for (const f of Object.values(state.frames)) post(f, { type: 'gdg:focus', path: b.dataset.path });
  }));
}
$('#summary').addEventListener('click', (e) => {
  const b = e.target.closest('[data-scope]');
  if (!b) return;
  state.scope = b.dataset.scope;
  renderRisks();
});
$('#risk-filter').addEventListener('click', (e) => {
  const b = e.target.closest('[data-kind]');
  if (!b) return;
  state.scanKind = b.dataset.kind;
  renderRisks();
});

/* ── 검사 기록 — 주소를 열 때마다 하나. 3칸이 다 열리고 갤럭시 두 칸의 시뮬레이터가 결과를 내면 성공 ──
   기록은 내 컴퓨터 서버로 켰으면 ~/.galaxy-dark-guard 파일에, 아니면 이 브라우저에 둔다(records.js) */
let records = null;
let insp = null;
let inspTimer = 0, inspSettle = 0;
const INSPECT_LIMIT = 20000;   // 라이브러리 확인(3.5초) + 프록시 응답(최대 10초) + 시뮬레이터 여유
const FRAME_NAMES = { orig: '시안', ios: 'iPhone', gfix: 'Galaxy(대응 후)', graw: 'Galaxy(대응 전)' };
const recordsReady = openRecords().then((r) => { records = r; saveInspection(); renderJudge(); return r; });

function startInspection(url, via, source) {
  clearTimeout(inspTimer); clearTimeout(inspSettle); inspSettle = 0;
  if (picking) setPicking(false);
  /* 라이브러리가 없어 프록시로 다시 여는 건 같은 검사다 */
  if (isDemoUrl(url)) { insp = null; return; }   // 내장 데모는 목업 — 기록하지 않는다
  if (source !== 'continue' || !insp || insp.outcome !== 'pending') {
    insp = { id: newId(), at: new Date().toISOString(), url, source: source === 'continue' ? 'open' : source, outcome: 'pending', reason: '' };
  }
  const seq = loadSeq;
  inspTimer = setTimeout(() => { if (seq === loadSeq) finishInspection('fail', timeoutReason()); }, via ? 15000 : INSPECT_LIMIT);
}
function timeoutReason() {
  const fr = state.frames;
  const closed = Object.keys(FRAME_NAMES).filter((k) => fr[k] && !fr[k].ready);
  if (closed.length) return `${closed.map((k) => FRAME_NAMES[k]).join(' · ')} 칸이 시간 안에 열리지 않았어요`;
  return '시뮬레이터가 검사 결과를 보내지 않았어요';
}
function checkInspection() {
  if (!insp || insp.outcome !== 'pending') return;
  const fr = state.frames;
  const err = Object.values(fr).find((f) => f.error);
  if (err) { finishInspection('fail', err.error); return; }
  const open = Object.keys(FRAME_NAMES).every((k) => fr[k] && fr[k].ready);
  /* 늦게 뜨는 그림까지 한 번 더 세고 마감한다 */
  if (open && fr.gfix.gotRisks && fr.graw.gotRisks && !inspSettle) inspSettle = setTimeout(() => finishInspection('ok'), 1500);
}
function finishInspection(outcome, reason = '') {
  if (!insp || insp.outcome !== 'pending') return;
  clearTimeout(inspTimer); clearTimeout(inspSettle); inspSettle = 0;
  const fix = state.frames.gfix, raw = state.frames.graw;
  const count = (f) => (f && f.gotRisks ? (f.risks || []).filter((r) => r.visible !== false).length : null);
  Object.assign(insp, {
    outcome, reason, doneAt: Date.now(),
    via: state.via || 'lib',
    before: count(raw),
    after: count(fix),
    kept: fix && fix.gotRisks ? keptDiff().length : null,
    hasFix: fix && typeof fix.hasFix === 'boolean' ? fix.hasFix : null,
    screen: (fix && fix.screen && fix.screen.heading) || ''
  });
  saveInspection();
}
function saveInspection() {
  if (records && insp && insp.outcome !== 'pending') records.putInspection({ ...insp });
}
/* 마감 뒤 10초 안에 칸이 다시 재서 숫자가 바뀌면(늦게 뜬 그림 · 늦게 온 화면 크기) 기록도 고친다 */
function refreshInspection() {
  if (!insp || insp.outcome !== 'ok' || Date.now() - (insp.doneAt || 0) > 10000) return;
  const fix = state.frames.gfix, raw = state.frames.graw;
  const count = (f) => (f && f.gotRisks ? (f.risks || []).filter((r) => r.visible !== false).length : null);
  const before = count(raw), after = count(fix);
  const screen = (fix && fix.screen && fix.screen.heading) || insp.screen;
  if (before === insp.before && after === insp.after && screen === insp.screen) return;
  Object.assign(insp, { before, after, screen, kept: fix && fix.gotRisks ? keptDiff().length : insp.kept });
  saveInspection();
}

/* ── 실기기와 대조 — 도구가 찾은 요소가 실기기에서도 눌렸나(맞음 · 틀림), 못 찾은 곳은 놓침으로 ──
   실기기와 같은 상태의 갤럭시 칸과 비교한다: 사이트에 대응 코드가 있으면 대응 후, 없으면 대응 전 */
let picking = false;
function judgeContext() {
  const fix = state.frames.gfix, raw = state.frames.graw;
  const f = fix && fix.hasFix ? fix : raw;
  if (!state.url || !f || !f.gotRisks) return null;
  const sc = f.screen || (fix && fix.screen) || {};
  return { f, after: f === fix, service: new URL(state.url).host, screen: sc.heading || '', screenKey: screenKey(sc) };
}
/* 확인한 기기 — 이 브라우저에 기억한다. 판정마다 같이 남겨 기기별로 정확도를 나눠 본다 */
let judgeDevice = '';
try { judgeDevice = cleanDevice(localStorage.getItem('gdg-device') || ''); } catch (e) { /* 못 읽으면 비워 둔다 */ }
{
  const input = $('#judge-device');
  input.value = judgeDevice;
  input.addEventListener('change', () => {
    judgeDevice = cleanDevice(input.value);
    input.value = judgeDevice;
    try { localStorage.setItem('gdg-device', judgeDevice); } catch (e) { /* 이번 화면에서만 */ }
    renderJudge();
  });
}
function verdictFor(ctx, it, kind) {
  return cleanVerdict({
    service: ctx.service, screen: ctx.screen, screenKey: ctx.screenKey, state: ctx.after ? 'after' : 'before',
    kind: kind || it.kind, sel: it.sel, path: it.path, label: it.label, device: judgeDevice, inspectionId: insp ? insp.id : '', verdict: null
  });
}
const savedVerdict = (v) => (records && v ? records.data.verdicts.find((x) => x.key === v.key) : null);
async function setVerdict(v, verdict) {
  if (!records || !v) return;
  await records.putVerdict({ ...v, verdict, at: new Date().toISOString() });
  renderJudge();
}
/* 대조 목록은 화면마다 '본 적 있는 요소'를 모아 둔다 — 같은 화면에서 상태만 바뀌면(밀어 올려 다음 단계 · 움직임 ·
   다시 불러오기 · 숨은 화면 검사) 지금 안 보이는 요소도 목록에서 빠지지 않고, '지금 안 보여요'로 남아 판정할 수 있다.
   주소 · 화면 · 비교 상태가 바뀌면 새로 모은다 */
let judgeSeen = { key: '', items: new Map() };
const judgeItemKey = (it) => `${it.path}|${it.sel}|${it.kind}`;
function judgeItems(ctx, st) {
  const key = `${state.url}|${ctx.screenKey}|${st}`;
  if (judgeSeen.key !== key) judgeSeen = { key, items: new Map() };
  const now = (ctx.f.risks || []).filter((r) => r.visible !== false);
  const here = new Set(now.map(judgeItemKey));
  for (const it of now) judgeSeen.items.set(judgeItemKey(it), it);
  return [...judgeSeen.items.entries()].map(([k, it]) => ({ ...it, gone: !here.has(k) }));
}
function renderJudge() {
  const list = $('#judge-list');
  if (!list) return;
  if (isDemoUrl(state.url)) {
    list.innerHTML = '';
    $('#judge-count').textContent = '';
    $('#judge-state').textContent = '데모 화면은 목업이라 대조 · 기록하지 않아요';
    $('#judge-pick').disabled = true;
    return;
  }
  const ctx = judgeContext();
  $('#judge-pick').disabled = !ctx || !records;
  if (!ctx) {
    list.innerHTML = '';
    $('#judge-count').textContent = '';
    $('#judge-state').textContent = state.url ? '여는 중…' : '';
    return;
  }
  $('#judge-state').textContent = ctx.after ? '대응 코드가 있는 사이트라 대응 후 칸과 비교해요' : '대응 코드가 없는 사이트라 대응 전 칸과 비교해요';
  const st = ctx.after ? 'after' : 'before';
  const items = judgeItems(ctx, st);
  const rows = items.map((it) => ({ it, v: verdictFor(ctx, it) }));
  const misses = records ? records.data.verdicts.filter((x) => x.verdict === 'miss' && x.service === ctx.service && x.screenKey === ctx.screenKey && x.state === st && (x.device || '') === judgeDevice) : [];
  const judged = rows.filter((r) => { const s = savedVerdict(r.v); return s && s.verdict !== 'miss'; }).length;
  $('#judge-count').textContent = items.length || misses.length ? `${judged}/${items.length}${misses.length ? ` · 놓침 ${misses.length}` : ''}` : '';
  list.innerHTML = rows.map(({ it, v }, i) => {
    const s = savedVerdict(v);
    const cur = s ? s.verdict : null;
    return `<li class="judge__row${it.gone ? ' is-gone' : ''}"><button type="button" class="judge__label" data-focus="${i}"${it.gone ? ' title="화면 상태가 바뀌어(다음 단계 · 움직임) 지금은 안 보여요. 실기기에서 본 대로 판정하면 돼요"' : ''}><span class="judge__kind">${KIND_NAMES[it.kind] || it.kind}${it.gone ? ' · 지금 안 보여요' : ''}</span><span class="judge__name">${esc(it.label)}</span></button>` +
      `<span class="judge__btns"><button type="button" class="judge__btn${cur === 'hit' ? ' is-hit' : ''}" data-i="${i}" data-v="hit" aria-pressed="${cur === 'hit'}">눌림</button>` +
      `<button type="button" class="judge__btn${cur === 'false' ? ' is-false' : ''}" data-i="${i}" data-v="false" aria-pressed="${cur === 'false'}">괜찮음</button></span></li>`;
  }).join('') + misses.map((m, j) => `<li class="judge__row is-miss"><span class="judge__label"><span class="judge__kind">놓침 · ${KIND_NAMES[m.kind] || '기타'}</span><span class="judge__name">${esc(m.label)}</span></span>` +
    `<button type="button" class="judge__rm" data-m="${j}" aria-label="놓친 곳 지우기"><svg class="icon" aria-hidden="true"><use href="#i-close"/></svg></button></li>`).join('');
  if (!items.length && !misses.length) list.innerHTML = '<li class="judge__empty">도구가 찾은 요소가 없어요</li>';
  list.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => {
    const r = rows[+b.dataset.i];
    const s = savedVerdict(r.v);
    setVerdict(r.v, s && s.verdict === b.dataset.v ? null : b.dataset.v);   // 다시 누르면 선택 해제
  }));
  list.querySelectorAll('[data-focus]').forEach((b) => b.addEventListener('click', () => {
    const it = rows[+b.dataset.focus].it;
    for (const f of Object.values(state.frames)) post(f, { type: 'gdg:focus', path: it.path });
  }));
  list.querySelectorAll('[data-m]').forEach((b) => b.addEventListener('click', () => setVerdict(misses[+b.dataset.m], null)));
}
/* 놓친 곳 고르기 — 갤럭시 두 칸이 고르기 모드가 되고, 누른 요소를 알려 준다 */
function setPicking(on) {
  picking = on;
  for (const k of ['gfix', 'graw']) if (state.frames[k]) post(state.frames[k], { type: 'gdg:pick', on });
  const b = $('#judge-pick');
  b.classList.toggle('is-on', on);
  b.querySelector('span').textContent = on ? '고르기 취소' : '놓친 곳 추가';
  $('#judge-pick-hint').hidden = !on;
}
function picked(item) {
  if (!picking) return;
  setPicking(false);
  const ctx = judgeContext();
  if (!item || !ctx) return;
  const flagged = (ctx.f.risks || []).find((r) => r.path === item.path && r.sel === item.sel);
  if (flagged) { setVerdict(verdictFor(ctx, flagged), 'hit'); dockToast('도구가 찾은 요소라 눌림으로 표시했어요'); return; }
  setVerdict(verdictFor(ctx, item, item.kind), 'miss');
}
$('#judge-pick').addEventListener('click', () => setPicking(!picking));
window.addEventListener('keydown', (e) => { if (picking && e.key === 'Escape') setPicking(false); });

/* ── 수정 목록(바구니) — 화면을 넘기며 "대응 후에도 남은" 위험을 화면별로 담는다 ──
   이 브라우저에만 사이트별로 기억한다(편의 기능 · 못 쓰면 이번 화면에서만) */
const CALIBRATION = '2026-10-28 · Galaxy S26 FE · 삼성 인터넷 29';
let basket = { screens: [], project: { name: '', repo: '', stack: 'vanilla', note: '' } };
const store = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* 저장 못 해도 이번 화면은 된다 */ } }
};
function loadBasket(url) {
  const saved = store.get('gdg-basket:' + url);
  const project = store.get('gdg-project:' + url) || {};
  return {
    screens: saved && Array.isArray(saved.screens) ? saved.screens : [],
    project: {
      name: project.name || '', repo: project.repo || '', note: project.note || '',
      stack: STACKS[project.stack] ? project.stack : 'vanilla',
      /* 직접 고른 것만 기억한다 — 자동으로 알아낸 것은 열 때마다 다시 알아낸다 */
      stackSource: project.stackSource === 'manual' ? 'manual' : '',
      stackName: project.stackSource === 'manual' ? STACKS[project.stack] || '' : '',
      stackWhy: ''
    }
  };
}
function saveBasket() {
  if (!state.url) return;
  store.set('gdg-basket:' + state.url, { screens: basket.screens });
  store.set('gdg-project:' + state.url, basket.project);
}
const screenKey = (sc) => (sc.href || '') + '|' + (sc.heading || '');
/* 수정 목록에 넣는다 — 같은 화면이면 요소는 새로 바꾸고, 담긴 길(출처)은 합친다 */
function putScreen(sc, source) {
  const i = basket.screens.findIndex((x) => x.key === sc.key);
  const prev = i >= 0 ? basket.screens[i].sources || [] : [];
  const next = { ...sc, sources: [...new Set([...prev, ...(sc.sources || []), source])] };
  if (i >= 0) basket.screens[i] = next; else basket.screens.push(next);
}
/* 담을 거리 — 늘 "대응 후" 칸 기준(대응 코드를 켜고도 남은 것이 고칠 거리다) */
function currentPick() {
  const fix = state.frames.gfix;
  if (!fix || !fix.ready || !fix.screen) return null;
  const items = (fix.risks || []).filter((r) => r.visible !== false)
    .map((r) => ({ kind: r.kind, sel: r.sel || r.label, text: r.text || '', orig: r.orig || '', path: r.path, label: r.label }));
  return { key: screenKey(fix.screen), heading: fix.screen.heading, href: fix.screen.href, where: fix.screen.where || '', items };
}
/* 지금 화면의 위험 요소가 수정 목록에 이미 다 들어 있나 — 이 화면 항목이든, 전체 검사의 "공통 요소"든 */
const itemKey = (it) => `${it.sel}|${it.kind}|${it.orig}`;
function coverage(pick) {
  const had = pick ? basket.screens.find((x) => x.key === pick.key) : null;
  const common = basket.screens.filter((x) => x.common);
  const inCommon = new Set(common.flatMap((x) => x.items.map(itemKey)));
  const covered = new Set([...(had ? had.items.map(itemKey) : []), ...inCommon]);
  const missing = pick ? pick.items.filter((it) => !covered.has(itemKey(it))) : [];
  const sources = [...new Set([...(had ? had.sources || [] : []), ...(pick && pick.items.some((it) => inCommon.has(itemKey(it))) ? common.flatMap((x) => x.sources || []) : [])])];
  return { had, inCommon, missing, sources };
}
function renderBasket() {
  const pick = currentPick();
  const add = $('#add-screen');
  const cov = coverage(pick);
  const done = !!pick && pick.items.length > 0 && cov.missing.length === 0;
  add.disabled = !pick || !pick.items.length || done;
  add.classList.toggle('is-done', done);
  add.querySelector('use').setAttribute('href', done ? '#i-check' : '#i-plus');
  if (!scanWait) $('#scan-all').disabled = !(state.frames.gfix && state.frames.gfix.ready) || !!play;
  $('#rec-btn').disabled = !!play || (!rec && !(state.frames.gfix && state.frames.gfix.ready));
  add.querySelector('span').textContent = !pick ? '지금 화면 담기'
    : !pick.items.length ? '고칠 게 없어요'
    : done ? '담겨 있어요'
    : cov.had || cov.inCommon.size ? `새 요소 ${cov.missing.length}개 담기`
    : `지금 화면 담기 · ${pick.items.length}`;
  add.title = done ? '이 화면의 위험 요소가 모두 수정 목록에 들어 있어요' : '';
  const nScreens = basket.screens.length;
  const nItems = basket.screens.reduce((n, x) => n + x.items.length, 0);
  const srcs = [...new Set(basket.screens.flatMap((x) => x.sources || []))].map(sourceLabel);
  $('#basket-sum').textContent = nScreens ? `화면 ${nScreens} · 요소 ${nItems}` : '비어 있어요';
  $('#basket-sum').title = nScreens ? `담은 길: ${srcs.join(' + ')}` : '';
  $('#dock').classList.toggle('has-items', nScreens > 0);
  $('#basket-clear').hidden = !nScreens;
  $('#open-fix').disabled = !nItems;
}
$('#add-screen').addEventListener('click', () => {
  const pick = currentPick();
  if (!pick || !pick.items.length) return;
  const { inCommon } = coverage(pick);
  putScreen({ ...pick, items: pick.items.filter((it) => !inCommon.has(itemKey(it))) }, 'manual');
  saveBasket();
  renderBasket();
});
/* 하단 막대 위 잠깐 알림 */
function dockToast(text) {
  const el = $('#scan-msg');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(dockToast.t);
  dockToast.t = setTimeout(() => { el.hidden = true; }, 3200);
}
/* 숨은 화면까지 한 번에 검사 — 대응 후 칸에 맡기고 결과를 화면별로 담는다(같은 요소가 여러 화면에 있으면 "공통 요소") */
let scanWait = null;
$('#scan-all').addEventListener('click', () => {
  const fix = state.frames.gfix, raw = state.frames.graw;
  if (!fix || !fix.ready || scanWait) return;
  const btn = $('#scan-all');
  const id = Date.now();
  btn.disabled = true;
  btn.querySelector('span').textContent = '검사하는 중…';
  /* 대응 후 칸(고칠 거리)과 대응 전 칸(비교용)을 같은 방식으로 훑는다 — 숨은 화면까지 전 → 후 숫자를 내려고 */
  const need = ['gfix', ...(raw && raw.ready ? ['graw'] : [])];
  const results = {};
  const finish = () => {
    clearTimeout(scanWait.timer);
    scanWait = null;
    btn.disabled = false;
    btn.querySelector('span').textContent = '숨은 화면까지 검사';
    const d = results.gfix;
    if (!d) { dockToast('검사가 끝나지 않았어요. 다시 불러온 뒤 해 보세요'); return; }
    /* 지금 보이는 화면은 손으로 담을 때와 같은 열쇠를 써서 겹치지 않게 한다 */
    const screens = groupCommon((d.screens || []).map((x) => ({ ...x, key: x.hidden ? 'scan:' + x.key : screenKey(x) })));
    for (const sc of screens) {
      if (sc.common) sc.key = 'scan:common';
      putScreen(sc, 'scan');
    }
    saveBasket();
    renderBasket();
    const nScreens = screens.filter((x) => !x.common).length;
    const nItems = screens.reduce((a, x) => a + x.items.length, 0);
    if (insp) { insp.scan = { screens: nScreens, items: nItems }; if (insp.outcome !== 'pending') saveInspection(); }
    /* 오른쪽 숫자도 숨은 화면 포함으로 바꿔 보여 준다 */
    state.scan = { url: state.url, before: results.graw ? results.graw.screens || [] : null, after: d.screens || [] };
    state.scope = 'all';
    state.scanKind = '';
    renderRisks();
    const sum = summarizeScan(state.scan.before, state.scan.after);
    dockToast(sum.screens ? `숨은 화면 포함 ${sum.screens}개 화면을 검사했어요 — 오른쪽 숫자도 전체로 바꿨어요` : '숨은 화면까지 고칠 게 없어요');
  };
  scanWait = {
    id,
    got(key, d) { results[key] = d; if (need.every((k) => results[k])) finish(); },
    timer: setTimeout(finish, 45000)
  };
  for (const k of need) post(state.frames[k], { type: 'gdg:fullscan', id });
});
$('#basket-clear').addEventListener('click', () => {
  basket.screens = [];
  saveBasket();
  renderBasket();
});

/* 수정 요청 창 */
const dialog = $('#fix-dialog');
/* 전 · 후 비교 캡처 명령 — 내 컴퓨터 서버면 이 도구의 경로를 알아 둔다(수정 요청서에 적는다) */
let shotsCmd = '';
toolInfo().then((t) => { if (t && t.ok && t.shots) shotsCmd = t.shots; });
function report() {
  const viewer = location.origin + location.pathname + '?url=' + encodeURIComponent(state.url);
  return {
    shots: shotsCmd,
    site: state.url,
    viewer: /^https?:\/\/(localhost|127\.0\.0\.1)/.test(location.origin) ? '' : viewer,   // 내 컴퓨터 주소는 팀원이 못 연다
    hasRuntime: state.via === 'lib',
    project: basket.project,
    screens: basket.screens,
    createdAt: new Date().toISOString(),
    calibration: CALIBRATION
  };
}
function renderFix() {
  const n = basket.screens.reduce((a, x) => a + x.items.length, 0);
  $('#fix-count').textContent = `${basket.screens.length}개 · 요소 ${n}개`;
  $('#fix-screens').innerHTML = basket.screens.map((x, i) =>
    `<li${x.common ? ' class="is-common"' : ''}><div><b>${esc(x.common ? '공통 요소 · 여러 화면' : x.heading || '(제목 없음)')}</b><span>${esc(x.where || x.href)}</span>` +
    `<span class="src">${(x.sources || []).map((src) => `<i>${esc(sourceLabel(src))}</i>`).join('')}</span></div><em>${x.items.length}</em>` +
    `<button type="button" class="btn btn--text btn--assistive btn--sm btn--icon" data-rm="${i}" aria-label="${esc(x.heading)} 빼기"><svg class="icon" aria-hidden="true"><use href="#i-close"/></svg></button></li>`
  ).join('');
  $('#fix-screens').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
    basket.screens.splice(+b.dataset.rm, 1);
    saveBasket();
    renderBasket();
    renderFix();
  }));
  applyStack();
  $('#fix-text').value = n ? buildFixPrompt(report()) : '담은 요소가 없어요. 화면에서 "수정 목록에 담기"를 눌러 주세요.';
  $('#fix-doc-meta').textContent = n ? `${$('#fix-text').value.length.toLocaleString()}자 · 펼치지 않아도 복사 · 내려받기가 돼요` : '';
  $('#fix-copy').disabled = !n;
  $('#fix-download').disabled = !n;
}
/* 홈에서 이 주소를 프로젝트(저장소)에 묶어 두었으면 수정 요청의 저장소 · 이름을 미리 채운다 — 직접 적은 값은 두고 */
function linkedProject(url) {
  if (!records || !url) return null;
  const host = serviceOf(url);
  const svc = (records.data.services || []).find((x) => x.service === host && x.project && !x.hidden);
  if (!svc) return null;
  const p = findProject(records.data, svc.project);
  return { repoText: svc.project + (svc.folder ? ` · ${svc.folder}/` : ''), name: (p && p.name) || svc.project.split('/')[1], project: p };
}
$('#open-fix').addEventListener('click', () => {
  const linked = linkedProject(state.url);
  if (linked && !basket.project.repo) {
    basket.project.repo = linked.repoText;
    if (!basket.project.name) basket.project.name = linked.name;
    saveBasket();
  }
  $('#fx-name').value = basket.project.name;
  $('#fx-repo').value = basket.project.repo;
  $('#fx-note').value = basket.project.note;
  $('#fix-msg').textContent = '프로젝트 폴더의 Claude Code 에 붙여 넣으면 고친 뒤 새 브랜치 → 커밋 → PR 까지 올려요';
  $('#fix-doc').open = false;   // 지시서는 접어 두고 시작한다
  repoStack.key = '__open__';   // 열 때마다 저장소를 다시 본다
  checkRepo();
  renderFix();
  dialog.showModal();
});
for (const [id, key] of [['#fx-name', 'name'], ['#fx-repo', 'repo'], ['#fx-note', 'note']]) {
  $(id).addEventListener('input', (e) => { basket.project[key] = e.target.value.trim(); saveBasket(); renderFix(); });
}
/* ── 스택 — 직접 고르지 않는다. ① 공개 저장소의 package.json ② 열린 사이트의 코드 흔적 순으로 알아낸다 ── */
const repoStack = { key: '', result: null, note: '', pending: false };
let repoTimer = 0;
function siteStack() {
  const f = [state.frames.gfix, state.frames.graw, state.frames.orig].find((x) => x && x.stack);
  return f ? f.stack : null;
}
function applyStack() {
  const p = basket.project;
  const manual = p.stackSource === 'manual';
  if (!manual) {
    const st = repoStack.result || siteStack();
    if (st) { p.stack = st.id; p.stackName = st.name; p.stackWhy = st.why; p.stackSource = repoStack.result ? 'repo' : 'site'; }
    else { p.stack = 'vanilla'; p.stackName = ''; p.stackWhy = ''; p.stackSource = ''; }
  }
  $('#fx-stack-name').textContent = p.stackName || STACKS[p.stack] || '알아내는 중…';
  $('#fx-stack-src').textContent = manual ? '직접 고름' : p.stackSource === 'repo' ? '저장소에서 알아냄' : p.stackSource === 'site' ? '사이트에서 알아냄' : '';
  $('#fx-stack-src').dataset.src = manual ? 'manual' : p.stackSource;
  $('#fx-stack-why').textContent = manual ? '자동으로 알아낸 값 대신 직접 고른 값을 써요.'
    : repoStack.pending ? '저장소를 읽는 중이에요…'
    : [p.stackWhy, repoStack.note].filter(Boolean).join(' · ');
  $('#fx-stack-edit').textContent = manual ? '자동으로 되돌리기' : '직접 고르기';
  $('#fx-stack').hidden = !manual;
  document.querySelectorAll('[data-stack]').forEach((b) => pressed(b, manual && b.dataset.stack === p.stack));
}
/* 공개 저장소면 package.json 을 읽는다. 비공개 · 없음이면 조용히 사이트 결과를 쓴다(2단계 GitHub 로그인에서 비공개도 읽는다) */
async function checkRepo() {
  const parsed = parseRepo(basket.project.repo);
  const key = parsed ? `${parsed.owner}/${parsed.repo}/${parsed.path}` : '';
  if (key === repoStack.key) return;
  repoStack.key = key;
  repoStack.result = null;
  repoStack.note = '';
  if (!parsed) { renderFix(); return; }
  /* 연결한 프로젝트면 서버가 gh 로 읽어 둔 스택을 쓴다 — 비공개 저장소도 */
  const lp = records ? findProject(records.data, `${parsed.owner}/${parsed.repo}`) : null;
  if (lp && lp.stack) {
    repoStack.result = { id: lp.stack, name: lp.stackName || STACKS[lp.stack], why: [lp.stackWhy, '연결한 저장소에서 알아냄'].filter(Boolean).join(' · ') };
    repoStack.pending = false;
    renderFix();
    return;
  }
  repoStack.pending = true;
  renderFix();
  const url = `https://raw.githubusercontent.com/${parsed.owner}/${parsed.repo}/HEAD/${parsed.path ? parsed.path + '/' : ''}package.json`;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    const res = await fetch(url, { signal: ctl.signal });
    clearTimeout(t);
    if (key !== repoStack.key) return;
    if (res.ok) repoStack.result = stackFromPackage(await res.json());
    else repoStack.note = res.status === 404 ? '저장소가 비공개이거나 package.json 이 없어 사이트에서 알아냈어요' : '저장소를 읽지 못해 사이트에서 알아냈어요';
  } catch (e) {
    if (key === repoStack.key) repoStack.note = '저장소를 읽지 못해 사이트에서 알아냈어요';
  }
  if (key !== repoStack.key) return;
  repoStack.pending = false;
  renderFix();
}
$('#fx-repo').addEventListener('input', () => { clearTimeout(repoTimer); repoTimer = setTimeout(checkRepo, 600); });
$('#fx-stack-edit').addEventListener('click', () => {
  const p = basket.project;
  if (p.stackSource === 'manual') p.stackSource = '';
  else { p.stackSource = 'manual'; p.stackName = STACKS[p.stack]; p.stackWhy = ''; }
  saveBasket();
  renderFix();
});
document.querySelectorAll('[data-stack]').forEach((b) => b.addEventListener('click', () => {
  const p = basket.project;
  p.stack = b.dataset.stack;
  p.stackSource = 'manual';
  p.stackName = STACKS[p.stack];
  p.stackWhy = '';
  saveBasket();
  renderFix();
}));
function flash(msg) {
  const el = $('#fix-msg');
  el.textContent = msg;
  clearTimeout(flash.t);
  flash.t = setTimeout(() => { el.textContent = ''; }, 2400);
}
$('#fix-copy').addEventListener('click', async () => {
  const text = $('#fix-text').value;
  try {
    await navigator.clipboard.writeText(text);
  } catch (e) {
    const ta = $('#fix-text');
    ta.focus();
    ta.select();
    try { document.execCommand('copy'); } catch (e2) { flash('복사하지 못했어요. 미리보기를 직접 선택해 복사해 주세요'); return; }
  }
  flash('복사했어요. Claude Code 세션에 붙여 넣으세요');
});
$('#fix-download').addEventListener('click', () => {
  const host = (() => { try { return new URL(state.url).host.replace(/[^\w.-]/g, '_'); } catch (e) { return 'site'; } })();
  const d = new Date();
  const ymd = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([$('#fix-text').value], { type: 'text/markdown;charset=utf-8' }));
  a.download = `gdg-fix-${host}-${ymd}.md`;
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  flash(`${a.download} 을 내려받았어요`);
});
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });   // 바깥을 누르면 닫는다

/* 스택 도움말 — 디자이너에게 낯선 말(바닐라 등)을 풀어 준다 */
const helpBtn = $('#stack-help'), tip = $('#stack-tip');
const setTip = (open) => { tip.hidden = !open; helpBtn.setAttribute('aria-expanded', String(open)); };
helpBtn.addEventListener('click', (e) => { e.stopPropagation(); setTip(tip.hidden); });
dialog.addEventListener('click', (e) => { if (!tip.hidden && !tip.contains(e.target) && e.target !== helpBtn) setTip(false); });
dialog.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !tip.hidden) { e.preventDefault(); setTip(false); helpBtn.focus(); } });
dialog.addEventListener('close', () => setTip(false));

/* ── 흐름 녹화 · 재생 ──
   녹화: '조작 함께'가 이미 주고받는 메시지(클릭 · 제스처 · 휠 · 입력 · 키 · 제출 · 스크롤)를 시간 간격과 함께 모은다.
   재생: 첫 화면부터 다시 열고 같은 순서 · 간격으로 네 화면에 보낸다. 화면이 바뀔 때마다 위험 요소를 수정 목록에 담는다.
   흐름은 이 브라우저에 사이트별로 기억하고, .json 으로 내보내 팀원과 나눈다. */
const FLOW_VERSION = 1;
let flows = [];
let rec = null;    // { armed, last, steps }
let play = null;   // { flow, i, stop, lastKey, visited, added }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function loadFlows(url) { const v = store.get('gdg-flows:' + url); return Array.isArray(v) ? v : []; }
function saveFlows() { if (state.url) store.set('gdg-flows:' + state.url, flows); }

function record(d) {
  const now = performance.now();
  const msg = JSON.parse(JSON.stringify(d));
  if (msg.type === 'gdg:input' && msg.secret) msg.value = '';   // 비밀번호는 남기지 않는다
  rec.steps.push({ dt: Math.round(now - rec.last), msg });
  rec.last = now;
  renderFlowStatus();
}
/* 칸이 모두 열릴 때까지 — 애니메이션이 자리 잡을 시간을 조금 더 준다 */
async function waitReady(settle = 1500) {
  const t0 = Date.now();
  while (Date.now() - t0 < 40000) {
    const fr = state.frames;
    if (fr.orig.ready && fr.ios.ready && fr.gfix.ready && fr.graw.ready) break;
    await sleep(200);
  }
  await sleep(settle);
}
const milestone = (m) => m && (m.type === 'gdg:click' || m.type === 'gdg:submit' || m.type === 'gdg:wheel'
  || (m.type === 'gdg:pointer' && m.phase === 'up')
  || (m.type === 'gdg:key' && m.kind === 'keydown' && (m.key === 'Enter' || m.key === 'Escape')));

async function startRec() {
  if (rec || play || !state.url) return;
  rec = { armed: false, last: 0, steps: [] };
  renderFlowStatus();
  renderFlows();
  load(state.url, state.via, 'record');   // 첫 화면부터 — 재생도 첫 화면에서 시작한다
  await waitReady();
  if (!rec) return;
  rec.armed = true;
  rec.last = performance.now();
  renderFlowStatus();
}
function stopRec() {
  if (!rec) return;
  const steps = rec.steps;
  rec = null;
  if (steps.length) {
    const d = new Date();
    flows.unshift({
      gdgFlow: FLOW_VERSION,
      id: d.getTime().toString(36),
      name: `흐름 ${flows.length + 1}`,
      site: state.url,
      createdAt: d.toISOString(),
      steps
    });
    saveFlows();
  }
  renderFlowStatus();
  renderFlows();
  renderBasket();
}

/* 지금 대응 후 칸의 화면이 처음 보는 화면이면 수정 목록에 담는다 */
function captureIfNew() {
  const pick = currentPick();
  if (!pick || pick.key === play.lastKey) return;
  play.lastKey = pick.key;
  play.visited += 1;
  if (!pick.items.length) return;
  putScreen(pick, 'flow:' + play.flow.name);
  play.added += 1;
  saveBasket();
  renderBasket();
}
async function playFlow(flow) {
  if (play || rec || !state.url) return;
  play = { flow, i: 0, stop: false, lastKey: null, visited: 0, added: 0 };
  renderFlowStatus();
  renderFlows();
  renderBasket();
  load(state.url, state.via, 'replay');
  await waitReady();
  captureIfNew();
  const steps = flow.steps || [];
  for (let i = 0; i < steps.length && !play.stop; i++) {
    const st = steps[i];
    await sleep(Math.min(Math.max(st.dt || 0, 16), 4000));
    if (play.stop) break;
    /* 화면을 바꿨을 만한 조작 다음에는 자리를 잡을 시간을 주고 담는다 */
    if (i > 0 && milestone(steps[i - 1].msg)) {
      await sleep(Math.max(0, 900 - (st.dt || 0)));
      captureIfNew();
    }
    for (const f of Object.values(state.frames)) post(f, st.msg);
    play.i = i + 1;
    renderFlowStatus();
  }
  if (!play.stop) { await sleep(1800); captureIfNew(); }
  const done = play;
  play = null;
  renderFlowStatus();
  renderFlows(done);
  renderBasket();
  /* 흐름 목록은 접혀 있을 수 있으니 결과를 막대 위에도 알린다 */
  dockToast(done.stop ? `재생을 멈췄어요 · 화면 ${done.added}개를 담았어요` : `흐름 재생 끝 · 화면 ${done.added}개를 담았어요`);
}

function renderFlowStatus() {
  const box = $('#flow-status'), text = $('#flow-status-text'), veil = $('#play-veil');
  box.hidden = !rec && !play;
  veil.hidden = !play;
  box.classList.toggle('is-rec', !!rec);
  box.classList.toggle('is-play', !!play);
  const stop = $('#flow-status-stop').querySelector('span');
  if (rec) {
    text.textContent = rec.armed ? `녹화 중 · ${rec.steps.length}단계 — 기기 화면에서 평소처럼 진행하세요` : '녹화 준비 중 — 첫 화면을 다시 여는 중이에요';
    stop.textContent = '녹화 끝내기';
  } else if (play) {
    const n = (play.flow.steps || []).length;
    text.textContent = play.i ? `재생 중 · ${play.i}/${n}단계 · 담은 화면 ${play.added}개` : '재생 준비 중 — 첫 화면을 다시 여는 중이에요';
    stop.textContent = '멈추기';
  }
  const btn = $('#rec-btn');
  btn.classList.toggle('is-rec', !!rec);
  btn.querySelector('span:last-child').textContent = rec ? '녹화 끝내기' : '녹화 시작';
}
function fmtDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
function renderFlows(done) {
  $('#flow-count').textContent = flows.length;
  $('#flow-empty').hidden = flows.length > 0;
  $('#flows').innerHTML = flows.map((fl, i) => {
    const steps = (fl.steps || []).length;
    const result = done && done.flow === fl
      ? `<span class="flow__result">${done.stop ? '멈췄어요' : '재생 끝'} · 화면 ${done.visited}개를 지나 ${done.added}개를 담았어요</span>` : '';
    return `<li class="flow${play && play.flow === fl ? ' is-playing' : ''}">
      <input class="flow__name" value="${esc(fl.name)}" data-i="${i}" aria-label="흐름 이름" spellcheck="false">
      <span class="flow__meta">${steps}단계 · ${fmtDate(fl.createdAt)}${fl.site && fl.site !== state.url ? ' · 다른 사이트에서 녹화' : ''}</span>${result}
      <div class="flow__btns">
        <button type="button" class="btn btn--solid btn--accent btn--sm" data-play="${i}" ${play || rec ? 'disabled' : ''}><svg class="icon" aria-hidden="true"><use href="#i-play"/></svg>재생하며 담기</button>
        <button type="button" class="btn btn--text btn--assistive btn--sm btn--icon" data-export="${i}" aria-label="${esc(fl.name)} 내보내기"><svg class="icon" aria-hidden="true"><use href="#i-download"/></svg></button>
        <button type="button" class="btn btn--text btn--assistive btn--sm btn--icon" data-del="${i}" aria-label="${esc(fl.name)} 지우기" ${play || rec ? 'disabled' : ''}><svg class="icon" aria-hidden="true"><use href="#i-trash"/></svg></button>
      </div>
    </li>`;
  }).join('');
  $('#flows').querySelectorAll('.flow__name').forEach((inp) => inp.addEventListener('change', () => {
    flows[+inp.dataset.i].name = inp.value.trim() || flows[+inp.dataset.i].name;
    saveFlows();
  }));
  $('#flows').querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => playFlow(flows[+b.dataset.play])));
  $('#flows').querySelectorAll('[data-del]').forEach((b) => b.addEventListener('click', () => {
    flows.splice(+b.dataset.del, 1);
    saveFlows();
    renderFlows();
  }));
  $('#flows').querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', () => {
    const fl = flows[+b.dataset.export];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(fl, null, 2)], { type: 'application/json' }));
    a.download = `gdg-flow-${fl.name.replace(/[^\w가-힣.-]+/g, '_')}.json`;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }));
}
$('#rec-btn').addEventListener('click', () => (rec ? stopRec() : startRec()));
$('#flow-status-stop').addEventListener('click', () => {
  if (rec) stopRec();
  else if (play) { play.stop = true; renderFlowStatus(); }
});
$('#flow-file').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const fl = JSON.parse(await file.text());
    if (fl.gdgFlow !== FLOW_VERSION || !Array.isArray(fl.steps)) throw new Error('형식');
    fl.id = Date.now().toString(36);
    flows.unshift(fl);
    saveFlows();
    renderFlows();
  } catch (err) {
    $('#flow-empty').hidden = false;
    $('#flow-empty').textContent = 'Galaxy Dark Guard 흐름 파일(.json)이 아니에요.';
  }
});

/* ── 조작 ── */
/* 주소칸 — 값은 처음 열 때와 '비교하기'를 누를 때만 바꾼다.
   load() 는 프록시 재시도 · 다시 불러오기 · 녹화 · 재생에서도 불리므로, 거기서 바꾸면 고치던 주소가 되돌아간다 */
const urlInput = $('#url');
function showUrl(url) {
  urlInput.value = url.startsWith(location.origin + '/demo/') ? '' : url;
  syncClear();
}
function syncClear() { $('#url-clear').hidden = !urlInput.value; }
$('#url-form').addEventListener('submit', (e) => {
  e.preventDefault();
  if (!urlInput.value.trim()) { urlInput.focus(); return; }   // 빈 주소는 데모로 열지 않는다
  try {
    const url = normalize(urlInput.value);
    urlInput.blur();
    if (document.body.classList.contains('is-home')) { enter(url, { push: true }); return; }
    showUrl(url);
    load(url);
  } catch (err) { setStatus('주소가 올바르지 않아요'); }
});
/* 브라우저 주소창처럼 — 처음 누르면 주소 전체를 골라 바로 고쳐 쓰게 */
let selectOnUp = false;
urlInput.addEventListener('mousedown', () => { selectOnUp = document.activeElement !== urlInput; });
urlInput.addEventListener('mouseup', (e) => {
  if (!selectOnUp) return;
  selectOnUp = false;
  if (urlInput.selectionStart === urlInput.selectionEnd) { e.preventDefault(); urlInput.select(); }
});
urlInput.addEventListener('focus', () => { if (!selectOnUp) urlInput.select(); });
urlInput.addEventListener('input', syncClear);
urlInput.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { showUrl(state.url); urlInput.blur(); }   // 고치던 것을 그만두면 지금 주소로
});
$('#url-clear').addEventListener('click', () => {
  urlInput.value = '';
  syncClear();
  urlInput.focus();
});
$('#reload').addEventListener('click', () => state.url && load(state.url, state.via, 'reload'));
function pressed(btn, on) {
  btn.classList.toggle('is-active', on);
  btn.setAttribute('aria-pressed', String(on));
}
/* 갤럭시 대응 전 · 비교 · 후 — 다시 불러오지 않는다. 같은 화면에 있는 두 갤럭시 칸의 보이기만 바꾼다 */
function setView(v) {
  state.view = v;
  document.querySelectorAll('[data-view]').forEach((b) => pressed(b, b.dataset.view === v));
  showGalaxy();
  renderRisks();
  setStatus();
}
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));

/* 보기 옵션 칩 — 위험 표시 · 스크롤 함께 · 조작 함께 */
document.querySelectorAll('[data-opt]').forEach((b) => b.addEventListener('click', () => {
  const key = b.dataset.opt;
  state[key] = !state[key];
  pressed(b, state[key]);
  if (key === 'risk') {
    post(state.frames.gfix, { type: 'gdg:risk', show: state.risk });
    post(state.frames.graw, { type: 'gdg:risk', show: state.risk });
  }
  if (key === 'kept') renderRisks();
}));



/* 테마 — 라이트 · 다크(data-theme). 고른 값은 이 브라우저에만 기억한다 */
function paintThemeButton() {
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  const btn = $('#theme');
  btn.querySelector('use').setAttribute('href', dark ? '#i-sun' : '#i-moon');
  btn.setAttribute('aria-label', dark ? '라이트 모드로 보기' : '다크 모드로 보기');
}
$('#theme').addEventListener('click', () => {
  const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  try { localStorage.setItem('gdg-theme', next); } catch (e) { /* 저장 못 해도 이번 화면은 바뀐다 */ }
  paintThemeButton();
});
paintThemeButton();

/* 실기기 스크린샷 겹치기 */
let shotUrl = null;
$('#shot').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (shotUrl) URL.revokeObjectURL(shotUrl);
  shotUrl = URL.createObjectURL(file);
  const img = state.nodes.galaxy.querySelector('.device__overlay');
  img.src = shotUrl;
  img.hidden = false;
  img.style.opacity = $('#overlay-op').value / 100;
  /* 스크린샷에는 상태 표시줄 · 주소창이 들어 있으니 화면 전체에 겹친다 */
  img.closest('.device__screen').append(img);
  $('#overlay-ctl').hidden = false;
});
$('#overlay-op').addEventListener('input', (e) => {
  state.nodes.galaxy.querySelector('.device__overlay').style.opacity = e.target.value / 100;
});
$('#overlay-clear').addEventListener('click', () => {
  const img = state.nodes.galaxy.querySelector('.device__overlay');
  img.hidden = true; img.removeAttribute('src');
  $('#overlay-ctl').hidden = true;
  $('#shot').value = '';
});

window.addEventListener('resize', fit);
build();
/* 시작 화면 예시 — 데모를 대응 전 · 후 두 겹으로 띄우고 손잡이로 나눠 본다.
   두 칸은 뷰어와 이어지지 않는다(frameOf 가 모르는 창이라 메시지는 무시된다) */
const example = (() => {
  const fig = $('#ex'), view = $('#ex-view'), handle = $('#ex-handle');
  const before = $('#ex-before'), after = $('#ex-after');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  let split = 50, hinted = false, timers = [];
  function set(v) {
    split = Math.max(0, Math.min(100, v));
    view.style.setProperty('--ex-split', split + '%');
    handle.setAttribute('aria-valuenow', String(Math.round(split)));
  }
  function stopHint() {
    hinted = true;
    timers.forEach(clearTimeout); timers = [];
    view.classList.remove('is-anim');
  }
  /* 두 화면이 다 뜨면 손잡이를 한 번 좌우로 흔들어 끌 수 있다는 걸 알린다 */
  function hint() {
    if (hinted || reduce.matches) return;
    hinted = true;
    view.classList.add('is-anim');
    [30, 70, 50].forEach((v, i) => timers.push(setTimeout(() => set(v), 500 + i * 700)));
    timers.push(setTimeout(() => view.classList.remove('is-anim'), 500 + 3 * 700));
  }
  function fromX(x) {
    const r = view.getBoundingClientRect();
    if (r.width) set(((x - r.left) / r.width) * 100);
  }
  handle.addEventListener('pointerdown', (e) => {
    stopHint();
    handle.setPointerCapture(e.pointerId);
    fig.classList.add('is-dragging');
    fromX(e.clientX);
  });
  handle.addEventListener('pointermove', (e) => { if (handle.hasPointerCapture(e.pointerId)) fromX(e.clientX); });
  const end = () => fig.classList.remove('is-dragging');
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
  /* 화면 아무 데나 눌러도 그 자리로 옮긴다(click 이라 세로 스크롤에는 반응하지 않는다) */
  view.addEventListener('click', (e) => { if (handle.contains(e.target)) return; stopHint(); fromX(e.clientX); });
  handle.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 5;
    const v = { ArrowLeft: split - step, ArrowRight: split + step, Home: 0, End: 100 }[e.key];
    if (v === undefined) return;
    e.preventDefault();
    stopHint();
    set(v);
  });
  return {
    start() {
      const demo = normalize('');
      let n = 0;
      const ready = () => { if (++n === 2) hint(); };
      before.addEventListener('load', ready, { once: true });
      after.addEventListener('load', ready, { once: true });
      before.src = libSrc(demo, 'sim-nofix');
      after.src = libSrc(demo, 'sim');
    },
    stop() {
      stopHint();
      for (const f of [before, after]) if (f.getAttribute('src')) f.src = 'about:blank';
    },
  };
})();

/* ═══ 시작 — 주소가 있으면 바로 비교, 없으면 기록을 보고 홈(내 프로젝트) 또는 처음 설정으로 ═══ */
function enter(url, { push = false } = {}) {
  /* 홈에서 들어가면 뒤로 가기로 홈에 돌아오게 한 칸 쌓는다(load 가 이 칸의 주소를 채운다) */
  if (push) history.pushState({ gdg: 'viewer' }, '', '?url=' + encodeURIComponent(url));
  document.body.classList.remove('is-landing', 'is-home');
  $('#landing').hidden = true;
  $('#home').hidden = true;
  example.stop();
  showUrl(url);
  load(url);
  requestAnimationFrame(fit);
}
/* 뒤로 · 앞으로 — 주소창에 맞는 화면(홈 또는 비교)을 새로 그린다 */
window.addEventListener('popstate', () => location.reload());

/* 주소를 기록 형식(출처 + 경로)으로 — 내장 데모 · 이상한 주소는 받지 않는다 */
function serviceUrl(raw) {
  let url = '';
  try { url = cleanUrl(normalize(raw)); } catch (e) { url = ''; }
  if (!url) return { error: '주소가 올바르지 않아요' };
  if (isDemoUrl(url)) return { error: '내장 데모 주소는 등록할 수 없어요' };
  return { url };
}
/* '이벤트 앱을' · '예시 사이트를' — 끝 글자에 받침이 있으면 을, 없으면 를. 한글이 아니면 둘 다 */
function eul(word) {
  const c = String(word).trim().slice(-1).charCodeAt(0);
  if (c >= 0xAC00 && c <= 0xD7A3) return word + ((c - 0xAC00) % 28 ? '을' : '를');
  return word + '을(를)';
}
const shortUrl = (u) => String(u).replace(/^https?:\/\//, '').replace(/\/$/, '');
const repoShort = (r) => String(r).split('/')[1] || r;

/* ═══ 프로젝트 연결 패널 — ① 저장소 고르기 ② 그 저장소에서 찾은 주소 고르기 ═══
   처음 설정(#setup-connect)과 홈의 '프로젝트 연결' 창(#connect-dlg)이 같이 쓴다 */
const GENERIC_LABEL = /^(홈페이지|production|prod|preview|staging|github pages|package\.json|사이트|)$/i;
/* GitHub CLI(gh) 가 없거나 로그인 전 — 팀원이 처음 열면 보통 여기서 시작한다. 한 번만 하면 되는 두 단계를 보여 준다 */
const NEEDS_GH = new Set(['no-gh', 'no-login']);
const FOLDER_KO = { Documents: '문서', Desktop: '바탕화면', Downloads: '다운로드' };
const IS_WIN = /Win/i.test(navigator.platform || navigator.userAgent || '');
function ghGuideHtml(code) {
  const install = IS_WIN ? 'winget install --id GitHub.cli' : 'brew install gh';
  const installed = code === 'no-login';
  const step = (done, title, cmd, note) => `<li class="${done ? 'is-done' : ''}">
      <span class="gh-guide__k">${done ? '✓' : ''}</span>
      <div><b>${title}</b>${done ? '<small>이미 설치돼 있어요</small>' : `<span class="gh-guide__cmd"><code>${esc(cmd)}</code><button type="button" class="gh-guide__copy" data-act="copy" data-copy="${esc(cmd)}">복사</button></span><small>${note}</small>`}</div>
    </li>`;
  return `<div class="gh-guide">
      <b class="gh-guide__title">GitHub 연결이 한 번 필요해요</b>
      <p>저장소 목록과 배포 주소를 찾으려면 이 컴퓨터에 GitHub CLI(gh)를 설치하고 로그인해야 해요. 팀 기록 자동 올리기도 같은 연결을 써요.</p>
      <ol class="gh-guide__steps">
        ${step(installed, '터미널에서 설치', install, IS_WIN ? '설치 뒤 터미널을 새로 열어 주세요' : `Homebrew 가 없으면 <a href="https://cli.github.com" target="_blank" rel="noopener">cli.github.com</a> 에서 설치 파일을 받아요`)}
        ${step(false, '로그인', 'gh auth login', 'GitHub.com → HTTPS → Login with a web browser 순서로 고르면 브라우저에서 로그인돼요')}
      </ol>
      <p class="gh-guide__easy">더 쉬운 방법 — 이 창을 닫고 실행 파일(<code>${IS_WIN ? 'start-windows.bat' : 'start-mac.command'}</code>)로 다시 켜면 터미널이 설치 · 로그인을 차례로 물어보고 도와줘요.</p>
      <button type="button" class="btn btn--outline btn--secondary btn--md" data-act="recheck">다 했어요 · 다시 확인</button>
    </div>`;
}
const SOURCE_NAME = { homepage: '저장소 홈페이지', deploy: '배포 기록', pages: 'GitHub Pages', file: '저장소 파일', manual: '직접 넣음', history: '검사한 주소' };

function connectPanel(root, { setup = false, onBack, onDone, onManual }) {
  const st = { history: [], stage: 'repo', repos: null, reposError: '', reposCode: '', loadingRepos: false, local: null, scanningLocal: false, showGuide: false, filter: '', repo: '', name: '', loading: false, result: null, linkCode: '', error: '', checked: new Set(), extra: [] };
  let seq = 0;
  const H = setup ? 'h1' : 'h2';
  const projectIn = (repo) => records && findProject(records.data, repo);
  const connected = (repo) => { const p = projectIn(repo); return p && !p.hidden; };
  /* 이 프로젝트에 이미 묶인 주소 — 다시 고를 수 없게. 프로젝트 없이 등록된 주소는 이번에 묶을 수 있다 */
  const svcOf = (url) => { const host = serviceOf(url); return records ? (records.data.services || []).find((x) => x.service === host && !x.hidden) : null; };
  const registered = (url) => { const x = svcOf(url); return Boolean(x && x.project && x.project.toLowerCase() === st.repo.toLowerCase()); };
  const elsewhere = (url) => { const x = svcOf(url); return x && x.project && x.project.toLowerCase() !== st.repo.toLowerCase() ? x.project : ''; };
  const allLinks = () => [...((st.result && st.result.links) || []), ...st.history, ...st.extra];
  /* 프로젝트에 아직 묶이지 않은 '검사한 주소' — 저장소에서 찾은 주소와 겹치면 빼고 */
  function historyFor(repo, found) {
    const hosts = new Set(found.map((l) => serviceOf(l.url)));
    const loose = records ? (groupServices(records.data).find((g) => !g.project) || { cards: [] }).cards : [];
    return loose.filter((c) => !hosts.has(c.service)).map((c) => ({
      url: c.url, label: c.named ? c.name : '', folder: c.folder || '', source: 'history',
      note: c.lastAt ? `검사 ${c.inspections}번 · ${ago(c.lastAt)} 비교` : '등록만 한 주소', pick: looksLike(repo, c.url)
    }));
  }
  const titleOf = (l) => l.folder || (!GENERIC_LABEL.test(l.label || '') ? l.label : '') || (l.source === 'deploy' && l.label ? `${l.label} 배포` : '') || shortUrl(l.url).split('/')[0];

  async function loadRepos() {
    if (st.repos || st.loadingRepos) return;
    st.loadingRepos = true;
    renderList();
    const r = await listRepos();
    st.loadingRepos = false;
    st.repos = r.ok ? r.repos : [];
    st.reposError = r.ok ? '' : r.error || '저장소 목록을 불러오지 못했어요';
    st.reposCode = r.ok ? '' : r.code || '';
    renderList();
  }
  /* 내 컴퓨터에 받아 둔 저장소 — 누를 때만 훑는다 */
  async function scanLocal(force = false) {
    if (st.scanningLocal) return;
    st.scanningLocal = true;
    renderList();
    const r = await findLocalRepos(force);
    st.scanningLocal = false;
    st.local = r.ok ? r.repos : [];
    st.localWaiting = r.ok ? r.waiting || [] : [];
    renderList();
    const i = root.querySelector('.connect__search input');
    if (i) i.focus();
  }
  const hasLocal = (repo) => Boolean(st.local && st.local.some((x) => x.repo.toLowerCase() === String(repo).toLowerCase()));
  /* GitHub 목록 + 내 컴퓨터 목록 — 같은 저장소는 하나로, 받아 둔 폴더 이름을 붙인다 */
  function repoEntries() {
    const map = new Map();
    for (const r of st.repos || []) map.set(r.repo.toLowerCase(), { ...r, folders: [] });
    for (const l of st.local || []) {
      const k = l.repo.toLowerCase();
      const e = map.get(k) || { repo: l.repo, localOnly: true, folders: [] };
      if (!e.folders.includes(l.folder)) e.folders.push(l.folder);
      map.set(k, e);
    }
    return [...map.values()];
  }
  function open(repo = '') {
    st.error = '';
    if (repo) { pickRepo(repo); return; }
    st.stage = 'repo';
    render();
    loadRepos();
  }
  async function pickRepo(raw) {
    const repo = cleanRepo(raw);
    if (!repo) { st.error = '저장소 이름이 올바르지 않아요 — 예: my-org/my-app 또는 GitHub 주소'; render(); return; }
    const old = projectIn(repo);
    Object.assign(st, { stage: 'links', repo, name: old && old.name ? old.name : '', loading: true, result: null, linkCode: '', error: '', checked: new Set(), extra: [], history: [] });
    render();
    const my = ++seq;
    const r = await findRepoLinks(repo, hasLocal(repo));
    if (my !== seq || st.stage !== 'links') return;
    st.loading = false;
    if (r.ok) {
      st.result = r;
      st.repo = r.repo || repo;
    } else {
      st.result = { links: [], stack: null, folders: [] };
      st.linkCode = r.code || '';
      /* gh 가 없거나 로그인 전이면 빈 목록 안내가 대신 말한다 */
      st.error = NEEDS_GH.has(st.linkCode) ? '' : (r.error || '저장소를 읽지 못했어요') + ' — 주소는 아래에 직접 넣을 수 있어요';
    }
    st.history = historyFor(st.repo, st.result.links);
    allLinks().forEach((l, i) => { if (l.pick && !registered(l.url) && !elsewhere(l.url)) st.checked.add(i); });
    render();
  }
  function addExtra(raw) {
    const r = serviceUrl(raw);
    if (r.error) { st.error = r.error; render(); return false; }
    const n = allLinks().length;
    st.extra.push({ url: r.url, label: '', folder: '', source: 'manual', note: '' });
    st.checked.add(n);
    st.error = '';
    render();
    return true;
  }
  async function save() {
    const links = allLinks().filter((l, i) => st.checked.has(i) && !registered(l.url));
    if (setup && !links.length) { st.error = '주소를 하나 이상 고르거나 직접 넣어 주세요'; render(); return; }
    const btn = root.querySelector('[data-act="save"]');
    if (btn) btn.disabled = true;
    try {
      const store = await recordsReady;
      const stack = st.result && st.result.stack;
      await store.putProject({ repo: st.repo, name: st.name, hidden: false, addedAt: new Date().toISOString(), ...(stack ? { stack: stack.id, stackName: stack.name, stackWhy: stack.why } : {}) });
      const t0 = Date.now();
      for (const [i, l] of links.entries()) {
        const u = serviceUrl(l.url);
        if (u.error) continue;
        await store.putService({ url: u.url, name: l.folder || (!GENERIC_LABEL.test(l.label || '') ? l.label : ''), project: st.repo, folder: l.folder || '', addedAt: new Date(t0 - i * 1000).toISOString() });
      }
      if (st.result && st.result.folders) folderCache.set(st.repo.toLowerCase(), st.result.folders);
      onDone({ repo: st.repo, name: st.name || repoShort(st.repo), n: links.length });
    } catch (e) {
      st.error = '저장하지 못했어요 — 서버가 켜져 있는지 확인해 주세요';
      render();
    } finally { if (btn) btn.disabled = false; }
  }

  function repoListHtml() {
    if (st.loadingRepos) return '<p class="connect__msg">이 컴퓨터의 GitHub 계정으로 저장소 목록을 불러오는 중…</p>';
    const needGh = NEEDS_GH.has(st.reposCode);
    let head = '';
    if (needGh && !st.local) {
      head = `<div class="local-offer">
          <div><b>GitHub 연결 없이 바로 시작하기</b><span>이 컴퓨터에 받아 둔 저장소 폴더(문서 · 바탕화면 · GitHub 폴더 등)에서 찾아요. 처음 한 번 컴퓨터가 폴더 접근을 물어볼 수 있어요.</span></div>
          <button type="button" class="btn btn--solid btn--accent btn--md" data-act="local"${st.scanningLocal ? ' disabled' : ''}>${st.scanningLocal ? '찾는 중…' : '내 컴퓨터에서 찾기'}</button>
        </div>` + ghGuideHtml(st.reposCode);
    } else if (needGh) {
      head = `<p class="connect__note">GitHub 에 연결하지 않아 <b>내 컴퓨터에 받아 둔 저장소</b>만 보여요. 배포 기록까지 찾으려면 <button type="button" class="link-inline" data-act="guide">GitHub 연결</button>을 해 주세요.</p>${st.showGuide ? ghGuideHtml(st.reposCode) : ''}`;
    }
    if (st.scanningLocal && st.local === null && !needGh) return head + '<p class="connect__msg">내 컴퓨터에서 저장소 폴더를 찾는 중…</p>';
    const f = st.filter.trim().toLowerCase();
    const all = repoEntries();
    const list = all.filter((r) => !f || r.repo.toLowerCase().includes(f) || r.folders.some((x) => x.toLowerCase().includes(f))).slice(0, 40);
    const typed = cleanRepo(st.filter);
    const extra = typed && !all.some((r) => r.repo.toLowerCase() === typed.toLowerCase())
      ? `<li><button type="button" class="repo-item" data-repo="${esc(typed)}"><svg class="icon" aria-hidden="true"><use href="#i-repo"/></svg><span class="repo-item__name"><b>${esc(repoShort(typed))}</b><span>${esc(typed.split('/')[0])} · 직접 적은 저장소</span></span></button></li>` : '';
    const items = list.map((r) => {
      const sub = [r.repo.split('/')[0], r.localOnly && r.folders.length ? `폴더 ${r.folders.join(', ')}` : r.description || ''].filter(Boolean).join(' · ');
      const meta = [connected(r.repo) ? '<em>연결됨</em>' : '', r.folders.length ? '<em class="is-local">내 컴퓨터</em>' : '',
        r.localOnly ? '' : esc((r.private ? '비공개' : '공개') + (r.pushedAt ? ' · ' + ago(r.pushedAt) : ''))].join('');
      return `<li><button type="button" class="repo-item" data-repo="${esc(r.repo)}">
          <svg class="icon" aria-hidden="true"><use href="#i-repo"/></svg>
          <span class="repo-item__name"><b>${esc(repoShort(r.repo))}</b><span>${esc(sub)}</span></span>
          <span class="repo-item__meta">${meta}</span>
        </button></li>`;
    }).join('');
    const msgs = [];
    if (st.reposError && !needGh) msgs.push(`<p class="connect__msg is-bad">${esc(st.reposError)}. 위 칸에 owner/name 이나 GitHub 주소를 직접 적어도 돼요.</p>`);
    if (!needGh && st.repos && !st.repos.length && !st.reposError && !(st.local && st.local.length)) msgs.push('<p class="connect__msg">이 GitHub 계정으로 쓸 수 있는 저장소가 없어요. 저장소 관리자에게 초대를 받거나, 위 칸에 owner/name 을 적어 주세요.</p>');
    if (st.localWaiting && st.localWaiting.length) {
      const names = st.localWaiting.map((n) => FOLDER_KO[n] || n).join(' · ');
      msgs.push(`<p class="connect__msg is-wait">컴퓨터가 <b>${esc(names)}</b> 폴더에 접근해도 되는지 묻고 있어서 그 폴더는 건너뛰었어요. 화면에 뜬 창에서 허용한 뒤 <button type="button" class="link-inline" data-act="local">다시 찾기</button>를 눌러 주세요.</p>`);
    }
    if (st.local && !st.local.length && needGh && !(st.localWaiting && st.localWaiting.length)) msgs.push('<p class="connect__msg">내 컴퓨터의 문서 · 바탕화면 · GitHub 폴더에서 저장소를 찾지 못했어요. 위 칸에 owner/name 을 적거나 GitHub 에 연결해 주세요.</p>');
    if (f && !items && !extra && all.length) msgs.push('<p class="connect__msg">맞는 저장소가 없어요. owner/name 으로 적으면 바로 연결할 수 있어요.</p>');
    if (needGh && !st.local) msgs.push(`<p class="connect__msg">위 칸에 owner/name 을 적${setup ? '거나, 아래 \'저장소 없이 주소만 넣을게요\'로 시작해' : '어'}도 돼요.</p>`);
    const more = !needGh && st.repos && st.local === null
      ? `<button type="button" class="connect__more" data-act="local"${st.scanningLocal ? ' disabled' : ''}>${st.scanningLocal ? '내 컴퓨터에서 찾는 중…' : '목록에 없나요? 내 컴퓨터에 받아 둔 저장소에서 찾기'}</button>` : '';
    return head + msgs.join('') + (items || extra ? `<ul class="repo-list">${extra}${items}</ul>` : '') + more;
  }
  function renderList() {
    const el = root.querySelector('.connect__repos');
    if (el) el.innerHTML = repoListHtml();
  }
  function linksHtml() {
    if (st.loading) return '<div class="connect__loading" role="status"><span class="spin" aria-hidden="true"></span><div><b>배포 주소를 찾는 중…</b><span>저장소 홈페이지 · 배포 기록 · README · 워크플로 · hosts.json 을 보고 있어요</span></div></div>';
    const links = allLinks();
    const rows = links.map((l, i) => {
      const done = registered(l.url);
      const src = l.source === 'deploy' ? `배포 기록 · ${l.label}` : l.source === 'file' ? (l.note || '저장소 파일').split(' · ')[0] : SOURCE_NAME[l.source] || '';
      const other = !done && elsewhere(l.url);
      return `<li><label class="link-item${done ? ' is-done' : ''}">
          <input type="checkbox" data-i="${i}" ${st.checked.has(i) || done ? 'checked' : ''} ${done ? 'disabled' : ''}>
          <span class="link-item__main"><b>${esc(titleOf(l))}</b>${titleOf(l) !== shortUrl(l.url) ? `<span class="link-item__url">${esc(shortUrl(l.url))}</span>` : ''}${l.note && l.source !== 'file' ? `<span class="link-item__note">${esc(l.note)}</span>` : ''}</span>
          <span class="link-item__tags">${done ? '<em>등록됨</em>' : ''}${other ? `<span title="체크하면 이 프로젝트로 옮겨요">${esc(repoShort(other))}에 묶임</span>` : ''}${l.folder ? `<span>${esc(l.folder)}/</span>` : ''}<span class="link-item__src" title="${esc(l.note || '')}">${esc(src)}</span></span>
        </label></li>`;
    }).join('');
    const foundNone = st.result && !st.result.links.length && st.history.length
      ? '<p class="connect__note">저장소에서는 배포 주소를 찾지 못했어요. 대신 <b>이미 검사한 주소</b>를 이 프로젝트에 묶을 수 있어요.</p>' : '';
    const empty = links.length ? ''
      : NEEDS_GH.has(st.linkCode) ? `<p class="connect__empty">이 컴퓨터가 GitHub 에 연결되지 않아 저장소를 읽지 못했어요. 주소를 아래에 직접 넣어 주세요 — 저장소 이름은 그대로 연결돼요.${st.linkCode === 'no-gh' ? ' GitHub CLI 를 설치하면 다음부터 주소를 찾아 와요.' : ' gh auth login 으로 로그인하면 다음부터 주소를 찾아 와요.'}</p>`
      : '<p class="connect__empty">이 저장소에서는 배포 주소를 찾지 못했어요. 주소를 아래에 직접 넣어 주세요 — 개발 중인 화면(localhost)도 돼요.</p>';
    return foundNone + (rows ? `<ul class="link-list">${rows}</ul>` : '') + empty;
  }
  function render() {
    const kicker = setup ? `<p class="setup__kicker">${st.stage === 'repo' ? '2 / 3 · 프로젝트 저장소' : '3 / 3 · 검사할 주소'}</p>` : '';
    const steps = setup ? `<p class="step-dots" aria-hidden="true"><i></i><i${st.stage === 'repo' ? ' class="is-on"' : ''}></i><i${st.stage === 'links' ? ' class="is-on"' : ''}></i></p>` : '';
    if (st.stage === 'repo') {
      root.innerHTML = `${kicker}
        <${H} class="setup__title connect__title" tabindex="-1">어떤 프로젝트를 검사할까요?</${H}>
        <p class="setup__lead">GitHub 저장소를 고르면 그 저장소에서 배포된 주소를 찾아 와요.<br>수정 요청도 이 저장소로 보내게 돼요.</p>
        <form class="connect__search" novalidate>
          <div class="field"><svg class="field__icon" aria-hidden="true"><use href="#i-search"/></svg><input type="text" spellcheck="false" autocomplete="off" placeholder="저장소 이름으로 찾기 · owner/name · GitHub 주소" aria-label="저장소 찾기" value="${esc(st.filter)}"></div>
        </form>
        <div class="connect__repos">${repoListHtml()}</div>
        <p class="setup__err" role="alert"${st.error ? '' : ' hidden'}>${esc(st.error)}</p>
        <div class="setup__btns">
          <button type="button" class="btn btn--outline btn--assistive btn--lg" data-act="back">${setup ? '이전' : '닫기'}</button>
          ${setup ? '<button type="button" class="connect__manual" data-act="manual">저장소 없이 주소만 넣을게요</button>' : ''}
        </div>${steps}`;
      const input = root.querySelector('.connect__search input');
      input.addEventListener('input', () => { st.filter = input.value; st.error = ''; renderList(); });
      root.querySelector('.connect__search').addEventListener('submit', (e) => {
        e.preventDefault();
        const f = st.filter.trim().toLowerCase();
        const list = (st.repos || []).filter((r) => r.repo.toLowerCase().includes(f));
        if (cleanRepo(st.filter)) pickRepo(st.filter);
        else if (f && list.length === 1) pickRepo(list[0].repo);
        else { st.error = f ? '목록에서 저장소를 누르거나 owner/name 으로 적어 주세요' : '저장소를 골라 주세요'; render(); }
      });
      requestAnimationFrame(() => { const i = root.querySelector('.connect__search input'); if (i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } });
    } else {
      const stack = st.result && st.result.stack;
      const n = allLinks().filter((l, i) => st.checked.has(i) && !registered(l.url)).length;
      const saveLabel = setup ? (n ? `${n}개 등록하고 시작하기` : '등록하고 시작하기') : (n ? `연결하고 주소 ${n}개 등록` : '프로젝트만 연결');
      root.innerHTML = `${kicker}
        <${H} class="setup__title connect__title" tabindex="-1">검사할 주소를 고르세요</${H}>
        <p class="setup__lead">${st.loading || (st.result && st.result.links.length)
          ? `<b>${esc(st.repo)}</b>에서 찾은 주소예요. 갤럭시 폰에서 여는 화면을 골라 주세요.`
          : st.history.length ? `<b>${esc(st.repo)}</b>에 묶을 주소를 골라 주세요. 갤럭시 폰에서 여는 화면이면 돼요.`
          : `<b>${esc(st.repo)}</b>에 묶을 주소를 넣어 주세요. 갤럭시 폰에서 여는 화면이면 돼요.`}</p>
        ${st.result && st.result.source === 'local' ? `<p class="connect__note">GitHub 에 연결하지 않아 <b>내 컴퓨터에 받아 둔 폴더</b>의 파일(README · hosts.json · 워크플로 등)에서 찾았어요. 그 폴더에 지금 열려 있는 브랜치 기준이에요. GitHub 에 연결하면 기본 브랜치 · 배포 기록 · 홈페이지 칸으로 찾아요.</p>` : ''}
        <div class="connect__proj">
          <label class="connect__name"><span>프로젝트 이름</span><span class="field"><input type="text" maxlength="40" value="${esc(st.name)}" placeholder="${esc(repoShort(st.repo))}"></span></label>
          ${stack ? `<p class="connect__stack"><span>스택</span><b>${esc(stack.name)}</b><small>${esc(stack.why || '')}</small></p>` : ''}
        </div>
        <div class="connect__links">${linksHtml()}</div>
        <form class="connect__add" novalidate>
          <div class="field"><svg class="field__icon" aria-hidden="true"><use href="#i-link"/></svg><input type="text" inputmode="url" spellcheck="false" placeholder="주소 직접 추가 — https://… 또는 localhost:3000" aria-label="주소 직접 추가"></div>
          <button type="submit" class="btn btn--outline btn--secondary btn--md">추가</button>
        </form>
        <p class="connect__hint">localhost 주소는 그때 이 컴퓨터의 그 포트에 켜져 있는 화면이 열려요. 다른 프로젝트가 같은 포트를 쓰고 있으면 그 화면이 떠요.</p>
        <p class="setup__err" role="alert"${st.error ? '' : ' hidden'}>${esc(st.error)}</p>
        <div class="setup__btns">
          <button type="button" class="btn btn--outline btn--assistive btn--lg" data-act="repo">이전</button>
          <button type="button" class="btn btn--solid btn--accent btn--lg" data-act="save"${st.loading ? ' disabled' : ''}>${esc(saveLabel)}</button>
        </div>${steps}`;
      root.querySelector('.connect__name input').addEventListener('input', (e) => { st.name = e.target.value.trim(); });
      root.querySelectorAll('.link-item input[type=checkbox]').forEach((c) => c.addEventListener('change', () => {
        const i = +c.dataset.i;
        if (c.checked) st.checked.add(i); else st.checked.delete(i);
        const b = root.querySelector('[data-act="save"]');
        const n2 = allLinks().filter((l, k) => st.checked.has(k) && !registered(l.url)).length;
        if (b) b.textContent = setup ? (n2 ? `${n2}개 등록하고 시작하기` : '등록하고 시작하기') : (n2 ? `연결하고 주소 ${n2}개 등록` : '프로젝트만 연결');
      }));
      root.querySelector('.connect__add').addEventListener('submit', (e) => {
        e.preventDefault();
        const i = e.target.querySelector('input');
        if (!i.value.trim()) { i.focus(); return; }
        if (addExtra(i.value.trim())) root.querySelector('.connect__add input').focus();
      });
    }
  }
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-repo], [data-act]');
    if (!b || !root.contains(b)) return;
    if (b.dataset.repo) { pickRepo(b.dataset.repo); return; }
    const act = b.dataset.act;
    if (act === 'back') onBack();
    else if (act === 'manual') onManual();
    else if (act === 'repo') { st.stage = 'repo'; st.error = ''; seq++; render(); loadRepos(); }
    else if (act === 'save') save();
    else if (act === 'recheck') { Object.assign(st, { repos: null, reposError: '', reposCode: '' }); loadRepos(); }
    else if (act === 'local') scanLocal(st.local !== null);
    else if (act === 'guide') { st.showGuide = !st.showGuide; renderList(); }
    else if (act === 'copy') {
      navigator.clipboard.writeText(b.dataset.copy || '').then(() => { b.textContent = '복사됨'; setTimeout(() => { b.textContent = '복사'; }, 1500); }).catch(() => {});
    }
  });
  return { open, focus: () => { const t = root.querySelector('.connect__title'); if (t) t.focus(); } };
}
const folderCache = new Map();

/* ── 처음 설정 — ① 소개 ② 저장소 ③ 주소 (또는 저장소 없이 주소만) ── */
const setupConnect = connectPanel($('#setup-connect'), {
  setup: true,
  onBack: () => showSetup(1),
  onManual: () => showSetup('manual'),
  onDone: ({ name, n }) => showHome(`${eul(name)} 연결하고 주소 ${n}개를 등록했어요. 카드를 눌러 첫 비교를 시작해 보세요.`)
});
function showSetup(step = 1) {
  document.body.classList.remove('is-home');
  document.body.classList.add('is-landing');
  $('#home').hidden = true;
  $('#landing').hidden = false;
  $('#setup-intro').hidden = step !== 1;
  $('#setup-connect').hidden = step !== 2;
  $('#setup').hidden = step !== 'manual';
  if (step === 1) { example.start(); $('#setup-go').focus(); return; }
  example.stop();
  if (step === 2) setupConnect.open();
  else {
    if (!$('#setup-rows').children.length) addSetupRow();
    $('#setup .setup__title').focus();
  }
}
function addSetupRow(focus = false) {
  const rows = $('#setup-rows');
  if (rows.children.length >= 8) return;
  const n = rows.children.length + 1;
  const li = document.createElement('li');
  li.className = 'setup__row';
  li.innerHTML = `
    <div class="field setup__url"><svg class="field__icon" aria-hidden="true"><use href="#i-link"/></svg><input type="text" inputmode="url" autocomplete="url" spellcheck="false" placeholder="https://우리-서비스.com" aria-label="서비스 주소 ${n}"></div>
    <div class="field setup__name"><input type="text" maxlength="40" placeholder="이름 (선택) — 예: 이벤트 앱" aria-label="서비스 이름 ${n}"></div>
    <button type="button" class="btn btn--text btn--assistive btn--md btn--icon setup__rm" aria-label="${n}번째 줄 지우기"><svg class="icon" aria-hidden="true"><use href="#i-close"/></svg></button>`;
  li.querySelector('.setup__rm').addEventListener('click', () => {
    li.remove();
    if (!rows.children.length) addSetupRow(true);
    syncSetupRows();
  });
  li.querySelector('.setup__url input').addEventListener('input', () => { li.classList.remove('is-bad'); $('#setup-err').hidden = true; });
  rows.append(li);
  syncSetupRows();
  if (focus) li.querySelector('input').focus();
}
function syncSetupRows() {
  const rows = [...$('#setup-rows').children];
  rows.forEach((li) => { li.querySelector('.setup__rm').hidden = rows.length === 1; });
  $('#setup-more').hidden = rows.length >= 8;
}
$('#setup-go').addEventListener('click', () => showSetup(2));
$('#setup-back').addEventListener('click', () => showSetup(2));
$('#setup-more').addEventListener('click', () => addSetupRow(true));
$('#setup').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#setup-err');
  const picks = [];
  let bad = null;
  for (const li of $('#setup-rows').children) {
    const raw = li.querySelector('.setup__url input').value.trim();
    const name = li.querySelector('.setup__name input').value.trim();
    li.classList.remove('is-bad');
    if (!raw) continue;
    const r = serviceUrl(raw);
    if (r.error) { li.classList.add('is-bad'); bad = bad || { li, msg: r.error }; continue; }
    picks.push({ url: r.url, name });
  }
  if (bad) { err.textContent = bad.msg; err.hidden = false; bad.li.querySelector('input').focus(); return; }
  if (!picks.length) { err.textContent = '주소를 하나 이상 넣어 주세요'; err.hidden = false; $('#setup-rows input').focus(); return; }
  const btn = $('#setup-save');
  btn.disabled = true;
  try {
    const r = await recordsReady;
    /* 홈은 최근 것부터 — 적은 순서대로 보이게 첫 줄을 가장 나중 시각으로 */
    const t0 = Date.now();
    for (const [i, p] of picks.entries()) await r.putService({ ...p, addedAt: new Date(t0 - i * 1000).toISOString() });
    const n = new Set(picks.map((p) => serviceOf(p.url))).size;
    showHome(`주소 ${n}개를 등록했어요. 카드를 눌러 첫 비교를 시작해 보세요.`);
  } catch (e2) {
    err.textContent = '저장하지 못했어요 — 서버가 켜져 있는지 확인해 주세요'; err.hidden = false;
  } finally { btn.disabled = false; }
});

/* ── 홈 — 프로젝트별 묶음 ── */
const TONE_CLASS = { neutral: '', negative: ' is-negative', cautionary: ' is-cautionary', positive: ' is-positive' };
function initialOf(name) { return (String(name).replace(/^https?:\/\//, '').trim()[0] || '?').toUpperCase(); }
function hueOf(s) { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
let homeGroups = [];
let homeCards = [];
function showHome(note = '') {
  document.body.classList.remove('is-landing');
  document.body.classList.add('is-home');
  $('#landing').hidden = true;
  $('#home').hidden = false;
  example.stop();
  showUrl('');
  renderHome();
  const el = $('#home-note');
  el.textContent = note;
  el.hidden = !note;
}
function cardHtml(c, i, now) {
  const st = STATUS[c.status];
  const tag = c.status === 'remaining' ? `${st.label} ${c.last.after}` : st.label;
  const when = c.lastAt ? `${ago(c.lastAt, now)} 비교` : '등록만 했어요';
  const shown = shortUrl(c.url);
  return `<li class="svc${c.attention ? ' is-attention' : ''}">
      <button type="button" class="svc__open" data-i="${i}" aria-label="${esc(c.name)} 비교하기">
        <span class="svc__top">
          <span class="svc__mark" style="--h:${hueOf(c.service)}" aria-hidden="true">${esc(initialOf(c.name))}</span>
          <span class="svc__tag${TONE_CLASS[st.tone]}">${esc(tag)}</span>
        </span>
        <b class="svc__name">${esc(c.name)}</b>
        ${shown !== c.name ? `<span class="svc__url">${esc(shown)}</span>` : ''}
        ${c.last && c.last.screen && c.last.screen !== c.name ? `<span class="svc__screen" title="마지막으로 비교했을 때 열린 화면의 제목">열린 화면 · ${esc(c.last.screen)}</span>` : ''}
        <span class="svc__line">${esc(summaryLine(c))}</span>
        <span class="svc__meta">${LOCAL_HOST.test(c.service) ? '<span class="svc__local" title="이 컴퓨터에서 지금 그 포트에 켜져 있는 화면이 열려요">내 컴퓨터</span>' : ''}${c.folder ? `<span>${esc(c.folder)}/</span>` : ''}<span>${esc(when)}</span>${c.inspections ? `<span>검사 ${c.inspections}번</span>` : ''}${c.last && c.last.outcome === 'ok' && !c.judged ? '<span>실기기 대조 전</span>' : ''}</span>
        <span class="svc__go" aria-hidden="true">비교하기 →</span>
      </button>
      <button type="button" class="svc__edit" data-i="${i}" aria-label="${esc(c.name)} 고치기" title="이름 · 주소 · 프로젝트 고치기"><svg class="icon" aria-hidden="true"><use href="#i-edit"/></svg></button>
    </li>`;
}
function renderHome() {
  homeGroups = records ? groupServices(records.data) : [];
  homeCards = homeGroups.flatMap((g) => g.cards);
  const now = Date.now();
  const nProj = homeGroups.filter((g) => g.project).length;
  const need = homeCards.filter((c) => c.attention).length;
  const fresh = homeCards.filter((c) => c.status === 'new').length;
  const parts = [];
  if (nProj) parts.push(`프로젝트 ${nProj}개`);
  if (homeCards.length) parts.push(`주소 ${homeCards.length}개`);
  if (need) parts.push(`손볼 곳이 있는 주소 ${need}개`);
  else if (fresh) parts.push(`아직 비교 전 ${fresh}개`);
  else if (homeCards.length) parts.push('모두 괜찮아요');
  $('#home-sub').textContent = parts.join(' · ');
  $('#home-empty').hidden = homeGroups.length > 0;
  let k = 0;
  $('#pgroups').innerHTML = homeGroups.map((g, gi) => {
    const p = g.project;
    const name = p ? (p.name || repoShort(p.repo)) : '저장소 연결 안 된 주소';
    const meta = p
      ? `<a href="https://github.com/${esc(p.repo)}" target="_blank" rel="noopener">${esc(p.repo)}</a>${p.stackName ? ` · ${esc(p.stackName)}` : ''} · 주소 ${g.cards.length}개`
      : (records && (records.data.projects || []).some((x) => !x.hidden)
        ? '카드의 연필 단추로 프로젝트를 정하면 수정 요청이 그 저장소로 가요'
        : '위의 프로젝트 연결로 저장소를 이으면, 이 주소도 그 자리에서 같이 묶을 수 있어요');
    const cards = g.cards.map((c) => cardHtml(c, k++, now)).join('');
    return `<section class="pgroup${p ? '' : ' is-loose'}" aria-label="${esc(name)}">
        <header class="pgroup__head">
          <span class="pgroup__icon" aria-hidden="true"><svg class="icon"><use href="#${p ? 'i-repo' : 'i-link'}"/></svg></span>
          <div class="pgroup__id"><h2 class="pgroup__name">${esc(name)}${g.attention ? `<span class="pgroup__badge">손볼 곳 ${g.attention}</span>` : ''}</h2><p class="pgroup__meta">${meta}</p></div>
          ${p ? `<div class="pgroup__actions">
            <button type="button" class="btn btn--text btn--assistive btn--sm" data-g="${gi}" data-act="find"><svg class="icon" aria-hidden="true"><use href="#i-search"/></svg>주소 찾기</button>
            <button type="button" class="pgroup__edit" data-g="${gi}" data-act="edit" aria-label="${esc(name)} 프로젝트 고치기" title="프로젝트 고치기"><svg class="icon" aria-hidden="true"><use href="#i-edit"/></svg></button>
          </div>` : ''}
        </header>
        ${cards ? `<ul class="svcs">${cards}</ul>` : `<div class="pgroup__empty"><span>아직 등록한 주소가 없어요.</span><button type="button" class="link-btn" data-g="${gi}" data-act="find">저장소에서 주소 찾기</button></div>`}
      </section>`;
  }).join('');
}
$('#pgroups').addEventListener('click', (e) => {
  const open = e.target.closest('.svc__open');
  if (open) { try { enter(normalize(homeCards[+open.dataset.i].url), { push: true }); } catch (err) { /* 등록할 때 이미 걸렀다 */ } return; }
  const edit = e.target.closest('.svc__edit');
  if (edit) { openServiceDialog(homeCards[+edit.dataset.i]); return; }
  const act = e.target.closest('[data-act]');
  if (!act) return;
  const g = homeGroups[+act.dataset.g];
  if (!g || !g.project) return;
  if (act.dataset.act === 'find') openConnect(g.project.repo);
  else if (act.dataset.act === 'edit') openProjectDialog(g);
});

/* ── 프로젝트 연결 창 ── */
const connectDlg = $('#connect-dlg');
const dlgConnect = connectPanel($('#connect-dlg-body'), {
  onBack: () => connectDlg.close(),
  onManual: () => {},
  onDone: ({ name, n }) => { connectDlg.close(); showHome(n ? `${eul(name)} 연결하고 주소 ${n}개를 등록했어요.` : `${eul(name)} 연결했어요. 주소는 '주소 찾기'나 '주소 추가'로 넣을 수 있어요.`); }
});
function openConnect(repo = '') {
  connectDlg.showModal();
  dlgConnect.open(repo);
}
$('#proj-add').addEventListener('click', () => openConnect());

/* ── 프로젝트 고치기 ── */
const peDlg = $('#pe-dlg');
let peGroup = null;
function openProjectDialog(g) {
  peGroup = g;
  $('#pe-repo').textContent = g.project.repo;
  $('#pe-name').value = g.project.name || '';
  $('#pe-name').placeholder = repoShort(g.project.repo);
  peDlg.showModal();
  $('#pe-name').focus();
}
$('#pe-cancel').addEventListener('click', () => peDlg.close());
$('#pe-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!peGroup) return;
  await (await recordsReady).putProject({ repo: peGroup.project.repo, name: $('#pe-name').value.trim() });
  peDlg.close();
  showHome();
});
$('#pe-hide').addEventListener('click', async () => {
  if (!peGroup) return;
  const store = await recordsReady;
  await store.putProject({ repo: peGroup.project.repo, hidden: true });
  for (const c of peGroup.cards) await store.putService({ url: c.url, hidden: true });
  peDlg.close();
  showHome(`${eul(peGroup.project.name || repoShort(peGroup.project.repo))} 홈에서 뺐어요. 검사 기록은 그대로 남아요.`);
});

/* ── 주소 추가 · 고치기 ── */
const svcDlg = $('#svc-dlg');
let editing = null;
function fillProjectSelect(selected = '') {
  const projects = records ? (records.data.projects || []).filter((p) => !p.hidden) : [];
  $('#svc-project').innerHTML = `<option value="">연결 안 함</option>` + projects.map((p) => `<option value="${esc(p.repo)}"${p.repo.toLowerCase() === String(selected).toLowerCase() ? ' selected' : ''}>${esc(p.name || repoShort(p.repo))} — ${esc(p.repo)}</option>`).join('');
  syncFolders();
}
function syncFolders() {
  const folders = folderCache.get(String($('#svc-project').value).toLowerCase()) || [];
  $('#svc-folders').innerHTML = folders.map((f) => `<option value="${esc(f)}">`).join('');
}
$('#svc-project').addEventListener('change', syncFolders);
function openServiceDialog(card = null) {
  editing = card;
  $('#svc-dlg-title').textContent = card ? '주소 고치기' : '주소 추가';
  $('#svc-url').value = card ? card.url : '';
  $('#svc-name').value = card && card.named ? card.name : '';
  const firstProject = records && (records.data.projects || []).find((p) => !p.hidden);
  fillProjectSelect(card ? card.project : (firstProject ? firstProject.repo : ''));
  $('#svc-folder').value = card ? card.folder || '' : '';
  $('#svc-hide').hidden = !card;
  $('#svc-err').hidden = true;
  svcDlg.showModal();
  (card ? $('#svc-name') : $('#svc-url')).focus();
}
$('#svc-add').addEventListener('click', () => openServiceDialog());
$('#svc-cancel').addEventListener('click', () => svcDlg.close());
$('#svc-url').addEventListener('input', () => { $('#svc-err').hidden = true; });
$('#svc-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#svc-err');
  if (!$('#svc-url').value.trim()) { err.textContent = '주소를 넣어 주세요'; err.hidden = false; $('#svc-url').focus(); return; }
  const r = serviceUrl($('#svc-url').value.trim());
  if (r.error) { err.textContent = r.error; err.hidden = false; $('#svc-url').focus(); return; }
  try {
    const store = await recordsReady;
    /* 주소의 서비스(호스트)를 바꿨으면 예전 카드는 홈에서 뺀다 — 검사 기록은 그대로 */
    if (editing && serviceOf(r.url) !== editing.service) await store.putService({ url: editing.url, hidden: true });
    const saved = await store.putService({
      url: r.url,
      name: $('#svc-name').value.trim(),
      project: $('#svc-project').value,
      folder: cleanFolder($('#svc-folder').value),
      addedAt: new Date().toISOString()
    });
    if (!saved) { err.textContent = '주소는 60개까지 둘 수 있어요'; err.hidden = false; return; }
    svcDlg.close();
    showHome(editing ? '' : `${eul(saved.name || saved.service)} 추가했어요.`);
  } catch (e2) { err.textContent = '저장하지 못했어요 — 서버가 켜져 있는지 확인해 주세요'; err.hidden = false; }
});
$('#svc-hide').addEventListener('click', async () => {
  if (!editing) return;
  try {
    await (await recordsReady).putService({ url: editing.url, name: editing.named ? editing.name : '', hidden: true });
    svcDlg.close();
    showHome(`${eul(editing.name)} 홈에서 뺐어요. 검사 기록은 그대로 남아요.`);
  } catch (e) { $('#svc-err').textContent = '빼지 못했어요'; $('#svc-err').hidden = false; }
});

const start = new URLSearchParams(location.search).get('url');
let first = null;
if (start) { try { first = normalize(start); } catch (e) { first = null; } }
if (first) {
  enter(first);
} else {
  /* 기록을 읽을 때까지 잠깐 빈 화면 — 내 컴퓨터 서버라 금방 온다 */
  document.body.classList.add('is-landing', 'is-booting');
  recordsReady.then((r) => {
    document.body.classList.remove('is-booting');
    if (isFirstRun(r.data)) showSetup(1); else showHome();
  });
}
