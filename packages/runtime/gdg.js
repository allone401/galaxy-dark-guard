/*! Galaxy Dark Guard runtime v0.1.0 · MIT
 *
 * 삼성 인터넷 '어둡게 보기'(강제 다크)는 밝은 칠을 거의 다 어둡게 누른다 — CSS 색 · 그라데이션 · SVG · <img> · 연한 회색 글자.
 * 실기기(Galaxy S26 FE · 삼성 인터넷 29.0, 2026-10-28)에서 **캔버스에 그린 것만은 원래 색 그대로** 남았다.
 * 그래서 삼성 인터넷에서만 꼭 밝아야 하는 면을 캔버스로 한 번 더 칠한다. 아이폰 · 크롬은 아무것도 바뀌지 않는다.
 *
 * 쓰는 법 — <head> 맨 위에 (defer 없이) 넣는다. 그래야 첫 화면부터 <html class="is-samsung"> 이 붙는다.
 *   <link rel="stylesheet" href="gdg.css">
 *   <script src="gdg.js"></script>
 * 대상 표시 — 속성으로:  <button data-gdg="face" style="--face:#FEE500">  또는 선택자로:  GDG.init({ faces: '.btn-cta' })
 *   face  밝은 단색 면 — 밑에 캔버스를 깔아 --face 색으로 칠한다
 *   logo  밝은 그림(<img>) — 같은 그림을 그린 캔버스로 바꿔 끼운다
 *   icon  흰 로고 그림(<img>) — 흰 캔버스를 그림 모양 마스크로 자른다 (--icon 색)
 *   tint  정확한 연한 색 글자 — 글자를 캔버스에 그리고 원래 글자는 투명하게 둔다 (--tint 색)
 *   dim   어두운 막 — 막을 캔버스에 그리고 [data-gdg-hole] 자리를 매 프레임 지운다 (--dim, --dim-alpha)
 *
 * 사례: https://crosslab-uiux-hub.vercel.app/#galaxy-dark
 */
(function () {
  'use strict';
  if (typeof window === 'undefined' || window.GDG) return;

  var doc = document;
  var html = doc.documentElement;
  var script = doc.currentScript;
  var params = new URLSearchParams(location.search);
  /* 비교 뷰어 모드 — orig(시안) · ios(아이폰) · sim(갤럭시 어둡게 보기 + 대응) · sim-nofix(대응 끄고 어둡게 보기) */
  var mode = params.get('gdg');
  var MODES = { orig: 1, ios: 1, sim: 1, 'sim-nofix': 1 };
  /* 뷰어 칸 안에서 다른 페이지로 넘어가도 모드를 잃지 않게 — 뷰어가 iframe 이름을 "gdg:모드"로 준다 */
  if (!MODES[mode] && window.parent !== window && /^gdg:/.test(window.name)) mode = window.name.slice(4);
  if (!MODES[mode]) mode = null;

  var UA = {
    samsung: 'Mozilla/5.0 (Linux; Android 16; SM-S731N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36',
    android: 'Mozilla/5.0 (Linux; Android 16; SM-S731N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Mobile Safari/537.36',
    ios: 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1'
  };
  /* 사이트가 스스로 UA 로 나누는 코드도 같은 길을 타도록 — 뷰어 모드에서만. sim-nofix 는 "대응 전"이라 삼성 UA 를 숨긴다 */
  var fakeUA = mode === 'sim' ? UA.samsung : mode === 'sim-nofix' ? UA.android : mode === 'ios' ? UA.ios : null;
  if (fakeUA) {
    try { Object.defineProperty(navigator, 'userAgent', { get: function () { return fakeUA; }, configurable: true }); } catch (e) { /* 못 바꾸면 그대로 */ }
  }

  var realSamsung = /SamsungBrowser\//.test(navigator.userAgent);
  /* sim-nofix 는 "대응 전" 화면이라 is-samsung 을 붙이지 않는다. ?gdg-force=samsung 은 크롬에서 칠 동작만 볼 때 */
  var isSamsung = mode === 'sim-nofix' ? false : (realSamsung || mode === 'sim' || params.get('gdg-force') === 'samsung');
  if (isSamsung) html.classList.add('is-samsung');

  var DEFAULTS = {
    faces: '[data-gdg~="face"]',
    logos: '[data-gdg~="logo"]',
    icons: '[data-gdg~="icon"]',
    tints: '[data-gdg~="tint"]',
    dims: '[data-gdg~="dim"]',
    svgCopies: null,       // { from: 'assets/', to: 'assets/fd/', files: ['assets/a.svg', ...] }
    viewerOrigins: [],     // 비교 뷰어 주소 — 이 주소에서 띄운 iframe 만 스크롤 · 클릭 동기화 명령을 받는다
    auto: true
  };
  var config = {};
  Object.keys(DEFAULTS).forEach(function (k) { config[k] = DEFAULTS[k]; });

  var GDG = {
    version: '0.1.0',
    mode: mode,
    isSamsung: isSamsung,
    fdark: null,          // 어둡게 보기 검사값 (흰색 255 — 실기기 어둡게 보기 179)
    config: config,
    init: init,
    refresh: function () { if (started) scan(doc.body); },
    probe: probe
  };
  window.GDG = GDG;

  /* ─────────── 어둡게 보기 알아채기 ───────────
     강제 다크는 페이지에 "라이트"라고 답해 CSS(prefers-color-scheme)로는 모른다. 흰 SVG 를 캔버스에 그려 다시 읽으면
     어둡게 바뀐 값이 나온다(실기기 179). 250 미만이면 <html class="is-fdark">. */
  function probe(cb) {
    var img = new Image();
    img.onload = function () {
      var v = 255;
      try {
        var c = doc.createElement('canvas');
        c.width = c.height = 4;
        var x = c.getContext('2d');
        x.drawImage(img, 0, 0);
        v = x.getImageData(1, 1, 1, 1).data[0];
      } catch (e) { /* 못 재면 그대로 */ }
      GDG.fdark = v;
      if (v < 250) html.classList.add('is-fdark');
      if (cb) cb(v);
    };
    img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><path d="M0 0H4V4H0Z" fill="#fff"/></svg>');
  }
  probe();

  /* ─────────── 캔버스 칠 ─────────── */
  var painters = [];   // 화면 배율이 바뀌면 다시 칠할 함수들

  function dpr() { return window.devicePixelRatio || 1; }
  function cssVar(el, name) { return getComputedStyle(el).getPropertyValue(name).trim(); }
  function makeCanvas(cls) {
    var cv = doc.createElement('canvas');
    cv.className = cls;
    cv.setAttribute('aria-hidden', 'true');
    return cv;
  }
  /* 자식 캔버스가 상자를 덮도록 — 이미 자리 잡은 요소(absolute 등)는 건드리지 않는다 */
  function host(el) {
    el.classList.add('gdg-host');
    if (getComputedStyle(el).position === 'static') el.style.position = 'relative';
  }

  /* 캔버스를 그 자리 크기(화면 픽셀)로 맞춰 한 색으로 칠한다 — 1×1 을 늘려 쓰면 가장자리가 번져 버튼이 뭉개져 보였다.
     숨은 화면 속 요소는 처음에 0 이니 크기가 바뀔 때마다 다시 칠한다. */
  function fill(cv, getColor) {
    var last = '';
    var paint = function (force) {
      var r = cv.getBoundingClientRect();
      var w = Math.max(1, Math.round(r.width * dpr()));
      var h = Math.max(1, Math.round(r.height * dpr()));
      var color = getColor();
      if (!force && cv.width === w && cv.height === h && last === color) return;
      cv.width = w;
      cv.height = h;
      last = color;
      var x = cv.getContext('2d');
      x.clearRect(0, 0, w, h);
      if (!color) return;   // 이 상태에는 칠할 색이 없다(꺼진 토글 등) — 비워 둔다
      x.fillStyle = color;
      x.fillRect(0, 0, w, h);
    };
    paint(true);
    new ResizeObserver(function () { paint(false); }).observe(cv);
    painters.push(paint);
    return paint;
  }

  function face(el) {
    if (el.querySelector(':scope > canvas.gdg-face')) return;
    var read = function () { return el.getAttribute('data-gdg-face') || cssVar(el, '--face'); };
    host(el);
    var cv = makeCanvas('gdg-face');
    el.prepend(cv);
    var paint = fill(cv, read);
    /* 켜짐 · 꺼짐처럼 상태가 바뀌면 --face 도 바뀐다 — 다시 읽어 칠한다 */
    new MutationObserver(function () { paint(false); }).observe(el, { attributes: true, attributeFilter: ['class', 'style', 'data-gdg-face'] });
  }

  /* logo 는 래스터 그림(PNG · WebP)용이다. SVG 는 캔버스에 옮겨 그려도 어둡게 보기가 같이 누른다(흰 → 179 — 위 probe 가 재는 바로 그 현상,
     폴드 실기기 12-08). 그래도 그리긴 하되 콘솔에 알린다 — 한 색이면 icon(마스크), 여러 색이면 PNG · WebP 사본으로 */
  function warnSvgLogo(img) {
    var u = img.currentSrc || img.src || '';
    if (!/^data:image\/svg\+xml/i.test(u) && !/\.svg(?:[?#]|$)/i.test(u)) return;
    if (window.console && console.warn) console.warn('[gdg] SVG 는 캔버스로 옮겨도 어둡게 보기에서 눌려요 — 한 색이면 data-gdg="icon", 여러 색이면 PNG · WebP 사본에 data-gdg="logo" 를 쓰세요:', u.slice(0, 120));
  }
  function logo(img) {
    if (img.tagName !== 'IMG' || img.dataset.gdgDone) return;
    img.dataset.gdgDone = '1';
    warnSvgLogo(img);
    var draw = function () {
      var cv = doc.createElement('canvas');
      cv.className = img.className + ' gdg-logo';   // 자리 · 크기 · 애니메이션은 같은 클래스가 맡는다
      /* data- 속성도 옮긴다 — 그 속성으로 요소를 찾는 JS · CSS 가 교체 뒤에도 잡도록 */
      for (var i = 0; i < img.attributes.length; i++) {
        var a = img.attributes[i];
        if (a.name.indexOf('data-') === 0 && a.name !== 'data-gdg-done') cv.setAttribute(a.name, a.value);
      }
      var st = img.getAttribute('style');
      if (st) cv.setAttribute('style', st);
      /* 해상도 — 보이는 크기(offset, 기울기 · 회전 빼고) × 화면 배율, 원본보다 작게는 그리지 않는다. 크기가 바뀌면 다시 그린다 */
      var paint = function () {
        var k = window.devicePixelRatio || 1;
        var w = Math.max(img.naturalWidth, Math.round(cv.offsetWidth * k));
        var h = Math.max(img.naturalHeight, Math.round(cv.offsetHeight * k));
        if (!w || !h || (cv.width === w && cv.height === h && cv.getAttribute('data-gdg-painted'))) return;
        cv.width = w;
        cv.height = h;
        cv.setAttribute('data-gdg-painted', '1');
        cv.getContext('2d').drawImage(img, 0, 0, w, h);
      };
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
      cv.getContext('2d').drawImage(img, 0, 0);
      if (img.hasAttribute('width')) cv.style.width = img.getAttribute('width') + 'px';
      if (img.hasAttribute('height')) cv.style.height = img.getAttribute('height') + 'px';
      if (img.alt) { cv.setAttribute('role', 'img'); cv.setAttribute('aria-label', img.alt); }
      else cv.setAttribute('aria-hidden', 'true');
      img.replaceWith(cv);
      paint();
      if (window.ResizeObserver) new ResizeObserver(paint).observe(cv);
    };
    if (img.complete && img.naturalWidth) draw();
    else img.addEventListener('load', draw, { once: true });
  }

  function icon(img) {
    if (img.tagName !== 'IMG' || img.dataset.gdgDone) return;
    img.dataset.gdgDone = '1';
    var url = img.currentSrc || img.src;
    var color = img.getAttribute('data-gdg-color') || cssVar(img, '--icon') || '#fff';
    var box = doc.createElement('span');
    box.className = img.className + ' gdg-icon';
    if (img.alt) { box.setAttribute('role', 'img'); box.setAttribute('aria-label', img.alt); }
    else box.setAttribute('aria-hidden', 'true');
    var m = 'url("' + url.replace(/"/g, '%22') + '") center/100% 100% no-repeat';
    box.style.cssText = (img.getAttribute('style') || '') + ';-webkit-mask:' + m + ';mask:' + m;
    if (img.hasAttribute('width')) box.style.width = img.getAttribute('width') + 'px';
    if (img.hasAttribute('height')) box.style.height = img.getAttribute('height') + 'px';
    var cv = doc.createElement('canvas');
    box.append(cv);
    img.replaceWith(box);
    fill(cv, function () { return color; });
  }

  /* 정확한 연한 색 글자 — 같은 글꼴 · 크기로 캔버스에 그려 얹고 원래 글자는 투명하게(화면 낭독기는 그대로 읽는다) */
  function tint(el) {
    if (el.querySelector(':scope > canvas.gdg-tint')) return;
    var color = el.getAttribute('data-gdg-color') || cssVar(el, '--tint') || getComputedStyle(el).color;
    host(el);
    var cv = makeCanvas('gdg-tint');
    var paint = function () {
      var text = Array.prototype.filter.call(el.childNodes, function (n) { return n.nodeType === 3; })
        .map(function (n) { return n.textContent; }).join('').trim();
      var r = el.getBoundingClientRect();
      if (!text || !r.width || !el.offsetWidth) return;
      cv.width = Math.round(r.width * dpr());
      cv.height = Math.round(r.height * dpr());
      var k = cv.width / el.offsetWidth;   // 레이아웃 px → 캔버스 px (앱 배율 · 화면 배율)
      var cs = getComputedStyle(el);
      var x = cv.getContext('2d');
      x.setTransform(k, 0, 0, k, 0, 0);
      x.font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily;
      if ('letterSpacing' in x) x.letterSpacing = cs.letterSpacing;
      x.fillStyle = color;
      x.textBaseline = 'alphabetic';
      var m = x.measureText(text);
      var asc = m.fontBoundingBoxAscent || parseFloat(cs.fontSize) * 0.8;
      var desc = m.fontBoundingBoxDescent || parseFloat(cs.fontSize) * 0.2;
      var top = (el.offsetHeight - (asc + desc)) / 2;
      var left = cs.textAlign === 'center' ? (el.offsetWidth - m.width) / 2
        : (cs.textAlign === 'right' || cs.textAlign === 'end') ? el.offsetWidth - m.width : 0;
      x.fillText(text, left, top + asc);
      el.classList.add('gdg-ctext');
    };
    el.append(cv);
    paint();
    painters.push(paint);
    new ResizeObserver(paint).observe(el);
    new MutationObserver(paint).observe(el, { childList: true, characterData: true, subtree: true });
    if (doc.fonts) doc.fonts.ready.then(paint);
  }

  /* 어두운 막 — 큰 그림자(box-shadow)나 반투명 막은 강제 다크가 밝은 회청색으로 바꿨다. 같은 막을 캔버스에 그리고
     [data-gdg-hole] 자리를 지운다. 구멍은 움직일 수 있으니 보이는 동안 매 프레임 다시 그린다. */
  function dim(el) {
    if (el.querySelector(':scope > canvas.gdg-dim')) return;
    host(el);
    var cv = makeCanvas('gdg-dim');
    el.prepend(cv);
    var running = false;
    var visible = function () { return el.isConnected && !el.hidden && el.getClientRects().length > 0; };
    var draw = function () {
      if (!visible()) { running = false; return; }
      var box = cv.getBoundingClientRect();
      var w = Math.round(box.width * dpr());
      var h = Math.round(box.height * dpr());
      if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
      var x = cv.getContext('2d');
      x.clearRect(0, 0, w, h);
      x.globalAlpha = parseFloat(cssVar(el, '--dim-alpha') || '0.8');
      x.fillStyle = cssVar(el, '--dim') || '#000';
      x.fillRect(0, 0, w, h);
      x.globalAlpha = 1;
      if (box.width > 0) {
        var k = w / box.width;
        x.globalCompositeOperation = 'destination-out';
        el.querySelectorAll('[data-gdg-hole]').forEach(function (spot) {
          var r = spot.getBoundingClientRect();
          if (!(r.width > 0 && r.height > 0)) return;
          var rad = parseFloat(getComputedStyle(spot).borderTopLeftRadius) * (spot.offsetWidth ? r.width / spot.offsetWidth : 1) * k;
          x.beginPath();
          var rx = (r.left - box.left) * k, ry = (r.top - box.top) * k, rw = r.width * k, rh = r.height * k;
          if (x.roundRect) x.roundRect(rx, ry, rw, rh, Math.min(rad || 0, rw / 2, rh / 2));
          else x.rect(rx, ry, rw, rh);
          x.fill();
        });
        x.globalCompositeOperation = 'source-over';
      }
      requestAnimationFrame(draw);
    };
    var kick = function () {
      if (running || !visible()) return;
      running = true;
      requestAnimationFrame(draw);
    };
    new MutationObserver(kick).observe(el, { attributes: true, attributeFilter: ['hidden', 'class', 'style'] });
    new ResizeObserver(kick).observe(el);
    kick();
  }

  /* 그라데이션 SVG 사본 — 단색 + 투명도 마스크로 다시 쓴 사본(svgCopies.to)으로 바꿔 끼운다.
     아이폰 사파리는 <mask> SVG 를 흐리게 그려서 원래 자리에는 원본을 둔다. */
  var copies = null;
  function svgCopy(img) {
    if (!copies || img.tagName !== 'IMG') return;
    var src = (img.getAttribute('src') || '').replace(/^\.\//, '').split('?')[0];
    if (copies.files.has(src)) img.setAttribute('src', copies.to + src.slice(copies.from.length));
  }

  function sel(base, extra) { return extra && extra !== base ? base + ', ' + extra : base; }
  var S = {};
  function each(root, selector, fn) {
    if (root.matches && root.matches(selector)) fn(root);
    root.querySelectorAll(selector).forEach(fn);
  }
  function scan(root) {
    if (!root || root.nodeType !== 1) return;
    each(root, S.faces, face);
    each(root, S.logos, logo);
    each(root, S.icons, icon);
    each(root, S.tints, tint);
    each(root, S.dims, dim);
    if (copies) each(root, 'img', svgCopy);
  }

  var started = false;
  function init(opts) {
    opts = opts || {};
    Object.keys(opts).forEach(function (k) { config[k] = opts[k]; });
    /* 설정은 쌓인다 — 앱이 먼저 init({faces}) 를 부르고 자동 init 이 나중에 와도 선택자를 잃지 않는다 */
    S.faces = sel(DEFAULTS.faces, config.faces);
    S.logos = sel(DEFAULTS.logos, config.logos);
    S.icons = sel(DEFAULTS.icons, config.icons);
    S.tints = sel(DEFAULTS.tints, config.tints);
    S.dims = sel(DEFAULTS.dims, config.dims);
    if (config.svgCopies) {
      var from = config.svgCopies.from || 'assets/';
      copies = { from: from, to: config.svgCopies.to || from + 'fd/', files: new Set(config.svgCopies.files || []) };
    }
    if (!isSamsung) return GDG;
    var start = function () {
      if (started) { scan(doc.body); return; }
      started = true;
      scan(doc.body);
      new MutationObserver(function (list) {
        list.forEach(function (m) {
          if (m.type === 'attributes') svgCopy(m.target);
          else m.addedNodes.forEach(scan);
        });
      }).observe(doc.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
      /* 화면 배율이 바뀌면(창을 다른 모니터로 · 확대) 다시 칠한다 — 원본에는 없던 부분 */
      var watchDpr = function () {
        var mq = matchMedia('(resolution: ' + dpr() + 'dppx)');
        var on = function () {
          painters.forEach(function (p) { p(true); });
          watchDpr();
        };
        if (mq.addEventListener) mq.addEventListener('change', on, { once: true });
      };
      watchDpr();
    };
    if (doc.body) start();
    else doc.addEventListener('DOMContentLoaded', start, { once: true });
    return GDG;
  }

  /* 비교 뷰어 / 시뮬레이션 — ?gdg=... 일 때만 같은 폴더의 gdg-sim.js 를 부른다(다른 주소의 스크립트는 받지 않는다) */
  if (mode && script && script.src) {
    var s = doc.createElement('script');
    s.src = script.src.replace(/[^/?#]*([?#].*)?$/, 'gdg-sim.js');
    s.setAttribute('data-mode', mode);
    (doc.head || html).appendChild(s);
  }

  /* 설정은 window.GDG_CONFIG 나 init() 으로. auto:false 면 init() 을 직접 부른다 */
  var preset = window.GDG_CONFIG || {};
  if (preset.auto !== false) {
    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', function () { if (!started) init(window.GDG_CONFIG || preset); }, { once: true });
    else init(preset);
  }
})();
