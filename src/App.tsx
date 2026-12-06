import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import './App.css';
import { defaultPose, type Pose } from './loomis';
import { drawGuides } from './render';
import { detectFaces, getLandmarker, type Detection } from './detector';
import { STEPS } from './steps';
import { compositeBlob, download, layersZip } from './exporter';

const MAX_SIDE = 2400; // resolución de trabajo (lado mayor)
const COLORS = [
  { name: 'Azul', value: '#1f6feb' },
  { name: 'Rojo', value: '#e5383b' },
  { name: 'Negro', value: '#111111' },
  { name: 'Blanco', value: '#ffffff' },
];
const ACCENT = '#ff7a00';
const DEBUG = new URLSearchParams(location.search).has('debug');

type Mode = 'guia' | 'vista';
interface View { x: number; y: number; z: number }

function clamp(v: number, a: number, b: number) { return Math.max(a, Math.min(b, v)); }

export default function App() {
  const [photo, setPhoto] = useState<HTMLCanvasElement | null>(null);
  const [photoUrl, setPhotoUrl] = useState<string>('');
  const [detections, setDetections] = useState<Detection[]>([]);
  const [faceIdx, setFaceIdx] = useState(0);
  const [pose, setPose] = useState<Pose | null>(null);
  const [step, setStep] = useState(1);
  const [photoAlpha, setPhotoAlpha] = useState(1);
  const [guideAlpha, setGuideAlpha] = useState(0.9);
  const [color, setColor] = useState(COLORS[0].value);
  const [showHidden, setShowHidden] = useState(true);
  const [showLabels, setShowLabels] = useState(true);
  const [mode, setMode] = useState<Mode>('guia');
  const [view, setView] = useState<View>({ x: 0, y: 0, z: 1 });
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [panelOpen, setPanelOpen] = useState<'paso' | 'ajuste' | 'exportar'>('paso');

  const stageRef = useRef<HTMLDivElement>(null);
  const guideRef = useRef<HTMLCanvasElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const thumbRefs = useRef<(HTMLCanvasElement | null)[]>([]);

  // Ocultar el mensaje de estado tras unos segundos
  useEffect(() => {
    if (!status || busy) return;
    const t = setTimeout(() => setStatus(''), 6000);
    return () => clearTimeout(t);
  }, [status, busy]);

  // Precargar el modelo en segundo plano
  useEffect(() => { getLandmarker().catch(() => {}); }, []);

  // Evitar el zoom de página de Safari con gestos
  useEffect(() => {
    const prevent = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', prevent);
    document.addEventListener('gesturechange', prevent);
    return () => {
      document.removeEventListener('gesturestart', prevent);
      document.removeEventListener('gesturechange', prevent);
    };
  }, []);

  const fitView = useCallback((c: HTMLCanvasElement | null = photo) => {
    const st = stageRef.current;
    if (!st || !c) return;
    const r = st.getBoundingClientRect();
    const z = Math.min(r.width / c.width, r.height / c.height) * 0.96;
    setView({ z, x: (r.width - c.width * z) / 2, y: (r.height - c.height * z) / 2 });
  }, [photo]);

  // Reencuadrar cuando cambie el tamaño del escenario (rotar el iPad, aparecer el panel…)
  useEffect(() => {
    const st = stageRef.current;
    if (!st || typeof ResizeObserver === 'undefined') return;
    let last = '';
    const ro = new ResizeObserver((entries) => {
      const r = entries[0].contentRect;
      const key = `${Math.round(r.width)}x${Math.round(r.height)}`;
      if (key !== last) { last = key; fitView(); }
    });
    ro.observe(st);
    return () => ro.disconnect();
  }, [fitView]);

  // ---------------------------------------------------------------- cargar foto
  const loadImage = useCallback(async (src: string, revoke = false) => {
    setBusy(true);
    setStatus('Cargando foto…');
    try {
      const img = new Image();
      img.decoding = 'async';
      await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('No se pudo abrir la imagen')); img.src = src; });
      const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
      const c = document.createElement('canvas');
      c.width = Math.round(img.naturalWidth * k);
      c.height = Math.round(img.naturalHeight * k);
      c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
      if (revoke) URL.revokeObjectURL(src);
      setPhoto(c);
      setPhotoUrl(c.toDataURL('image/jpeg', 0.92));
      setStep(1);
      setStatus('Buscando la cara…');
      // esperar a que se pinte antes de calcular
      await new Promise((r) => setTimeout(r, 30));
      requestAnimationFrame(() => fitView(c));
      let dets: Detection[] = [];
      try { dets = await detectFaces(c); } catch (e) { console.error(e); setStatus('No se pudo cargar el detector de caras. Coloca la guía a mano.'); }
      setDetections(dets);
      setFaceIdx(0);
      if (dets.length) {
        setPose({ ...dets[0].pose });
        setStatus(dets.length > 1 ? `Encontré ${dets.length} caras. Uso la más grande (puedes cambiarla en Ajuste).` : 'Cara encontrada. Ajusta la guía si hace falta.');
      } else {
        setPose(defaultPose(c.width, c.height));
        setStatus('No encontré ninguna cara. Coloca la guía a mano: arrástrala, pellízcala y usa los deslizadores.');
      }
    } catch (e) {
      setStatus((e as Error).message);
    } finally {
      setBusy(false);
    }
  }, [fitView]);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (f) loadImage(URL.createObjectURL(f), true);
    e.target.value = '';
  };

  // ---------------------------------------------------------------- dibujar guías
  const drawOpts = useMemo(() => ({ color, accent: ACCENT, showHidden, showLabels }), [color, showHidden, showLabels]);

  useEffect(() => {
    const c = guideRef.current;
    if (!c || !photo || !pose) return;
    c.width = photo.width; c.height = photo.height;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    drawGuides(ctx, pose, { ...drawOpts, upTo: step, highlight: step < 9 ? step : undefined, baseWidth: 2.2 / view.z, fontPx: 14 / view.z });
    if (DEBUG && detections[faceIdx]) {
      ctx.fillStyle = '#00e676';
      for (const p of detections[faceIdx].landmarks) { ctx.beginPath(); ctx.arc(p.x * c.width, p.y * c.height, 1.6 / view.z, 0, 7); ctx.fill(); }
      ctx.fillStyle = '#ff1744';
      for (const i of [9, 2, 152, 33, 263, 10, 234, 454]) { const p = detections[faceIdx].landmarks[i]; ctx.beginPath(); ctx.arc(p.x * c.width, p.y * c.height, 4 / view.z, 0, 7); ctx.fill(); }
    }
    (window as unknown as Record<string, unknown>).__loomis = { pose, detections: detections.map((d) => d.pose), step };
  }, [photo, pose, step, drawOpts, view.z, detections, faceIdx]);

  // miniaturas
  useEffect(() => {
    if (!photo || !pose) return;
    const t = setTimeout(() => {
      thumbRefs.current.forEach((c, i) => {
        if (!c) return;
        const s = i + 1;
        const k = 120 / Math.max(photo.width, photo.height);
        c.width = Math.round(photo.width * k); c.height = Math.round(photo.height * k);
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.globalAlpha = 0.35; ctx.drawImage(photo, 0, 0, c.width, c.height); ctx.globalAlpha = 1;
        ctx.save(); ctx.scale(k, k);
        drawGuides(ctx, pose, { color: '#333', accent: ACCENT, showHidden: false, showLabels: false, upTo: s, highlight: s < 9 ? s : undefined, baseWidth: 1.3 / k });
        ctx.restore();
      });
    }, 120);
    return () => clearTimeout(t);
  }, [photo, pose]);

  // ---------------------------------------------------------------- gestos
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const lastGesture = useRef<{ mid: [number, number]; dist: number; ang: number } | null>(null);

  const gestureInfo = () => {
    const p = [...pointers.current.values()];
    if (p.length < 2) return null;
    const [a, b] = p;
    return { mid: [(a.x + b.x) / 2, (a.y + b.y) / 2] as [number, number], dist: Math.hypot(b.x - a.x, b.y - a.y), ang: Math.atan2(b.y - a.y, b.x - a.x) };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!photo) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    lastGesture.current = gestureInfo();
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId);
    if (!prev || !photo) return;
    const cur = { x: e.clientX, y: e.clientY };
    if (pointers.current.size === 1) {
      const dx = cur.x - prev.x, dy = cur.y - prev.y;
      if (mode === 'guia') setPose((p) => (p ? { ...p, cx: p.cx + dx / view.z, cy: p.cy + dy / view.z } : p));
      else setView((v) => ({ ...v, x: v.x + dx, y: v.y + dy }));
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
      if (mode === 'guia') {
        setPose((p) => p ? {
          ...p,
          scale: clamp(p.scale * f, 10, Math.max(photo.width, photo.height)),
          roll: clamp(p.roll - (da * 180) / Math.PI, -90, 90),
          cx: p.cx + dmx / view.z, cy: p.cy + dmy / view.z,
        } : p);
      } else {
        const st = stageRef.current!.getBoundingClientRect();
        const mx = g.mid[0] - st.left, my = g.mid[1] - st.top;
        setView((v) => {
          const z = clamp(v.z * f, 0.05, 20);
          const k = z / v.z;
          return { z, x: mx - (mx - v.x - dmx) * k, y: my - (my - v.y - dmy) * k };
        });
      }
    }
    lastGesture.current = g;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    lastGesture.current = gestureInfo();
  };
  const onWheel = (e: React.WheelEvent) => {
    if (!photo) return;
    const st = stageRef.current!.getBoundingClientRect();
    const mx = e.clientX - st.left, my = e.clientY - st.top;
    const f = Math.exp(-e.deltaY * 0.0015);
    if (mode === 'guia' && !e.ctrlKey) {
      setPose((p) => (p ? { ...p, scale: clamp(p.scale * f, 10, Math.max(photo.width, photo.height)) } : p));
    } else {
      setView((v) => { const z = clamp(v.z * f, 0.05, 20); const k = z / v.z; return { z, x: mx - (mx - v.x) * k, y: my - (my - v.y) * k }; });
    }
  };

  // ---------------------------------------------------------------- exportar
  const style = { color, showHidden: false };
  const doComposite = async () => {
    if (!photo || !pose) return;
    setBusy(true); setStatus('Creando PNG…');
    try {
      const b = await compositeBlob(photo, pose, step, photoAlpha, guideAlpha, style);
      download(b, `loomis_paso${step}.png`);
      setStatus('PNG listo. En el iPad lo encontrarás en Descargas (app Archivos).');
    } finally { setBusy(false); }
  };
  const doShare = async () => {
    if (!photo || !pose) return;
    try {
      const b = await compositeBlob(photo, pose, step, photoAlpha, guideAlpha, style);
      const file = new File([b], `loomis_paso${step}.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file], title: 'Construcción Loomis' });
      else { download(b, file.name); setStatus('Tu navegador no permite compartir; lo he descargado.'); }
    } catch (e) { if ((e as Error).name !== 'AbortError') setStatus((e as Error).message); }
  };
  const doZip = async () => {
    if (!photo || !pose) return;
    setBusy(true);
    try {
      const b = await layersZip(photo, pose, style, (i) => setStatus(`Creando capa ${i} de 9…`));
      download(b, 'loomis_capas_procreate.zip');
      setStatus('ZIP listo: la foto y 9 capas PNG del mismo tamaño. Ábrelo en Archivos y sigue LEEME.txt.');
    } finally { setBusy(false); }
  };

  const autoFit = () => {
    if (detections[faceIdx]) setPose({ ...detections[faceIdx].pose });
    else if (photo) setPose(defaultPose(photo.width, photo.height));
  };
  const nextFace = () => {
    if (detections.length < 2) return;
    const i = (faceIdx + 1) % detections.length;
    setFaceIdx(i); setPose({ ...detections[i].pose });
  };

  const sp = STEPS[step - 1];
  const upd = (k: keyof Pose) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = parseFloat(e.target.value);
    setPose((p) => (p ? { ...p, [k]: v } : p));
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden>◐</span> Loomis paso a paso</div>
        {photo && (
          <div className="progress">
            <div className="progress-label">Paso {step} de 9</div>
            <div className="progress-bar"><div style={{ width: `${(step / 9) * 100}%` }} /></div>
          </div>
        )}
        <div className="top-actions">
          <button className="btn primary" onClick={() => fileRef.current?.click()} disabled={busy}>{photo ? 'Otra foto' : 'Abrir foto'}</button>
        </div>
        <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} data-testid="file" />
      </header>

      <main className={`main ${photo ? '' : 'empty'}`}>
        <div
          className={`stage mode-${mode}`}
          ref={stageRef}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          onWheel={onWheel}
          data-testid="stage"
        >
          {!photo && (
            <div className="welcome">
              <div className="welcome-art" aria-hidden>
                <svg viewBox="0 0 120 140" width="140"><circle cx="60" cy="55" r="45" fill="none" stroke="currentColor" strokeWidth="3" /><ellipse cx="92" cy="55" rx="9" ry="31" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M15 55 Q60 70 105 55" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M60 10 Q52 60 60 132" fill="none" stroke="currentColor" strokeWidth="2.5" /><path d="M33 95 L46 124 L60 132 L74 124 L87 95" fill="none" stroke="currentColor" strokeWidth="2.5" /></svg>
              </div>
              <h1>Dibuja rostros con el método Loomis</h1>
              <p>Elige una foto: detecto la cara en tu dispositivo (la foto no se sube a ningún sitio), coloco la construcción de Loomis encima y te guío en 9 pasos.</p>
              <button className="btn primary big" onClick={() => fileRef.current?.click()} disabled={busy}>Crear desde una foto</button>
              <button className="btn ghost" onClick={() => loadImage(import.meta.env.BASE_URL + 'ejemplo.jpg')} disabled={busy}>Probar con una foto de ejemplo</button>
            </div>
          )}
          {photo && (
            <div className="content" style={{ width: photo.width, height: photo.height, transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})` }}>
              <img src={photoUrl} alt="" draggable={false} style={{ opacity: photoAlpha }} />
              <canvas ref={guideRef} style={{ opacity: guideAlpha }} />
            </div>
          )}
          {photo && (
            <div className="mode-toggle" onPointerDown={(e) => e.stopPropagation()}>
              <button className={mode === 'guia' ? 'on' : ''} onClick={() => setMode('guia')}>Mover guía</button>
              <button className={mode === 'vista' ? 'on' : ''} onClick={() => setMode('vista')}>Mover foto</button>
              <button onClick={() => fitView()}>Centrar</button>
            </div>
          )}
          {status && <div className="status" data-testid="status">{status}</div>}
        </div>

        {photo && pose && (
          <aside className="panel">
            <nav className="tabs">
              <button className={panelOpen === 'paso' ? 'on' : ''} onClick={() => setPanelOpen('paso')}>Pasos</button>
              <button className={panelOpen === 'ajuste' ? 'on' : ''} onClick={() => setPanelOpen('ajuste')}>Ajuste</button>
              <button className={panelOpen === 'exportar' ? 'on' : ''} onClick={() => setPanelOpen('exportar')}>Exportar</button>
            </nav>

            {panelOpen === 'paso' && (
              <section className="step-card">
                <h2><span className="badge">{step}</span> {sp.title}</h2>
                <p>{sp.text}</p>
                <p className="tip">💡 {sp.tip}</p>
                <div className="nav-buttons">
                  <button className="btn" onClick={() => setStep((s) => Math.max(1, s - 1))} disabled={step === 1}>‹ Anterior</button>
                  <button className="btn primary" onClick={() => setStep((s) => Math.min(9, s + 1))} disabled={step === 9}>Siguiente ›</button>
                </div>
              </section>
            )}

            {panelOpen === 'ajuste' && (
              <section className="controls">
                <p className="hint">Con «Mover guía»: arrastra con un dedo para moverla; pellizca para el tamaño; gira dos dedos para ladearla.</p>
                <Slider label="Giro (izq. ↔ der.)" min={-85} max={85} step={1} value={pose.yaw} onChange={upd('yaw')} unit="°" />
                <Slider label="Inclinación (arriba ↕ abajo)" min={-60} max={60} step={1} value={pose.pitch} onChange={upd('pitch')} unit="°" />
                <Slider label="Ladeo" min={-90} max={90} step={1} value={pose.roll} onChange={upd('roll')} unit="°" />
                <Slider label="Tamaño" min={10} max={Math.round(Math.max(photo.width, photo.height) * 0.7)} step={1} value={pose.scale} onChange={upd('scale')} unit="px" />
                <Slider label="Largo nariz → mentón" min={0.7} max={1.45} step={0.01} value={pose.jaw} onChange={upd('jaw')} unit="×" digits={2} />
                <div className="row-buttons">
                  <button className="btn" onClick={autoFit}>{detections.length ? 'Reajustar automático' : 'Reiniciar guía'}</button>
                  {detections.length > 1 && <button className="btn" onClick={nextFace}>Otra cara ({faceIdx + 1}/{detections.length})</button>}
                </div>
                <hr />
                <Slider label="Opacidad de la foto" min={0} max={1} step={0.01} value={photoAlpha} onChange={(e) => setPhotoAlpha(parseFloat(e.target.value))} percent />
                <Slider label="Opacidad de las guías" min={0.1} max={1} step={0.01} value={guideAlpha} onChange={(e) => setGuideAlpha(parseFloat(e.target.value))} percent />
                <div className="colors">
                  <span>Color</span>
                  {COLORS.map((c) => (
                    <button key={c.value} className={`swatch ${color === c.value ? 'on' : ''}`} style={{ background: c.value }} onClick={() => setColor(c.value)} aria-label={c.name} />
                  ))}
                </div>
                <label className="check"><input type="checkbox" checked={showHidden} onChange={(e) => setShowHidden(e.target.checked)} /> Líneas ocultas (punteadas)</label>
                <label className="check"><input type="checkbox" checked={showLabels} onChange={(e) => setShowLabels(e.target.checked)} /> Nombres de las líneas</label>
              </section>
            )}

            {panelOpen === 'exportar' && (
              <section className="controls">
                <button className="btn primary wide" onClick={doZip} disabled={busy}>Capas para Procreate (ZIP)</button>
                <p className="hint">La foto (JPG) y 9 PNG transparentes del mismo tamaño: una capa por paso y la construcción completa.</p>
                <button className="btn wide" onClick={doComposite} disabled={busy}>Imagen combinada (PNG)</button>
                <button className="btn wide" onClick={doShare} disabled={busy}>Compartir imagen… (Fotos, Procreate)</button>
                <p className="hint">La imagen combinada usa el paso actual ({step}) y las opacidades elegidas.</p>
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
              </section>
            )}

            <div className="thumbs" role="tablist" aria-label="Pasos">
              {STEPS.map((s, i) => (
                <button key={i} className={`thumb ${step === i + 1 ? 'on' : ''}`} onClick={() => { setStep(i + 1); setPanelOpen('paso'); }} title={s.title} data-testid={`thumb-${i + 1}`}>
                  <canvas ref={(el) => { thumbRefs.current[i] = el; }} />
                  <span>{i + 1}</span>
                </button>
              ))}
            </div>
          </aside>
        )}
      </main>
    </div>
  );
}

function Slider(p: { label: string; min: number; max: number; step: number; value: number; onChange: (e: React.ChangeEvent<HTMLInputElement>) => void; unit?: string; percent?: boolean; digits?: number }) {
  const shown = p.percent ? `${Math.round(p.value * 100)} %` : `${p.value.toFixed(p.digits ?? 0)}${p.unit ?? ''}`;
  return (
    <label className="slider">
      <span className="slider-head"><span>{p.label}</span><b>{shown}</b></span>
      <input type="range" min={p.min} max={p.max} step={p.step} value={p.value} onChange={p.onChange} />
    </label>
  );
}
