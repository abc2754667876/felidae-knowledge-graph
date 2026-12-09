<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import GraphCanvas from './components/GraphCanvas.vue'
import StartupLoader from './components/StartupLoader.vue'
import { api, taxonomyGraph, type Graph, type TaxonomyNode } from './lib/api'
import './style.css'

const graph = ref<Graph>({ nodes: [], edges: [] })
const loading = ref(true)
const initialLoadSettled = ref(false)
const minimumDurationElapsed = ref(false)
const showStartupLoader = computed(() => !initialLoadSettled.value || !minimumDurationElapsed.value)
const controller = new AbortController()
let minimumDurationTimer: ReturnType<typeof setTimeout> | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let attempts = 0

async function loadGraph() {
  clearTimeout(retry)
  loading.value = true
  try {
    const data = await api<{ items: TaxonomyNode[] }>('/taxonomy', controller.signal)
    if (!controller.signal.aborted) {
      graph.value = taxonomyGraph(data.items)
      attempts = 0
    }
  } catch {
    // Keep the canvas free of interface elements; recover when the service returns.
    if (!controller.signal.aborted) {
      retry = setTimeout(loadGraph, Math.min(30000, 2000 * 2 ** attempts++))
    }
  } finally {
    loading.value = false
    initialLoadSettled.value = true
  }
}
onMounted(() => {
  minimumDurationTimer = setTimeout(() => {
    minimumDurationElapsed.value = true
  }, 3000)
  void loadGraph()
  window.addEventListener('online', loadGraph)
})
onBeforeUnmount(() => {
  controller.abort()
  clearTimeout(retry)
  clearTimeout(minimumDurationTimer)
  window.removeEventListener('online', loadGraph)
})
</script>

<template>
  <main class="graph-page" aria-label="猫科动物知识图谱" :aria-busy="loading || showStartupLoader" :inert="showStartupLoader">
    <GraphCanvas :graph="graph" />
  </main>
  <Transition name="startup-loader">
    <StartupLoader v-if="showStartupLoader" />
  </Transition>
</template>
