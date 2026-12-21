import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const checkOnly = process.argv.includes('--check');

const PAIRS = [
  {
    src: resolve(root, 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs'),
    dst: resolve(root, 'public/ort/ort-wasm-simd-threaded.mjs'),
    label: 'public/ort/ort-wasm-simd-threaded.mjs',
  },
  {
    src: resolve(root, 'node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm'),
    dst: resolve(root, 'public/ort/ort-wasm-simd-threaded.wasm'),
    label: 'public/ort/ort-wasm-simd-threaded.wasm',
  },
  {
    src: resolve(root, 'node_modules/@mediapipe/tasks-vision/NOTICE'),
    dst: resolve(root, 'public/licenses/MEDIAPIPE_NOTICE.txt'),
    label: 'public/licenses/MEDIAPIPE_NOTICE.txt',
  },
];

function sha256(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

let mismatch = false;
for (const { src, dst, label } of PAIRS) {
  if (!existsSync(src)) {
    console.error('[sync-ort] Falta archivo fuente en node_modules:', src);
    process.exit(1);
  }
  if (checkOnly) {
    if (!existsSync(dst) || sha256(src) !== sha256(dst)) {
      console.error('[sync-ort] Desajuste detectado en ' + label + '. Ejecuta: npm run sync:ort');
      mismatch = true;
    }
  } else {
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(src, dst);
    console.log('[sync-ort] Copiado ' + label);
  }
}

if (mismatch) process.exit(1);
if (checkOnly) console.log('[sync-ort] public/ort/ y public/licenses/MEDIAPIPE_NOTICE.txt coinciden exactamente.');
