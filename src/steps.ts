import type { Pose } from './loomis';

export interface StepInfo { title: string; text: string; tip: string; file: string }

export const STEPS: StepInfo[] = [
  {
    title: 'La esfera del cráneo',
    text: 'Dibuja un círculo suave que cubra la parte de arriba y de atrás de la cabeza. Es la «bola» de Loomis: la cara cuelga por debajo.',
    tip: 'Trazos muy ligeros. Deja espacio debajo para el mentón.',
    file: '01_esfera',
  },
  {
    title: 'Línea central y línea de cejas',
    text: 'La línea central divide la cara en dos mitades; la línea de cejas rodea la bola por su ecuador. Las dos se curvan según hacia dónde mira la cabeza.',
    tip: 'Copia la inclinación de la foto: si la cabeza se ladea, la cruz también.',
    file: '02_linea_central_y_cejas',
  },
  {
    title: 'Planos laterales',
    text: 'Loomis «corta» los lados de la bola. Dibuja el óvalo del lado que se ve, con su cruz: la vertical marca dónde irá la oreja.',
    tip: 'Cuanto más gira la cabeza, más ancho se ve el óvalo del lado visible.',
    file: '03_planos_laterales',
  },
  {
    title: 'Tercios de la cara',
    text: 'Arriba del óvalo, el nacimiento del pelo; abajo, la base de la nariz. Baja otra medida igual para el mentón y prolonga la línea central hasta él.',
    tip: 'Pelo–cejas, cejas–nariz y nariz–mentón son parecidos, pero compara siempre con la foto.',
    file: '04_tercios',
  },
  {
    title: 'Mandíbula y mentón',
    text: 'Desde debajo de la oreja, baja al ángulo de la mandíbula y llévala hacia el mentón. La línea suave marca el borde del plano frontal de la cara.',
    tip: 'Una mandíbula demasiado larga o corta cambia el parecido: mide antes de seguir.',
    file: '05_mandibula',
  },
  {
    title: 'Orejas',
    text: 'La oreja va en el plano lateral, justo detrás de la línea vertical del óvalo, entre la línea de cejas y la de la nariz.',
    tip: 'De frente casi no se ven; en tres cuartos, la del lado visible crece.',
    file: '06_orejas',
  },
  {
    title: 'Ojos, nariz y boca',
    text: 'Los ojos quedan un poco por debajo de la línea de cejas, separados más o menos un ojo. La nariz se apoya en su línea y la boca va a un tercio entre nariz y mentón.',
    tip: 'Solo coloca los rasgos: el detalle viene después.',
    file: '07_rasgos',
  },
  {
    title: 'Pelo y cuello',
    text: 'Dale volumen al pelo por fuera de la bola, nunca pegado al cráneo. El cuello sale de detrás de la mandíbula, por debajo de las orejas.',
    tip: 'Piensa el pelo como una masa grande antes de los mechones.',
    file: '08_pelo_y_cuello',
  },
  {
    title: 'Construcción completa',
    text: 'Revisa toda la estructura contra la foto y ajusta lo que haga falta. Exporta las capas a Procreate o empieza a dibujar encima.',
    tip: 'Ahora sí: refina rasgos, luego sombras, con las guías aún suaves.',
    file: '09_construccion_completa',
  },
];

// ---------------------------------------------------------------------------
// Recorrido «Retrato guiado» (etapa didáctica separada de los IDs de capa)

export type PortraitLayerId =
  | 'sphere'
  | 'axes'
  | 'planes'
  | 'thirds'
  | 'features_guide'
  | 'silhouette'
  | 'clean_line'
  | 'value_map'
  | 'hatching'
  | 'finish';

export const AUXILIARY_PORTRAIT_LAYERS: ReadonlySet<PortraitLayerId> = new Set([
  'sphere',
  'axes',
  'planes',
  'thirds',
  'features_guide',
]);

export function isAuxiliaryLayer(id: PortraitLayerId): boolean {
  return AUXILIARY_PORTRAIT_LAYERS.has(id);
}

export interface PortraitStepSpec {
  step: number;
  title: string;
  shortTitle: string;
  file: string;
  addedLayers: PortraitLayerId[];
  priorLayers: PortraitLayerId[];
  dimmedLayers: PortraitLayerId[];
  eraseHintLayers: PortraitLayerId[];
  hideGuidesByDefault?: boolean;
}

export const PORTRAIT_STEPS: PortraitStepSpec[] = [
  {
    step: 1,
    title: 'Esfera del cráneo',
    shortTitle: 'Esfera',
    file: '01_esfera',
    addedLayers: ['sphere'],
    priorLayers: [],
    dimmedLayers: [],
    eraseHintLayers: [],
  },
  {
    step: 2,
    title: 'Giro e inclinación',
    shortTitle: 'Giro',
    file: '02_giro_inclinacion',
    addedLayers: ['axes'],
    priorLayers: ['sphere'],
    dimmedLayers: [],
    eraseHintLayers: [],
  },
  {
    step: 3,
    title: 'Plano lateral, mandíbula y mentón',
    shortTitle: 'Mandíbula',
    file: '03_plano_mandibula',
    addedLayers: ['planes', 'thirds'],
    priorLayers: ['sphere', 'axes'],
    dimmedLayers: [],
    eraseHintLayers: [],
  },
  {
    step: 4,
    title: 'Ubicación de los rasgos',
    shortTitle: 'Rasgos',
    file: '04_ubicacion_rasgos',
    addedLayers: ['features_guide'],
    priorLayers: ['sphere', 'axes', 'planes', 'thirds'],
    dimmedLayers: [],
    eraseHintLayers: [],
  },
  {
    step: 5,
    title: 'Silueta y masas grandes',
    shortTitle: 'Silueta',
    file: '05_silueta_masas',
    addedLayers: ['silhouette'],
    priorLayers: ['sphere', 'axes', 'planes', 'features_guide'],
    dimmedLayers: [],
    eraseHintLayers: [],
  },
  {
    step: 6,
    title: 'Parecido y línea limpia',
    shortTitle: 'Línea limpia',
    file: '06_parecido_linea_limpia',
    addedLayers: ['clean_line'],
    priorLayers: ['silhouette'],
    dimmedLayers: ['sphere', 'axes', 'planes', 'features_guide'],
    eraseHintLayers: ['sphere', 'axes', 'planes'],
  },
  {
    step: 7,
    title: 'Luz y sombra',
    shortTitle: 'Luz y sombra',
    file: '07_luz_y_sombra',
    addedLayers: ['value_map'],
    priorLayers: ['silhouette', 'clean_line'],
    dimmedLayers: ['sphere', 'axes', 'planes'],
    eraseHintLayers: ['sphere', 'axes', 'planes'],
    hideGuidesByDefault: true,
  },
  {
    step: 8,
    title: 'Modelado del volumen',
    shortTitle: 'Volumen',
    file: '08_modelado_volumen',
    addedLayers: ['hatching'],
    priorLayers: ['silhouette', 'clean_line', 'value_map'],
    dimmedLayers: ['sphere', 'axes', 'planes'],
    eraseHintLayers: ['sphere', 'axes', 'planes'],
    hideGuidesByDefault: true,
  },
  {
    step: 9,
    title: 'Acabado a lápiz',
    shortTitle: 'Acabado',
    file: '09_acabado_lapiz',
    addedLayers: ['finish'],
    priorLayers: ['silhouette', 'clean_line', 'hatching'],
    dimmedLayers: ['sphere', 'axes', 'planes'],
    eraseHintLayers: ['sphere', 'axes', 'planes', 'features_guide'],
    hideGuidesByDefault: true,
  },
];

export interface PortraitGuidance {
  action: string;
  explanation: string;
  check: string;
  poseNote?: string;
}

export function getPortraitGuidance(
  step: number,
  pose: Pose,
  opts: { hasDetection: boolean; hasHair: boolean; showThirds: boolean }
): PortraitGuidance {
  const absYaw = Math.abs(pose.yaw);
  const absRoll = Math.abs(pose.roll);

  const yawDir = pose.yaw > 8 ? 'right' : pose.yaw < -8 ? 'left' : 'front';
  const pitchDir = pose.pitch > 8 ? 'down' : pose.pitch < -8 ? 'up' : 'level';
  const rollText =
    absRoll > 6
      ? pose.roll > 0
        ? ' La cabeza se ladea suavemente hacia la izquierda de la hoja.'
        : ' La cabeza se ladea suavemente hacia la derecha de la hoja.'
      : '';

  const noDetNote = !opts.hasDetection
    ? 'Sin detección automática: ajusta la esfera y el giro en «Ajuste» para que coincidan con tu foto.'
    : undefined;

  switch (step) {
    case 1:
      return {
        action:
          'Traza un círculo muy ligero sobre el papel en la misma posición y tamaño que ves en pantalla, dejando aire abajo para la mandíbula y arriba para el cabello.',
        explanation:
          'Esta esfera representa la caja craneal; casi todo el retrato cuelga y se organiza alrededor de ella.',
        check:
          'Antes de seguir, mide con el lápiz si debajo del círculo te cabe casi un radio más para el mentón y el cuello.',
        poseNote: noDetNote,
      };

    case 2: {
      if (yawDir === 'right') {
        const pitchPart =
          pitchDir === 'down'
            ? ' Traza la línea de las cejas bajando ligeramente hacia el frente.'
            : pitchDir === 'up'
              ? ' Traza la línea de las cejas subiendo ligeramente hacia ese lado.'
              : ' Cruza la línea de las cejas siguiendo el ecuador de la esfera.';
        return {
          action: 'Curva el eje central de la cara hacia la derecha de la hoja.' + pitchPart + rollText,
          explanation:
            'La cabeza está girada hacia la derecha del dibujo, por eso queda menos espacio a la derecha del eje y más volumen del cráneo hacia la izquierda.',
          check:
            'Antes de seguir, revisa que el eje no divida el círculo en dos partes iguales y que la curva acompañe el giro.',
          poseNote: noDetNote,
        };
      }
      if (yawDir === 'left') {
        const pitchPart =
          pitchDir === 'down'
            ? ' Traza la línea de las cejas bajando ligeramente hacia el frente.'
            : pitchDir === 'up'
              ? ' Traza la línea de las cejas subiendo ligeramente hacia ese lado.'
              : ' Cruza la línea de las cejas siguiendo el ecuador de la esfera.';
        return {
          action: 'Curva el eje central de la cara hacia la izquierda de la hoja.' + pitchPart + rollText,
          explanation:
            'La cabeza está girada hacia la izquierda del dibujo, por eso queda menos espacio a la izquierda del eje y se abre más el costado derecho.',
          check:
            'Antes de seguir, revisa que el eje no divida el círculo en dos mitades iguales y que el cruce marque bien el entrecejo.',
          poseNote: noDetNote,
        };
      }
      const frontPitch =
        pitchDir === 'down'
          ? ' Baja la línea de las cejas por debajo del centro del círculo porque el rostro mira hacia abajo.'
          : pitchDir === 'up'
            ? ' Sube la línea de las cejas por encima del centro porque el rostro mira ligeramente hacia arriba.'
            : ' Traza la línea de las cejas casi recta atravesando el centro.';
      return {
        action: 'Traza el eje central casi recto por el medio del círculo, sin forzar una curva lateral.' + frontPitch + rollText,
        explanation:
          'Como el rostro está de frente, ambos lados de la cabeza se ven equilibrados y el eje funciona como línea de simetría.',
        check:
          'Antes de seguir, comprueba que la distancia del eje al borde izquierdo y al derecho del círculo sea muy parecida.',
        poseNote: noDetNote,
      };
    }

    case 3: {
      const sideText =
        yawDir === 'right'
          ? 'Dibuja primero el óvalo lateral en el lado izquierdo del círculo (el costado visible), luego prolonga el eje hacia abajo y une la mandíbula con el mentón.'
          : yawDir === 'left'
            ? 'Dibuja primero el óvalo lateral en el lado derecho del círculo (el costado visible), luego prolonga el eje hacia abajo y une la mandíbula con el mentón.'
            : 'Marca los recortes estrechos a ambos lados del círculo, prolonga el eje hacia abajo y cierra los ángulos de la mandíbula hacia el mentón.';
      const thirdsHint = opts.showThirds
        ? ' Las marcas de tercios (pelo, cejas, nariz, mentón) te ayudan a medir la caída.'
        : ' Si necesitas medir alturas, activa la ayuda opcional de «Tercios».';
      return {
        action: sideText + thirdsHint,
        explanation:
          'El plano lateral recorta la esfera donde va la sien y la oreja; la mandíbula fija el largo real del rostro y su carácter.',
        check:
          'Compara en tu hoja el ancho de la mandíbula y la altura del mentón respecto al círculo antes de colocar rasgos.',
        poseNote: noDetNote,
      };
    }

    case 4: {
      const asymNote =
        absYaw > 12
          ? ' Al estar en tres cuartos, el ojo más alejado se ve un poco más angosto que el cercano.'
          : ' Respeta pequeñas diferencias reales entre un ojo y el otro; nadie es perfectamente simétrico.';
      return {
        action:
          'Coloca con trazos muy suaves la curva de las cejas, la forma general de los ojos, la base de la nariz y la línea donde se juntan los labios. No dibujes pestañas, pupilas ni sombras todavía.',
        explanation:
          'Esta etapa solo busca ubicar cada rasgo en su sitio exacto sobre la estructura.' + asymNote,
        check:
          'Revisa la separación entre los ojos, la distancia entre nariz y boca y si los rasgos siguen la misma inclinación que la línea de cejas.',
        poseNote: !opts.hasDetection
          ? 'Sin detección facial se muestran guías proporcionales de Loomis; corrige los rasgos mirando la foto.'
          : undefined,
      };
    }

    case 5: {
      const hairText = opts.hasHair
        ? 'Traza el contorno exterior del cabello como una sola masa grande, el nacimiento en la frente, las orejas visibles, el cuello y los hombros que entren en el encuadre.'
        : 'Respeta la silueta real de la cabeza sin inventar volumen extra de cabello; añade las orejas visibles, el cuello y los hombros dentro del encuadre.';
      return {
        action: hairText,
        explanation:
          'Simplificar primero por masas grandes evita perder la proporción general entre cabeza, cuello y torso.',
        check: opts.hasHair
          ? 'Comprueba el espacio de aire entre el círculo del cráneo y el borde exterior del pelo antes de dibujar mechones.'
          : 'Comprueba el grosor del cuello y la caída de los hombros en relación con el ancho de la mandíbula.',
        poseNote:
          'Si la silueta se confunde con el fondo, ajústala en «Ajuste» (sensibilidad, borde u ocultar zonas).',
      };
    }

    case 6:
      return {
        action:
          'Refina los párpados, la dirección de la mirada, las aletas de la nariz, la forma de los labios, los pómulos, la mandíbula y los grupos grandes de mechones. Deja las guías de construcción muy tenues.',
        explanation:
          'Aquí nace el parecido. Si la línea limpia funciona antes de sombrear, el sombreado solo la va a potenciar.',
        check:
          'Activa «Comparar con la foto» un momento y revisa la expresión de los ojos y la boca antes de pasar a las sombras.',
      };

    case 7:
      return {
        action:
          'Separa la foto en solo tres valores: luz (papel blanco), medio tono y sombra. Delimita con líneas suaves el contorno de las grandes masas de sombra y rellena con un tono muy parejo sin apretar.',
        explanation:
          'Agrupar las sombras en formas claras hace que el rostro se lea en tres dimensiones incluso antes de añadir detalle.',
        check:
          'Identifica qué zonas de la frente, la nariz, las mejillas y los ojos debes dejar completamente en blanco en tu papel.',
      };

    case 8:
      return {
        action:
          'Aplica tramas de lápiz que acompañen la forma por zonas: cuencas de los ojos, costados de la nariz, mejillas, mandíbula y cuello. Acerca las líneas donde la sombra es más densa y sepáralas hacia la luz.',
        explanation:
          'Seguir la curvatura del rostro con la dirección del trazo construye volumen sin ensuciar las luces.',
        check:
          'Aléjate un poco de la hoja y comprueba que se distinguen los planos del pómulo, la nariz y la sombra debajo del mentón sin perder los brillos.',
      };

    default:
      return {
        action:
          'Acentúa los oscuros más profundos (pupilas, pliegue del párpado, fosas nasales, línea de los labios y sombra bajo el mentón), afina bordes y añade textura selectiva en ojos, cabello y ropa.',
        explanation:
          'El contraste final entre los acentos oscuros y las luces reservadas da fuerza y acabado de retrato a lápiz.',
        check:
          'Oculta las guías de construcción, compara el conjunto con la foto y verifica que los brillos de los ojos y la nariz siguen limpios.',
      };
  }
}

export function getYawPitchSummary(pose: Pose): string {
  const parts: string[] = [];
  if (pose.yaw > 8) parts.push('giro der. ' + Math.round(pose.yaw) + '°');
  else if (pose.yaw < -8) parts.push('giro izq. ' + Math.round(Math.abs(pose.yaw)) + '°');
  else parts.push('de frente');

  if (pose.pitch > 8) parts.push('mira abajo ' + Math.round(pose.pitch) + '°');
  else if (pose.pitch < -8) parts.push('mira arriba ' + Math.round(Math.abs(pose.pitch)) + '°');

  if (Math.abs(pose.roll) > 6) parts.push('ladeo ' + Math.round(pose.roll) + '°');
  return parts.join(' · ');
}
