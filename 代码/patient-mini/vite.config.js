import { defineConfig, loadEnv } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'CLINIC_')
  const proxy = {
    '/api': {
      target: env.CLINIC_DEV_API_TARGET || 'http://127.0.0.1:8091',
      configure(serverProxy) {
        // The browser calls the local H5 proxy on its own origin.
        serverProxy.on('proxyReq', request => request.removeHeader('origin'))
      }
    }
  }
  return {
    plugins: [uni()],
    server: {
      host: 'localhost',
      port: 5174,
      strictPort: true,
      proxy
    },
    preview: {
      host: 'localhost',
      port: 5174,
      strictPort: true,
      proxy
    }
  }
})
