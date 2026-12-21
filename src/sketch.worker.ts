/// <reference lib="webworker" />
import * as ort from 'onnxruntime-web/wasm';

interface RunRequest {
  type: 'run';
  id: number;
  baseUrl: string;
  width: number;
  height: number;
  rgbaBuffer: ArrayBuffer;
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

let session: ort.InferenceSession | null = null;
let initPromise: Promise<ort.InferenceSession> | null = null;

async function ensureSession(baseUrl: string): Promise<ort.InferenceSession> {
  if (session) return session;
  if (!initPromise) {
    initPromise = (async () => {
      const normalizedBase = baseUrl.endsWith('/') ? baseUrl : baseUrl + '/';
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.proxy = false;
      ort.env.wasm.wasmPaths = normalizedBase + 'ort/';
      ort.env.logLevel = 'error';

      const modelUrl = normalizedBase + 'models/opensketch.onnx';
      let resp: Response;
      try {
        resp = await fetch(modelUrl);
      } catch (e) {
        const err = new Error('Error de red al descargar opensketch.onnx: ' + (e instanceof Error ? e.message : String(e)));
        (err as Error & { kind?: string }).kind = 'download';
        throw err;
      }
      if (!resp.ok) {
        const err = new Error('No se pudo descargar opensketch.onnx (HTTP ' + resp.status + ')');
        (err as Error & { kind?: string }).kind = 'download';
        throw err;
      }
      let modelBytes: Uint8Array;
      try {
        modelBytes = new Uint8Array(await resp.arrayBuffer());
      } catch (e) {
        const err = new Error('Error leyendo opensketch.onnx: ' + (e instanceof Error ? e.message : String(e)));
        (err as Error & { kind?: string }).kind = 'download';
        throw err;
      }
      const created = await ort.InferenceSession.create(modelBytes, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
      session = created;
      return created;
    })();
    initPromise.catch(() => {
      initPromise = null;
      session = null;
    });
  }
  return initPromise;
}

self.onmessage = async (ev: MessageEvent<RunRequest>) => {
  const msg = ev.data;
  if (!msg || msg.type !== 'run') return;

  let inputTensor: ort.Tensor | null = null;
  let results: ort.InferenceSession.OnnxValueMapType | null = null;
  const t0 = performance.now();

  try {
    const sess = await ensureSession(msg.baseUrl);
    const { width: sw, height: sh } = msg;
    const rgba = new Uint8ClampedArray(msg.rgbaBuffer);
    const plane = sw * sh;
    const nchw = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      const p = i * 4;
      nchw[i] = rgba[p] / 255;
      nchw[plane + i] = rgba[p + 1] / 255;
      nchw[2 * plane + i] = rgba[p + 2] / 255;
    }

    inputTensor = new ort.Tensor('float32', nchw, [1, 3, sh, sw]);
    const inputName = sess.inputNames[0] ?? 'image';
    const outputName = sess.outputNames[0] ?? 'lines';
    results = await sess.run({ [inputName]: inputTensor });
    const outTensor = results[outputName];
    if (!outTensor) {
      throw new Error('La salida del modelo OpenSketch llegó vacía');
    }

    const raw = outTensor.data as Float32Array;
    const darkness = new Float32Array(plane);
    for (let i = 0; i < plane; i++) {
      const d = 1 - raw[i];
      if (d <= 0.055) {
        darkness[i] = 0;
      } else {
        const norm = Math.min(1, (d - 0.055) / 0.88);
        darkness[i] = Math.pow(norm, 0.88);
      }
    }

    const res: WorkerResponse = {
      type: 'result',
      id: msg.id,
      width: sw,
      height: sh,
      darknessBuffer: darkness.buffer,
      inferenceMs: Math.round(performance.now() - t0),
    };
    self.postMessage(res, [darkness.buffer]);
  } catch (e) {
    const kind =
      e instanceof Error && (e as Error & { kind?: string }).kind === 'download'
        ? 'download'
        : 'inference';
    const res: WorkerResponse = {
      type: 'error',
      id: msg.id,
      kind,
      message: e instanceof Error ? e.message : String(e),
    };
    self.postMessage(res);
  } finally {
    inputTensor?.dispose();
    if (results) {
      for (const v of Object.values(results)) {
        v.dispose();
      }
    }
  }
};
