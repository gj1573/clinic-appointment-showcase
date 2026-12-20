import { defineConfig, loadEnv } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

// uni 插件处理跨端构建。dev 和 preview 共用 H5 的 API 转发规则。
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'CLINIC_')
  const proxy = {
    '/ws/visits': { target: env.CLINIC_DEV_API_TARGET || 'http://127.0.0.1:8091', ws: true },
    '/api': {
      target: env.CLINIC_DEV_API_TARGET || 'http://127.0.0.1:8091',
      configure(serverProxy) {
        // 浏览器请求本地同源代理，转发给后端时去掉浏览器的 Origin。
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
