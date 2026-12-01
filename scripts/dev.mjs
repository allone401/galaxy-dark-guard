/* 로컬 개발 서버 — 뷰어 + 데모 + 라이브러리 + 프록시를 한 주소에서. `npm run dev` → http://localhost:5178 */
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 5178);
process.env.GDG_ALLOW_LOCAL ??= '1';
const { default: proxy } = await import('../apps/viewer/api/proxy.js');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon' };
const MOUNTS = [
  ['/lib/gdg-sim.js', 'packages/sim/gdg-sim.js'],
  ['/lib/calibration.json', 'packages/sim/calibration.json'],
  ['/lib/', 'packages/runtime/'],
  ['/demo/', 'examples/demo/'],
  ['/', 'apps/viewer/']
];

http.createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  if (path === '/api/proxy') return proxy(req, res).catch((e) => { res.statusCode = 500; res.end(String(e)); });
  for (const [prefix, dir] of MOUNTS) {
    if (!(path === prefix || path.startsWith(prefix))) continue;
    let rel = prefix.endsWith('/') ? path.slice(prefix.length) : '';
    let file = normalize(join(root, dir, rel));
    if (!file.startsWith(join(root, dir.replace(/[^/]*$/, '')))) break;
    try {
      if ((await stat(file)).isDirectory()) file = join(file, 'index.html');
      const body = await readFile(file);
      res.setHeader('content-type', TYPES[extname(file)] || 'application/octet-stream');
      res.setHeader('cache-control', 'no-store');
      return res.end(body);
    } catch (e) { break; }
  }
  res.statusCode = 404;
  res.end('not found');
}).listen(PORT, () => console.log(`Galaxy Dark Guard dev → http://localhost:${PORT}`));
