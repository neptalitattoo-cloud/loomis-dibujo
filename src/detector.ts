import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import { anglesFromRotation, fitPose, rotationFromLandmarks, rotationFromMatrix, type Pose } from './loomis';

let landmarkerPromise: Promise<FaceLandmarker> | null = null;
const ENABLE_DEBUG = import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEBUG === '1';

export function getLandmarker(): Promise<FaceLandmarker> {
  if (!landmarkerPromise) {
    const base = import.meta.env.BASE_URL;
    landmarkerPromise = (async () => {
      // WASM y modelo servidos desde la propia app (funciona sin conexión; la foto nunca sale del dispositivo)
      const fileset = await FilesetResolver.forVisionTasks(base + 'mediapipe/wasm');
      return FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: base + 'models/face_landmarker.task', delegate: 'CPU' },
        runningMode: 'IMAGE',
        numFaces: 5,
        minFaceDetectionConfidence: 0.3,
        minFacePresenceConfidence: 0.3,
        outputFacialTransformationMatrixes: true,
        outputFaceBlendshapes: false,
      });
    })();
    landmarkerPromise.catch(() => { landmarkerPromise = null; });
  }
  return landmarkerPromise;
}

export interface Detection { pose: Pose; area: number; landmarks: { x: number; y: number; z: number }[] }

export async function detectFaces(canvas: HTMLCanvasElement): Promise<Detection[]> {
  const lmk = await getLandmarker();
  const res = lmk.detect(canvas);
  const W = canvas.width, H = canvas.height;
  const out: Detection[] = res.faceLandmarks.map((lm, i) => {
    let minx = 1, maxx = 0, miny = 1, maxy = 0;
    for (const p of lm) { minx = Math.min(minx, p.x); maxx = Math.max(maxx, p.x); miny = Math.min(miny, p.y); maxy = Math.max(maxy, p.y); }
    const m = res.facialTransformationMatrixes?.[i]?.data;
    return { pose: fitPose(lm, W, H, m ? Array.from(m) : undefined), area: (maxx - minx) * (maxy - miny), landmarks: lm.map((p) => ({ x: p.x, y: p.y, z: p.z })) };
  });
  out.sort((a, b) => b.area - a.area);
  // B6: restringir la exposición de telemetría facial exclusivamente a desarrollo o compilación de diagnóstico
  if (ENABLE_DEBUG && typeof window !== 'undefined') {
    (window as unknown as Record<string, unknown>).__loomisRaw = res.faceLandmarks.map((lm, i) => ({
      lmk: anglesFromRotation(rotationFromLandmarks(lm, W, H)),
      mat: res.facialTransformationMatrixes?.[i] ? anglesFromRotation(rotationFromMatrix(Array.from(res.facialTransformationMatrixes[i].data))) : null,
      t: res.facialTransformationMatrixes?.[i] ? Array.from(res.facialTransformationMatrixes[i].data).slice(12) : null,
    }));
  }
  return out;
}
