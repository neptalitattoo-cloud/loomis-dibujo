import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import JSZip from 'jszip';

const PORT = 4177;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function startPreview() {
  const proc = spawn('./node_modules/.bin/vite', ['preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort', '--bypass-lock'], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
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
  await page.waitForSelector('[data-testid="main-canvas"]', { timeout: 20000 });
  await page.waitForFunction(() => {
    const st = document.querySelector('[data-testid="status"]')?.textContent ?? '';
    return !st.includes('Buscando') && !st.includes('Cargando');
  }, { timeout: 25000 });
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

async function run() {
  const server = await startPreview();
  const browser = await chromium.launch();
  const errors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 840 }, acceptDownloads: true });
    const page = await context.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().startsWith('INFO: Created TensorFlow Lite')) errors.push('console.error: ' + m.text()); });

    // B4: Sin ?debug=1, window.__loomis NO debe exponerse en producción
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.click('[data-testid="try-example-retrato"]');
    await waitForReady(page);
    const exposedInProd = await page.evaluate(() => typeof window.__loomis !== 'undefined');
    assert.equal(exposedInProd, false, 'B4: window.__loomis no debe exponerse en producción sin ?debug=1');
    console.log('✓ B4: window.__loomis oculto en producción');

    // Abrir con ?debug=1 para inspecciones geométricas y validación de Ruta 2 (Multiclass + opensketch.onnx)
    await page.goto(BASE_URL + '/?debug=1', { waitUntil: 'networkidle' });
    await page.click('[data-testid="try-example-retrato"]');
    await waitForReady(page);
    await page.waitForFunction(() => {
      const n = window.__loomis?.neural;
      return n && n.multiclass !== 'running' && n.opensketch !== 'running';
    }, { timeout: 60000 });
    await page.waitForTimeout(250);
    const neuralInfo = await page.evaluate(() => window.__loomis.neural);
    assert.equal(neuralInfo.multiclass, 'ready', 'Ruta 2: MediaPipe Selfie Multiclass debe ejecutarse en local');
    assert.equal(neuralInfo.usedMulticlass, true, 'Ruta 2: la máscara semántica multiclasificación debe estar activa');
    assert.equal(neuralInfo.opensketch, 'ready', 'Ruta 2: opensketch.onnx debe ejecutarse en local con onnxruntime-web');
    console.log(`✓ Ruta 2: MediaPipe Multiclass (${neuralInfo.multiclassMs}ms) + opensketch.onnx (${neuralInfo.opensketchMs}ms) activos en local`);

    // M1: Miniaturas usan object-fit: contain
    const thumbFit = await page.evaluate(() => {
      const c = document.querySelector('.thumb canvas');
      return c ? getComputedStyle(c).objectFit : '';
    });
    assert.equal(thumbFit, 'contain', 'M1: .thumb canvas debe usar object-fit: contain');
    console.log('✓ M1: miniaturas con object-fit: contain');

    // B3: Accesibilidad básica (aria-pressed y role=tab)
    const a11yOk = await page.evaluate(() => {
      const chip = document.querySelector('[data-testid="toggle-only-new"]');
      const thumb = document.querySelector('[data-testid="thumb-1"]');
      return chip?.hasAttribute('aria-pressed') && thumb?.getAttribute('role') === 'tab' && thumb?.hasAttribute('aria-selected');
    });
    assert.equal(a11yOk, true, 'B3: chips con aria-pressed y miniaturas con role=tab');
    console.log('✓ B3: atributos de accesibilidad correctos');

    // A1: Alternar 5 veces entre Desplazar y Pasos sin cambiar de paso -> canvas nunca queda en blanco
    for (let i = 0; i < 5; i++) {
      await page.click('[data-testid="view-desplazar"]');
      await page.waitForSelector('[data-testid="scroll-view"]');
      await page.waitForTimeout(150);
      await page.click('[data-testid="view-pasos"]');
      await page.waitForSelector('[data-testid="main-canvas"]');
      await page.waitForTimeout(150);
      const st = await getCanvasStats(page);
      assert.ok(st && st.ink > 500, `A1: canvas vacío tras ciclo ${i + 1} Desplazar->Pasos`);
    }
    console.log('✓ A1: alternar Desplazar <-> Pasos nunca deja el lienzo en blanco');

    // M10: En paso 4, apagar «Ver construcción» debe ocultar las guías auxiliares previas
    await page.click('[data-testid="thumb-4"]');
    await page.waitForTimeout(200);
    const step4WithGuides = await getCanvasStats(page);
    await page.click('[data-testid="toggle-construction"]');
    await page.waitForTimeout(200);
    const step4WithoutGuides = await getCanvasStats(page);
    assert.ok(
      step4WithoutGuides.ink < step4WithGuides.ink * 0.75,
      `M10: apagar Ver construcción en paso 4 debe reducir los trazos auxiliares (${step4WithoutGuides.ink} vs ${step4WithGuides.ink})`
    );
    // Volver a activar Ver construcción para pruebas siguientes
    await page.click('[data-testid="toggle-construction"]');
    await page.waitForTimeout(200);
    console.log('✓ M10: Ver construcción oculta guías auxiliares en paso 4');

    // 9 -> 4 rollback exacto
    const step4Before = await getCanvasDataUrl(page);
    await page.click('[data-testid="thumb-9"]');
    await page.waitForTimeout(250);
    await page.click('[data-testid="thumb-4"]');
    await page.waitForTimeout(250);
    const step4After = await getCanvasDataUrl(page);
    assert.equal(step4After, step4Before, 'Volver del paso 9 al 4 debe recuperar el boceto exacto');
    console.log('✓ Rollback 9 -> 4 idéntico píxel a píxel');

    // A6: Conservar el paso 7 al entrar en Desplazar y al cambiar a Loomis y volver
    await page.click('[data-testid="thumb-7"]');
    await page.waitForTimeout(200);
    await page.click('[data-testid="view-desplazar"]');
    await page.waitForTimeout(600);
    let counter = await page.textContent('[data-testid="step-counter"]');
    assert.equal(counter?.trim(), 'Paso 7 de 9', 'A6: Desplazar debe conservar el paso 7');
    await page.click('[data-testid="tour-loomis"]');
    await page.waitForTimeout(200);
    await page.click('[data-testid="tour-retrato"]');
    await page.waitForTimeout(600);
    counter = await page.textContent('[data-testid="step-counter"]');
    assert.equal(counter?.trim(), 'Paso 7 de 9', 'A6: volver desde Loomis a Desplazar debe conservar el paso 7');
    await page.click('[data-testid="view-pasos"]');
    await page.waitForTimeout(200);
    console.log('✓ A6: paso 7 conservado en Desplazar y entre recorridos');

    // A2 & A3: Cambiar yaw y pitch actualiza los landmarks en 3D y las sombras/silueta
    await page.click('[data-testid="thumb-9"]');
    await page.waitForTimeout(200);
    const beforeYaw = await page.evaluate(() => ({
      chin: window.__loomis.features.chin,
      yaw: window.__loomis.pose.yaw,
    }));
    const canvasBeforeYaw = await getCanvasDataUrl(page);

    // Abrir pestaña Ajuste y mover Giro (primer slider)
    await page.click('nav.tabs button:has-text("Ajuste")');
    await page.waitForTimeout(150);
    await page.evaluate(() => {
      const input = document.querySelectorAll('.controls input[type="range"]')[0];
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(input, '35');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await page.waitForTimeout(300);
    const afterYaw = await page.evaluate(() => ({
      chin: window.__loomis.features.chin,
      yaw: window.__loomis.pose.yaw,
    }));
    const canvasAfterYaw = await getCanvasDataUrl(page);
    const chinDelta = Math.hypot(afterYaw.chin[0] - beforeYaw.chin[0], afterYaw.chin[1] - beforeYaw.chin[1]);
    assert.ok(chinDelta > 10, `A2: el mentón detectado debe seguir el cambio de yaw (delta=${chinDelta.toFixed(1)}px)`);
    assert.notEqual(canvasAfterYaw, canvasBeforeYaw, 'A3: el lienzo debe actualizarse al cambiar yaw');
    console.log(`✓ A2 & A3: landmarks y análisis responden a yaw (delta mentón = ${chinDelta.toFixed(1)}px)`);

    // Reajustar automático para volver a pose original
    await page.click('button:has-text("Reajustar automático")');
    await page.waitForTimeout(250);

    // A4: Desactivar «Hombros / ropa» en paso 9 elimina residuos tonales en la franja inferior
    const lowerRegion = { x: 0.05, y: 0.85, w: 0.9, h: 0.14 };
    const lowerBefore = await getCanvasStats(page, lowerRegion);
    await page.uncheck('[data-testid="zone-shoulders"]');
    await page.waitForTimeout(250);
    const lowerAfter = await getCanvasStats(page, lowerRegion);
    assert.ok(
      lowerAfter.ink < lowerBefore.ink * 0.15,
      `A4: desactivar Hombros/ropa debe eliminar sombras residuales (${lowerAfter.ink} vs ${lowerBefore.ink})`
    );
    await page.check('[data-testid="zone-shoulders"]');
    await page.waitForTimeout(200);
    console.log(`✓ A4: sin sombras residuales al ocultar Hombros/ropa (${lowerBefore.ink} -> ${lowerAfter.ink} px)`);

    // Controles en vivo de acabado a lápiz (intensidad de línea, suavidad del sombreado, contraste)
    const step9BeforeSliders = await getCanvasDataUrl(page);
    await page.evaluate(() => {
      const setRange = (sel, val) => {
        const input = document.querySelector(sel);
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, String(val));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      setRange('[data-testid="slider-line-intensity"]', 1.3);
      setRange('[data-testid="slider-shading-softness"]', 1.35);
      setRange('[data-testid="slider-contrast"]', 1.2);
    });
    await page.waitForTimeout(250);
    const step9AfterSliders = await getCanvasDataUrl(page);
    assert.notEqual(step9AfterSliders, step9BeforeSliders, 'Los sliders de acabado a lápiz deben actualizar el paso 9 en vivo');
    console.log('✓ Sliders en vivo de acabado a lápiz actualizan el paso 9 al instante');

    // A5 & B2: Exportar ZIP Retrato (incluso con sliders ajustados) y comprobar equivalencia píxel a píxel de 05+06+08+09 sobre blanco vs 10_acabado_final_sobre_blanco.png
    await page.click('nav.tabs button:has-text("Exportar")');
    await page.waitForTimeout(150);
    const [dlPortrait] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-portrait-zip"]'),
    ]);
    const zipPath = await dlPortrait.path();
    const zipBuf = await readFile(zipPath);
    const zip = await JSZip.loadAsync(zipBuf);
    const names = Object.keys(zip.files).sort();
    assert.equal(names.length, 12, 'ZIP de Retrato debe tener 12 archivos');

    const loadBase64 = async (name) => 'data:image/png;base64,' + (await zip.file(name).async('base64'));
    const [l05, l06, l08, l09, l10, l03WithThirds] = await Promise.all([
      loadBase64('05_dibujo_silueta_y_masas.png'),
      loadBase64('06_dibujo_linea_limpia.png'),
      loadBase64('08_sombra_tramas_volumen.png'),
      loadBase64('09_dibujo_acabado_trazos.png'),
      loadBase64('10_acabado_final_sobre_blanco.png'),
      loadBase64('03_aux_plano_mandibula_tercios.png'),
    ]);

    const zipEq = await page.evaluate(async ([u05, u06, u08, u09, u10]) => {
      const loadImg = (u) => new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = u; });
      const [i05, i06, i08, i09, i10] = await Promise.all([u05, u06, u08, u09, u10].map(loadImg));
      const w = i10.width, h = i10.height;
      const c1 = document.createElement('canvas'); c1.width = w; c1.height = h;
      const x1 = c1.getContext('2d');
      x1.fillStyle = '#ffffff'; x1.fillRect(0, 0, w, h);
      x1.drawImage(i05, 0, 0); x1.drawImage(i06, 0, 0); x1.drawImage(i08, 0, 0); x1.drawImage(i09, 0, 0);

      const c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
      const x2 = c2.getContext('2d');
      x2.drawImage(i10, 0, 0);

      const d1 = x1.getImageData(0, 0, w, h).data;
      const d2 = x2.getImageData(0, 0, w, h).data;
      let sumAbs = 0;
      let maxDiff = 0;
      for (let i = 0; i < d1.length; i += 4) {
        const diff = Math.abs(d1[i] - d2[i]) + Math.abs(d1[i + 1] - d2[i + 1]) + Math.abs(d1[i + 2] - d2[i + 2]);
        sumAbs += diff / 3;
        if (diff / 3 > maxDiff) maxDiff = diff / 3;
      }
      return { w, h, meanDiff: sumAbs / (w * h), maxDiff };
    }, [l05, l06, l08, l09, l10]);

    assert.ok(zipEq.meanDiff < 0.5, `A5: 05+06+08+09 sobre blanco deben reconstruir el paso 9 (meanDiff=${zipEq.meanDiff.toFixed(4)})`);
    console.log(`✓ A5: capas definitivas ZIP reconstruyen paso 9 fielmente (meanDiff=${zipEq.meanDiff.toFixed(4)}, maxDiff=${zipEq.maxDiff.toFixed(2)})`);

    // B2: Desactivar tercios y comprobar que 03_aux_plano_mandibula_tercios.png cambia
    await page.click('nav.tabs button:has-text("Pasos")');
    await page.click('[data-testid="thumb-3"]');
    await page.click('[data-testid="toggle-thirds"]');
    await page.click('nav.tabs button:has-text("Exportar")');
    const [dlNoThirds] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-portrait-zip"]'),
    ]);
    const zipNoThirds = await JSZip.loadAsync(await readFile(await dlNoThirds.path()));
    const l03NoThirds = 'data:image/png;base64,' + (await zipNoThirds.file('03_aux_plano_mandibula_tercios.png').async('base64'));
    assert.notEqual(l03NoThirds, l03WithThirds, 'B2: el ZIP debe respetar showThirds');
    console.log('✓ B2: ZIP respeta showThirds');

    // M11: Modo clásico conserva fondo blanco y ZIP de 11 archivos
    await page.click('[data-testid="tour-loomis"]');
    await page.waitForTimeout(200);
    const classicBg = await page.evaluate(() => getComputedStyle(document.querySelector('.content')).backgroundColor);
    assert.equal(classicBg, 'rgb(255, 255, 255)', 'M11: modo clásico debe mantener fondo blanco');
    await page.click('nav.tabs button:has-text("Exportar")');
    const [dlClassic] = await Promise.all([
      page.waitForEvent('download'),
      page.click('[data-testid="export-classic-zip"]'),
    ]);
    const classicZip = await JSZip.loadAsync(await readFile(await dlClassic.path()));
    assert.equal(Object.keys(classicZip.files).length, 11, 'M11: ZIP clásico debe tener 11 archivos');
    await page.click('nav.tabs button:has-text("Ajuste")');
    await page.waitForTimeout(120);
    const pencilHiddenInLoomis = await page.evaluate(() => document.querySelector('[data-testid="slider-line-intensity"]') === null);
    assert.equal(pencilHiddenInLoomis, true, 'Los sliders de acabado a lápiz no deben mostrarse en Construcción Loomis');
    console.log('✓ M11: modo clásico con fondo blanco, sin sliders de lápiz y ZIP intacto (11 archivos)');

    // M2 & M8: Probar cancelar nuevo encuadre (M2) y luego subir imagen blanca pura (M8)
    const whitePngBase64 = await page.evaluate(() => {
      const c = document.createElement('canvas'); c.width = 400; c.height = 500;
      const ctx = c.getContext('2d'); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 400, 500);
      return c.toDataURL('image/png').split(',')[1];
    });
    const whiteBuf = Buffer.from(whitePngBase64, 'base64');

    const sizeBeforeCancel = await page.evaluate(() => window.__loomis.canvasSize);
    await page.setInputFiles('[data-testid="file"]', { name: 'blanca.png', mimeType: 'image/png', buffer: whiteBuf });
    await page.waitForSelector('[data-testid="crop-modal"]');
    // B3: Escape cierra el modal y M2 descarta la foto provisional
    await page.keyboard.press('Escape');
    await page.waitForSelector('[data-testid="crop-modal"]', { state: 'detached' });
    await page.click('[data-testid="reopen-crop"]');
    await page.waitForSelector('[data-testid="crop-modal"]');
    const modalImgSize = await page.evaluate(() => {
      const img = document.querySelector('.crop-img-wrap img');
      return { w: img.naturalWidth, h: img.naturalHeight };
    });
    assert.equal(modalImgSize.w, sizeBeforeCancel.w, 'M2: cancelar encuadre no debe reemplazar sourcePhoto');
    await page.click('[data-testid="cancel-crop"]');
    console.log('✓ M2 & B3: cancelar/Escape en encuadre preserva la foto original');

    // M8: Confirmar imagen blanca pura -> paso 9 no debe llenar de sombra oscura
    await page.click('[data-testid="tour-retrato"]');
    await page.setInputFiles('[data-testid="file"]', { name: 'blanca.png', mimeType: 'image/png', buffer: whiteBuf });
    await page.waitForSelector('[data-testid="crop-modal"]');
    await page.click('[data-testid="confirm-crop"]');
    await waitForReady(page);
    await page.click('[data-testid="thumb-7"]');
    await page.waitForTimeout(250);
    // En paso 7 sobre imagen blanca pura, no debe haber sombra ni medio tono (solo líneas de silueta/rasgos)
    const whiteStep7 = await getCanvasStats(page);
    const whiteRatio = whiteStep7.ink / whiteStep7.total;
    assert.ok(whiteRatio < 0.08, `M8: imagen blanca uniforme no debe clasificarse como sombra (ratio=${whiteRatio.toFixed(3)})`);
    console.log(`✓ M8: imagen blanca pura sin sombra falsa (ink ratio = ${(whiteRatio * 100).toFixed(2)}%)`);

    // Comprobación responsiva en móvil y iPad
    for (const vp of [{ name: 'mobile', width: 390, height: 844 }, { name: 'ipad', width: 1024, height: 768 }]) {
      const p2 = await browser.newPage({ viewport: { width: vp.width, height: vp.height } });
      p2.on('pageerror', (e) => errors.push(`${vp.name} pageerror: ${e.message}`));
      await p2.goto(BASE_URL, { waitUntil: 'networkidle' });
      await p2.click('[data-testid="try-example-retrato"]');
      await waitForReady(p2);
      const st = await getCanvasStats(p2);
      assert.ok(st && st.ink > 500, `${vp.name}: canvas renderizado`);
      await p2.close();
      console.log(`✓ Viewport ${vp.name} (${vp.width}×${vp.height}) OK`);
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
