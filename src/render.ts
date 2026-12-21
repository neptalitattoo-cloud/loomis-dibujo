import { project, type Pose, type SegmentKind } from './loomis';
import {
  buildEffectiveMask,
  DEFAULT_PENCIL_STYLE,
  extractMarchingContours,
  isZoneAllowed,
  LIGHT_CUT,
  ZONE_CLOTHES,
  ZONE_EAR,
  ZONE_HAIR,
  ZONE_NECK,
  type PortraitModel,
  type Pt,
} from './portrait';
import { isAuxiliaryLayer, PORTRAIT_STEPS, type PortraitLayerId } from './steps';

export interface DrawOpts {
  upTo: number; // dibujar pasos 1..upTo
  only?: number; // solo este paso (para capas)
  highlight?: number; // resaltar este paso
  color: string;
  accent: string;
  showHidden: boolean;
  showLabels: boolean;
  lineScale?: number;
  baseWidth?: number; // grosor base fijo (px de imagen)
  fontPx?: number;
}

export function drawGuides(ctx: CanvasRenderingContext2D, pose: Pose, o: DrawOpts) {
  const pr = project(pose);
  const base = (o.baseWidth ?? Math.max(1.5, pose.scale * 0.014)) * (o.lineScale ?? 1);
  const want = (step: number) => (o.only !== undefined ? step === o.only : step <= o.upTo);
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const style = (step: number, weight: number, hidden: boolean) => {
    const hl = o.highlight === step;
    ctx.strokeStyle = hl ? o.accent : o.color;
    ctx.lineWidth = base * weight * (hl ? 1.35 : 1) * (hidden ? 0.7 : 1);
    ctx.globalAlpha = hidden ? 0.35 : 1;
    ctx.setLineDash(hidden ? [base * 2.5, base * 2.5] : []);
  };

  // Paso 1: silueta de la esfera
  if (want(1)) {
    style(1, 1.15, false);
    ctx.beginPath();
    ctx.arc(pr.circle.x, pr.circle.y, pr.circle.r, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(pr.circle.x, pr.circle.y, base * 1.2, 0, Math.PI * 2);
    ctx.fillStyle = o.highlight === 1 ? o.accent : o.color;
    ctx.fill();
  }
  for (const s of pr.segments) {
    if (!want(s.step)) continue;
    if (s.hidden && !o.showHidden) continue;
    if (s.pts.length < 2) continue;
    style(s.step, s.weight, s.hidden);
    ctx.beginPath();
    ctx.moveTo(s.pts[0][0], s.pts[0][1]);
    for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
    ctx.stroke();
  }
  if (o.showLabels) {
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    const fs = o.fontPx ?? Math.max(11, pose.scale * 0.075);
    ctx.font = '600 ' + fs + 'px system-ui, -apple-system, sans-serif';
    ctx.textBaseline = 'middle';
    for (const l of pr.labels) {
      if (!want(l.step)) continue;
      const x = l.x + fs * 0.5;
      ctx.lineWidth = fs * 0.25;
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.strokeText(l.text, x, l.y);
      ctx.fillStyle = o.highlight === l.step ? o.accent : o.color;
      ctx.fillText(l.text, x, l.y);
    }
  }
  ctx.restore();
}

// ---------------------------------------------------------------------------
// Renderizador para «Retrato guiado» (9 etapas con decisiones de dibujo propias)

export interface PortraitRenderOpts {
  step: number; // 1..9
  onlyNew?: boolean;
  showConstruction?: boolean;
  showEraseHints?: boolean;
  showThirds?: boolean;
  transparentBg?: boolean;
  paperColor?: string;
  layerFilter?: PortraitLayerId[];
  baseWidth?: number;
  lineScale?: number;
  /** H2: en exportación, lanzar error si falla cualquier lienzo temporal para impedir ZIP/PNG incompletos */
  strictContext?: boolean;
}

type LayerRole = 'new' | 'prior' | 'dimmed' | 'erase';

function strokePath(ctx: CanvasRenderingContext2D, pts: Pt[], closed = false) {
  if (pts.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  if (pts.length === 2) {
    ctx.lineTo(pts[1][0], pts[1][1]);
  } else {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i][0] + pts[i + 1][0]) * 0.5;
      const my = (pts[i][1] + pts[i + 1][1]) * 0.5;
      ctx.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last[0], last[1]);
  }
  if (closed) ctx.closePath();
  ctx.stroke();
}

function applyRoleStyle(ctx: CanvasRenderingContext2D, role: LayerRole, base: number, weight = 1) {
  ctx.setLineDash([]);
  if (role === 'new') {
    ctx.strokeStyle = '#1e2126';
    ctx.fillStyle = '#1e2126';
    ctx.lineWidth = base * weight * 1.15;
    ctx.globalAlpha = 0.94;
  } else if (role === 'prior') {
    ctx.strokeStyle = '#5e646e';
    ctx.fillStyle = '#5e646e';
    ctx.lineWidth = base * weight * 0.88;
    ctx.globalAlpha = 0.52;
  } else if (role === 'dimmed') {
    ctx.strokeStyle = '#7c828d';
    ctx.fillStyle = '#7c828d';
    ctx.lineWidth = base * weight * 0.72;
    ctx.globalAlpha = 0.22;
  } else {
    // Indicador opcional de líneas auxiliares a borrar
    ctx.strokeStyle = '#b95446';
    ctx.fillStyle = '#b95446';
    ctx.lineWidth = base * weight * 0.8;
    ctx.globalAlpha = 0.48;
    ctx.setLineDash([base * 2.2, base * 2.2]);
  }
}

const THIRD_KINDS: ReadonlySet<SegmentKind> = new Set(['hairThird', 'noseThird', 'chinThird']);

// Textura procedural determinística de papel prensado en frío (cold-press, 128×128 repetible)
let cachedPaperGrain: Float32Array | null = null;

function hash2D(x: number, y: number, seed: number): number {
  let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(seed, 1442695041);
  n = (n ^ (n >>> 13)) >>> 0;
  n = Math.imul(n, 1274126177) >>> 0;
  return ((n ^ (n >>> 16)) >>> 0) / 4294967295;
}

function tileableValueNoise(x: number, y: number, period: number, seed: number): number {
  const gx = ((x % period) + period) % period;
  const gy = ((y % period) + period) % period;
  const x0 = Math.floor(gx);
  const y0 = Math.floor(gy);
  const x1 = (x0 + 1) % period;
  const y1 = (y0 + 1) % period;
  const fx = gx - x0;
  const fy = gy - y0;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const v00 = hash2D(x0, y0, seed);
  const v10 = hash2D(x1, y0, seed);
  const v01 = hash2D(x0, y1, seed);
  const v11 = hash2D(x1, y1, seed);
  const top = v00 + (v10 - v00) * ux;
  const bot = v01 + (v11 - v01) * ux;
  return top + (bot - top) * uy;
}

function getPaperGrain(): Float32Array {
  if (cachedPaperGrain) return cachedPaperGrain;
  const S = 128;
  const grain = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // Grano grueso de papel de dibujo + fibra media + poro fino de grafito
      const n1 = tileableValueNoise((x / S) * 16, (y / S) * 16, 16, 11);
      const n2 = tileableValueNoise((x / S) * 32, (y / S) * 32, 32, 29);
      const n3 = hash2D(x, y, 73);
      const combined = n1 * 0.44 + n2 * 0.34 + n3 * 0.22;
      // Rango [0.54, 1.0]: deja respirar motas blancas del papel en medios tonos
      grain[y * S + x] = 0.54 + combined * 0.46;
    }
  }
  cachedPaperGrain = grain;
  return grain;
}

/** Aplica el diente del papel: más visible en medios tonos, se rellena en sombras profundas */
function pencilWithPaper(strength: number, gx: number, gy: number, grain: Float32Array): number {
  const tooth = grain[((gy & 127) << 7) | (gx & 127)];
  return strength * (tooth + (1 - tooth) * Math.min(1, strength * 0.72));
}

function sampleMaskBilinear(mask: Uint8Array, aw: number, ah: number, u: number, v: number): number {
  const fx = u * (aw - 1);
  const fy = v * (ah - 1);
  const x0 = Math.max(0, Math.min(aw - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(ah - 1, Math.floor(fy)));
  const x1 = Math.min(aw - 1, x0 + 1);
  const y1 = Math.min(ah - 1, y0 + 1);
  const tx = fx - x0;
  const ty = fy - y0;
  const m00 = mask[y0 * aw + x0];
  const m10 = mask[y0 * aw + x1];
  const m01 = mask[y1 * aw + x0];
  const m11 = mask[y1 * aw + x1];
  const top = m00 + (m10 - m00) * tx;
  const bot = m01 + (m11 - m01) * tx;
  return top + (bot - top) * ty;
}

function canUseNeuralLine(model: PortraitModel): boolean {
  return Boolean(model.neuralSketch && model.features.hasLandmarks && model.features.alignmentDrift < 0.16);
}

function drawMaskedOpenSketch(
  ctx: CanvasRenderingContext2D,
  model: PortraitModel,
  effMask: Uint8Array,
  opts: {
    rgb: [number, number, number];
    minDark: number;
    gain: number;
    maxAlpha: number;
    usePaperTooth: boolean;
    clothesScale?: number;
    hairScale?: number;
    strictBinaryMask?: boolean;
    strictContext?: boolean;
  }
) {
  const sketch = model.neuralSketch;
  if (!sketch) return;
  const { width: sw, height: sh, darkness } = sketch;
  const { aw, ah, zoneMap } = model.analysis;
  const grain = getPaperGrain();
  const clothesMul = opts.clothesScale ?? 1;
  const hairMul = opts.hairScale ?? 1;

  const off = document.createElement('canvas');
  off.width = sw;
  off.height = sh;
  try {
    const octx = off.getContext('2d');
    if (!octx) {
      if (opts.strictContext) {
        throw new Error('No se pudo reservar memoria de lienzo para la línea neuronal. Reduce el encuadre o cierra otras pestañas.');
      }
      return;
    }
    const id = octx.createImageData(sw, sh);
    const d = id.data;
    const [cr, cg, cb] = opts.rgb;
    const invDenom = 1 / Math.max(0.05, 1 - opts.minDark);

    for (let y = 0; y < sh; y++) {
      const v = sh > 1 ? y / (sh - 1) : 0;
      const ay = Math.min(ah - 1, Math.floor(v * ah));
      const row = y * sw;
      for (let x = 0; x < sw; x++) {
        const raw = darkness[row + x];
        if (raw <= opts.minDark) continue;
        const u = sw > 1 ? x / (sw - 1) : 0;
        const ax = Math.min(aw - 1, Math.floor(u * aw));
        // M5: en modo de zonas ocultas, recorte binario estricto para evitar halos por interpolación bilineal
        const m = opts.strictBinaryMask ? effMask[ay * aw + ax] : sampleMaskBilinear(effMask, aw, ah, u, v);
        if (m <= 0.06) continue;

        const z = zoneMap[ay * aw + ax];
        const zMul = z === ZONE_CLOTHES ? clothesMul : z === ZONE_HAIR ? hairMul : 1;

        let s = Math.min(1, ((raw - opts.minDark) * invDenom) * opts.gain * zMul);
        if (opts.usePaperTooth) {
          s = pencilWithPaper(s, x, y, grain);
        }
        const alpha = Math.round(Math.min(1, s * m) * opts.maxAlpha);
        if (alpha <= 1) continue;
        const p = (row + x) * 4;
        d[p] = cr;
        d[p + 1] = cg;
        d[p + 2] = cb;
        d[p + 3] = alpha;
      }
    }
    octx.putImageData(id, 0, 0);
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(off, 0, 0, model.width, model.height);
    ctx.restore();
  } finally {
    off.width = 0;
    off.height = 0;
  }
}

export function drawPortraitStep(
  ctx: CanvasRenderingContext2D,
  model: PortraitModel,
  opts: PortraitRenderOpts
) {
  const spec = PORTRAIT_STEPS[Math.max(0, Math.min(8, opts.step - 1))];
  const pr = project(model.pose);
  const f = model.features;
  const a = model.analysis;
  const sil = model.silhouette;
  const base = (opts.baseWidth ?? Math.max(1.4, model.pose.scale * 0.011)) * (opts.lineScale ?? 1);

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (!opts.transparentBg) {
    ctx.fillStyle = opts.paperColor ?? '#faf9f5';
    ctx.fillRect(0, 0, model.width, model.height);
  }

  // Determinar qué capas se dibujan y con qué rol visual
  const drawQueue: { id: PortraitLayerId; role: LayerRole }[] = [];

  if (opts.layerFilter && opts.layerFilter.length > 0) {
    for (const id of opts.layerFilter) {
      if (id === 'thirds' && opts.showThirds === false) continue;
      drawQueue.push({ id, role: 'new' });
    }
  } else {
    const showConstruction = opts.showConstruction ?? !spec.hideGuidesByDefault;
    const onlyNew = opts.onlyNew ?? false;

    if (!onlyNew) {
      if (showConstruction) {
        for (const id of spec.dimmedLayers) {
          const isErase = Boolean(opts.showEraseHints && spec.eraseHintLayers.includes(id));
          drawQueue.push({ id, role: isErase ? 'erase' : 'dimmed' });
        }
      } else if (opts.showEraseHints) {
        for (const id of spec.eraseHintLayers) {
          drawQueue.push({ id, role: 'erase' });
        }
      }

      for (const id of spec.priorLayers) {
        if (id === 'thirds' && !opts.showThirds) continue;
        // M10: «Ver construcción» controla TODAS las capas auxiliares anteriores (también en pasos 2–5)
        if (!showConstruction && isAuxiliaryLayer(id)) continue;
        // En el paso 7+, los trazos de silueta y línea limpia pasan a ser el dibujo base (grafito firme)
        const role: LayerRole =
          (id === 'clean_line' || id === 'silhouette') && opts.step >= 7 ? 'new' : 'prior';
        drawQueue.push({ id, role });
      }
    }

    for (const id of spec.addedLayers) {
      if (id === 'thirds' && !opts.showThirds) continue;
      drawQueue.push({ id, role: 'new' });
    }
  }

  // Máscara efectiva respetando visibilidad por zona (cabello, orejas, cuello, hombros/ropa)
  const allZonesEnabled = sil.showHair && sil.showEars && sil.showNeck && sil.showShoulders;
  let effMaskCache: Uint8Array | null = null;
  const getEffMask = () => {
    if (!effMaskCache) effMaskCache = allZonesEnabled ? a.mask : buildEffectiveMask(a, sil);
    return effMaskCache;
  };

  // M5: máscara binaria estricta a resolución de salida para garantizar alfa 0 en zonas desactivadas
  let disabledMaskCanvas: HTMLCanvasElement | null = null;
  let layerScratch: HTMLCanvasElement | null = null;
  const getDisabledMaskCanvas = (): HTMLCanvasElement | null => {
    if (allZonesEnabled) return null;
    if (disabledMaskCanvas) return disabledMaskCanvas;
    const mc = document.createElement('canvas');
    mc.width = a.aw;
    mc.height = a.ah;
    const mctx = mc.getContext('2d');
    if (!mctx) {
      mc.width = 0;
      mc.height = 0;
      if (opts.strictContext) {
        throw new Error('No se pudo reservar memoria para la máscara de zonas ocultas.');
      }
      return null;
    }
    const id = mctx.createImageData(a.aw, a.ah);
    const d = id.data;
    const n = a.aw * a.ah;
    for (let i = 0; i < n; i++) {
      const z = a.zoneMap[i];
      const disabled =
        (z === ZONE_HAIR && !sil.showHair) ||
        (z === ZONE_EAR && !sil.showEars) ||
        (z === ZONE_NECK && !sil.showNeck) ||
        (z === ZONE_CLOTHES && !sil.showShoulders);
      if (disabled) {
        const p = i * 4;
        d[p] = 255;
        d[p + 1] = 255;
        d[p + 2] = 255;
        d[p + 3] = 255;
      }
    }
    mctx.putImageData(id, 0, 0);
    disabledMaskCanvas = mc;
    return mc;
  };

  const withStrictZoneMask = (targetCtx: CanvasRenderingContext2D, drawFn: (c: CanvasRenderingContext2D) => void) => {
    if (allZonesEnabled) {
      drawFn(targetCtx);
      return;
    }
    const maskCanvas = getDisabledMaskCanvas();
    if (!maskCanvas) {
      if (opts.strictContext) {
        throw new Error('No se pudo aplicar el recorte estricto de zonas ocultas por falta de memoria.');
      }
      drawFn(targetCtx);
      return;
    }
    const tr = targetCtx.getTransform();
    const sx = Math.max(0.05, Math.min(1, Math.hypot(tr.a, tr.b)));
    const sw = Math.max(1, Math.round(model.width * sx));
    const sh = Math.max(1, Math.round(model.height * sx));
    if (!layerScratch) layerScratch = document.createElement('canvas');
    if (layerScratch.width !== sw || layerScratch.height !== sh) {
      layerScratch.width = sw;
      layerScratch.height = sh;
    }
    const lctx = layerScratch.getContext('2d');
    if (!lctx) {
      if (opts.strictContext) {
        throw new Error('No se pudo reservar el lienzo intermedio para recortar zonas ocultas.');
      }
      drawFn(targetCtx);
      return;
    }
    lctx.clearRect(0, 0, sw, sh);
    lctx.save();
    lctx.lineCap = 'round';
    lctx.lineJoin = 'round';
    if (sx < 0.999) lctx.scale(sx, sx);
    drawFn(lctx);
    lctx.restore();

    // Recorte binario estricto de las zonas desactivadas sin suavizado de bordes
    lctx.save();
    lctx.globalCompositeOperation = 'destination-out';
    lctx.imageSmoothingEnabled = false;
    lctx.drawImage(maskCanvas, 0, 0, sw, sh);
    lctx.restore();

    targetCtx.drawImage(layerScratch, 0, 0, model.width, model.height);
  };

  // B1: filtrar segmentos por su tipo semántico en lugar de longitud de puntos
  const drawLoomisByKinds = (kinds: ReadonlySet<SegmentKind>, role: LayerRole, weightMult = 1) => {
    for (const s of pr.segments) {
      if (s.hidden || s.pts.length < 2) continue;
      if (!kinds.has(s.kind)) continue;
      applyRoleStyle(ctx, role, base, s.weight * weightMult);
      ctx.beginPath();
      ctx.moveTo(s.pts[0][0], s.pts[0][1]);
      for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
      ctx.stroke();
    }
  };

  const AXES_KINDS: ReadonlySet<SegmentKind> = new Set(['centerAxis', 'browLine']);
  const SIDE_KINDS: ReadonlySet<SegmentKind> = new Set(['sidePlane', 'sideCross']);
  const FACE_AXIS_KINDS: ReadonlySet<SegmentKind> = new Set(['faceAxis']);
  const JAW_KINDS: ReadonlySet<SegmentKind> = new Set(['jaw', 'frontPlane']);

  const MASKED_LAYERS = new Set<PortraitLayerId>(['silhouette', 'clean_line', 'value_map', 'hatching', 'finish']);
  try {
  for (const item of drawQueue) {
    const runLayer = (ctx: CanvasRenderingContext2D) => {
    ctx.save();
    switch (item.id) {
      case 'sphere': {
        applyRoleStyle(ctx, item.role, base, 1.0);
        ctx.beginPath();
        ctx.arc(pr.circle.x, pr.circle.y, pr.circle.r, 0, Math.PI * 2);
        ctx.stroke();
        // Marca suave del centro de la esfera
        ctx.beginPath();
        ctx.arc(pr.circle.x, pr.circle.y, base * 0.9, 0, Math.PI * 2);
        ctx.fill();
        break;
      }

      case 'axes': {
        drawLoomisByKinds(AXES_KINDS, item.role, 1.05);
        break;
      }

      case 'planes': {
        // Orden didáctico: 1) óvalo lateral visible, 2) prolongación del eje, 3) mandíbula y mentón
        drawLoomisByKinds(SIDE_KINDS, item.role, 0.95);
        drawLoomisByKinds(FACE_AXIS_KINDS, item.role, 0.95);
        drawLoomisByKinds(JAW_KINDS, item.role, 1.08);
        break;
      }

      case 'thirds': {
        applyRoleStyle(ctx, item.role, base, 0.72);
        ctx.setLineDash([base * 2.8, base * 2.2]);
        for (const s of pr.segments) {
          if (s.hidden || s.pts.length < 2 || !THIRD_KINDS.has(s.kind)) continue;
          ctx.beginPath();
          ctx.moveTo(s.pts[0][0], s.pts[0][1]);
          for (let i = 1; i < s.pts.length; i++) ctx.lineTo(s.pts[i][0], s.pts[i][1]);
          ctx.stroke();
        }
        break;
      }

      case 'features_guide': {
        // Paso 4: ubicación ligera de cejas, ojos (sin pupilas ni pestañas), base de nariz y línea de labios
        applyRoleStyle(ctx, item.role, base, 0.92);
        strokePath(ctx, f.rightBrow);
        strokePath(ctx, f.leftBrow);

        applyRoleStyle(ctx, item.role, base, 0.85);
        strokePath(ctx, f.rightEyeUpper);
        strokePath(ctx, f.rightEyeLower);
        strokePath(ctx, f.leftEyeUpper);
        strokePath(ctx, f.leftEyeLower);

        // Base de la nariz y leve indicación del puente
        applyRoleStyle(ctx, item.role, base, 0.82);
        strokePath(ctx, f.noseBase);
        if (f.noseBridge.length >= 2) {
          ctx.globalAlpha *= 0.65;
          strokePath(ctx, [f.noseBridge[0], f.noseBridge[f.noseBridge.length - 1]]);
        }

        // Línea de separación de labios (sin volumen todavía)
        applyRoleStyle(ctx, item.role, base, 0.9);
        strokePath(ctx, f.mouthParting);
        break;
      }

      case 'silhouette': {
        // Paso 5: silueta exterior del cabello o contorno del cráneo (M7), nacimiento, orejas, cuello y hombros
        const hasNeuralLine = canUseNeuralLine(model);
        applyRoleStyle(ctx, item.role, base, 1.05);
        if (hasNeuralLine && opts.step >= 6) {
          // En pasos 6-9 opensketch ya aporta el contorno real de cabello, cuello y hombros;
          // atenuamos suavemente la silueta de paso 5 para no cruzar ni duplicar trazos (conservando equivalencia A5).
          ctx.globalAlpha *= 0.14;
          ctx.lineWidth *= 0.7;
        }
        if (sil.showHair && a.hasHair && a.hairOuterContour.length >= 3) {
          strokePath(ctx, a.hairOuterContour);
        } else if (a.skullContour.length >= 3) {
          strokePath(ctx, a.skullContour);
        }
        if (sil.showHair && a.hasHair && f.hairline.length >= 3) {
          ctx.save();
          ctx.globalAlpha *= 0.7;
          ctx.lineWidth = base * 0.82;
          strokePath(ctx, f.hairline);
          ctx.restore();
        }
        if (sil.showEars) {
          if (model.pose.yaw >= -25) strokePath(ctx, f.rightEar);
          if (model.pose.yaw <= 25) strokePath(ctx, f.leftEar);
        }
        if (sil.showNeck) {
          if (a.neckLeftContour.length >= 2) strokePath(ctx, a.neckLeftContour);
          if (a.neckRightContour.length >= 2) strokePath(ctx, a.neckRightContour);
        }
        if (sil.showShoulders) {
          if (a.shoulderLeftContour.length >= 2) strokePath(ctx, a.shoulderLeftContour);
          if (a.shoulderRightContour.length >= 2) strokePath(ctx, a.shoulderRightContour);
        }
        break;
      }

      case 'clean_line': {
        // Paso 6: parecido y línea limpia — opensketch.onnx local con intensidad regulable en vivo
        const pencil = model.pencil ?? DEFAULT_PENCIL_STYLE;
        const lineInt = pencil.lineIntensity;
        const useNeuralLine = canUseNeuralLine(model);

        if (useNeuralLine) {
          const effMask = getEffMask();
          const roleAlpha = item.role === 'new' ? 1.0 : item.role === 'prior' ? 0.94 : 0.34;
          ctx.save();
          ctx.globalAlpha = roleAlpha;
          drawMaskedOpenSketch(ctx, model, effMask, {
            rgb: [35, 33, 31],
            minDark: 0.045,
            gain: 1.02 * lineInt,
            maxAlpha: Math.round(Math.min(248, 224 * (0.72 + 0.28 * lineInt))),
            usePaperTooth: true,
            clothesScale: 0.84,
            hairScale: 0.90,
            strictBinaryMask: !allZonesEnabled,
            strictContext: opts.strictContext,
          });
          ctx.restore();

          if (item.role !== 'dimmed' && item.role !== 'erase') {
            const drawSubtleCatchlight = (iris: { x: number; y: number; r: number }) => {
              ctx.save();
              ctx.globalAlpha = 0.88 * roleAlpha;
              ctx.fillStyle = '#ffffff';
              ctx.beginPath();
              ctx.arc(iris.x - iris.r * 0.28, iris.y - iris.r * 0.26, Math.max(1.2, iris.r * 0.20), 0, Math.PI * 2);
              ctx.fill();
              ctx.restore();
            };
            drawSubtleCatchlight(f.rightIris);
            drawSubtleCatchlight(f.leftIris);
          }
          break;
        }

        // Respaldo vectorial clásico si opensketch no está disponible o el usuario desplazó la guía
        applyRoleStyle(ctx, item.role, base, 1.0);
        ctx.globalAlpha = Math.min(1, ctx.globalAlpha * lineInt);

        ctx.lineWidth = base * 1.1;
        strokePath(ctx, f.jawContour);

        ctx.save();
        ctx.globalAlpha *= 0.55;
        ctx.lineWidth = base * 0.7;
        strokePath(ctx, f.rightCheekbone);
        strokePath(ctx, f.leftCheekbone);
        ctx.restore();

        ctx.lineWidth = base * 1.35;
        strokePath(ctx, f.rightBrow);
        strokePath(ctx, f.leftBrow);

        const drawCleanEye = (up: Pt[], lo: Pt[], iris: { x: number; y: number; r: number }) => {
          ctx.lineWidth = base * 1.35;
          strokePath(ctx, up);
          const crease: Pt[] = up.slice(1, -1).map(([x, y]) => [x, y - iris.r * 0.65]);
          if (crease.length >= 2) {
            ctx.save();
            ctx.globalAlpha *= 0.5;
            ctx.lineWidth = base * 0.65;
            strokePath(ctx, crease);
            ctx.restore();
          }
          ctx.lineWidth = base * 0.75;
          strokePath(ctx, lo);

          ctx.save();
          ctx.beginPath();
          ctx.moveTo(up[0][0], up[0][1]);
          for (let i = 1; i < up.length; i++) ctx.lineTo(up[i][0], up[i][1]);
          for (let i = lo.length - 1; i >= 0; i--) ctx.lineTo(lo[i][0], lo[i][1]);
          ctx.closePath();
          ctx.clip();

          ctx.lineWidth = base * 0.85;
          ctx.beginPath();
          ctx.arc(iris.x, iris.y, iris.r, 0, Math.PI * 2);
          ctx.stroke();

          ctx.beginPath();
          ctx.arc(iris.x, iris.y, iris.r * 0.42, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(iris.x - iris.r * 0.3, iris.y - iris.r * 0.28, Math.max(1.2, iris.r * 0.24), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };
        drawCleanEye(f.rightEyeUpper, f.rightEyeLower, f.rightIris);
        drawCleanEye(f.leftEyeUpper, f.leftEyeLower, f.leftIris);

        ctx.lineWidth = base * 0.72;
        ctx.save();
        ctx.globalAlpha *= 0.65;
        strokePath(ctx, f.noseBridge);
        ctx.restore();

        ctx.lineWidth = base * 1.0;
        strokePath(ctx, f.noseBase);
        strokePath(ctx, f.noseRightWing);
        strokePath(ctx, f.noseLeftWing);

        ctx.beginPath();
        ctx.ellipse(f.rightNostril[0], f.rightNostril[1], base * 1.35, base * 0.8, 0.2, 0, Math.PI * 2);
        ctx.ellipse(f.leftNostril[0], f.leftNostril[1], base * 1.35, base * 0.8, -0.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.lineWidth = base * 0.95;
        strokePath(ctx, f.mouthUpperOuter);
        ctx.lineWidth = base * 0.85;
        strokePath(ctx, f.mouthLowerOuter);
        ctx.lineWidth = base * 1.25;
        strokePath(ctx, f.mouthParting);

        if (sil.showHair && a.hairLocks.length) {
          ctx.save();
          ctx.globalAlpha *= 0.68;
          ctx.lineWidth = base * 0.78;
          for (const lock of a.hairLocks) strokePath(ctx, lock);
          ctx.restore();
        }
        break;
      }

      case 'value_map': {
        // Paso 7: mapa de 3 valores (luz = papel blanco, medio tono y sombra con grano de papel y balance por zona)
        const pencil = model.pencil ?? DEFAULT_PENCIL_STYLE;
        const contr = pencil.contrast;
        const isStep7 = opts.step === 7;
        const washScale = isStep7 ? 1 : 0.45;
        const effMask = getEffMask();
        const grain = getPaperGrain();

        const off = document.createElement('canvas');
        off.width = a.aw;
        off.height = a.ah;
        try {
          const octx = off.getContext('2d');
          if (!octx) {
            if (opts.strictContext) {
              throw new Error('No se pudo reservar memoria de lienzo para el sombreado.');
            }
          } else {
            const id = octx.createImageData(a.aw, a.ah);
            const d = id.data;
            for (let y = 0; y < a.ah; y++) {
              const row = y * a.aw;
              for (let x = 0; x < a.aw; x++) {
                const i = row + x;
                if (!effMask[i]) continue;
                const band = a.valueBand[i];
                if (band === 0) continue; // luz = conservar papel blanco
                const z = a.zoneMap[i];
                const zScale = z === ZONE_CLOTHES ? 0.68 : z === ZONE_HAIR ? 0.82 : 1.0;
                const baseStrength = (band === 2 ? 0.30 : 0.14) * zScale * (0.75 + 0.25 * contr);
                const textured = pencilWithPaper(Math.min(0.85, baseStrength), x, y, grain);
                const p = i * 4;
                d[p] = 40;
                d[p + 1] = 38;
                d[p + 2] = 36;
                d[p + 3] = Math.round(textured * 220 * washScale);
              }
            }
            octx.putImageData(id, 0, 0);
            ctx.drawImage(off, 0, 0, model.width, model.height);
          }
        } finally {
          off.width = 0;
          off.height = 0;
        }

        if (isStep7) {
          const midContours = allZonesEnabled
            ? a.valueMidContours
            : extractMarchingContours(a.valueBand, effMask, a.aw, a.ah, 1, a.scaleX, a.scaleY, 2);
          const shadowContours = allZonesEnabled
            ? a.valueShadowContours
            : extractMarchingContours(a.valueBand, effMask, a.aw, a.ah, 2, a.scaleX, a.scaleY, 2);

          ctx.strokeStyle = '#5c5852';
          ctx.lineWidth = base * 0.5;
          ctx.globalAlpha = 0.32;
          ctx.beginPath();
          for (const [p0, p1] of midContours) {
            ctx.moveTo(p0[0], p0[1]);
            ctx.lineTo(p1[0], p1[1]);
          }
          ctx.stroke();

          ctx.strokeStyle = '#33302c';
          ctx.lineWidth = base * 0.68;
          ctx.globalAlpha = 0.50;
          ctx.beginPath();
          for (const [p0, p1] of shadowContours) {
            ctx.moveTo(p0[0], p0[1]);
            ctx.lineTo(p1[0], p1[1]);
          }
          ctx.stroke();
        }
        break;
      }

      case 'hatching': {
        // Paso 8: esfumino suave en piel/rostro + sombreado aireado en ropa/cabello + tramas guiadas por ETF
        const pencil = model.pencil ?? DEFAULT_PENCIL_STYLE;
        const soft = pencil.shadingSoftness;
        const contr = pencil.contrast;
        const effMask = getEffMask();
        const grain = getPaperGrain();

        // Más suavidad = más esfumino aterciopelado y tramas más sutiles; menos suavidad = tramas más marcadas
        const washSoftMul = 0.84 + (soft - 0.5) * 0.34;
        const hatchVisMul = Math.max(0.20, Math.min(1.38, 1.48 - soft * 0.78));

        const off = document.createElement('canvas');
        off.width = a.aw;
        off.height = a.ah;
        try {
          const octx = off.getContext('2d');
          if (!octx) {
            if (opts.strictContext) {
              throw new Error('No se pudo reservar memoria de lienzo para el sombreado.');
            }
          } else {
            const id = octx.createImageData(a.aw, a.ah);
            const d = id.data;
            for (let y = 0; y < a.ah; y++) {
              const row = y * a.aw;
              for (let x = 0; x < a.aw; x++) {
                const i = row + x;
                if (!effMask[i]) continue;
                const rawL = a.lumSmooth[i];
                const l = Math.max(0, Math.min(1, 0.5 + (rawL - 0.5) * contr));
                const z = a.zoneMap[i];
                // La piel empieza a modelar suavemente desde 0.76 (conservando ~15-20% de luces puras)
                const cut = z === ZONE_CLOTHES || z === ZONE_HAIR ? LIGHT_CUT : 0.80;
                if (l >= cut) continue;
                const t = (cut - l) / cut;

                let toneStrength: number;
                if (z === ZONE_CLOTHES) {
                  // Ropa ligera y aireada: enmarca el retrato sin empastar ni competir con el rostro
                  toneStrength = Math.pow(t, 1.40) * 0.32 * washSoftMul;
                } else if (z === ZONE_HAIR) {
                  // Cabello luminoso: volumen equilibrado que deja respirar mechones y brillos
                  toneStrength = Math.pow(t, 1.38) * 0.41 * washSoftMul;
                } else {
                  // Rostro, cuello y orejas: esfumino suave y escultórico (mejillas, nariz, sienes, mandíbula)
                  toneStrength = Math.pow(t, 1.15) * 0.56 * washSoftMul;
                }

                const textured = pencilWithPaper(Math.min(0.85, toneStrength), x, y, grain);
                const p = i * 4;
                d[p] = 36;
                d[p + 1] = 34;
                d[p + 2] = 32;
                d[p + 3] = Math.round(textured * 232);
              }
            }
            octx.putImageData(id, 0, 0);
            ctx.drawImage(off, 0, 0, model.width, model.height);
          }
        } finally {
          off.width = 0;
          off.height = 0;
        }

        // Tramas curvas guiadas por ETF equilibradas por zona (más suaves en rostro/ropa para acabado armonioso)
        ctx.strokeStyle = '#2d2b28';
        for (const h of a.hatches) {
          if (h.tier > 2) continue;
          if (!isZoneAllowed(h.zone, sil)) continue;
          const zoneHatchScale =
            h.zone === 'face' ? 0.34 :
            h.zone === 'neck' ? 0.44 :
            h.zone === 'clothes' ? 0.38 :
            h.zone === 'hair' ? 0.46 : 0.42;
          ctx.globalAlpha = Math.min(0.72, h.alpha * zoneHatchScale * hatchVisMul * (0.78 + 0.22 * contr));
          ctx.lineWidth = base * h.weight * 0.50;
          strokePath(ctx, h.pts);
        }
        break;
      }

      case 'finish': {
        // Paso 9: acabado a lápiz armonioso — rostro como punto focal, sombras suaves en ropa/cabello y acentos 6B selectivos
        const pencil = model.pencil ?? DEFAULT_PENCIL_STYLE;
        const lineInt = pencil.lineIntensity;
        const soft = pencil.shadingSoftness;
        const contr = pencil.contrast;
        const effMask = getEffMask();
        const grain = getPaperGrain();
        const useNeuralLine = canUseNeuralLine(model);

        const washSoftMul = 0.84 + (soft - 0.5) * 0.32;
        const hatchVisMul = Math.max(0.20, Math.min(1.38, 1.48 - soft * 0.78));

        const off = document.createElement('canvas');
        off.width = a.aw;
        off.height = a.ah;
        try {
          const octx = off.getContext('2d');
          if (!octx) {
            if (opts.strictContext) {
              throw new Error('No se pudo reservar memoria de lienzo para el sombreado.');
            }
          } else {
            const id = octx.createImageData(a.aw, a.ah);
            const d = id.data;
            for (let y = 0; y < a.ah; y++) {
              const row = y * a.aw;
              for (let x = 0; x < a.aw; x++) {
                const i = row + x;
                if (!effMask[i]) continue;
                const rawL = a.lumSmooth[i];
                const l = Math.max(0, Math.min(1, 0.5 + (rawL - 0.5) * contr));
                const z = a.zoneMap[i];
                const cut = z === ZONE_CLOTHES || z === ZONE_HAIR ? 0.50 : 0.58;
                if (l >= cut) continue;
                const t = (cut - l) / cut;

                let deepStrength: number;
                if (z === ZONE_CLOTHES) {
                  // Ropa ligera en paso 9 (no se oscurece en exceso)
                  deepStrength = Math.pow(t, 1.50) * 0.26 * washSoftMul;
                } else if (z === ZONE_HAIR) {
                  // Cabello con profundidad suave, nunca empastado
                  deepStrength = Math.pow(t, 1.42) * 0.35 * washSoftMul;
                } else {
                  // Oclusiones suaves en rostro y cuello (cuencas, lados de nariz, bajo mentón)
                  deepStrength = Math.pow(t, 1.30) * 0.44 * washSoftMul;
                }

                const textured = pencilWithPaper(Math.min(0.85, deepStrength), x, y, grain);
                const p = i * 4;
                d[p] = 24;
                d[p + 1] = 22;
                d[p + 2] = 20;
                d[p + 3] = Math.round(textured * 235);
              }
            }
            octx.putImageData(id, 0, 0);
            ctx.drawImage(off, 0, 0, model.width, model.height);
          }
        } finally {
          off.width = 0;
          off.height = 0;
        }

        // Pasada de acento 6B de opensketch priorizando el rostro y suavizando ropa/cabello
        if (useNeuralLine) {
          drawMaskedOpenSketch(ctx, model, effMask, {
            rgb: [20, 18, 16],
            minDark: 0.36,
            gain: 1.06 * lineInt * (0.82 + 0.18 * contr),
            maxAlpha: Math.round(Math.min(232, 195 * (0.72 + 0.28 * lineInt))),
            usePaperTooth: false,
            clothesScale: 0.65,
            hairScale: 0.78,
            strictBinaryMask: !allZonesEnabled,
            strictContext: opts.strictContext,
          });
        }

        // Tramas profundas (tier 3) muy selectivas (aisladas con save/restore para no filtrar globalAlpha — M8)
        ctx.save();
        ctx.strokeStyle = '#1c1a18';
        for (const h of a.hatches) {
          if (h.tier !== 3) continue;
          if (!isZoneAllowed(h.zone, sil)) continue;
          const zScale = h.zone === 'clothes' ? 0.30 : h.zone === 'hair' ? 0.42 : 0.48;
          ctx.globalAlpha = Math.min(0.68, h.alpha * zScale * hatchVisMul * (0.78 + 0.22 * contr));
          ctx.lineWidth = base * h.weight * 0.54;
          strokePath(ctx, h.pts);
        }
        ctx.restore();

        if (!useNeuralLine) {
          ctx.save();
          ctx.strokeStyle = '#1c1a18';
          ctx.globalAlpha = Math.min(0.85, 0.50 * lineInt);
          ctx.lineWidth = base * 0.70;
          for (const edge of a.accentEdges) {
            if (!isZoneAllowed(edge.zone, sil)) continue;
            strokePath(ctx, edge.pts);
          }
          ctx.restore();
        }

        // Puntos focales del rostro: pupilas aterciopeladas con brillo blanco nítido
        const finishEye = (up: Pt[], lo: Pt[], iris: { x: number; y: number; r: number }) => {
          ctx.save();
          ctx.globalAlpha = 1;
          if (!useNeuralLine) {
            ctx.strokeStyle = '#151412';
            ctx.globalAlpha = Math.min(1, 0.92 * lineInt);
            ctx.lineWidth = base * 1.6;
            strokePath(ctx, up);
          }

          ctx.beginPath();
          ctx.moveTo(up[0][0], up[0][1]);
          for (let i = 1; i < up.length; i++) ctx.lineTo(up[i][0], up[i][1]);
          for (let i = lo.length - 1; i >= 0; i--) ctx.lineTo(lo[i][0], lo[i][1]);
          ctx.closePath();
          ctx.clip();

          ctx.fillStyle = useNeuralLine ? 'rgba(20,18,16,0.24)' : 'rgba(20,18,16,0.40)';
          ctx.beginPath();
          ctx.arc(iris.x, iris.y, iris.r, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = '#121110';
          ctx.globalAlpha = Math.min(0.96, (useNeuralLine ? 0.68 : 0.92) * (0.82 + 0.18 * contr));
          ctx.beginPath();
          ctx.arc(iris.x, iris.y, iris.r * 0.44, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = 0.96;
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(iris.x - iris.r * 0.28, iris.y - iris.r * 0.26, Math.max(1.4, iris.r * 0.24), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };
        finishEye(f.rightEyeUpper, f.rightEyeLower, f.rightIris);
        finishEye(f.leftEyeUpper, f.leftEyeLower, f.leftIris);

        if (!useNeuralLine) {
          ctx.fillStyle = '#161513';
          ctx.strokeStyle = '#161513';
          ctx.globalAlpha = Math.min(1, 0.88 * lineInt);
          ctx.beginPath();
          ctx.ellipse(f.rightNostril[0], f.rightNostril[1], base * 1.45, base * 0.85, 0.2, 0, Math.PI * 2);
          ctx.ellipse(f.leftNostril[0], f.leftNostril[1], base * 1.45, base * 0.85, -0.2, 0, Math.PI * 2);
          ctx.fill();

          ctx.lineWidth = base * 1.35;
          strokePath(ctx, f.mouthParting);

          if (sil.showHair && a.hairLocks.length) {
            ctx.strokeStyle = '#1a1816';
            ctx.globalAlpha = Math.min(0.85, 0.58 * lineInt);
            ctx.lineWidth = base * 0.88;
            for (const lock of a.hairLocks) strokePath(ctx, lock);
          }
        }
        break;
      }
    }
    ctx.restore();
    };
    if (!allZonesEnabled && MASKED_LAYERS.has(item.id)) {
      withStrictZoneMask(ctx, runLayer);
    } else {
      runLayer(ctx);
    }
  }
  } finally {
    const release = (el: HTMLCanvasElement | null) => {
      if (el) { el.width = 0; el.height = 0; }
    };
    release(disabledMaskCanvas);
    release(layerScratch);
  }

  ctx.restore();
}
