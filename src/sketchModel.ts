export interface NeuralSketchMap {
  width: number;
  height: number;
  /** Intensidad de grafito en [0, 1]: 0 = papel blanco limpio, 1 = trazo más oscuro */
  darkness: Float32Array;
  inferenceMs: number;
  source: 'opensketch';
}

export interface OpenSketchResult {
  map: NeuralSketchMap | null;
  kind: 'ready' | 'cancelled' | 'download' | 'inference' | 'canvas' | 'timeout';
  error?: string;
}

interface PendingJob {
  id: number;
  width: number;
  height: number;
  rgbaBuffer: ArrayBuffer;
  isCurrent?: () => boolean;
  resolve: (res: OpenSketchResult) => void;
}

type WorkerResponse =
  | {
      type: 'result';
      id: number;
      width: number;
      height: number;
      darknessBuffer: ArrayBuffer;
      inferenceMs: number;
    }
  | {
      type: 'error';
      id: number;
      kind: 'download' | 'inference';
      message: string;
    };

let worker: Worker | null = null;
let jobSeq = 0;
let activeJob: PendingJob | null = null;
let activeTimer: ReturnType<typeof setTimeout> | null = null;
let queuedJob: PendingJob | null = null;

const INFERENCE_TIMEOUT_MS = 60_000;

function snapMultipleOf8(v: number): number {
  return Math.max(64, Math.round(v / 8) * 8);
}

/** A1: resolución adaptativa según capacidades del dispositivo (256–352 px en móvil/iPad, 448 px en escritorio). */
export function getAdaptiveSketchMaxEdge(): number {
  if (typeof navigator === 'undefined') return 448;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 8;
  const cores = typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : 8;
  const ua = nav.userAgent ?? '';
  const isTouchIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1);
  const isMobile = /Android|Mobile/i.test(ua) || (typeof window !== 'undefined' && window.innerWidth <= 860);

  if (mem <= 2) return 256;
  if (isTouchIOS || isMobile || mem <= 4 || cores <= 4) return 352;
  return 448;
}

function clearActiveTimer() {
  if (activeTimer !== null) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
}

/** A2 & M3: terminar completamente el worker para liberar memoria WASM o recuperarse de un fallo de backend ORT. */
export function disposeSketchWorker(): void {
  clearActiveTimer();
  if (worker) {
    worker.terminate();
    worker = null;
  }
  if (activeJob) {
    const job = activeJob;
    activeJob = null;
    job.resolve({ map: null, kind: 'cancelled' });
  }
  if (queuedJob) {
    const job = queuedJob;
    queuedJob = null;
    job.resolve({ map: null, kind: 'cancelled' });
  }
}

function resetWorkerOnly(): void {
  clearActiveTimer();
  if (worker) {
    worker.terminate();
    worker = null;
  }
}

function ensureWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL('./sketch.worker.ts', import.meta.url), { type: 'module' });
  w.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const msg = ev.data;
    if (!msg || !activeJob || msg.id !== activeJob.id) return;
    clearActiveTimer();
    const job = activeJob;
    activeJob = null;

    if (job.isCurrent && !job.isCurrent()) {
      job.resolve({ map: null, kind: 'cancelled' });
    } else if (msg.type === 'result') {
      job.resolve({
        map: {
          width: msg.width,
          height: msg.height,
          darkness: new Float32Array(msg.darknessBuffer),
          inferenceMs: msg.inferenceMs,
          source: 'opensketch',
        },
        kind: 'ready',
      });
    } else {
      // M3: ante un fallo de inicialización/descarga o inferencia, reiniciar el worker
      // para evitar el estado abortado persistente de ORT 1.31.1 en el siguiente reintento.
      resetWorkerOnly();
      job.resolve({ map: null, kind: msg.kind, error: msg.message });
    }
    pumpQueue();
  };

  w.onerror = (ev) => {
    clearActiveTimer();
    const job = activeJob;
    activeJob = null;
    resetWorkerOnly();
    if (job) {
      job.resolve({
        map: null,
        kind: 'inference',
        error: ev.message || 'Error en el worker de OpenSketch',
      });
    }
    pumpQueue();
  };

  worker = w;
  return w;
}

function pumpQueue() {
  if (activeJob || !queuedJob) return;
  const next = queuedJob;
  queuedJob = null;

  if (next.isCurrent && !next.isCurrent()) {
    next.resolve({ map: null, kind: 'cancelled' });
    return;
  }

  activeJob = next;
  let w: Worker;
  try {
    w = ensureWorker();
  } catch (e) {
    activeJob = null;
    next.resolve({
      map: null,
      kind: 'inference',
      error: e instanceof Error ? e.message : 'No se pudo iniciar el Web Worker',
    });
    return;
  }

  activeTimer = setTimeout(() => {
    if (activeJob?.id !== next.id) return;
    activeJob = null;
    resetWorkerOnly();
    next.resolve({
      map: null,
      kind: 'timeout',
      error: 'Tiempo de espera agotado al ejecutar OpenSketch',
    });
    pumpQueue();
  }, INFERENCE_TIMEOUT_MS);

  const baseUrl =
    typeof location !== 'undefined'
      ? new URL(import.meta.env.BASE_URL, location.href).href
      : import.meta.env.BASE_URL;

  w.postMessage(
    {
      type: 'run',
      id: next.id,
      baseUrl,
      width: next.width,
      height: next.height,
      rgbaBuffer: next.rgbaBuffer,
    },
    [next.rgbaBuffer]
  );
}

export async function generateOpenSketch(
  photo: HTMLCanvasElement,
  opts?: { maxLongEdge?: number; isCurrent?: () => boolean }
): Promise<OpenSketchResult> {
  if (opts?.isCurrent && !opts.isCurrent()) {
    return { map: null, kind: 'cancelled' };
  }

  const maxLongEdge = opts?.maxLongEdge ?? getAdaptiveSketchMaxEdge();
  const scale = Math.min(1, maxLongEdge / Math.max(photo.width, photo.height));
  const sw = snapMultipleOf8(photo.width * scale);
  const sh = snapMultipleOf8(photo.height * scale);

  const tmp = document.createElement('canvas');
  tmp.width = sw;
  tmp.height = sh;
  let rgbaBuffer: ArrayBuffer;
  try {
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    if (!tctx) {
      return { map: null, kind: 'canvas', error: 'No se pudo preparar el lienzo para OpenSketch' };
    }
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(photo, 0, 0, sw, sh);
    const imgData = tctx.getImageData(0, 0, sw, sh);
    // Copiar a un ArrayBuffer transferible propio
    rgbaBuffer = imgData.data.slice().buffer;
  } catch (e) {
    return {
      map: null,
      kind: 'canvas',
      error: e instanceof Error ? e.message : 'Error al leer píxeles para OpenSketch',
    };
  } finally {
    tmp.width = 0;
    tmp.height = 0;
  }

  if (opts?.isCurrent && !opts.isCurrent()) {
    return { map: null, kind: 'cancelled' };
  }

  return new Promise<OpenSketchResult>((resolve) => {
    // M1: mantener únicamente el trabajo pendiente más reciente; cancelar cualquier trabajo en cola obsoleto
    if (queuedJob) {
      const obsolete = queuedJob;
      queuedJob = null;
      obsolete.resolve({ map: null, kind: 'cancelled' });
    }
    queuedJob = {
      id: ++jobSeq,
      width: sw,
      height: sh,
      rgbaBuffer,
      isCurrent: opts?.isCurrent,
      resolve,
    };
    pumpQueue();
  });
}
