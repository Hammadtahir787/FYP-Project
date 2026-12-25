import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import path from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { catalogApiPlugin } from './server/catalogApi.ts'
import { imageProxyPlugin } from './server/imageProxy.ts'
import { vtonProxyPlugin } from './server/vtonProxy.ts'

function spaPreviewFallbackPlugin(): Plugin {
  return {
    name: 'vton-spa-preview-fallback',
    configurePreviewServer(server) {
      server.middlewares.use((req, _res, next) => {
        const url = (req.url ?? '/').split('?')[0]
        const accept = req.headers.accept ?? ''
        const isHtmlNav =
          req.method === 'GET' &&
          accept.includes('text/html') &&
          !url.startsWith('/api/') &&
          !url.startsWith('/uploads/') &&
          !path.posix.extname(url)
        if (isHtmlNav && url !== '/' && url !== '/index.html') {
          req.url = '/index.html'
        }
        next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    vtonProxyPlugin(),
    imageProxyPlugin(),
    catalogApiPlugin(),
    spaPreviewFallbackPlugin(),
  ],
  preview: {
    host: '0.0.0.0',
    port: Number(process.env.PORT) || 4173,
    allowedHosts: true,
  },
})
