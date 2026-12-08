/* 수정 요청 지시서 — 뷰어가 모은 위험 요소를 Claude 가 바로 고칠 수 있는 글로 만든다.
 * 사람이 읽는 본문 + 기계가 읽는 JSON(```json gdg-report```) 두 부분. 복사 · .md 내려받기 · (2단계) GitHub 이슈 ·
 * Claude Code 스킬이 모두 이 한 형식을 쓴다 — 형식을 바꾸면 REPORT_VERSION 을 올린다.
 */
export const REPORT_VERSION = 1;
export const RUNTIME_REPO = 'https://github.com/allone401/galaxy-dark-guard';
const RUNTIME_RAW = 'https://cdn.jsdelivr.net/gh/allone401/galaxy-dark-guard@main/packages/runtime';

export const STACKS = {
  vanilla: '바닐라 HTML · CSS · JS',
  react: 'React / Next.js',
  vue: 'Vue / Nuxt',
  other: '기타'
};

/* 저장소 칸 글 → GitHub owner · repo · 폴더. "my-org/my-app · web/", "https://github.com/a/b/tree/main/web" 등 */
export function parseRepo(text) {
  let t = String(text || '').trim();
  if (!t) return null;
  t = t.replace(/^https?:\/\/(www\.)?github\.com\//i, '').replace(/\.git$/i, '');
  const [head, ...rest] = t.split(/\s*[·|,]\s*|\s+/).filter(Boolean);
  const parts = (head || '').split('/').filter(Boolean);
  if (parts.length < 2 || !/^[\w.-]+$/.test(parts[0]) || !/^[\w.-]+$/.test(parts[1])) return null;
  let path = parts.slice(2).join('/');
  path = path.replace(/^(tree|blob)\/[^/]+\/?/, '');   // GitHub 주소의 브랜치 부분
  if (!path && rest.length) path = rest.join('/');
  path = path.replace(/^\/+|\/+$/g, '');
  return { owner: parts[0], repo: parts[1], path };
}

/* package.json → 스택. 저장소를 읽을 수 있을 때 사이트에서 알아낸 것보다 정확하다 */
export function stackFromPackage(pkg) {
  const deps = { ...(pkg && pkg.dependencies), ...(pkg && pkg.devDependencies) };
  const v = (k) => (deps[k] ? ` ${String(deps[k]).replace(/^[\^~]/, '')}` : '');
  if (deps.next) return { id: 'react', name: 'Next.js (React)', why: `package.json 의 next${v('next')}` };
  if (deps['@remix-run/react']) return { id: 'react', name: 'Remix (React)', why: 'package.json 의 @remix-run/react' };
  if (deps.react) return { id: 'react', name: 'React', why: `package.json 의 react${v('react')}` };
  if (deps.nuxt) return { id: 'vue', name: 'Nuxt (Vue)', why: `package.json 의 nuxt${v('nuxt')}` };
  if (deps.vue) return { id: 'vue', name: 'Vue', why: `package.json 의 vue${v('vue')}` };
  if (deps.svelte || deps['@sveltejs/kit']) return { id: 'other', name: 'Svelte', why: 'package.json 의 svelte' };
  if (deps['@angular/core']) return { id: 'other', name: 'Angular', why: 'package.json 의 @angular/core' };
  return { id: 'vanilla', name: '바닐라 HTML · CSS · JS', why: 'package.json 에 화면 틀(프레임워크)이 없어요' };
}

const STACK_SOURCE = { site: '사이트에서 자동으로 알아냄', repo: '저장소에서 자동으로 알아냄', manual: '직접 고름' };

/* 수정 목록에 담긴 길 — 범위를 밝힐 때 쓴다 */
export function sourceLabel(src) {
  if (src === 'manual') return '직접 담음';
  if (src === 'scan') return '전체 검사';
  if (typeof src === 'string' && src.startsWith('flow:')) return `흐름 · ${src.slice(5)}`;
  return String(src || '');
}
/* 지시서의 "범위" 한 줄 — 어떤 길로 모은 화면들인지 */
export function scopeLine(screens) {
  const all = new Set();
  for (const s of screens) for (const src of s.sources || []) all.add(src);
  const parts = [];
  if (all.has('scan')) parts.push('앱이 미리 만들어 둔 모든 화면(숨은 화면까지 전체 검사)');
  const flows = [...all].filter((x) => String(x).startsWith('flow:')).map((x) => `'${String(x).slice(5)}'`);
  if (flows.length) parts.push(`녹화한 흐름 ${flows.join(' · ')}을 재생하며 지나간 화면`);
  if (all.has('manual')) parts.push('직접 담은 화면');
  return parts.length ? parts.join(' + ') : '직접 담은 화면';
}

const KIND_TITLE = {
  surface: '밝은 면이 눌려요',
  text: '연한 색 글자가 눌려요',
  gradient: '그라데이션이 눌려요',
  'clip-text': '그림 글자가 지워져요',
  line: '테두리 색이 바뀌어요',
  shadow: '그림자 · 막이 회청색이 돼요',
  image: '밝은 그림이 눌려요',
  'image-unknown': '그림 밝기를 읽지 못했어요(밝으면 눌려요)',
  svg: 'SVG 칠이 눌려요',
  'canvas-svg': 'SVG 를 옮겨 그린 캔버스가 눌려요',
  edge: '어두운 시트 · 창이 뒤 막과 구분되지 않아요',
  'dark-gradient': '어두운 그라데이션 그림이 바탕에 묻혀요'
};

function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || '').trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
/* 연한 글자 → 같은 밝기의 흰색 + 투명도. 실기기에서 맞춘 값과 같은 셈: #D7D7D7 → 0.84 · #AAAAAA → 0.67(실기기 0.66) */
export function whiteAlphaFor(hex) {
  const c = hexRgb(hex);
  if (!c) return null;
  const luma = (0.299 * c.r + 0.587 * c.g + 0.114 * c.b) / 255;
  return Math.round(luma * 100) / 100;
}
const isColor = (v) => /^#[0-9a-f]{6}$/i.test(v || '') || /^rgba?\(/i.test(v || '');
const short = (s, n = 60) => (String(s || '').length > n ? String(s).slice(0, n) + '…' : String(s || ''));
const code = (s) => '`' + String(s).replace(/`/g, 'ˋ') + '`';
const isSvg = (u) => /^data:image\/svg\+xml/i.test(u || '') || /\.svg(?:[?#]|$)/i.test(u || '');

/* 종류별 고치는 법 — 원래 값을 넣은 구체적인 코드로 */
export function fixFor(item) {
  const sel = item.sel || 'SELECTOR';
  const orig = item.orig || '';
  switch (item.kind) {
    case 'surface':
      return isColor(orig)
        ? `요소에 ${code('data-gdg="face"')} · CSS ${code(`.is-samsung ${sel} { --face: ${orig}; }`)} — 밑에 캔버스를 깔아 원래 색으로 칠해요`
        : `요소에 ${code('data-gdg="face"')} · CSS ${code(`.is-samsung ${sel} { --face: <원래 배경 대표색>; }`)} — 배경을 그림(${short(orig, 40) || 'url'})으로 칠했으니 시안의 단색을 넣어요`;
    case 'text': {
      const a = whiteAlphaFor(orig);
      const tokenFix = a != null ? `${code(`rgba(255, 255, 255, ${a})`)}` : '같은 밝기의 흰색 + 투명도';
      return `색을 토큰으로 쓰고 ${code('html.is-samsung.is-fdark')}(어둡게 보기 켬)에서만 그 토큰을 ${tokenFix}로 덮어써요(원래 ${orig || '연한 색'}). 정확한 색이 꼭 필요하면 ${code('data-gdg="tint"')} + ${code(`--tint: ${orig || '<원래 색>'}`)}`;
    }
    case 'gradient':
      return `단색 면이면 ${code('data-gdg="face"')} + ${code('--face')}, 그림이면 단색 + 투명도 마스크로 바꾼 사본을 ${code('.is-samsung')}에서만 써요`;
    case 'clip-text':
      return `${code(`.is-samsung.is-fdark ${sel} { background: none; color: #fff; -webkit-mask-image: linear-gradient(180deg, #000, rgba(0,0,0,.72)); }`)} — 흰 글자 + 마스크는 눌리지 않아요(연한 단색 글자는 눌려요). 모습이 바뀌니 어둡게 보기 켬에서만`;
    case 'line':
      return `테두리는 ${code('transparent')}로 두고 ${code('class="gdg-ring"')} + ${code(`--ring: ${orig || '#fff'}; --ring-c: ${orig || '#fff'}`)} — 글자(█)로 칠한 1px 고리`;
    case 'shadow': {
      /* 그림자 색이 밝으면 빛(glow), 어두우면 막 — 고치는 법이 다르다 */
      const m = /rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/.exec(orig);
      const light = m ? (0.299 * m[1] + 0.587 * m[2] + 0.114 * m[3]) / 255 > 0.5 : false;
      return light
        ? `밝은 빛 그림자는 어둡게 눌려 탁해져요. ${code(`.is-samsung.is-fdark ${sel} { box-shadow: none; }`)}로 어둡게 보기 켬에서만 빛을 빼거나, 꼭 필요하면 빛을 그림(PNG)으로 만들어 ${code('data-gdg="logo"')}로 그려요`
        : `어두운 막이면 막 요소에 ${code('data-gdg="dim"')} + 구멍 자리에 ${code('data-gdg-hole')}, ${code(`.is-samsung.is-fdark ${sel} { box-shadow: none; }`)} — 큰 어두운 그림자는 밝은 회청색으로 바뀌어요`;
    }
    case 'image': {
      const name = orig ? ` (그림: ${short(orig.split('/').pop(), 48)})` : '';
      return isSvg(orig)
        ? `SVG 그림은 캔버스로 옮겨 그려도 눌려요(흰 → 179) — ${code('data-gdg="logo"')}로는 못 지켜요. 한 색 모양이면 ${code('data-gdg="icon"')} + ${code('--icon: <원래 색>')}(그림을 마스크로 써서 캔버스 색으로 칠해요), 여러 색이면 2 ~ 4배 PNG · WebP 사본을 만들어 ${code('.is-samsung')}에서만 그 사본에 ${code('data-gdg="logo"')}${name}`
        : `${code('<img>')}에 ${code('data-gdg="logo"')} — 같은 그림을 그린 캔버스로 바꿔 끼워요(PNG · WebP 처럼 래스터 그림은 캔버스에서 그대로 남아요). 흰 단색 아이콘이면 ${code('data-gdg="icon"')}${name}`;
    }
    case 'image-unknown':
      return `그림이 밝으면 ${isSvg(orig) ? `SVG 라 ${code('data-gdg="icon"')}(한 색) 또는 PNG · WebP 사본 + ${code('data-gdg="logo"')}` : code('data-gdg="logo"')}, 어두우면 그대로 둬요${orig ? ` (그림: ${short(orig.split('/').pop(), 48)})` : ''}`;
    case 'svg':
      return `인라인 SVG 는 캔버스로 옮겨도 눌려요. 한 색이면 ${code('<img>')}로 빼서 ${code('data-gdg="icon"')}(마스크), 여러 색이면 PNG · WebP 사본 + ${code('data-gdg="logo"')}, 그라데이션 SVG 면 단색 + 투명도 마스크 사본으로`;
    case 'canvas-svg':
      return `이 캔버스에 SVG 그림을 옮겨 그렸어요${orig ? `(${short(orig.split('/').pop(), 48)})` : ''}. 어둡게 보기는 캔버스에 **색으로 칠한 것**(fillRect · 글자)과 PNG · WebP 그림만 그대로 두고, 옮겨 그린 SVG 는 같이 눌러요(흰 → 179 — 어둡게 보기 감지와 같은 원리). ` +
        `① 한 색 모양이면 ${code('data-gdg="icon"')}처럼 그림을 마스크로 쓰고 캔버스를 그 색으로 칠해요. ` +
        `② 옅은 바탕 · 테두리(투명도 8 ~ 25%)면 그 자리에 흰색 · 연한 색 반투명 █ 글자를 겹쳐요 — ${code(`html.is-samsung.is-fdark ${sel}::before { content: "\\2588"; color: rgba(197, 218, 243, .25); … }`)}. ` +
        `③ 여러 색 그림이면 PNG · WebP 사본을 옮겨 그려요. 캔버스에 같은 모양을 ${code('fillRect')} · ${code('Path2D')}로 직접 칠해도 돼요`;
    case 'dark-gradient':
      return `글자 없는 어두운 그라데이션 그림이에요${orig ? `(${code(short(orig, 90))})` : ''}. 어둡게 보기는 어두운 CSS 칠도 더 검게 눌러(폴드는 거의 검정) 바탕에 묻혀요 — 보정 기기(S26 FE)에서는 덜할 수 있어요. ` +
        `어둡게 보기 켬에서만 ${code(`html.is-samsung.is-fdark ${sel} { background: none; }`)} 하고 ${code('::before')}에 흰색 반투명 █ 글자(${code('content: "\\2588"; color: rgba(255, 255, 255, .16)')})를 깔아 원래 그라데이션 방향대로 ${code('mask: linear-gradient(…)')}를 걸어요(여러 방향이면 마스크 두 개 + ${code('mask-composite: intersect')}). 캔버스에 같은 그라데이션(${code('createLinearGradient')})을 칠해도 돼요`;
    case 'edge':
      return `어두운 막 위에 뜬 어두운 판이에요. 어둡게 보기가 어두운 CSS 바탕도 더 검게 눌러(폴드는 거의 검정) 뒤 막과 구분되지 않아요. ` +
        `① 같은 색 캔버스 면으로 칠해요 — 판에 ${code('data-gdg="face"')} · CSS ${code(`.is-samsung ${sel} { --face: ${orig || '<판 색>'}; }`)}(색이 그대로라 눌리지 않아요). ` +
        `② 판이 스크롤 상자(${code('overflow: auto')})면 판 안의 캔버스는 내용과 같이 움직여 처음 한 화면만 칠해져요 — 판을 감싸는 같은 크기 · 스크롤 안 되는 요소에 ${code('data-gdg="face"')}를 달고 ${code(`.is-samsung ${sel} { background: transparent; }`)}, 올라오는 움직임(animation)도 감싸는 요소로 옮겨요. ` +
        `③ 그래도 경계가 약하면 어둡게 보기 켬에서만 흰색+투명도 █ 고리 — ${code('class="gdg-ring"')} + ${code(`html.is-samsung.is-fdark ${sel} { --ring-c: rgba(255, 255, 255, 0.14); }`)}. 빛 그림자(${code('box-shadow')})는 폴드에서 거의 검게 눌려서 경계로 못 써요. ` +
        `같은 바탕 색을 쓰는 다른 시트 · 창도 같이 고쳐요`;
    default:
      return '요소를 확인해 주세요';
  }
}

function stackNote(stack) {
  if (stack === 'react') return '- React / Next.js: 두 파일을 `public/`에 두고 `index.html`(Next 는 `_document` · `app/layout`)의 `<head>` 맨 위에 넣어요. JSX 요소에 `data-gdg` 속성을 그대로 달면 돼요 — 나중에 그려지는 요소도 런타임이 알아서 잡아요.';
  if (stack === 'vue') return '- Vue / Nuxt: 두 파일을 `public/`에 두고 `index.html`(Nuxt 는 `app.head`)의 `<head>` 맨 위에 넣어요. 템플릿 요소에 `data-gdg` 속성을 달면 돼요.';
  if (stack === 'other') return '- 프레임워크에 맞게 `<head>` 맨 위에서 두 파일을 읽게 해 주세요. 요소에는 `data-gdg` 속성을 달아요.';
  return '- 바닐라: `index.html`의 `<head>` 맨 위에 넣어요.';
}

/**
 * @param {object} r
 * @param {string} r.site            비교한 사이트 주소
 * @param {string} [r.viewer]        이 사이트를 연 뷰어 주소(확인용)
 * @param {boolean} [r.hasRuntime]   사이트에 Galaxy Dark Guard 런타임이 이미 붙어 있나
 * @param {{name?:string, repo?:string, stack?:string, note?:string}} [r.project]
 * @param {{heading:string, href:string, items:object[]}[]} r.screens
 * @param {string} [r.createdAt]
 * @param {string} [r.calibration]
 */
export function buildFixPrompt(r) {
  const project = r.project || {};
  const stack = STACKS[project.stack] ? project.stack : 'vanilla';
  const screens = (r.screens || []).filter((s) => s.items && s.items.length);
  const total = screens.reduce((n, s) => n + s.items.length, 0);
  const L = [];

  L.push('# 갤럭시 어둡게 보기 대응 요청');
  L.push('');
  const nScreens = screens.filter((s) => !s.common).length;
  const common = screens.find((s) => s.common);
  L.push(`삼성 인터넷 '어둡게 보기'(강제 다크)에서 아래 ${nScreens}개 화면${common ? ` · 공통 요소 ${common.items.length}개` : ''} · 모두 ${total}개 요소가 어둡게 눌려 보여요. 고쳐 주세요.`);
  L.push('');
  L.push('## 배경');
  L.push("- 어둡게 보기는 페이지에 '라이트'라고 답해서 CSS(`prefers-color-scheme`)로는 알 수 없어요. 크롬 강제 다크로도 재현되지 않아요.");
  L.push('- 밝은 CSS 색 · 그라데이션 · SVG · `<img>` · 연한 색 글자는 눌리고, **캔버스에 색으로 칠한 것 · PNG · WebP 를 옮긴 캔버스 · 흰 글자 · 흰색+투명도 글자 · 마스크만 원래 색으로 남아요**(Galaxy S26 FE · 삼성 인터넷 29 실기기).');
  L.push('- **SVG 그림을 캔버스에 옮겨 그린 것은 같이 눌려요**(흰 → 179 — 어둡게 보기 감지와 같은 원리, 폴드 실기기 12-08). SVG 는 마스크(`data-gdg="icon"`)나 PNG · WebP 사본으로 지켜요.');
  L.push('- 아래 목록은 Galaxy S26 FE 에 맞춘 시뮬레이터 결과예요. 기기마다 눌리는 정도가 조금 달라요(예: 폴드에서는 밝은 빛 그림자와 어두운 CSS 칠이 거의 검게 눌렸어요). 캔버스에 색으로 칠한 면은 기기와 상관없이 원래 색으로 남아요.');
  L.push(`- 그래서 [Galaxy Dark Guard](${RUNTIME_REPO}) 런타임으로 삼성 인터넷에서만 꼭 밝아야 하는 면을 캔버스로 한 번 더 칠해요. 다른 브라우저 화면은 바뀌지 않아요.`);
  L.push('');
  L.push('## 대상');
  L.push(`- 사이트: ${r.site}`);
  if (project.name) L.push(`- 프로젝트: ${project.name}`);
  if (project.repo) L.push(`- 저장소 · 폴더: ${project.repo}`);
  const stackName = project.stackName || STACKS[stack];
  const stackFrom = project.stackSource ? ` — ${STACK_SOURCE[project.stackSource] || project.stackSource}${project.stackWhy ? ` · 근거: ${project.stackWhy}` : ''}` : '';
  L.push(`- 스택: ${stackName}${stackFrom}${project.stackSource && project.stackSource !== 'manual' ? '. 프로젝트를 보고 다르면 실제에 맞춰 주세요' : ''}`);
  L.push(`- 범위: ${scopeLine(screens)} — 여기 없는 화면은 검사하지 않았어요`);
  if (r.viewer) L.push(`- 비교 뷰어: ${r.viewer}`);
  if (project.note) L.push(`- 메모: ${project.note}`);
  L.push('');
  L.push('## 1. 런타임 붙이기');
  L.push('먼저 프로젝트에 **자체 삼성 인터넷 대응**(`is-samsung` 클래스, 캔버스로 다시 칠하는 코드 등)이 이미 있는지 찾아 보세요. 있으면 런타임을 새로 넣지 말고 그 방식에 아래 요소를 더해요.');
  L.push('');
  L.push('두 가지 표시를 구분해요 — `is-samsung` 은 **삼성 인터넷이면 어둡게 보기를 껐어도** 붙고, `is-fdark` 는 **어둡게 보기가 켜졌을 때만** 붙어요(흰 SVG 를 캔버스에 그려 다시 읽은 값이 250 미만이면 — 실기기 179). 런타임이 둘 다 붙여 줘요. 자체 대응이 있는데 어둡게 보기 감지가 없으면 같은 방식의 감지를 더해요. 감지 전 한순간 · 감지 실패 때는 원래 색이 나와야 안전해요.');
  L.push('');
  if (r.hasRuntime) {
    L.push('이 사이트에는 런타임이 이미 붙어 있어요. 이 단계는 건너뛰어요.');
  } else {
    L.push(`[gdg.js](${RUNTIME_RAW}/gdg.js) · [gdg.css](${RUNTIME_RAW}/gdg.css)를 프로젝트에 **파일로 복사**해 넣고(운영에서 CDN 을 직접 부르지 않아요), \`<head>\` 맨 위에 **defer 없이** 넣어요.`);
    L.push('');
    L.push('```html');
    L.push('<link rel="stylesheet" href="gdg.css">');
    L.push('<script src="gdg.js"></script>');
    L.push('```');
    L.push(stackNote(stack));
  }
  L.push('');
  L.push('## 2. 요소 고치기');
  /* 시트 · 창 경계는 화면마다 흩어져 나와도 고치는 방식이 같다 — 한 곳에 모아 빠뜨리지 않게 */
  const sheets = [];
  screens.forEach((s) => s.items.forEach((it) => {
    const name = it.sel || it.label;
    if (it.kind === 'edge' && name && !sheets.includes(name)) sheets.push(name);
  }));
  if (sheets.length > 1) {
    L.push('');
    L.push(`> 어두운 시트 · 창 ${sheets.length}곳이 같은 문제예요 — ${sheets.map(code).join(' · ')}. 아래 화면마다 흩어져 있어도 같은 방식으로 한 번에 고쳐요.`);
  }
  let n = 0;
  screens.forEach((s) => {
    L.push('');
    if (s.common) {
      L.push(`### 공통 요소 — 여러 화면에 함께 쓰여요`);
      L.push('컴포넌트(또는 공통 CSS)에서 한 번 고치면 모든 화면에 적용돼요.');
    } else {
      n += 1;
      L.push(`### 화면 ${n} — ${s.heading || '(제목 없음)'}`);
      L.push(s.where ? `위치: ${code(s.where)}${s.href ? ` · 주소: ${s.href}` : ''}` : `주소: ${s.href}`);
    }
    L.push('');
    s.items.forEach((it, i) => {
      const text = it.text ? ` “${short(it.text, 30)}”` : '';
      const used = Array.isArray(it.screens) && it.screens.length ? ` · ${it.screens.length}개 화면(${it.screens.slice(0, 4).join(', ')}${it.screens.length > 4 ? ' 외' : ''})` : '';
      L.push(`${i + 1}. ${code(it.sel || it.label)}${text} — ${KIND_TITLE[it.kind] || it.kind}${it.orig && isColor(it.orig) ? ` (원래 ${it.orig})` : ''}${used}`);
      L.push(`   - ${fixFor(it)}`);
    });
  });
  L.push('');
  L.push('## 3. 규칙');
  L.push('- 바꾸는 규칙은 모두 `.is-samsung` 아래에만 둬요. 아이폰 · 크롬 화면은 그대로여야 해요.');
  L.push('- **색 · 그림자처럼 보이는 모습을 바꾸는 규칙**(흰색 + 투명도 글자, 그림자 빼기, 그림 글자를 흰 글자로)은 `.is-samsung.is-fdark` 아래에 둬요 — 어둡게 보기를 끈 갤럭시는 시안 그대로여야 해요. 캔버스로 같은 그림 · 색을 다시 그리는 것(face · logo · icon · tint)은 켜든 끄든 같아 보여서 `.is-samsung` 이면 돼요.');
  L.push('- 그림을 캔버스로 바꿔 끼울 때(logo 등 자체 코드로 할 때 특히):');
  L.push('  - 시작할 때 그 `<img>` 를 잡아 두는 JS(애니메이션 · 날갯짓 등)는 교체 뒤 끊겨요 — 그때그때 찾게 바꿔요.');
  L.push('  - CSS 가 `img` 로 고른 자리(`.x > img`, `.slot img { rotate: … }`)는 캔버스를 못 골라 크기 · 회전이 빠져요 — `:is(img, canvas)` 로 넓혀요.');
  L.push('  - class 뿐 아니라 `data-` 속성 · 인라인 style 도 옮기고, 해상도는 (offset 크기 × 앱 배율 × devicePixelRatio, 최소 원본 크기)로 그려요 — 기울어 움직이는 요소는 getBoundingClientRect 로 재면 틀려요.');
  L.push('- `--face` · `--tint` 에는 시안의 **원래 색**을 그대로 넣어요(위에 적힌 값).');
  L.push('- 선택자는 찾기 쉽게 적은 이름이라 실제 코드와 다를 수 있어요. 못 찾으면 글자로 찾고, 그래도 없으면 건너뛰고 알려 주세요.');
  L.push('- 같은 컴포넌트가 여러 화면에 있으면 컴포넌트 쪽에서 한 번에 고쳐요.');
  L.push('');
  L.push('## 4. 확인');
  L.push(`- 비교 뷰어${r.viewer ? `(${r.viewer})` : ''}에서 '대응 후' · '비교'로 열어 위 요소가 위험 목록에서 빠지고 '지킨 요소'에 들어오는지 봐요.`);
  L.push('- **어둡게 보기를 끈** 삼성 인터넷에서도 시안과 같은지 봐요 — 색 · 그림자 규칙이 `.is-fdark` 없이 걸리면 끔 상태가 시안과 달라져요.');
  L.push('- 마무리 전에 삼성 리모트 테스트 랩에서 실기기로 어둡게 보기 켬 · 끔을 한 번씩 봐요.');
  L.push('');
  /* 저장소에 올리기 — 붙여 넣기 한 번으로 PR 까지. 기본 브랜치는 합치면 바로 배포되는 저장소가 있어서 건드리지 않는다 */
  const day = String(r.createdAt || new Date().toISOString()).slice(0, 10).replace(/-/g, '');
  const branch = `gdg/galaxy-dark-${day}`;
  const repoName = parseRepo(project.repo || '');
  L.push('## 5. 저장소에 올리기');
  L.push(`- **기본 브랜치(main 등)에 바로 커밋하지 말고** 새 브랜치 \`${branch}\` 를 만들어요(같은 이름이 있으면 뒤에 \`-2\` 처럼 붙여요).`);
  L.push('- 이번 대응으로 바꾼 파일만 커밋해요 — 복사해 넣은 `gdg.js` · `gdg.css` 포함. 다른 작업 중인 변경이 섞여 있으면 빼고, 무엇을 뺐는지 알려 주세요.');
  L.push(`- 커밋 메시지: \`fix(galaxy-dark): 삼성 인터넷 어둡게 보기 대응 — 화면 ${nScreens}개 · 요소 ${total}개\` (저장소에 커밋 메시지 규칙이 있으면 그걸 따라요)`);
  /* 전 · 후 비교 그림 — 갤럭시 어둡게 보기 칸을 대응 전(지금 배포본) · 대응 후(고친 코드)로 찍어 PR 에 붙인다 */
  const repoArg = repoName ? `${repoName.owner}/${repoName.repo}` : '<이 저장소 owner/name>';
  const cmd = r.shots || 'node "<Galaxy Dark Guard 폴더>/scripts/shots.mjs"';
  L.push(`- 브랜치를 원격에 올리고 ${repoName ? `\`${repoName.owner}/${repoName.repo}\` 에 ` : ''}PR 을 열어요(\`gh pr create\` 가 있으면 그걸로). PR 템플릿 · 브랜치 이름 규칙 · CONTRIBUTING 이 있으면 그걸 먼저 따라요.`);
  L.push('- PR 본문에는 고친 화면 · 요소, 고치지 못하고 건너뛴 요소와 이유, 확인 방법(비교 뷰어 · 실기기)을 적고, 맨 아래에 이 요청서의 기계용 리포트를 접어서 붙여요. 비교 그림은 다음 단계에서 도구가 넣어요.');
  L.push('- **PR 을 연 다음, 전 · 후 비교 그림을 PR 에 자동으로 실어요**(어디가 대응됐는지 리뷰어가 PR 에서 바로 보고 판단하게 — 사람에게 묻지 않고 바로 해요):');
  L.push('  1. "대응 후"로 쓸 고친 코드를 정해요 — 정적 파일 앱이면 그 **앱 폴더**를 아래 `--serve` 로 넘겨요(도구가 CORS 를 허용한 서버를 직접 띄워 마스크 아이콘 · 글꼴이 실기기처럼 보여요). 빌드가 필요한 앱이면 개발 서버를 띄우고 그 주소를 `--after <주소>` 로 넘겨요(`python3 -m http.server` 처럼 CORS 를 안 보내는 서버는 마스크 아이콘이 빠져 보일 수 있어요).');
  L.push('  2. 이 요청서 전체를 파일로 저장해요(예: 임시 폴더의 `gdg-request.md`).');
  L.push(`  3. \`${cmd} --before ${r.site} --serve <앱 폴더> --report <2의 파일> --upload ${repoArg} --folder ${branch} --pr <PR 번호>\` (개발 서버면 \`--serve <앱 폴더>\` 대신 \`--after <주소>\`)`);
  L.push(`     — 갤럭시 칸을 어둡게 보기 **켬**(대응 전 · 후)과 **끔**(시안 · 대응 전 · 후)으로 찍어 붙이고, 저장소의 \`gdg-shots\` 브랜치(그림 전용 · main 과 섞이지 않음)에 찍은 때를 붙인 새 파일로 올린 뒤, PR 본문의 '전 · 후 비교' 칸에 자동으로 넣어요. 끔 그림이 시안과 다르면 색 · 그림자 규칙이 \`.is-fdark\` 없이 걸린 거라 고쳐요.`);
  L.push('  4. 리뷰를 받고 코드를 고치면 **같은 명령을 다시 돌려요** — 예전 그림은 남기고 새 그림을 올려, 본문의 비교 칸을 새 그림으로 바꾸고 PR 에 "다시 찍었어요" 댓글을 남겨요. 그림 파일은 이 브랜치에 커밋하지 않아요.');
  L.push('  - 크롬이 없거나 캡처 · 올리기가 막히면 PR 은 그대로 두고, 본문에 못 넣은 이유를 적어요.');
  L.push('- 푸시나 PR 이 권한 등으로 막히면 커밋까지만 하고, 막힌 이유와 직접 올리는 방법을 알려 주세요.');
  L.push('- 끝나면 PR 주소(또는 브랜치 이름), 바꾼 파일, 건너뛴 요소를 알려 주세요.');
  L.push('');
  L.push('<details><summary>기계용 리포트 (Galaxy Dark Guard)</summary>');
  L.push('');
  L.push('```json gdg-report');
  L.push(JSON.stringify({
    gdgReport: REPORT_VERSION,
    createdAt: r.createdAt || new Date().toISOString(),
    calibration: r.calibration || '',
    site: r.site,
    viewer: r.viewer || '',
    hasRuntime: !!r.hasRuntime,
    project: { name: project.name || '', repo: project.repo || '', stack, stackName: project.stackName || STACKS[stack], stackSource: project.stackSource || '', stackWhy: project.stackWhy || '', note: project.note || '' },
    screens: screens.map((s) => ({
      heading: s.heading || '',
      href: s.href || '',
      where: s.where || '',
      common: !!s.common,
      sources: s.sources || [],
      items: s.items.map((it) => ({ kind: it.kind, sel: it.sel || '', text: it.text || '', orig: it.orig || '', path: it.path || '', ...(it.screens ? { screens: it.screens } : {}) }))
    }))
  }, null, 2));
  L.push('```');
  L.push('');
  L.push('</details>');
  return L.join('\n') + '\n';
}

/* 지시서에서 기계용 리포트만 다시 읽는다 — 스킬 · 이슈 쪽에서 쓴다 */
export function parseFixReport(md) {
  const m = /```json gdg-report\n([\s\S]*?)\n```/.exec(md || '');
  return m ? JSON.parse(m[1]) : null;
}

/* 여러 화면에 똑같이 나오는 요소(선택자 · 종류 · 원래 값이 같음)를 "공통 요소"로 뽑는다 */
export function groupCommon(screens, min = 2) {
  const keyOf = (it) => `${it.sel}|${it.kind}|${it.orig}`;
  const where = new Map();
  for (const s of screens) {
    const seen = new Set();
    for (const it of s.items) {
      const k = keyOf(it);
      if (seen.has(k)) continue;
      seen.add(k);
      if (!where.has(k)) where.set(k, { item: it, screens: [] });
      where.get(k).screens.push(s.heading || s.key || '');
    }
  }
  const shared = [...where.entries()].filter(([, v]) => v.screens.length >= min);
  const sharedKeys = new Set(shared.map(([k]) => k));
  const out = screens
    .map((s) => ({ ...s, items: s.items.filter((it) => !sharedKeys.has(keyOf(it))) }))
    .filter((s) => s.items.length);
  if (shared.length) {
    out.unshift({ key: 'common', common: true, heading: '공통 요소', href: '', where: '', items: shared.map(([, v]) => ({ ...v.item, screens: v.screens })) });
  }
  return out;
}
