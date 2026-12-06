import { createSSRApp } from 'vue'
import App from './App.vue'

// 向 uni-app 返回 Vue 应用实例，由框架接手 H5 与小程序的初始化。
export function createApp() {
  const app = createSSRApp(App)
  return { app }
}
