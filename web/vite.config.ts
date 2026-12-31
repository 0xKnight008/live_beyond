import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { inspectAttr } from 'kimi-plugin-inspect-react'

export default defineConfig({
  base: '/',
  plugins: [inspectAttr(), react()],
  server: {
    port: 3000,
    proxy: {
      '/api': {
        target: 'http://localhost:8788',
        changeOrigin: true,
        rewrite: (requestPath) => requestPath.replace(/^\/api/, ''),
      },
    },
  },
  build: {
    rollupOptions: {
      input: {
        main: path.resolve(__dirname, 'index.html'),
        terms: path.resolve(__dirname, 'terms/index.html'),
        privacy: path.resolve(__dirname, 'privacy/index.html'),
        zhCN: path.resolve(__dirname, 'zh-cn/index.html'),
        zhCNTerms: path.resolve(__dirname, 'zh-cn/terms/index.html'),
        zhCNPrivacy: path.resolve(__dirname, 'zh-cn/privacy/index.html'),
        esUS: path.resolve(__dirname, 'es-us/index.html'),
        esUSTerms: path.resolve(__dirname, 'es-us/terms/index.html'),
        esUSPrivacy: path.resolve(__dirname, 'es-us/privacy/index.html'),
        login: path.resolve(__dirname, 'login/index.html'),
        dashboard: path.resolve(__dirname, 'dashboard/index.html'),
        watch: path.resolve(__dirname, 'watch/index.html'),
      },
    },
  },
  resolve: { alias: { '@': path.resolve(__dirname, './src') } },
})
