import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const base = '/loomis-dibujo/'

export default defineConfig({
  base,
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
        globPatterns: ['**/*.{js,css,html,png,jpg,wasm,task,tflite,onnx,mjs}'],
        globIgnores: ['**/assets/ort-wasm*'],
        maximumFileSizeToCacheInBytes: 40 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
      },
    }),
  ],
  server: { host: true },
  preview: { host: true, allowedHosts: true },
})
