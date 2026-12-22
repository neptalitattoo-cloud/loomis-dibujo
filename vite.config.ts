import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

const base = '/loomis-dibujo/';

export default defineConfig({
  base,
  build: {
    rolldownOptions: {
      output: {
        codeSplitting: { groups: [{ name: 'mediapipe', test: /node_modules\/@mediapipe\// }] },
      },
    },
  },
  worker: {
    format: 'es',
  },
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['apple-touch-icon.png', 'ejemplo.jpg'],
      manifest: {
        name: 'Loomis paso a paso',
        short_name: 'Loomis',
        description: 'Construcción Loomis sobre tus fotos, paso a paso, y capas para Procreate.',
        lang: 'es',
        start_url: base,
        scope: base,
        id: base,
        display: 'standalone',
        orientation: 'any',
        background_color: '#16181d',
        theme_color: '#20232a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // M4: separar el precache esencial (app + Loomis clásico) de los modelos pesados opcionales de Retrato guiado
        globPatterns: ['**/*.{js,css,html,png,jpg,txt,task,wasm}'],
        globIgnores: [
          '**/assets/ort-wasm*',
          '**/ort/**',
          '**/models/opensketch.onnx',
          '**/models/selfie_multiclass_256x256.tflite',
          '**/licenses/**',
        ],
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
        runtimeCaching: [
          {
            urlPattern: /\/(models\/(opensketch\.onnx|selfie_multiclass_256x256\.tflite)|ort\/ort-wasm.*\.(wasm|mjs))$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'loomis-retrato-models-v2',
              expiration: {
                maxEntries: 8,
                maxAgeSeconds: 60 * 60 * 24 * 90,
              },
              cacheableResponse: {
                statuses: [0, 200],
              },
            },
          },
        ],
      },
    }),
  ],
  server: { host: true },
  preview: { host: true, allowedHosts: true },
});
