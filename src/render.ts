import { project, type Pose, type SegmentKind } from './loomis';
import {
  buildEffectiveMask,
  extractMarchingContours,
  isZoneAllowed,
  LIGHT_CUT,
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

  for (const item of drawQueue) {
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
        applyRoleStyle(ctx, item.role, base, 1.05);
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
        // Paso 6: parecido y línea limpia (estilo canónico idéntico en capa individual y en paso 9 — A5)
        applyRoleStyle(ctx, item.role, base, 1.0);

        // Contorno facial / mandíbula limpia
        ctx.lineWidth = base * 1.1;
        strokePath(ctx, f.jawContour);

        // Pómulos sutiles
        ctx.save();
        ctx.globalAlpha *= 0.55;
        ctx.lineWidth = base * 0.7;
        strokePath(ctx, f.rightCheekbone);
        strokePath(ctx, f.leftCheekbone);
        ctx.restore();

        // Cejas definidas
        ctx.lineWidth = base * 1.35;
        strokePath(ctx, f.rightBrow);
        strokePath(ctx, f.leftBrow);

        // Ojos: párpado superior más marcado, inferior más suave, iris y mirada
        const drawCleanEye = (up: Pt[], lo: Pt[], iris: { x: number; y: number; r: number }) => {
          ctx.lineWidth = base * 1.35;
          strokePath(ctx, up);
          // Pliegue suave del párpado superior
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

          // Iris y mirada (recortado dentro del ojo)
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

          // Brillo limpio en el ojo
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(iris.x - iris.r * 0.3, iris.y - iris.r * 0.28, Math.max(1.2, iris.r * 0.24), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };
        drawCleanEye(f.rightEyeUpper, f.rightEyeLower, f.rightIris);
        drawCleanEye(f.leftEyeUpper, f.leftEyeLower, f.leftIris);

        // Nariz: puente sutil, aletas y fosas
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

        // Labios definidos (grosor consistente entre paso 6 y capa definitiva)
        ctx.lineWidth = base * 0.95;
        strokePath(ctx, f.mouthUpperOuter);
        ctx.lineWidth = base * 0.85;
        strokePath(ctx, f.mouthLowerOuter);
        ctx.lineWidth = base * 1.25;
        strokePath(ctx, f.mouthParting);

        // Grupos de mechones en el cabello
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
        // Paso 7: mapa de 3 valores (luz = blanco, medio tono, sombra) respetando zonas visibles (A4)
        const isStep7 = opts.step === 7;
        const washScale = isStep7 ? 1 : 0.45;
        const effMask = getEffMask();

        const off = document.createElement('canvas');
        off.width = a.aw;
        off.height = a.ah;
        const octx = off.getContext('2d')!;
        const id = octx.createImageData(a.aw, a.ah);
        const d = id.data;

        for (let i = 0; i < a.aw * a.ah; i++) {
          if (!effMask[i]) continue;
          const band = a.valueBand[i];
          if (band === 0) continue; // luz = dejar en blanco
          const p = i * 4;
          d[p] = 36;
          d[p + 1] = 40;
          d[p + 2] = 46;
          d[p + 3] = Math.round((band === 2 ? 68 : 28) * washScale);
        }
        octx.putImageData(id, 0, 0);
        ctx.drawImage(off, 0, 0, model.width, model.height);

        // Contornos suaves que delimitan las masas de medio tono y sombra en el paso 7
        if (isStep7) {
          const midContours = allZonesEnabled
            ? a.valueMidContours
            : extractMarchingContours(a.valueBand, effMask, a.aw, a.ah, 1, a.scaleX, a.scaleY, 2);
          const shadowContours = allZonesEnabled
            ? a.valueShadowContours
            : extractMarchingContours(a.valueBand, effMask, a.aw, a.ah, 2, a.scaleX, a.scaleY, 2);

          ctx.strokeStyle = '#4c525c';
          ctx.lineWidth = base * 0.55;
          ctx.globalAlpha = 0.38;
          ctx.beginPath();
          for (const [p0, p1] of midContours) {
            ctx.moveTo(p0[0], p0[1]);
            ctx.lineTo(p1[0], p1[1]);
          }
          ctx.stroke();

          ctx.strokeStyle = '#252930';
          ctx.lineWidth = base * 0.78;
          ctx.globalAlpha = 0.62;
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
        // Paso 8: modelado tonal suave + tramas curvas que siguen la forma por zonas (A4, M8, M9)
        const effMask = getEffMask();

        const off = document.createElement('canvas');
        off.width = a.aw;
        off.height = a.ah;
        const octx = off.getContext('2d')!;
        const id = octx.createImageData(a.aw, a.ah);
        const d = id.data;
        for (let i = 0; i < a.aw * a.ah; i++) {
          if (!effMask[i]) continue;
          const l = a.lumSmooth[i];
          if (l >= LIGHT_CUT) continue;
          const t = (LIGHT_CUT - l) / LIGHT_CUT;
          const p = i * 4;
          d[p] = 34; d[p + 1] = 37; d[p + 2] = 43;
          d[p + 3] = Math.round(t * t * 92);
        }
        octx.putImageData(id, 0, 0);
        ctx.drawImage(off, 0, 0, model.width, model.height);

        ctx.strokeStyle = '#23262c';
        for (const h of a.hatches) {
          if (h.tier > 2) continue;
          if (!isZoneAllowed(h.zone, sil)) continue;
          ctx.globalAlpha = h.alpha;
          ctx.lineWidth = base * h.weight * 0.68;
          strokePath(ctx, h.pts);
        }
        break;
      }

      case 'finish': {
        // Paso 9: sombras más profundas (nivel 3), contraste tonal, bordes afinados y brillos conservados (A4)
        const effMask = getEffMask();

        const off = document.createElement('canvas');
        off.width = a.aw;
        off.height = a.ah;
        const octx = off.getContext('2d')!;
        const id = octx.createImageData(a.aw, a.ah);
        const d = id.data;
        for (let i = 0; i < a.aw * a.ah; i++) {
          if (!effMask[i]) continue;
          const l = a.lumSmooth[i];
          if (l >= 0.56) continue;
          const t = (0.56 - l) / 0.56;
          const p = i * 4;
          d[p] = 22; d[p + 1] = 24; d[p + 2] = 29;
          d[p + 3] = Math.round(t * t * 110);
        }
        octx.putImageData(id, 0, 0);
        ctx.drawImage(off, 0, 0, model.width, model.height);

        // Tramas profundas (tier 3)
        ctx.strokeStyle = '#15171b';
        for (const h of a.hatches) {
          if (h.tier !== 3) continue;
          if (!isZoneAllowed(h.zone, sil)) continue;
          ctx.globalAlpha = h.alpha;
          ctx.lineWidth = base * h.weight * 0.78;
          strokePath(ctx, h.pts);
        }

        // Bordes afinados y textura selectiva filtrados por zona visible (A4)
        ctx.strokeStyle = '#181b20';
        ctx.globalAlpha = 0.56;
        ctx.lineWidth = base * 0.78;
        for (const edge of a.accentEdges) {
          if (!isZoneAllowed(edge.zone, sil)) continue;
          strokePath(ctx, edge.pts);
        }

        // Textura selectiva en ojos (pupilas profundas, borde superior y brillos nítidos)
        const finishEye = (up: Pt[], lo: Pt[], iris: { x: number; y: number; r: number }) => {
          ctx.save();
          ctx.strokeStyle = '#111316';
          ctx.fillStyle = '#111316';
          ctx.globalAlpha = 0.96;
          ctx.lineWidth = base * 1.75;
          strokePath(ctx, up);

          ctx.beginPath();
          ctx.moveTo(up[0][0], up[0][1]);
          for (let i = 1; i < up.length; i++) ctx.lineTo(up[i][0], up[i][1]);
          for (let i = lo.length - 1; i >= 0; i--) ctx.lineTo(lo[i][0], lo[i][1]);
          ctx.closePath();
          ctx.clip();

          // Sombra del párpado sobre el iris
          ctx.fillStyle = 'rgba(20,22,26,0.42)';
          ctx.beginPath();
          ctx.arc(iris.x, iris.y, iris.r, 0, Math.PI * 2);
          ctx.fill();

          // Pupila profunda
          ctx.fillStyle = '#0e1013';
          ctx.beginPath();
          ctx.arc(iris.x, iris.y, iris.r * 0.48, 0, Math.PI * 2);
          ctx.fill();

          // Conservación de brillos blancos nítidos
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(iris.x - iris.r * 0.3, iris.y - iris.r * 0.28, Math.max(1.5, iris.r * 0.26), 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        };
        finishEye(f.rightEyeUpper, f.rightEyeLower, f.rightIris);
        finishEye(f.leftEyeUpper, f.leftEyeLower, f.leftIris);

        // Acentos profundos en fosas nasales y línea central de los labios
        ctx.fillStyle = '#14161a';
        ctx.strokeStyle = '#14161a';
        ctx.globalAlpha = 0.92;
        ctx.beginPath();
        ctx.ellipse(f.rightNostril[0], f.rightNostril[1], base * 1.55, base * 0.9, 0.2, 0, Math.PI * 2);
        ctx.ellipse(f.leftNostril[0], f.leftNostril[1], base * 1.55, base * 0.9, -0.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.lineWidth = base * 1.45;
        strokePath(ctx, f.mouthParting);

        // Textura selectiva en mechones principales del cabello
        if (sil.showHair && a.hairLocks.length) {
          ctx.strokeStyle = '#181a1f';
          ctx.globalAlpha = 0.72;
          ctx.lineWidth = base * 0.95;
          for (const lock of a.hairLocks) strokePath(ctx, lock);
        }
        break;
      }
    }
    ctx.restore();
  }

  ctx.restore();
}
