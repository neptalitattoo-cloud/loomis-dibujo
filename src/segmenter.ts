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
  kind: 'ready' | 'cancelled' | 'download' | 'inference' | 'canvas' | 'timeout';
  error?: string;
}

export const SEGMENT_INIT_TIMEOUT_MS = 30_000;

let segmenterPromise: Promise<ImageSegmenter> | null = null;
let segmenterAbort: AbortController | null = null;

function withTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => void, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      onTimeout();
      const err = new Error(msg);
      (err as Error & { kind?: string }).kind = 'timeout';
      reject(err);
    }, ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

export function resetSegmenter(): void {
  if (segmenterAbort) {
    segmenterAbort.abort();
    segmenterAbort = null;
  }
  const prev = segmenterPromise;
  segmenterPromise = null;
  if (prev) {
    prev.then((s) => s.close()).catch(() => {});
  }
}

export function getSegmenter(timeoutMs = SEGMENT_INIT_TIMEOUT_MS): Promise<ImageSegmenter> {
  if (!segmenterPromise) {
    const ac = new AbortController();
    segmenterAbort = ac;

    const loadTask = (async () => {
      const base = import.meta.env.BASE_URL;
      const modelUrl = base + 'models/selfie_multiclass_256x256.tflite';
      let resp: Response;
      try {
        resp = await fetch(modelUrl, { signal: ac.signal });
      } catch (e) {
        const err = new Error(
          ac.signal.aborted
            ? 'Tiempo de espera agotado al descargar el modelo Multiclass'
            : 'No se pudo descargar selfie_multiclass_256x256.tflite: ' + (e instanceof Error ? e.message : String(e))
        );
        (err as Error & { kind?: string }).kind = ac.signal.aborted ? 'timeout' : 'download';
        throw err;
      }
      if (!resp.ok) {
        const err = new Error('No se pudo descargar selfie_multiclass_256x256.tflite (HTTP ' + resp.status + ')');
        (err as Error & { kind?: string }).kind = 'download';
        throw err;
      }
      let modelBuffer: Uint8Array;
      try {
        modelBuffer = new Uint8Array(await resp.arrayBuffer());
      } catch (e) {
        const err = new Error('Error leyendo selfie_multiclass_256x256.tflite: ' + (e instanceof Error ? e.message : String(e)));
        (err as Error & { kind?: string }).kind = ac.signal.aborted ? 'timeout' : 'download';
        throw err;
      }
      const fileset = await FilesetResolver.forVisionTasks(base + 'mediapipe/wasm');
      const created = await ImageSegmenter.createFromOptions(fileset, {
        baseOptions: {
          modelAssetBuffer: modelBuffer,
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        outputCategoryMask: true,
        outputConfidenceMasks: false,
      });
      // Si se abortó/reinició mientras terminaba createFromOptions, cerrar la instancia huérfana inmediatamente
      if (ac.signal.aborted || segmenterAbort !== ac) {
        created.close();
        const err = new Error('Inicialización de Multiclass cancelada');
        (err as Error & { kind?: string }).kind = 'timeout';
        throw err;
      }
      return created;
    })();

    // H1: timeout garantizado sobre fetch + arrayBuffer + FilesetResolver + createFromOptions
    const guarded = withTimeout(
      loadTask,
      timeoutMs,
      () => {
        ac.abort();
        if (segmenterAbort === ac) segmenterAbort = null;
        if (segmenterPromise === guarded) segmenterPromise = null;
      },
      'Tiempo de espera agotado al inicializar MediaPipe Multiclass'
    );

    segmenterPromise = guarded;
    guarded.catch(() => {
      if (segmenterPromise === guarded) segmenterPromise = null;
      if (segmenterAbort === ac) segmenterAbort = null;
    });
  }
  return segmenterPromise;
}

export async function segmentPortrait(
  canvas: HTMLCanvasElement,
  opts?: { isCurrent?: () => boolean; timeoutMs?: number }
): Promise<SegmentPortraitResult> {
  const isCurrent = opts?.isCurrent;
  if (isCurrent && !isCurrent()) return { seg: null, kind: 'cancelled' };

  const tmp = document.createElement('canvas');
  try {
    const t0 = performance.now();
    const seg = await getSegmenter(opts?.timeoutMs ?? SEGMENT_INIT_TIMEOUT_MS);
    if (isCurrent && !isCurrent()) return { seg: null, kind: 'cancelled' };

    // M-R3: reducir entradas grandes a máx. 512 px antes de segment() (preserva ropa oscura/proporciones y ahorra >20x píxeles)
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
    const rawKind = e instanceof Error ? (e as Error & { kind?: string }).kind : undefined;
    const kind: SegmentPortraitResult['kind'] =
      rawKind === 'timeout' ? 'timeout' : rawKind === 'download' ? 'download' : 'inference';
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
