// Construcción Loomis paramétrica — geometría propia (sin código de terceros).
// Marco local de la cabeza: radio de la esfera = 1, X = derecha de la imagen
// (con la cara de frente), Y = arriba, Z = hacia el observador.

export type Vec3 = [number, number, number];
export type Mat3 = number[][]; // fila-mayor 3x3

export interface Pose {
  cx: number; // centro de la esfera en px de imagen
  cy: number;
  scale: number; // radio de la esfera en px
  yaw: number; // grados: + = la cara mira a la derecha de la imagen
  pitch: number; // grados: + = la cara mira hacia abajo
  roll: number; // grados: + = ladeo antihorario
  jaw: number; // largo nariz→mentón relativo a cejas→nariz (1 = Loomis clásico)
}

// Proporciones del modelo
export const SIDE_D = 0.72; // distancia del centro al plano lateral
export const UNIT = Math.sqrt(1 - SIDE_D * SIDE_D); // radio del óvalo lateral = 1 «tercio»
const FACE_Z_BROW = 1.0;
const FACE_Z_NOSE = 0.95;
const FACE_Z_CHIN = 0.85;

const DEG = Math.PI / 180;

export function rotationFromAngles(yaw: number, pitch: number, roll: number): Mat3 {
  const y = yaw * DEG, p = pitch * DEG, r = roll * DEG;
  const cy = Math.cos(y), sy = Math.sin(y);
  const cp = Math.cos(p), sp = Math.sin(p);
  const cr = Math.cos(r), sr = Math.sin(r);
  // R = Rz(roll) · Ry(yaw) · Rx(pitch)
  const Rz = [[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]];
  const Ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const Rx = [[1, 0, 0], [0, cp, -sp], [0, sp, cp]];
  return mul(Rz, mul(Ry, Rx));
}

export function anglesFromRotation(R: Mat3) {
  const yaw = Math.asin(Math.max(-1, Math.min(1, -R[2][0])));
  const pitch = Math.atan2(R[2][1], R[2][2]);
  const roll = Math.atan2(R[1][0], R[0][0]);
  return { yaw: yaw / DEG, pitch: pitch / DEG, roll: roll / DEG };
}

export function transpose(R: Mat3): Mat3 {
  return [
    [R[0][0], R[1][0], R[2][0]],
    [R[0][1], R[1][1], R[2][1]],
    [R[0][2], R[1][2], R[2][2]],
  ];
}

export function mul(A: Mat3, B: Mat3): Mat3 {
  const C: Mat3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++)
    for (let k = 0; k < 3; k++) C[i][j] += A[i][k] * B[k][j];
  return C;
}
export function apply(R: Mat3, v: Vec3): Vec3 {
  return [
    R[0][0] * v[0] + R[0][1] * v[1] + R[0][2] * v[2],
    R[1][0] * v[0] + R[1][1] * v[1] + R[1][2] * v[2],
    R[2][0] * v[0] + R[2][1] * v[1] + R[2][2] * v[2],
  ];
}
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const scl = (a: Vec3, s: number): Vec3 => [a[0] * s, a[1] * s, a[2] * s];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return scl(a, 1 / l); };
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// ---------------------------------------------------------------------------
// Primitivas de guía

export type SegmentKind =
  | 'centerAxis'
  | 'browLine'
  | 'sidePlane'
  | 'sideCross'
  | 'hairThird'
  | 'noseThird'
  | 'chinThird'
  | 'faceAxis'
  | 'jaw'
  | 'frontPlane'
  | 'ear'
  | 'eyeLine'
  | 'eye'
  | 'nose'
  | 'mouth'
  | 'neck'
  | 'hair';

export interface Guide3D {
  step: number; // paso (1..8) en que aparece
  kind: SegmentKind;
  pts: Vec3[];
  nrm: Vec3[] | Vec3; // normal por punto o común (para decidir si es visible)
  closed?: boolean;
  label?: string;
  hideBack?: boolean; // si está de espaldas no se dibuja en absoluto
  weight?: number; // multiplicador de grosor
}
export interface Segment {
  step: number;
  kind: SegmentKind;
  pts: [number, number][];
  hidden: boolean;
  weight: number;
}
export interface Label { step: number; text: string; x: number; y: number }
export interface Projected { segments: Segment[]; labels: Label[]; circle: { x: number; y: number; r: number } }

const range = (a: number, b: number, n: number) => Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);

export function buildGuides(jaw: number): Guide3D[] {
  const g: Guide3D[] = [];
  const u = UNIT, d = SIDE_D;
  const chinY = -(1 + jaw) * u;

  // Paso 2 — línea central (meridiano) y línea de cejas (ecuador)
  g.push({ step: 2, kind: 'centerAxis', pts: range(0, 2 * Math.PI, 96).map((t) => [0, Math.sin(t), Math.cos(t)] as Vec3), nrm: [], closed: true });
  g[g.length - 1].nrm = g[g.length - 1].pts;
  {
    const pts = range(0, 2 * Math.PI, 96).map((t) => [Math.sin(t), 0, Math.cos(t)] as Vec3);
    g.push({ step: 2, kind: 'browLine', pts, nrm: pts, closed: true, label: 'cejas' });
  }

  // Paso 3 — planos laterales con su cruz
  for (const sx of [-1, 1]) {
    const n: Vec3 = [sx, 0, 0];
    g.push({ step: 3, kind: 'sidePlane', pts: range(0, 2 * Math.PI, 64).map((t) => [sx * d, u * Math.sin(t), u * Math.cos(t)] as Vec3), nrm: n, closed: true });
    g.push({ step: 3, kind: 'sideCross', pts: range(-u, u, 8).map((y) => [sx * d, y, 0] as Vec3), nrm: n, weight: 0.7 });
    g.push({ step: 3, kind: 'sideCross', pts: range(-u, u, 8).map((z) => [sx * d, 0, z] as Vec3), nrm: n, weight: 0.7 });
  }

  // Paso 4 — tercios: nacimiento del pelo, base de la nariz, mentón + eje de la cara
  {
    const pts = range(0, Math.PI, 48).map((t) => [d * Math.cos(t), u, d * Math.sin(t)] as Vec3);
    g.push({ step: 4, kind: 'hairThird', pts, nrm: pts, label: 'pelo' });
  }
  {
    const pts = range(0, Math.PI, 48).map((t) => [d * Math.cos(t), -u, FACE_Z_NOSE * Math.sin(t)] as Vec3);
    g.push({ step: 4, kind: 'noseThird', pts, nrm: pts.map((p) => norm([p[0], 0, p[2]])), label: 'nariz' });
  }
  {
    const pts = range(-0.3, 0.3, 12).map((x) => [x, chinY, FACE_Z_CHIN - 0.6 * x * x] as Vec3);
    g.push({ step: 4, kind: 'chinThird', pts, nrm: [0, -0.2, 1], label: 'mentón' });
  }
  g.push({ step: 4, kind: 'faceAxis', pts: [[0, u, Math.sqrt(1 - u * u)], [0, 0, FACE_Z_BROW], [0, -u, FACE_Z_NOSE], [0, chinY, FACE_Z_CHIN]], nrm: [0, 0, 1] });

  // Paso 5 — mandíbula y mentón
  for (const sx of [-1, 1]) {
    const n = norm([sx * 0.8, -0.2, 0.45]);
    const gonion: Vec3 = [sx * 0.64, -u - 0.5 * jaw * u, -0.18];
    const chinCorner: Vec3 = [sx * 0.3, chinY, FACE_Z_CHIN - 0.06];
    g.push({ step: 5, kind: 'jaw', pts: [[sx * d, -0.8 * u, -0.32], gonion, chinCorner], nrm: n, weight: 1.1 });
    // límite del plano frontal: del frente del óvalo lateral al mentón
    g.push({ step: 5, kind: 'frontPlane', pts: [[sx * d * 0.97, -0.15 * u, 0.62], [sx * 0.55, -u, 0.68], chinCorner], nrm: norm([sx * 0.5, 0, 0.85]), weight: 0.7 });
  }

  // Paso 6 — orejas (en el plano lateral, detrás de la vertical, entre cejas y nariz)
  for (const sx of [-1, 1]) {
    const pts = range(0, 2 * Math.PI, 40).map((t) => {
      const yy = -0.5 * u + 0.5 * u * Math.sin(t);
      const zz = -0.2 + 0.17 * Math.cos(t) * (Math.sin(t) > 0 ? 1 : 0.8);
      return [sx * (d + 0.03), yy, zz] as Vec3;
    });
    g.push({ step: 6, kind: 'ear', pts, nrm: [sx, 0, 0.15], closed: true, hideBack: true });
  }

  // Paso 7 — ojos, nariz y boca
  const eyeY = -0.3 * u;
  {
    const r = Math.sqrt(1 - eyeY * eyeY);
    const pts = range(25 * DEG, 155 * DEG, 40).map((t) => [r * Math.cos(t), eyeY, r * Math.sin(t)] as Vec3);
    g.push({ step: 7, kind: 'eyeLine', pts, nrm: pts, weight: 0.6, label: 'ojos' });
  }
  for (const sx of [-1, 1]) {
    const x0 = sx * 0.34;
    const pts = range(0, 2 * Math.PI, 28).map((t) => {
      const x = x0 + 0.13 * Math.cos(t);
      const y = eyeY + (Math.sin(t) > 0 ? 0.055 : 0.035) * Math.sin(t);
      return [x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))] as Vec3;
    });
    g.push({ step: 7, kind: 'eye', pts, nrm: pts, closed: true });
  }
  // nariz: puente, alas y base
  g.push({ step: 7, kind: 'nose', pts: [[-0.06, -0.12 * u, 0.99], [-0.09, -0.8 * u, 1.02], [-0.17, -u, 0.93], [-0.06, -1.02 * u, 1.0], [0.06, -1.02 * u, 1.0], [0.17, -u, 0.93], [0.09, -0.8 * u, 1.02], [0.06, -0.12 * u, 0.99]], nrm: [0, 0, 1] });
  {
    const mouthY = -u - 0.36 * jaw * u;
    const pts = range(-0.25, 0.25, 12).map((x) => [x, mouthY, 0.92 - 0.8 * x * x] as Vec3);
    g.push({ step: 7, kind: 'mouth', pts, nrm: [0, 0, 1], label: 'boca' });
  }

  // Paso 8 — cuello (el pelo se añade en 2D al proyectar)
  for (const sx of [-1, 1]) {
    g.push({ step: 8, kind: 'neck', pts: [[sx * 0.42, -(1 + 0.8 * jaw) * u, -0.36], [sx * 0.42, -(1.4 + jaw) * u, -0.36], [sx * 0.47, -(2.2 + jaw) * u, -0.34]], nrm: [0, 0, 1] });
  }
  return g;
}

export function project(pose: Pose): Projected {
  const R = rotationFromAngles(pose.yaw, pose.pitch, pose.roll);
  const toImg = (q: Vec3): [number, number] => [pose.cx + pose.scale * q[0], pose.cy - pose.scale * q[1]];
  const segments: Segment[] = [];
  const labels: Label[] = [];

  for (const g of buildGuides(pose.jaw)) {
    const qs = g.pts.map((p) => apply(R, p));
    const vis = g.pts.map((_, i) => {
      const n = Array.isArray(g.nrm[0]) ? (g.nrm as Vec3[])[i] : (g.nrm as Vec3);
      return apply(R, n)[2] > -0.04;
    });
    if (g.hideBack && !vis.some(Boolean)) continue;
    // separar en tramos visibles / ocultos
    let cur: Segment | null = null;
    const n = qs.length;
    for (let i = 0; i < n; i++) {
      const h = !vis[i];
      if (g.hideBack && h) { cur = null; continue; }
      if (!cur || cur.hidden !== h) {
        const prev = cur;
        cur = { step: g.step, kind: g.kind, pts: [], hidden: h, weight: g.weight ?? 1 };
        if (prev && prev.pts.length) cur.pts.push(prev.pts[prev.pts.length - 1]);
        segments.push(cur);
      }
      cur.pts.push(toImg(qs[i]));
    }
    if (g.label) {
      // etiqueta en el extremo visible más a la derecha de la imagen
      let best = -1, bx = -Infinity;
      qs.forEach((q, i) => { if (vis[i] && q[0] > bx) { bx = q[0]; best = i; } });
      if (best >= 0) { const [x, y] = toImg(qs[best]); labels.push({ step: g.step, text: g.label, x, y }); }
    }
  }

  // Pelo (paso 8): masa por fuera del cráneo, arco 2D alrededor de la silueta
  {
    const rr = pose.scale * 1.13;
    const up = apply(R, [0, 1, 0]);
    const base = Math.atan2(-up[1], up[0]); // dirección "arriba" de la cabeza en coords de imagen
    const pts: [number, number][] = range(base - 1.75, base + 1.75, 60).map((a) => {
      const wob = 1 + 0.025 * Math.sin(a * 9);
      return [pose.cx + up[0] * pose.scale * 0.06 + Math.cos(a) * rr * wob, pose.cy - up[1] * pose.scale * 0.06 + Math.sin(a) * rr * wob];
    });
    segments.push({ step: 8, kind: 'hair', pts, hidden: false, weight: 1.1 });
  }

  return { segments, labels, circle: { x: pose.cx, y: pose.cy, r: pose.scale } };
}

// ---------------------------------------------------------------------------
// Ajuste automático a partir de los landmarks de MediaPipe

export interface LM { x: number; y: number; z: number }

/** Rotación de la cara a partir de los propios landmarks (marco cámara: x der, y arriba, z hacia el observador). */
export function rotationFromLandmarks(lm: LM[], W: number, H: number): Mat3 {
  const P = (i: number): Vec3 => [lm[i].x * W, -lm[i].y * H, -lm[i].z * W];
  const ex = norm(sub(P(263), P(33)));
  const v = sub(P(10), P(152));
  const ey = norm(sub(v, scl(ex, dot(v, ex))));
  const ez = cross(ex, ey);
  return [[ex[0], ey[0], ez[0]], [ex[1], ey[1], ez[1]], [ex[2], ey[2], ez[2]]];
}

/** Rotación a partir de la matriz de transformación facial (4x4, column-major) de MediaPipe. */
export function rotationFromMatrix(data: number[]): Mat3 {
  // columna-mayor: m[col*4+row]
  const m = (r: number, c: number) => data[c * 4 + r];
  const R: Mat3 = [[m(0, 0), m(0, 1), m(0, 2)], [m(1, 0), m(1, 1), m(1, 2)], [m(2, 0), m(2, 1), m(2, 2)]];
  // quitar escala
  for (let c = 0; c < 3; c++) {
    const l = Math.hypot(R[0][c], R[1][c], R[2][c]) || 1;
    for (let r = 0; r < 3; r++) R[r][c] /= l;
  }
  return R;
}

export const PITCH_BIAS = 0; // corrección (grados) del eje mentón‑frente, se calibra en pruebas

export function fitPose(lm: LM[], W: number, H: number, matrix?: number[]): Pose {
  let R = rotationFromLandmarks(lm, W, H);
  let ang = anglesFromRotation(R);
  if (matrix && matrix.length === 16) {
    const Rm = rotationFromMatrix(matrix);
    const am = anglesFromRotation(Rm);
    // la matriz es más fiable en inclinación; se usa si coincide razonablemente con los landmarks
    if (Math.abs(am.yaw - ang.yaw) < 25 && Math.abs(am.roll - ang.roll) < 25) {
      ang = { yaw: (am.yaw + ang.yaw) / 2, pitch: am.pitch, roll: (am.roll + ang.roll) / 2 };
    }
  }
  ang.pitch += PITCH_BIAS;
  R = rotationFromAngles(ang.yaw, ang.pitch, ang.roll);

  const P2 = (idx: number[]): [number, number] => {
    let x = 0, y = 0;
    for (const i of idx) { x += lm[i].x * W; y += -lm[i].y * H; }
    return [x / idx.length, y / idx.length];
  };
  const brow = P2([9, 107, 336, 105, 334]);
  const nose = P2([2, 94]);
  const chin = P2([152]);

  const solve = (jaw: number) => {
    const u = UNIT;
    const anchors: [Vec3, [number, number]][] = [
      [[0, 0, FACE_Z_BROW], brow],
      [[0, -u, FACE_Z_NOSE], nose],
      [[0, -(1 + jaw) * u, FACE_Z_CHIN], chin],
    ];
    // mínimos cuadrados: P = c + s·q  (incógnitas cx, cy, s)
    let n = 0, sqx = 0, sqy = 0, sq2 = 0, spx = 0, spy = 0, sqp = 0;
    for (const [a, p] of anchors) {
      const q = apply(R, a);
      n++; sqx += q[0]; sqy += q[1]; sq2 += q[0] * q[0] + q[1] * q[1];
      spx += p[0]; spy += p[1]; sqp += q[0] * p[0] + q[1] * p[1];
    }
    // ecuaciones normales 3x3
    const A = [[n, 0, sqx], [0, n, sqy], [sqx, sqy, sq2]];
    const b = [spx, spy, sqp];
    const [cx, cy, s] = solve3(A, b);
    return { cx, cy, s };
  };

  let jaw = 1;
  let { cx, cy, s } = solve(jaw);
  // estimar el largo de la mandíbula: distancia cejas→mentón real medida a lo largo del eje vertical de la cabeza
  {
    const qb = apply(R, [0, 0, FACE_Z_BROW]);
    const browPred: [number, number] = [cx + s * qb[0], cy + s * qb[1]];
    const dv: [number, number] = [-R[0][1], -R[1][1]]; // eje local -Y proyectado
    const l2 = dv[0] * dv[0] + dv[1] * dv[1];
    if (l2 > 0.05) {
      const t = ((chin[0] - browPred[0]) * dv[0] + (chin[1] - browPred[1]) * dv[1]) / l2 / s;
      const est = t / UNIT - 1;
      if (isFinite(est)) jaw = Math.max(0.75, Math.min(1.4, est));
    }
  }
  ({ cx, cy, s } = solve(jaw));

  return { cx, cy: -cy, scale: Math.abs(s), yaw: ang.yaw, pitch: ang.pitch, roll: ang.roll, jaw };
}


function solve3(A: number[][], b: number[]): number[] {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const v = M[c][c] || 1e-9;
    for (let k = c; k < 4; k++) M[c][k] /= v;
    for (let r = 0; r < 3; r++) if (r !== c) {
      const f = M[r][c];
      for (let k = c; k < 4; k++) M[r][k] -= f * M[c][k];
    }
  }
  return [M[0][3], M[1][3], M[2][3]];
}

export function defaultPose(W: number, H: number): Pose {
  return { cx: W / 2, cy: H * 0.42, scale: Math.min(W, H) * 0.2, yaw: 0, pitch: 0, roll: 0, jaw: 1 };
}
