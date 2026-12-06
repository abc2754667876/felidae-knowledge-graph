<script setup lang="ts">
import { ref } from 'vue'

const checking = ref(false)
const message = ref('点击下方按钮，检查后端连接。')

async function checkBackend() {
  checking.value = true
  try {
    const response = await fetch('/api/health', { signal: AbortSignal.timeout(5000) })
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    const data: { status: string } = await response.json()
    if (data.status !== 'ok') throw new Error('Unexpected health status')
    message.value = '后端连接正常。'
  } catch {
    message.value = '后端连接失败，请确认 Go 服务已在 8080 端口启动。'
  } finally {
    checking.value = false
  }
}
</script>

<template>
  <main>
    <h1>猫科动物知识图谱</h1>
    <p>Vue 3 前端已启动。</p>
    <button :disabled="checking" @click="checkBackend">
      {{ checking ? '正在检查…' : '检查后端连接' }}
    </button>
    <p role="status">{{ message }}</p>
  </main>
</template>

<style>
body {
  margin: 0;
  color: #24342d;
  background: #f5f7f5;
  font-family: system-ui, sans-serif;
}

main {
  max-width: 48rem;
  margin: 10vh auto;
  padding: 2rem;
}

button {
  padding: 0.65rem 1rem;
  border: 0;
  border-radius: 0.5rem;
  color: white;
  background: #287653;
  font: inherit;
  cursor: pointer;
}

button:disabled {
  cursor: wait;
  opacity: 0.6;
}
</style>
