import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    proxy: {
      "/api": {
        target: "http://127.0.0.1:8787",
        changeOrigin: true,
      },
      // Socket.IO handshake + websocket upgrade for realtime notifications.
      // changeOrigin is deliberately OFF: the server's handshake checks that
      // Origin and Host agree, and rewriting Host to :8787 would look
      // cross-origin from the browser's :5173 page.
      "/socket.io": {
        target: "http://127.0.0.1:8787",
        ws: true,
      },
    },
  },
})
