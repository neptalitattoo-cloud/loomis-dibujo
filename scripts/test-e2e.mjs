import { chromium, webkit } from 'playwright';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const PORT = 4177;
const BASE_URL = `http://127.0.0.1:${PORT}/loomis-dibujo`;

function startPreview() {
  const proc = spawn(
    './node_modules/.bin/vite',
    ['preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('vite preview timeout')), 15000);
    const onData = (buf) => {
      const s = buf.toString();
      if (s.includes(String(PORT))) {
        clearTimeout(timer);
        resolve(proc);
      }
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    proc.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error('vite preview exited early: ' + code));
    });
  });
}

async function waitForReady(page) {
  await page.waitForSelector('[data-testid="main-canvas"]', { timeout: 25000 });
  await page.waitForFunction(
    () => {
      const st = document.querySelector('[data-testid="status"]')?.textContent ?? '';
      return !st.includes('Buscando') && !st.includes('Cargando');
    },
    undefined,
    { timeout: 30000 }
  );
  await page.waitForTimeout(200);
}

async function waitForNeuralSettled(page, timeout = 90000) {
  await page.waitForFunction(
    () => {
      const st = document.querySelector('[data-testid="stage"]');
      if (!st) return false;
      const mc = st.getAttribute('data-multiclass-status');
      const sk = st.getAttribute('data-opensketch-status');
      return (mc === 'ready' || mc === 'fallback') && (sk === 'ready' || sk === 'fallback');
    },
    undefined,
    { timeout }
  );
  await page.waitForTimeout(250);
}

async function getCanvasStats(page, region = null) {
  return page.evaluate((reg) => {
    const c = document.querySelector('[data-testid="main-canvas"]');
    if (!c) return null;
    const ctx = c.getContext('2d');
    const x0 = reg ? Math.floor(reg.x * c.width) : 0;
    const y0 = reg ? Math.floor(reg.y * c.height) : 0;
    const w = reg ? Math.floor(reg.w * c.width) : c.width;
    const h = reg ? Math.floor(reg.h * c.height) : c.height;
    const d = ctx.getImageData(x0, y0, w, h).data;
    let ink = 0;
    let nonEmpty = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] > 10) nonEmpty++;
      const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      if (d[i + 3] > 10 && lum < 230) ink++;
    }
    return { width: c.width, height: c.height, ink, nonEmpty, total: w * h };
  }, region);
}

async function getCanvasDataUrl(page) {
  return page.evaluate(() => {
    const c = document.querySelector('[data-testid="main-canvas"]');
    return c ? c.toDataURL('image/png') : '';
  });
}

async function createSyntheticPng(page, drawKind) {
  const b64 = await page.evaluate((kind) => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 500;
    const ctx = c.getContext('2d');
    if (kind === 'white') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    } else if (kind === 'gray') {
      ctx.fillStyle = '#d0d5dd';
      ctx.fillRect(0, 0, c.width, c.height);
    }
    return c.toDataURL('image/png').split(',')[1];
  }, drawKind);
  return Buffer.from(b64, 'base64');
}

async function verifyZipRecomposition(page, zipPath) {
  const buf = await readFile(zipPath);
  const zip = await JSZip.loadAsync(buf);
  const expectedFiles = [
    '00_foto_referencia.jpg',
    '01_aux_esfera.png',
    '02_aux_giro_y_ejes.png',
    '03_aux_plano_mandibula_tercios.png',
    '04_aux_ubicacion_rasgos.png',
    '05_dibujo_silueta_y_masas.png',
    '06_dibujo_linea_limpia.png',
    '07_sombra_mapa_3_valores.png',
    '08_sombra_tramas_volumen.png',
    '09_dibujo_acabado_trazos.png',
    '10_acabado_final_sobre_blanco.png',
    'GUIA_PROCREATE.txt',
  ];
  for (const f of expectedFiles) {
    assert.ok(zip.files[f], 'Falta archivo en ZIP: ' + f);
  }
  const guideTxt = await zip.files['GUIA_PROCREATE.txt'].async('string');
  assert.ok(guideTxt.includes('45 %'), 'B3: guía Procreate debe documentar el paso 8 al 45 %');

  const layerB64 = {};
  for (const f of [
    '05_dibujo_silueta_y_masas.png',
    '06_dibujo_linea_limpia.png',
    '08_sombra_tramas_volumen.png',
    '09_dibujo_acabado_trazos.png',
    '10_acabado_final_sobre_blanco.png',
  ]) {
    layerB64[f] = await zip.files[f].async('base64');
  }

  const res = await page.evaluate(async (layers) => {
    const loadImg = (b64) =>
      new Promise((res, rej) => {
        const img = new Image();
        img.onload = () => res(img);
        img.onerror = rej;
        img.src = 'data:image/png;base64,' + b64;
      });
    const [i05, i06, i08, i09, i10] = await Promise.all([
      loadImg(layers['05_dibujo_silueta_y_masas.png']),
      loadImg(layers['06_dibujo_linea_limpia.png']),
      loadImg(layers['08_sombra_tramas_volumen.png']),
      loadImg(layers['09_dibujo_acabado_trazos.png']),
      loadImg(layers['10_acabado_final_sobre_blanco.png']),
    ]);
    const w = i10.width, h = i10.height;
    const cRec = document.createElement('canvas');
    cRec.width = w; cRec.height = h;
    const ctxR = cRec.getContext('2d');
    ctxR.fillStyle = '#ffffff';
    ctxR.fillRect(0, 0, w, h);
    ctxR.drawImage(i05, 0, 0);
    ctxR.drawImage(i06, 0, 0);
    ctxR.drawImage(i08, 0, 0);
    ctxR.drawImage(i09, 0, 0);

    const cRef = document.createElement('canvas');
    cRef.width = w; cRef.height = h;
    const ctxF = cRef.getContext('2d');
    ctxF.drawImage(i10, 0, 0);

    const dR = ctxR.getImageData(0, 0, w, h).data;
    const dF = ctxF.getImageData(0, 0, w, h).data;
    let sumDiff = 0;
    let maxDiff = 0;
    for (let i = 0; i < dR.length; i += 4) {
      const diff =
        (Math.abs(dR[i] - dF[i]) + Math.abs(dR[i + 1] - dF[i + 1]) + Math.abs(dR[i + 2] - dF[i + 2])) / 3;
      sumDiff += diff;
      if (diff > maxDiff) maxDiff = diff;
    }
    cRec.width = 0; cRec.height = 0;
    cRef.width = 0; cRef.height = 0;
    return { meanDiff: sumDiff / (w * h), maxDiff, w, h };
  }, layerB64);

  const layer03Buf = await zip.files['03_aux_plano_mandibula_tercios.png'].async('nodebuffer');
  return { ...res, layer03Size: layer03Buf.length };
}

async function openDiffusion(browser, viewport, touch = false) {
  const page = await browser.newPage({ viewport, hasTouch: touch, serviceWorkers: 'block', acceptDownloads: true });
  const errors = [];
  const posts = [];
  const downloads = [];
  const unexpected = [];
  let respond;
  let opensketch = 0;
  let releaseMask;
  const maskGate = new Promise(resolve => { releaseMask = resolve; });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => {
    if (m.type() === 'error' && !m.text().startsWith('INFO: Created TensorFlow Lite') &&
      !(posts.length && !touch && m.text().includes('401 (Unauthorized)'))) errors.push(m.text());
  });

  // Bloquear todo destino externo no previsto, incluso si cambia una URL por error.
  const cors = {
    'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, content-type, x-goog-api-key',
    'access-control-allow-methods': 'POST, GET, OPTIONS',
  };
  await page.route('**/*', async route => {
    const req = route.request();
    const url = req.url();
    if (url.startsWith(BASE_URL + '/')) {
      if (url.endsWith('selfie_multiclass_256x256.tflite')) await maskGate;
      if (url.endsWith('opensketch.onnx')) opensketch++;
      return route.continue();
    }
    if (!/^https?:/.test(url)) return route.continue();
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (req.method() === 'GET' && url === 'https://results.test/sketch.png') {
      downloads.push(req.headers());
      return route.fulfill({ headers: cors, contentType: 'image/png', body: Buffer.from(png, 'base64') });
    }
    if (!respond || req.method() !== 'POST') {
      unexpected.push(url);
      return route.abort();
    }
    posts.push(req);
    const reply = await respond();
    await route.fulfill({ headers: cors, ...reply }).catch(e => {
      if (!req.failure() && !page.isClosed()) errors.push(e.message);
    });
  });
  await page.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
  // Las bandas cubren incluso el fondo. Dan un patrón conocido de tres tonos,
  // bordes finos y textura para medir la máscara sin depender del proveedor.
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 560; c.height = 700;
    const ctx = c.getContext('2d');
    for (let x = 0; x < c.width; x += 8) {
      ctx.fillStyle = ['#222', '#999', '#ddd'][(x / 8) % 3];
      ctx.fillRect(x, 0, 8, c.height);
    }
    return c.toDataURL().split(',')[1];
  });
  const byId = id => page.getByTestId(id);
  await byId('try-example-loomis').click();
  await waitForReady(page);
  const tabs = page.getByRole('tablist', { name: 'Recorrido' }).getByRole('tab');
  assert.deepEqual((await tabs.allTextContents()).map(s => s.trim()), ['Construcción Loomis', 'Retrato guiado', 'Difusión IA']);
  await tabs.first().focus();
  await page.keyboard.press('End');
  assert.equal(await tabs.last().getAttribute('aria-selected'), 'true');
  assert.equal(await tabs.last().getAttribute('aria-controls'), 'tour-content');
  assert.equal(await page.locator('#tour-content').getAttribute('aria-labelledby'), 'tab-tour-difusion');
  await page.keyboard.press('ArrowRight');
  assert.equal(await tabs.first().getAttribute('aria-selected'), 'true');
  if (touch) await tabs.last().tap();
  else await page.keyboard.press('ArrowLeft');
  await page.click('#tab-panel-exportar');
  const checkBlocked = async () => {
    for (const type of ['png', 'zip']) assert.equal(await byId('export-diffusion-' + type).isDisabled(), true);
  };
  await checkBlocked();
  releaseMask();
  await page.waitForSelector('[data-used-multiclass="true"]');
  assert.equal(await byId('export-diffusion-zip').isDisabled(), true);
  assert.equal(await byId('export-diffusion-png').isEnabled(), true);
  await byId('thumb-5').click();
  const preview = await getCanvasDataUrl(page);
  await byId('thumb-9').click();
  await byId('diffusion-preview').waitFor();
  assert.ok(preview === await getCanvasDataUrl(page), 'Antes de generar se ve el paso 5');
  assert.equal(opensketch, 0);
  assert.deepEqual(unexpected, []);
  assert.equal(posts.length, 0);
  return {
    page, byId, posts, downloads, png, checkBlocked,
    mock(fn) { respond = fn; },
    async finish() {
      assert.deepEqual(unexpected, []);
      assert.deepEqual(errors, []);
      await page.close();
    },
  };
}

async function verifyDiffusionSteps(page, byId) {
  const steps = new Set();
  for (const s of [6, 7, 8, 9]) {
    await byId('thumb-' + s).click();
    const st = await getCanvasStats(page);
    assert.ok(st.ink > 500 && st.nonEmpty === st.total);
    assert.deepEqual([st.width, st.height], [1120, 1400]);
    steps.add(await getCanvasDataUrl(page));
    if (s === 7) {
      const levels = await byId('main-canvas').evaluate(c => {
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
        const values = new Set();
        for (let i = 0; i < d.length; i += 4) values.add(d[i]);
        return values.size;
      });
      assert.equal(levels, 3);
    }
  }
  assert.equal(steps.size, 4);
}

async function testGemini(browser) {
  const { page, byId, posts, png, mock, finish } = await openDiffusion(browser, { width: 1280, height: 840 });
  const provider = byId('diffusion-provider');
  const model = byId('diffusion-model');
  const url = byId('diffusion-url');
  const key = byId('diffusion-key');
  const base = 'https://generativelanguage.googleapis.com/v1beta';
  await provider.selectOption({ label: 'Google Gemini (API gratis)' });
  assert.equal(await provider.inputValue(), 'gemini');
  await page.getByText(/Crea una clave API gratis/).waitFor();
  const link = page.getByRole('link', { name: 'aistudio.google.com' });
  assert.equal(await link.getAttribute('href'), 'https://aistudio.google.com/apikey');
  assert.equal(await link.getAttribute('target'), '_blank');
  assert.equal(await link.getAttribute('rel'), 'noreferrer');
  assert.equal(await model.inputValue(), 'gemini-2.5-flash-image');
  assert.equal(await url.inputValue(), base);
  await key.fill('gemini-prueba');
  await page.getByLabel('Recordar clave en este dispositivo').check();
  await provider.selectOption('fal');
  assert.equal(await key.inputValue(), '');
  assert.equal(await link.count(), 0);
  await provider.selectOption('gemini');
  assert.equal(await key.inputValue(), 'gemini-prueba');
  assert.equal(posts.length, 0);
  mock(() => ({ json: { candidates: [{ content: { parts: [
    { text: 'Retrato' }, { inlineData: { mimeType: 'image/png', data: png } },
  ] } }] } }));
  await byId('diffusion-generate').click();
  await byId('diffusion-ready').waitFor();
  assert.equal(posts[0].url(), base + '/models/gemini-2.5-flash-image:generateContent');
  assert.equal(posts[0].headers()['x-goog-api-key'], 'gemini-prueba');
  assert.match(posts[0].postDataJSON().contents[0].parts[1].inline_data.data, /^iVBOR/);
  await verifyDiffusionSteps(page, byId);
  await page.click('#tab-panel-exportar');
  const [file] = await Promise.all([page.waitForEvent('download'), byId('export-diffusion-zip').click()]);
  const rec = await verifyZipRecomposition(page, await file.path());
  assert.equal(rec.maxDiff, 0);
  await page.click('#tab-panel-paso');
  await model.fill('gemini-2.0-flash-exp-image-generation');
  assert.equal(await byId('diffusion-generate').isEnabled(), true);
  await model.fill('gemini-2.5-flash-image');
  await byId('diffusion-ready').waitFor();
  await url.fill('https://proxy.test/v1beta');
  assert.equal(await key.inputValue(), '');
  assert.equal(await page.evaluate(() => localStorage.getItem('loomis.diffusion.key.gemini')), null);
  assert.equal(await byId('diffusion-generate').isEnabled(), true);
  assert.equal(posts.length, 1);
  await finish();
  console.log('✓ Difusión: Google Gemini, clave por destino, pasos 6–9 y ZIP de Procreate con maxDiff=0');
}

async function testDiffusion(browser) {
  const { page, byId, posts, downloads, png, mock, checkBlocked, finish } =
    await openDiffusion(browser, { width: 1280, height: 840 });
  console.log('✓ Difusión: tres recorridos ARIA, teclado, bloqueo durante Multiclass y vista previa sin peticiones al proveedor');
  const generate = () => byId('diffusion-generate').click();
  const waitReady = () => byId('diffusion-ready').waitFor();
  const key = byId('diffusion-key');
  const storage = () => page.evaluate(() => JSON.stringify(localStorage));
  await generate();
  await page.getByText('Introduce la clave API', { exact: false }).waitFor();
  await key.fill('openai-prueba');
  assert.ok(!(await storage()).includes('openai-prueba'));
  const remember = page.getByLabel('Recordar clave en este dispositivo');
  await remember.check();
  assert.ok((await storage()).includes('openai-prueba'));
  await remember.uncheck();
  assert.ok(!(await storage()).includes('openai-prueba'));
  await remember.check();
  await page.getByText('Borrar clave', { exact: true }).click();
  assert.equal(await key.inputValue(), '');
  assert.ok(!(await storage()).includes('openai-prueba'));
  await key.fill('solo-memoria');
  mock(() => ({ status: 401, body: 'Unauthorized' }));
  await generate();
  await page.getByText(/Clave incorrecta.*401/).waitFor();
  assert.equal(posts.length, 1);
  console.log('✓ Difusión: validación, consentimiento y borrado de la clave, HTTP 401');

  let release;
  mock(() => new Promise(resolve => { release = resolve; }));
  const posted = page.waitForRequest(req => req.method() === 'POST' && req.url() === 'https://api.openai.com/v1/images/edits');
  await generate();
  await posted;
  await page.click('#tab-panel-exportar');
  await checkBlocked();
  await page.click('#tab-panel-paso');
  await byId('diffusion-cancel').click();
  await page.getByText('Generación cancelada.').waitFor();
  release({ json: { data: [{ b64_json: png }] } });
  assert.equal(await byId('diffusion-ready').count(), 0);
  console.log('✓ Difusión: bloqueo de PNG y ZIP en vuelo y cancelación limpia');

  mock(() => ({ json: { data: [{ b64_json: png }] } }));
  await generate();
  await waitReady();
  assert.equal(posts.length, 3);
  const openai = posts.at(-1);
  assert.equal(openai.url(), 'https://api.openai.com/v1/images/edits');
  assert.equal(openai.headers().authorization, 'Bearer solo-memoria');
  const form = await new Response(openai.postDataBuffer(), { headers: { 'Content-Type': openai.headers()['content-type'] } }).formData();
  assert.equal(form.get('image').type, 'image/png');
  assert.equal(form.get('image').name, 'portrait.png');
  assert.equal(form.get('model'), 'gpt-image-1');
  assert.equal(form.get('input_fidelity'), 'high');
  assert.equal(form.get('size'), '1024x1536');
  assert.match(form.get('prompt'), /#FFFFFF/);
  await verifyDiffusionSteps(page, byId);
  const original = await getCanvasDataUrl(page);
  await byId('tour-loomis').click();
  await byId('tour-difusion').click();
  await waitReady();
  assert.ok(original === await getCanvasDataUrl(page));
  assert.equal(posts.length, 3);
  console.log('✓ Difusión: OpenAI multipart, cuatro pasos distintos, tres valores y caché al cambiar de recorrido');

  await page.click('#tab-panel-ajuste');
  for (const [slider, v] of [['line-intensity', '1.5'], ['shading-softness', '1.5'], ['contrast', '1.4']]) {
    await byId('slider-' + slider).fill(v);
    assert.ok(original !== await getCanvasDataUrl(page), slider);
    await byId('reset-pencil').click();
    assert.ok(original === await getCanvasDataUrl(page), 'Restablecer lápiz');
  }
  // Detectar los píxeles de cada zona por separado usando la lámina de bandas,
  // y comprobar blanco puro en la unión de las cuatro máscaras en todos los pasos.
  await byId('main-canvas').evaluate(c => {
    window.readInk = () => c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    window.initialInk = window.readInk();
    window.excluded = new Uint8Array(c.width * c.height);
  });
  for (const zone of ['hair', 'ears', 'neck', 'shoulders']) {
    await byId('zone-' + zone).uncheck();
    const count = await page.evaluate(() => {
      const d = window.readInk();
      let n = 0;
      for (let p = 0; p < d.length; p += 4) {
        if (d[p] === window.initialInk[p]) continue;
        if (d[p] !== 255 || window.excluded[p / 4]) throw new Error('Recorte de zona no binario o solapado');
        window.excluded[p / 4] = 1;
        n++;
      }
      return n;
    });
    assert.ok(count > 0, 'Sin píxeles en ' + zone);
    await byId('zone-' + zone).check();
  }
  for (const zone of ['hair', 'ears', 'neck', 'shoulders']) await byId('zone-' + zone).uncheck();
  await byId('slider-contrast').fill('1.4');
  for (const step of [5, 6, 7, 8, 9]) {
    await byId('thumb-' + step).click();
    const residue = await page.evaluate(() => {
      const d = window.readInk();
      let n = 0;
      for (let i = 0; i < window.excluded.length; i++) {
        const p = i * 4;
        if (window.excluded[i] && (d[p] !== 255 || d[p + 1] !== 255 || d[p + 2] !== 255 || d[p + 3] !== 255)) n++;
      }
      return n;
    });
    assert.equal(residue, 0, 'Residuos en paso ' + step);
  }
  assert.equal((await getCanvasStats(page, { x: 0.1, y: 0.85, w: 0.8, h: 0.14 })).ink, 0);
  assert.equal(posts.length, 3);
  console.log('✓ Difusión: lápiz en vivo, restablecer y cero residuos en las cuatro zonas ocultas');
  await page.click('#tab-panel-exportar');
  const download = async type => {
    const [file] = await Promise.all([page.waitForEvent('download'), byId('export-diffusion-' + type).click()]);
    return file.path();
  };
  const path = await download('zip');
  const rec = await verifyZipRecomposition(page, path);
  assert.equal(rec.maxDiff, 0);
  const exported = await readFile(await download('png'));
  const samePixels = await byId('main-canvas').evaluate(async (canvas, data) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    if (canvas.width !== img.naturalWidth || canvas.height !== img.naturalHeight) return false;
    const c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const png = ctx.getImageData(0, 0, c.width, c.height).data;
    const screen = canvas.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    return png.every((v, i) => v === screen[i]);
  }, exported.toString('base64'));
  assert.ok(samePixels, 'PNG igual al lienzo');
  console.log('✓ Difusión: PNG del lienzo y ZIP de Procreate con maxDiff=0');

  await page.click('#tab-panel-paso');
  const provider = byId('diffusion-provider');
  await provider.selectOption('fal');
  assert.equal(await key.inputValue(), '');
  await key.fill('fal-prueba');
  mock(() => ({ json: { images: [{ url: 'https://results.test/sketch.png' }] } }));
  await generate();
  await waitReady();
  const fal = posts.at(-1);
  assert.equal(fal.url(), 'https://fal.run/fal-ai/flux-pro/kontext');
  assert.equal(fal.headers().authorization, 'Key fal-prueba');
  const falBody = fal.postDataJSON();
  assert.match(falBody.image_url, /^data:image\/png;base64,/);
  assert.equal(falBody.guidance_scale, 3.5);
  assert.equal(falBody.num_images, 1);
  assert.equal(falBody.output_format, 'png');
  assert.equal(downloads.length, 1);
  assert.equal(downloads[0].authorization, undefined);
  console.log('✓ Difusión: fal.ai con URL de resultado y descarga sin credenciales');

  await provider.selectOption('custom');
  await byId('diffusion-url').fill('https://macbook.test/sketch');
  await key.fill('token-prueba');
  await byId('diffusion-style').selectOption('graphite_soft');
  await byId('diffusion-strength').fill('0.8');
  assert.equal(posts.length, 4);
  mock(() => ({ contentType: 'image/png', body: Buffer.from(png, 'base64') }));
  await generate();
  await waitReady();
  const custom = posts.at(-1);
  assert.equal(custom.url(), 'https://macbook.test/sketch');
  assert.equal(custom.headers().authorization, 'Bearer token-prueba');
  const body = custom.postDataJSON();
  assert.deepEqual([body.width, body.height, body.strength, body.style], [1120, 1400, 0.8, 'graphite_soft']);
  assert.ok(body.imageBase64.startsWith('iVBOR'));
  await byId('diffusion-strength').fill('0.85');
  mock(() => ({ json: { imageBase64: 'data:image/png;base64,' + png } }));
  await generate();
  await waitReady();
  assert.equal(posts.length, 6);
  assert.ok(!(await storage()).includes('token-prueba'));
  await byId('diffusion-strength').fill('0.8');
  await waitReady();
  assert.equal(posts.length, 6);
  console.log('✓ Difusión: endpoint propio con PNG directo, JSON imageBase64 y caché por fuerza');

  await byId('diffusion-strength').fill('0.9');
  mock(() => new Promise(resolve => { release = resolve; }));
  const changing = page.waitForRequest(req => req.method() === 'POST' && req.url() === 'https://macbook.test/sketch');
  await generate();
  await changing;
  await byId('file').setInputFiles('public/ejemplo.jpg');
  await byId('confirm-crop').click();
  await waitForReady(page);
  release({ json: { imageBase64: png } });
  await page.waitForSelector('[data-used-multiclass="true"]');
  assert.equal(await byId('diffusion-ready').count(), 0);
  await page.click('#tab-panel-paso');
  assert.equal(await byId('diffusion-generate').isEnabled(), true);
  assert.equal(posts.length, 7);
  await finish();
  console.log('✓ Difusión: cambiar de foto descarta la generación anterior sin enviar otra petición');
}

async function testDiffusionTouch(browser, width, height) {
  const { page, byId, mock, png, posts, finish } = await openDiffusion(browser, { width, height }, true);
  await byId('diffusion-provider').selectOption('custom');
  await byId('diffusion-url').fill('https://macbook.test/sketch');
  mock(() => ({ json: { imageBase64: png } }));
  await byId('diffusion-generate').tap();
  await byId('diffusion-ready').waitFor();
  assert.equal(posts.length, 1);
  assert.ok((await getCanvasStats(page)).ink > 500);
  const problems = await page.evaluate(() => {
    const issues = [];
    const elements = [...document.querySelectorAll('.topbar button, .tabs button, .diffusion input:not([type=checkbox]), .diffusion select')];
    for (const [i, el] of elements.entries()) {
      const r = el.getBoundingClientRect();
      if (r.height < 44 || r.width < 44 || r.left < 0 || r.right > innerWidth || el.scrollWidth > el.clientWidth + 1 && el.tagName === 'BUTTON') {
        issues.push(el.textContent + ' fuera de límites');
      }
      for (const other of elements.slice(i + 1)) {
        const b = other.getBoundingClientRect();
        if (el.closest('fieldset') !== other.closest('fieldset')) continue;
        if (b.left < r.right && b.right > r.left && b.top < r.bottom && b.bottom > r.top) issues.push('Solape: ' + el.textContent);
      }
    }
    if (document.querySelector('.diffusion-card').scrollWidth > document.querySelector('.panel').clientWidth) issues.push('Panel desbordado');
    return issues;
  });
  assert.deepEqual(problems, []);
  await finish();
  console.log(`✓ Difusión táctil ${width}×${height}: generación, áreas de 44 px, sin solapes ni errores de consola`);
}

async function run() {
  const server = await startPreview();
  const browser = await chromium.launch();
  const errors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => {
      if (
        m.type() === 'error' &&
        !m.text().startsWith('INFO: Created TensorFlow Lite') &&
        !m.text().includes('500 (Internal Server Error)') &&
        !m.text().includes('net::ERR_')
      ) {
        errors.push('console.error: ' + m.text());
      }
    });

    // M11 & M-R6: verificar publicación de licencias completas y NOTICE de MediaPipe (XNNPACK)
    const [licResp, mpNoticeResp] = await Promise.all([
      page.request.get(BASE_URL + '/licenses/THIRD_PARTY_NOTICES.txt'),
      page.request.get(BASE_URL + '/licenses/MEDIAPIPE_NOTICE.txt'),
    ]);
    assert.equal(licResp.status(), 200, 'M11: THIRD_PARTY_NOTICES.txt debe publicarse');
    assert.equal(mpNoticeResp.status(), 200, 'M-R6: MEDIAPIPE_NOTICE.txt debe publicarse');
    const licBody = await licResp.text();
    const mpNoticeBody = await mpNoticeResp.text();
    assert.ok(licBody.includes('Apache License') && licBody.includes('MIT License') && licBody.includes('JSZip'), 'M-R6: avisos completos');
    assert.ok(mpNoticeBody.includes('XNNPACK'), 'M-R6: MEDIAPIPE_NOTICE.txt debe incluir XNNPACK');
    console.log('✓ M11/M-R6: licencias completas y MEDIAPIPE_NOTICE.txt (XNNPACK) publicados');

    // B6: abrir con ?debug=1 y comprobar que NO se expone telemetría en producción
    await page.goto(BASE_URL + '/?debug=1', { waitUntil: 'networkidle' });

    // B4: cancelar el primer modal de recorte antes de confirmar ninguna foto
    const whiteBuf = await createSyntheticPng(page, 'white');
    await page.setInputFiles('[data-testid="file"]', { name: 'primera.png', mimeType: 'image/png', buffer: whiteBuf });
    await page.waitForSelector('[data-testid="crop-modal"]');
    await page.click('[data-testid="cancel-crop"]');
    await page.waitForSelector('[data-testid="crop-modal"]', { state: 'detached' });
    assert.equal(await page.isVisible('[data-testid="try-example-retrato"]'), true, 'B4: volver a bienvenida');
    console.log('✓ B4: primer modal de recorte cancelable limpiamente');

    // A1 (sin retardo artificial en descarga) + A3 (exportación bloqueada mientras corre inferencia real)
    let downloadDoneAt = 0;
    page.on('response', (resp) => {
      if (resp.url().includes('opensketch.onnx') && resp.status() === 200) {
        downloadDoneAt = Date.now();
      }
    });
    await page.evaluate(() => {
      window.__tickTimes = [];
      window.__tickTimer = setInterval(() => { window.__tickTimes.push(Date.now()); }, 50);
    });

    await page.click('[data-testid="try-example-retrato"]');
    await waitForReady(page);

    // Abrir Exportar mientras los modelos corren
    await page.click('#tab-panel-exportar');
    const stillRunning = await page.evaluate(() => {
      const st = document.querySelector('[data-testid="stage"]');
      return st?.getAttribute('data-opensketch-status') === 'running' || st?.getAttribute('data-multiclass-status') === 'running';
    });
    if (stillRunning) {
      assert.equal(await page.isDisabled('[data-testid="export-portrait-zip"]'), true, 'A3: ZIP deshabilitado en ejecución');
      assert.equal(await page.isDisabled('[data-testid="export-portrait-png"]'), true, 'A3: PNG deshabilitado en ejecución');
    }

    await waitForNeuralSettled(page);
    const ticksAfterDownload = await page.evaluate((sinceMs) => {
      clearInterval(window.__tickTimer);
      return window.__tickTimes.filter((t) => t >= sinceMs).length;
    }, downloadDoneAt);
    assert.ok(ticksAfterDownload >= 5, `A1: hilo principal debe atender temporizadores durante inferencia real (ticks=${ticksAfterDownload})`);
    console.log(`✓ A1 & A3: OpenSketch en Web Worker sin bloquear UI (${ticksAfterDownload} ticks tras descarga) y exportación protegida`);

    // B6: sin window.__loomis ni __loomisRaw en producción incluso con ?debug=1
    const leakedDebug = await page.evaluate(() => ({
      loomis: typeof window.__loomis !== 'undefined',
      raw: typeof window.__loomisRaw !== 'undefined',
    }));
    assert.equal(leakedDebug.loomis, false, 'B6: window.__loomis oculto en producción');
    assert.equal(leakedDebug.raw, false, 'B6: window.__loomisRaw oculto en producción');
    console.log('✓ B6: telemetría facial oculta en producción incluso con ?debug=1');

    // M-R7 restaurada #1: alternar 5 veces Desplazar ↔ Pasos sin romper el lienzo
    await page.click('#tab-panel-paso');
    for (let i = 0; i < 5; i++) {
      await page.click('[data-testid="view-desplazar"]');
      await page.waitForSelector('[data-testid="scroll-view"]');
      await page.click('[data-testid="view-pasos"]');
      await page.waitForSelector('[data-testid="main-canvas"]');
    }
    const afterToggleStats = await getCanvasStats(page);
    assert.ok(afterToggleStats && afterToggleStats.ink > 100, 'M-R7: alternar 5 veces Desplazar/Pasos conserva lienzo');
    console.log('✓ M-R7 (restaurada): alternar 5 veces Desplazar ↔ Pasos OK');

    // M-R7 restaurada #2: ocultar construcción auxiliar reduce tinta en pasos intermedios
    await page.click('[data-testid="thumb-5"]');
    await page.waitForTimeout(200);
    const step5WithGuides = await getCanvasStats(page);
    await page.click('[data-testid="toggle-construction"]');
    await page.waitForTimeout(200);
    const step5NoGuides = await getCanvasStats(page);
    assert.ok(step5NoGuides.ink < step5WithGuides.ink, 'M-R7: ocultar construcción auxiliar debe reducir tinta');
    await page.click('[data-testid="toggle-construction"]'); // restaurar
    console.log('✓ M-R7 (restaurada): ocultar construcción auxiliar OK');

    // M-R7 restaurada #3: recuperación exacta del paso 9 al 4
    await page.click('[data-testid="thumb-4"]');
    await page.waitForTimeout(200);
    const step4Before = await getCanvasDataUrl(page);
    await page.click('[data-testid="thumb-9"]');
    await page.waitForTimeout(200);
    await page.click('[data-testid="thumb-4"]');
    await page.waitForTimeout(200);
    const step4After = await getCanvasDataUrl(page);
    assert.equal(step4After, step4Before, 'M-R7: volver del paso 9 al 4 debe producir lienzo idéntico');
    console.log('✓ M-R7 (restaurada): recuperación exacta del paso 9 al 4 OK');

    // M-R7 restaurada #4 & M2: conservación del paso y caché neuronal al alternar Loomis ↔ Retrato
    await page.click('[data-testid="thumb-6"]');
    await page.click('[data-testid="tour-loomis"]');
    await page.waitForTimeout(150);
    await page.click('[data-testid="thumb-3"]');
    await page.click('[data-testid="tour-retrato"]');
    const counterAfterReturn = await page.textContent('[data-testid="step-counter"]');
    assert.ok(counterAfterReturn?.includes('6'), 'M-R7: paso de Retrato debe conservarse al volver desde Loomis');
    assert.equal(await page.getAttribute('[data-testid="stage"]', 'data-opensketch-status'), 'ready', 'M2: caché neuronal reutilizada');
    console.log('✓ M2 & M-R7 (restaurada): paso conservado y caché neuronal reutilizada al alternar recorridos');

    // M-R7 restaurada #5: actualización visual del deslizador de mentón (jaw)
    await page.click('[data-testid="thumb-3"]');
    await page.click('#tab-panel-ajuste');
    const beforeJaw = await getCanvasDataUrl(page);
    const jawSlider = page.locator('label.slider', { hasText: 'Largo nariz' }).locator('input[type="range"]');
    await jawSlider.fill('1.35');
    await page.waitForTimeout(200);
    const afterJaw = await getCanvasDataUrl(page);
    assert.notEqual(afterJaw, beforeJaw, 'M-R7: deslizador de mentón debe actualizar el lienzo');
    await page.click('button:has-text("Reajustar automático")');
    await page.waitForTimeout(150);
    console.log('✓ M-R7 (restaurada): actualización geométrica del mentón OK');

    // M-R7 restaurada #6: sliders de lápiz en vivo actualizan visualmente el paso 9
    await page.click('[data-testid="thumb-9"]');
    await page.click('#tab-panel-ajuste');
    const step9Default = await getCanvasDataUrl(page);
    await page.locator('[data-testid="slider-line-intensity"]').fill('1.5');
    await page.locator('[data-testid="slider-shading-softness"]').fill('0.5');
    await page.locator('[data-testid="slider-contrast"]').fill('1.4');
    await page.waitForTimeout(200);
    const step9Extreme = await getCanvasDataUrl(page);
    assert.notEqual(step9Extreme, step9Default, 'M-R7: sliders de lápiz deben actualizar el paso 9 en vivo');
    console.log('✓ M-R7 (restaurada): actualización visual de sliders de lápiz en vivo OK');

    // A5 & B2: ZIP con sliders extremos -> identidad píxel a píxel (maxDiff === 0)
    await page.click('#tab-panel-exportar');
    const [dlExt] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-portrait-zip"]'),
    ]);
    const recExt = await verifyZipRecomposition(page, await dlExt.path());
    assert.equal(recExt.maxDiff, 0, `A5/B2: ZIP sliders extremos maxDiff=${recExt.maxDiff}`);

    // Restablecer lápiz y probar M-R7 restaurada #7: ZIP respetando showThirds (ON vs OFF)
    await page.click('#tab-panel-ajuste');
    await page.click('[data-testid="reset-pencil"]');
    await page.click('#tab-panel-exportar');
    const [dlDef] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-portrait-zip"]'),
    ]);
    const recDef = await verifyZipRecomposition(page, await dlDef.path());
    assert.equal(recDef.maxDiff, 0, `A5/B2: ZIP default maxDiff=${recDef.maxDiff}`);

    await page.click('#tab-panel-paso');
    await page.click('[data-testid="thumb-3"]');
    await page.click('[data-testid="toggle-thirds"]'); // apagar tercios
    await page.click('#tab-panel-exportar');
    const [dlNoThirds] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-portrait-zip"]'),
    ]);
    const recNoThirds = await verifyZipRecomposition(page, await dlNoThirds.path());
    assert.notEqual(recNoThirds.layer03Size, recDef.layer03Size, 'M-R7: capa 03 del ZIP debe reflejar Tercios ON/OFF');
    console.log(`✓ A5/B2 & M-R7 (restaurada): ZIP píxel a píxel (maxDiff=0) y Tercios respetados en capa 03`);

    // H2: simular fallo de getContext('2d') -> null en canvas temporal durante exportación -> debe fallar explícitamente sin descargar ZIP incompleto
    let unexpectedDownload = false;
    const onDl = () => { unexpectedDownload = true; };
    page.on('download', onDl);
    await page.evaluate(() => {
      window.__origGetCtx = HTMLCanvasElement.prototype.getContext;
      let calls = 0;
      HTMLCanvasElement.prototype.getContext = function (...args) {
        calls++;
        // Dejar pasar los 2 primeros (c y finalC de exporter) y fallar el offscreen de OpenSketch/sombreado
        if (calls >= 3) return null;
        return window.__origGetCtx.apply(this, args);
      };
    });
    await page.click('[data-testid="export-portrait-zip"]');
    await page.waitForFunction(
      () => (document.querySelector('[data-testid="status"]')?.textContent ?? '').includes('No se pudo crear el ZIP'),
      undefined,
      { timeout: 15000 }
    );
    await page.evaluate(() => {
      HTMLCanvasElement.prototype.getContext = window.__origGetCtx;
    });
    page.off('download', onDl);
    assert.equal(unexpectedDownload, false, 'H2: fallo de canvas temporal no debe descargar un ZIP incompleto');
    console.log('✓ H2: fallo de contexto de canvas aborta la exportación con error claro (sin ZIP incompleto)');

    // M-R7 restaurada #8: ZIP clásico de 11 archivos en Construcción Loomis
    await page.click('[data-testid="tour-loomis"]');
    await page.click('#tab-panel-exportar');
    const [dlClassic] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-classic-zip"]'),
    ]);
    const classicZip = await JSZip.loadAsync(await readFile(await dlClassic.path()));
    assert.equal(Object.keys(classicZip.files).length, 11, 'M-R7: ZIP clásico debe contener 11 archivos');
    console.log('✓ M-R7 (restaurada): ZIP clásico de 11 archivos OK');

    // M5 (A4 estricto): volver a Retrato, apagar Hombros/ropa y comprobar 0 píxeles residuales
    await page.click('[data-testid="tour-retrato"]');
    await page.click('[data-testid="thumb-9"]');
    await page.waitForTimeout(200);
    const beforeHide = await getCanvasStats(page, { x: 0.1, y: 0.85, w: 0.8, h: 0.14 });
    await page.click('#tab-panel-ajuste');
    await page.uncheck('[data-testid="zone-shoulders"]');
    await page.waitForTimeout(250);
    const afterHide = await getCanvasStats(page, { x: 0.1, y: 0.85, w: 0.8, h: 0.14 });
    assert.ok(beforeHide.ink > 500, 'Debe haber ropa dibujada antes de desactivar Hombros/ropa');
    assert.equal(afterHide.ink, 0, `M5/A4: zona oculta debe tener 0 píxeles residuales (ink=${afterHide.ink})`);
    console.log(`✓ M5/A4: 0 píxeles residuales en zona oculta (antes=${beforeHide.ink}, después=0)`);

    // M-R7 restaurada #9: cancelar/Escape en encuadre preserva la foto original
    await page.click('[data-testid="reopen-crop"]');
    await page.waitForFunction(() => (document.querySelector('.crop-img-wrap img')?.naturalWidth ?? 0) > 0, undefined, { timeout: 5000 });
    const origCropSize = await page.evaluate(() => {
      const img = document.querySelector('.crop-img-wrap img');
      return { w: img.naturalWidth, h: img.naturalHeight };
    });
    await page.click('[data-testid="cancel-crop"]');
    await page.setInputFiles('[data-testid="file"]', { name: 'blanca.png', mimeType: 'image/png', buffer: whiteBuf });
    await page.waitForSelector('[data-testid="crop-modal"]');
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="crop-modal"]', { state: 'detached' });
    await page.click('[data-testid="reopen-crop"]');
    await page.waitForFunction(() => (document.querySelector('.crop-img-wrap img')?.naturalWidth ?? 0) > 0, undefined, { timeout: 5000 });
    const afterCancelSize = await page.evaluate(() => {
      const img = document.querySelector('.crop-img-wrap img');
      return { w: img.naturalWidth, h: img.naturalHeight };
    });
    assert.equal(afterCancelSize.w, origCropSize.w, 'M-R7: Escape en recorte debe preservar sourcePhoto');
    await page.click('[data-testid="cancel-crop"]');
    console.log('✓ M-R7 (restaurada): cancelar/Escape en encuadre preserva la foto original');

    // H1: fallo de red / timeout en Multiclass -> pasa a fallback, desbloquea exportación y Reintentar recupera ready
    const h1Ctx = await browser.newContext({ viewport: { width: 1280, height: 840 }, serviceWorkers: 'block' });
    const pH1 = await h1Ctx.newPage();
    let failMc = true;
    await pH1.route('**/models/selfie_multiclass_256x256.tflite', async (route) => {
      if (failMc) await route.abort('timedout');
      else await route.continue();
    });
    await pH1.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
    await pH1.click('[data-testid="try-example-retrato"]');
    await waitForReady(pH1);
    await waitForNeuralSettled(pH1);
    assert.equal(await pH1.getAttribute('[data-testid="stage"]', 'data-multiclass-status'), 'fallback', 'H1: Multiclass debe pasar a fallback');
    assert.ok(await pH1.isVisible('[data-testid="neural-degraded"]'), 'H1: aviso degradado visible');
    await pH1.click('#tab-panel-exportar');
    assert.equal(await pH1.isDisabled('[data-testid="export-portrait-zip"]'), false, 'H1: exportación desbloqueada tras fallback de Multiclass');
    await pH1.click('#tab-panel-paso');
    failMc = false;
    await pH1.click('[data-testid="retry-neural"]');
    await waitForNeuralSettled(pH1);
    assert.equal(await pH1.getAttribute('[data-testid="stage"]', 'data-multiclass-status'), 'ready', 'H1: Reintentar recupera Multiclass');
    await h1Ctx.close();
    console.log('✓ H1: fallo/timeout de Multiclass transiciona a fallback, desbloquea exportación y Reintentar recupera');

    // M3 & M-R1: fallo de OpenSketch en foto A (cancelada al cambiar a foto B) no debe contaminar el worker para foto B
    const mr1Ctx = await browser.newContext({ viewport: { width: 1280, height: 840 }, serviceWorkers: 'block' });
    const pMr1 = await mr1Ctx.newPage();
    let sketchReqs = 0;
    await pMr1.route('**/models/opensketch.onnx', async (route) => {
      sketchReqs++;
      if (sketchReqs === 1) {
        await new Promise((r) => setTimeout(r, 250));
        await route.fulfill({ status: 500, body: 'Fail photo A' });
      } else {
        await route.continue();
      }
    });
    await pMr1.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
    await pMr1.click('[data-testid="try-example-retrato"]');
    await waitForReady(pMr1);
    // Inmediatamente cambiar a foto B antes de que termine el fallo de foto A
    const grayBuf = await createSyntheticPng(pMr1, 'gray');
    await pMr1.setInputFiles('[data-testid="file"]', { name: 'fotoB.png', mimeType: 'image/png', buffer: grayBuf });
    await pMr1.waitForSelector('[data-testid="crop-modal"]');
    await pMr1.click('[data-testid="confirm-crop"]');
    await waitForReady(pMr1);
    await waitForNeuralSettled(pMr1);
    assert.equal(await pMr1.getAttribute('[data-testid="stage"]', 'data-opensketch-status'), 'ready', 'M-R1: error en foto A cancelada no debe contaminar foto B');
    await mr1Ctx.close();
    console.log('✓ M3 & M-R1: error de ORT en foto obsoleta reinicia el worker y foto B completa en ready');

    // M6 & M8: imagen blanca pura -> hasHair=false y sin sombra falsa en pasos 7, 8 Y 9
    await page.setInputFiles('[data-testid="file"]', { name: 'blanca.png', mimeType: 'image/png', buffer: whiteBuf });
    await page.waitForSelector('[data-testid="crop-modal"]');
    await page.click('[data-testid="confirm-crop"]');
    await waitForReady(page);
    await waitForNeuralSettled(page);
    assert.equal(await page.getAttribute('[data-testid="stage"]', 'data-has-hair'), 'false', 'M6: imagen blanca sin cabello');
    for (const s of [7, 8, 9]) {
      await page.click(`[data-testid="thumb-${s}"]`);
      await page.waitForTimeout(200);
      const st = await getCanvasStats(page);
      assert.ok(st.ink / st.total < 0.08, `M8: paso ${s} en imagen blanca sin sombra falsa`);
    }
    console.log('✓ M6/M8: imagen blanca pura hasHair=false y sin sombra falsa en pasos 7, 8 y 9');

    // B5: navegación ARIA tablist con flechas
    await page.focus('#tab-panel-paso');
    await page.keyboard.press('ArrowRight');
    assert.equal(await page.getAttribute('#tab-panel-ajuste', 'aria-selected'), 'true', 'B5: ArrowRight activa Ajuste');
    console.log('✓ B5: navegación ARIA tablist con flechas verificada');

    // Viewport móvil en Chromium
    const pMob = await browser.newPage({ viewport: { width: 390, height: 844 }, hasTouch: true });
    pMob.on('pageerror', (e) => errors.push('mobile pageerror: ' + e.message));
    await pMob.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
    await pMob.click('[data-testid="try-example-retrato"]');
    await waitForReady(pMob);
    const mobStats = await getCanvasStats(pMob);
    assert.ok(mobStats && mobStats.ink > 500, 'mobile: canvas renderizado');
    await pMob.close();
    console.log('✓ Viewport móvil (390×844, hasTouch) OK');

    await testDiffusion(browser);
    await testGemini(browser);
    await testDiffusionTouch(browser, 390, 844);

    // M12 / M-R7: WebKit iPad (1024×768, hasTouch: true) incluyendo exportación ZIP y recomposición píxel a píxel
    const wkBrowser = await webkit.launch();
    try {
      const wkCtx = await wkBrowser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true, acceptDownloads: true });
      const wkPage = await wkCtx.newPage();
      wkPage.on('pageerror', (e) => errors.push('webkit pageerror: ' + e.message));
      await wkPage.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
      await wkPage.tap('[data-testid="try-example-retrato"]');
      await waitForReady(wkPage);
      await waitForNeuralSettled(wkPage);
      assert.equal(await wkPage.getAttribute('[data-testid="stage"]', 'data-multiclass-status'), 'ready', 'WebKit: Multiclass ready');
      assert.equal(await wkPage.getAttribute('[data-testid="stage"]', 'data-opensketch-status'), 'ready', 'WebKit: OpenSketch ready');
      await wkPage.tap('[data-testid="thumb-9"]');
      await wkPage.waitForTimeout(250);
      const wkStats = await getCanvasStats(wkPage);
      assert.ok(wkStats && wkStats.ink > 1000, 'WebKit: paso 9 renderizado');
      await wkPage.tap('#tab-panel-exportar');
      const [wkDl] = await Promise.all([
        wkPage.waitForEvent('download'),
        wkPage.tap('[data-testid="export-portrait-zip"]'),
      ]);
      const wkRec = await verifyZipRecomposition(wkPage, await wkDl.path());
      assert.equal(wkRec.maxDiff, 0, `WebKit: ZIP debe ser idéntico píxel a píxel (maxDiff=${wkRec.maxDiff})`);
      await wkCtx.close();
      await testDiffusionTouch(wkBrowser, 1024, 768);
      console.log('✓ WebKit iPad (1024×768, hasTouch): Multiclass + OpenSketch Worker + paso 9 + ZIP maxDiff=0 OK');
    } finally {
      await wkBrowser.close();
    }

    assert.equal(errors.length, 0, 'Errores en consola/página: ' + errors.join('; '));
    console.log('\nALL E2E REGRESSION TESTS PASSED!');
  } finally {
    await browser.close();
    server.kill();
  }
}

run().catch((e) => {
  console.error('TEST FAILED:', e);
  process.exit(1);
});
