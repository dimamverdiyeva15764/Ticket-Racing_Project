import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type ProxyOptions } from 'vite'

const DEFAULT_GATEWAY = 'http://localhost:8080'
const HOST = '127.0.0.1'

// The browser always calls `/api/...`; the dev and preview servers forward
// those requests to the TicketRace NGINX gateway and strip the `/api` prefix.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const gateway = process.env.TICKETRACE_GATEWAY || env.TICKETRACE_GATEWAY || DEFAULT_GATEWAY

  const proxy: Record<string, ProxyOptions> = {
    '/api': {
      target: gateway,
      changeOrigin: true,
      rewrite: (path) => path.replace(/^\/api(?=\/|$)/, '') || '/',
    },
  }

  return {
    plugins: [react()],
    server: { host: HOST, port: 5173, strictPort: true, proxy },
    preview: { host: HOST, port: 4173, strictPort: true, proxy },
  }
})
