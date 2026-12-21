import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = resolve(root, 'node_modules/onnxruntime-web/dist');
const dstDir = resolve(root, 'public/ort');
const FILES = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
const checkOnly = process.argv.includes('--check');

function sha256(p) {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

mkdirSync(dstDir, { recursive: true });

let mismatch = false;
for (const name of FILES) {
  const src = resolve(srcDir, name);
  const dst = resolve(dstDir, name);
  if (!existsSync(src)) {
    console.error('[sync-ort] Falta archivo fuente en node_modules:', src);
    process.exit(1);
  }
  if (checkOnly) {
    if (!existsSync(dst) || sha256(src) !== sha256(dst)) {
      console.error('[sync-ort] Desajuste detectado en public/ort/' + name + '. Ejecuta: npm run sync:ort');
      mismatch = true;
    }
  } else {
    copyFileSync(src, dst);
    console.log('[sync-ort] Copiado public/ort/' + name);
  }
}

if (mismatch) process.exit(1);
if (checkOnly) console.log('[sync-ort] public/ort/ coincide exactamente con onnxruntime-web.');
