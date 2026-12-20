import JSZip from 'jszip';
import type { Pose } from './loomis';
import type { PortraitModel } from './portrait';
import { drawGuides, drawPortraitStep, type PortraitRenderOpts } from './render';
import { STEPS, type PortraitLayerId } from './steps';

export interface ExportStyle { color: string; showHidden: boolean }

function canvasToBlob(c: HTMLCanvasElement): Promise<Blob> {
  return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('No se pudo crear el PNG'))), 'image/png'));
}
function makeCanvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

// ---------------------------------------------------------------------------
// Exportación clásica («Construcción Loomis») — intacta

export async function compositeBlob(photo: HTMLCanvasElement, pose: Pose, upTo: number, photoAlpha: number, guideAlpha: number, st: ExportStyle) {
  const c = makeCanvas(photo.width, photo.height);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.globalAlpha = photoAlpha;
  ctx.drawImage(photo, 0, 0);
  ctx.globalAlpha = 1;
  const g = makeCanvas(photo.width, photo.height);
  drawGuides(g.getContext('2d')!, pose, { upTo, color: st.color, accent: st.color, showHidden: st.showHidden, showLabels: false });
  ctx.globalAlpha = guideAlpha;
  ctx.drawImage(g, 0, 0);
  return canvasToBlob(c);
}

const README = `Loomis paso a paso — capas para Procreate

Todas las imágenes tienen el mismo tamaño que la foto, así que encajan solas.

00_foto.jpg                    la foto de referencia
01 … 08                        las líneas que añade cada paso (fondo transparente)
09_construccion_completa.png   todas las guías juntas en una sola capa

En el iPad:
1. En Archivos, toca el ZIP para descomprimirlo.
2. En Procreate, toca «Importar» en la galería y elige 00_foto.jpg (crea un lienzo del tamaño exacto de la foto).
3. Dentro del lienzo: Acciones (llave) › Añadir › Insertar un archivo, y elige las capas de los pasos que quieras.
   Truco: con Archivos en Split View puedes arrastrar varias PNG a la vez y cada una entra como capa.
4. Baja la opacidad de la foto, dibuja en una capa nueva y ve encendiendo los pasos uno a uno.
`;

export async function layersZip(photo: HTMLCanvasElement, pose: Pose, st: ExportStyle, onProgress?: (i: number) => void) {
  const zip = new JSZip();
  zip.file('00_foto.jpg', await new Promise<Blob>((res, rej) => photo.toBlob((b) => (b ? res(b) : rej(new Error('JPG'))), 'image/jpeg', 0.92)));
  for (let i = 1; i <= 9; i++) {
    onProgress?.(i);
    const c = makeCanvas(photo.width, photo.height);
    const ctx = c.getContext('2d')!;
    if (i < 9) drawGuides(ctx, pose, { upTo: 9, only: i, color: st.color, accent: st.color, showHidden: st.showHidden, showLabels: false });
    else drawGuides(ctx, pose, { upTo: 9, color: st.color, accent: st.color, showHidden: st.showHidden, showLabels: false });
    zip.file(STEPS[i - 1].file + '.png', await canvasToBlob(c));
    await new Promise((r) => setTimeout(r, 0));
  }
  zip.file('LEEME.txt', README);
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}

// ---------------------------------------------------------------------------
// Exportación «Retrato guiado» (PNG del paso visible + ZIP alineado para Procreate)

export async function portraitStepBlob(
  photo: HTMLCanvasElement,
  model: PortraitModel,
  opts: PortraitRenderOpts & { comparePhoto?: boolean; compareAlpha?: number }
) {
  const c = makeCanvas(photo.width, photo.height);
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#faf9f5';
  ctx.fillRect(0, 0, c.width, c.height);

  if (opts.comparePhoto) {
    ctx.save();
    ctx.globalAlpha = opts.compareAlpha ?? 0.45;
    ctx.drawImage(photo, 0, 0);
    ctx.restore();
    drawPortraitStep(ctx, model, { ...opts, transparentBg: true });
  } else {
    drawPortraitStep(ctx, model, { ...opts, transparentBg: false });
  }
  return canvasToBlob(c);
}

interface ProcreateLayerDef {
  file: string;
  layers: PortraitLayerId[];
  stepForContext: number;
  transparent: boolean;
}

const PROCREATE_LAYERS: ProcreateLayerDef[] = [
  // Líneas auxiliares de construcción (se pueden apagar sin perder los rasgos)
  { file: '01_aux_esfera.png', layers: ['sphere'], stepForContext: 1, transparent: true },
  { file: '02_aux_giro_y_ejes.png', layers: ['axes'], stepForContext: 2, transparent: true },
  { file: '03_aux_plano_mandibula_tercios.png', layers: ['planes', 'thirds'], stepForContext: 3, transparent: true },
  { file: '04_aux_ubicacion_rasgos.png', layers: ['features_guide'], stepForContext: 4, transparent: true },
  // Dibujo definitivo y sombreado (separados de las guías auxiliares)
  { file: '05_dibujo_silueta_y_masas.png', layers: ['silhouette'], stepForContext: 5, transparent: true },
  { file: '06_dibujo_linea_limpia.png', layers: ['clean_line'], stepForContext: 6, transparent: true },
  { file: '07_sombra_mapa_3_valores.png', layers: ['value_map'], stepForContext: 7, transparent: true },
  { file: '08_sombra_tramas_volumen.png', layers: ['hatching'], stepForContext: 8, transparent: true },
  { file: '09_dibujo_acabado_trazos.png', layers: ['finish'], stepForContext: 9, transparent: true },
];

const PORTRAIT_README = `Retrato guiado (Loomis paso a paso) — capas para Procreate

Todas las imágenes comparten el tamaño exacto del encuadre de trabajo, así que encajan al píxel.

CONTENIDO DEL ZIP
00_foto_referencia.jpg            la foto recortada de referencia

— CAPAS AUXILIARES (apágalas cuando tengas la línea limpia) —
01_aux_esfera.png                 esfera del cráneo
02_aux_giro_y_ejes.png            eje central curvo y línea de cejas
03_aux_plano_mandibula_tercios.png plano lateral, mandíbula, mentón y tercios
04_aux_ubicacion_rasgos.png       ubicación ligera de ojos, nariz, cejas y boca

— CAPAS DE DIBUJO DEFINITIVO (no se borran al ocultar las auxiliares) —
05_dibujo_silueta_y_masas.png     silueta de cabello, orejas, cuello y hombros
06_dibujo_linea_limpia.png        parecido y línea limpia
07_sombra_mapa_3_valores.png      mapa de luz, medio tono y sombra
08_sombra_tramas_volumen.png      tramas que siguen la forma
09_dibujo_acabado_trazos.png      acentos oscuros y textura selectiva

— REFERENCIA FINAL —
10_acabado_final_sobre_blanco.png retrato terminado sobre papel blanco (sin guías)

CÓMO USARLO EN PROCREATE (iPad)
1. Descomprime el ZIP en la app Archivos.
2. Abre Procreate › Importar › 00_foto_referencia.jpg (crea el lienzo al tamaño exacto).
3. Inserta las capas 01 a 09 encima de la foto (puedes arrastrar varias a la vez con Split View).
4. Apaga la capa de la foto (00) mientras practicas en una capa nueva.
5. Cuando termines el paso 6 (línea limpia), APAGA las capas auxiliares 01_aux a 04_aux:
   tus rasgos en 05_dibujo y 06_dibujo quedarán limpios y listos para sombrear.
6. En el paso 8 y 9, puedes apagar también 07_sombra_mapa_3_valores.png si prefieres ver solo las tramas.
`;

export async function portraitProcreateZip(
  photo: HTMLCanvasElement,
  model: PortraitModel,
  opts: { showThirds: boolean },
  onProgress?: (i: number, total: number) => void
) {
  const zip = new JSZip();
  const total = PROCREATE_LAYERS.length + 1;
  zip.file(
    '00_foto_referencia.jpg',
    await new Promise<Blob>((res, rej) => photo.toBlob((b) => (b ? res(b) : rej(new Error('JPG'))), 'image/jpeg', 0.92))
  );

  for (let i = 0; i < PROCREATE_LAYERS.length; i++) {
    onProgress?.(i + 1, total);
    const def = PROCREATE_LAYERS[i];
    const c = makeCanvas(photo.width, photo.height);
    const ctx = c.getContext('2d')!;
    drawPortraitStep(ctx, model, {
      step: def.stepForContext,
      layerFilter: def.layers,
      showThirds: opts.showThirds,
      transparentBg: def.transparent,
    });
    zip.file(def.file, await canvasToBlob(c));
    await new Promise((r) => setTimeout(r, 0));
  }

  onProgress?.(total, total);
  const finalC = makeCanvas(photo.width, photo.height);
  const fctx = finalC.getContext('2d')!;
  drawPortraitStep(fctx, model, {
    step: 9,
    showConstruction: false,
    showEraseHints: false,
    showThirds: false,
    transparentBg: false,
    paperColor: '#ffffff',
  });
  zip.file('10_acabado_final_sobre_blanco.png', await canvasToBlob(finalC));
  zip.file('GUIA_PROCREATE.txt', PORTRAIT_README);
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}
