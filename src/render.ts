import { project, type Pose } from './loomis';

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
    // centro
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
    ctx.font = `600 ${fs}px system-ui, -apple-system, sans-serif`;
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
