/* 배포용 — 라이브러리와 데모를 apps/viewer 안으로 복사한다(Vercel 루트 = apps/viewer) */
import { cp, mkdir, rm } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'apps/viewer');
await rm(join(out, 'lib'), { recursive: true, force: true });
await rm(join(out, 'demo'), { recursive: true, force: true });
await mkdir(join(out, 'lib'), { recursive: true });
for (const f of ['gdg.js', 'gdg.css']) await cp(join(root, 'packages/runtime', f), join(out, 'lib', f));
for (const f of ['gdg-sim.js', 'calibration.json']) await cp(join(root, 'packages/sim', f), join(out, 'lib', f));
await cp(join(root, 'examples/demo'), join(out, 'demo'), { recursive: true });
console.log('apps/viewer/lib, apps/viewer/demo 준비 완료');
