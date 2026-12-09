import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Фронтенд собирается в web/dist и раздаётся тем же Node-сервером на порту 8787.
// В dev-режиме Vite проксирует /api на API-сервер.
export default defineConfig({
  plugins: [react()],
  root: 'web',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://localhost:8787',
    },
  },
});
