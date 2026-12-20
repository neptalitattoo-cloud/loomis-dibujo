import { apply, project, rotationFromAngles, SIDE_D, UNIT, type Pose } from './loomis';

export type Pt = [number, number];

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
  zone: 'face' | 'hair' | 'neck' | 'clothes';
  weight: number;
  alpha: number;
}

export interface PortraitImageAnalysis {
  aw: number;
  ah: number;
  scaleX: number;
  scaleY: number;
  hasHair: boolean;
  mask: Uint8Array;
  faceMask: Uint8Array;
  valueBand: Uint8Array; // 0 = luz, 1 = medio tono, 2 = sombra
  lumSmooth: Float32Array;
  hairOuterContour: Pt[];
  neckLeftContour: Pt[];
  neckRightContour: Pt[];
  shoulderLeftContour: Pt[];
  shoulderRightContour: Pt[];
  hairLocks: Pt[][];
  valueMidContours: [Pt, Pt][];
  valueShadowContours: [Pt, Pt][];
  hatches: HatchStroke[];
  accentEdges: Pt[][];
}

export interface PortraitModel {
  width: number;
  height: number;
  pose: Pose;
  basePose: Pose | null;
  features: FeatureGeometry;
  analysis: PortraitImageAnalysis;
  silhouette: SilhouetteSettings;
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
    const sRatio = pose.scale / Math.max(1, basePose.scale);
    const dRoll = ((pose.roll - basePose.roll) * Math.PI) / 180;
    const cr = Math.cos(-dRoll);
    const sr = Math.sin(-dRoll);
    const jawRatio = pose.jaw / Math.max(0.5, basePose.jaw);

    const drift =
      Math.hypot(pose.cx - basePose.cx, pose.cy - basePose.cy) / Math.max(1, basePose.scale) +
      Math.abs(sRatio - 1) +
      Math.abs(pose.yaw - basePose.yaw) / 45 +
      Math.abs(pose.pitch - basePose.pitch) / 45;

    const mapPt = (idx: number): Pt => {
      const p = rawLandmarks[idx];
      const px = p.x * width - basePose.cx;
      const py = p.y * height - basePose.cy;
      const rx = (px * cr - py * sr) * sRatio;
      let ry = (px * sr + py * cr) * sRatio;
      if (ry > 0) ry *= 0.55 + 0.45 * jawRatio;
      return [pose.cx + rx, pose.cy + ry];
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
    alignmentDrift: 0,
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

function boxBlurFloat(src: Float32Array, w: number, h: number, radius: number): Float32Array {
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
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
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
}

function extractMarchingContours(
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

export function analyzePortraitImage(
  photo: HTMLCanvasElement,
  pose: Pose,
  features: FeatureGeometry,
  sil: SilhouetteSettings
): PortraitImageAnalysis {
  const maxDim = 280;
  const k = Math.min(1, maxDim / Math.max(photo.width, photo.height));
  const aw = Math.max(64, Math.round(photo.width * k));
  const ah = Math.max(64, Math.round(photo.height * k));
  const scaleX = photo.width / aw;
  const scaleY = photo.height / ah;

  const off = document.createElement('canvas');
  off.width = aw;
  off.height = ah;
  const octx = off.getContext('2d', { willReadFrequently: true })!;
  octx.drawImage(photo, 0, 0, aw, ah);
  const imgData = octx.getImageData(0, 0, aw, ah).data;

  const cx = pose.cx / scaleX;
  const cy = pose.cy / scaleY;
  const sc = pose.scale / scaleX;
  const chinY = features.chin[1] / scaleY;

  const faceMask = rasterizePolygonMask(features.faceOval, aw, ah, scaleX, scaleY);

  // 1. Prototipos de fondo en los bordes superior, izquierdo y derecho
  const bgSamples: [number, number, number][] = [];
  const margin = Math.max(4, Math.round(Math.min(aw, ah) * 0.05));
  for (let x = 0; x < aw; x += 3) {
    for (let y = 0; y < margin; y += 2) {
      const i = (y * aw + x) * 4;
      bgSamples.push([imgData[i], imgData[i + 1], imgData[i + 2]]);
    }
  }
  for (let y = margin; y < Math.min(ah, Math.round(chinY + sc * 0.35)); y += 3) {
    for (const x of [2, Math.min(aw - 1, margin), Math.max(0, aw - margin), aw - 3]) {
      const i = (y * aw + x) * 4;
      bgSamples.push([imgData[i], imgData[i + 1], imgData[i + 2]]);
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
  const bgGlobal = medianRGB(bgSamples);
  const bgLeft = medianRGB(bgSamples.filter((_, idx) => idx % 2 === 0));
  const bgRight = medianRGB(bgSamples.filter((_, idx) => idx % 2 === 1));
  const bgProtos: [number, number, number][] = [bgGlobal, bgLeft, bgRight];

  let bgSpread = 0;
  for (const s of bgSamples) {
    bgSpread += Math.hypot(s[0] - bgGlobal[0], s[1] - bgGlobal[1], s[2] - bgGlobal[2]);
  }
  bgSpread = bgSamples.length ? bgSpread / bgSamples.length : 18;

  // 2. Máscara de silueta local (cabeza + pelo + cuello + hombros)
  let mask: Uint8Array = new Uint8Array(aw * ah);
  const baseDistThresh = clamp(24 + bgSpread * 0.85 + sil.threshold * 110, 12, 130);

  for (let y = 0; y < ah; y++) {
    for (let x = 0; x < aw; x++) {
      const i = y * aw + x;
      const dx = (x - cx) / Math.max(1, sc);
      const dy = (y - cy) / Math.max(1, sc);
      const rHead = Math.hypot(dx, dy);

      if (faceMask[i] || rHead < 0.90 || (Math.abs(dx) < 0.52 && y >= cy && y <= chinY + sc * 0.08)) {
        mask[i] = 1;
        continue;
      }

      const inHairEnv = (dx * dx) / (1.85 * 1.85) + ((dy + 0.1) * (dy + 0.1)) / (1.85 * 1.85) < 1;
      const inNeckEnv = y > chinY - sc * 0.25 && y <= chinY + sc * 0.85 && Math.abs(dx) < 0.72;
      const inShoulderEnv = y > chinY + sc * 0.35 && Math.abs(dx) < 2.4;

      if (!inHairEnv && !inNeckEnv && !inShoulderEnv) continue;

      const idx = i * 4;
      const r = imgData[idx], g = imgData[idx + 1], b = imgData[idx + 2];
      let minDist = 999;
      for (const p of bgProtos) {
        const d = Math.hypot(r - p[0], g - p[1], b - p[2]);
        if (d < minDist) minDist = d;
      }

      const spatialBonus = inNeckEnv ? 12 : inHairEnv ? Math.max(0, (1.55 - rHead) * 18) : 4;
      if (minDist + spatialBonus > baseDistThresh) {
        mask[i] = 1;
      }
    }
  }

  mask = morphSmoothMask(mask, aw, ah, 5);
  mask = morphSmoothMask(mask, aw, ah, 5);

  // Rellenar huecos internos horizontales en torso/cuello (parches claros de ropa)
  for (let y = Math.round(chinY); y < ah - 1; y++) {
    let leftEdge = -1, rightEdge = -1;
    for (let x = 1; x < aw - 1; x++) {
      if (mask[y * aw + x]) { leftEdge = x; break; }
    }
    for (let x = aw - 2; x >= 1; x--) {
      if (mask[y * aw + x]) { rightEdge = x; break; }
    }
    if (leftEdge >= 0 && rightEdge > leftEdge + 4) {
      for (let x = leftEdge; x <= rightEdge; x++) mask[y * aw + x] = 1;
    }
  }

  // Conservar solo la componente conectada a la cabeza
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
      if (n < 0 || n >= aw * ah || connected[n] || !mask[n]) continue;
      const nx = n % aw;
      if (Math.abs(nx - x) > 1) continue;
      connected[n] = 1;
      queue[qt++] = n;
    }
  }
  mask = connected;

  const morphSteps = Math.round(Math.abs(sil.expand) * 8);
  for (let m = 0; m < morphSteps; m++) {
    mask = morphSmoothMask(mask, aw, ah, sil.expand > 0 ? 2 : 8);
  }

  // 3. Detectar si hay volumen de cabello real sobre el cráneo
  let hairHits = 0, hairChecks = 0;
  for (let a = -150; a <= -30; a += 5) {
    const rad = (a * Math.PI) / 180;
    const sx = Math.round(cx + Math.cos(rad) * sc * 1.12);
    const sy = Math.round(cy + Math.sin(rad) * sc * 1.12);
    if (sx >= 0 && sx < aw && sy >= 0 && sy < ah) {
      hairChecks++;
      if (mask[sy * aw + sx]) hairHits++;
    }
  }
  const hasHair = hairChecks > 0 && hairHits / hairChecks > 0.22;

  // 4. Contorno exterior de cabello / cráneo (envuelve hasta la altura de la mandíbula)
  const hairOuterRaw: Pt[] = [];
  for (let i = 0; i <= 72; i++) {
    const deg = 158 + (224 * i) / 72;
    const rad = (deg * Math.PI) / 180;
    const cos = Math.cos(rad), sin = Math.sin(rad);
    const isLowerSide = deg < 195 || deg > 345;
    const maxR = hasHair ? (isLowerSide ? sc * 1.55 : sc * 1.82) : sc * 1.06;
    let bestR = sc * 0.94;
    for (let r = sc * 0.88; r <= maxR; r += 1.5) {
      const px = Math.round(cx + cos * r);
      const py = Math.round(cy + sin * r);
      if (px < 1 || px >= aw - 1 || py < 1 || py >= ah - 1) break;
      if (mask[py * aw + px]) bestR = r;
      else if (r > sc * 1.06) break;
    }
    hairOuterRaw.push([(cx + cos * bestR) * scaleX, (cy + sin * bestR) * scaleY]);
  }
  const hairOuterContour = smoothPolyline(hairOuterRaw, 4);

  // 5. Contornos limpios de cuello y hombros (escaneo desde bordes exteriores + suavizado monotónico)
  const neckStartY = clamp(Math.round(chinY - sc * 0.05), 2, ah - 4);
  const neckEndY = clamp(Math.round(chinY + sc * 0.62), neckStartY + 3, ah - 3);
  const shoulderEndY = ah - 2;

  const neckLeftRaw: Pt[] = [];
  const neckRightRaw: Pt[] = [];
  for (let y = neckStartY; y <= neckEndY; y += 3) {
    const minX = Math.max(1, Math.round(cx - sc * 0.68));
    const maxX = Math.min(aw - 2, Math.round(cx + sc * 0.68));
    let lx = Math.round(cx - sc * 0.36);
    let rx = Math.round(cx + sc * 0.36);
    for (let x = minX; x < Math.round(cx); x++) {
      if (mask[y * aw + x]) { lx = x; break; }
    }
    for (let x = maxX; x > Math.round(cx); x--) {
      if (mask[y * aw + x]) { rx = x; break; }
    }
    // Evitar que el cabello lateral haga el cuello irrealmente ancho
    lx = clamp(lx, Math.round(cx - sc * 0.52), Math.round(cx - sc * 0.24));
    rx = clamp(rx, Math.round(cx + sc * 0.24), Math.round(cx + sc * 0.52));
    neckLeftRaw.push([lx * scaleX, y * scaleY]);
    neckRightRaw.push([rx * scaleX, y * scaleY]);
  }

  const shoulderLeftRaw: Pt[] = [];
  const shoulderRightRaw: Pt[] = [];
  let prevLx = neckLeftRaw.length ? neckLeftRaw[neckLeftRaw.length - 1][0] / scaleX : cx - sc * 0.4;
  let prevRx = neckRightRaw.length ? neckRightRaw[neckRightRaw.length - 1][0] / scaleX : cx + sc * 0.4;

  for (let y = neckEndY; y <= shoulderEndY; y += 4) {
    let lx = prevLx;
    let rx = prevRx;
    for (let x = 2; x < Math.round(cx); x++) {
      if (mask[y * aw + x]) { lx = x; break; }
    }
    for (let x = aw - 3; x > Math.round(cx); x--) {
      if (mask[y * aw + x]) { rx = x; break; }
    }
    // Suavizado progresivo que impide dientes de sierra hacia adentro
    lx = Math.min(prevLx + sc * 0.06, Math.max(lx, prevLx - sc * 0.42));
    rx = Math.max(prevRx - sc * 0.06, Math.min(rx, prevRx + sc * 0.42));
    prevLx = lx;
    prevRx = rx;
    shoulderLeftRaw.push([lx * scaleX, y * scaleY]);
    shoulderRightRaw.push([rx * scaleX, y * scaleY]);
  }

  const neckLeftContour = smoothPolyline(neckLeftRaw, 4);
  const neckRightContour = smoothPolyline(neckRightRaw, 4);
  const shoulderLeftContour = smoothPolyline(shoulderLeftRaw, 5);
  const shoulderRightContour = smoothPolyline(shoulderRightRaw, 5);

  // 6. Luminosidad normalizada dentro del retrato + suavizado de ruido
  const lumRaw = new Float32Array(aw * ah);
  const maskLums: number[] = [];
  for (let i = 0; i < aw * ah; i++) {
    const l = (0.299 * imgData[i * 4] + 0.587 * imgData[i * 4 + 1] + 0.114 * imgData[i * 4 + 2]) / 255;
    lumRaw[i] = l;
    if (mask[i]) maskLums.push(l);
  }
  maskLums.sort((a, b) => a - b);
  const pLow = maskLums.length ? maskLums[Math.floor(maskLums.length * 0.03)] : 0.05;
  const pHigh = maskLums.length ? maskLums[Math.floor(maskLums.length * 0.97)] : 0.95;
  const span = Math.max(0.15, pHigh - pLow);

  const lumNorm = new Float32Array(aw * ah);
  for (let i = 0; i < aw * ah; i++) {
    lumNorm[i] = clamp((lumRaw[i] - pLow) / span, 0, 1);
  }

  const lumFine = boxBlurFloat(lumNorm, aw, ah, 1);
  const lumSmooth = boxBlurFloat(boxBlurFloat(lumNorm, aw, ah, 2), aw, ah, 2);

  // 7. Agrupar en 3 valores (0 = luz, 1 = medio tono, 2 = sombra) respetando brillos
  const valueBand = new Uint8Array(aw * ah);
  const lightCut = 0.72;
  const shadowCut = 0.40;
  for (let i = 0; i < aw * ah; i++) {
    if (!mask[i]) { valueBand[i] = 0; continue; }
    const v = lumSmooth[i];
    valueBand[i] = v < shadowCut ? 2 : v < lightCut ? 1 : 0;
  }

  const valueMidContours = extractMarchingContours(valueBand, mask, aw, ah, 1, scaleX, scaleY, 2);
  const valueShadowContours = extractMarchingContours(valueBand, mask, aw, ah, 2, scaleX, scaleY, 2);

  // 8. Gradientes locales para mechones (estrictamente fuera de faceMask) y acentos de bordes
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

  const hairLocks: Pt[][] = [];
  if (hasHair) {
    const hairStep = Math.max(5, Math.round(sc * 0.14));
    for (let sy = Math.max(4, Math.round(cy - sc * 1.48)); sy < Math.min(ah - 4, Math.round(chinY + sc * 0.35)); sy += hairStep) {
      for (let sx = Math.max(4, Math.round(cx - sc * 1.48)); sx < Math.min(aw - 4, Math.round(cx + sc * 1.48)); sx += hairStep) {
        const idx0 = sy * aw + sx;
        if (!mask[idx0] || faceMask[idx0]) continue;
        if (gmag[idx0] < 0.16) continue;

        const pts: Pt[] = [[sx * scaleX, sy * scaleY]];
        let px = sx, py = sy;
        for (let kStep = 0; kStep < 10; kStep++) {
          const ix = clamp(Math.round(px), 1, aw - 2);
          const iy = clamp(Math.round(py), 1, ah - 2);
          const id = iy * aw + ix;
          if (!mask[id] || faceMask[id]) break;
          let tx = -Math.sin(gang[id]);
          let ty = Math.cos(gang[id]);
          if (ty < 0) { tx = -tx; ty = -ty; }
          px += tx * 2.2;
          py += ty * 2.2;
          const nix = clamp(Math.round(px), 1, aw - 2);
          const niy = clamp(Math.round(py), 1, ah - 2);
          if (!mask[niy * aw + nix] || faceMask[niy * aw + nix]) break;
          pts.push([px * scaleX, py * scaleY]);
        }
        if (pts.length >= 4) hairLocks.push(smoothPolyline(pts, 2));
      }
    }
  }

  const accentEdges: Pt[][] = [];
  const edgeStep = Math.max(4, Math.round(sc * 0.085));
  for (let y = 4; y < ah - 4; y += edgeStep) {
    for (let x = 4; x < aw - 4; x += edgeStep) {
      const i = y * aw + x;
      if (!mask[i] || gmag[i] < 0.44 || lumFine[i] > 0.60) continue;
      let tx = -Math.sin(gang[i]);
      let ty = Math.cos(gang[i]);
      const pts: Pt[] = [[x * scaleX, y * scaleY]];
      let px = x, py = y;
      for (let s = 0; s < 5; s++) {
        px += tx * 1.8;
        py += ty * 1.8;
        const ix = clamp(Math.round(px), 1, aw - 2);
        const iy = clamp(Math.round(py), 1, ah - 2);
        if (!mask[iy * aw + ix] || gmag[iy * aw + ix] < 0.28) break;
        const ntx = -Math.sin(gang[iy * aw + ix]);
        const nty = Math.cos(gang[iy * aw + ix]);
        if (ntx * tx + nty * ty < 0) { tx = -ntx; ty = -nty; } else { tx = ntx; ty = nty; }
        pts.push([px * scaleX, py * scaleY]);
      }
      if (pts.length >= 3) accentEdges.push(smoothPolyline(pts, 1));
    }
  }

  // 9. Tramas continuas paralelas (líneas de lápiz fluidas, sin patrón de cuadrícula)
  const hatches: HatchStroke[] = [];
  const rollRad = (-pose.roll * Math.PI) / 180;

  const zoneFor = (x: number, y: number): 'face' | 'hair' | 'neck' | 'clothes' => {
    const i = clamp(Math.round(y), 0, ah - 1) * aw + clamp(Math.round(x), 0, aw - 1);
    if (faceMask[i]) return 'face';
    if (y > chinY + sc * 0.52) return 'clothes';
    if (y > chinY - sc * 0.05 && Math.abs(x - cx) < sc * 0.6) return 'neck';
    return 'hair';
  };

  const traceParallelPass = (
    tier: 1 | 2 | 3,
    angleRad: number,
    spacing: number,
    minDark: number,
    weight: number,
    alpha: number
  ) => {
    const dirX = Math.cos(angleRad);
    const dirY = Math.sin(angleRad);
    const perpX = -dirY;
    const perpY = dirX;
    const diag = Math.hypot(aw, ah);
    const midX = aw * 0.5;
    const midY = ah * 0.5;

    for (let u = -diag * 0.65; u <= diag * 0.65; u += spacing) {
      let curPts: Pt[] = [];
      let curZone: 'face' | 'hair' | 'neck' | 'clothes' = 'face';
      let sumDark = 0;

      const flush = () => {
        if (curPts.length >= 3) {
          const avgDark = sumDark / curPts.length;
          hatches.push({
            pts: curPts,
            tier,
            zone: curZone,
            weight: weight * (0.85 + 0.35 * avgDark),
            alpha: clamp(alpha * (0.65 + 0.55 * avgDark), 0.14, 0.78),
          });
        }
        curPts = [];
        sumDark = 0;
      };

      for (let t = -diag * 0.65; t <= diag * 0.65; t += 2.2) {
        const x = midX + perpX * u + dirX * t;
        const y = midY + perpY * u + dirY * t;
        const ix = Math.round(x);
        const iy = Math.round(y);
        if (ix < 1 || ix >= aw - 1 || iy < 1 || iy >= ah - 1) {
          flush();
          continue;
        }
        const i = iy * aw + ix;
        if (!mask[i]) {
          flush();
          continue;
        }
        const darkness = 1 - lumSmooth[i];
        if (darkness < minDark) {
          flush();
          continue;
        }
        const z = zoneFor(x, y);
        if (curPts.length > 0 && z !== curZone) {
          flush();
        }
        curZone = z;
        // Ligera ondulación orgánica ligada a la coordenada (determinística, sin parpadeo)
        const wave = Math.sin(t * 0.09 + u * 0.17) * 0.45;
        curPts.push([(x + perpX * wave) * scaleX, (y + perpY * wave) * scaleY]);
        sumDark += darkness;
      }
      flush();
    }
  };

  const baseSpace = Math.max(3.4, sc * 0.064);
  traceParallelPass(1, -0.68 + rollRad, baseSpace * 1.15, 0.27, 0.62, 0.34);
  traceParallelPass(2, 0.72 + rollRad, baseSpace * 0.92, 0.50, 0.78, 0.44);
  traceParallelPass(3, -1.28 + rollRad, baseSpace * 0.78, 0.70, 0.95, 0.58);

  return {
    aw,
    ah,
    scaleX,
    scaleY,
    hasHair,
    mask,
    faceMask,
    valueBand,
    lumSmooth,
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

export function buildPortraitModel(
  photo: HTMLCanvasElement,
  pose: Pose,
  basePose: Pose | null,
  rawLandmarks: { x: number; y: number; z: number }[] | null,
  silhouette: SilhouetteSettings,
  cachedAnalysis?: PortraitImageAnalysis | null
): PortraitModel {
  const features = buildFeatureGeometry(photo.width, photo.height, pose, basePose, rawLandmarks);
  const analysis = cachedAnalysis ?? analyzePortraitImage(photo, pose, features, silhouette);
  void project(pose);
  return {
    width: photo.width,
    height: photo.height,
    pose,
    basePose,
    features,
    analysis,
    silhouette,
  };
}
