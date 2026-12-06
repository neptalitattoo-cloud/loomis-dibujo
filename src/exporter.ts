import JSZip from 'jszip';
import type { Pose } from './loomis';
import { drawGuides } from './render';
import { STEPS } from './steps';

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
    zip.file(`${STEPS[i - 1].file}.png`, await canvasToBlob(c));
    await new Promise((r) => setTimeout(r, 0));
  }
  zip.file('LEEME.txt', README);
  return zip.generateAsync({ type: 'blob', compression: 'STORE' });
}
