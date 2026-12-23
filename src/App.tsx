import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import { DiffusionPanel } from './DiffusionPanel';
import { useDiffusion } from './useDiffusion';
import { drawDiffusionStep } from './diffusionRender';
import { defaultPose, type Pose } from './loomis';
import { drawGuides, drawPortraitStep } from './render';
import { detectFaces, getLandmarker, type Detection } from './detector';
import { resetSegmenter, segmentPortrait, type MulticlassSegmentation } from './segmenter';
import { disposeSketchWorker, generateOpenSketch, type NeuralSketchMap } from './sketchModel';
import {
  getPortraitGuidance,
  getYawPitchSummary,
  PORTRAIT_STEPS,
  STEPS,
} from './steps';
import {
  compositeBlob,
  download,
  layersZip,
  portraitProcreateZip,
  portraitStepBlob,
} from './exporter';
import {
  analyzePortraitFromBase,
  buildFeatureGeometry,
  buildPortraitModel,
  DEFAULT_PENCIL_STYLE,
  DEFAULT_SILHOUETTE,
  extractBaseImageData,
  type BaseImageData,
  type PencilStyle,
  type PortraitModel,
  type SilhouetteSettings,
} from './portrait';

const COLORS = [
  { name: 'Azul', value: '#1f6feb' },
  { name: 'Rojo', value: '#e5383b' },
  { name: 'Negro', value: '#111111' },
  { name: 'Blanco', value: '#ffffff' },
];
const ACCENT = '#ff7a00';
// B6: restringir datos de diagnóstico exclusivamente a desarrollo o build explícito de diagnóstico
const ENABLE_DEBUG = import.meta.env.DEV || import.meta.env.VITE_ENABLE_DEBUG === '1';

type Tour = 'loomis' | 'retrato' | 'difusion';
const TOURS: Record<Tour, string> = {
  loomis: 'Construcción Loomis', retrato: 'Retrato guiado', difusion: 'Difusión IA',
};
const DIFFUSION_STEPS = [
  ...PORTRAIT_STEPS.slice(0, 5),
  { title: 'Línea limpia IA', action: 'Sigue los bordes de grafito que definen ojos, labios y cabello. Deja abiertas las zonas de luz.' },
  { title: 'Luz y sombra — 3 valores IA', action: 'Agrupa las sombras en tres valores. Reserva el blanco del papel para las luces.' },
  { title: 'Modelado y volumen IA', action: 'Suaviza las transiciones de las mejillas y la frente. Conserva los bordes que dan volumen a la nariz.' },
  { title: 'Acabado final difusión IA', action: 'Compara los acentos oscuros y los reflejos con tu dibujo. En Ajuste puedes afinar el lápiz en vivo.' },
];
type GestureMode = 'guia' | 'vista';
type PortraitViewMode = 'pasos' | 'desplazar';
type CropAspect = 'original' | '3:4' | '4:5' | '1:1';
type PanelTab = 'paso' | 'ajuste' | 'exportar';
type ModelStatus = 'idle' | 'running' | 'ready' | 'fallback';

interface View { x: number; y: number; z: number }
interface CropConfig { aspect: CropAspect; zoom: number; offsetX: number; offsetY: number }
interface NeuralCacheEntry {
  photo: HTMLCanvasElement;
  multiclass: MulticlassSegmentation | null;
  neuralSketch: NeuralSketchMap | null;
  multiclassStatus: ModelStatus;
  opensketchStatus: ModelStatus;
  multiclassInFlight: boolean;
  opensketchInFlight: boolean;
  multiclassError: string;
  opensketchError: string;
  multiclassMs: number;
  opensketchMs: number;
}

const DEFAULT_CROP: CropConfig = { aspect: 'original', zoom: 1, offsetX: 0, offsetY: 0 };

function clamp(v: number, a: number, b: number) { return Math.max(a, Math.min(b, v)); }

/** A2: resolución adaptativa del lienzo de trabajo para contener consumo de RAM en iPad/móvil. */
function getMaxWorkSide(): number {
  if (typeof navigator === 'undefined') return 2400;
  const nav = navigator as Navigator & { deviceMemory?: number };
  const mem = typeof nav.deviceMemory === 'number' ? nav.deviceMemory : 8;
  const ua = nav.userAgent ?? '';
  const isTouchIOS =
    /iPad|iPhone|iPod/i.test(ua) ||
    (/Macintosh/i.test(ua) && typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 1);
  if (mem <= 2) return 1440;
  if (isTouchIOS || mem <= 4) return 1800;
  return 2400;
}

function isIdentityCrop(cfg: CropConfig) {
  return cfg.aspect === 'original' && Math.abs(cfg.zoom - 1) < 1e-4 && Math.abs(cfg.offsetX) < 1e-4 && Math.abs(cfg.offsetY) < 1e-4;
}

function computeCropRect(srcW: number, srcH: number, cfg: CropConfig) {
  let targetRatio = srcW / srcH;
  if (cfg.aspect === '3:4') targetRatio = 3 / 4;
  else if (cfg.aspect === '4:5') targetRatio = 4 / 5;
  else if (cfg.aspect === '1:1') targetRatio = 1;

  let baseW = srcW;
  let baseH = srcH;
  if (srcW / srcH > targetRatio) {
    baseW = srcH * targetRatio;
  } else {
    baseH = srcW / targetRatio;
  }

  const w = Math.max(64, Math.round(baseW / cfg.zoom));
  const h = Math.max(64, Math.round(baseH / cfg.zoom));
  const maxDx = Math.max(0, srcW - w);
  const maxDy = Math.max(0, srcH - h);
  const x = Math.round(clamp((0.5 + cfg.offsetX * 0.5) * maxDx, 0, maxDx));
  const y = Math.round(clamp((0.5 + cfg.offsetY * 0.5) * maxDy, 0, maxDy));
  return { x, y, w, h };
}

function cropCanvas(src: HTMLCanvasElement, cfg: CropConfig): HTMLCanvasElement {
  if (isIdentityCrop(cfg)) return src;
  const r = computeCropRect(src.width, src.height, cfg);
  const c = document.createElement('canvas');
  c.width = r.w;
  c.height = r.h;
  const ctx = c.getContext('2d');
  if (!ctx) {
    c.width = 0;
    c.height = 0;
    throw new Error('No se pudo crear el lienzo de recorte');
  }
  ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
  return c;
}

function canvasToObjectUrl(c: HTMLCanvasElement, quality = 0.92): Promise<string> {
  return new Promise((res, rej) => {
    c.toBlob(
      (b) => (b ? res(URL.createObjectURL(b)) : rej(new Error('No se pudo preparar la vista de la imagen'))),
      'image/jpeg',
      quality
    );
  });
}

function safeRevoke(url: string | null | undefined, keep?: (string | null | undefined)[]) {
  if (!url || !url.startsWith('blob:')) return;
  if (keep?.includes(url)) return;
  URL.revokeObjectURL(url);
}

/** B5: navegación estándar por teclado para patrones ARIA tablist (flechas, Inicio, Fin). */
function handleTabListKeyDown(e: React.KeyboardEvent<HTMLElement>) {
  if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'));
  if (!tabs.length) return;
  const idx = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (idx < 0) return;
  e.preventDefault();
  let nextIdx = idx;
  if (e.key === 'ArrowRight') nextIdx = (idx + 1) % tabs.length;
  else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + tabs.length) % tabs.length;
  else if (e.key === 'Home') nextIdx = 0;
  else if (e.key === 'End') nextIdx = tabs.length - 1;
  tabs[nextIdx].focus();
  tabs[nextIdx].click();
}

function useDrawingSettings() {
  const [silhouette, setSilhouette] = useState<SilhouetteSettings>(DEFAULT_SILHOUETTE);
  const [pencil, setPencil] = useState<PencilStyle>(DEFAULT_PENCIL_STYLE);
  const reset = useCallback(() => {
    setSilhouette(DEFAULT_SILHOUETTE);
    setPencil(DEFAULT_PENCIL_STYLE);
  }, []);
  return { silhouette, setSilhouette, pencil, setPencil, reset };
}

export default function App() {
  const [tour, setTour] = useState<Tour>('loomis');
  const [loomisStep, setLoomisStep] = useState(1);
  const [portraitStep, setPortraitStep] = useState(1);
  const [diffusionStep, setDiffusionStep] = useState(1);
  const isDiffusion = tour === 'difusion';
  const [gestureMode, setGestureMode] = useState<GestureMode>('guia');

  // Foto original + encuadre confirmados
  const [sourcePhoto, setSourcePhoto] = useState<HTMLCanvasElement | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string>('');
  const [cropConfig, setCropConfig] = useState<CropConfig>(DEFAULT_CROP);

  // Estado provisional separado del modal de encuadre
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [draftSourcePhoto, setDraftSourcePhoto] = useState<HTMLCanvasElement | null>(null);
  const [draftSourceUrl, setDraftSourceUrl] = useState<string>('');
  const [draftCropConfig, setDraftCropConfig] = useState<CropConfig>(DEFAULT_CROP);

  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const diffusion = useDiffusion(photo);
  const generationStatus = diffusion.config.provider === 'gemini' ? 'Generando la lámina con Google Gemini…' : 'Generando la lámina…';
  const { cancel: cancelDiffusion, plate } = diffusion;
  const [photoUrl, setPhotoUrl] = useState<string>('');
  const [detections, setDetections] = useState<Detection[]>([]);
  const [faceIdx, setFaceIdx] = useState(0);
  const [pose, setPose] = useState<Pose | null>(null);
  const [committedPose, setCommittedPose] = useState<Pose | null>(null);
  const [basePose, setBasePose] = useState<Pose | null>(null);

  // Ajustes clásicos («Construcción Loomis»)
  const [photoAlpha, setPhotoAlpha] = useState(1);
  const [guideAlpha, setGuideAlpha] = useState(0.9);
  const [color, setColor] = useState(COLORS[0].value);
  const [showHidden, setShowHidden] = useState(true);
  const [showLabels, setShowLabels] = useState(true);

  // Opciones didácticas de «Retrato guiado»
  const [portraitView, setPortraitView] = useState<PortraitViewMode>('pasos');
  const [onlyNew, setOnlyNew] = useState(false);
  const [showConstruction, setShowConstruction] = useState<boolean | null>(null);
  const [showEraseHints, setShowEraseHints] = useState(false);
  const [showThirds, setShowThirds] = useState(true);
  const [comparePhoto, setComparePhoto] = useState(false);
  const [compareAlpha, setCompareAlpha] = useState(0.45);

  // Los ajustes de una lámina IA no deben alterar el retrato local al volver.
  const portraitSettings = useDrawingSettings();
  const diffusionSettings = useDrawingSettings();
  const { reset: resetPortrait } = portraitSettings;
  const { reset: resetDiffusion } = diffusionSettings;
  const { silhouette, setSilhouette, pencil, setPencil } = isDiffusion ? diffusionSettings : portraitSettings;

  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [panelOpen, setPanelOpen] = useState<PanelTab>('paso');
  const [offlineModelsReady, setOfflineModelsReady] = useState<boolean | null>(null);
  const [neuralRetryTick, setNeuralRetryTick] = useState(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const openPhotoBtnRef = useRef<HTMLButtonElement>(null);
  const thumbRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const scrollCanvasRefs = useRef<(HTMLCanvasElement | null)[]>([]);
  const scrollCardRefs = useRef<(HTMLElement | null)[]>([]);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const modalDialogRef = useRef<HTMLDivElement>(null);
  const confirmCropBtnRef = useRef<HTMLButtonElement>(null);
  const prevFocusRef = useRef<HTMLElement | null>(null);

  // M9: poseRef actualizado sincrónicamente en cada mutación de pose (nunca desfasado tras un gesto)
  const poseRef = useRef<Pose | null>(null);
  const photoRef = useRef<HTMLCanvasElement | null>(null);
  const portraitStepRef = useRef(portraitStep);
  const programmaticScrollUntilRef = useRef(0);
  const urlsRef = useRef({ photoUrl: '', sourceUrl: '', draftSourceUrl: '' });

  // M1 & M2: caché WeakMap por identidad de canvas + identificador de generación
  const neuralCacheRef = useRef(new WeakMap<HTMLCanvasElement, NeuralCacheEntry>());

  const [neuralAssets, setNeuralAssets] = useState<NeuralCacheEntry | null>(null);

  useEffect(() => { photoRef.current = photo; }, [photo]);
  useEffect(() => { portraitStepRef.current = portraitStep; }, [portraitStep]);
  useEffect(() => { urlsRef.current = { photoUrl, sourceUrl, draftSourceUrl }; }, [photoUrl, sourceUrl, draftSourceUrl]);

  // Helper puro para actualizar pose y poseRef de forma síncrona (M9)
  const updatePose = useCallback((nextOrFn: Pose | null | ((p: Pose | null) => Pose | null), commit = false) => {
    const next = typeof nextOrFn === 'function' ? nextOrFn(poseRef.current) : nextOrFn;
    poseRef.current = next;
    setPose(next);
    if (commit) setCommittedPose(next);
  }, []);

  const step = tour === 'loomis' ? loomisStep : isDiffusion ? diffusionStep : portraitStep;
  const setStep = useCallback(
    (next: number | ((prev: number) => number)) => {
      if (tour === 'loomis') setLoomisStep(next);
      else if (tour === 'difusion') setDiffusionStep(next);
      else setPortraitStep(next);
    },
    [tour]
  );

  // Limpiar URLs y worker al desmontar (A2)
  useEffect(() => {
    return () => {
      const u = urlsRef.current;
      safeRevoke(u.photoUrl);
      safeRevoke(u.sourceUrl);
      safeRevoke(u.draftSourceUrl);
      disposeSketchWorker();
    };
  }, []);

  // M-R4: verificar los 4 recursos necesarios de Retrato guiado en la caché versionada vigente
  const checkOfflineModels = useCallback(async () => {
    if (typeof caches === 'undefined') return false;
    try {
      const cacheName = 'loomis-retrato-models-v2';
      if (!(await caches.has(cacheName))) return false;
      const cache = await caches.open(cacheName);
      const base = import.meta.env.BASE_URL;
      const hits = await Promise.all([
        cache.match(base + 'models/opensketch.onnx'),
        cache.match(base + 'models/selfie_multiclass_256x256.tflite'),
        cache.match(base + 'ort/ort-wasm-simd-threaded.wasm'),
        cache.match(base + 'ort/ort-wasm-simd-threaded.mjs'),
      ]);
      return hits.every(Boolean);
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    let alive = true;
    checkOfflineModels().then((ready) => {
      if (alive) setOfflineModelsReady(ready);
    });
    return () => { alive = false; };
  }, [checkOfflineModels]);

  // Ocultar mensaje de estado tras unos segundos
  useEffect(() => {
    if (!status || busy) return;
    const t = setTimeout(() => setStatus(''), 6500);
    return () => clearTimeout(t);
  }, [status, busy]);

  // Precargar el detector facial de MediaPipe en segundo plano
  useEffect(() => { getLandmarker().catch(() => {}); }, []);

  // Evitar zoom de página de Safari con gestos dentro del escenario
  useEffect(() => {
    const st = stageRef.current;
    if (!st) return;
    const prevent = (e: Event) => e.preventDefault();
    st.addEventListener('gesturestart', prevent);
    st.addEventListener('gesturechange', prevent);
    return () => {
      st.removeEventListener('gesturestart', prevent);
      st.removeEventListener('gesturechange', prevent);
    };
  }, []);

  const fitView = useCallback((c: HTMLCanvasElement | null = photo) => {
    const st = stageRef.current;
    if (!st || !c) return;
    const r = st.getBoundingClientRect();
    if (r.width < 10 || r.height < 10) return;
    const z = Math.min(r.width / c.width, r.height / c.height) * 0.94;
    setView({ z, x: (r.width - c.width * z) / 2, y: (r.height - c.height * z) / 2 });
  }, [photo]);

  useEffect(() => {
    const st = stageRef.current;
    if (!st || typeof ResizeObserver === 'undefined') return;
    let last = '';
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      const key = Math.round(r.width) + 'x' + Math.round(r.height);
      if (key !== last) { last = key; fitView(); }
    });
    ro.observe(st);
    return () => ro.disconnect();
  }, [fitView]);

  const switchTour = (next: Tour) => {
    setTour(next);
    if (next === 'difusion' && tour !== next) setPanelOpen('paso');
    if (next !== 'loomis') setGestureMode('vista');
    requestAnimationFrame(() => fitView());
  };

  // M10: publicación completamente atómica de fuente, recorte, URL, detecciones y pose
  const applyCroppedCanvas = useCallback(
    async (
      cropped: HTMLCanvasElement,
      opts?: {
        reuseUrl?: string;
        nextSource?: { photo: HTMLCanvasElement; url: string; cropConfig: CropConfig };
      }
    ): Promise<boolean> => {
      setBusy(true);
      cancelDiffusion(true);
      setStatus('Buscando la cara…');

      let nextPhotoUrl = '';
      try {
        nextPhotoUrl = opts?.reuseUrl ?? (await canvasToObjectUrl(cropped, 0.92));

        let dets: Detection[] = [];
        let detectFailed = false;
        try {
          dets = await detectFaces(cropped);
        } catch (e) {
          console.error(e);
          detectFailed = true;
        }

        const nextPose = dets.length ? { ...dets[0].pose } : defaultPose(cropped.width, cropped.height);
        const nextBasePose = dets.length ? { ...dets[0].pose } : null;

        const prevPhotoUrl = urlsRef.current.photoUrl;
        const prevSourceUrl = urlsRef.current.sourceUrl;

        // Publicación atómica: fuente + recorte + geometría en un único bloque tras validar todo
        if (opts?.nextSource) {
          setSourcePhoto(opts.nextSource.photo);
          setSourceUrl(opts.nextSource.url);
          setCropConfig(opts.nextSource.cropConfig);
          setDraftSourcePhoto(null);
          setDraftSourceUrl('');
        }

        // M2: limpiar referencia fuerte previa en neuralAssets al cambiar de foto (incluso en Loomis)
        const cached = neuralCacheRef.current.get(cropped) ?? null;
        setNeuralAssets(cached);

        resetPortrait();
        resetDiffusion();
        setDiffusionStep(1);
        setComparePhoto(false);
        setShowConstruction(null);
        setOnlyNew(false);
        setLoomisStep(1);
        setPortraitStep(1);
        photoRef.current = cropped;
        setPhoto(cropped);
        setPhotoUrl(nextPhotoUrl);
        setDetections(dets);
        setFaceIdx(0);
        updatePose(nextPose, true);
        setBasePose(nextBasePose);

        const keepUrls = [
          nextPhotoUrl,
          opts?.nextSource ? opts.nextSource.url : urlsRef.current.sourceUrl,
          opts?.nextSource ? '' : urlsRef.current.draftSourceUrl,
        ];
        safeRevoke(prevPhotoUrl, keepUrls);
        if (opts?.nextSource) safeRevoke(prevSourceUrl, keepUrls);

        if (detectFailed) {
          setStatus('No se pudo cargar el detector de caras. Coloca la guía a mano en «Ajuste».');
        } else if (dets.length > 1) {
          setStatus('Encontré ' + dets.length + ' caras. Uso la más grande (puedes cambiarla en Ajuste).');
        } else if (dets.length === 1) {
          setStatus('Cara encontrada. Ya puedes practicar o ajustar la guía.');
        } else {
          setStatus('No encontré ninguna cara. Ajusta la esfera y el giro a mano en «Ajuste».');
        }

        requestAnimationFrame(() => fitView(cropped));
        return true;
      } catch (e) {
        if (nextPhotoUrl && nextPhotoUrl !== opts?.reuseUrl) safeRevoke(nextPhotoUrl);
        setStatus('Error al preparar la foto: ' + (e instanceof Error ? e.message : String(e)));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [fitView, updatePose, cancelDiffusion, resetPortrait, resetDiffusion]
  );

  // Cargar una foto nueva
  const loadImage = useCallback(async (src: string, revoke = false, targetTour?: Tour, autoConfirm = false) => {
    setBusy(true);
    cancelDiffusion(true);
    setStatus('Cargando foto…');
    try {
      const img = new Image();
      img.decoding = 'async';
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('No se pudo abrir la imagen'));
        img.src = src;
      });
      const maxSide = getMaxWorkSide();
      const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      const ctx = c.getContext('2d');
      if (!ctx) {
        c.width = 0;
        c.height = 0;
        throw new Error('No se pudo crear el lienzo para la foto');
      }
      ctx.drawImage(img, 0, 0, c.width, c.height);

      const newSourceUrl = await canvasToObjectUrl(c, 0.92);

      if (targetTour) {
        setTour(targetTour);
        if (targetTour === 'retrato') setGestureMode('vista');
      }

      if (autoConfirm) {
        setCropModalOpen(false);
        const ok = await applyCroppedCanvas(c, {
          reuseUrl: newSourceUrl,
          nextSource: { photo: c, url: newSourceUrl, cropConfig: DEFAULT_CROP },
        });
        if (!ok) {
          c.width = 0;
          c.height = 0;
          safeRevoke(newSourceUrl);
        }
      } else {
        const prevDraftUrl = urlsRef.current.draftSourceUrl;
        prevFocusRef.current = document.activeElement as HTMLElement | null;
        setDraftSourcePhoto(c);
        setDraftSourceUrl(newSourceUrl);
        setDraftCropConfig(DEFAULT_CROP);
        setCropModalOpen(true);
        safeRevoke(prevDraftUrl, [urlsRef.current.sourceUrl, urlsRef.current.photoUrl]);
        setStatus('Confirma el encuadre antes de empezar.');
        setBusy(false);
      }
    } catch (e) {
      setStatus(e instanceof Error ? e.message : 'No se pudo abrir la imagen');
      setBusy(false);
    } finally {
      if (revoke) URL.revokeObjectURL(src);
    }
  }, [applyCroppedCanvas, cancelDiffusion]);

  const openCropModal = () => {
    if (!sourcePhoto) return;
    prevFocusRef.current = document.activeElement as HTMLElement | null;
    setDraftSourcePhoto(sourcePhoto);
    setDraftSourceUrl(sourceUrl);
    setDraftCropConfig({ ...cropConfig });
    setCropModalOpen(true);
  };

  // B4: permitir cancelar siempre (incluso en la primera fotografía) y devolver foco
  const cancelCrop = useCallback(() => {
    const discardedDraftUrl = urlsRef.current.draftSourceUrl;
    setCropModalOpen(false);
    setDraftSourcePhoto(null);
    setDraftSourceUrl('');
    safeRevoke(discardedDraftUrl, [urlsRef.current.sourceUrl, urlsRef.current.photoUrl]);
    requestAnimationFrame(() => {
      if (prevFocusRef.current && document.contains(prevFocusRef.current)) {
        prevFocusRef.current.focus();
      } else {
        openPhotoBtnRef.current?.focus();
      }
    });
  }, []);

  // M10: confirmación de encuadre 100 % atómica (sin modificar sourcePhoto/cropConfig si algo falla)
  const confirmCrop = async () => {
    if (!draftSourcePhoto) return;
    const committedSource = draftSourcePhoto;
    const committedUrl = draftSourceUrl;
    const committedCfg = { ...draftCropConfig };

    let cropped: HTMLCanvasElement;
    try {
      cropped = cropCanvas(committedSource, committedCfg);
    } catch (e) {
      setStatus('Error al aplicar el encuadre: ' + (e instanceof Error ? e.message : String(e)));
      return;
    }

    setCropModalOpen(false);
    const reuseUrl = cropped === committedSource ? committedUrl : undefined;
    const ok = await applyCroppedCanvas(cropped, {
      reuseUrl,
      nextSource: { photo: committedSource, url: committedUrl, cropConfig: committedCfg },
    });
    if (!ok && cropped !== committedSource) {
      cropped.width = 0;
      cropped.height = 0;
    }
    requestAnimationFrame(() => prevFocusRef.current?.focus());
  };

  // B4: gestión de foco y tecla Escape siempre disponible en el modal de encuadre
  useEffect(() => {
    if (!cropModalOpen) return;
    const t = requestAnimationFrame(() => confirmCropBtnRef.current?.focus());
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelCrop();
        return;
      }
      if (e.key === 'Tab' && modalDialogRef.current) {
        const focusables = modalDialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => {
      cancelAnimationFrame(t);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [cropModalOpen, cancelCrop]);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) loadImage(URL.createObjectURL(f), true);
    e.target.value = '';
  };

  const rawLandmarks = detections[faceIdx]?.landmarks ?? null;

  // M-R3: liberar motores neuronales tras inactividad prolongada en «Construcción Loomis»
  useEffect(() => {
    if (tour !== 'loomis') return;
    const idleTimer = setTimeout(() => {
      disposeSketchWorker();
      resetSegmenter();
    }, 45_000);
    return () => clearTimeout(idleTimer);
  }, [tour]);

  // A1, H1, M-R2: compartir promesas en curso por identidad de canvas (WeakMap) sin duplicar inferencias al alternar recorridos
  useEffect(() => {
    if (tour === 'loomis' || !photo) return;

    let entry = neuralCacheRef.current.get(photo);
    if (!entry) {
      entry = {
        photo,
        multiclass: null,
        neuralSketch: null,
        multiclassStatus: 'running',
        opensketchStatus: 'idle',
        multiclassInFlight: false,
        opensketchInFlight: false,
        multiclassError: '',
        opensketchError: '',
        multiclassMs: 0,
        opensketchMs: 0,
      };
      neuralCacheRef.current.set(photo, entry);
    }

    if (tour === 'retrato' && entry.opensketchStatus === 'idle') entry.opensketchStatus = 'running';
    setNeuralAssets({ ...entry });

    const jobEntry = entry;
    const isPhotoStillCurrent = () =>
      photoRef.current === photo && neuralCacheRef.current.get(photo) === jobEntry;

    if (jobEntry.multiclassStatus === 'running' && !jobEntry.multiclassInFlight) {
      jobEntry.multiclassInFlight = true;
      segmentPortrait(photo, { isCurrent: isPhotoStillCurrent }).then((res) => {
        jobEntry.multiclassInFlight = false;
        if (!isPhotoStillCurrent() || res.kind === 'cancelled') return;
        jobEntry.multiclass = res.seg;
        jobEntry.multiclassStatus = res.seg ? 'ready' : 'fallback';
        jobEntry.multiclassError = res.error ?? '';
        jobEntry.multiclassMs = res.seg?.inferenceMs ?? 0;
        setNeuralAssets({ ...jobEntry });
        if (res.seg) checkOfflineModels().then((ready) => setOfflineModelsReady(ready));
      });
    }

    if (tour === 'retrato' && jobEntry.opensketchStatus === 'running' && !jobEntry.opensketchInFlight) {
      jobEntry.opensketchInFlight = true;
      generateOpenSketch(photo, { isCurrent: isPhotoStillCurrent }).then((res) => {
        jobEntry.opensketchInFlight = false;
        if (!isPhotoStillCurrent() || res.kind === 'cancelled') return;
        jobEntry.neuralSketch = res.map;
        jobEntry.opensketchStatus = res.map ? 'ready' : 'fallback';
        jobEntry.opensketchError = res.error ?? '';
        jobEntry.opensketchMs = res.map?.inferenceMs ?? 0;
        setNeuralAssets({ ...jobEntry });
        if (res.map) checkOfflineModels().then((ready) => setOfflineModelsReady(ready));
      });
    }
  }, [tour, photo, neuralRetryTick, checkOfflineModels]);

  // M3: reintentar modelos fallidos sin recargar la página (reiniciando worker/segmenter)
  const retryNeuralModels = () => {
    if (!photo) return;
    const cur = neuralCacheRef.current.get(photo);
    if (!cur || cur.multiclassStatus === 'fallback') resetSegmenter();
    if (!cur || cur.opensketchStatus === 'fallback') disposeSketchWorker();
    neuralCacheRef.current.delete(photo);
    setNeuralAssets(null);
    setNeuralRetryTick((t) => t + 1);
  };

  const activeNeural = neuralAssets?.photo === photo ? neuralAssets : null;
  const activeMulticlass = activeNeural?.multiclass ?? null;
  const activeNeuralSketch = tour === 'retrato' ? activeNeural?.neuralSketch ?? null : null;
  const multiclassStatus: ModelStatus = activeNeural?.multiclassStatus ?? (tour !== 'loomis' && photo ? 'running' : 'idle');
  const opensketchStatus: ModelStatus = activeNeural?.opensketchStatus ?? (tour === 'retrato' && photo ? 'running' : 'idle');
  const neuralRunning = tour === 'retrato' && Boolean(photo) && (multiclassStatus === 'running' || opensketchStatus === 'running' || opensketchStatus === 'idle');
  const neuralDegraded = tour === 'retrato' && Boolean(photo) && (multiclassStatus === 'fallback' || opensketchStatus === 'fallback');

  const baseImageData: BaseImageData | null = useMemo(() => {
    if (tour === 'loomis' || !photo) return null;
    try {
      return extractBaseImageData(photo);
    } catch (e) {
      console.error(e);
      return null;
    }
  }, [tour, photo]);

  const analysisPose = committedPose ?? pose;

  const portraitAnalysis = useMemo(() => {
    if (tour === 'loomis' || !photo || !baseImageData || !analysisPose) return null;
    try {
      const feats = buildFeatureGeometry(photo.width, photo.height, analysisPose, basePose, rawLandmarks);
      return analyzePortraitFromBase(
        baseImageData,
        analysisPose,
        feats,
        {
          ...DEFAULT_SILHOUETTE,
          threshold: silhouette.threshold,
          expand: silhouette.expand,
        },
        activeMulticlass
      );
    } catch (e) {
      console.error(e);
      return null;
    }
  }, [tour, photo, baseImageData, analysisPose, basePose, rawLandmarks, silhouette.threshold, silhouette.expand, activeMulticlass]);

  const portraitModel: PortraitModel | null = useMemo(() => {
    if (tour === 'loomis' || !photo || !pose || !portraitAnalysis) return null;
    try {
      return buildPortraitModel(photo, pose, basePose, rawLandmarks, silhouette, portraitAnalysis, activeNeuralSketch, pencil);
    } catch (e) {
      console.error(e);
      return null;
    }
  }, [tour, photo, pose, basePose, rawLandmarks, silhouette, portraitAnalysis, activeNeuralSketch, pencil]);

  const maskReady = multiclassStatus === 'ready' && Boolean(portraitModel?.analysis.usedMulticlass);
  const diffusionBlocked = isDiffusion && (diffusion.running || !maskReady);
  const activePlate = isDiffusion && maskReady ? plate : null;
  const drawOpts = useMemo(() => ({ color, accent: ACCENT, showHidden, showLabels }), [color, showHidden, showLabels]);

  const effectiveShowConstruction = useMemo(() => {
    if (showConstruction !== null) return showConstruction;
    const spec = PORTRAIT_STEPS[portraitStep - 1];
    return !spec.hideGuidesByDefault;
  }, [showConstruction, portraitStep]);

  // Efecto exclusivo para «Construcción Loomis» (B1: mantener escalado original hasta zoom 0.05)
  useEffect(() => {
    if (tour !== 'loomis') return;
    const c = guideRef.current;
    if (!c || !photo || !pose) return;
    c.width = photo.width;
    c.height = photo.height;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);

    const zSafe = Math.max(0.05, view.z);
    drawGuides(ctx, pose, {
      ...drawOpts,
      upTo: loomisStep,
      highlight: loomisStep < 9 ? loomisStep : undefined,
      baseWidth: 2.2 / zSafe,
      fontPx: 14 / zSafe,
    });
    if (ENABLE_DEBUG && rawLandmarks) {
      ctx.fillStyle = '#00e676';
      for (const p of rawLandmarks) {
        ctx.beginPath();
        ctx.arc(p.x * c.width, p.y * c.height, 1.6 / zSafe, 0, 7);
        ctx.fill();
      }
    }
  }, [tour, photo, pose, loomisStep, drawOpts, view.z, rawLandmarks]);

  useEffect(() => {
    const canvas = guideRef.current;
    if (!isDiffusion || !canvas || !portraitModel) return;
    canvas.width = portraitModel.width;
    canvas.height = portraitModel.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawDiffusionStep(ctx, portraitModel, activePlate, { step: diffusionStep, showThirds: true });
  }, [isDiffusion, portraitModel, activePlate, diffusionStep]);

  // Efecto exclusivo para «Retrato guiado»
  useEffect(() => {
    if (tour !== 'retrato' || portraitView !== 'pasos') return;
    const c = guideRef.current;
    if (!c || !photo || !portraitModel) return;
    c.width = photo.width;
    c.height = photo.height;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);

    drawPortraitStep(ctx, portraitModel, {
      step: portraitStep,
      onlyNew,
      showConstruction: effectiveShowConstruction,
      showEraseHints,
      showThirds,
      transparentBg: comparePhoto,
    });
  }, [
    tour,
    portraitView,
    photo,
    portraitModel,
    portraitStep,
    onlyNew,
    effectiveShowConstruction,
    showEraseHints,
    showThirds,
    comparePhoto,
  ]);

  // B6: telemetría global únicamente en DEV o build de diagnóstico explícito
  useEffect(() => {
    if (!ENABLE_DEBUG) return;
    if (!photo || !pose) return;
    (window as unknown as Record<string, unknown>).__loomis = {
      tour,
      step,
      loomisStep,
      portraitStep,
      portraitView,
      pose,
      basePose,
      detections: detections.map((d) => d.pose),
      hasLandmarks: Boolean(rawLandmarks),
      features: portraitModel?.features ?? null,
      hasHair: portraitModel?.analysis.hasHair ?? false,
      neural: activeNeural
        ? {
            multiclass: activeNeural.multiclassStatus,
            opensketch: activeNeural.opensketchStatus,
            multiclassMs: activeNeural.multiclassMs,
            opensketchMs: activeNeural.opensketchMs,
            usedMulticlass: portraitModel?.analysis.usedMulticlass ?? false,
          }
        : null,
      canvasSize: { w: photo.width, h: photo.height },
    };
  }, [photo, pose, basePose, tour, step, loomisStep, portraitStep, portraitView, detections, rawLandmarks, portraitModel, activeNeural]);

  // Miniaturas (A2: comprobar contexto 2D)
  useEffect(() => {
    if (!photo || !pose) return;
    const t = setTimeout(() => {
      thumbRefs.current.forEach((c, i) => {
        if (!c) return;
        const s = i + 1;
        const k = 120 / Math.max(photo.width, photo.height);
        c.width = Math.round(photo.width * k);
        c.height = Math.round(photo.height * k);
        const ctx = c.getContext('2d');
        if (!ctx) return;
        if (tour === 'loomis') {
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, c.width, c.height);
          ctx.globalAlpha = 0.35;
          ctx.drawImage(photo, 0, 0, c.width, c.height);
          ctx.globalAlpha = 1;
          ctx.save();
          ctx.scale(k, k);
          drawGuides(ctx, pose, {
            color: '#333',
            accent: ACCENT,
            showHidden: false,
            showLabels: false,
            upTo: s,
            highlight: s < 9 ? s : undefined,
            baseWidth: 1.3 / k,
          });
          ctx.restore();
        } else if (portraitModel) {
          ctx.save();
          ctx.scale(k, k);
          if (tour === 'difusion') {
            drawDiffusionStep(ctx, portraitModel, activePlate, {
              step: s, showThirds: true, baseWidth: Math.max(1.2 / k, pose.scale * 0.014),
            });
          } else {
            drawPortraitStep(ctx, portraitModel, {
              step: s,
              showThirds,
              showConstruction: !PORTRAIT_STEPS[s - 1].hideGuidesByDefault,
              baseWidth: Math.max(1.2 / k, pose.scale * 0.014),
            });
          }
          ctx.restore();
        }
      });
    }, 100);
    return () => clearTimeout(t);
  }, [photo, pose, tour, portraitModel, showThirds, activePlate]);

  // Vista continua («Desplazar»)
  useEffect(() => {
    if (tour !== 'retrato' || portraitView !== 'desplazar' || !photo || !portraitModel) return;
    let cancelled = false;
    const renderOne = (idx: number) => {
      if (cancelled || idx >= 9) return;
      const c = scrollCanvasRefs.current[idx];
      if (c) {
        const maxScrollSide = 560;
        const k = Math.min(1, maxScrollSide / Math.max(photo.width, photo.height));
        c.width = Math.round(photo.width * k);
        c.height = Math.round(photo.height * k);
        const ctx = c.getContext('2d');
        if (ctx) {
          ctx.save();
          ctx.scale(k, k);
          drawPortraitStep(ctx, portraitModel, {
            step: idx + 1,
            onlyNew,
            showConstruction: showConstruction ?? !PORTRAIT_STEPS[idx].hideGuidesByDefault,
            showEraseHints,
            showThirds,
            transparentBg: comparePhoto,
          });
          ctx.restore();
        }
      }
      requestAnimationFrame(() => renderOne(idx + 1));
    };
    requestAnimationFrame(() => renderOne(0));
    return () => { cancelled = true; };
  }, [tour, portraitView, photo, portraitModel, onlyNew, showConstruction, showEraseHints, showThirds, comparePhoto]);

  // Restaurar paso guardado al montar «Desplazar»
  useEffect(() => {
    if (tour !== 'retrato' || portraitView !== 'desplazar') return;
    const root = scrollContainerRef.current;
    if (!root) return;

    const savedStep = portraitStepRef.current;
    programmaticScrollUntilRef.current = performance.now() + 450;
    const targetCard = scrollCardRefs.current[savedStep - 1];
    if (targetCard) {
      requestAnimationFrame(() => {
        targetCard.scrollIntoView({ behavior: 'auto', block: 'center' });
      });
    }

    if (typeof IntersectionObserver === 'undefined') return;
    const ratios = new Map<number, number>();

    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const s = Number((e.target as HTMLElement).dataset.step);
          if (s >= 1 && s <= 9) {
            ratios.set(s, e.isIntersecting ? e.intersectionRatio : 0);
          }
        }
        if (performance.now() < programmaticScrollUntilRef.current) return;

        const rootRect = root.getBoundingClientRect();
        const rootCenter = rootRect.top + rootRect.height * 0.5;
        let bestStep = -1;
        let bestScore = -Infinity;

        for (const [s, ratio] of ratios.entries()) {
          if (ratio <= 0.05) continue;
          const card = scrollCardRefs.current[s - 1];
          let centerBonus = 0;
          if (card) {
            const cr = card.getBoundingClientRect();
            const cardCenter = cr.top + cr.height * 0.5;
            const dist = Math.abs(cardCenter - rootCenter) / Math.max(1, rootRect.height);
            centerBonus = Math.max(0, 1 - dist) * 0.35;
          }
          const score = ratio + centerBonus;
          if (score > bestScore) {
            bestScore = score;
            bestStep = s;
          }
        }
        if (bestStep > 0) setPortraitStep(bestStep);
      },
      { root, threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] }
    );
    scrollCardRefs.current.forEach((el) => { if (el) io.observe(el); });
    return () => io.disconnect();
  }, [tour, portraitView, photo]);

  const jumpToStep = (targetStep: number) => {
    setStep(targetStep);
    setPanelOpen('paso');
    if (tour === 'retrato' && portraitView === 'desplazar') {
      programmaticScrollUntilRef.current = performance.now() + 650;
      scrollCardRefs.current[targetStep - 1]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  };

  // ---------------------------------------------------------------- gestos (M9: poseRef sincrónico, sin efectos en updaters)
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const lastGesture = useRef<{ mid: [number, number]; dist: number; ang: number } | null>(null);
  const draggingGuideRef = useRef(false);

  const gestureInfo = () => {
    const p = [...pointers.current.values()];
    if (p.length < 2) return null;
    const [a, b] = p;
    return {
      mid: [(a.x + b.x) / 2, (a.y + b.y) / 2] as [number, number],
      dist: Math.hypot(b.x - a.x, b.y - a.y),
      ang: Math.atan2(b.y - a.y, b.x - a.x),
    };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!photo) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    lastGesture.current = gestureInfo();
    if (gestureMode === 'guia') draggingGuideRef.current = true;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !photo) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 1) {
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      if (gestureMode === 'guia') {
        updatePose((p) => (p ? { ...p, cx: p.cx + dx / view.z, cy: p.cy + dy / view.z } : p), false);
      } else {
        setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
      }
      pointers.current.set(e.pointerId, cur);
      return;
    }
    pointers.current.set(e.pointerId, cur);
    const g = gestureInfo();
    const l = lastGesture.current;
    if (g && l && l.dist > 0) {
      const f = g.dist / l.dist;
      let da = g.ang - l.ang;
      if (da > Math.PI) da -= 2 * Math.PI;
      if (da < -Math.PI) da += 2 * Math.PI;
      const dmx = g.mid[0] - l.mid[0], dmy = g.mid[1] - l.mid[1];
      if (gestureMode === 'guia') {
        updatePose(
          (p) =>
            p
              ? {
                  ...p,
                  scale: clamp(p.scale * f, 10, Math.max(photo.width, photo.height)),
                  roll: clamp(p.roll - (da * 180) / Math.PI, -90, 90),
                  cx: p.cx + dmx / view.z,
                  cy: p.cy + dmy / view.z,
                }
              : p,
          false
        );
      } else {
        const st = stageRef.current?.getBoundingClientRect();
        if (st) {
          const mx = g.mid[0] - st.left, my = g.mid[1] - st.top;
          setView((v) => {
            const z = clamp(v.z * f, 0.05, 20);
            const k = z / v.z;
            return { z, x: mx - (mx - v.x - dmx) * k, y: my - (my - v.y - dmy) * k };
          });
        }
      }
    }
    lastGesture.current = g;
  };

  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    lastGesture.current = gestureInfo();
    if (pointers.current.size === 0 && draggingGuideRef.current) {
      draggingGuideRef.current = false;
      if (poseRef.current) setCommittedPose({ ...poseRef.current });
    }
  };

  const onWheel = (e: React.WheelEvent) => {
    if (!photo) return;
    const st = stageRef.current?.getBoundingClientRect();
    if (!st) return;
    const mx = e.clientX - st.left, my = e.clientY - st.top;
    const f = Math.exp(-e.deltaY * 0.0015);
    if (gestureMode === 'guia' && !e.ctrlKey) {
      updatePose(
        (p) => (p ? { ...p, scale: clamp(p.scale * f, 10, Math.max(photo.width, photo.height)) } : p),
        true
      );
    } else {
      setView((v) => {
        const z = clamp(v.z * f, 0.05, 20);
        const k = z / v.z;
        return { z, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k };
      });
    }
  };

  // ---------------------------------------------------------------- exportar (A2 & A3: sin exportaciones provisionales + todo dentro de try)
  const classicStyle = { color, showHidden: false };

  const doClassicComposite = async () => {
    if (!photo || !pose) return;
    setBusy(true); setStatus('Creando PNG…');
    try {
      const b = await compositeBlob(photo, pose, loomisStep, photoAlpha, guideAlpha, classicStyle);
      download(b, 'loomis_paso' + loomisStep + '.png');
      setStatus('PNG listo. En el iPad lo encontrarás en Descargas (app Archivos).');
    } catch (e) {
      setStatus('No se pudo crear el PNG: ' + (e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  };

  const doClassicShare = async () => {
    if (!photo || !pose) return;
    try {
      const b = await compositeBlob(photo, pose, loomisStep, photoAlpha, guideAlpha, classicStyle);
      const file = new File([b], 'loomis_paso' + loomisStep + '.png', { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Construcción Loomis' });
      else { download(b, file.name); setStatus('Tu navegador no permite compartir; lo he descargado.'); }
    } catch (e) { if ((e as Error).name !== 'AbortError') setStatus((e as Error).message); }
  };

  const doClassicZip = async () => {
    if (!photo || !pose) return;
    setBusy(true);
    try {
      const b = await layersZip(photo, pose, classicStyle, (i) => setStatus('Creando capa ' + i + ' de 9…'));
      download(b, 'loomis_capas_procreate.zip');
      setStatus('ZIP clásico listo: la foto y 9 capas PNG del mismo tamaño.');
    } catch (e) {
      setStatus('No se pudo crear el ZIP clásico: ' + (e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  };

  // A2 & A3: congelar snapshot exacto y exigir que los modelos neuronales hayan terminado antes de exportar
  const buildFrozenExportModel = (): { photo: HTMLCanvasElement; model: PortraitModel } | null => {
    if (!photo || !pose || neuralRunning || diffusionBlocked) return null;
    const snapPhoto = photo;
    const snapPose = { ...pose };
    const snapBasePose = basePose ? { ...basePose } : null;
    const snapSil = { ...silhouette };
    const snapPencil = { ...pencil };
    const snapMulticlass = activeMulticlass;
    const snapSketch = activeNeuralSketch;

    if (portraitModel && committedPose === pose) {
      return { photo: snapPhoto, model: portraitModel };
    }
    const base = baseImageData ?? extractBaseImageData(snapPhoto);
    const feats = buildFeatureGeometry(snapPhoto.width, snapPhoto.height, snapPose, snapBasePose, rawLandmarks);
    const exactAnalysis = analyzePortraitFromBase(
      base,
      snapPose,
      feats,
      {
        ...DEFAULT_SILHOUETTE,
        threshold: snapSil.threshold,
        expand: snapSil.expand,
      },
      snapMulticlass
    );
    return {
      photo: snapPhoto,
      model: buildPortraitModel(snapPhoto, snapPose, snapBasePose, rawLandmarks, snapSil, exactAnalysis, snapSketch, snapPencil),
    };
  };

  const doPortraitPng = async () => {
    if (!photo || !pose) return;
    if (neuralRunning) {
      setStatus('Espera un momento a que terminen los modelos neuronales antes de exportar.');
      return;
    }
    const snapStep = step;
    if (diffusionBlocked || (isDiffusion && snapStep > 5 && !activePlate)) return;
    const snapOpts = isDiffusion ? { step: snapStep, showThirds: true, diffusion: activePlate } : {
      step: snapStep,
      onlyNew,
      showConstruction: effectiveShowConstruction,
      showEraseHints,
      showThirds,
      comparePhoto,
      compareAlpha,
    };
    setBusy(true); setStatus('Creando PNG del paso ' + snapStep + '…');
    try {
      const frozen = buildFrozenExportModel();
      if (!frozen) throw new Error('El modelo del retrato todavía no está listo.');
      const b = await portraitStepBlob(frozen.photo, frozen.model, snapOpts);
      const filename = isDiffusion ? 'difusion_ia_paso_0' + snapStep : 'retrato_' + PORTRAIT_STEPS[snapStep - 1].file;
      download(b, filename + '.png');
      setStatus('PNG del paso ' + snapStep + ' listo.');
    } catch (e) {
      setStatus('No se pudo crear el PNG: ' + (e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  };

  const doPortraitZip = async () => {
    if (!photo || !pose) return;
    if (neuralRunning) {
      setStatus('Espera un momento a que terminen los modelos neuronales antes de exportar el ZIP.');
      return;
    }
    if (diffusionBlocked || (isDiffusion && !activePlate)) return;
    const snapShowThirds = isDiffusion || showThirds;
    setBusy(true);
    try {
      const frozen = buildFrozenExportModel();
      if (!frozen) throw new Error('El modelo del retrato todavía no está listo.');
      const b = await portraitProcreateZip(
        frozen.photo,
        frozen.model,
        { showThirds: snapShowThirds, diffusion: activePlate ?? undefined },
        (i, total) => setStatus('Preparando capa ' + i + ' de ' + total + '…')
      );
      download(b, isDiffusion ? 'difusion_ia_procreate.zip' : 'retrato_guiado_procreate.zip');
      setStatus(isDiffusion ? 'ZIP de Difusión IA listo para Procreate.' : 'ZIP de Retrato guiado listo: referencia, capas auxiliares, capas de dibujo y guía.');
    } catch (e) {
      setStatus('No se pudo crear el ZIP para Procreate: ' + (e instanceof Error ? e.message : String(e)));
    } finally { setBusy(false); }
  };

  const autoFit = () => {
    if (detections[faceIdx]) {
      const next = { ...detections[faceIdx].pose };
      updatePose(next, true);
      setBasePose(next);
    } else if (photo) {
      const next = defaultPose(photo.width, photo.height);
      updatePose(next, true);
    }
  };

  const nextFace = () => {
    if (detections.length < 2) return;
    const i = (faceIdx + 1) % detections.length;
    const next = { ...detections[i].pose };
    portraitSettings.setSilhouette(DEFAULT_SILHOUETTE);
    diffusionSettings.setSilhouette(DEFAULT_SILHOUETTE);
    setFaceIdx(i);
    updatePose(next, true);
    setBasePose(next);
    setStatus('Cambiado a cara ' + (i + 1) + ' de ' + detections.length + '.');
    requestAnimationFrame(() => fitView());
  };

  const updPose = (k: keyof Pose) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = parseFloat(e.target.value);
    updatePose((p) => (p ? { ...p, [k]: v } : p), true);
  };

  const classicSp = STEPS[loomisStep - 1];
  const diffusionSp = DIFFUSION_STEPS[diffusionStep - 1];
  const portraitSp = PORTRAIT_STEPS[portraitStep - 1];
  const portraitGuidance = pose
    ? getPortraitGuidance(isDiffusion ? diffusionStep : portraitStep, pose, {
        hasDetection: detections.length > 0,
        hasHair: portraitModel?.analysis.hasHair ?? true,
        showThirds: isDiffusion || showThirds,
      })
    : null;

  const cropPreviewRect = draftSourcePhoto ? computeCropRect(draftSourcePhoto.width, draftSourcePhoto.height, draftCropConfig) : null;
  const licensesHref = import.meta.env.BASE_URL + 'licenses/THIRD_PARTY_NOTICES.txt';

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden>◐</span> Loomis paso a paso</div>

        {photo && (
          <div className="tour-switch" role="tablist" aria-label="Recorrido" onKeyDown={handleTabListKeyDown}>
            {(Object.keys(TOURS) as Tour[]).map(id => (
              <button
                key={id}
                id={'tab-tour-' + id}
                role="tab"
                aria-selected={tour === id}
                aria-controls="tour-content"
                tabIndex={tour === id ? 0 : -1}
                className={tour === id ? 'on' : ''}
                onClick={() => switchTour(id)}
                data-testid={'tour-' + id}
              >
                {TOURS[id]}
              </button>
            ))}
          </div>
        )}

        {photo && (
          <div className="progress">
            <div className="progress-label" data-testid="step-counter">Paso {step} de 9</div>
            <div className="progress-bar"><div style={{ width: (step / 9) * 100 + '%' }} /></div>
          </div>
        )}

        <div className="top-actions">
          {sourcePhoto && (
            <button className="btn ghost-sm" onClick={openCropModal} disabled={busy} data-testid="reopen-crop">
              Encuadre
            </button>
          )}
          <button
            ref={openPhotoBtnRef}
            className="btn primary"
            onClick={() => fileRef.current?.click()}
            disabled={busy}
            data-testid="open-photo"
          >
            {photo ? 'Otra foto' : 'Abrir foto'}
          </button>
        </div>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} data-testid="file" />
      </header>

      <main id="tour-content" role={photo ? 'tabpanel' : undefined} aria-labelledby={photo ? 'tab-tour-' + tour : undefined}
        className={'main ' + (photo ? '' : 'empty')}>
        <div
          className={'stage mode-' + gestureMode + (tour !== 'loomis' ? ' paper-stage' : '')}
          ref={stageRef}
          onPointerDown={tour === 'retrato' && portraitView === 'desplazar' ? undefined : onPointerDown}
          onPointerMove={tour === 'retrato' && portraitView === 'desplazar' ? undefined : onPointerMove}
          onPointerUp={tour === 'retrato' && portraitView === 'desplazar' ? undefined : onPointerUp}
          onPointerCancel={tour === 'retrato' && portraitView === 'desplazar' ? undefined : onPointerUp}
          onWheel={tour === 'retrato' && portraitView === 'desplazar' ? undefined : onWheel}
          data-testid="stage"
          data-multiclass-status={multiclassStatus}
          data-opensketch-status={opensketchStatus}
          data-used-multiclass={String(Boolean(portraitModel?.analysis.usedMulticlass))}
          data-has-hair={String(Boolean(portraitModel?.analysis.hasHair))}
        >
          {!photo && (
            <div className="welcome">
              <div className="welcome-art" aria-hidden>
                <svg viewBox="0 0 120 140" width="132"><circle cx="60" cy="55" r="45" fill="none" stroke="currentColor" strokeWidth="3" /><ellipse cx="92" cy="55" rx="9" ry="31" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M15 55 Q60 70 105 55" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M60 10 Q52 60 60 132" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M33 95 L46 124 L60 132 L74 124 L87 95" fill="none" stroke="currentColor" strokeWidth="2.5" /></svg>
              </div>
              <h1>Dibuja rostros con el método Loomis</h1>
              <p>Elige una foto para practicar con «Construcción Loomis» o «Retrato guiado» en tu dispositivo. En «Difusión IA», solo se envía el recorte al proveedor cuando pulsas «Generar con difusión IA».</p>
              <div className="welcome-actions">
                <button className="btn primary big" onClick={() => fileRef.current?.click()} disabled={busy}>Crear desde una foto</button>
                <button className="btn ghost" onClick={() => loadImage(import.meta.env.BASE_URL + 'ejemplo.jpg', false, 'retrato', true)} disabled={busy} data-testid="try-example-retrato">
                  Probar Retrato guiado (ejemplo)
                </button>
                <button className="btn ghost" onClick={() => loadImage(import.meta.env.BASE_URL + 'ejemplo.jpg', false, 'loomis', true)} disabled={busy} data-testid="try-example-loomis">
                  Probar Construcción Loomis (ejemplo)
                </button>
              </div>
              <a className="license-link" href={licensesHref} target="_blank" rel="noopener noreferrer">
                Licencias y avisos de terceros
              </a>
            </div>
          )}

          {photo && !(tour === 'retrato' && portraitView === 'desplazar') && (
            <div
              className={'content' + (tour !== 'loomis' ? ' paper-sheet' : '')}
              style={{ width: photo.width, height: photo.height, transform: 'translate(' + view.x + 'px, ' + view.y + 'px) scale(' + view.z + ')' }}
            >
              {tour === 'loomis' ? (
                <img src={photoUrl} alt="" draggable={false} style={{ opacity: photoAlpha }} />
              ) : (
                tour === 'retrato' && comparePhoto && <img src={photoUrl} alt="" draggable={false} style={{ opacity: compareAlpha }} />
              )}
              <canvas
                ref={guideRef}
                data-testid="main-canvas"
                style={{ opacity: tour === 'loomis' ? guideAlpha : 1 }}
              />
            </div>
          )}

          {photo && tour === 'retrato' && portraitView === 'desplazar' && (
            <div className="scroll-view" ref={scrollContainerRef} data-testid="scroll-view">
              {PORTRAIT_STEPS.map((ps, idx) => {
                const g = pose
                  ? getPortraitGuidance(ps.step, pose, {
                      hasDetection: detections.length > 0,
                      hasHair: portraitModel?.analysis.hasHair ?? true,
                      showThirds,
                    })
                  : null;
                return (
                  <article
                    key={ps.step}
                    ref={(el) => { scrollCardRefs.current[idx] = el; }}
                    data-step={ps.step}
                    tabIndex={0}
                    role="button"
                    aria-pressed={portraitStep === ps.step}
                    className={'scroll-card' + (portraitStep === ps.step ? ' active' : '')}
                    onClick={() => setPortraitStep(ps.step)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setPortraitStep(ps.step);
                      }
                    }}
                  >
                    <header className="scroll-card-head">
                      <span className="badge">{ps.step}</span>
                      <strong>{ps.title}</strong>
                    </header>
                    <div className="scroll-canvas-wrap" style={{ aspectRatio: photo.width + ' / ' + photo.height }}>
                      {comparePhoto && <img src={photoUrl} alt="" style={{ opacity: compareAlpha }} />}
                      <canvas ref={(el) => { scrollCanvasRefs.current[idx] = el; }} />
                    </div>
                    {g && <p className="scroll-card-desc">{g.action}</p>}
                  </article>
                );
              })}
            </div>
          )}

          {photo && (
            <div className="mode-toggle" onPointerDown={(e) => e.stopPropagation()}>
              {tour === 'retrato' && (
                <>
                  <button
                    className={portraitView === 'pasos' ? 'on' : ''}
                    aria-pressed={portraitView === 'pasos'}
                    onClick={() => setPortraitView('pasos')}
                    data-testid="view-pasos"
                  >
                    Pasos
                  </button>
                  <button
                    className={portraitView === 'desplazar' ? 'on' : ''}
                    aria-pressed={portraitView === 'desplazar'}
                    onClick={() => setPortraitView('desplazar')}
                    data-testid="view-desplazar"
                  >
                    Desplazar
                  </button>
                  {portraitView !== 'desplazar' && <span className="sep" />}
                </>
              )}
              {!(tour === 'retrato' && portraitView === 'desplazar') && (
                <>
                  <button
                    className={gestureMode === 'vista' ? 'on' : ''}
                    aria-pressed={gestureMode === 'vista'}
                    onClick={() => setGestureMode('vista')}
                    data-testid="gesture-vista"
                  >
                    Zoom / mover
                  </button>
                  <button
                    className={gestureMode === 'guia' ? 'on' : ''}
                    aria-pressed={gestureMode === 'guia'}
                    onClick={() => setGestureMode('guia')}
                    data-testid="gesture-guia"
                  >
                    Mover guía
                  </button>
                  <button onClick={() => fitView()}>Centrar</button>
                </>
              )}
            </div>
          )}

          {isDiffusion && !busy && (diffusion.running || (step >= 6 && !activePlate)) ? (
            <div className="status diffusion-status" role="status" data-testid="diffusion-preview">
              {diffusion.running ? generationStatus : 'Vista previa del paso 5. Pulsa «Generar con difusión IA» en Pasos.'}
            </div>
          ) : status && <div className="status" role="status" aria-live="polite" data-testid="status">{status}</div>}
        </div>

        {photo && pose && (
          <aside className="panel">
            <nav className="tabs" role="tablist" aria-label="Panel lateral" onKeyDown={handleTabListKeyDown}>
              <button
                id="tab-panel-paso"
                role="tab"
                aria-selected={panelOpen === 'paso'}
                aria-controls="tabpanel-paso"
                tabIndex={panelOpen === 'paso' ? 0 : -1}
                className={panelOpen === 'paso' ? 'on' : ''}
                onClick={() => setPanelOpen('paso')}
              >
                Pasos
              </button>
              <button
                id="tab-panel-ajuste"
                role="tab"
                aria-selected={panelOpen === 'ajuste'}
                aria-controls="tabpanel-ajuste"
                tabIndex={panelOpen === 'ajuste' ? 0 : -1}
                className={panelOpen === 'ajuste' ? 'on' : ''}
                onClick={() => setPanelOpen('ajuste')}
              >
                Ajuste
              </button>
              <button
                id="tab-panel-exportar"
                role="tab"
                aria-selected={panelOpen === 'exportar'}
                aria-controls="tabpanel-exportar"
                tabIndex={panelOpen === 'exportar' ? 0 : -1}
                className={panelOpen === 'exportar' ? 'on' : ''}
                onClick={() => setPanelOpen('exportar')}
              >
                Exportar
              </button>
            </nav>

            {panelOpen === 'paso' && tour === 'loomis' && (
              <section id="tabpanel-paso" role="tabpanel" aria-labelledby="tab-panel-paso" className="step-card">
                <h2><span className="badge">{loomisStep}</span> {classicSp.title}</h2>
                <p>{classicSp.text}</p>
                <p className="tip">💡 {classicSp.tip}</p>
                <div className="nav-buttons">
                  <button className="btn" onClick={() => setLoomisStep((s) => Math.max(1, s - 1))} disabled={loomisStep === 1}>‹ Anterior</button>
                  <button className="btn primary" onClick={() => setLoomisStep((s) => Math.min(9, s + 1))} disabled={loomisStep === 9}>Siguiente ›</button>
                </div>
              </section>
            )}

            {panelOpen === 'paso' && isDiffusion && portraitGuidance && (
              <section id="tabpanel-paso" role="tabpanel" aria-labelledby="tab-panel-paso" className="step-card diffusion-card">
                <h2><span className="badge">{step}</span> {diffusionSp.title}</h2>
                <p>{'action' in diffusionSp ? diffusionSp.action : portraitGuidance.action}</p>
                <div className="nav-buttons">
                  <button className="btn" onClick={() => jumpToStep(step - 1)} disabled={step === 1} data-testid="btn-prev">‹ Anterior</button>
                  <button className="btn primary" onClick={() => jumpToStep(step + 1)} disabled={step === 9} data-testid="btn-next">Siguiente ›</button>
                </div>
                {!maskReady && (
                  <div className="degraded-banner" role="status">
                    {multiclassStatus === 'running' ? 'Preparando la silueta con Multiclass…' :
                      multiclassStatus === 'fallback' ? 'No se pudo cargar Multiclass.' :
                        'Multiclass no ha encontrado el sujeto. Revisa la guía o cambia el encuadre.'}
                    {multiclassStatus === 'fallback' && <button className="btn" onClick={retryNeuralModels}>Reintentar segmentación</button>}
                  </div>
                )}
                <DiffusionPanel diffusion={diffusion} disabled={busy || !maskReady} />
              </section>
            )}

            {panelOpen === 'paso' && tour === 'retrato' && portraitGuidance && (
              <section id="tabpanel-paso" role="tabpanel" aria-labelledby="tab-panel-paso" className="step-card portrait-card">
                <div className="step-meta">
                  <span className="pose-pill">{getYawPitchSummary(pose)}</span>
                  {neuralRunning && (
                    <span className="info-pill" data-testid="neural-running-pill">Preparando trazos a lápiz…</span>
                  )}
                  {portraitModel && portraitModel.features.alignmentDrift > 0.25 && (
                    <span className="warn-pill">Guía movida respecto a la foto</span>
                  )}
                </div>

                {neuralDegraded && (
                  <div className="degraded-banner" role="status" data-testid="neural-degraded">
                    <span>
                      Modo simplificado activo: no se pudo cargar{' '}
                      {multiclassStatus === 'fallback' && opensketchStatus === 'fallback'
                        ? 'Multiclass ni OpenSketch'
                        : multiclassStatus === 'fallback'
                          ? 'la segmentación Multiclass'
                          : 'el modelo de línea OpenSketch'}
                      .
                    </span>
                    <button className="btn ghost-sm" onClick={retryNeuralModels} data-testid="retry-neural">
                      Reintentar modelos
                    </button>
                  </div>
                )}

                <h2><span className="badge">{portraitStep}</span> {portraitSp.title}</h2>

                <div className="practice-chips">
                  <button
                    className={'chip' + (onlyNew ? ' on' : '')}
                    aria-pressed={onlyNew}
                    onClick={() => setOnlyNew((v) => !v)}
                    data-testid="toggle-only-new"
                  >
                    Solo lo nuevo
                  </button>
                  <button
                    className={'chip' + (effectiveShowConstruction ? ' on' : '')}
                    aria-pressed={effectiveShowConstruction}
                    disabled={portraitStep === 1}
                    title={portraitStep === 1 ? 'En el paso 1 no hay guías anteriores que ocultar' : undefined}
                    onClick={() => setShowConstruction(!effectiveShowConstruction)}
                    data-testid="toggle-construction"
                  >
                    Ver construcción
                  </button>
                  <button
                    className={'chip' + (comparePhoto ? ' on' : '')}
                    aria-pressed={comparePhoto}
                    onClick={() => setComparePhoto((v) => !v)}
                    data-testid="toggle-compare"
                  >
                    Comparar con la foto
                  </button>
                  {(portraitStep === 3 || portraitStep === 4) && (
                    <button
                      className={'chip' + (showThirds ? ' on' : '')}
                      aria-pressed={showThirds}
                      onClick={() => setShowThirds((v) => !v)}
                      data-testid="toggle-thirds"
                    >
                      Tercios
                    </button>
                  )}
                  {portraitStep >= 6 && (
                    <button
                      className={'chip' + (showEraseHints ? ' on' : '')}
                      aria-pressed={showEraseHints}
                      onClick={() => setShowEraseHints((v) => !v)}
                      data-testid="toggle-erase"
                    >
                      Líneas a borrar
                    </button>
                  )}
                </div>

                {comparePhoto && (
                  <div className="compare-slider">
                    <Slider
                      label="Foto de comparación"
                      min={0.15}
                      max={0.85}
                      step={0.05}
                      value={compareAlpha}
                      onChange={(e) => setCompareAlpha(parseFloat(e.target.value))}
                      percent
                    />
                  </div>
                )}

                <div className="guide-blocks">
                  <div className="guide-block">
                    <span className="guide-label">Qué trazar</span>
                    <p>{portraitGuidance.action}</p>
                  </div>
                  <div className="guide-block">
                    <span className="guide-label">Por qué va ahí</span>
                    <p>{portraitGuidance.explanation}</p>
                  </div>
                  <div className="guide-block check-block">
                    <span className="guide-label">Comprueba en tu hoja</span>
                    <p>{portraitGuidance.check}</p>
                  </div>
                  {portraitGuidance.poseNote && (
                    <p className="tip">ℹ️ {portraitGuidance.poseNote}</p>
                  )}
                </div>

                <div className="nav-buttons">
                  <button className="btn" onClick={() => jumpToStep(Math.max(1, portraitStep - 1))} disabled={portraitStep === 1} data-testid="btn-prev">
                    ‹ Anterior
                  </button>
                  <button className="btn primary" onClick={() => jumpToStep(Math.min(9, portraitStep + 1))} disabled={portraitStep === 9} data-testid="btn-next">
                    Siguiente ›
                  </button>
                </div>
              </section>
            )}

            {panelOpen === 'ajuste' && (
              <section id="tabpanel-ajuste" role="tabpanel" aria-labelledby="tab-panel-ajuste" className="controls">
                <p className="hint">
                  Con «Zoom / mover» amplías sin mover la guía por accidente. Activa «Mover guía» para arrastrar, pellizcar o ladear la esfera.
                </p>
                {detections.length === 0 && (
                  <p className="tip">
                    Sin detección facial: coloca el centro de la esfera sobre el cráneo, ajusta giro, inclinación y largo de mandíbula.
                  </p>
                )}
                <Slider label="Giro (izq. ↔ der.)" min={-85} max={85} step={1} value={pose.yaw} onChange={updPose('yaw')} unit="°" />
                <Slider label="Inclinación (arriba ↕ abajo)" min={-60} max={60} step={1} value={pose.pitch} onChange={updPose('pitch')} unit="°" />
                <Slider label="Ladeo" min={-90} max={90} step={1} value={pose.roll} onChange={updPose('roll')} unit="°" />
                <Slider label="Tamaño" min={10} max={Math.round(Math.max(photo.width, photo.height) * 0.7)} step={1} value={pose.scale} onChange={updPose('scale')} unit="px" />
                <Slider label="Largo nariz → mentón" min={0.7} max={1.45} step={0.01} value={pose.jaw} onChange={updPose('jaw')} unit="×" digits={2} />
                <div className="row-buttons">
                  <button className="btn" onClick={autoFit}>{detections.length ? 'Reajustar automático' : 'Reiniciar guía'}</button>
                  {detections.length > 1 && (
                    <button className="btn" onClick={nextFace} data-testid="btn-next-face">
                      Otra cara ({faceIdx + 1}/{detections.length})
                    </button>
                  )}
                </div>

                {tour === 'loomis' ? (
                  <>
                    <hr />
                    <Slider label="Opacidad de la foto" min={0} max={1} step={0.01} value={photoAlpha} onChange={(e) => setPhotoAlpha(parseFloat(e.target.value))} percent />
                    <Slider label="Opacidad de las guías" min={0.1} max={1} step={0.01} value={guideAlpha} onChange={(e) => setGuideAlpha(parseFloat(e.target.value))} percent />
                    <div className="colors">
                      <span>Color</span>
                      {COLORS.map((c) => (
                        <button key={c.value} className={'swatch ' + (color === c.value ? 'on' : '')} aria-pressed={color === c.value} style={{ background: c.value }} onClick={() => setColor(c.value)} aria-label={c.name} />
                      ))}
                    </div>
                    <label className="check"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Mostrar líneas del lado oculto</label>
                    <label className="check"><input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> Mostrar etiquetas (cejas, nariz…)</label>
                  </>
                ) : (
                  <>
                    <hr />
                    <p className="hint"><strong>Acabado a lápiz (pasos 6–9)</strong>: ajusta en vivo la fuerza del grafito, el esfumino y el contraste para esta foto.</p>
                    <Slider
                      label="Intensidad de línea"
                      min={0.5}
                      max={1.5}
                      step={0.05}
                      value={pencil.lineIntensity}
                      onChange={(e) => setPencil((p) => ({ ...p, lineIntensity: parseFloat(e.target.value) }))}
                      percent
                      testId="slider-line-intensity"
                    />
                    <Slider
                      label="Suavidad del sombreado"
                      min={0.5}
                      max={1.5}
                      step={0.05}
                      value={pencil.shadingSoftness}
                      onChange={(e) => setPencil((p) => ({ ...p, shadingSoftness: parseFloat(e.target.value) }))}
                      percent
                      testId="slider-shading-softness"
                    />
                    <Slider
                      label="Contraste"
                      min={0.6}
                      max={1.4}
                      step={0.05}
                      value={pencil.contrast}
                      onChange={(e) => setPencil((p) => ({ ...p, contrast: parseFloat(e.target.value) }))}
                      percent
                      testId="slider-contrast"
                    />
                    <div className="row-buttons">
                      <button
                        className="btn"
                        data-testid="reset-pencil"
                        onClick={() => setPencil(DEFAULT_PENCIL_STYLE)}
                      >
                        Restablecer lápiz
                      </button>
                    </div>
                    <hr />
                    <p className="hint"><strong>Silueta y zonas (pasos 5–9)</strong>: ajusta si el cabello o la ropa se confunden con el fondo, u oculta zonas fuera de plano.</p>
                    <Slider
                      label="Separación del fondo"
                      min={-0.35}
                      max={0.35}
                      step={0.05}
                      value={silhouette.threshold}
                      onChange={(e) => setSilhouette((s) => ({ ...s, threshold: parseFloat(e.target.value) }))}
                      digits={2}
                    />
                    <Slider
                      label="Ajuste del borde"
                      min={-0.25}
                      max={0.25}
                      step={0.05}
                      value={silhouette.expand}
                      onChange={(e) => setSilhouette((s) => ({ ...s, expand: parseFloat(e.target.value) }))}
                      digits={2}
                    />
                    <div className="zone-checks">
                      <label className="check"><input type="checkbox" data-testid="zone-hair" checked={silhouette.showHair} onChange={(e) => setSilhouette((s) => ({ ...s, showHair: e.target.checked }))} /> Cabello</label>
                      <label className="check"><input type="checkbox" data-testid="zone-ears" checked={silhouette.showEars} onChange={(e) => setSilhouette((s) => ({ ...s, showEars: e.target.checked }))} /> Orejas</label>
                      <label className="check"><input type="checkbox" data-testid="zone-neck" checked={silhouette.showNeck} onChange={(e) => setSilhouette((s) => ({ ...s, showNeck: e.target.checked }))} /> Cuello</label>
                      <label className="check"><input type="checkbox" data-testid="zone-shoulders" checked={silhouette.showShoulders} onChange={(e) => setSilhouette((s) => ({ ...s, showShoulders: e.target.checked }))} /> Hombros / ropa</label>
                    </div>
                  </>
                )}
              </section>
            )}

            {panelOpen === 'exportar' && tour === 'loomis' && (
              <section id="tabpanel-exportar" role="tabpanel" aria-labelledby="tab-panel-exportar" className="controls">
                <button className="btn primary big" onClick={doClassicZip} disabled={busy} data-testid="export-classic-zip">
                  Capas para Procreate (ZIP)
                </button>
                <p className="hint">Descarga la foto + 9 PNG transparentes del tamaño exacto del encuadre, listas para importar en Procreate.</p>
                <div className="row-buttons">
                  <button className="btn" onClick={doClassicComposite} disabled={busy}>Guardar PNG paso {loomisStep}</button>
                  <button className="btn" onClick={doClassicShare} disabled={busy}>Compartir</button>
                </div>
                <p className="hint">La imagen combinada usa el paso actual ({loomisStep}) y las opacidades elegidas.</p>
                <details>
                  <summary>Cómo llevarlo a Procreate</summary>
                  <ol>
                    <li>Toca «Capas para Procreate» y descarga el ZIP.</li>
                    <li>En Archivos › Descargas, toca el ZIP para descomprimirlo.</li>
                    <li>En la galería de Procreate: Importar › 00_foto.jpg.</li>
                    <li>En el lienzo: Acciones › Añadir › Insertar un archivo, y elige las capas de los pasos.</li>
                    <li>Baja la opacidad de la foto y dibuja en una capa nueva, encendiendo los pasos uno a uno.</li>
                  </ol>
                </details>
                <hr />
                <a className="license-link" href={licensesHref} target="_blank" rel="noopener noreferrer">
                  Licencias y avisos de terceros
                </a>
              </section>
            )}

            {panelOpen === 'exportar' && isDiffusion && (
              <section id="tabpanel-exportar" role="tabpanel" aria-labelledby="tab-panel-exportar" className="controls">
                {!activePlate && <p className="tip" role="status" data-testid="export-wait-notice">
                  {diffusion.running ? 'Espera a que termine la generación.' : !maskReady ?
                    'Para exportar necesitas la segmentación Multiclass. Revisa el estado en Pasos.' :
                    'Para exportar el ZIP y los pasos 6–9, pulsa «Generar con difusión IA» en Pasos.'}
                </p>}
                <button className="btn primary big" onClick={doPortraitZip} disabled={busy || diffusionBlocked || !activePlate}
                  data-testid="export-diffusion-zip">ZIP Difusión IA para Procreate</button>
                <p className="hint">Incluye la referencia, las nueve capas, el acabado sobre blanco y la guía de Procreate.
                  Para ver el acabado, deja solo las capas 05, 06, 08 y 09 sobre blanco.</p>
                <button className="btn big" onClick={doPortraitPng} disabled={busy || diffusionBlocked || (step > 5 && !activePlate)}
                  data-testid="export-diffusion-png">Guardar PNG paso {step}</button>
              </section>
            )}

            {panelOpen === 'exportar' && tour === 'retrato' && (
              <section id="tabpanel-exportar" role="tabpanel" aria-labelledby="tab-panel-exportar" className="controls">
                {neuralRunning && (
                  <p className="tip" role="status" data-testid="export-wait-notice">
                    ⏳ Preparando segmentación y trazos neuronales para exportar con la calidad definitiva…
                  </p>
                )}
                {neuralDegraded && (
                  <div className="degraded-banner" role="status">
                    <span>Exportación en modo simplificado (un modelo neuronal no respondió).</span>
                    <button className="btn ghost-sm" onClick={retryNeuralModels}>Reintentar</button>
                  </div>
                )}
                <button
                  className="btn primary big"
                  onClick={doPortraitZip}
                  disabled={busy || neuralRunning}
                  data-testid="export-portrait-zip"
                >
                  {neuralRunning ? 'Preparando trazos para ZIP…' : 'ZIP Retrato para Procreate'}
                </button>
                <p className="hint">
                  Incluye la foto recortada, 4 capas auxiliares transparentes (01–04), 5 capas de dibujo y sombreado separadas (05–09), el acabado final sobre blanco y la guía de qué capas apagar.
                </p>
                <div className="row-buttons">
                  <button
                    className="btn"
                    onClick={doPortraitPng}
                    disabled={busy || neuralRunning}
                    data-testid="export-portrait-png"
                  >
                    {neuralRunning ? 'Esperando modelos…' : 'Guardar PNG paso ' + portraitStep}
                  </button>
                </div>
                <details open>
                  <summary>Capas separadas en Procreate</summary>
                  <ol>
                    <li>Importa <code>00_foto_referencia.jpg</code> para fijar el tamaño exacto ({photo.width}×{photo.height} px).</li>
                    <li>Inserta las capas 01 a 09 encima; todas encajan al píxel.</li>
                    <li>Al llegar a la línea limpia (paso 6), apaga <code>01_aux</code> a <code>04_aux</code>. En el paso 8 deja <code>07_sombra_mapa_3_valores.png</code> al ~45 % y apágala en el paso 9 para reconstruir exactamente <code>10_acabado_final_sobre_blanco.png</code>.</li>
                  </ol>
                </details>
                <hr />
                <div className="panel-footer-meta">
                  <span className="offline-pill" data-testid="offline-badge">
                    {offlineModelsReady === true
                      ? '✓ Modelos de Retrato disponibles sin conexión'
                      : '☁ Modelos de Retrato se guardan offline al usarlos'}
                  </span>
                  <a className="license-link" href={licensesHref} target="_blank" rel="noopener noreferrer">
                    Licencias y avisos de terceros
                  </a>
                </div>
              </section>
            )}

            <div className="thumbs" role="tablist" aria-label="Pasos" onKeyDown={handleTabListKeyDown}>
              {(tour === 'loomis' ? STEPS : isDiffusion ? DIFFUSION_STEPS : PORTRAIT_STEPS).map((s, i) => (
                <button
                  key={i}
                  role="tab"
                  aria-selected={step === i + 1}
                  tabIndex={step === i + 1 ? 0 : -1}
                  className={'thumb ' + (step === i + 1 ? 'on' : '')}
                  onClick={() => jumpToStep(i + 1)}
                  title={s.title}
                  data-testid={'thumb-' + (i + 1)}
                >
                  <canvas ref={(el) => { thumbRefs.current[i] = el; }} />
                  <span>{i + 1}</span>
                </button>
              ))}
            </div>
          </aside>
        )}
      </main>

      {cropModalOpen && draftSourcePhoto && cropPreviewRect && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Confirmar encuadre" data-testid="crop-modal">
          <div className="crop-dialog" ref={modalDialogRef}>
            <h2>Confirmar encuadre</h2>
            <p className="hint">Este mismo encuadre se usará en pantalla, miniaturas y exportaciones a Procreate.</p>
            <div className="crop-preview">
              <div className="crop-img-wrap">
                <img src={draftSourceUrl} alt="Vista previa del encuadre" />
                <div
                  className="crop-box"
                  style={{
                    left: (cropPreviewRect.x / draftSourcePhoto.width) * 100 + '%',
                    top: (cropPreviewRect.y / draftSourcePhoto.height) * 100 + '%',
                    width: (cropPreviewRect.w / draftSourcePhoto.width) * 100 + '%',
                    height: (cropPreviewRect.h / draftSourcePhoto.height) * 100 + '%',
                  }}
                />
              </div>
            </div>
            <div className="crop-aspects">
              {(['original', '3:4', '4:5', '1:1'] as CropAspect[]).map((asp) => (
                <button
                  key={asp}
                  className={'chip' + (draftCropConfig.aspect === asp ? ' on' : '')}
                  aria-pressed={draftCropConfig.aspect === asp}
                  onClick={() => setDraftCropConfig((c) => ({ ...c, aspect: asp }))}
                >
                  {asp === 'original' ? 'Original' : asp}
                </button>
              ))}
            </div>
            <Slider label="Acercar encuadre" min={1} max={2.2} step={0.05} value={draftCropConfig.zoom} onChange={(e) => setDraftCropConfig((c) => ({ ...c, zoom: parseFloat(e.target.value) }))} unit="×" digits={2} />
            <Slider label="Mover horizontal" min={-1} max={1} step={0.05} value={draftCropConfig.offsetX} onChange={(e) => setDraftCropConfig((c) => ({ ...c, offsetX: parseFloat(e.target.value) }))} digits={2} />
            <Slider label="Mover vertical" min={-1} max={1} step={0.05} value={draftCropConfig.offsetY} onChange={(e) => setDraftCropConfig((c) => ({ ...c, offsetY: parseFloat(e.target.value) }))} digits={2} />
            <div className="row-buttons">
              <button className="btn" onClick={cancelCrop} data-testid="cancel-crop">Cancelar</button>
              <button className="btn primary" ref={confirmCropBtnRef} onClick={confirmCrop} data-testid="confirm-crop">Confirmar encuadre</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Slider(p: { label: string; min: number; max: number; step: number; value: number; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; unit?: string; percent?: boolean; digits?: number; testId?: string }) {
  const shown = p.percent ? Math.round(p.value * 100) + ' %' : p.value.toFixed(p.digits ?? 0) + (p.unit ?? '');
  return (
    <label className="slider">
      <span className="slider-head"><span>{p.label}</span><b>{shown}</b></span>
      <input type="range" data-testid={p.testId} min={p.min} max={p.max} step={p.step} value={p.value} onChange={p.onChange} />
    </label>
  );
}
