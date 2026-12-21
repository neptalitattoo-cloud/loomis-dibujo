# Avisos de terceros (Third-Party Notices)

Este proyecto incluye y utiliza los siguientes modelos y librerías de código abierto, ejecutados 100 % en el dispositivo del usuario:

## 1. MediaPipe Face Landmarker & Selfie Multiclass Image Segmenter
- **Proyecto:** [google-ai-edge/mediapipe](https://github.com/google-ai-edge/mediapipe) / `@mediapipe/tasks-vision`
- **Modelos incluidos:**
  - `public/models/face_landmarker.task`
  - `public/models/selfie_multiclass_256x256.tflite` ([litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass](https://huggingface.co/litert-community/MediaPipe-ImageSegmenter-Selfie-Multiclass))
- **Licencia:** Apache License 2.0 (Apache-2.0)

## 2. Informative Drawings (`opensketch.onnx`)
- **Proyecto original:** [carolineec/informative-drawings](https://github.com/carolineec/informative-drawings) — Caroline Chan, Frédo Durand, Phillip Isola, *"Learning to generate line drawings that convey geometry and semantics"* (CVPR 2022)
- **Conversión ONNX FP16:** [ipsilondev/informative-drawings-onnx](https://huggingface.co/ipsilondev/informative-drawings-onnx) (`public/models/opensketch.onnx`)
- **Licencia:** MIT License

## 3. ONNX Runtime Web (`onnxruntime-web`)
- **Proyecto:** [microsoft/onnxruntime](https://github.com/microsoft/onnxruntime)
- **Archivos runtime incluidos:** `public/ort/ort-wasm-simd-threaded.wasm`, `public/ort/ort-wasm-simd-threaded.mjs`
- **Licencia:** MIT License

## 4. Inspiración algorítmica NPR (lápiz y tono)
- **Lu et al. (2012):** *"Combining Sketch and Tone for Pencil Drawing Production"* (NPAR 2012), referencias abiertas MIT (`lizhemingi/pencil-python`, `harry-sunhao/PencilDrawing`).
- **ETF / FDoG (tramas coherentes):** Kang et al. (2007), referencias abiertas MIT (`SSARCandy/Coherent-Line-Drawing`, `sciartio/hdog`).
