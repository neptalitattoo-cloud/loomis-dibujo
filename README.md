# Loomis paso a paso

App web para dibujar rostros a partir de una fotografía con el método de Andrew Loomis: detecta la cara en tu dispositivo (la foto no se sube a ningún servidor), encaja la construcción (esfera, planos laterales, tercios, mandíbula, orejas y rasgos) y te guía en 9 pasos. Al final puedes exportar un ZIP de capas PNG transparentes para abrirlas en Procreate.

**Usar la app:** [https://neptalitattoo-cloud.github.io/loomis-dibujo/](https://neptalitattoo-cloud.github.io/loomis-dibujo/)

En el iPad: ábrela en Safari → botón Compartir → **Añadir a pantalla de inicio**. La primera visita descarga unos 8 MB (el detector de caras); después funciona sin conexión.

## Desarrollo

```bash
npm install
npm run dev
```

```bash
npm run build
npm run preview
```

La ruta base de producción es `/loomis-dibujo/` (GitHub Pages). El modelo de MediaPipe y el WASM van incluidos en `public/`.

## Foto de ejemplo

`public/ejemplo.jpg` es un retrato de [Sally Ride (1984)](https://commons.wikimedia.org/wiki/File:Sally_Ride_(1984).jpg), de dominio público (NASA / Wikimedia Commons).

## Licencia del código

El código de esta app es original. El método Loomis es un sistema de enseñanza; los libros de Andrew Loomis siguen teniendo copyright y no forman parte de este repositorio.
