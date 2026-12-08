import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { inject, localPass, isPrivateAddress } from '../api/proxy.js';

test('로컬 주소 — <base> 만 통과 서버로, 화면 주소(data-base)는 원래 주소 그대로', () => {
  const html = '<html><head><title>x</title></head><body></body></html>';
  const out = inject(html, { base: 'http://localhost:3000/app/', mode: 'sim', viewer: 'http://localhost:5199', sim: '', pass: { from: 'http://localhost:3000', to: 'http://127.0.0.1:40001' } });
  assert.match(out, /<base href="http:\/\/127\.0\.0\.1:40001\/app\/">/);
  assert.match(out, /data-base="http:\/\/localhost:3000\/app\/"/);
  // 바깥 주소는 그대로
  const plain = inject(html, { base: 'https://example.com/', mode: 'sim', viewer: 'http://localhost:5199', sim: '' });
  assert.match(plain, /<base href="https:\/\/example\.com\/">/);
});

test('통과 서버 — 같은 경로로 넘기고 CORS 헤더를 붙인다(글꼴 · fetch 가 출처 없는 칸에서도 받힌다)', async () => {
  const up = http.createServer((req, res) => {
    if (req.url === '/old') { res.writeHead(302, { location: `http://127.0.0.1:${up.address().port}/new` }); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end(`path=${req.url} origin=${req.headers.origin || '-'}`);
  });
  await new Promise((r) => up.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${up.address().port}`;
  try {
    const pass = await localPass(origin);
    assert.match(pass, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal(await localPass(origin), pass);   // 출처마다 하나
    const r = await fetch(pass + '/assets/a.woff2?v=1', { headers: { origin: 'null' } });
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal(await r.text(), 'path=/assets/a.woff2?v=1 origin=-');   // Origin 은 떼고 넘긴다
    const pre = await fetch(pass + '/x', { method: 'OPTIONS', headers: { 'access-control-request-headers': 'x-a' } });
    assert.equal(pre.status, 204);
    const red = await fetch(pass + '/old', { redirect: 'manual' });
    assert.equal(red.headers.get('location'), pass + '/new');   // 원래 서버로 튀어 나가지 않게
  } finally {
    up.close();
  }
});

test('내부 주소 판별', () => {
  assert.equal(isPrivateAddress('127.0.0.1'), true);
  assert.equal(isPrivateAddress('192.168.0.3'), true);
  assert.equal(isPrivateAddress('::1'), true);
  assert.equal(isPrivateAddress('8.8.8.8'), false);
});
