import { FilesetResolver, ImageSegmenter } from '@mediapipe/tasks-vision';

export const SEG_BG = 0;
export const SEG_HAIR = 1;
export const SEG_BODY_SKIN = 2;
export const SEG_FACE_SKIN = 3;
export const SEG_CLOTHES = 4;
export const SEG_OTHERS = 5;

export interface MulticlassSegmentation {
  width: number;
  height: number;
  /** 0=background, 1=hair, 2=body-skin, 3=face-skin, 4=clothes, 5=others */
  categories: Uint8Array;
  inferenceMs: number;
}

export interface SegmentPortraitResult {
  seg: MulticlassSegmentation | null;
  kind: 'ready' | 'cancelled' | 'download' | 'inference' | 'canvas';
  error?: string;
}

let segmenterPromise: Promise<ImageSegmenter> | null = null;

export function resetSegmenter(): void {
  const prev = segmenterPromise;
  segmenterPromise = null;
  if (prev) {
    prev.then((s) => s.close()).catch(() => {});
  }
}

export function getSegmenter(): Promise<ImageSegmenter> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const base = import.meta.env.BASE_URL;
      const modelUrl = base + 'models/selfie_multiclass_256x256.tflite';
      // Verificar disponibilidad del modelo para distinguir error de descarga vs inferencia (M3)
      const resp = await fetch(modelUrl);
      if (!resp.ok) {
        const err = new Error('No se pudo descargar selfie_multiclass_256x256.tflite (HTTP ' + resp.status + ')');
        (err as Error & { kind?: string }).kind = 'download';
        throw err;
      }
      const modelBuffer = new Uint8Array(await resp.arrayBuffer());
      const fileset = await FilesetResolver.forVisionTasks(base + 'mediapipe/wasm');
      return ImageSegmenter.createFromOptions(fileset, {
        baseOptions: {
          modelAssetBuffer: modelBuffer,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      });
    })();
    segmenterPromise.catch(() => {
      segmenterPromise = null;
    });
  }
  return segmenterPromise;
}

export async function segmentPortrait(
  canvas: HTMLCanvasElement,
  opts?: { isCurrent?: () => boolean }
): Promise<SegmentPortraitResult> {
  const isCurrent = opts?.isCurrent;
  if (isCurrent && !isCurrent()) return { seg: null, kind: 'cancelled' };

  const tmp = document.createElement('canvas');
  try {
    const t0 = performance.now();
    const seg = await getSegmenter();
    if (isCurrent && !isCurrent()) return { seg: null, kind: 'cancelled' };

    // A1 & A2: reducir antes de segment() a máx 256 px (resolución nativa del modelo) y ceder turno al bucle UI
    const maxDim = 512;
    const k = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const sw = Math.max(32, Math.round(canvas.width * k));
    const sh = Math.max(32, Math.round(canvas.height * k));
    tmp.width = sw;
    tmp.height = sh;
    const tctx = tmp.getContext('2d');
    if (!tctx) {
      return { seg: null, kind: 'canvas', error: 'No se pudo crear el lienzo para segmentación' };
    }
    tctx.drawImage(canvas, 0, 0, sw, sh);

    await new Promise((r) => setTimeout(r, 0));
    if (isCurrent && !isCurrent()) return { seg: null, kind: 'cancelled' };

    const result = seg.segment(tmp);
    try {
      const mask = result.categoryMask;
      if (!mask) {
        return { seg: null, kind: 'inference', error: 'Máscara de segmentación vacía' };
      }
      const raw = mask.getAsUint8Array();
      const categories = new Uint8Array(raw.length);
      categories.set(raw);
      return {
        seg: {
          width: mask.width,
          height: mask.height,
          categories,
          inferenceMs: Math.round(performance.now() - t0),
        },
        kind: 'ready',
      };
    } finally {
      result.close();
    }
  } catch (e) {
    resetSegmenter();
    const kind =
      e instanceof Error && (e as Error & { kind?: string }).kind === 'download'
        ? 'download'
        : 'inference';
    return {
      seg: null,
      kind,
      error: e instanceof Error ? e.message : String(e),
    };
  } finally {
    tmp.width = 0;
    tmp.height = 0;
  }
}
