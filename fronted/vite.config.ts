import { fileURLToPath, URL } from 'node:url'

import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [vue()],
    server: {
      port: 5173,
      proxy: {
        '/api/v1/audio/bgm': {
          target: 'https://felidae.oss-cn-beijing.aliyuncs.com',
          changeOrigin: true,
          rewrite: () => '/sounds/bgm1.mp3',
        },
        '/api': {
          target: env.API_PROXY_TARGET || 'https://felidae-api.zhuanzhugk.com',
          changeOrigin: true,
        },
      },
    },
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url)),
      },
    },
  }
})
