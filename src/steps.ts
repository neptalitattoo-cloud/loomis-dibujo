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
