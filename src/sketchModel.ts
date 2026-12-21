import * as ort from 'onnxruntime-web/wasm';

export interface NeuralSketchMap {
  width: number;
  height: number;
  /** Intensidad de grafito en [0, 1]: 0 = papel blanco limpio, 1 = trazo más oscuro */
  darkness: Float32Array;
  inferenceMs: number;
  source: 'opensketch';
}

let sessionPromise: Promise<ort.InferenceSession> | null = null;

function configureOrt() {
  const base = import.meta.env.BASE_URL;
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.proxy = false;
  ort.env.wasm.wasmPaths = base + 'ort/';
  ort.env.logLevel = 'error';
}

export function getSketchSession(): Promise<ort.InferenceSession> {
  if (!sessionPromise) {
    sessionPromise = (async () => {
      configureOrt();
      const modelUrl = import.meta.env.BASE_URL + 'models/opensketch.onnx';
      return ort.InferenceSession.create(modelUrl, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'all',
      });
    })();
    sessionPromise.catch(() => {
      sessionPromise = null;
    });
  }
  return sessionPromise;
}

function snapMultipleOf8(v: number): number {
  return Math.max(64, Math.round(v / 8) * 8);
}

export async function generateOpenSketch(
  photo: HTMLCanvasElement,
  maxLongEdge = 448
): Promise<NeuralSketchMap | null> {
  let inputTensor: ort.Tensor | null = null;
  let results: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    const t0 = performance.now();
    const session = await getSketchSession();

    const scale = Math.min(1, maxLongEdge / Math.max(photo.width, photo.height));
    const sw = snapMultipleOf8(photo.width * scale);
    const sh = snapMultipleOf8(photo.height * scale);

    const tmp = document.createElement('canvas');
    tmp.width = sw;
    tmp.height = sh;
    const tctx = tmp.getContext('2d', { willReadFrequently: true });
    if (!tctx) return null;
    tctx.imageSmoothingEnabled = true;
    tctx.imageSmoothingQuality = 'high';
    tctx.drawImage(photo, 0, 0, sw, sh);
    const rgba = tctx.getImageData(0, 0, sw, sh).data;
    tmp.width = 0;
    tmp.height = 0;

    // Input 'image': float32 [1, 3, H, W], RGB en [0, 1]
    const plane = sw * sh;
    const nchw = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      const p = i * 4;
      nchw[i] = rgba[p] / 255;
      nchw[plane + i] = rgba[p + 1] / 255;
      nchw[2 * plane + i] = rgba[p + 2] / 255;
    }

    inputTensor = new ort.Tensor('float32', nchw, [1, 3, sh, sw]);
    const inputName = session.inputNames[0] ?? 'image';
    const outputName = session.outputNames[0] ?? 'lines';
    results = await session.run({ [inputName]: inputTensor });
    const outTensor = results[outputName];
    if (!outTensor) return null;

    const raw = outTensor.data as Float32Array;
    const darkness = new Float32Array(plane);

    // Output 'lines': float32 [1, 1, H, W] en [0, 1] donde 1 = papel blanco, 0 = trazo oscuro.
    // Limpiamos velo gris muy tenue (< 0.06) para mantener el papel blanco y trazos limpios.
    for (let i = 0; i < plane; i++) {
      const d = 1 - raw[i];
      if (d <= 0.055) {
        darkness[i] = 0;
      } else {
        const norm = Math.min(1, (d - 0.055) / 0.88);
        darkness[i] = Math.pow(norm, 0.88);
      }
    }

    return {
      width: sw,
      height: sh,
      darkness,
      inferenceMs: Math.round(performance.now() - t0),
      source: 'opensketch',
    };
  } catch {
    return null;
  } finally {
    inputTensor?.dispose();
    if (results) {
      for (const v of Object.values(results)) {
        v.dispose();
      }
    }
  }
}
