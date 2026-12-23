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
  const gemini = {
    ...config, provider: 'gemini', apiKey: 'solo-gemini', rememberKey: true,
    geminiModel: 'otro-modelo', geminiBaseUrl: 'https://proxy.test/v1beta',
  };
  assert.ok(saveDiffusionConfig(gemini));
  const saved = loadDiffusionConfig();
  assert.equal(saved.provider, 'gemini');
  assert.equal(saved.geminiModel, gemini.geminiModel);
  assert.equal(saved.geminiBaseUrl, gemini.geminiBaseUrl);
  assert.ok(!values.get('loomis.diffusion.preferences').includes(gemini.apiKey));
  assert.deepEqual(loadCredential(saved), { key: gemini.apiKey, remember: true });
  assert.equal(loadCredential({ ...saved, geminiBaseUrl: config.geminiBaseUrl }).key, '');
  assert.ok(saveDiffusionConfig({ ...gemini, apiKey: '', rememberKey: false }));
  assert.ok(!values.has('loomis.diffusion.key.gemini'));
  assert.equal(loadCredential(config).key, 'secret');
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
  const gemini = { ...config, provider: 'gemini' };
  const geminiKey = diffusionCacheKey(gemini);
  assert.notEqual(geminiKey, key);
  assert.notEqual(diffusionCacheKey({ ...gemini, geminiBaseUrl: 'https://proxy.test' }), geminiKey);
  assert.notEqual(diffusionCacheKey({ ...gemini, geminiModel: 'otro' }), geminiKey);
  assert.equal(diffusionCacheKey({ ...gemini, apiKey: '', geminiBaseUrl: gemini.geminiBaseUrl + '/' }), geminiKey);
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

test('Gemini envía generateContent sin clave en la URL y acepta inlineData e inline_data', async t => {
  let part = { inlineData: { mimeType: 'image/png', data: base64 } };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({
    candidates: [{ content: { parts: [{ text: 'Aquí está el retrato.' }, part] } }],
  }));
  const result = await send({ provider: 'gemini' });
  assert.equal(result.type, 'image/png');
  assert.deepEqual(await result.arrayBuffer(), await blob.arrayBuffer());
  const [url, { method, headers, body }] = fetch.mock.calls[0].arguments;
  assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent');
  assert.equal(new URL(url).search, '');
  assert.equal(method, 'POST');
  assert.equal(headers.get('x-goog-api-key'), config.apiKey);
  assert.equal(headers.get('Content-Type'), 'application/json');
  assert.ok(!headers.has('Authorization'));
  const json = JSON.parse(body);
  const prompt = json.contents[0].parts[0].text;
  assert.match(prompt, /pencil portrait/);
  assert.deepEqual(json, {
    contents: [{ parts: [{ text: prompt }, { inline_data: { mime_type: 'image/png', data: base64 } }] }],
    generationConfig: { responseModalities: ['IMAGE', 'TEXT'] },
  });

  part = { inline_data: { mime_type: 'image/jpeg', data: '/9j/2Q==' } };
  const jpeg = await send({ provider: 'gemini', geminiBaseUrl: 'https://proxy.test/v1///', geminiModel: 'otro/modelo ?' });
  assert.equal(fetch.mock.calls[1].arguments[0], 'https://proxy.test/v1/models/otro%2Fmodelo%20%3F:generateContent');
  assert.equal(jpeg.type, 'image/jpeg');
  assert.deepEqual(Buffer.from(await jpeg.arrayBuffer()), Buffer.from([255, 216, 255, 217]));
});

test('Gemini explica bloqueos, motivos de finalización y respuestas sin imagen', async t => {
  let reply;
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply));
  const gemini = { provider: 'gemini' };
  reply = { promptFeedback: { blockReason: 'SAFETY' } };
  await assert.rejects(send(gemini), /Gemini.*bloqueó.*SAFETY/);
  reply = { candidates: [{ finishReason: 'IMAGE_SAFETY' }] };
  await assert.rejects(send(gemini), /Gemini.*ninguna imagen.*IMAGE_SAFETY/);
  reply = { candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'No puedo editar la foto. ' + 'x'.repeat(500) }] } }] };
  await assert.rejects(send(gemini), e => /Gemini.*STOP.*No puedo editar la foto/.test(e.message) && e.message.length < 250);
  reply = { candidates: [{ content: { parts: [{ inlineData: { data: '***' } }] } }] };
  await assert.rejects(send(gemini), /imagen válida/);
});

test('Gemini rechaza claves en la URL y explica errores HTTP y de red', async t => {
  const gemini = { provider: 'gemini' };
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new TypeError('network'); });
  await assert.rejects(send({ ...gemini, geminiBaseUrl: 'https://proxy.test/?key=secret' }), /parámetros/);
  await assert.rejects(send({ ...gemini, apiKey: '' }), /clave API/);
  assert.equal(fetch.mock.callCount(), 0);
  await assert.rejects(send(gemini), /red o CORS/);
  for (const [status, message] of [[400, /solicitud/], [401, /Clave/], [403, /permiso/], [429, /cuota/]]) {
    fetch.mock.mockImplementation(async () => new Response('secret', { status }));
    await assert.rejects(send(gemini), e => message.test(e.message) && e.message.includes(`HTTP ${status}`) && !e.message.includes('secret'));
  }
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
  t.mock.method(globalThis, 'fetch', (url, { method, signal }) => method === 'POST' && !String(url).endsWith(':generateContent')
    ? Response.json({ url: 'https://cdn.test/result' })
    : new Promise((_, reject) => {
      signal.throwIfAborted();
      signal.addEventListener('abort', () => reject(signal.reason));
    }));
  for (const provider of ['openai', 'gemini']) {
    const c = new AbortController();
    const first = send({ provider }, c.signal);
    await new Promise(resolve => setImmediate(resolve));
    c.abort();
    await assert.rejects(first, /cancelada/);
    const second = send({ provider });
    await new Promise(resolve => setImmediate(resolve));
    timer();
    await assert.rejects(second, /90 s/);
  }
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
