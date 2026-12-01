/* 검사 기록을 내 컴퓨터 파일(~/.galaxy-dark-guard/records.json)에 쌓는다.
   서버(dev.mjs)가 /api/records 로 열어 주고, 내 컴퓨터에서만 열린 서버일 때만 켜진다. */
import { homedir } from 'node:os';
import { join } from 'node:path';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { emptyRecords, normalizeRecords, upsertInspection, upsertVerdict } from '../apps/viewer/records-core.js';

export function recordsDir() {
  return process.env.GDG_HOME || join(homedir(), '.galaxy-dark-guard');
}

export function createRecordsStore(dir = recordsDir()) {
  const file = join(dir, 'records.json');
  let data = null;
  let queue = Promise.resolve();

  async function load() {
    if (data) return data;
    try { data = normalizeRecords(JSON.parse(await readFile(file, 'utf8'))); }
    catch (e) { data = emptyRecords(); }
    return data;
  }
  /* 쓰기는 하나씩 — 임시 파일에 쓰고 바꿔 끼워서, 쓰다 꺼져도 파일이 깨지지 않게 */
  function save() {
    queue = queue.then(async () => {
      await mkdir(dir, { recursive: true });
      const tmp = file + '.tmp';
      await writeFile(tmp, JSON.stringify(data, null, 1));
      await rename(tmp, file);
    }).catch(() => { /* 다음 쓰기에서 다시 */ });
    return queue;
  }

  return {
    dir,
    file,
    async read() { return load(); },
    async putInspection(x) { await load(); const r = upsertInspection(data, x); if (r) await save(); return r; },
    async putVerdict(x) { await load(); const r = upsertVerdict(data, x); if (r) await save(); return r; },
    async clear() { data = emptyRecords(); await save(); return data; }
  };
}

/* 요청 검사 — 이 서버 화면에서 보낸 요청만 받는다.
   Host 를 보면 DNS 바꿔치기(다른 이름으로 이 서버를 부르기)를 막고, Origin 을 보면 다른 사이트가 브라우저를 시켜 쓰는 걸 막는다 */
export function checkRecordsRequest(req, port) {
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`, `[::1]:${port}`];
  if (!hosts.includes(req.headers.host)) return '이 컴퓨터의 주소로만 열 수 있어요';
  const site = req.headers['sec-fetch-site'];
  if (site && site !== 'same-origin' && site !== 'none') return '다른 사이트에서 온 요청이에요';
  if (req.method === 'POST') {
    const origin = req.headers.origin;
    if (!origin || !hosts.map((h) => 'http://' + h).includes(origin)) return '다른 사이트에서 온 요청이에요';
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return 'JSON 으로 보내 주세요';
  }
  return null;
}

function readBody(req, limit = 64 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(new Error('too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function json(res, code, body) {
  res.statusCode = code;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

/* /api/records 길 — 처리했으면 true */
export async function handleRecords(req, res, store, port) {
  const path = new URL(req.url, 'http://x').pathname;
  if (!path.startsWith('/api/records')) return false;
  const bad = checkRecordsRequest(req, port);
  if (bad) { json(res, 403, { error: bad }); return true; }

  if (req.method === 'GET' && path === '/api/records') {
    const data = await store.read();
    json(res, 200, { where: store.file, ...data });
    return true;
  }
  if (req.method !== 'POST') { json(res, 405, { error: '지원하지 않는 요청이에요' }); return true; }

  let body;
  try { body = JSON.parse(await readBody(req)); } catch (e) { json(res, 400, { error: '내용을 읽지 못했어요' }); return true; }
  if (path === '/api/records/inspection') {
    const r = await store.putInspection(body);
    json(res, r ? 200 : 400, r ? { ok: true, inspection: r } : { error: '검사 기록 형식이 아니에요' });
  } else if (path === '/api/records/verdict') {
    const r = await store.putVerdict(body);
    json(res, r ? 200 : 400, r ? { ok: true, verdict: r } : { error: '판정 형식이 아니에요' });
  } else if (path === '/api/records/clear') {
    if (!body || body.confirm !== true) { json(res, 400, { error: '지우려면 확인이 필요해요' }); return true; }
    await store.clear();
    json(res, 200, { ok: true });
  } else {
    json(res, 404, { error: '없는 길이에요' });
  }
  return true;
}
