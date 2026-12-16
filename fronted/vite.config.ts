import { fileURLToPath, URL } from 'node:url'

import { defineConfig, loadEnv } from 'vite'
import vue from '@vitejs/plugin-vue'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  return {
    plugins: [vue()],
    // Discover the lazy globe dependency before the first modal is opened.
    optimizeDeps: { include: ['globe.gl'] },
    server: {
      port: 5173,
      proxy: {
        '/api/v1/earth': {
          target: 'https://felidae.oss-cn-beijing.aliyuncs.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/v1/, ''),
          bypass(req, res) {
            if (!/^\/api\/v1\/earth\/(4k|22k)_marble\.jpg$/.test(req.url ?? '')) {
              if (res) { res.statusCode = 400; res.end('Invalid earth image path') }
              return false
            }
          },
        },
        '/api/v1/images': {
          target: 'https://felidae.oss-cn-beijing.aliyuncs.com',
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/api\/v1/, ''),
          bypass(req, res) {
            if (!/^\/api\/v1\/images\/\d{1,20}\/[1-9]\d{0,19}\.jpg$/.test(req.url ?? '')) {
              if (res) {
                res.statusCode = 400
                res.end('Invalid photo path')
              }
              return false
            }
          },
        },
        '/api/v1/audio/bgm': {
          target: 'https://felidae.oss-cn-beijing.aliyuncs.com',
          changeOrigin: true,
          rewrite: () => '/sounds/bgm1.mp3',
        },
        ...(env.AGENT_PROXY_TARGET ? {
          '/api/v1/agent': {
            target: env.AGENT_PROXY_TARGET,
            changeOrigin: true,
          },
        } : {}),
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
