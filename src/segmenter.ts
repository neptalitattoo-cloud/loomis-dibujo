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

let segmenterPromise: Promise<ImageSegmenter> | null = null;

export function getSegmenter(): Promise<ImageSegmenter> {
  if (!segmenterPromise) {
    segmenterPromise = (async () => {
      const base = import.meta.env.BASE_URL;
      const fileset = await FilesetResolver.forVisionTasks(base + 'mediapipe/wasm');
      return ImageSegmenter.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath: base + 'models/selfie_multiclass_256x256.tflite',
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

export async function segmentPortrait(canvas: HTMLCanvasElement): Promise<MulticlassSegmentation | null> {
  try {
    const t0 = performance.now();
    const seg = await getSegmenter();
    const result = seg.segment(canvas);
    try {
      const mask = result.categoryMask;
      if (!mask) return null;
      const raw = mask.getAsUint8Array();
      const categories = new Uint8Array(raw.length);
      categories.set(raw);
      const out: MulticlassSegmentation = {
        width: mask.width,
        height: mask.height,
        categories,
        inferenceMs: Math.round(performance.now() - t0),
      };
      return out;
    } finally {
      result.close();
    }
  } catch {
    return null;
  }
}
