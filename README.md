# Loomis paso a paso

La app detecta la cara en tu dispositivo y te guía en nueve pasos. **Construcción Loomis** y **Retrato guiado** procesan la foto localmente y funcionan sin conexión una vez descargados sus modelos. Puedes exportar capas PNG para Procreate.

**Difusión IA** reutiliza la construcción y la silueta de Multiclass. Solo al pulsar «Generar con difusión IA» envía la foto recortada a OpenAI, fal.ai, Google Gemini o un [servidor propio](docs/SERVIDOR_LOCAL_DIFUSION.md). El proveedor puede cobrar por la generación. Los pasos 6–9, el lápiz y el ZIP se calculan localmente a partir de la lámina recibida. Las claves quedan en memoria salvo que actives el guardado local sin cifrar.

Para Gemini, puedes crear una clave gratis en [Google AI Studio](https://aistudio.google.com/apikey). El modelo predeterminado, `gemini-2.5-flash-image`, [requiere facturación](https://aistudio.google.com/docs/pricing#gemini-2.5-flash-image). Puedes cambiar el modelo y la URL base en el panel antes de introducir la clave.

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
node scripts/test-diffusion.mjs  # Node 22.18 o posterior, sin conexión
npm run test:e2e
```

La ruta base de producción es `/loomis-dibujo/` (GitHub Pages). Los modelos de MediaPipe, OpenSketch y los binarios WASM van incluidos en `public/` (sincroniza los de ONNX Runtime con `npm run sync:ort`).

## Foto de ejemplo

`public/ejemplo.jpg` es un retrato de [Sally Ride (1984)](https://commons.wikimedia.org/wiki/File:Sally_Ride_(1984).jpg), de dominio público (NASA / Wikimedia Commons).

## Licencia del código y avisos de terceros

El código de esta app es original. El método Loomis es un sistema de enseñanza; los libros de Andrew Loomis siguen teniendo copyright y no forman parte de este repositorio.

Los avisos y textos completos de las licencias de los modelos y runtimes redistribuidos se encuentran en `THIRD_PARTY_NOTICES.md` y en `public/licenses/`.
