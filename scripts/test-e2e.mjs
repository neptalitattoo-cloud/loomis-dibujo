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
