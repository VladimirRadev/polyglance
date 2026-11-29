import { defineConfig } from 'vite'

// The glasses app calls /api on its own origin; in dev Vite forwards it to the local backend (npm run server).
export default defineConfig({
  server: {
    host: true,
    port: 5173,
    // WSL on a Windows drive (/mnt/c) delivers no file-change events: poll so edits are picked up.
    watch: { usePolling: true, interval: 300 },
    proxy: { '/api': { target: `http://localhost:${process.env.API_PORT ?? 8787}`, changeOrigin: true } },
  },
  build: { target: 'esnext' },
})
