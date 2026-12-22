import { drawDiffusionStep, type DiffusionPlate } from './diffusionRender';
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
function requireCtx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = c.getContext('2d');
  if (!ctx) throw new Error('El navegador no pudo reservar memoria para el lienzo de exportación');
  return ctx;
}
function releaseCanvas(c: HTMLCanvasElement) {
  c.width = 0;
  c.height = 0;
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
// Exportación clásica («Construcción Loomis») — intacta y con limpieza de memoria

export async function compositeBlob(photo: HTMLCanvasElement, pose: Pose, upTo: number, photoAlpha: number, guideAlpha: number, st: ExportStyle) {
  const c = makeCanvas(photo.width, photo.height);
  const g = makeCanvas(photo.width, photo.height);
  try {
    const ctx = requireCtx2d(c);
    const gctx = requireCtx2d(g);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.globalAlpha = photoAlpha;
    ctx.drawImage(photo, 0, 0);
    ctx.globalAlpha = 1;
    drawGuides(gctx, pose, { upTo, color: st.color, accent: st.color, showHidden: st.showHidden, showLabels: false });
    ctx.globalAlpha = guideAlpha;
    ctx.drawImage(g, 0, 0);
    return await canvasToBlob(c);
  } finally {
    releaseCanvas(g);
    releaseCanvas(c);
  }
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
  const c = makeCanvas(photo.width, photo.height);
  try {
    const ctx = requireCtx2d(c);
    for (let i = 1; i <= 9; i++) {
      onProgress?.(i);
      ctx.clearRect(0, 0, c.width, c.height);
      if (i < 9) drawGuides(ctx, pose, { upTo: 9, only: i, color: st.color, accent: st.color, showHidden: st.showHidden, showLabels: false });
      else drawGuides(ctx, pose, { upTo: 9, color: st.color, accent: st.color, showHidden: st.showHidden, showLabels: false });
      zip.file(STEPS[i - 1].file + '.png', await canvasToBlob(c));
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    releaseCanvas(c);
  }
  zip.file('LEEME.txt', README);
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}

// ---------------------------------------------------------------------------
// Exportación «Retrato guiado» (PNG del paso visible + ZIP alineado para Procreate)

export async function portraitStepBlob(
  photo: HTMLCanvasElement,
  model: PortraitModel,
  opts: PortraitRenderOpts & { comparePhoto?: boolean; compareAlpha?: number; diffusion?: DiffusionPlate | null }
) {
  const c = makeCanvas(photo.width, photo.height);
  try {
    const ctx = requireCtx2d(c);
    ctx.fillStyle = '#faf9f5';
    ctx.fillRect(0, 0, c.width, c.height);

    if (opts.diffusion !== undefined) {
      drawDiffusionStep(ctx, model, opts.diffusion, { ...opts, strictContext: true });
    } else if (opts.comparePhoto) {
      ctx.save();
      ctx.globalAlpha = opts.compareAlpha ?? 0.45;
      ctx.drawImage(photo, 0, 0);
      ctx.restore();
      drawPortraitStep(ctx, model, { ...opts, transparentBg: true, strictContext: true });
    } else {
      drawPortraitStep(ctx, model, { ...opts, transparentBg: false, strictContext: true });
    }
    return await canvasToBlob(c);
  } finally {
    releaseCanvas(c);
  }
}

interface ProcreateLayerDef {
  file: string;
  layers: PortraitLayerId[];
  stepForContext: number;
  transparent: boolean;
  inFinalComposite?: boolean;
}

// A5 & B2: las capas definitivas (05, 06, 08, 09) se renderizan con el contexto canónico del acabado final (step 9)
// y se recomponen en ese orden sobre blanco para generar 10_acabado_final_sobre_blanco.png con identidad píxel a píxel.
const PROCREATE_LAYERS: ProcreateLayerDef[] = [
  // Líneas auxiliares de construcción (se pueden apagar sin perder los rasgos)
  { file: '01_aux_esfera.png', layers: ['sphere'], stepForContext: 1, transparent: true },
  { file: '02_aux_giro_y_ejes.png', layers: ['axes'], stepForContext: 2, transparent: true },
  { file: '03_aux_plano_mandibula_tercios.png', layers: ['planes', 'thirds'], stepForContext: 3, transparent: true },
  { file: '04_aux_ubicacion_rasgos.png', layers: ['features_guide'], stepForContext: 4, transparent: true },
  // Dibujo definitivo y sombreado (separados de las guías auxiliares)
  { file: '05_dibujo_silueta_y_masas.png', layers: ['silhouette'], stepForContext: 9, transparent: true, inFinalComposite: true },
  { file: '06_dibujo_linea_limpia.png', layers: ['clean_line'], stepForContext: 9, transparent: true, inFinalComposite: true },
  { file: '07_sombra_mapa_3_valores.png', layers: ['value_map'], stepForContext: 7, transparent: true },
  { file: '08_sombra_tramas_volumen.png', layers: ['hatching'], stepForContext: 9, transparent: true, inFinalComposite: true },
  { file: '09_dibujo_acabado_trazos.png', layers: ['finish'], stepForContext: 9, transparent: true, inFinalComposite: true },
];

const PORTRAIT_README = `Retrato guiado (Loomis paso a paso) — capas para Procreate

Todas las imágenes comparten el tamaño exacto del encuadre de trabajo, así que encajan al píxel.

CONTENIDO DEL ZIP (orden de abajo hacia arriba en Procreate)
00_foto_referencia.jpg            la foto recortada de referencia

— CAPAS AUXILIARES (apágalas cuando tengas la línea limpia) —
01_aux_esfera.png                 esfera del cráneo
02_aux_giro_y_ejes.png            eje central curvo y línea de cejas
03_aux_plano_mandibula_tercios.png plano lateral, mandíbula y mentón (y tercios si están activos)
04_aux_ubicacion_rasgos.png       ubicación ligera de ojos, nariz, cejas y boca

— CAPA DE ESTUDIO DE VALORES (paso 7 al 100 %, paso 8 al 45 %, apagada en el paso 9) —
07_sombra_mapa_3_valores.png      mapa de luz, medio tono y sombra (solo estudio)

— CAPAS DE DIBUJO DEFINITIVO (en este orden sobre fondo blanco reconstruyen el acabado final exacto) —
05_dibujo_silueta_y_masas.png     silueta de cabello/cráneo, orejas, cuello y hombros
06_dibujo_linea_limpia.png        parecido y línea limpia
08_sombra_tramas_volumen.png      tramas que siguen la forma
09_dibujo_acabado_trazos.png      acentos oscuros y textura selectiva

— REFERENCIA FINAL —
10_acabado_final_sobre_blanco.png retrato terminado sobre papel blanco (recomposición exacta de 05 + 06 + 08 + 09)

CÓMO USARLO EN PROCREATE (iPad)
1. Descomprime el ZIP en la app Archivos.
2. Abre Procreate › Importar › 00_foto_referencia.jpg (crea el lienzo al tamaño exacto).
3. Inserta las capas 01 a 09 encima de la foto (en orden ascendente de 01 abajo a 09 arriba).
4. Apaga la capa de la foto (00) y deja el fondo blanco encendido mientras practicas.
5. Al terminar el paso 6 (línea limpia), APAGA las capas auxiliares 01_aux a 04_aux:
   tus rasgos en 05_dibujo y 06_dibujo quedarán intactos.
6. En el paso 7 usa 07_sombra_mapa_3_valores.png al 100 %; en el paso 8 bájala a ~45 % de opacidad
   mientras trabajas las tramas de 08_sombra_tramas_volumen.png (igual que en pantalla).
7. Al llegar al acabado final (paso 9), APAGA por completo 07_sombra_mapa_3_valores.png.
   Con solo 05, 06, 08 y 09 encendidas sobre fondo blanco obtendrás el resultado idéntico al píxel a
   10_acabado_final_sobre_blanco.png.
`;

const DIFFUSION_README = `Difusión IA — capas para Procreate

Importa 00_foto_referencia.jpg para crear el lienzo en su tamaño original.
Inserta los nueve PNG en orden ascendente, sin moverlos ni escalarlos.
01 a 04 son las guías Loomis. Apágalas junto con la foto al terminar la construcción.
05 aporta el contorno, 06 la línea limpia, 08 el volumen y 09 el grafito restante.
07 es un estudio de tres valores. Puedes bajarlo al 45 % para comparar el modelado.
Para el acabado, apaga 07 y deja solo 05, 06, 08 y 09 sobre blanco, al 100 % en modo Normal.
10_acabado_final_sobre_blanco.png es la referencia de esa composición.
`;

export async function portraitProcreateZip(
  photo: HTMLCanvasElement,
  model: PortraitModel,
  opts: { showThirds: boolean; diffusion?: DiffusionPlate },
  onProgress?: (i: number, total: number) => void
) {
  const zip = new JSZip();
  const total = PROCREATE_LAYERS.length + 1;
  zip.file(
    '00_foto_referencia.jpg',
    await new Promise<Blob>((res, rej) => photo.toBlob((b) => (b ? res(b) : rej(new Error('JPG'))), 'image/jpeg', 0.92))
  );

  // B2: reutilizar un canvas de capa y recomponer las 4 capas finales exactas (05, 06, 08, 09) sobre blanco
  const c = makeCanvas(photo.width, photo.height);
  const finalC = makeCanvas(photo.width, photo.height);
  try {
    const ctx = requireCtx2d(c);
    const finalCtx = requireCtx2d(finalC);
    finalCtx.fillStyle = '#ffffff';
    finalCtx.fillRect(0, 0, finalC.width, finalC.height);

    for (let i = 0; i < PROCREATE_LAYERS.length; i++) {
      onProgress?.(i + 1, total);
      const def = PROCREATE_LAYERS[i];
      ctx.clearRect(0, 0, c.width, c.height);
      const layers = opts.showThirds ? def.layers : def.layers.filter((id) => id !== 'thirds');
      const renderOpts = {
        step: opts.diffusion ? i + 1 : def.stepForContext,
        layerFilter: layers,
        showThirds: opts.showThirds,
        transparentBg: def.transparent,
        strictContext: true,
      };
      if (opts.diffusion) drawDiffusionStep(ctx, model, opts.diffusion, renderOpts, finalCtx);
      else drawPortraitStep(ctx, model, renderOpts);
      const blob = await canvasToBlob(c);
      zip.file(def.file, blob);
      if (def.inFinalComposite) {
        if (typeof createImageBitmap === 'function') {
          const bmp = await createImageBitmap(blob);
          try {
            finalCtx.drawImage(bmp, 0, 0);
          } finally {
            bmp.close();
          }
        } else {
          finalCtx.drawImage(c, 0, 0);
        }
      }
      await new Promise((r) => setTimeout(r, 0));
    }

    onProgress?.(total, total);
    zip.file('10_acabado_final_sobre_blanco.png', await canvasToBlob(finalC));
  } finally {
    releaseCanvas(c);
    releaseCanvas(finalC);
  }
  zip.file('GUIA_PROCREATE.txt', opts.diffusion ? DIFFUSION_README : PORTRAIT_README);
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}
