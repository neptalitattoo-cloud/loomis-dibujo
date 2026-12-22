import { boxBlurFloat, buildEffectiveMask, type PortraitModel } from './portrait';
import { drawPortraitStep, type PortraitRenderOpts } from './render';

// Densidad de grafito (0 = papel, 255 = negro) a la resolución exacta del recorte.
export interface DiffusionPlate {
  ink: Uint8ClampedArray;
  smooth: Uint8ClampedArray;
  lines: Uint8ClampedArray;
}

export async function decodePlate(blob: Blob, width: number, height: number): Promise<DiffusionPlate> {
  const img = new Image();
  const url = URL.createObjectURL(blob);
  const c = document.createElement('canvas');
  try {
    img.src = url;
    try { await img.decode(); } catch { throw new Error('No se pudo leer la imagen de difusión. Comprueba el formato de respuesta.'); }
    c.width = width;
    c.height = height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No hay memoria para preparar la lámina de difusión.');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, width, height);
    const scale = Math.max(width / img.naturalWidth, height / img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    const rgba = ctx.getImageData(0, 0, width, height).data;
    const ink = new Uint8ClampedArray(width * height);
    for (let i = 0; i < ink.length; i++) {
      const p = i * 4;
      const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      ink[i] = (250 - lum) * (255 / 250);
    }
    const radius = Math.max(2, Math.round(Math.max(width, height) / 260));
    const smooth = new Uint8ClampedArray(boxBlurFloat(Float32Array.from(ink), width, height, radius));
    const lines = new Uint8ClampedArray(ink.length);
    // Paso alto unilateral. Solo conservar el lado oscuro del trazo, sin halos claros.
    for (let i = 0; i < ink.length; i++) lines[i] = (ink[i] - smooth[i] - 5) * 2.8;
    return { ink, smooth, lines };
  } finally {
    URL.revokeObjectURL(url);
    c.width = c.height = 0;
  }
}

// En las miniaturas se muestrea directamente al tamaño de salida. La máscara se
// aplica al final, sin interpolación, también en los bordes de cada zona oculta.
export function drawDiffusionStep(
  ctx: CanvasRenderingContext2D,
  model: PortraitModel,
  plate: DiffusionPlate | null,
  opts: PortraitRenderOpts,
  composite?: CanvasRenderingContext2D
) {
  const step = plate ? opts.step : Math.min(opts.step, 5);
  const { analysis: a, width, height, pencil } = model;
  if (step <= 5) {
    drawPortraitStep(ctx, model, { ...opts, step, paperColor: '#ffffff' });
    if (step < 5 || !a.usedMulticlass) return;
  }
  if (!a.usedMulticlass) throw new Error('No se ha podido aislar el sujeto con Multiclass.');
  const { width: w, height: h } = ctx.canvas;
  const mask = buildEffectiveMask(a, model.silhouette);
  const out = step === 5 ? ctx.getImageData(0, 0, w, h) : ctx.createImageData(w, h);
  const d = out.data;
  // En el ZIP cada capa añade únicamente el grafito que falta respecto a las
  // anteriores ya codificadas en PNG. El mapa de tres valores es independiente.
  const previous = composite && step !== 7 ? composite.getImageData(0, 0, w, h).data : null;
  const { contrast, lineIntensity, shadingSoftness } = pencil;
  for (let y = 0; y < h; y++) {
    const row = Math.floor((y + 0.5) * height / h) * width;
    const maskRow = Math.floor((y + 0.5) * a.ah / h) * a.aw;
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      const inside = mask[maskRow + Math.floor((x + 0.5) * a.aw / w)];
      let density = 0;
      if (inside) {
        if (step === 5 && !composite) continue;
        if (!plate) continue;
        const i = row + Math.floor((x + 0.5) * width / w);
        const ink = plate.ink[i];
        const line = plate.lines[i] * lineIntensity;
        const softened = ink + (plate.smooth[i] - ink) * (shadingSoftness - 1);
        // Atenuar el ajuste cerca del blanco para no teñir el papel al bajar el contraste.
        const tone = softened + (softened - 100) * (contrast - 1) * Math.min(1, Math.max(0, softened / 50))
          + (lineIntensity - 1) * plate.lines[i] * 0.6;
        const final = Math.min(255, Math.max(0, tone));
        if (step === 5) density = Math.min(d[p + 3] * 0.45, final * 0.35);
        if (step === 6) density = composite ? Math.min(line, final) : line;
        if (step === 7) {
          const value = (ink - 100) * contrast + 100;
          density = value < 60 ? 0 : value < 151 ? 94 : 202;
        }
        if (step === 8) {
          const grain = ((Math.imul(i ^ (i >>> 8), 0x9e3779b1) >>> 24) / 255 - 0.5) * 7;
          density = Math.min(final, final * 0.65 + grain);
        }
        if (step === 9) density = final;
      }
      if (opts.transparentBg) {
        const base = previous?.[p] ?? 255;
        d[p] = d[p + 1] = d[p + 2] = 0;
        d[p + 3] = base ? 255 * (1 - (255 - Math.round(density)) / base) : 0;
      } else {
        d[p] = d[p + 1] = d[p + 2] = 255 - Math.round(density);
        d[p + 3] = 255;
      }
    }
  }
  ctx.putImageData(out, 0, 0);
}
