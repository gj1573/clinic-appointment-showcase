import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue2'

// 工作台使用 Vue 2 插件和固定开发端口，端口与后端允许的来源配置对应。
export default defineConfig({
  plugins: [vue()],
  server: { host: 'localhost', port: 5173, strictPort: true },
  preview: { host: 'localhost', port: 5173, strictPort: true }
})
