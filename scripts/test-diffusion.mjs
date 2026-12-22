// Pruebas sin servidor, navegador ni créditos. Ejecutar con Node 22.18+ (registro de módulos TS).
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  diffusionCacheKey, loadCredential, loadDiffusionConfig, requestDiffusion, saveDiffusionConfig,
} from '../src/diffusion.ts';

registerHooks({
  resolve(name, context, next) {
    if (context.parentURL?.includes('/src/') && name.startsWith('./') && !name.endsWith('.ts')) name += '.ts';
    return next(name, context);
  },
});
const { drawDiffusionStep, decodePlate } = await import('../src/diffusionRender.ts');
const { DEFAULT_SILHOUETTE, DEFAULT_PENCIL_STYLE } = await import('../src/portrait.ts');
const base64 = 'iVBORw0KGgo=';
const uri = 'data:image/png;base64,' + base64;
const blob = new Blob([Buffer.from(base64, 'base64')], { type: 'image/png' });
const canvas = { width: 400, height: 500, toBlob: cb => cb(blob), toDataURL: () => uri };
const config = { ...loadDiffusionConfig(), apiKey: 'secret', customEndpointUrl: 'https://mac.test/sketch' };
const send = (patch, signal = new AbortController().signal, photo = canvas) =>
  requestDiffusion(photo, { ...config, ...patch }, signal);

test('Preferencias y claves separadas por proveedor, consentimiento, cuota y borrado', () => {
  const values = new Map();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key),
  } });
  assert.equal(config.rememberKey, false);
  assert.ok(saveDiffusionConfig(config));
  assert.equal(loadDiffusionConfig().customEndpointUrl, config.customEndpointUrl);
  assert.ok(!JSON.stringify([...values]).includes(config.apiKey));
  assert.ok(saveDiffusionConfig({ ...config, rememberKey: true }));
  assert.equal(loadCredential(config).key, 'secret');
  assert.equal(loadCredential({ ...config, provider: 'fal' }).key, '');
  assert.equal(loadCredential({ ...config, openaiBaseUrl: 'https://otro.test' }).key, '');
  assert.ok(saveDiffusionConfig({ ...config, apiKey: '' }));
  assert.equal(loadCredential(config).key, '');
  localStorage.setItem = () => { throw new Error('cuota'); };
  assert.equal(saveDiffusionConfig(config), false);
  delete globalThis.localStorage;
});

test('Clave de caché sensible al destino, modelo, estilo y fuerza, independiente del secreto', () => {
  const key = diffusionCacheKey(config);
  for (const patch of [{ provider: 'fal' }, { strength: 0.4 }, { stylePreset: 'graphite_soft' },
    { openaiBaseUrl: 'https://proxy.test' }, { openaiModel: 'otro' }]) {
    assert.notEqual(diffusionCacheKey({ ...config, ...patch }), key);
  }
  assert.equal(diffusionCacheKey({ ...config, apiKey: '', openaiBaseUrl: config.openaiBaseUrl + '//' }), key);
});

test('OpenAI usa PNG multipart, encuadre vertical, cuadrado y apaisado', async t => {
  for (const [width, size] of [[400, '1024x1536'], [500, '1024x1024'], [750, '1536x1024']]) {
    const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ b64_json: base64 }] }));
    const result = await send({}, undefined, { ...canvas, width });
    assert.equal(result.size, blob.size);
    const [url, { body, headers }] = fetch.mock.calls[0].arguments;
    assert.equal(url, 'https://api.openai.com/v1/images/edits');
    assert.equal(headers.Authorization, 'Bearer secret');
    assert.equal(body.get('model'), 'gpt-image-1');
    assert.equal(body.get('image').name, 'portrait.png');
    assert.equal(body.get('image').type, 'image/png');
    assert.equal(body.get('input_fidelity'), 'high');
    assert.equal(body.get('size'), size);
    fetch.mock.restore();
  }
});

test('fal.ai y endpoint propio envían contratos JSON distintos, token opcional', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(blob));
  await send({ provider: 'fal', falBaseUrl: 'https://fal.run///', falModel: '/fal-ai/flux-kontext/dev' });
  await send({ provider: 'custom', customToken: 'privado' });
  await send({ provider: 'custom' });
  const [[url, fal], [endpoint, local], [, anonymous]] = fetch.mock.calls.map(c => c.arguments);
  assert.equal(url, 'https://fal.run/fal-ai/flux-kontext/dev');
  assert.equal(fal.headers.get('authorization'), 'Key secret');
  const body = JSON.parse(fal.body);
  assert.deepEqual(body, { prompt: body.prompt, image_url: uri, guidance_scale: 3.5, num_images: 1, output_format: 'png' });
  assert.equal(String(endpoint), config.customEndpointUrl);
  assert.equal(local.headers.get('authorization'), 'Bearer privado');
  assert.deepEqual(JSON.parse(local.body), {
    prompt: body.prompt, width: 400, height: 500, strength: 0.65, style: 'graphite_classic', imageBase64: base64,
  });
  assert.ok(!anonymous.headers.has('authorization'));
});

test('Respuestas por URL, base64, data URI y binario. Descargas sin clave', async t => {
  const url = 'https://cdn.test/result';
  let response;
  t.mock.method(globalThis, 'fetch', async (dest, opts) => {
    if (String(dest) !== url) return response;
    assert.equal(opts.headers, undefined);
    assert.equal(opts.credentials, 'omit');
    return new Response(blob);
  });
  for (response of [new Response(blob), new Response(base64), new Response(uri),
    ...[{ imageBase64: uri }, { imageBase64: base64 }, { imageUrl: url }, { url },
      { images: [{ url }] }, { image: { url } }, { data: [{ url }] }, { image: base64 }].map(v => Response.json(v))]) {
    assert.deepEqual(await (await send({})).arrayBuffer(), await blob.arrayBuffer());
  }
});

test('Errores de validación, HTTP y CORS sin exponer claves ni mensajes del servidor', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new TypeError('network'); });
  await assert.rejects(send({ apiKey: ' ' }), /clave API/);
  await assert.rejects(send({ provider: 'custom', customEndpointUrl: 'file:///secret' }), /URL inválida/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(send({}), /CORS.*Tailscale/);
  for (const status of [401, 403, 429, 500]) {
    fetch.mock.mockImplementation(async () => new Response('secret', { status }));
    await assert.rejects(send({}), e => e.message.includes(String(status)) && !e.message.includes('secret'));
  }
});

test('Cancelación y tiempo de espera de 90 segundos también al descargar la imagen', async t => {
  let timer;
  t.mock.method(globalThis, 'setTimeout', (callback, ms) => {
    assert.equal(ms, 90_000);
    timer = callback;
  });
  t.mock.method(globalThis, 'fetch', (_url, { method, signal }) => method === 'POST'
    ? Response.json({ url: 'https://cdn.test/result' })
    : new Promise((_, reject) => {
      signal.throwIfAborted();
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
  const c = new AbortController();
  const first = send({}, c.signal);
  await new Promise(resolve => setImmediate(resolve));
  c.abort();
  await assert.rejects(first, /cancelada/);
  const second = send({});
  await new Promise(resolve => setImmediate(resolve));
  timer();
  await assert.rejects(second, /90 s/);
});

function pixels(width, height) {
  return {
    canvas: { width, height },
    createImageData: () => ({ data: new Uint8ClampedArray(width * height * 4) }),
    getImageData() { return this.image; },
    putImageData(image) { this.image = image; },
  };
}

test('Ajuste cover centrado, luminancia y extracción de bordes en el recorte', async () => {
  const ctx = pixels(8, 4);
  ctx.fillRect = () => {};
  ctx.drawImage = (_, ...args) => assert.deepEqual(args, [0, -2, 8, 8]);
  ctx.image = ctx.createImageData();
  ctx.image.data.fill(255, 0, 4 * 4);
  globalThis.Image = class { naturalWidth = 6; naturalHeight = 6; async decode() {} };
  globalThis.document = { createElement: () => ({ getContext: () => ctx }) };
  try {
    const plate = await decodePlate(blob, 8, 4);
    assert.equal(plate.ink.length, 32);
    assert.equal(plate.ink[0], 0);
    assert.equal(plate.ink[4], 255);
    assert.ok(plate.lines[4] > 0);
  } finally {
    delete globalThis.Image;
    delete globalThis.document;
  }
});

test('Pasos 6–9, tres valores, máscara estricta, contraste, lápiz y capas acumulativas', () => {
  const width = 1536, height = 1;
  const model = {
    width, height, pencil: DEFAULT_PENCIL_STYLE, silhouette: DEFAULT_SILHOUETTE,
    analysis: { aw: 6, ah: 1, usedMulticlass: true,
      mask: Uint8Array.of(0, 1, 1, 1, 1, 1), zoneMap: Uint8Array.of(0, 1, 2, 3, 4, 5) },
  };
  const ink = Uint8ClampedArray.from({ length: width }, (_, i) => i % 256);
  const plate = { ink, smooth: ink.map(v => v / 2), lines: ink.map(v => v % 30) };
  const ctx = pixels(width, height);
  const image = (step, opts = {}, base) => {
    drawDiffusionStep(ctx, model, plate, { step, ...opts }, base);
    return ctx.image.data;
  };
  const levels = new Set(image(7).filter((_, i) => i % 4 === 0));
  assert.equal(levels.size, 3);
  for (const [index, zone] of ['showHair', 'showEars', 'showNeck', 'showShoulders'].entries()) {
    model.silhouette = { ...DEFAULT_SILHOUETTE, [zone]: false };
    for (const step of [6, 7, 8, 9]) {
      const d = image(step);
      const offset = (index + 2) * 1024;
      assert.ok(d.slice(offset, offset + 1024).every(v => v === 255));
      assert.ok(d.slice(0, 1024).every(v => v === 255));
    }
  }
  model.silhouette = DEFAULT_SILHOUETTE;
  const initial = image(9);
  for (const patch of [{}, { contrast: 0.6 }, { lineIntensity: 1.5 }, { shadingSoftness: 1.5 }]) {
    model.pencil = { ...DEFAULT_PENCIL_STYLE, ...patch };
    const expected = image(9);
    if (Object.keys(patch).length) assert.notDeepEqual(expected, initial);
    const previous = pixels(width, height);
    previous.image = previous.createImageData();
    previous.image.data.fill(255);
    for (const step of [6, 8, 9]) {
      const d = image(step, { transparentBg: true }, previous);
      for (let p = 0; p < d.length; p += 4) {
        const base = previous.image.data;
        base[p] = base[p + 1] = base[p + 2] = Math.round(base[p] * (255 - d[p + 3]) / 255);
      }
    }
    assert.deepEqual(previous.image.data, expected);
  }
});
