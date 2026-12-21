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

async function createSyntheticPng(page, drawKind) {
  const b64 = await page.evaluate((kind) => {
    const c = document.createElement('canvas');
    c.width = 400;
    c.height = 500;
    const ctx = c.getContext('2d');
    if (kind === 'white') {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, c.width, c.height);
    } else if (kind === 'bald') {
      // Fondo uniforme claro + óvalo de piel simple sin cabello oscuro
      ctx.fillStyle = '#eef1f5';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.fillStyle = '#e5bfa8';
      ctx.beginPath();
      ctx.ellipse(200, 230, 88, 118, 0, 0, Math.PI * 2);
      ctx.fill();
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

  return page.evaluate(async (layers) => {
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
      if (m.type() === 'error' && !m.text().startsWith('INFO: Created TensorFlow Lite') && !m.text().includes('500 (Internal Server Error)')) {
        errors.push('console.error: ' + m.text());
      }
    });

    // M11: verificar publicación de licencias completas en dist/licenses/
    const licResp = await page.request.get(BASE_URL + '/licenses/THIRD_PARTY_NOTICES.txt');
    assert.equal(licResp.status(), 200, 'M11: THIRD_PARTY_NOTICES.txt debe publicarse en dist/licenses/');
    const licBody = await licResp.text();
    assert.ok(licBody.includes('Apache License') && licBody.includes('MIT License'), 'M11: avisos completos presentes');
    console.log('✓ M11: licencias y avisos de terceros publicados en /licenses/');

    // B6: incluso CON ?debug=1, window.__loomis y __loomisRaw NO deben exponerse en producción
    await page.goto(BASE_URL + '/?debug=1', { waitUntil: 'networkidle' });

    // B4: cancelar el primer modal de recorte antes de confirmar ninguna foto
    const whiteBuf = await createSyntheticPng(page, 'white');
    await page.setInputFiles('[data-testid="file"]', { name: 'primera.png', mimeType: 'image/png', buffer: whiteBuf });
    await page.waitForSelector('[data-testid="crop-modal"]');
    await page.click('[data-testid="cancel-crop"]');
    await page.waitForSelector('[data-testid="crop-modal"]', { state: 'detached' });
    const stillWelcome = await page.isVisible('[data-testid="try-example-retrato"]');
    assert.equal(stillWelcome, true, 'B4: cancelar el primer modal debe volver a la pantalla inicial');
    console.log('✓ B4: primer modal de recorte cancelable limpiamente');

    // A1 + A3: comprobar que OpenSketch corre en Web Worker sin bloquear temporizadores del hilo principal
    // y que exportar está bloqueado mientras los modelos neuronales siguen corriendo
    await page.evaluate(() => {
      window.__ticks = 0;
      window.__tickTimer = setInterval(() => { window.__ticks++; }, 50);
    });

    // Ralentizar momentáneamente opensketch.onnx 600ms para observar A3 de forma determinista
    let delayedOnce = false;
    await page.route('**/models/opensketch.onnx', async (route) => {
      if (!delayedOnce) {
        delayedOnce = true;
        await new Promise((r) => setTimeout(r, 600));
      }
      await route.continue();
    });

    await page.click('[data-testid="try-example-retrato"]');
    await waitForReady(page);

    // Abrir pestaña Exportar inmediatamente mientras OpenSketch corre y verificar A3
    await page.click('#tab-panel-exportar');
    const zipDisabledWhileRunning = await page.isDisabled('[data-testid="export-portrait-zip"]');
    const pngDisabledWhileRunning = await page.isDisabled('[data-testid="export-portrait-png"]');
    assert.equal(zipDisabledWhileRunning, true, 'A3: ZIP debe estar deshabilitado mientras corren modelos neuronales');
    assert.equal(pngDisabledWhileRunning, true, 'A3: PNG debe estar deshabilitado mientras corren modelos neuronales');
    console.log('✓ A3: exportación bloqueada mientras Multiclass/OpenSketch están en curso');

    await waitForNeuralSettled(page);
    const ticksDuringInference = await page.evaluate(() => {
      clearInterval(window.__tickTimer);
      return window.__ticks;
    });
    assert.ok(ticksDuringInference >= 5, `A1: hilo principal debe seguir respondiendo durante OpenSketch (ticks=${ticksDuringInference})`);
    console.log(`✓ A1: inferencia OpenSketch en Web Worker sin bloquear UI (${ticksDuringInference} ticks de 50 ms)`);

    const neuralStatuses = await page.evaluate(() => {
      const st = document.querySelector('[data-testid="stage"]');
      return {
        mc: st?.getAttribute('data-multiclass-status'),
        sk: st?.getAttribute('data-opensketch-status'),
        usedMc: st?.getAttribute('data-used-multiclass'),
      };
    });
    assert.equal(neuralStatuses.mc, 'ready', 'Multiclass debe quedar ready');
    assert.equal(neuralStatuses.sk, 'ready', 'OpenSketch debe quedar ready');
    assert.equal(neuralStatuses.usedMc, 'true', 'Retrato debe usar Multiclass');

    // Verificar A3: botones habilitados al terminar
    assert.equal(await page.isDisabled('[data-testid="export-portrait-zip"]'), false, 'A3: ZIP habilitado al terminar');
    assert.equal(await page.isDisabled('[data-testid="export-portrait-png"]'), false, 'A3: PNG habilitado al terminar');
    assert.ok(await page.isVisible('[data-testid="offline-badge"]'), 'M4: indicador offline visible');

    // Verificar B6: sin window.__loomis ni __loomisRaw en producción incluso con ?debug=1
    const leakedDebug = await page.evaluate(() => ({
      loomis: typeof window.__loomis !== 'undefined',
      raw: typeof window.__loomisRaw !== 'undefined',
    }));
    assert.equal(leakedDebug.loomis, false, 'B6: window.__loomis no debe exponerse en producción');
    assert.equal(leakedDebug.raw, false, 'B6: window.__loomisRaw no debe exponerse en producción');
    console.log('✓ B6: telemetría facial oculta en producción incluso con ?debug=1');

    // M2: alternar Retrato -> Loomis -> Retrato debe reutilizar caché instantáneamente sin volver a 'running'
    await page.click('[data-testid="tour-loomis"]');
    await page.waitForTimeout(150);
    await page.click('[data-testid="tour-retrato"]');
    const statusAfterReturn = await page.evaluate(() => {
      const st = document.querySelector('[data-testid="stage"]');
      return {
        mc: st?.getAttribute('data-multiclass-status'),
        sk: st?.getAttribute('data-opensketch-status'),
      };
    });
    assert.equal(statusAfterReturn.mc, 'ready', 'M2: Multiclass debe reutilizarse desde caché WeakMap');
    assert.equal(statusAfterReturn.sk, 'ready', 'M2: OpenSketch debe reutilizarse desde caché WeakMap');
    console.log('✓ M2: alternar Loomis ↔ Retrato reutiliza caché neuronal sin reinferir');

    // A5 & B2: exportar ZIP con valores por defecto y verificar identidad píxel a píxel (maxDiff === 0)
    await page.click('#tab-panel-exportar');
    const [dl1] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-portrait-zip"]'),
    ]);
    const zipPath1 = await dl1.path();
    const rec1 = await verifyZipRecomposition(page, zipPath1);
    assert.equal(rec1.maxDiff, 0, `A5/B2: ZIP default debe ser idéntico píxel a píxel (maxDiff=${rec1.maxDiff})`);
    console.log(`✓ A5/B2: ZIP default idéntico píxel a píxel (meanDiff=${rec1.meanDiff}, maxDiff=${rec1.maxDiff})`);

    // Probar extremos de sliders de lápiz y verificar identidad píxel a píxel en ZIP también
    await page.click('#tab-panel-ajuste');
    await page.locator('[data-testid="slider-line-intensity"]').fill('1.5');
    await page.locator('[data-testid="slider-shading-softness"]').fill('0.5');
    await page.locator('[data-testid="slider-contrast"]').fill('1.4');
    await page.waitForTimeout(200);
    await page.click('#tab-panel-exportar');
    const [dl2] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-portrait-zip"]'),
    ]);
    const zipPath2 = await dl2.path();
    const rec2 = await verifyZipRecomposition(page, zipPath2);
    assert.equal(rec2.maxDiff, 0, `A5/B2: ZIP con sliders extremos debe ser idéntico (maxDiff=${rec2.maxDiff})`);
    console.log(`✓ A5/B2: ZIP con sliders extremos idéntico píxel a píxel (maxDiff=${rec2.maxDiff})`);

    // Restablecer sliders
    await page.click('#tab-panel-ajuste');
    await page.click('[data-testid="reset-pencil"]');

    // M5 (A4 estricto): apagar Hombros/ropa y comprobar que la franja inferior de ropa tiene 0 píxeles residuales
    await page.click('[data-testid="thumb-9"]');
    await page.waitForTimeout(200);
    const beforeHide = await getCanvasStats(page, { x: 0.1, y: 0.85, w: 0.8, h: 0.14 });
    await page.click('#tab-panel-ajuste');
    await page.uncheck('[data-testid="zone-shoulders"]');
    await page.waitForTimeout(250);
    const afterHide = await getCanvasStats(page, { x: 0.1, y: 0.85, w: 0.8, h: 0.14 });
    assert.ok(beforeHide.ink > 500, 'Debe haber ropa dibujada antes de desactivar Hombros/ropa');
    assert.equal(afterHide.ink, 0, `M5/A4: zona oculta de ropa debe tener 0 píxeles de tinta residual (ink=${afterHide.ink})`);
    console.log(`✓ M5/A4: 0 píxeles residuales en zona oculta (antes=${beforeHide.ink}, después=${afterHide.ink})`);

    // M3: simular fallo 500 de opensketch.onnx en página fresca, comprobar banner degradado y recuperación con «Reintentar modelos»
    const retryCtx = await browser.newContext({ viewport: { width: 1280, height: 840 }, serviceWorkers: 'block' });
    const pRetry = await retryCtx.newPage();
    let failSketch = true;
    await pRetry.route('**/models/opensketch.onnx', async (route) => {
      if (failSketch) {
        await route.fulfill({ status: 500, body: 'Simulated failure' });
      } else {
        await route.continue();
      }
    });
    await pRetry.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
    await pRetry.click('[data-testid="try-example-retrato"]');
    await waitForReady(pRetry);
    await waitForNeuralSettled(pRetry);
    assert.ok(await pRetry.isVisible('[data-testid="neural-degraded"]'), 'M3: debe mostrarse aviso de modo degradado');
    failSketch = false;
    await pRetry.click('[data-testid="retry-neural"]');
    await waitForNeuralSettled(pRetry);
    const recoveredSk = await pRetry.getAttribute('[data-testid="stage"]', 'data-opensketch-status');
    assert.equal(recoveredSk, 'ready', 'M3: reintentar modelos debe recuperar OpenSketch sin recargar la página');
    await retryCtx.close();
    console.log('✓ M3: recuperación completa tras fallo de OpenSketch mediante botón Reintentar (sin recargar)');

    // M6 + M8: imagen blanca pura -> sin sombra en paso 7 NI paso 9, y hasHair === false
    await page.setInputFiles('[data-testid="file"]', { name: 'blanca.png', mimeType: 'image/png', buffer: whiteBuf });
    await page.waitForSelector('[data-testid="crop-modal"]');
    await page.click('[data-testid="confirm-crop"]');
    await waitForReady(page);
    await waitForNeuralSettled(page);
    const whiteHasHair = await page.getAttribute('[data-testid="stage"]', 'data-has-hair');
    assert.equal(whiteHasHair, 'false', 'M6: imagen sin cabello no debe marcar hasHair=true');
    await page.click('[data-testid="thumb-7"]');
    await page.waitForTimeout(200);
    const whiteStep7 = await getCanvasStats(page);
    assert.ok(whiteStep7.ink / whiteStep7.total < 0.08, 'M8: paso 7 en imagen blanca sin sombra falsa');
    await page.click('[data-testid="thumb-9"]');
    await page.waitForTimeout(200);
    const whiteStep9 = await getCanvasStats(page);
    assert.ok(whiteStep9.ink / whiteStep9.total < 0.08, 'M8: paso 9 en imagen blanca sin sombra falsa');
    console.log(`✓ M6/M8: imagen blanca pura hasHair=false y sin sombra falsa en pasos 7 y 9`);

    // B5: comprobar navegación por teclado en tablist (ArrowRight)
    await page.focus('#tab-panel-paso');
    await page.keyboard.press('ArrowRight');
    const ajusteSelected = await page.getAttribute('#tab-panel-ajuste', 'aria-selected');
    assert.equal(ajusteSelected, 'true', 'B5: ArrowRight debe mover el foco y activar la siguiente pestaña');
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

    // M12: prueba real en WebKit (motor Safari iPad) con hasTouch: true
    const wkBrowser = await webkit.launch();
    try {
      const wkCtx = await wkBrowser.newContext({ viewport: { width: 1024, height: 768 }, hasTouch: true });
      const wkPage = await wkCtx.newPage();
      wkPage.on('pageerror', (e) => errors.push('webkit pageerror: ' + e.message));
      await wkPage.goto(BASE_URL + '/', { waitUntil: 'networkidle' });
      await wkPage.tap('[data-testid="try-example-retrato"]');
      await waitForReady(wkPage);
      await waitForNeuralSettled(wkPage);
      const wkSk = await wkPage.getAttribute('[data-testid="stage"]', 'data-opensketch-status');
      const wkMc = await wkPage.getAttribute('[data-testid="stage"]', 'data-multiclass-status');
      assert.equal(wkMc, 'ready', 'WebKit iPad: Multiclass debe quedar ready');
      assert.equal(wkSk, 'ready', 'WebKit iPad: OpenSketch Web Worker debe quedar ready');
      await wkPage.tap('[data-testid="thumb-9"]');
      await wkPage.waitForTimeout(250);
      const wkStats = await getCanvasStats(wkPage);
      assert.ok(wkStats && wkStats.ink > 1000, 'WebKit iPad: paso 9 renderizado con tinta real');
      await wkCtx.close();
      console.log('✓ WebKit iPad (1024×768, hasTouch: true): Multiclass + OpenSketch Worker + paso 9 OK');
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
