# Loomis paso a paso

App web para dibujar rostros a partir de una fotografía con el método de Andrew Loomis: detecta la cara en tu dispositivo (la foto no se sube a ningún servidor), encaja la construcción (esfera, planos laterales, tercios, mandíbula, orejas y rasgos) y te guía en 9 pasos —tanto en **Construcción Loomis** como en **Retrato guiado** a lápiz—. Al final puedes exportar un ZIP de capas PNG transparentes para abrirlas en Procreate.

**Usar la app:** [https://neptalitattoo-cloud.github.io/loomis-dibujo/](https://neptalitattoo-cloud.github.io/loomis-dibujo/)

En el iPad: ábrela en Safari → botón Compartir → **Añadir a pantalla de inicio**.
- **Instalación offline esencial (Construcción Loomis):** ~18 MB (interfaz, MediaPipe WASM y detector facial).
- **Modelos de Retrato guiado (descarga bajo demanda y caché local):** ~38 MB adicionales (`selfie_multiclass_256x256.tflite`, `opensketch.onnx` y runtime ORT WASM), cacheados automáticamente la primera vez que entras en «Retrato guiado» para funcionar sin conexión.

## Desarrollo

```bash
npm install
npm run dev
```

```bash
npm run check:ort
npm run lint
npm run build
npm run test:e2e
```

La ruta base de producción es `/loomis-dibujo/` (GitHub Pages). Los modelos de MediaPipe, OpenSketch y los binarios WASM van incluidos en `public/` (sincroniza los de ONNX Runtime con `npm run sync:ort`).

## Foto de ejemplo

`public/ejemplo.jpg` es un retrato de [Sally Ride (1984)](https://commons.wikimedia.org/wiki/File:Sally_Ride_(1984).jpg), de dominio público (NASA / Wikimedia Commons).

## Licencia del código y avisos de terceros

El código de esta app es original. El método Loomis es un sistema de enseñanza; los libros de Andrew Loomis siguen teniendo copyright y no forman parte de este repositorio.

Los avisos y textos completos de las licencias de los modelos y runtimes redistribuidos se encuentran en `THIRD_PARTY_NOTICES.md` y en `public/licenses/`.
