import { apply, rotationFromAngles, SIDE_D, transpose, UNIT, type Pose } from './loomis';
import { SEG_BG, SEG_BODY_SKIN, SEG_CLOTHES, SEG_FACE_SKIN, SEG_HAIR, type MulticlassSegmentation } from './segmenter';
import type { NeuralSketchMap } from './sketchModel';

export type Pt = [number, number];

export type ZoneName = 'face' | 'hair' | 'ear' | 'neck' | 'clothes';

export const ZONE_NONE = 0;
export const ZONE_FACE = 1;
export const ZONE_HAIR = 2;
export const ZONE_EAR = 3;
export const ZONE_NECK = 4;
export const ZONE_CLOTHES = 5;

export const LIGHT_CUT = 0.72;
export const SHADOW_CUT = 0.40;

export interface SilhouetteSettings {
  threshold: number; // -0.35 .. +0.35
  expand: number;    // -0.25 .. +0.25
  showHair: boolean;
  showEars: boolean;
  showNeck: boolean;
  showShoulders: boolean;
}

export const DEFAULT_SILHOUETTE: SilhouetteSettings = {
  threshold: 0,
  expand: 0,
  showHair: true,
  showEars: true,
  showNeck: true,
  showShoulders: true,
};

export interface PencilStyle {
  /** Intensidad de línea (0.5 .. 1.5, defecto 1.0) */
  lineIntensity: number;
  /** Suavidad del sombreado / esfumino (0.5 .. 1.5, defecto 1.0) */
  shadingSoftness: number;
  /** Contraste tonal (0.6 .. 1.4, defecto 1.0) */
  contrast: number;
}

export const DEFAULT_PENCIL_STYLE: PencilStyle = {
  lineIntensity: 1.0,
  shadingSoftness: 1.0,
  contrast: 1.0,
};

export interface FeatureGeometry {
  hasLandmarks: boolean;
  alignmentDrift: number;
  leftBrow: Pt[];
  rightBrow: Pt[];
  leftEyeUpper: Pt[];
  leftEyeLower: Pt[];
  rightEyeUpper: Pt[];
  rightEyeLower: Pt[];
  leftIris: { x: number; y: number; r: number };
  rightIris: { x: number; y: number; r: number };
  noseBridge: Pt[];
  noseBase: Pt[];
  noseLeftWing: Pt[];
  noseRightWing: Pt[];
  leftNostril: Pt;
  rightNostril: Pt;
  mouthUpperOuter: Pt[];
  mouthLowerOuter: Pt[];
  mouthParting: Pt[];
  faceOval: Pt[];
  jawContour: Pt[];
  leftCheekbone: Pt[];
  rightCheekbone: Pt[];
  leftEar: Pt[];
  rightEar: Pt[];
  hairline: Pt[];
  chin: Pt;
  eyeCenterY: number;
}

export interface HatchStroke {
  pts: Pt[];
  tier: 1 | 2 | 3; // 1 = medio tono, 2 = sombra, 3 = acento profundo (paso 9)
  zone: ZoneName;
  weight: number;
  alpha: number;
}

export interface AccentEdge {
  pts: Pt[];
  zone: ZoneName;
}

export interface BaseImageData {
  aw: number;
  ah: number;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  rgba: Uint8ClampedArray;
  lumRaw: Float32Array;
}

export interface PortraitImageAnalysis {
  aw: number;
  ah: number;
  scaleX: number;
  scaleY: number;
  hasHair: boolean;
  usedMulticlass: boolean;
  zoneConfidence: { hair: number; neck: number; shoulders: number };
  mask: Uint8Array;
  faceMask: Uint8Array;
  zoneMap: Uint8Array;
  valueBand: Uint8Array; // 0 = luz, 1 = medio tono, 2 = sombra
  lumSmooth: Float32Array;
  skullContour: Pt[];
  hairOuterContour: Pt[];
  neckLeftContour: Pt[];
  neckRightContour: Pt[];
  shoulderLeftContour: Pt[];
  shoulderRightContour: Pt[];
  hairLocks: Pt[][];
  valueMidContours: [Pt, Pt][];
  valueShadowContours: [Pt, Pt][];
  hatches: HatchStroke[];
  accentEdges: AccentEdge[];
}

export interface PortraitModel {
  width: number;
  height: number;
  pose: Pose;
  basePose: Pose | null;
  features: FeatureGeometry;
  analysis: PortraitImageAnalysis;
  silhouette: SilhouetteSettings;
  pencil: PencilStyle;
  neuralSketch?: NeuralSketchMap | null;
}

const IDX_R_BROW = [70, 63, 105, 66, 107];
const IDX_L_BROW = [336, 296, 334, 293, 300];
const IDX_R_EYE_UP = [33, 246, 161, 160, 159, 158, 157, 173, 133];
const IDX_R_EYE_LO = [33, 7, 163, 144, 145, 153, 154, 155, 133];
const IDX_L_EYE_UP = [362, 398, 384, 385, 386, 387, 388, 466, 263];
const IDX_L_EYE_LO = [362, 382, 381, 380, 374, 373, 390, 249, 263];
const IDX_NOSE_BRIDGE = [168, 6, 197, 195, 5, 4];
const IDX_NOSE_BASE = [129, 98, 97, 2, 326, 327, 358];
const IDX_NOSE_R_WING = [49, 129, 98];
const IDX_NOSE_L_WING = [279, 358, 327];
const IDX_MOUTH_UP = [61, 185, 40, 39, 37, 0, 267, 269, 270, 409, 291];
const IDX_MOUTH_LO = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291];
const IDX_MOUTH_MID = [61, 78, 191, 80, 81, 82, 13, 312, 311, 310, 415, 308, 291];
const IDX_FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288,
  397, 365, 379, 378, 400, 377, 152, 148, 176, 149, 150, 136,
  172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
];
const IDX_JAW = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152, 377, 400, 378, 379, 365, 397, 288, 361, 323, 454];
const IDX_HAIRLINE = [127, 162, 21, 54, 103, 67, 109, 10, 338, 297, 332, 284, 251, 389, 356];
const IDX_R_CHEEK = [116, 123, 147, 213, 192];
const IDX_L_CHEEK = [345, 352, 376, 433, 416];

function clamp(v: number, a: number, b: number) { return Math.max(a, Math.min(b, v)); }

function zoneCodeToName(code: number): ZoneName {
  if (code === ZONE_HAIR) return 'hair';
  if (code === ZONE_EAR) return 'ear';
  if (code === ZONE_NECK) return 'neck';
  if (code === ZONE_CLOTHES) return 'clothes';
  return 'face';
}

export function isZoneAllowed(zone: ZoneName, sil: SilhouetteSettings): boolean {
  if (zone === 'hair') return sil.showHair;
  if (zone === 'ear') return sil.showEars;
  if (zone === 'neck') return sil.showNeck;
  if (zone === 'clothes') return sil.showShoulders;
  return true;
}

export function buildEffectiveMask(a: PortraitImageAnalysis, sil: SilhouetteSettings): Uint8Array {
  const n = a.aw * a.ah;
  const out = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    if (!a.mask[i]) continue;
    const z = a.zoneMap[i];
    if (z === ZONE_FACE) out[i] = 1;
    else if (z === ZONE_HAIR && sil.showHair) out[i] = 1;
    else if (z === ZONE_EAR && sil.showEars) out[i] = 1;
    else if (z === ZONE_NECK && sil.showNeck) out[i] = 1;
    else if (z === ZONE_CLOTHES && sil.showShoulders) out[i] = 1;
  }
  return out;
}

function smoothPolyline(pts: Pt[], passes = 1, closed = false): Pt[] {
  if (pts.length < 3) return pts;
  let cur = pts;
  for (let p = 0; p < passes; p++) {
    const next: Pt[] = new Array(cur.length);
    for (let i = 0; i < cur.length; i++) {
      if (!closed && (i === 0 || i === cur.length - 1)) {
        next[i] = cur[i];
        continue;
      }
      const prev = cur[(i - 1 + cur.length) % cur.length];
      const self = cur[i];
      const fwd = cur[(i + 1) % cur.length];
      next[i] = [
        prev[0] * 0.25 + self[0] * 0.5 + fwd[0] * 0.25,
        prev[1] * 0.25 + self[1] * 0.5 + fwd[1] * 0.25,
      ];
    }
    cur = next;
  }
  return cur;
}

function projectPoint3D(pose: Pose, v: [number, number, number]): Pt {
  const R = rotationFromAngles(pose.yaw, pose.pitch, pose.roll);
  const q = apply(R, v);
  return [pose.cx + pose.scale * q[0], pose.cy - pose.scale * q[1]];
}

function buildEarContour(pose: Pose, sx: -1 | 1): Pt[] {
  const pts: Pt[] = [];
  const u = UNIT;
  const d = SIDE_D;
  for (let i = 0; i <= 18; i++) {
    const t = -Math.PI * 0.65 + (Math.PI * 1.3 * i) / 18;
    const yy = -0.45 * u + 0.48 * u * Math.sin(t);
    const zz = -0.22 + 0.17 * Math.cos(t) * (Math.sin(t) > 0 ? 1 : 0.78);
    pts.push(projectPoint3D(pose, [sx * (d + 0.04), yy, zz]));
  }
  return pts;
}

export function buildFeatureGeometry(
  width: number,
  height: number,
  pose: Pose,
  basePose: Pose | null,
  rawLandmarks: { x: number; y: number; z: number }[] | null
): FeatureGeometry {
  const leftEar = buildEarContour(pose, 1);
  const rightEar = buildEarContour(pose, -1);

  if (rawLandmarks && rawLandmarks.length >= 468 && basePose) {
    const baseScale = Math.max(1, basePose.scale);
    const sRatio = pose.scale / baseScale;
    const jawRatio = pose.jaw / Math.max(0.5, basePose.jaw);

    // Rotación 3D relativa exacta entre basePose y pose actual (yaw, pitch, roll)
    const Rbase = rotationFromAngles(basePose.yaw, basePose.pitch, basePose.roll);
    const RbaseInv = transpose(Rbase);
    const Rcur = rotationFromAngles(pose.yaw, pose.pitch, pose.roll);
    // Referencia de profundidad cerca de los planos laterales (sienes/orejas: z ≈ 0 en marco Loomis)
    const zRef = (rawLandmarks[234].z + rawLandmarks[454].z) * 0.5;

    const drift =
      Math.hypot(pose.cx - basePose.cx, pose.cy - basePose.cy) / baseScale +
      Math.abs(sRatio - 1) +
      Math.abs(jawRatio - 1) * 0.85 +
      Math.abs(pose.yaw - basePose.yaw) / 45 +
      Math.abs(pose.pitch - basePose.pitch) / 45 +
      Math.abs(pose.roll - basePose.roll) / 45;

    const mapPt = (idx: number): Pt => {
      const p = rawLandmarks[idx];
      // Coordenadas 3D en el marco cámara centrado en basePose (X der, Y arriba, Z hacia observador)
      const vWorld: [number, number, number] = [
        (p.x * width - basePose.cx) / baseScale,
        -(p.y * height - basePose.cy) / baseScale,
        -((p.z - zRef) * width) / baseScale,
      ];
      // Transformar al marco local de la cabeza de basePose
      const vLocal = apply(RbaseInv, vWorld);
      // Aplicar ajuste de mandíbula en el espacio local de la cabeza (por debajo de la nariz)
      const noseCut = -UNIT * 0.65;
      if (vLocal[1] < noseCut) {
        vLocal[1] = noseCut + (vLocal[1] - noseCut) * jawRatio;
      }
      // Rotar con la pose actual y reproyectar
      const q = apply(Rcur, vLocal);
      return [pose.cx + pose.scale * q[0], pose.cy - pose.scale * q[1]];
    };

    const pick = (idxs: number[], smooth = 0): Pt[] => {
      const arr = idxs.map(mapPt);
      return smooth > 0 ? smoothPolyline(arr, smooth) : arr;
    };

    const rEyeUp = pick(IDX_R_EYE_UP, 1);
    const rEyeLo = pick(IDX_R_EYE_LO, 1);
    const lEyeUp = pick(IDX_L_EYE_UP, 1);
    const lEyeLo = pick(IDX_L_EYE_LO, 1);

    const avgEye = (up: Pt[], lo: Pt[], irisIdx: number): { x: number; y: number; r: number } => {
      const eyeW = Math.hypot(up[up.length - 1][0] - up[0][0], up[up.length - 1][1] - up[0][1]);
      if (rawLandmarks.length > irisIdx) {
        const c = mapPt(irisIdx);
        return { x: c[0], y: c[1], r: Math.max(2, eyeW * 0.24) };
      }
      const midUp = up[Math.floor(up.length / 2)];
      const midLo = lo[Math.floor(lo.length / 2)];
      return {
        x: (midUp[0] + midLo[0]) * 0.5,
        y: (midUp[1] + midLo[1]) * 0.5,
        r: Math.max(2, eyeW * 0.23),
      };
    };

    const rightIris = avgEye(rEyeUp, rEyeLo, 468);
    const leftIris = avgEye(lEyeUp, lEyeLo, 473);

    const rNosA = mapPt(98);
    const rNosB = mapPt(97);
    const lNosA = mapPt(327);
    const lNosB = mapPt(326);

    return {
      hasLandmarks: true,
      alignmentDrift: drift,
      rightBrow: pick(IDX_R_BROW, 1),
      leftBrow: pick(IDX_L_BROW, 1),
      rightEyeUpper: rEyeUp,
      rightEyeLower: rEyeLo,
      leftEyeUpper: lEyeUp,
      leftEyeLower: lEyeLo,
      rightIris,
      leftIris,
      noseBridge: pick(IDX_NOSE_BRIDGE, 1),
      noseBase: pick(IDX_NOSE_BASE, 1),
      noseRightWing: pick(IDX_NOSE_R_WING, 1),
      noseLeftWing: pick(IDX_NOSE_L_WING, 1),
      rightNostril: [(rNosA[0] + rNosB[0]) * 0.5, (rNosA[1] + rNosB[1]) * 0.5],
      leftNostril: [(lNosA[0] + lNosB[0]) * 0.5, (lNosA[1] + lNosB[1]) * 0.5],
      mouthUpperOuter: pick(IDX_MOUTH_UP, 1),
      mouthLowerOuter: pick(IDX_MOUTH_LO, 1),
      mouthParting: pick(IDX_MOUTH_MID, 1),
      faceOval: pick(IDX_FACE_OVAL, 1),
      jawContour: pick(IDX_JAW, 1),
      rightCheekbone: pick(IDX_R_CHEEK, 1),
      leftCheekbone: pick(IDX_L_CHEEK, 1),
      leftEar,
      rightEar,
      hairline: pick(IDX_HAIRLINE, 1),
      chin: mapPt(152),
      eyeCenterY: (rightIris.y + leftIris.y) * 0.5,
    };
  }

  // Modo manual sin detección facial
  const u = UNIT;
  const chinY = -(1 + pose.jaw) * u;
  const eyeY = -0.28 * u;
  const mouthY = -u - 0.34 * pose.jaw * u;
  const makeArc = (pts3: [number, number, number][]) => pts3.map((v) => projectPoint3D(pose, v));

  const rightBrow = makeArc([[-0.52, 0.04, 0.85], [-0.34, 0.09, 0.94], [-0.14, 0.03, 0.98]]);
  const leftBrow = makeArc([[0.14, 0.03, 0.98], [0.34, 0.09, 0.94], [0.52, 0.04, 0.85]]);
  const rightEyeUpper = makeArc([[-0.47, eyeY, 0.84], [-0.34, eyeY + 0.055, 0.91], [-0.20, eyeY, 0.94]]);
  const rightEyeLower = makeArc([[-0.47, eyeY, 0.84], [-0.34, eyeY - 0.04, 0.91], [-0.20, eyeY, 0.94]]);
  const leftEyeUpper = makeArc([[0.20, eyeY, 0.94], [0.34, eyeY + 0.055, 0.91], [0.47, eyeY, 0.84]]);
  const leftEyeLower = makeArc([[0.20, eyeY, 0.94], [0.34, eyeY - 0.04, 0.91], [0.47, eyeY, 0.84]]);

  const rEyeC = projectPoint3D(pose, [-0.34, eyeY, 0.91]);
  const lEyeC = projectPoint3D(pose, [0.34, eyeY, 0.91]);
  const eyeR = Math.max(2, pose.scale * 0.06);

  const noseBridge = makeArc([[0, -0.05 * u, 0.99], [0, -0.55 * u, 1.03], [0, -0.92 * u, 1.08]]);
  const noseBase = makeArc([[-0.19, -0.98 * u, 0.93], [-0.09, -1.03 * u, 0.98], [0, -1.05 * u, 1.02], [0.09, -1.03 * u, 0.98], [0.19, -0.98 * u, 0.93]]);

  const mouthUpperOuter = makeArc([[-0.27, mouthY, 0.86], [-0.1, mouthY + 0.06, 0.93], [0, mouthY + 0.04, 0.94], [0.1, mouthY + 0.06, 0.93], [0.27, mouthY, 0.86]]);
  const mouthLowerOuter = makeArc([[-0.27, mouthY, 0.86], [-0.11, mouthY - 0.08, 0.92], [0, mouthY - 0.09, 0.93], [0.11, mouthY - 0.08, 0.92], [0.27, mouthY, 0.86]]);
  const mouthParting = makeArc([[-0.27, mouthY, 0.86], [0, mouthY - 0.005, 0.94], [0.27, mouthY, 0.86]]);

  const jawContour = makeArc([
    [-SIDE_D, -0.65 * u, -0.22],
    [-0.64, -u - 0.48 * pose.jaw * u, -0.15],
    [-0.3, chinY, 0.79],
    [0, chinY - 0.04, 0.85],
    [0.3, chinY, 0.79],
    [0.64, -u - 0.48 * pose.jaw * u, -0.15],
    [SIDE_D, -0.65 * u, -0.22],
  ]);
  const hairline = makeArc([
    [-SIDE_D, u * 0.6, 0.2],
    [-0.5, u * 0.95, 0.52],
    [0, u, Math.sqrt(1 - u * u)],
    [0.5, u * 0.95, 0.52],
    [SIDE_D, u * 0.6, 0.2],
  ]);

  return {
    hasLandmarks: false,
    alignmentDrift: 1,
    rightBrow,
    leftBrow,
    rightEyeUpper,
    rightEyeLower,
    leftEyeUpper,
    leftEyeLower,
    rightIris: { x: rEyeC[0], y: rEyeC[1], r: eyeR },
    leftIris: { x: lEyeC[0], y: lEyeC[1], r: eyeR },
    noseBridge,
    noseBase,
    noseRightWing: makeArc([[-0.20, -0.88 * u, 0.91], [-0.19, -0.98 * u, 0.93]]),
    noseLeftWing: makeArc([[0.20, -0.88 * u, 0.91], [0.19, -0.98 * u, 0.93]]),
    rightNostril: projectPoint3D(pose, [-0.10, -1.01 * u, 0.96]),
    leftNostril: projectPoint3D(pose, [0.10, -1.01 * u, 0.96]),
    mouthUpperOuter,
    mouthLowerOuter,
    mouthParting,
    faceOval: [...hairline, ...jawContour.slice().reverse()],
    jawContour,
    rightCheekbone: makeArc([[-0.56, -0.45 * u, 0.58], [-0.46, -0.85 * u, 0.62]]),
    leftCheekbone: makeArc([[0.56, -0.45 * u, 0.58], [0.46, -0.85 * u, 0.62]]),
    leftEar,
    rightEar,
    hairline,
    chin: projectPoint3D(pose, [0, chinY, 0.85]),
    eyeCenterY: (rEyeC[1] + lEyeC[1]) * 0.5,
  };
}

export function boxBlurFloat(src: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    let sum = 0, cnt = 0;
    for (let x = 0; x <= Math.min(w - 1, radius); x++) { sum += src[y * w + x]; cnt++; }
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = sum / cnt;
      const add = x + radius + 1, rem = x - radius;
      if (add < w) { sum += src[y * w + add]; cnt++; }
      if (rem >= 0) { sum -= src[y * w + rem]; cnt--; }
    }
  }
  for (let x = 0; x < w; x++) {
    let sum = 0, cnt = 0;
    for (let y = 0; y <= Math.min(h - 1, radius); y++) { sum += tmp[y * w + x]; cnt++; }
    for (let y = 0; y < h; y++) {
      out[y * w + x] = sum / cnt;
      const add = y + radius + 1, rem = y - radius;
      if (add < h) { sum += tmp[add * w + x]; cnt++; }
      if (rem >= 0) { sum -= tmp[rem * w + x]; cnt--; }
    }
  }
  return out;
}

function morphSmoothMask(mask: Uint8Array, w: number, h: number, thresholdCount: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      let c = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const row = (y + dy) * w;
        for (let dx = -1; dx <= 1; dx++) c += mask[row + x + dx];
      }
      out[y * w + x] = c >= thresholdCount ? 1 : 0;
    }
  }
  return out;
}

function rasterizePolygonMask(pts: Pt[], aw: number, ah: number, scaleX: number, scaleY: number): Uint8Array {
  const c = document.createElement('canvas');
  c.width = aw;
  c.height = ah;
  try {
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('No se pudo reservar el lienzo 2D para la máscara facial');
    ctx.fillStyle = '#ffffff';
    if (pts.length >= 3) {
      ctx.beginPath();
      ctx.moveTo(pts[0][0] / scaleX, pts[0][1] / scaleY);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0] / scaleX, pts[i][1] / scaleY);
      ctx.closePath();
      ctx.fill();
    }
    const d = ctx.getImageData(0, 0, aw, ah).data;
    const out = new Uint8Array(aw * ah);
    for (let i = 0; i < aw * ah; i++) out[i] = d[i * 4] > 128 ? 1 : 0;
    return out;
  } finally {
    c.width = 0;
    c.height = 0;
  }
}

export function extractMarchingContours(
  field: Uint8Array,
  mask: Uint8Array,
  w: number,
  h: number,
  minBand: number,
  scaleX: number,
  scaleY: number,
  step = 2
): [Pt, Pt][] {
  const segs: [Pt, Pt][] = [];
  const inside = (x: number, y: number) => mask[y * w + x] === 1 && field[y * w + x] >= minBand;
  for (let y = 1; y < h - step - 1; y += step) {
    for (let x = 1; x < w - step - 1; x += step) {
      const tl = inside(x, y) ? 1 : 0;
      const tr = inside(x + step, y) ? 1 : 0;
      const br = inside(x + step, y + step) ? 1 : 0;
      const bl = inside(x, y + step) ? 1 : 0;
      const code = (tl << 3) | (tr << 2) | (br << 1) | bl;
      if (code === 0 || code === 15) continue;

      const top: Pt = [(x + step * 0.5) * scaleX, y * scaleY];
      const right: Pt = [(x + step) * scaleX, (y + step * 0.5) * scaleY];
      const bottom: Pt = [(x + step * 0.5) * scaleX, (y + step) * scaleY];
      const left: Pt = [x * scaleX, (y + step * 0.5) * scaleY];

      switch (code) {
        case 1: case 14: segs.push([left, bottom]); break;
        case 2: case 13: segs.push([bottom, right]); break;
        case 3: case 12: segs.push([left, right]); break;
        case 4: case 11: segs.push([top, right]); break;
        case 5: segs.push([left, top], [bottom, right]); break;
        case 6: case 9: segs.push([top, bottom]); break;
        case 7: case 8: segs.push([left, top]); break;
        case 10: segs.push([top, right], [left, bottom]); break;
      }
    }
  }
  return segs;
}

// Fase 1 (independiente de la pose): reescalado compacto y luminancia cruda
export function extractBaseImageData(photo: HTMLCanvasElement): BaseImageData {
  const maxDim = 280;
  const k = Math.min(1, maxDim / Math.max(photo.width, photo.height));
  const aw = Math.max(64, Math.round(photo.width * k));
  const ah = Math.max(64, Math.round(photo.height * k));
  const scaleX = photo.width / aw;
  const scaleY = photo.height / ah;

  const off = document.createElement('canvas');
  off.width = aw;
  off.height = ah;
  try {
    const octx = off.getContext('2d', { willReadFrequently: true });
    if (!octx) throw new Error('No se pudo crear el contexto 2D para analizar la foto');
    octx.drawImage(photo, 0, 0, aw, ah);
    const rgba = octx.getImageData(0, 0, aw, ah).data;
    const lumRaw = new Float32Array(aw * ah);
    for (let i = 0; i < aw * ah; i++) {
      lumRaw[i] = (0.299 * rgba[i * 4] + 0.587 * rgba[i * 4 + 1] + 0.114 * rgba[i * 4 + 2]) / 255;
    }
    return { aw, ah, width: photo.width, height: photo.height, scaleX, scaleY, rgba, lumRaw };
  } finally {
    off.width = 0;
    off.height = 0;
  }
}

// Fase 2 (dependiente de todos los parámetros geométricos y de silueta)
export function analyzePortraitFromBase(
  base: BaseImageData,
  pose: Pose,
  features: FeatureGeometry,
  sil: SilhouetteSettings,
  multiclass?: MulticlassSegmentation | null
): PortraitImageAnalysis {
  const { aw, ah, scaleX, scaleY, rgba: imgData, lumRaw } = base;

  const cx = pose.cx / scaleX;
  const cy = pose.cy / scaleY;
  const sc = pose.scale / scaleX;
  const chinX = features.chin[0] / scaleX;
  const chinY = features.chin[1] / scaleY;

  // Vectores locales orientados según el ladeo (roll) de la cabeza
  const rollRad = (-pose.roll * Math.PI) / 180;
  const rightX = Math.cos(rollRad);
  const rightY = Math.sin(rollRad);
  const downX = -Math.sin(rollRad);
  const downY = Math.cos(rollRad);

  const faceMask = rasterizePolygonMask(features.faceOval, aw, ah, scaleX, scaleY);
  const leftEarMask = rasterizePolygonMask(features.leftEar, aw, ah, scaleX, scaleY);
  const rightEarMask = rasterizePolygonMask(features.rightEar, aw, ah, scaleX, scaleY);

  // Coordenada del mentón en el marco orientado de la cabeza
  const chinAlongDown = ((chinX - cx) * downX + (chinY - cy) * downY) / Math.max(1, sc);

  // Conservar solo la componente conectada a la cabeza (evita incorporar fondo u otras personas)
  const keepHeadComponent = (srcMask: Uint8Array): Uint8Array => {
    const connected = new Uint8Array(aw * ah);
    const seedX = clamp(Math.round(cx), 1, aw - 2);
    const seedY = clamp(Math.round(cy), 1, ah - 2);
    const queue = new Int32Array(aw * ah);
    let qh = 0, qt = 0;
    connected[seedY * aw + seedX] = 1;
    queue[qt++] = seedY * aw + seedX;
    while (qh < qt) {
      const cur = queue[qh++];
      const x = cur % aw;
      const nbrs = [cur - 1, cur + 1, cur - aw, cur + aw];
      for (const n of nbrs) {
        if (n < 0 || n >= aw * ah || connected[n] || !srcMask[n]) continue;
        const nx = n % aw;
        if (Math.abs(nx - x) > 1) continue;
        connected[n] = 1;
        queue[qt++] = n;
      }
    }
    return connected;
  };

  let mask: Uint8Array = new Uint8Array(aw * ah);
  const zoneMap = new Uint8Array(aw * ah);
  let usedMulticlass = false;
  let rawSegCats: Uint8Array | null = null;
  let rawHairPixels = 0;
  let rawFacePixels = 0;

  // 1A. Segmentación semántica real con MediaPipe Selfie Multiclass (6 clases)
  if (multiclass && multiclass.width > 0 && multiclass.height > 0) {
    const mw = multiclass.width;
    const mh = multiclass.height;
    const cats = multiclass.categories;
    const segCats = new Uint8Array(aw * ah);
    let headChecks = 0;
    let headHits = 0;

    for (let y = 0; y < ah; y++) {
      const my = Math.min(mh - 1, Math.floor(((y + 0.5) * mh) / ah));
      const mRow = my * mw;
      const row = y * aw;
      for (let x = 0; x < aw; x++) {
        const mx = Math.min(mw - 1, Math.floor(((x + 0.5) * mw) / aw));
        const cat = cats[mRow + mx];
        segCats[row + x] = cat;
        const dx = (x - cx) / Math.max(1, sc);
        const dy = (y - cy) / Math.max(1, sc);
        if (dx * dx + dy * dy < 1.0) {
          headChecks++;
          if (cat !== SEG_BG) headHits++;
        }
      }
    }

    // Validar que el segmentador realmente detectó una persona sobre la cabeza seleccionada
    if (headChecks > 0 && headHits / headChecks > 0.12) {
      usedMulticlass = true;
      rawSegCats = segCats;
      for (let y = 0; y < ah; y++) {
        for (let x = 0; x < aw; x++) {
          const i = y * aw + x;
          const vx = (x - cx) / Math.max(1, sc);
          const vy = (y - cy) / Math.max(1, sc);
          const lx = vx * rightX + vy * rightY;
          const ly = vx * downX + vy * downY;
          // Envolvente generosa alrededor del sujeto elegido (evita arrastrar otra persona lejana)
          const inSubjectEnv =
            Math.hypot(lx, ly) < 2.25 ||
            (ly >= -0.4 && Math.abs(lx) < 2.85);
          if (inSubjectEnv) {
            if (segCats[i] === SEG_HAIR) rawHairPixels++;
            if (segCats[i] === SEG_FACE_SKIN || faceMask[i]) rawFacePixels++;
          }
          if (faceMask[i] || leftEarMask[i] || rightEarMask[i] || (inSubjectEnv && segCats[i] !== SEG_BG)) {
            mask[i] = 1;
          }
        }
      }

      mask = morphSmoothMask(mask, aw, ah, 5);
      mask = keepHeadComponent(mask);

      // Respetar ajustes manuales de borde (expand y threshold)
      const totalMorph = Math.round(sil.expand * 8 - sil.threshold * 4);
      const morphSteps = Math.min(6, Math.abs(totalMorph));
      for (let m = 0; m < morphSteps; m++) {
        mask = morphSmoothMask(mask, aw, ah, totalMorph > 0 ? 2 : 8);
      }
      mask = keepHeadComponent(mask);

      // Clasificación semántica de zonas directamente desde las 6 clases de MediaPipe
      for (let y = 0; y < ah; y++) {
        for (let x = 0; x < aw; x++) {
          const i = y * aw + x;
          if (!mask[i]) continue;
          const cat = segCats[i];
          const vx = (x - cx) / Math.max(1, sc);
          const vy = (y - cy) / Math.max(1, sc);
          const lx = vx * rightX + vy * rightY;
          const ly = vx * downX + vy * downY;

          if (faceMask[i]) {
            zoneMap[i] = cat === SEG_HAIR && ly < -0.15 ? ZONE_HAIR : ZONE_FACE;
          } else if ((leftEarMask[i] || rightEarMask[i]) && cat !== SEG_HAIR) {
            zoneMap[i] = ZONE_EAR;
          } else if (cat === SEG_HAIR) {
            zoneMap[i] = ZONE_HAIR;
          } else if (cat === SEG_CLOTHES) {
            zoneMap[i] = ZONE_CLOTHES;
          } else if (cat === SEG_FACE_SKIN) {
            zoneMap[i] = ly > chinAlongDown + 0.08 ? ZONE_NECK : ZONE_FACE;
          } else if (cat === SEG_BODY_SKIN) {
            zoneMap[i] = ly > chinAlongDown + 0.68 && Math.abs(lx) > 0.72 ? ZONE_CLOTHES : ZONE_NECK;
          } else {
            // SEG_OTHERS (gafas, gorro, accesorios) o borde dilatado
            if (ly > chinAlongDown + 0.52) zoneMap[i] = ZONE_CLOTHES;
            else if (ly > chinAlongDown - 0.05 && Math.abs(lx) < 0.62) zoneMap[i] = ZONE_NECK;
            else if (Math.hypot(lx, ly) < 1.05 && ly > -0.2) zoneMap[i] = ZONE_FACE;
            else zoneMap[i] = ZONE_HAIR;
          }
        }
      }
    }
  }

  // 1B. Respaldo heurístico local (si no hay segmentación multiclasificación o no hay sujeto humano)
  if (!usedMulticlass) {
    const topSamples: [number, number, number][] = [];
    const leftSamples: [number, number, number][] = [];
    const rightSamples: [number, number, number][] = [];
    const margin = Math.max(4, Math.round(Math.min(aw, ah) * 0.05));

    for (let x = 0; x < aw; x += 3) {
      for (let y = 0; y < margin; y += 2) {
        const i = (y * aw + x) * 4;
        topSamples.push([imgData[i], imgData[i + 1], imgData[i + 2]]);
      }
    }
    const sideMaxY = Math.min(ah, Math.round(chinY + sc * 0.35));
    for (let y = margin; y < sideMaxY; y += 3) {
      for (const lx of [2, Math.min(aw - 1, margin)]) {
        const i = (y * aw + lx) * 4;
        leftSamples.push([imgData[i], imgData[i + 1], imgData[i + 2]]);
      }
      for (const rx of [Math.max(0, aw - margin), aw - 3]) {
        const i = (y * aw + rx) * 4;
        rightSamples.push([imgData[i], imgData[i + 1], imgData[i + 2]]);
      }
    }

    const medianRGB = (arr: [number, number, number][]): [number, number, number] => {
      if (!arr.length) return [240, 240, 240];
      const rs = arr.map((a) => a[0]).sort((a, b) => a - b);
      const gs = arr.map((a) => a[1]).sort((a, b) => a - b);
      const bs = arr.map((a) => a[2]).sort((a, b) => a - b);
      const m = Math.floor(arr.length / 2);
      return [rs[m], gs[m], bs[m]];
    };

    const allBg = [...topSamples, ...leftSamples, ...rightSamples];
    const bgGlobal = medianRGB(allBg);
    const bgTop = topSamples.length ? medianRGB(topSamples) : bgGlobal;
    const bgLeft = leftSamples.length ? medianRGB(leftSamples) : bgGlobal;
    const bgRight = rightSamples.length ? medianRGB(rightSamples) : bgGlobal;

    let bgSpread = 0;
    for (const s of allBg) {
      bgSpread += Math.hypot(s[0] - bgGlobal[0], s[1] - bgGlobal[1], s[2] - bgGlobal[2]);
    }
    bgSpread = allBg.length ? bgSpread / allBg.length : 18;

    const baseDistThresh = clamp(24 + bgSpread * 0.85 + sil.threshold * 110, 12, 130);

    for (let y = 0; y < ah; y++) {
      for (let x = 0; x < aw; x++) {
        const i = y * aw + x;
        const vx = (x - cx) / Math.max(1, sc);
        const vy = (y - cy) / Math.max(1, sc);
        const lx = vx * rightX + vy * rightY;
        const ly = vx * downX + vy * downY;
        const rHead = Math.hypot(lx, ly);

        if (
          faceMask[i] ||
          leftEarMask[i] ||
          rightEarMask[i] ||
          rHead < 0.90 ||
          (Math.abs(lx) < 0.48 && ly >= 0 && ly <= chinAlongDown + 0.06)
        ) {
          mask[i] = 1;
          continue;
        }

        const inHairEnv = (lx * lx) / (1.85 * 1.85) + ((ly + 0.1) * (ly + 0.1)) / (1.85 * 1.85) < 1;
        const inNeckEnv = ly > chinAlongDown - 0.25 && ly <= chinAlongDown + 0.85 && Math.abs(lx) < 0.72;
        const inShoulderEnv = ly > chinAlongDown + 0.35 && Math.abs(lx) < 2.4;

        if (!inHairEnv && !inNeckEnv && !inShoulderEnv) continue;

        const idx = i * 4;
        const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
        const sideProto = x < aw * 0.5 ? bgLeft : bgRight;
        const dGlobal = Math.hypot(r - bgGlobal[0], g - bgGlobal[1], b - bgGlobal[2]);
        const dTop = Math.hypot(r - bgTop[0], g - bgTop[1], b - bgTop[2]);
        const dSide = Math.hypot(r - sideProto[0], g - sideProto[1], b - sideProto[2]);
        const minDist = Math.min(dGlobal, dTop, dSide);

        const spatialBonus = inNeckEnv ? 12 : inHairEnv ? Math.max(0, (1.55 - rHead) * 18) : 4;
        if (minDist + spatialBonus > baseDistThresh) {
          mask[i] = 1;
        }
      }
    }

    mask = morphSmoothMask(mask, aw, ah, 5);
    mask = morphSmoothMask(mask, aw, ah, 5);
    mask = keepHeadComponent(mask);

    const maxHoleWidth = Math.round(sc * 1.15);
    for (let y = clamp(Math.round(chinY), 1, ah - 2); y < ah - 1; y++) {
      const row = y * aw;
      let x = 1;
      while (x < aw - 1) {
        if (!mask[row + x]) { x++; continue; }
        while (x < aw - 1 && mask[row + x]) x++;
        const gapStart = x;
        while (x < aw - 1 && !mask[row + x]) x++;
        const gapEnd = x;
        if (gapEnd < aw - 1 && mask[row + gapEnd] && gapEnd - gapStart <= maxHoleWidth) {
          for (let gx = gapStart; gx < gapEnd; gx++) mask[row + gx] = 1;
        }
      }
    }

    const morphSteps = Math.round(Math.abs(sil.expand) * 8);
    for (let m = 0; m < morphSteps; m++) {
      mask = morphSmoothMask(mask, aw, ah, sil.expand > 0 ? 2 : 8);
    }
    mask = keepHeadComponent(mask);

    for (let y = 0; y < ah; y++) {
      for (let x = 0; x < aw; x++) {
        const i = y * aw + x;
        if (!mask[i]) continue;
        if (faceMask[i]) {
          zoneMap[i] = ZONE_FACE;
          continue;
        }
        if (leftEarMask[i] || rightEarMask[i]) {
          zoneMap[i] = ZONE_EAR;
          continue;
        }
        const vx = (x - cx) / Math.max(1, sc);
        const vy = (y - cy) / Math.max(1, sc);
        const lx = vx * rightX + vy * rightY;
        const ly = vx * downX + vy * downY;
        if (ly > chinAlongDown + 0.52) {
          zoneMap[i] = ZONE_CLOTHES;
        } else if (ly > chinAlongDown - 0.05 && Math.abs(lx) < 0.62) {
          zoneMap[i] = ZONE_NECK;
        } else {
          zoneMap[i] = ZONE_HAIR;
        }
      }
    }
  }

  // 4. Contorno del cráneo (separado del volumen del cabello) + confianza de cabello
  const skullRaw: Pt[] = [];
  for (let i = 0; i <= 48; i++) {
    const localDeg = 175 + (190 * i) / 48;
    const rad = (localDeg * Math.PI) / 180 + rollRad;
    skullRaw.push([
      (cx + Math.cos(rad) * sc * 0.99) * scaleX,
      (cy + Math.sin(rad) * sc * 0.99) * scaleY,
    ]);
  }
  const skullContour = smoothPolyline(skullRaw, 2);

  // M-R5: evaluar evidencia de cabello estrictamente sobre las categorías originales de MediaPipe
  // (antes de dilataciones de borde o asignaciones heurísticas de SEG_OTHERS).
  let hairHits = 0, hairChecks = 0;
  for (let a = -155; a <= -25; a += 5) {
    const rad = (a * Math.PI) / 180 + rollRad;
    const sx = Math.round(cx + Math.cos(rad) * sc * 1.08);
    const sy = Math.round(cy + Math.sin(rad) * sc * 1.08);
    if (sx >= 0 && sx < aw && sy >= 0 && sy < ah) {
      hairChecks++;
      if (usedMulticlass && rawSegCats ? rawSegCats[sy * aw + sx] === SEG_HAIR : mask[sy * aw + sx]) hairHits++;
    }
  }
  const hairConfidence = hairChecks > 0 ? hairHits / hairChecks : 0;
  const totalPx = aw * ah;
  const hairFaceRatio = rawFacePixels > 0 ? rawHairPixels / rawFacePixels : 0;
  const hasHair = usedMulticlass
    ? rawHairPixels >= Math.max(24, Math.round(totalPx * 0.0025)) && (hairConfidence > 0.12 || hairFaceRatio > 0.08)
    : hairConfidence > 0.22;

  // Contorno exterior de cabello orientado por roll (solo si hay cabello real)
  const hairOuterRaw: Pt[] = [];
  if (hasHair) {
    for (let i = 0; i <= 72; i++) {
      const localDeg = 158 + (224 * i) / 72;
      const rad = (localDeg * Math.PI) / 180 + rollRad;
      const cos = Math.cos(rad), sin = Math.sin(rad);
      const isLowerSide = localDeg < 195 || localDeg > 345;
      const maxR = isLowerSide ? sc * 1.55 : sc * 1.82;
      let bestR = usedMulticlass ? sc * 0.72 : sc * 0.98;
      const startR = usedMulticlass ? sc * 0.58 : sc * 0.90;
      for (let r = startR; r <= maxR; r += 1.5) {
        const px = Math.round(cx + cos * r);
        const py = Math.round(cy + sin * r);
        if (px < 1 || px >= aw - 1 || py < 1 || py >= ah - 1) break;
        const inHead = usedMulticlass
          ? (zoneMap[py * aw + px] === ZONE_HAIR || zoneMap[py * aw + px] === ZONE_FACE)
          : Boolean(mask[py * aw + px]);
        if (inHead) bestR = r;
        else if (r > (usedMulticlass ? sc * 0.78 : sc * 1.06)) break;
      }
      hairOuterRaw.push([(cx + cos * bestR) * scaleX, (cy + sin * bestR) * scaleY]);
    }
  }
  const hairOuterContour = hairOuterRaw.length >= 3 ? smoothPolyline(hairOuterRaw, 4) : [];

  // 5. Contornos de cuello y hombros orientados según la cabeza y con verificación de evidencia real
  const neckStartDist = (chinAlongDown - 0.05) * sc;
  const neckEndDist = (chinAlongDown + 0.62) * sc;
  const maxBodyDist = Math.hypot(aw, ah);

  const neckLeftRaw: Pt[] = [];
  const neckRightRaw: Pt[] = [];
  let neckRowsTotal = 0, neckRowsHit = 0;

  for (let d = neckStartDist; d <= neckEndDist; d += 3) {
    const baseX = cx + downX * d;
    const baseY = cy + downY * d;
    if (baseX < 2 || baseX >= aw - 2 || baseY < 2 || baseY >= ah - 2) continue;
    neckRowsTotal++;
    let foundL: number | null = null;
    let foundR: number | null = null;
    const maxW = sc * 0.68;
    for (let s = -maxW; s < -sc * 0.14; s += 1) {
      const px = Math.round(baseX + rightX * s);
      const py = Math.round(baseY + rightY * s);
      if (px >= 1 && px < aw - 1 && py >= 1 && py < ah - 1 && mask[py * aw + px]) {
        foundL = clamp(s, -sc * 0.52, -sc * 0.24);
        break;
      }
    }
    for (let s = maxW; s > sc * 0.14; s -= 1) {
      const px = Math.round(baseX + rightX * s);
      const py = Math.round(baseY + rightY * s);
      if (px >= 1 && px < aw - 1 && py >= 1 && py < ah - 1 && mask[py * aw + px]) {
        foundR = clamp(s, sc * 0.24, sc * 0.52);
        break;
      }
    }
    if (foundL !== null && foundR !== null) {
      neckRowsHit++;
      neckLeftRaw.push([(baseX + rightX * foundL) * scaleX, (baseY + rightY * foundL) * scaleY]);
      neckRightRaw.push([(baseX + rightX * foundR) * scaleX, (baseY + rightY * foundR) * scaleY]);
    }
  }
  const neckConfidence = neckRowsTotal > 0 ? neckRowsHit / neckRowsTotal : 0;

  const shoulderLeftRaw: Pt[] = [];
  const shoulderRightRaw: Pt[] = [];
  let shoulderRowsTotal = 0, shoulderRowsHit = 0;
  let prevL = -sc * 0.42;
  let prevR = sc * 0.42;

  for (let d = neckEndDist; d <= maxBodyDist; d += 4) {
    const baseX = cx + downX * d;
    const baseY = cy + downY * d;
    if (baseY >= ah - 2 || baseY < 2 || baseX < 2 || baseX >= aw - 2) break;
    shoulderRowsTotal++;
    const maxSpan = Math.min(aw * 0.6, sc * 2.4);
    let foundL: number | null = null;
    let foundR: number | null = null;
    for (let s = -maxSpan; s < 0; s += 1.5) {
      const px = Math.round(baseX + rightX * s);
      const py = Math.round(baseY + rightY * s);
      if (px >= 1 && px < aw - 1 && py >= 1 && py < ah - 1 && mask[py * aw + px]) {
        foundL = s;
        break;
      }
    }
    for (let s = maxSpan; s > 0; s -= 1.5) {
      const px = Math.round(baseX + rightX * s);
      const py = Math.round(baseY + rightY * s);
      if (px >= 1 && px < aw - 1 && py >= 1 && py < ah - 1 && mask[py * aw + px]) {
        foundR = s;
        break;
      }
    }
    if (foundL !== null && foundR !== null && foundR - foundL > sc * 0.45) {
      shoulderRowsHit++;
      const lx = Math.min(prevL + sc * 0.08, Math.max(foundL, prevL - sc * 0.45));
      const rx = Math.max(prevR - sc * 0.08, Math.min(foundR, prevR + sc * 0.45));
      prevL = lx;
      prevR = rx;
      shoulderLeftRaw.push([(baseX + rightX * lx) * scaleX, (baseY + rightY * lx) * scaleY]);
      shoulderRightRaw.push([(baseX + rightX * rx) * scaleX, (baseY + rightY * rx) * scaleY]);
    }
  }
  const shoulderConfidence = shoulderRowsTotal > 0 ? shoulderRowsHit / shoulderRowsTotal : 0;

  const neckLeftContour = neckConfidence > 0.25 && neckLeftRaw.length >= 2 ? smoothPolyline(neckLeftRaw, 4) : [];
  const neckRightContour = neckConfidence > 0.25 && neckRightRaw.length >= 2 ? smoothPolyline(neckRightRaw, 4) : [];
  const shoulderLeftContour = shoulderConfidence > 0.20 && shoulderLeftRaw.length >= 2 ? smoothPolyline(shoulderLeftRaw, 5) : [];
  const shoulderRightContour = shoulderConfidence > 0.20 && shoulderRightRaw.length >= 2 ? smoothPolyline(shoulderRightRaw, 5) : [];

  // 6. Normalización tonal independiente por zona: piel (esfumino suave en rostro/cuello) vs cabello y ropa (más luminosos)
  const maskLums: number[] = [];
  const skinLums: number[] = [];
  const hairLums: number[] = [];
  const clothesLums: number[] = [];

  for (let i = 0; i < aw * ah; i++) {
    if (!mask[i]) continue;
    const l = lumRaw[i];
    maskLums.push(l);
    const z = zoneMap[i];
    if (z === ZONE_FACE || z === ZONE_NECK || z === ZONE_EAR) skinLums.push(l);
    else if (z === ZONE_HAIR) hairLums.push(l);
    else if (z === ZONE_CLOTHES) clothesLums.push(l);
  }
  maskLums.sort((a, b) => a - b);
  skinLums.sort((a, b) => a - b);
  hairLums.sort((a, b) => a - b);
  clothesLums.sort((a, b) => a - b);

  const pct = (arr: number[], q: number, fb: number) =>
    arr.length ? arr[clamp(Math.floor(arr.length * q), 0, arr.length - 1)] : fb;

  const pLow = pct(maskLums, 0.03, 0.05);
  const pHigh = pct(maskLums, 0.97, 0.95);
  const rawSpan = pHigh - pLow;

  // Percentiles propios de piel para rescatar medios tonos suaves (mejillas, nariz, sienes, cuello) conservando ~15-20% de brillos blancos
  const skinLow = skinLums.length >= 20 ? pct(skinLums, 0.04, pLow) : pLow;
  const skinHigh = skinLums.length >= 20 ? pct(skinLums, 0.84, pHigh) : pHigh;
  const skinSpan = skinHigh - skinLow;

  const hairLow = hairLums.length >= 20 ? pct(hairLums, 0.04, pLow) : pLow;
  const hairHigh = hairLums.length >= 20 ? pct(hairLums, 0.96, pHigh) : pHigh;
  const hairSpan = hairHigh - hairLow;

  const clothesLow = clothesLums.length >= 20 ? pct(clothesLums, 0.04, pLow) : pLow;
  const clothesHigh = clothesLums.length >= 20 ? pct(clothesLums, 0.96, pHigh) : pHigh;
  const clothesSpan = clothesHigh - clothesLow;

  const mapZoneLum = (raw: number, lo: number, span: number, outMin: number, outMax: number, gamma = 1): number => {
    // Protección M8: imágenes uniformes (blanca pura, negra o plana) conservan luminancia absoluta
    if (span <= 0.025) return clamp(raw, 0, 1);
    const t = clamp((raw - lo) / Math.max(0.08, span), 0, 1);
    const curved = gamma === 1 ? t : Math.pow(t, gamma);
    const mapped = outMin + curved * (outMax - outMin);
    if (span < 0.11) {
      const blend = (span - 0.025) / 0.085;
      return clamp(raw * (1 - blend) + mapped * blend, 0, 1);
    }
    return clamp(mapped, 0, 1);
  };

  const lumNorm = new Float32Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    const raw = lumRaw[i];
    if (!mask[i]) {
      lumNorm[i] = clamp(raw, 0, 1);
      continue;
    }
    const z = zoneMap[i];
    if (z === ZONE_FACE || z === ZONE_NECK || z === ZONE_EAR) {
      // Piel: [0.20..0.97] — luces más altas quedan en papel blanco (> 0.72), planos laterales y mejillas ganan medios tonos suaves
      lumNorm[i] = mapZoneLum(raw, skinLow, skinSpan, 0.16, 0.90, 0.88);
    } else if (z === ZONE_HAIR) {
      // Cabello: piso elevado [0.24..0.88] para mantener volumen luminoso y mechones legibles sin empastar
      lumNorm[i] = mapZoneLum(raw, hairLow, hairSpan, 0.22, 0.86, 0.86);
    } else if (z === ZONE_CLOTHES) {
      // Ropa: rango aireado [0.36..0.92] para enmarcar el rostro sin competir con él
      lumNorm[i] = mapZoneLum(raw, clothesLow, clothesSpan, 0.32, 0.88, 0.86);
    } else {
      lumNorm[i] = mapZoneLum(raw, pLow, rawSpan, 0.15, 0.96, 1);
    }
  }

  const lumFine = boxBlurFloat(lumNorm, aw, ah, 1);
  const lumBlur = boxBlurFloat(boxBlurFloat(lumNorm, aw, ah, 2), aw, ah, 2);
  // Proteger brillos locales nítidos frente al suavizado (esfumino limpio sin apagar luces)
  const lumSmooth = new Float32Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    lumSmooth[i] = lumFine[i] > 0.82 ? Math.max(lumBlur[i], lumFine[i]) : lumBlur[i];
  }

  // 7. Agrupar en 3 valores (0 = luz, 1 = medio tono, 2 = sombra) con umbrales unificados
  const valueBand = new Uint8Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    if (!mask[i]) { valueBand[i] = 0; continue; }
    const v = lumSmooth[i];
    valueBand[i] = v < SHADOW_CUT ? 2 : v < LIGHT_CUT ? 1 : 0;
  }

  const valueMidContours = extractMarchingContours(valueBand, mask, aw, ah, 1, scaleX, scaleY, 2);
  const valueShadowContours = extractMarchingContours(valueBand, mask, aw, ah, 2, scaleX, scaleY, 2);

  // 8. Gradientes locales para mechones, acentos de bordes y campo de orientación de forma (M9)
  const gmag = new Float32Array(aw * ah);
  const gang = new Float32Array(aw * ah);
  for (let y = 1; y < ah - 1; y++) {
    for (let x = 1; x < aw - 1; x++) {
      const i = y * aw + x;
      if (!mask[i]) continue;
      const gx =
        -lumFine[i - aw - 1] + lumFine[i - aw + 1] -
        2 * lumFine[i - 1] + 2 * lumFine[i + 1] -
        lumFine[i + aw - 1] + lumFine[i + aw + 1];
      const gy =
        -lumFine[i - aw - 1] - 2 * lumFine[i - aw] - lumFine[i - aw + 1] +
        lumFine[i + aw - 1] + 2 * lumFine[i + aw] + lumFine[i + aw + 1];
      gmag[i] = Math.hypot(gx, gy);
      gang[i] = Math.atan2(gy, gx);
    }
  }

  // Campo de orientación local (doble ángulo suavizado) que sigue la forma anatómica + isofotas
  const cos2Field = new Float32Array(aw * ah);
  const sin2Field = new Float32Array(aw * ah);
  for (let y = 1; y < ah - 1; y++) {
    for (let x = 1; x < aw - 1; x++) {
      const i = y * aw + x;
      if (!mask[i]) continue;
      const z = zoneMap[i];
      const vx = (x - cx) / Math.max(1, sc);
      const vy = (y - cy) / Math.max(1, sc);
      const lx = vx * rightX + vy * rightY;
      const ly = vx * downX + vy * downY;

      // Dirección anatómica base por zona (en coordenadas de imagen)
      let priorAng: number;
      if (z === ZONE_FACE) {
        // Sigue la curvatura del óvalo facial, mejillas y mandíbula
        const relY = ly - 0.18;
        const radAng = Math.atan2(relY, lx * 1.15);
        // Tangente que abraza mejillas y mandíbula
        priorAng = radAng + Math.PI * 0.5 + rollRad;
      } else if (z === ZONE_NECK) {
        // Envoltura cilíndrica ligeramente curva alrededor del cuello
        priorAng = rollRad + clamp(lx * 0.45, -0.35, 0.35);
      } else if (z === ZONE_HAIR) {
        // Flujo descendente desde la coronilla alrededor del cráneo
        priorAng = Math.atan2(ly + 0.85, lx) + rollRad;
      } else if (z === ZONE_CLOTHES) {
        // Caída suave siguiendo la pendiente del hombro
        priorAng = rollRad + (lx < 0 ? 0.38 : -0.38);
      } else {
        priorAng = rollRad + Math.PI * 0.5;
      }

      // Combinar con la tangente de la isofota de luminancia cuando hay gradiente claro
      const gWeight = clamp(gmag[i] * 2.4, 0, 0.72);
      const isoAng = gang[i] + Math.PI * 0.5;
      const c2 = (1 - gWeight) * Math.cos(2 * priorAng) + gWeight * Math.cos(2 * isoAng);
      const s2 = (1 - gWeight) * Math.sin(2 * priorAng) + gWeight * Math.sin(2 * isoAng);
      cos2Field[i] = c2;
      sin2Field[i] = s2;
    }
  }
  const cos2Smooth = boxBlurFloat(cos2Field, aw, ah, 3);
  const sin2Smooth = boxBlurFloat(sin2Field, aw, ah, 3);
  const flowAng = new Float32Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    flowAng[i] = 0.5 * Math.atan2(sin2Smooth[i], cos2Smooth[i]);
  }

  const hairLocks: Pt[][] = [];
  if (hasHair) {
    const hairStep = Math.max(5, Math.round(sc * 0.14));
    for (let sy = Math.max(4, Math.round(cy - sc * 1.48)); sy < Math.min(ah - 4, Math.round(chinY + sc * 0.35)); sy += hairStep) {
      for (let sx = Math.max(4, Math.round(cx - sc * 1.48)); sx < Math.min(aw - 4, Math.round(cx + sc * 1.48)); sx += hairStep) {
        const idx0 = sy * aw + sx;
        if (zoneMap[idx0] !== ZONE_HAIR) continue;
        if (gmag[idx0] < 0.16) continue;

        const pts: Pt[] = [[sx * scaleX, sy * scaleY]];
        let px = sx, py = sy;
        for (let kStep = 0; kStep < 10; kStep++) {
          const ix = clamp(Math.round(px), 1, aw - 2);
          const iy = clamp(Math.round(py), 1, ah - 2);
          const id = iy * aw + ix;
          if (zoneMap[id] !== ZONE_HAIR) break;
          let tx = -Math.sin(gang[id]);
          let ty = Math.cos(gang[id]);
          if (tx * downX + ty * downY < 0) { tx = -tx; ty = -ty; }
          px += tx * 2.2;
          py += ty * 2.2;
          const nix = clamp(Math.round(px), 1, aw - 2);
          const niy = clamp(Math.round(py), 1, ah - 2);
          if (zoneMap[niy * aw + nix] !== ZONE_HAIR) break;
          pts.push([px * scaleX, py * scaleY]);
        }
        if (pts.length >= 4) hairLocks.push(smoothPolyline(pts, 2));
      }
    }
  }

  const accentEdges: AccentEdge[] = [];
  const edgeStep = Math.max(4, Math.round(sc * 0.085));
  for (let y = 4; y < ah - 4; y += edgeStep) {
    for (let x = 4; x < aw - 4; x += edgeStep) {
      const i = y * aw + x;
      if (!mask[i] || gmag[i] < 0.44 || lumFine[i] > 0.60) continue;
      const startZone = zoneMap[i];
      let tx = -Math.sin(gang[i]);
      let ty = Math.cos(gang[i]);
      const pts: Pt[] = [[x * scaleX, y * scaleY]];
      let px = x, py = y;
      for (let s = 0; s < 5; s++) {
        px += tx * 1.8;
        py += ty * 1.8;
        const ix = clamp(Math.round(px), 1, aw - 2);
        const iy = clamp(Math.round(py), 1, ah - 2);
        const nid = iy * aw + ix;
        if (!mask[nid] || zoneMap[nid] !== startZone || gmag[nid] < 0.28) break;
        const ntx = -Math.sin(gang[nid]);
        const nty = Math.cos(gang[nid]);
        if (ntx * tx + nty * ty < 0) { tx = -ntx; ty = -nty; } else { tx = ntx; ty = nty; }
        pts.push([px * scaleX, py * scaleY]);
      }
      if (pts.length >= 3) accentEdges.push({ pts: smoothPolyline(pts, 1), zone: zoneCodeToName(startZone) });
    }
  }

  // 9. Tramas curvas determinísticas que siguen el campo de orientación local (M9)
  const hatches: HatchStroke[] = [];
  const traceFlowPass = (
    tier: 1 | 2 | 3,
    angleOffset: number,
    spacing: number,
    minDark: number,
    maxSteps: number,
    weight: number,
    alpha: number
  ) => {
    const stepLen = 2.0;
    const gridW = Math.max(1, Math.ceil(aw / spacing));
    const gridH = Math.max(1, Math.ceil(ah / spacing));
    const occupied = new Uint8Array(gridW * gridH);
    const seedStep = Math.max(2, Math.round(spacing));

    for (let sy = 2; sy < ah - 2; sy += seedStep) {
      const rowJitter = ((Math.floor(sy / seedStep) % 2) * seedStep) * 0.5;
      for (let sx = Math.round(2 + rowJitter); sx < aw - 2; sx += seedStep) {
        const i0 = sy * aw + sx;
        if (!mask[i0]) continue;
        const dark0 = 1 - lumSmooth[i0];
        if (dark0 < minDark) continue;

        const gx0 = Math.min(gridW - 1, Math.floor(sx / spacing));
        const gy0 = Math.min(gridH - 1, Math.floor(sy / spacing));
        if (occupied[gy0 * gridW + gx0]) continue;

        const startZone = zoneMap[i0];
        const a0 = flowAng[i0] + angleOffset;
        const initDx = Math.cos(a0);
        const initDy = Math.sin(a0);

        const integrate = (sign: 1 | -1): Pt[] => {
          const acc: Pt[] = [];
          let px = sx;
          let py = sy;
          let dirX = initDx * sign;
          let dirY = initDy * sign;
          for (let s = 0; s < maxSteps; s++) {
            px += dirX * stepLen;
            py += dirY * stepLen;
            const ix = Math.round(px);
            const iy = Math.round(py);
            if (ix < 1 || ix >= aw - 1 || iy < 1 || iy >= ah - 1) break;
            const idx = iy * aw + ix;
            if (!mask[idx] || zoneMap[idx] !== startZone) break;
            if (1 - lumSmooth[idx] < minDark) break;

            const a = flowAng[idx] + angleOffset;
            let nx = Math.cos(a);
            let ny = Math.sin(a);
            if (nx * dirX + ny * dirY < 0) { nx = -nx; ny = -ny; }
            dirX = dirX * 0.35 + nx * 0.65;
            dirY = dirY * 0.35 + ny * 0.65;
            const len = Math.hypot(dirX, dirY) || 1;
            dirX /= len;
            dirY /= len;

            const gx = Math.min(gridW - 1, Math.floor(ix / spacing));
            const gy = Math.min(gridH - 1, Math.floor(iy / spacing));
            occupied[gy * gridW + gx] = 1;
            acc.push([px * scaleX, py * scaleY]);
          }
          return acc;
        };

        occupied[gy0 * gridW + gx0] = 1;
        const back = integrate(-1).reverse();
        const fwd = integrate(1);
        const pts: Pt[] = [...back, [sx * scaleX, sy * scaleY], ...fwd];

        if (pts.length >= 3) {
          let sumDark = 0;
          for (const p of pts) {
            const ix = clamp(Math.round(p[0] / scaleX), 0, aw - 1);
            const iy = clamp(Math.round(p[1] / scaleY), 0, ah - 1);
            sumDark += 1 - lumSmooth[iy * aw + ix];
          }
          const avgDark = sumDark / pts.length;
          hatches.push({
            pts: smoothPolyline(pts, 1),
            tier,
            zone: zoneCodeToName(startZone),
            weight: weight * (0.85 + 0.35 * avgDark),
            alpha: clamp(alpha * (0.65 + 0.55 * avgDark), 0.14, 0.78),
          });
        }
      }
    }
  };

  const baseSpace = Math.max(3.4, sc * 0.062);
  // Umbral de luz unificado con LIGHT_CUT (1 - 0.72 = 0.28)
  traceFlowPass(1, 0, baseSpace * 1.12, 1 - LIGHT_CUT, 9, 0.64, 0.35);
  traceFlowPass(2, 0.82, baseSpace * 0.94, 0.50, 8, 0.78, 0.44);
  traceFlowPass(3, -0.52, baseSpace * 0.82, 0.70, 7, 0.94, 0.58);

  return {
    aw,
    ah,
    scaleX,
    scaleY,
    hasHair,
    usedMulticlass,
    zoneConfidence: {
      hair: hairConfidence,
      neck: neckConfidence,
      shoulders: shoulderConfidence,
    },
    mask,
    faceMask,
    zoneMap,
    valueBand,
    lumSmooth,
    skullContour,
    hairOuterContour,
    neckLeftContour,
    neckRightContour,
    shoulderLeftContour,
    shoulderRightContour,
    hairLocks,
    valueMidContours,
    valueShadowContours,
    hatches,
    accentEdges,
  };
}

export function analyzePortraitImage(
  photo: HTMLCanvasElement,
  pose: Pose,
  features: FeatureGeometry,
  sil: SilhouetteSettings,
  multiclass?: MulticlassSegmentation | null
): PortraitImageAnalysis {
  const base = extractBaseImageData(photo);
  return analyzePortraitFromBase(base, pose, features, sil, multiclass);
}

export function buildPortraitModel(
  photo: HTMLCanvasElement,
  pose: Pose,
  basePose: Pose | null,
  rawLandmarks: { x: number; y: number; z: number }[] | null,
  silhouette: SilhouetteSettings,
  cachedAnalysis?: PortraitImageAnalysis | null,
  neuralSketch?: NeuralSketchMap | null,
  pencil?: PencilStyle
): PortraitModel {
  const features = buildFeatureGeometry(photo.width, photo.height, pose, basePose, rawLandmarks);
  const analysis = cachedAnalysis ?? analyzePortraitImage(photo, pose, features, silhouette);
  return {
    width: photo.width,
    height: photo.height,
    pose,
    basePose,
    features,
    analysis,
    silhouette,
    pencil: pencil ?? DEFAULT_PENCIL_STYLE,
    neuralSketch: neuralSketch ?? null,
  };
}
