import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig({
  optimizeDeps: { include: ['onnxruntime-web/wasm'] },
  plugins: [react(), tailwindcss()],
})
