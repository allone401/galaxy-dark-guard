/*! Galaxy Dark Guard simulator v0.1.0 · MIT
 *
 * 크롬에서 삼성 인터넷 '어둡게 보기'를 흉내 낸다. 근사값이다 — 크롬 강제 다크(#enable-force-dark)는 삼성 인터넷을 대신할 수 없어서
 * (실기기에서 두 번 실패한 기록) 실기기 기록으로 보정한 규칙을 직접 칠한다. 최종 확인은 실기기에서 한다.
 *
 *   눌림   CSS 배경색 · 그라데이션 · 테두리 · 그림자 · SVG 칠 · <img> · 연한 회색 글자 · 그림을 클립한 글자
 *   그대로 <canvas> 에 색으로 칠한 것 · 래스터 그림(PNG · WebP)을 옮긴 캔버스 · 흰 글자 · 흰색+투명도 글자 · 마스크
 *   (SVG 를 옮겨 그린 캔버스는 눌린다 — 흰 → 179, 어둡게 보기 감지와 같은 원리)
 *
 * 같은 파일이 비교 뷰어와의 다리(bridge)도 맡는다 — 스크롤 · 클릭 동기화, 위험 요소 목록 보내기.
 * 모드(data-mode 또는 ?gdg=): orig · ios (다리만) / sim · sim-nofix (다리 + 시뮬레이션)
 */
(function (factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }
  if (typeof window !== 'undefined' && window.document && !window.GDGSim) { window.GDGSim = api; api.boot(document.currentScript); }
})(function () {
  'use strict';

  /* ═══════════ 보정값 — calibration.json 과 같아야 한다(테스트가 확인한다) ═══════════ */
  var CAL = {
    version: '2026-10-28',
    device: 'Galaxy S26 FE · Samsung Internet 29.0 · 어둡게 보기 켬',
    surface: { from: 0.62, map: [[0.62, 0.6], [0.8, 0.68], [1.0, 0.767]], chroma: 0.72, tint: [-0.006, -0.022] },
    text: { from: 0.74, keepWhite: true, keepTranslucent: true },
    line: { darkBelow: 0.36, darkTo: 0.56 },
    shadow: { darkBelow: 0.36, darkTo: 0.56 },
    image: { brightness: 0.702 },
    svgCanvas: { brightness: 0.702 },
    clipText: 'erase',
    invertDarkText: false,
    risk: { minArea: 400, minDelta: 0.08 }
  };
  var DEFAULT_VIEWERS = ['https://galaxy-dark-guard.vercel.app'];

  /* ═══════════ 색 계산 ═══════════ */
  function clamp(v, lo, hi) { return v < lo ? lo : v > hi ? hi : v; }
  var probeCtx = null;
  function parseColor(str) {
    if (!str) return null;
    str = String(str).trim();
    if (str === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
    var m = /^#([0-9a-f]{3,8})$/i.exec(str);
    if (m) {
      var h = m[1];
      if (h.length === 3 || h.length === 4) h = h.split('').map(function (c) { return c + c; }).join('');
      return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16), a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
    }
    m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i.exec(str);
    if (m) return { r: +m[1], g: +m[2], b: +m[3], a: m[4] == null ? 1 : (m[4].slice(-1) === '%' ? parseFloat(m[4]) / 100 : +m[4]) };
    m = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+%?))?\s*\)$/i.exec(str);
    if (m) return { r: m[1] * 255, g: m[2] * 255, b: m[3] * 255, a: m[4] == null ? 1 : (m[4].slice(-1) === '%' ? parseFloat(m[4]) / 100 : +m[4]) };
    /* oklch() 등 — 브라우저에서는 캔버스에 맡겨 rgb 로 바꾼다 */
    if (typeof document !== 'undefined') {
      try {
        if (!probeCtx) probeCtx = document.createElement('canvas').getContext('2d');
        probeCtx.fillStyle = '#010203';
        probeCtx.fillStyle = str;
        var out = probeCtx.fillStyle;
        if (out !== '#010203' && out !== str) return parseColor(out);
      } catch (e) { /* 모르는 색 */ }
    }
    return null;
  }
  function fmt(c) {
    var r = Math.round(clamp(c.r, 0, 255)), g = Math.round(clamp(c.g, 0, 255)), b = Math.round(clamp(c.b, 0, 255));
    return c.a >= 1 ? 'rgb(' + r + ', ' + g + ', ' + b + ')' : 'rgba(' + r + ', ' + g + ', ' + b + ', ' + Math.round(c.a * 1000) / 1000 + ')';
  }
  /* 지시서에 바로 쓸 색 표기 — 불투명이면 #RRGGBB, 아니면 rgba() */
  function hexOf(c) {
    if (!c) return '';
    var h = function (v) { return ('0' + Math.round(clamp(v, 0, 255)).toString(16)).slice(-2).toUpperCase(); };
    return c.a >= 1 ? '#' + h(c.r) + h(c.g) + h(c.b) : fmt(c);
  }
  function toLin(v) { v /= 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
  function toSrgb(v) { v = v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055; return clamp(v, 0, 1) * 255; }
  function toOklab(c) {
    var r = toLin(c.r), g = toLin(c.g), b = toLin(c.b);
    var l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    var m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    var s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return {
      L: 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      a: 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      b: 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
      alpha: c.a == null ? 1 : c.a
    };
  }
  function fromOklab(o) {
    var l = Math.pow(o.L + 0.3963377774 * o.a + 0.2158037573 * o.b, 3);
    var m = Math.pow(o.L - 0.1055613458 * o.a - 0.0638541728 * o.b, 3);
    var s = Math.pow(o.L - 0.0894841775 * o.a - 1.291485548 * o.b, 3);
    return {
      r: toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
      g: toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
      b: toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
      a: o.alpha
    };
  }
  function interp(map, L) {
    if (L <= map[0][0]) return map[0][1];
    for (var i = 1; i < map.length; i++) {
      if (L <= map[i][0]) {
        var p = map[i - 1], q = map[i];
        return p[1] + (q[1] - p[1]) * (L - p[0]) / (q[0] - p[0]);
      }
    }
    return map[map.length - 1][1];
  }
  function lightness(c) { return toOklab(c).L; }

  /* 밝은 면 → 어둡게 누른다. 바뀌지 않으면 null */
  function mapSurface(c, cal) {
    cal = cal || CAL;
    if (!c || c.a === 0) return null;
    var o = toOklab(c);
    var S = cal.surface;
    if (o.L < S.from) return null;
    var w = clamp((o.L - S.from) / (1 - S.from), 0, 1);
    return fromOklab({ L: interp(S.map, o.L), a: o.a * S.chroma + S.tint[0] * w, b: o.b * S.chroma + S.tint[1] * w, alpha: o.alpha });
  }
  /* 글자 — 흰 글자 · 흰색+투명도 글자는 그대로, 연한 색 글자는 눌린다 */
  function mapText(c, cal) {
    cal = cal || CAL;
    if (!c || c.a === 0) return null;
    if (cal.text.keepTranslucent && c.a < 1) return null;
    if (cal.text.keepWhite && c.r >= 250 && c.g >= 250 && c.b >= 250) return null;
    var L = lightness(c);
    if (L >= cal.text.from) return mapSurface(c, cal);
    if (cal.invertDarkText && L < 0.35) { var o = toOklab(c); o.L = 1 - o.L * 0.6; return fromOklab(o); }
    return null;
  }
  /* 테두리 · 그림자 — 밝으면 누르고, 어두우면 밝은 회청색으로 들어 올린다(코치마크 막 실기기 10-28) */
  function mapLift(c, rule, cal) {
    cal = cal || CAL;
    if (!c || c.a === 0) return null;
    var o = toOklab(c);
    if (o.L >= cal.surface.from) return mapSurface(c, cal);
    if (o.L < rule.darkBelow) {
      return fromOklab({ L: rule.darkTo, a: o.a * 0.5 + cal.surface.tint[0], b: o.b * 0.5 + cal.surface.tint[1] * 1.5, alpha: o.alpha });
    }
    return null;
  }
  function mapLine(c, cal) { cal = cal || CAL; return mapLift(c, cal.line, cal); }

  /* 어두운 시트 · 창의 경계 — 어두운 막(scrim) 위에 뜬 어두운 판은 평소에는 막 너머 화면이 비쳐 경계가 보인다.
     어둡게 보기는 어두운 CSS 바탕도 손댄다(코치마크 판이 살짝 바뀜 — 갤럭시 10-28, 동의 시트가 거의 검정 — 폴드 12-07).
     판이 더 검게 눌리거나 뒤 화면까지 눌려 막이 검어지면 판과 막이 구분되지 않는다.
     가장 나쁜 경우(막 너머가 검정)의 막 밝기와 판 밝기를 견주고, 판 자신의 경계(테두리 · 고리 · 빛)가 남는지 본다.
     같은 색 캔버스로 칠한 판은 지켜진 것으로 본다(색이 그대로 — 코치마크 판과 같은 방식) */
  var EDGE = { panelBelow: 0.4, minGap: 0.1, scrimMin: 0.2, scrimMax: 0.97, minArea: 20000 };
  function over(top, under) {
    var a = top.a;
    return { r: top.r * a + under.r * (1 - a), g: top.g * a + under.g * (1 - a), b: top.b * a + under.b * (1 - a), a: 1 };
  }
  function isScrim(c) { return !!c && c.a >= EDGE.scrimMin && c.a <= EDGE.scrimMax && lightness(c) < EDGE.panelBelow; }
  /* panel: 판 바탕색 · scrim: 막 색 · edges: 판 둘레에 그려지는 색들(테두리 · 그림자 · 가상 요소 · █ 고리) */
  function edgeLost(panel, scrim, edges) {
    if (!panel || panel.a < 0.9 || !isScrim(scrim)) return false;
    var pl = lightness(panel);
    if (pl >= EDGE.panelBelow) return false;
    if (Math.abs(pl - lightness(over(scrim, { r: 0, g: 0, b: 0, a: 1 }))) >= EDGE.minGap) return false;
    for (var i = 0; i < (edges || []).length; i++) {
      var e = edges[i];
      if (e && e.a > 0.05 && lightness(over(e, panel)) - pl >= EDGE.minGap) return false;
    }
    return true;
  }
  /* 요소에서 판 · 막 · 경계를 읽는다. 시트 · 창처럼 떠 있는 판만(대화 상자 · aria-modal · 위로 3단계 안에 고정 상자) */
  function sheetEdge(el, gcs) {
    var bg = parseColor(gcs(el).backgroundColor);
    if (!bg || bg.a < 0.9 || lightness(bg) >= EDGE.panelBelow) return null;
    var floats = el.localName === 'dialog' || el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true';
    for (var f = el, k = 0; !floats && f && k < 4; f = f.parentElement, k++) if (gcs(f).position === 'fixed') floats = true;
    if (!floats) return null;
    var scrim = null;
    if (el.localName === 'dialog') { try { scrim = parseColor(gcs(el, '::backdrop').backgroundColor); } catch (e) { scrim = null; } if (!isScrim(scrim)) scrim = null; }
    for (var a = el, i = 0; !scrim && a && a.parentElement && i < 3; a = a.parentElement, i++) {
      var par = a.parentElement;
      for (var s = par.firstElementChild; s && !scrim; s = s.nextElementSibling) {
        if (s === a) continue;
        var scs = gcs(s);
        if ((scs.position === 'absolute' || scs.position === 'fixed') && scs.top === '0px' && scs.left === '0px' && isScrim(parseColor(scs.backgroundColor))) scrim = parseColor(scs.backgroundColor);
      }
      var pcs = gcs(par);
      if (!scrim && pcs.position === 'fixed' && isScrim(parseColor(pcs.backgroundColor))) scrim = parseColor(pcs.backgroundColor);
    }
    if (!scrim) return null;
    var cs = gcs(el), edges = [];
    ['Top', 'Right', 'Bottom', 'Left'].forEach(function (sd) {
      if (parseFloat(cs['border' + sd + 'Width']) > 0 && cs['border' + sd + 'Style'] !== 'none') edges.push(parseColor(cs['border' + sd + 'Color']));
    });
    if (parseFloat(cs.outlineWidth) > 0 && cs.outlineStyle !== 'none') edges.push(parseColor(cs.outlineColor));
    (String(cs.boxShadow).match(COLOR_RE) || []).forEach(function (t) { edges.push(parseColor(t)); });
    ['::before', '::after'].forEach(function (p) {
      var ps = gcs(el, p);
      if (!ps.content || ps.content === 'none' || ps.content === 'normal' || ps.display === 'none') return;
      edges.push(parseColor(ps.backgroundColor));
      if (ps.content.indexOf('█') >= 0) edges.push(parseColor(ps.color));   // 런타임 .gdg-ring — 글자(█)로 칠한 1px 고리
      if (parseFloat(ps.borderTopWidth) > 0 && ps.borderTopStyle !== 'none') edges.push(parseColor(ps.borderTopColor));
    });
    /* 스크롤되는 판은 고리를 감싸는 요소에 단다 — 바로 위 요소의 █ 고리도 판의 경계로 본다 */
    if (el.parentElement && el.parentElement.children.length <= 2) {
      var pp = gcs(el.parentElement, '::before');
      if (pp.content && pp.content.indexOf('█') >= 0) edges.push(parseColor(pp.color));
    }
    return { lost: edgeLost(bg, scrim, edges), bg: bg, scrim: scrim };
  }

  /* background-image 의 첫 url() — data: SVG 처럼 안에 따옴표 · 괄호가 든 주소도 읽는다 */
  function firstUrl(str) {
    var m = /url\(\s*"((?:[^"\\]|\\.)*)"\s*\)|url\(\s*'((?:[^'\\]|\\.)*)'\s*\)|url\(\s*([^)\s]+)\s*\)/.exec(str || '');
    if (!m) return null;
    return (m[1] != null ? m[1] : m[2] != null ? m[2] : m[3]).replace(/\\(.)/g, '$1');
  }

  var COLOR_RE = /rgba?\([^)]*\)|color\(srgb[^)]*\)|#[0-9a-f]{3,8}\b/gi;
  /* 문자열 안의 색을 모두 바꾼다(그라데이션 · 그림자). 하나도 안 바뀌면 null */
  function mapColorsIn(str, fn) {
    if (!str || str === 'none') return null;
    var changed = false;
    var out = str.replace(COLOR_RE, function (tok) {
      var n = fn(parseColor(tok));
      if (!n) return tok;
      changed = true;
      return fmt(n);
    });
    return changed ? out : null;
  }
  function mapGradient(str, cal) { return /gradient\(/.test(str || '') ? mapColorsIn(str, function (c) { return mapSurface(c, cal); }) : null; }
  function mapShadow(str, cal) { cal = cal || CAL; return mapColorsIn(str, function (c) { return mapLift(c, cal.shadow, cal); }); }

  /* ═══════════ 시뮬레이션 엔진 (브라우저) ═══════════ */
  var SKIP = { script: 1, style: 1, link: 1, meta: 1, head: 1, title: 1, noscript: 1, template: 1, br: 1, canvas: 1, html: 1, base: 1, source: 1, track: 1, param: 1, wbr: 1 };
  var SHAPES = { rect: 1, path: 1, circle: 1, ellipse: 1, polygon: 1, polyline: 1, line: 1, text: 1, tspan: 1, use: 1 };
  var MEDIA = { img: 1, image: 1, video: 1 };
  var SIDES = ['top', 'right', 'bottom', 'left'];

  /* 그림 밝기 — 실기기에서 <img> 는 "밝으면" 눌렸다. 픽셀을 읽어 밝은 그림만 누르고 위험으로 센다.
     다른 출처 그림은 CORS 로 읽고, 막히면 뷰어 프록시(imgProxy)로 다시 읽는다. 끝내 못 읽으면 'unknown'(누르고 표시). */
  function classifyPixels(data) {
    var opaque = 0, bright = 0;
    for (var i = 0; i < data.length; i += 4) {
      var a = data[i + 3];
      if (a < 26) continue;
      var w = a / 255;
      opaque += w;
      if ((0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255 >= 0.6) bright += w;
    }
    if (!opaque) return 'dark';
    return bright / opaque >= 0.12 ? 'bright' : 'dark';
  }

  /* ═══════════ 캔버스에 옮겨 그린 SVG ═══════════
     어둡게 보기는 SVG 그림을 캔버스에 옮겨 그려도 누른다(흰 → 179 — 어둡게 보기 감지가 쓰는 바로 그 현상.
     폴드 12-08: 계정관리 마름모 · 레일 알약 바탕을 캔버스로 옮겼는데도 옅은 바탕이 사라졌다).
     캔버스에 색으로 칠한 것(fillRect · 글자)과 래스터 그림(WebP 로고 — 10-28)을 옮긴 캔버스는 그대로다.
     그래서 drawImage 를 감싸 SVG 를 그릴 때만 같은 비율로 어둡게 그리고, 그 캔버스를 기억해 위험으로 센다.
     페이지 스크립트보다 먼저 돌아야 잡힌다 — 프록시로 연 칸은 head 맨 앞에서 돈다 */
  var svgDrawn = new WeakMap();     // 캔버스 → 처음 옮겨 그린 SVG 주소
  var svgBitmaps = new WeakMap();   // createImageBitmap(SVG) → 주소
  var onSvgDraw = null;             // 엔진이 돌고 있으면 그 캔버스를 다시 잰다
  function svgUrl(u) { return !!u && (/^data:image\/svg\+xml/i.test(u) || /\.svg(?:[?#]|$)/i.test(u)); }
  function svgSourceOf(src) {
    if (!src || typeof src !== 'object') return null;
    if (svgDrawn.has(src)) return svgDrawn.get(src);
    if (svgBitmaps.has(src)) return svgBitmaps.get(src);
    var u = '';
    if (typeof HTMLImageElement !== 'undefined' && src instanceof HTMLImageElement) u = src.currentSrc || src.src || '';
    else if (typeof SVGImageElement !== 'undefined' && src instanceof SVGImageElement) u = (src.href && src.href.baseVal) || src.getAttribute('href') || '';
    return svgUrl(u) ? u : null;
  }
  var canvasHooked = false;
  function hookCanvas(brightness) {
    var C = typeof window !== 'undefined' && window.CanvasRenderingContext2D;
    if (!C || canvasHooked) return;
    canvasHooked = true;
    var draw = C.prototype.drawImage;
    C.prototype.drawImage = function (img) {
      var src = svgSourceOf(img);
      if (src == null) return draw.apply(this, arguments);
      var cv = this.canvas;
      var fresh = !!cv && !svgDrawn.has(cv);
      if (fresh) svgDrawn.set(cv, src);
      var darkened = svgDrawn.has(img);   // 이미 어둡게 그린 캔버스를 다시 옮기면 한 번 더 누르지 않는다
      var f = this.filter;
      if (!darkened) this.filter = (f && f !== 'none' ? f + ' ' : '') + 'brightness(' + brightness + ')';
      try { return draw.apply(this, arguments); } finally {
        if (!darkened) this.filter = f;
        if (fresh && onSvgDraw) onSvgDraw(cv);
      }
    };
    if (window.createImageBitmap) {
      var cib = window.createImageBitmap;
      window.createImageBitmap = function (img) {
        var src = svgSourceOf(img);
        var p = cib.apply(this, arguments);
        return src == null ? p : p.then(function (bm) { svgBitmaps.set(bm, src); return bm; });
      };
    }
  }

  function createEngine(cal, imgProxy) {
    var doc = document, html = doc.documentElement;
    var imgCache = {};   // 주소 → 'bright' | 'dark' | 'unknown' | [기다리는 요소들]
    var recs = new WeakMap();        // 요소 → 덮어쓴 인라인 값 원본
    var pseudo = {};                  // sid → '::before{...}' 규칙
    var sidSeq = 0;
    var risky = new Set();
    var riskInfo = new WeakMap();   // 요소 → { orig } — 원래 색 · 그림 주소(지시서용)
    var protectedEls = new Set();   // 캔버스 칠로 지켜진 면
    var sheet = doc.createElement('style');
    sheet.id = 'gdg-sim-style';
    var pseudoSheet = doc.createElement('style');
    pseudoSheet.id = 'gdg-sim-pseudo';
    var listeners = [];
    var observer = null;

    sheet.textContent =
      '.gdg-sim-measure *, .gdg-sim-measure *::before, .gdg-sim-measure *::after { transition: none !important; }\n' +
      '.gdg-show-risk [data-gdg-risk] { outline: 2px dashed #ff453a !important; outline-offset: -2px !important; }\n' +
      /* 지킨 요소 표시는 요소 위에 따로 얹은 상자로 그린다(아래 drawKept) — 마스크 · clip-path · overflow 에 잘리지 않게 */

      '.gdg-show-risk [data-gdg-risk^="image"], .gdg-show-risk [data-gdg-risk="svg"] { outline-color: #ff9f0a !important; }\n' +
      '[data-gdg-flash] { outline: 3px solid #0a84ff !important; outline-offset: 2px !important; }';

    function restore(el) {
      var rec = recs.get(el);
      if (rec) {
        for (var p in rec) {
          if (rec[p] === null) el.style.removeProperty(p);
          else el.style.setProperty(p, rec[p][0], rec[p][1]);
        }
        recs.delete(el);
      }
      var sid = el.getAttribute && el.getAttribute('data-gdg-sid');
      if (sid) delete pseudo[sid];
      if (el.hasAttribute && el.hasAttribute('data-gdg-risk')) el.removeAttribute('data-gdg-risk');
      risky.delete(el);
      protectedEls.delete(el);
    }
    function write(el, out) {
      var rec = {};
      for (var p in out) {
        var old = el.style.getPropertyValue(p);
        rec[p] = old ? [old, el.style.getPropertyPriority(p)] : null;
        el.style.setProperty(p, out[p], 'important');
      }
      recs.set(el, rec);
    }

    /* 한 상자(요소 또는 가상 요소)의 계산된 칠을 읽어 바꿀 값과 위험 종류를 정한다 */
    function decide(cs, isPseudo) {
      var out = {}, why = null, delta = 0;
      var bg = parseColor(cs.backgroundColor);
      var nbg = mapSurface(bg, cal);
      if (nbg) { out['background-color'] = fmt(nbg); delta = lightness(bg) - lightness(nbg); why = 'surface'; }
      var clip = cs.backgroundClip === 'text' || cs.webkitBackgroundClip === 'text';
      /* 글자에 클립한 칠 — 그림(url)이나 밝은 그라데이션은 지워져 바탕에 묻힌다(실기기 dark-lab C줄).
         어두운 그라데이션은 강제 다크가 건드리지 않는다(눌리는 건 밝은 칠) */
      var clipErase = clip && cs.backgroundImage !== 'none' && cal.clipText === 'erase' &&
        (/url\(/.test(cs.backgroundImage) || !!mapGradient(cs.backgroundImage, cal));
      if (clipErase) {
        out['background-image'] = 'none';
        why = 'clip-text';
      } else if (clip) {
        /* 어두운 그라데이션 글자 — 그대로 */
      } else {
        var ng = mapGradient(cs.backgroundImage, cal);
        if (ng) { out['background-image'] = ng; why = why || 'gradient'; }
        else if (!isPseudo && /url\(/.test(cs.backgroundImage)) why = why || 'bg-image';
      }
      var nc = mapText(parseColor(cs.color), cal);
      if (nc) { out.color = fmt(nc); if (!why) why = 'text'; }
      var fill = cs.webkitTextFillColor;
      if (fill && fill !== cs.color && !clip) { var nf = mapText(parseColor(fill), cal); if (nf) out['-webkit-text-fill-color'] = fmt(nf); }
      for (var i = 0; i < 4; i++) {
        var s = SIDES[i];
        if (parseFloat(cs['border' + s[0].toUpperCase() + s.slice(1) + 'Width']) > 0 && cs['border' + s[0].toUpperCase() + s.slice(1) + 'Style'] !== 'none') {
          var nb = mapLine(parseColor(cs['border' + s[0].toUpperCase() + s.slice(1) + 'Color']), cal);
          if (nb) { out['border-' + s + '-color'] = fmt(nb); why = why || 'line'; }
        }
      }
      var ns = mapShadow(cs.boxShadow, cal);
      if (ns) { out['box-shadow'] = ns; why = why || 'shadow'; }
      return { out: out, why: why, delta: delta };
    }

    function label(el) {
      var s = el.localName;
      if (el.id) s += '#' + el.id;
      var cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(function (c) { return c && c.indexOf('gdg-') !== 0; }).slice(0, 2) : [];
      if (cls.length) s += '.' + cls.join('.');
      var t = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (t) s += ' “' + (t.length > 22 ? t.slice(0, 22) + '…' : t) + '”';
      return s;
    }
    function ownText(el) {
      for (var n = el.firstChild; n; n = n.nextSibling) if (n.nodeType === 3 && n.textContent.trim()) return true;
      return false;
    }
    /* 캔버스가 상자를 덮고 있으면 지켜진 면이다 — 우리 gdg-face 든, 앱이 직접 깐 캔버스든 */
    function isProtected(el) {
      var box = null;
      for (var c = el.firstElementChild; c; c = c.nextElementSibling) {
        if (c.localName !== 'canvas' || svgDrawn.has(c)) continue;   // SVG 를 옮긴 캔버스는 같이 눌려 지켜 주지 못한다
        if (/\bgdg-face\b/.test(c.className)) return true;
        if (getComputedStyle(c).position !== 'absolute') continue;
        if (!box) box = el.getBoundingClientRect();
        /* 숨은 화면이라 크기를 모르면 — 장식용(aria-hidden) 캔버스가 깔려 있으면 지켜진 것으로 본다 */
        if (!(box.width > 0)) { if (c.getAttribute('aria-hidden') === 'true') return true; continue; }
        var r = c.getBoundingClientRect();
        if (r.width >= box.width * 0.9 && r.height >= box.height * 0.9) return true;
      }
      return false;
    }
    function loadPixels(url, done) {
      var im = new Image();
      im.crossOrigin = 'anonymous';
      im.decoding = 'async';
      im.onload = function () {
        try {
          var w = 48, h = 48;
          if (im.naturalWidth && im.naturalHeight) { var k = 48 / Math.max(im.naturalWidth, im.naturalHeight); w = Math.max(1, Math.round(im.naturalWidth * k)); h = Math.max(1, Math.round(im.naturalHeight * k)); }
          var c = doc.createElement('canvas');
          c.width = w; c.height = h;
          var x = c.getContext('2d', { willReadFrequently: true });
          x.drawImage(im, 0, 0, w, h);
          done(classifyPixels(x.getImageData(0, 0, w, h).data));
        } catch (e) { done(null); }
      };
      im.onerror = function () { done(null); };
      im.src = url;
    }
    function imgVerdict(src, el) {
      var abs;
      try { abs = new URL(src, doc.baseURI).href; } catch (e) { return 'unknown'; }
      var v = imgCache[abs];
      if (typeof v === 'string') return v;
      if (v) { v.push(el); return null; }
      imgCache[abs] = [el];
      var finish = function (res) {
        var waiting = imgCache[abs];
        imgCache[abs] = res || 'unknown';
        (waiting || []).forEach(function (w) { if (w.isConnected) schedule(w, false); });
      };
      loadPixels(abs, function (res) {
        if (res || !imgProxy || /^data:/.test(abs)) return finish(res);
        loadPixels(imgProxy(abs), finish);
      });
      return null;
    }
    function flagRisk(el, kind, info) {
      if (info) riskInfo.set(el, info);
      if (el.hasAttribute('data-gdg-risk')) return;
      el.setAttribute('data-gdg-risk', kind);
      risky.add(el);
    }

    /* 캔버스 — 색으로 칠한 캔버스는 그대로라 위험이 아니다. SVG 를 옮겨 그린 캔버스만 센다(위 hookCanvas 가 그릴 때 이미 어둡게 그렸다) */
    function measureCanvas(el, plan) {
      var src = svgDrawn.get(el);
      if (src == null) return;
      var cs = getComputedStyle(el);
      if (cs.display === 'none' && !plan.full) return;
      var r = el.getBoundingClientRect(), a = r.width * r.height;
      if (!a && plan.full) a = Infinity;   // 숨은 화면 — 크기를 모르면 넘긴다
      if (a < cal.risk.minArea) return;
      plan.writes.push([el, {}, [], 'canvas-svg', { orig: /^data:/.test(src) ? src.slice(0, 40) + '…' : src }]);
    }

    /* 어두운 그라데이션 그림(체험 기기 기둥처럼 글자 없는 장식) — 어둡게 보기는 어두운 CSS 칠도 더 검게 눌러(폴드는 거의 검정)
       바탕에 묻힌다(폴드 12-08). 밝은 색이 하나도 없어 위의 '그라데이션'에는 안 잡힌다.
       글자가 든 상자(카드 · 버튼)와 화면 바탕만큼 큰 상자는 빼고, 그림처럼 밝은 결이 있는 것만 센다 */
    var DIM = { lightAtLeast: 0.2, maxScreen: 0.35 };
    function darkGradientLost(el, cs, area) {
      if (!/gradient\(/.test(cs.backgroundImage) || mapGradient(cs.backgroundImage, cal)) return false;
      if (el === doc.body || textOf(el)) return false;
      var a = area();
      if (a < cal.risk.minArea || (a !== Infinity && a > window.innerWidth * window.innerHeight * DIM.maxScreen)) return false;
      var stops = (cs.backgroundImage.match(COLOR_RE) || []).map(parseColor).filter(function (c) { return c && c.a >= 0.3; });
      if (!stops.length) return false;
      var hi = 0;
      for (var i = 0; i < stops.length; i++) {
        var l = lightness(over(stops[i], { r: 0, g: 0, b: 0, a: 1 }));
        if (l >= EDGE.panelBelow) return false;   // 밝은 결이 있으면 다른 판정 몫
        if (l > hi) hi = l;
      }
      return hi >= DIM.lightAtLeast;
    }

    /* 측정(읽기)을 모두 끝낸 뒤 한꺼번에 쓴다 — 스타일 재계산을 한 번으로 */
    function measure(el, plan) {
      var name = el.localName;
      if (name === 'canvas') { measureCanvas(el, plan); return; }
      if (SKIP[name]) return;
      var cs = getComputedStyle(el);
      /* 전체 검사는 숨은 판(hidden 으로 감춘 시트 · 창) 자신의 바탕도 본다 — 안의 글자만 보고 판을 놓치지 않게 */
      if (cs.display === 'none' && !plan.full) return;
      var d = decide(cs, false);
      var out = d.out, why = d.why;
      var rect = null;
      var area = function () {
        if (!rect) rect = el.getBoundingClientRect();
        var a = rect.width * rect.height;
        /* 전체 검사 — 숨은 화면은 크기가 0 이라 CSS 에 적힌 크기로 가늠한다(모르면 넉넉히 넘긴다) */
        if (a === 0 && plan.full) {
          var w = parseFloat(cs.width), h = parseFloat(cs.height);
          return w > 0 && h > 0 ? w * h : Infinity;
        }
        return a;
      };
      if (SHAPES[name] || name === 'stop') {
        var key = name === 'stop' ? 'stop-color' : 'fill';
        var nfill = mapSurface(parseColor(name === 'stop' ? cs.stopColor : cs.fill), cal);
        if (nfill) { out[key] = fmt(nfill); why = 'svg'; }
        if (name !== 'stop') { var nst = mapSurface(parseColor(cs.stroke), cal); if (nst) { out.stroke = fmt(nst); why = 'svg'; } }
      }
      /* 그림 — 밝은 그림만 누른다. 밝기를 아직 모르면 이번에는 두고, 다 읽은 뒤 이 요소를 다시 잰다 */
      var imgKind = null;
      if (MEDIA[name] || why === 'bg-image') {
        var src = null;
        if (name === 'img') src = el.currentSrc || el.src;
        else if (name === 'image') src = (el.href && el.href.baseVal) || el.getAttribute('href') || el.getAttribute('xlink:href');
        else if (why === 'bg-image') src = firstUrl(cs.backgroundImage);
        var verdict = name === 'video' ? 'unknown' : src ? imgVerdict(src, el) : 'unknown';
        if (verdict === 'bright' || verdict === 'unknown') {
          if (MEDIA[name] || !el.firstElementChild) out.filter = (cs.filter && cs.filter !== 'none' ? cs.filter + ' ' : '') + 'brightness(' + cal.image.brightness + ')';
          imgKind = verdict === 'bright' ? 'image' : 'image-unknown';
        }
        if (why === 'bg-image' && !imgKind) why = null;
        if (MEDIA[name]) why = imgKind ? 'image' : null;
      }
      var pse = [];
      ['::before', '::after'].forEach(function (p) {
        var pcs = getComputedStyle(el, p);
        if (!pcs.content || pcs.content === 'none' || pcs.content === 'normal' || pcs.display === 'none') return;
        var pd = decide(pcs, true);
        if (Object.keys(pd.out).length) { pse.push([p, pd.out]); why = why || pd.why; }
      });
      /* 위험 판정 — 캔버스 칠로 지켜진 면은 위험이 아니다 */
      var kind = null;
      if (why === 'surface') {
        if (isProtected(el)) protectedEls.add(el);
        else if (d.delta >= cal.risk.minDelta && area() >= cal.risk.minArea) kind = 'surface';
      } else if (why === 'text') { if (ownText(el)) kind = 'text'; }
      else if (why === 'image' || why === 'bg-image') {
        if (why === 'bg-image' && isProtected(el)) protectedEls.add(el);
        else if (imgKind && area() >= cal.risk.minArea) {
          /* 버튼처럼 글자 · 자식이 든 상자를 그림으로 칠한 것은 "밝은 면" — 캔버스 면(face)으로 지킨다 */
          kind = why === 'bg-image' && imgKind === 'image' && (el.firstElementChild || ownText(el)) ? 'surface' : imgKind;
        }
      } else if (why === 'gradient' && isProtected(el)) protectedEls.add(el);
      else if (why === 'svg') {
        var owner = el.ownerSVGElement || el.closest('svg');
        if (owner) plan.svgRisk.add(owner);
      } else if (why) kind = why;
      /* 어두운 막 위의 어두운 시트 · 창 — 칠은 그대로라도 경계가 사라진다 */
      var edgeBg = null;
      if (!kind && !(SHAPES[name] || name === 'stop')) {
        var se = sheetEdge(el, function (e, p) { return getComputedStyle(e, p || null); });
        if (se && se.lost && area() >= EDGE.minArea) {
          if (isProtected(el)) protectedEls.add(el);
          else { kind = 'edge'; edgeBg = se.bg; }
        }
      }
      if (!kind && !(SHAPES[name] || name === 'stop') && darkGradientLost(el, cs, area)) {
        if (isProtected(el)) protectedEls.add(el);
        else kind = 'dark-gradient';
      }
      /* 원래 값 — 고칠 때 그대로 쓴다(면은 원래 배경색, 글자는 원래 색, 그림은 주소) */
      var info = null;
      if (kind) {
        var orig = '';
        if (kind === 'surface') orig = d.why === 'surface' ? hexOf(parseColor(cs.backgroundColor)) : (firstUrl(cs.backgroundImage) || '');
        else if (kind === 'text') orig = hexOf(parseColor(cs.color));
        else if (kind === 'line') orig = hexOf(parseColor(cs.borderTopColor));
        else if (kind === 'image' || kind === 'image-unknown') orig = src || '';
        else if (kind === 'gradient' || kind === 'clip-text' || kind === 'dark-gradient') orig = cs.backgroundImage;
        else if (kind === 'shadow') orig = cs.boxShadow;
        else if (kind === 'edge') orig = hexOf(edgeBg);
        if (/^data:/.test(orig)) orig = orig.slice(0, 40) + '…';
        info = { orig: orig.length > 160 ? orig.slice(0, 160) + '…' : orig };
      }
      if (Object.keys(out).length || pse.length || kind) plan.writes.push([el, out, pse, kind, info]);
    }

    function collect(root, list, deep) {
      if (!root || root.nodeType !== 1) return;
      list.push(root);
      if (!deep) return;
      var all = root.getElementsByTagName('*');
      for (var i = 0; i < all.length; i++) list.push(all[i]);
    }
    function renderPseudo() {
      var css = '';
      for (var sid in pseudo) css += pseudo[sid];
      pseudoSheet.textContent = css;
    }

    /* 다른 출처의 마스크 그림 — CSS 마스크는 CORS 로 받아서, 프록시로 연 칸(출처가 뷰어)에서는 막혀 요소가 통째로 사라진다
       (실기기에서는 사이트와 같은 출처라 잘 보인다). 뷰어 그림 프록시(CORS 허용)로 바꿔 실제처럼 보이게 한다 */
    function fixMask(el) {
      if (!imgProxy || el.nodeType !== 1 || el.hasAttribute('data-gdg-mask')) return;
      var cs = getComputedStyle(el);
      var mi = cs.webkitMaskImage || cs.maskImage;
      if (!mi || mi === 'none' || mi.indexOf('url(') < 0) return;
      var changed = false;
      var out = mi.replace(/url\(["']?([^"')]+)["']?\)/g, function (all, u) {
        if (/^data:/.test(u)) return all;
        var abs;
        try { abs = new URL(u, doc.baseURI); } catch (e) { return all; }
        if (abs.origin === location.origin || !/^https?:$/.test(abs.protocol)) return all;
        changed = true;
        return 'url("' + imgProxy(abs.href) + '")';
      });
      if (!changed) return;
      el.setAttribute('data-gdg-mask', '1');
      el.style.setProperty('-webkit-mask-image', out);
      el.style.setProperty('mask-image', out);
    }
    function fixMasks(root) {
      if (!imgProxy || !root || root.nodeType !== 1) return;
      fixMask(root);
      var list = root.querySelectorAll('[style*="mask"], .sicon, [class*="icon"]');
      for (var i = 0; i < list.length && i < 400; i++) fixMask(list[i]);
    }

    function run(roots) {
      var els = [];
      roots.forEach(function (r) { fixMasks(r[0]); collect(r[0], els, r[1]); });
      /* 잴 요소가 없어도(그림 → 캔버스로 바꿔 끼우기 등) 지킨 요소 목록은 바뀌었을 수 있다 — 바뀌었을 때만 다시 알린다 */
      if (!els.length) { keptSoon(); return; }
      els.forEach(restore);
      renderPseudo();
      html.classList.add('gdg-sim-measure');
      var plan = { writes: [], svgRisk: new Set() };
      for (var i = 0; i < els.length; i++) measure(els[i], plan);
      html.classList.remove('gdg-sim-measure');
      plan.writes.forEach(function (w) {
        var el = w[0];
        if (Object.keys(w[1]).length) write(el, w[1]);
        if (w[2].length) {
          var sid = el.getAttribute('data-gdg-sid');
          if (!sid) { sid = String(++sidSeq); el.setAttribute('data-gdg-sid', sid); }
          pseudo[sid] = w[2].map(function (pp) {
            return '[data-gdg-sid="' + sid + '"]' + pp[0] + '{' + Object.keys(pp[1]).map(function (k) { return k + ':' + pp[1][k] + ' !important'; }).join(';') + '}';
          }).join('\n') + '\n';
        }
        if (w[3]) flagRisk(el, w[3], w[4]);
      });
      plan.svgRisk.forEach(function (svg) { flagRisk(svg, 'svg'); });
      renderPseudo();
      if (observer) observer.takeRecords();   // 방금 우리가 쓴 style 변경은 버린다
      emit();
    }

    /* ═══ 전체 검사 — 숨은 화면까지 한 번에 ═══
       화면을 미리 다 만들어 두고 보이는 것만 바꾸는 앱(display:none 화면)을 넘기지 않고 검사한다.
       우리가 덧칠한 값을 잠깐 걷어 내고 원래 값으로 읽은 뒤 다시 칠한다. 그림 밝기는 다 읽을 때까지 기다린다. */
    function hiddenRootOf(el) {
      var root = null;
      for (var a = el; a && a !== doc.body; a = a.parentElement) {
        if (a.hidden || getComputedStyle(a).display === 'none') root = a;
      }
      return root;
    }
    /* 제목을 열 때 채우는 시트 · 창(약관 상세 등)은 숨은 채로는 이름이 없다 — 여는 버튼 글자로 이름을 붙인다.
       여는 버튼 찾기: aria-controls · href="#id" · data-(bs-)target 이 이 상자를 가리키거나,
       상자의 data-이름(-root) 속성과 같은 이름의 data- 속성을 단 버튼(data-docsheet-root ↔ data-docsheet="terms") */
    function openerNames(root) {
      var sels = [];
      var boxes = [root].concat(Array.prototype.slice.call(root.querySelectorAll('[role="dialog"], dialog, [aria-modal="true"]')));
      boxes.forEach(function (b) {
        if (b.id) {
          var v = b.id.replace(/["\\]/g, '\\$&');
          sels.push('[aria-controls~="' + v + '"]', 'a[href="#' + v + '"]', '[data-target="#' + v + '"]', '[data-bs-target="#' + v + '"]');
        }
        for (var i = 0; i < b.attributes.length; i++) {
          var m = /^data-([a-z][a-z0-9]*(?:-[a-z0-9]+)*?)(?:-(?:root|el|wrap|container|modal|sheet|dialog|panel|popup|layer))?$/.exec(b.attributes[i].name);
          if (m && !/^(gdg|step|screen|page|i18n|test|testid|state|open|hidden|visible)$/.test(m[1])) sels.push('[data-' + m[1] + ']');
        }
      });
      if (!sels.length) return [];
      var found;
      try { found = doc.querySelectorAll(sels.join(',')); } catch (e) { return []; }
      var names = [];
      for (var j = 0; j < found.length && names.length < 3; j++) {
        var o = found[j];
        if (root.contains(o)) continue;
        var btn = o.closest('button, a, [role="button"]');
        if (!btn) continue;
        var t = textOf(btn) || btn.getAttribute('aria-label') || '';
        if (t && t.length <= 24 && names.indexOf(t) < 0) names.push(t);
      }
      return names;
    }
    function screenName(root) {
      var key = root.getAttribute('data-step') || root.getAttribute('data-screen') || root.getAttribute('data-page') || root.id || '';
      var heading = '';
      var hs = root.querySelectorAll('h1, h2, h3, [role="heading"]');
      for (var i = 0; i < hs.length && !heading; i++) heading = textOf(hs[i]);
      if (!heading) {
        var best = null, size = 0, all = root.getElementsByTagName('*');
        for (var j = 0, n = 0; j < all.length && n < 400; j++) {
          var e = all[j];
          if (!ownText(e) || inControl(e)) continue;
          n++;
          var fs = parseFloat(getComputedStyle(e).fontSize) || 0;
          if (fs > size) { size = fs; best = e; }
        }
        if (best) heading = textOf(best);
      }
      if (!heading) {
        var box = root.matches('[aria-label]') ? root : root.querySelector('[role="dialog"][aria-label], dialog[aria-label], [aria-modal="true"][aria-label]');
        heading = box ? box.getAttribute('aria-label') : '';
      }
      if (!heading) {
        var openers = openerNames(root);
        if (openers.length) heading = '여는 버튼: ' + openers.join(' · ');
      }
      var where = root.localName + (root.id ? '#' + root.id : '') + (clsOf(root).length ? '.' + clsOf(root).join('.') : '');
      ['data-step', 'data-screen', 'data-page'].forEach(function (k) { if (root.hasAttribute(k)) where += '[' + k + '="' + root.getAttribute(k) + '"]'; });
      return { key: key || where, heading: heading || key || where, where: where };
    }
    function readAll() {
      var els = Array.prototype.slice.call(doc.body.getElementsByTagName('*'));
      els.forEach(restore);
      renderPseudo();
      html.classList.add('gdg-sim-measure');
      var plan = { writes: [], svgRisk: new Set(), full: true };
      for (var i = 0; i < els.length; i++) measure(els[i], plan);
      html.classList.remove('gdg-sim-measure');
      run([[doc.body, true]]);   // 걷어 낸 덧칠을 다시
      return plan;
    }
    function fullScan(base) {
      return new Promise(function (resolve) {
        readAll();   // 1차 — 그림 밝기 읽기를 시작시킨다
        var started = Date.now();
        var wait = function () {
          var pending = Object.keys(imgCache).some(function (k) { return typeof imgCache[k] !== 'string'; });
          if (pending && Date.now() - started < 8000) { setTimeout(wait, 200); return; }
          var plan = readAll();   // 2차 — 밝기를 다 아는 상태로
          var groups = new Map();
          var visible = screenInfo(base);
          var add = function (el, kind, info) {
            var root = hiddenRootOf(el);
            var g = groups.get(root);
            if (!g) {
              var nm = root ? screenName(root) : { key: 'visible', heading: visible.heading, where: visible.where || '' };
              g = { key: nm.key, heading: nm.heading, where: nm.where, hidden: !!root, href: visible.href, items: [], seen: {} };
              groups.set(root, g);
            }
            var it = { kind: kind, sel: selectorOf(el), text: textOf(el), orig: (info && info.orig) || '', path: pathOf(el), label: label(el) };
            var k = it.sel + '|' + it.kind + '|' + it.orig + '|' + it.text;
            if (g.seen[k]) return;
            g.seen[k] = 1;
            g.items.push(it);
          };
          plan.writes.forEach(function (w) { if (w[3]) add(w[0], w[3], w[4]); });
          plan.svgRisk.forEach(function (svg) { add(svg, 'svg', null); });
          var screens = [];
          groups.forEach(function (g) { delete g.seen; if (g.items.length) screens.push(g); });
          screens.sort(function (a, b) { return (a.hidden ? 1 : 0) - (b.hidden ? 1 : 0); });   // 지금 보이는 화면을 먼저
          resolve({ screens: screens, scanned: doc.body.getElementsByTagName('*').length });
        };
        setTimeout(wait, 200);
      });
    }

    var dirty = [];
    var timer = 0;
    function schedule(el, deep) {
      dirty.push([el, deep]);
      clearTimeout(timer);
      timer = setTimeout(flush, 60);
    }
    function flush() {
      var list = dirty;
      dirty = [];
      var deepSet = list.filter(function (d) { return d[1]; }).map(function (d) { return d[0]; });
      var roots = list.filter(function (d) {
        if (!d[0].isConnected) return false;
        for (var i = 0; i < deepSet.length; i++) {
          if (deepSet[i] !== d[0] && deepSet[i].contains(d[0])) return false;
        }
        return true;
      });
      run(roots);
    }

    /* 캔버스로 그린 것 — 대응 코드가 깐 캔버스(면 · 그림 · 글자 · 막)를 주인 요소 단위로 모은다.
       앱이 원래 쓰던 캔버스도 섞여 있으므로, "대응으로 바뀐 곳"은 뷰어가 대응 전 칸의 목록과 비교해 가린다. */
    function scanKept() {
      var out = [];
      var seen = new Set();
      var cvs = doc.getElementsByTagName('canvas');
      for (var i = 0; i < cvs.length; i++) {
        var cv = cvs[i];
        var r = cv.getBoundingClientRect();
        if (r.width * r.height < 64) continue;
        var hidden = cv.getAttribute('aria-hidden') === 'true';
        /* 감싸는 요소 안에 캔버스 혼자면(아이콘 마스크 상자 등) 그 상자가 주인 — 이름이 더 잘 드러난다 */
        var par = cv.parentElement;
        var owner = hidden ? par : (par && par !== doc.body && par.children.length === 1 ? par : cv);
        if (!owner || owner === doc.body || owner === html || seen.has(owner)) continue;
        var kind = 'logo';
        if (hidden) {
          var or = owner.getBoundingClientRect();
          if (r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9) kind = 'dim';
          else if (!(or.width > 0 && r.width >= or.width * 0.9 && r.height >= or.height * 0.9)) continue;
          else {
            var oc = parseColor(getComputedStyle(owner).color);
            kind = oc && oc.a === 0 && ownText(owner) ? 'text' : 'face';
          }
        }
        seen.add(owner);
        out.push({ kind: kind, label: label(owner), path: pathOf(owner) });
      }
      return out;
    }

    var emitTimer = 0;
    var lastKeptSig = '';
    var keptTimer = 0;
    var keptSig = function (list) { return list.map(function (k) { return k.path + '|' + k.kind; }).join(','); };
    /* 지킨 요소만 다시 보기 — 움직임 때문에 자주 불려도 0.3초에 한 번만, 바뀐 게 있을 때만 알린다 */
    function keptSoon() {
      if (keptTimer) return;
      keptTimer = setTimeout(function () {
        keptTimer = 0;
        if (keptSig(scanKept()) !== lastKeptSig) emit();
      }, 300);
    }
    function emit() {
      clearTimeout(emitTimer);
      emitTimer = setTimeout(function () {
        var items = engine.risks();
        var kept = scanKept();
        lastKeptSig = keptSig(kept);
        listeners.forEach(function (fn) { fn(items, engine.protectedCount(), kept); });
      }, 120);
    }

    /* 지킨 요소 테두리 — html 바로 아래(본문 밖) 층에 요소 자리만큼 상자를 얹는다. 요소에 직접 outline 을 주면
       마스크로 자른 아이콘(흰 캔버스 + 마스크) · clip-path 로 자른 그림 · overflow 숨김 안에서 테두리까지 잘려 안 보였다 */
    var keptEls = [], keptLayer = null, keptTick = 0;
    /* 지금 눈에 보이나 — 숨김 · 투명(동작 줄이기로 감춘 날아다니는 그림 등)이면 빈 테두리만 남지 않게 그리지 않는다 */
    function shown(el) {
      for (var e = el; e && e !== html; e = e.parentElement) {
        var cs = getComputedStyle(e);
        if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) return false;
      }
      return true;
    }
    /* 위험 목록용 — 지금 화면에서 안 보이는 요소(다음 단계에 나올 버튼 · 투명하게 둔 그림)를 '보이는 요소'로 세지 않는다.
       다만 움직이는 중인 것(날아 들어오는 그림 · 깜빡이는 빛)은 잠깐 투명해도 곧 보이므로 보이는 것으로 둔다 */
    function hiddenNow(el) {
      if (el.localName !== 'svg' && el.closest && el.closest('svg')) el = el.closest('svg');
      var moving = function (e) { return !!(e.getAnimations && e.getAnimations().some(function (a) { return a.playState === 'running'; })); };
      var anyMoving = false;
      for (var e = el; e && e !== html; e = e.parentElement) {
        var cs = getComputedStyle(e);
        if (cs.display === 'none') return true;
        var m = moving(e);
        anyMoving = anyMoving || m;
        if (parseFloat(cs.opacity) < 0.05 && !m) return true;   // 투명도는 위로 곱해진다
      }
      /* visibility 는 물려받고 자식이 되살릴 수 있어 요소 자신의 값만 본다 — 위에서 나타나는 움직임이 돌고 있으면 곧 보인다 */
      return getComputedStyle(el).visibility === 'hidden' && !anyMoving;
    }
    function drawKept() {
      if (!keptLayer) {
        keptLayer = doc.createElement('div');
        keptLayer.setAttribute('aria-hidden', 'true');
        keptLayer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646';
        html.appendChild(keptLayer);
        var again = function () { if (keptEls.length) drawKept(); };
        window.addEventListener('scroll', again, true);
        window.addEventListener('resize', again);
      }
      keptLayer.textContent = '';
      clearInterval(keptTick);
      if (!html.classList.contains('gdg-show-kept') || !keptEls.length) return;
      keptEls.forEach(function (el) {
        if (!el.isConnected || !shown(el)) return;
        var r = el.getBoundingClientRect();
        if (!r.width || !r.height) return;
        var b = doc.createElement('div');
        b.style.cssText = 'position:fixed;box-sizing:border-box;border:2px solid #30d158;border-radius:3px;left:' + (r.left - 4) + 'px;top:' + (r.top - 4) + 'px;width:' + (r.width + 8) + 'px;height:' + (r.height + 8) + 'px';
        keptLayer.appendChild(b);
      });
      keptTick = setInterval(function () { if (keptEls.length) drawKept(); }, 500);   // 움직이는 요소를 따라간다
    }

    var engine = {
      start: function () {
        onSvgDraw = function (cv) { if (cv.isConnected) schedule(cv, false); };
        (doc.head || html).appendChild(sheet);
        (doc.head || html).appendChild(pseudoSheet);
        run([[doc.body, true]]);
        observer = new MutationObserver(function (list) {
          list.forEach(function (m) {
            if (m.type === 'childList') {
              if (m.target.nodeType === 1) schedule(m.target, false);
              m.addedNodes.forEach(function (n) { if (n.nodeType === 1) schedule(n, true); });
            } else if (m.target.nodeType === 1) schedule(m.target, true);
          });
        });
        observer.observe(doc.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open', 'src', 'checked', 'disabled', 'aria-expanded', 'aria-selected', 'aria-checked', 'data-state'] });
        ['transitionend', 'animationend'].forEach(function (t) {
          doc.addEventListener(t, function (e) { if (e.target.nodeType === 1) schedule(e.target, true); }, true);
        });
        window.addEventListener('load', function () { schedule(doc.body, true); });
        /* 칸이 아직 크기를 받기 전에 재면(빠르게 뜨는 페이지를 다시 불러올 때) 모든 상자가 0×0 이라 눌리는 요소를 못 센다.
           화면 크기가 바뀌면 다시 재고, 시작 1초 뒤에도 한 번 더 잰다 */
        if (window.ResizeObserver) {
          var lastSize = '';
          new ResizeObserver(function () {
            var size = window.innerWidth + 'x' + window.innerHeight;
            if (size !== lastSize) { lastSize = size; schedule(doc.body, true); }
          }).observe(html);
        }
        setTimeout(function () { schedule(doc.body, true); }, 1000);
        /* 뒤에 있던 탭 · 숨은 창은 그리기를 미뤄 크기가 늦게 온다 — 다시 보이면 한 번 더 잰다 */
        doc.addEventListener('visibilitychange', function () { if (doc.visibilityState === 'visible') schedule(doc.body, true); });
      },
      showRisk: function (on) { html.classList.toggle('gdg-show-risk', !!on); },
      /* 뷰어가 고른 "바뀐 곳"만 초록 테두리로 */
      fullScan: fullScan,
      showKept: function (on, paths) {
        html.classList.toggle('gdg-show-kept', !!on);
        doc.querySelectorAll('[data-gdg-kept-on]').forEach(function (el) { el.removeAttribute('data-gdg-kept-on'); });
        keptEls = [];
        (paths || []).forEach(function (k) {
          var el = find(k.path);
          if (!el || el.nodeType !== 1) return;
          el.setAttribute('data-gdg-kept-on', k.kind || 'face');
          if (k.kind !== 'dim') keptEls.push(el);   // 화면 전체 막은 테두리를 그리지 않는다
        });
        drawKept();
      },
      risks: function () {
        var items = [];
        risky.forEach(function (el) {
          if (!el.isConnected) { risky.delete(el); return; }
          var r = el.getBoundingClientRect();
          var inf = riskInfo.get(el) || {};
          items.push({ kind: el.getAttribute('data-gdg-risk'), label: label(el), sel: selectorOf(el), text: textOf(el), orig: inf.orig || '', path: pathOf(el), rect: { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height }, visible: r.width > 0 && r.height > 0 && !hiddenNow(el) });
        });
        items.sort(function (a, b) { return a.rect.y - b.rect.y; });
        return items;
      },
      onRisks: function (fn) { listeners.push(fn); },
      /* 시뮬레이터가 덮어쓰기 전의 칠 — 실기기 대조에서 '놓친 곳'의 종류를 짐작할 때 쓴다 */
      originalStyle: function (el) {
        var rec = recs.get(el), saved = {}, p;
        if (rec) for (p in rec) {
          saved[p] = [el.style.getPropertyValue(p), el.style.getPropertyPriority(p)];
          if (rec[p] === null) el.style.removeProperty(p); else el.style.setProperty(p, rec[p][0], rec[p][1]);
        }
        var cs = getComputedStyle(el);
        var out = { bg: cs.backgroundColor, bgi: cs.backgroundImage, fg: cs.color, clip: cs.webkitBackgroundClip || cs.backgroundClip,
          bw: cs.borderTopWidth, bs: cs.borderTopStyle, bc: cs.borderTopColor, shadow: cs.boxShadow };
        if (rec) for (p in saved) { if (saved[p][0]) el.style.setProperty(p, saved[p][0], saved[p][1]); else el.style.removeProperty(p); }
        return out;
      },
      protectedCount: function () {
        protectedEls.forEach(function (el) { if (!el.isConnected) protectedEls.delete(el); });
        return protectedEls.size;
      }
    };
    return engine;
  }

  /* ═══════════ 요소 주소 — 3칸에서 같은 요소를 찾는다 ═══════════
     주소(path)는 body 부터의 자식 순번이다. 칸마다 DOM 이 조금 다를 수 있어서(갤럭시 칸에만 깐 캔버스, 상태 클래스 등)
     지문(태그 · id · 클래스 · name · 글자)도 같이 보내고, 주소의 요소가 지문과 다르면 지문으로 다시 찾는다. */
  /* 런타임(우리 것이든 앱 것이든)이 갤럭시 칸에만 깐 장식 캔버스는 세지 않는다 — aria-hidden 캔버스는 모든 칸에서 똑같이 뺀다 */
  function isGdgNode(n) {
    return n.localName === 'canvas' && (/\bgdg-(face|dim|tint)\b/.test(n.className) || n.getAttribute('aria-hidden') === 'true');
  }
  function kids(el) {
    return Array.prototype.filter.call(el.children, function (c) { return !isGdgNode(c); });
  }
  function pathOf(el) {
    if (typeof document === 'undefined') return '';
    if (el === document.scrollingElement || el === document.documentElement || el === document) return 'doc';
    var parts = [];
    while (el && el !== document.body && el.parentElement) {
      parts.unshift(kids(el.parentElement).indexOf(el));
      el = el.parentElement;
    }
    return el === document.body ? 'body/' + parts.join('/') : '';
  }
  function resolvePath(path) {
    if (path === 'doc') return document.scrollingElement || document.documentElement;
    if (!path || path.indexOf('body') !== 0) return null;
    var el = document.body;
    var parts = path.split('/').slice(1).filter(function (p) { return p !== ''; });
    for (var i = 0; i < parts.length && el; i++) el = kids(el)[+parts[i]];
    return el || null;
  }
  function textOf(el) { return (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40); }
  /* 상태 클래스(is- · has- · gdg-)는 칸마다 다를 수 있어 지문에서 뺀다 */
  function clsOf(el) {
    return typeof el.className === 'string'
      ? el.className.trim().split(/\s+/).filter(function (c) { return c && !/^(gdg-|is-|has-)/.test(c); }).slice(0, 3)
      : [];
  }
  /* 사람이 코드에서 찾기 쉬운 선택자 — 태그#id.클래스(상태 클래스는 뺀다) */
  function selectorOf(el) {
    var s = el.localName;
    if (el.id) s += '#' + el.id;
    var cls = clsOf(el);
    if (cls.length) s += '.' + cls.join('.');
    return s;
  }
  /* 화면을 만든 방식(스택) — 프레임워크가 페이지에 남기는 흔적으로 알아낸다. 저장소를 못 읽어도 된다 */
  function detectStack() {
    var w = window, d = document;
    try {
      if (w.__NEXT_DATA__ || d.getElementById('__next') || w.__next_f) return { id: 'react', name: 'Next.js (React)', why: 'Next.js 흔적(__NEXT_DATA__ · __next_f · #__next)' };
      if (w.__NUXT__ || w.__NUXT_DATA__ || d.getElementById('__nuxt')) return { id: 'vue', name: 'Nuxt (Vue)', why: 'Nuxt 흔적(__NUXT__ · #__nuxt)' };
      if (w.__remixContext) return { id: 'react', name: 'Remix (React)', why: 'Remix 흔적(__remixContext)' };
      var roots = d.querySelectorAll('body, body > *, #root, #app');
      for (var i = 0; i < roots.length; i++) {
        var el = roots[i];
        for (var k in el) {
          if (k.indexOf('__reactContainer$') === 0 || k.indexOf('__reactFiber$') === 0 || k === '_reactRootContainer') return { id: 'react', name: 'React', why: 'React 가 요소에 남긴 표시' };
        }
        if (el.__vue_app__ || el.__vue__) return { id: 'vue', name: 'Vue', why: 'Vue 앱 표시(__vue_app__)' };
      }
      if (d.querySelector('[data-reactroot]')) return { id: 'react', name: 'React', why: 'data-reactroot 속성' };
      if (d.querySelector('[data-v-app]') || w.__VUE__) return { id: 'vue', name: 'Vue', why: 'Vue 표시(data-v-app)' };
      var all = d.body ? d.body.getElementsByTagName('*') : [];
      for (var j = 0; j < all.length && j < 400; j++) {
        var at = all[j].attributes;
        for (var a = 0; a < at.length; a++) {
          if (/^data-v-[0-9a-f]{6,}$/.test(at[a].name)) return { id: 'vue', name: 'Vue', why: 'Vue 스타일 표시(data-v-…)' };
        }
        if (typeof all[j].className === 'string' && /\bsvelte-[a-z0-9]{4,}\b/.test(all[j].className)) return { id: 'other', name: 'Svelte', why: 'Svelte 스타일 표시(svelte-…)' };
      }
      if (d.querySelector('[ng-version]')) return { id: 'other', name: 'Angular', why: 'Angular 표시(ng-version)' };
    } catch (e) { /* 못 알아내면 아래 */ }
    return { id: 'vanilla', name: '바닐라 HTML · CSS · JS', why: 'React · Vue · Svelte · Angular 흔적이 없어요' };
  }
  /* 사이트에 삼성 인터넷 대응이 있나 — 우리 런타임이든 앱 자체 코드든 <html class="is-samsung"> 을 붙인다 */
  function hasFix() { return document.documentElement.classList.contains('is-samsung'); }
  /* 버튼 · 링크 · 입력 안의 글자는 화면 제목이 아니다 */
  function inControl(el) {
    if (!/[\p{L}\p{N}]{2,}/u.test(textOf(el))) return true;   // 구분 점 · 기호 한두 글자도 제목이 아니다
    return !!(el.closest && el.closest('button, a, label, select, option, [role="button"], [role="link"], [role="tab"]'));
  }
  /* 지금 화면 — 주소와, 보이는 제목(h1 · h2 · heading, 없으면 화면 안에서 가장 큰 글자) */
  function screenInfo(base) {
    var vh = window.innerHeight;
    var visible = function (el) {
      var r = el.getBoundingClientRect();
      if (!(r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < vh)) return false;
      var cs = getComputedStyle(el);
      return cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0;
    };
    var heading = '';
    var hs = document.querySelectorAll('h1, h2, [role="heading"]');
    for (var i = 0; i < hs.length && !heading; i++) if (visible(hs[i])) heading = textOf(hs[i]);
    if (!heading && document.body) {
      var best = null, size = 0, all = document.body.getElementsByTagName('*');
      for (var j = 0, n = 0; j < all.length && n < 1500; j++) {
        var el = all[j];
        var own = false;
        for (var c = el.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && c.textContent.trim()) { own = true; break; }
        if (!own || inControl(el)) continue;
        n++;
        if (!visible(el)) continue;
        var fs = parseFloat(getComputedStyle(el).fontSize) || 0;
        if (fs > size) { size = fs; best = el; }
      }
      if (best) heading = textOf(best);
    }
    /* 화면 표시(data-step · data-screen · data-page)가 있으면 보이는 것 가운데 가장 큰 상자 — 이름 · 위치로 쓴다 */
    var stepEl = null, bestArea = 0;
    var marks = document.querySelectorAll('[data-step], [data-screen], [data-page]');
    for (var m = 0; m < marks.length; m++) {
      var mr = marks[m].getBoundingClientRect();
      var ma = mr.width * mr.height;
      if (ma > bestArea && visible(marks[m])) { bestArea = ma; stepEl = marks[m]; }
    }
    var key = '', where = '';
    if (stepEl) {
      var attr = ['data-step', 'data-screen', 'data-page'].filter(function (k) { return stepEl.hasAttribute(k); })[0];
      key = stepEl.getAttribute(attr);
      where = selectorOf(stepEl) + '[' + attr + '="' + key + '"]';
    }
    /* 화면 위에 막(대화상자 · 시트 · 온보딩)이 떠 있으면 그 막이 지금 화면이다 — "막 제목 · 아래 화면 위" */
    var layer = null;
    var dialogs = document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"]');
    for (var q = 0; q < dialogs.length && !layer; q++) if (visible(dialogs[q])) layer = dialogs[q];
    if (!layer) {
      var hit = document.elementFromPoint(window.innerWidth / 2, window.innerHeight / 2);
      for (var up = hit; up && up !== document.body && up !== document.documentElement; up = up.parentElement) {
        var ucs = getComputedStyle(up);
        if (ucs.position !== 'fixed' && ucs.position !== 'absolute') continue;
        if (up.getAttribute('aria-hidden') === 'true' || ucs.pointerEvents === 'none') continue;   // 장식 배경 층은 막이 아니다
        var ur = up.getBoundingClientRect();
        if (ur.width * ur.height >= window.innerWidth * window.innerHeight * 0.5 && (!stepEl || !up.contains(stepEl))) layer = up;
      }
    }
    var baseName = heading || key || document.title;
    if (layer) {
      var lh = '';
      var lhs = layer.querySelectorAll('h1, h2, h3, [role="heading"]');
      for (var li = 0; li < lhs.length && !lh; li++) if (visible(lhs[li])) lh = textOf(lhs[li]);
      if (!lh) {
        var lbest = null, lsize = 0, lall = layer.getElementsByTagName('*');
        for (var lj = 0; lj < lall.length && lj < 600; lj++) {
          var le = lall[lj];
          var lown = false;
          for (var lc = le.firstChild; lc; lc = lc.nextSibling) if (lc.nodeType === 3 && lc.textContent.trim()) { lown = true; break; }
          if (!lown || inControl(le) || !visible(le)) continue;
          var lfs = parseFloat(getComputedStyle(le).fontSize) || 0;
          if (lfs > lsize) { lsize = lfs; lbest = le; }
        }
        if (lbest) lh = textOf(lbest);
      }
      if (lh && lh !== baseName) {
        return { href: href(), title: document.title, heading: lh + ' · ' + baseName + ' 위', where: selectorOf(layer), layer: true };
      }
    }
    return { href: href(), title: document.title, heading: baseName, where: where };
    function href() { return base ? base.split('#')[0] + (location.hash || '') : location.href.replace(/[?&]gdg=[^&#]*/, ''); }
  }
  function fingerprint(el) {
    return { tag: el.localName, id: el.id || '', cls: clsOf(el), name: el.getAttribute('name') || '', text: textOf(el) };
  }
  function matches(el, fp) {
    if (!el || el.nodeType !== 1 || el.localName !== fp.tag) return false;
    if (fp.id && el.id !== fp.id) return false;
    if (fp.name && el.getAttribute('name') !== fp.name) return false;
    if (fp.text && textOf(el) !== fp.text) return false;
    for (var i = 0; i < fp.cls.length; i++) if (!el.classList.contains(fp.cls[i])) return false;
    return true;
  }
  function address(el) {
    while (el && el.nodeType === 1 && isGdgNode(el)) el = el.parentElement;   // 갤럭시 칸에만 있는 캔버스면 그 주인으로
    if (!el || el.nodeType !== 1) return null;
    var path = pathOf(el);
    return path ? { path: path, fp: path === 'doc' ? null : fingerprint(el) } : null;
  }
  function find(a) {
    if (!a) return null;
    if (typeof a === 'string') a = { path: a };   // 예전 형식
    var el = resolvePath(a.path);
    if (!a.fp || matches(el, a.fp)) return el;
    var fp = a.fp;
    if (fp.id) { var byId = document.getElementById(fp.id); if (matches(byId, fp)) return byId; }
    var sel = fp.tag + fp.cls.map(function (c) { return '.' + (window.CSS && CSS.escape ? CSS.escape(c) : c); }).join('');
    var list;
    try { list = Array.prototype.filter.call(document.querySelectorAll(sel), function (x) { return matches(x, fp); }); } catch (e) { list = []; }
    var vis = list.filter(function (x) { return x.getClientRects().length > 0; });
    if (vis.length || list.length) return vis[0] || list[0];
    return el && el.localName === fp.tag ? el : null;   // 글자만 달라진 같은 자리(숫자 · 시간 등)
  }

  /* ═══════════ 뷰어 다리 — 한 칸의 조작을 다른 칸이 똑같이 따라간다 ═══════════
     보내기: 사용자가 직접 한 조작(isTrusted)만 — 클릭 · 포인터 제스처 · 휠 · 글자 입력 · 특수 키 · 엔터 제출 · 스크롤.
     받기: 같은 요소를 찾아 같은 이벤트를 다시 일으킨다. 다시 일으킨 이벤트는 isTrusted 가 아니라 되돌아 보내지 않는다.
     포커스는 옮기지 않는다 — 다른 칸에 포커스를 주면 사용자가 치던 칸에서 입력이 빠져나간다. */
  var KEYS = { Enter: 1, Escape: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, ' ': 1, PageUp: 1, PageDown: 1, Home: 1, End: 1 };
  function editable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    if (el.localName === 'textarea' || el.localName === 'select') return true;
    return el.localName === 'input' && !/^(button|submit|reset|checkbox|radio|file|image|range|color)$/i.test(el.type);
  }

  function bridge(engine, mode, script) {
    if (window.parent === window) return;
    var viewerOrigin = script && script.getAttribute('data-viewer-origin');   // 프록시 모드 — 뷰어 주소가 정해져 있다
    var proxy = script && script.getAttribute('data-proxy');
    var base = script && script.getAttribute('data-base');
    var parentOrigin = null;
    var mirroring = 0;
    function allowed(origin) {
      if (viewerOrigin) return origin === viewerOrigin;
      var list = (window.GDG && window.GDG.config && window.GDG.config.viewerOrigins) || [];
      return list.indexOf(origin) >= 0 || DEFAULT_VIEWERS.indexOf(origin) >= 0 || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    }
    function send(type, data) {
      if (!parentOrigin) return;
      var msg = data || {};
      msg.type = type;
      window.parent.postMessage(msg, parentOrigin);
    }
    var lib = !proxy && !!window.GDG;
    window.parent.postMessage({ type: 'gdg:ready', mode: mode }, '*');   // 아무 정보도 싣지 않는다 — 인사 전에는

    var lastRisks = [], lastProtected = 0;
    var lastKept = [];
    if (engine) engine.onRisks(function (items, prot, kept) { lastRisks = items; lastProtected = prot; lastKept = kept || []; send('gdg:risks', { items: items, protected: prot, kept: lastKept, screen: screenInfo(base), fix: hasFix(), stack: detectStack() }); });

    /* ── 따라간 자리 표시 — body 밖(html 아래)에 둬서 요소 주소를 흐트러뜨리지 않는다 ── */
    var dot = null;
    function touchDot(x, y, phase) {
      if (!dot) {
        dot = document.createElement('gdg-touch');
        dot.setAttribute('aria-hidden', 'true');
        dot.style.cssText = 'position:fixed;z-index:2147483647;width:34px;height:34px;margin:-17px 0 0 -17px;border-radius:50%;' +
          'background:rgba(76,141,255,.32);box-shadow:0 0 0 2px rgba(255,255,255,.85);pointer-events:none;transition:opacity .35s,transform .35s;opacity:0';
        document.documentElement.appendChild(dot);
      }
      dot.style.left = x + 'px';
      dot.style.top = y + 'px';
      dot.style.opacity = phase === 'up' ? '0' : '1';
      dot.style.transform = phase === 'up' ? 'scale(1.6)' : 'scale(1)';
    }
    function centerOf(el) {
      var r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    }
    function under(x, y, fallback) {
      var el = document.elementFromPoint(x, y);
      return el && el.localName !== 'gdg-touch' ? el : fallback;
    }
    function fire(type, target, x, y, pointerType) {
      var up = /up$|cancel$/.test(type);
      var o = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, screenX: x, screenY: y,
        button: 0, buttons: up ? 0 : 1, pointerId: 1, pointerType: pointerType || 'mouse', isPrimary: true, width: 1, height: 1, pressure: up ? 0 : 0.5 };
      var Ctor = /^pointer/.test(type) && window.PointerEvent ? window.PointerEvent : window.MouseEvent;
      target.dispatchEvent(new Ctor(type, o));
    }
    function setValue(t, value) {
      if (t.isContentEditable) { t.innerHTML = value; return; }
      var proto = t.localName === 'textarea' ? HTMLTextAreaElement.prototype : t.localName === 'select' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(t, value);   // 프레임워크가 값을 덮어 둔 경우에도 원래 setter 로
      else t.value = value;
    }

    var drag = null;   // 따라가는 쪽의 끌기 — 시작 자리
    function receive(d) {
      var t;
      switch (d.type) {
        case 'gdg:scroll':
          t = find(d.at || d.path);
          if (!t) return;
          mirroring = Date.now();
          t.scrollTop = Math.round(d.ratio * (t.scrollHeight - t.clientHeight));
          return;
        case 'gdg:click':
          t = find(d.at || d.path);
          if (!t) return;
          if (!drag) { var c = centerOf(t); touchDot(c.x, c.y, 'down'); setTimeout(function () { touchDot(c.x, c.y, 'up'); }, 180); }
          if (typeof t.click === 'function') t.click();
          else t.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
          return;
        case 'gdg:pointer': {
          if (d.phase === 'down') {
            t = find(d.at);
            if (!t) { drag = null; return; }
            var r = t.getBoundingClientRect();
            var x0 = r.left + d.rx * r.width, y0 = r.top + d.ry * r.height;
            drag = { t: t, x0: x0, y0: y0, k: d.w ? window.innerWidth / d.w : 1 };
            var tgt = under(x0, y0, t);
            fire('pointerdown', tgt, x0, y0, d.pointerType);
            fire('mousedown', tgt, x0, y0);
            touchDot(x0, y0, 'down');
            return;
          }
          if (!drag) return;
          var x = drag.x0 + (d.dx || 0) * drag.k, y = drag.y0 + (d.dy || 0) * drag.k;
          var at = under(x, y, drag.t);
          if (d.phase === 'move') { fire('pointermove', at, x, y, d.pointerType); fire('mousemove', at, x, y); touchDot(x, y, 'move'); }
          else {
            fire(d.phase === 'cancel' ? 'pointercancel' : 'pointerup', at, x, y, d.pointerType);
            if (d.phase !== 'cancel') fire('mouseup', at, x, y);
            touchDot(x, y, 'up');
            drag = null;
          }
          return;
        }
        case 'gdg:wheel':
          t = find(d.at);
          if (!t) return;
          var w = centerOf(t);
          t.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, view: window, clientX: w.x, clientY: w.y, deltaX: d.dx || 0, deltaY: d.dy || 0, deltaMode: d.mode || 0 }));
          return;
        case 'gdg:input':
          t = find(d.at);
          if (!t) return;
          setValue(t, d.value);
          t.dispatchEvent(d.kind === 'change' ? new Event('change', { bubbles: true }) : new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
          return;
        case 'gdg:key':
          t = find(d.at) || document.activeElement || document.body;
          t.dispatchEvent(new KeyboardEvent(d.kind, { key: d.key, code: d.code, bubbles: true, cancelable: true, shiftKey: !!d.shift, altKey: !!d.alt, ctrlKey: !!d.ctrl, metaKey: !!d.meta }));
          return;
        case 'gdg:submit':
          t = find(d.at);
          if (!t || t.localName !== 'form') return;
          if (t.requestSubmit) t.requestSubmit(); else t.submit();
          return;
        case 'gdg:risk':
          if (engine) engine.showRisk(d.show);
          return;
        case 'gdg:fullscan':
          if (!engine) return;
          engine.fullScan(base).then(function (res) { send('gdg:fullscan', { id: d.id, screens: res.screens, scanned: res.scanned }); });
          return;
        case 'gdg:kept':
          if (engine) engine.showKept(d.show, Array.isArray(d.paths) ? d.paths.slice(0, 200) : []);
          return;
        case 'gdg:pick':
          setPick(d.on);
          return;
        case 'gdg:focus':
          t = find(d.at || d.path);
          if (!t) return;
          t.scrollIntoView({ block: 'center', behavior: 'smooth' });
          t.setAttribute('data-gdg-flash', '');
          setTimeout(function () { t.removeAttribute('data-gdg-flash'); }, 1400);
          return;
      }
    }

    window.addEventListener('message', function (e) {
      var d = e.data;
      if (e.source !== window.parent || !d || typeof d.type !== 'string' || d.type.indexOf('gdg:') !== 0) return;
      if (!allowed(e.origin)) return;
      parentOrigin = e.origin;
      if (d.type === 'gdg:hello') {
        send('gdg:hello', { mode: mode, lib: lib, href: base || location.href, title: document.title });
        if (engine) send('gdg:risks', { items: lastRisks, protected: lastProtected, kept: lastKept, screen: screenInfo(base), fix: hasFix(), stack: detectStack() });
        return;
      }
      try { receive(d); } catch (err) { /* 따라가지 못한 조작은 건너뛴다 */ }
    });

    /* ── 고르기 — 실기기 대조에서 '놓친 곳'을 누르면 그 요소를 알려 준다 ──
       고르는 동안에는 누른 것이 앱에 닿지 않고(클릭 · 포인터를 막는다) 다른 칸으로도 따라가지 않는다.
       아래 보내기보다 먼저 걸어 두어야 같은 캡처 단계에서 먼저 받아 막을 수 있다 */
    var picking = false, pickHover = null, pickStyle = null;
    function setPick(on) {
      picking = !!on;
      if (!pickStyle) {
        pickStyle = document.createElement('style');
        pickStyle.textContent = 'html.gdg-picking, html.gdg-picking * { cursor: crosshair !important; }\n' +
          '[data-gdg-pick] { outline: 2px dashed #ff9f0a !important; outline-offset: 2px !important; }';
        (document.head || document.documentElement).appendChild(pickStyle);
      }
      document.documentElement.classList.toggle('gdg-picking', picking);
      if (!picking && pickHover) { pickHover.removeAttribute('data-gdg-pick'); pickHover = null; }
    }
    function pickTarget(el) {
      while (el && el.nodeType === 1 && isGdgNode(el)) el = el.parentElement;
      if (!el || el.nodeType !== 1 || el === document.body || el === document.documentElement || el.localName === 'gdg-touch') return null;
      return el;
    }
    function bright(str) { var c = parseColor(str); return !!c && c.a > 0.1 && lightness(c) > 0.75; }
    /* 실기기에서 눌린 요소의 종류 짐작 — 시뮬레이터가 덮기 전 원래 칠로 본다 */
    function guessKind(el) {
      if (el.localName === 'img' || el.localName === 'picture') return 'image';
      if (el.localName === 'canvas') return 'canvas-svg';   // 색으로 칠한 캔버스는 안 눌린다 — 눌렸다면 그림(SVG)을 옮긴 캔버스
      if (el.localName === 'svg' || (el.closest && el.closest('svg'))) return 'svg';
      var st = engine && engine.originalStyle ? engine.originalStyle(el) : (function (cs) { return { bg: cs.backgroundColor, bgi: cs.backgroundImage, fg: cs.color, clip: cs.webkitBackgroundClip || cs.backgroundClip, bw: cs.borderTopWidth, bs: cs.borderTopStyle, bc: cs.borderTopColor, shadow: cs.boxShadow }; })(getComputedStyle(el));
      if (/gradient\(/.test(st.bgi || '')) return st.clip === 'text' ? 'clip-text' : 'gradient';
      if (/url\(/.test(st.bgi || '')) return 'image';
      var hasBg = (function (c) { return !!c && c.a > 0.1; })(parseColor(st.bg));
      if (bright(st.bg)) return 'surface';
      var se = sheetEdge(el, function (e, p) { return getComputedStyle(e, p || null); });
      if (se) return 'edge';   // 어두운 막 위의 어두운 시트 · 창 — 실기기에서 경계가 사라진 곳
      if (!hasBg && parseFloat(st.bw) > 0 && st.bs !== 'none' && bright(st.bc)) return 'line';
      if (textOf(el)) return 'text';
      if (st.shadow && st.shadow !== 'none') return 'shadow';
      return 'other';
    }
    function pickInfo(el) {
      var t = textOf(el);
      return { sel: selectorOf(el), path: pathOf(el), label: selectorOf(el) + (t ? ' “' + (t.length > 22 ? t.slice(0, 22) + '…' : t) + '”' : ''), kind: guessKind(el) };
    }
    window.addEventListener('pointermove', function (e) {
      if (!picking) return;
      var t = pickTarget(e.target);
      if (t === pickHover) return;
      if (pickHover) pickHover.removeAttribute('data-gdg-pick');
      pickHover = t;
      if (t) t.setAttribute('data-gdg-pick', '');
    }, true);
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'touchstart', 'touchend'].forEach(function (type) {
      window.addEventListener(type, function (e) {
        if (!picking) return;
        e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      }, { capture: true, passive: false });
    });
    window.addEventListener('click', function (e) {
      if (!picking) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      var t = pickTarget(e.target);
      var info = t ? pickInfo(t) : null;
      setPick(false);
      if (info) send('gdg:picked', { item: info });
    }, true);
    window.addEventListener('keydown', function (e) {
      if (picking && e.key === 'Escape') { setPick(false); send('gdg:picked', { item: null }); }
    }, true);

    /* ── 보내기 ── window 캡처 단계에서 받아 앱이 전파를 막아도 놓치지 않는다 */
    var on = function (type, fn) { window.addEventListener(type, fn, { capture: true, passive: true }); };

    var pendingScroll = null;
    document.addEventListener('scroll', function (e) {
      if (Date.now() - mirroring < 150) return;
      var el = e.target === document ? (document.scrollingElement || document.documentElement) : e.target;
      if (!el || el.nodeType !== 1) return;
      var max = el.scrollHeight - el.clientHeight;
      if (max <= 0) return;
      if (!pendingScroll) requestAnimationFrame(function () {
        if (pendingScroll) send('gdg:scroll', pendingScroll);
        pendingScroll = null;
      });
      pendingScroll = { at: address(el), ratio: el.scrollTop / max };
    }, true);

    on('click', function (e) {
      if (!e.isTrusted || picking) return;
      var a = address(e.target);
      if (a) send('gdg:click', { at: a });
    });

    var down = null, pendingMove = null;
    on('pointerdown', function (e) {
      if (!e.isTrusted || !e.isPrimary || picking) return;
      var a = address(e.target);
      if (!a) return;
      var r = e.target.getBoundingClientRect();
      down = { x: e.clientX, y: e.clientY };
      send('gdg:pointer', { phase: 'down', at: a, rx: r.width ? (e.clientX - r.left) / r.width : 0.5, ry: r.height ? (e.clientY - r.top) / r.height : 0.5, w: window.innerWidth, pointerType: e.pointerType });
    });
    on('pointermove', function (e) {
      if (!e.isTrusted || !down || !e.isPrimary) return;
      if (!pendingMove) requestAnimationFrame(function () {
        if (pendingMove && down) send('gdg:pointer', pendingMove);
        pendingMove = null;
      });
      pendingMove = { phase: 'move', dx: e.clientX - down.x, dy: e.clientY - down.y, pointerType: e.pointerType };
    });
    var end = function (e) {
      if (!e.isTrusted || !down || !e.isPrimary) return;
      if (pendingMove) { send('gdg:pointer', pendingMove); pendingMove = null; }
      send('gdg:pointer', { phase: e.type === 'pointercancel' ? 'cancel' : 'up', dx: e.clientX - down.x, dy: e.clientY - down.y, pointerType: e.pointerType });
      down = null;
    };
    on('pointerup', end);
    on('pointercancel', end);

    var wheel = null;
    on('wheel', function (e) {
      if (!e.isTrusted) return;
      if (!wheel) {
        wheel = { at: address(e.target), dx: 0, dy: 0, mode: e.deltaMode };
        requestAnimationFrame(function () { if (wheel && wheel.at) send('gdg:wheel', wheel); wheel = null; });
      }
      wheel.dx += e.deltaX;
      wheel.dy += e.deltaY;
    });

    var sendInput = function (e) {
      var t = e.target;
      if (!e.isTrusted || !editable(t)) return;
      var a = address(t);
      /* 비밀번호 칸은 표시만 — 뷰어가 흐름을 녹화할 때 값을 저장하지 않게 */
      if (a) send('gdg:input', { kind: e.type, at: a, value: t.isContentEditable ? t.innerHTML : t.value, secret: t.type === 'password' || t.autocomplete === 'one-time-code' });
    };
    on('input', sendInput);
    on('change', sendInput);

    var sendKey = function (e) {
      if (!e.isTrusted || !KEYS[e.key] || e.isComposing) return;
      var t = e.target && e.target.nodeType === 1 ? e.target : document.activeElement;
      if (e.key !== 'Enter' && e.key !== 'Escape' && editable(t)) return;   // 글자칸 안의 방향키 · 공백은 입력 쪽이 맡는다
      send('gdg:key', { kind: e.type, at: address(t), key: e.key, code: e.code, shift: e.shiftKey, alt: e.altKey, ctrl: e.ctrlKey, meta: e.metaKey });
    };
    on('keydown', sendKey);
    on('keyup', sendKey);

    on('submit', function (e) {
      if (!e.isTrusted || e.submitter) return;   // 버튼으로 낸 제출은 클릭이 따라가며 같이 낸다 — 엔터로 낸 제출만
      var a = address(e.target);
      if (a) send('gdg:submit', { at: a });
    });

    /* 프록시 모드 — 같은 사이트 링크는 프록시를 거쳐 열어야 이 칸 안에 머문다.
       따라간 클릭(isTrusted 아님)도 똑같이 바꾼다. 앱이 먼저 막을 수 있게 버블 단계 마지막에 본다 */
    if (proxy && base && viewerOrigin) {
      window.addEventListener('click', function (e) {
        if (e.defaultPrevented) return;
        var a = e.target.closest && e.target.closest('a[href]');
        if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
        var abs = new URL(a.getAttribute('href'), base);
        var b = new URL(base);
        if (abs.origin !== b.origin) return;
        if (abs.pathname === b.pathname && abs.search === b.search && abs.hash) return;
        e.preventDefault();
        location.href = viewerOrigin + proxy + '?mode=' + encodeURIComponent(mode) + '&url=' + encodeURIComponent(abs.href);
      });
    }
  }

  /* ═══════════ 시작 ═══════════ */
  function boot(script) {
    var params = new URLSearchParams(location.search);
    var mode = (script && script.getAttribute('data-mode')) || params.get('gdg') || 'sim';
    var simOn = mode === 'sim' || mode === 'sim-nofix';
    var vo = script && script.getAttribute('data-viewer-origin');
    var px = script && script.getAttribute('data-proxy');
    var imgProxy = vo && px ? function (u) { return vo + px + '?img=' + encodeURIComponent(u); } : null;
    if (simOn) hookCanvas(CAL.svgCanvas.brightness);   // 페이지가 캔버스에 그리기 전에
    var engine = simOn ? createEngine(CAL, imgProxy) : null;
    if (mode === 'sim') document.documentElement.classList.add('is-fdark');   // 실기기라면 검사값 179 로 붙었을 표시
    var go = function () {
      if (engine) {
        engine.start();
        if (params.get('gdg-risk') === '1') engine.showRisk(true);
      }
    };
    /* 다리는 바로 연다 — 사이트의 head 스크립트가 늦어도 뷰어가 이 칸을 알아보게 */
    bridge(engine, mode, script);
    if (document.body) go();
    else document.addEventListener('DOMContentLoaded', go, { once: true });
    api.engine = engine;
    api.mode = mode;
  }

  var api = {
    version: '0.1.0',
    CAL: CAL,
    boot: boot,
    parseColor: parseColor,
    fmt: fmt,
    toOklab: toOklab,
    fromOklab: fromOklab,
    lightness: lightness,
    mapSurface: mapSurface,
    mapText: mapText,
    mapLine: mapLine,
    mapGradient: mapGradient,
    mapShadow: mapShadow,
    edgeLost: edgeLost,
    classifyPixels: classifyPixels,
    hexOf: hexOf,
    firstUrl: firstUrl
  };
  return api;
});
