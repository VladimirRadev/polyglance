import { defineConfig } from 'vite'

// The glasses app calls /api on its own origin; in dev Vite forwards it to the local backend (npm run server).
export default defineConfig({
  server: {
    host: true,
    port: 5173,
    proxy: { '/api': { target: `http://localhost:${process.env.API_PORT ?? 8787}`, changeOrigin: true } },
  },
  build: { target: 'esnext' },
})
