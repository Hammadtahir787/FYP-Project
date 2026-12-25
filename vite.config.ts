import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { catalogApiPlugin } from './server/catalogApi.ts'
import { imageProxyPlugin } from './server/imageProxy.ts'
import { vtonProxyPlugin } from './server/vtonProxy.ts'

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    vtonProxyPlugin(),
    imageProxyPlugin(),
    catalogApiPlugin(),
  ],
})
