<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import GraphCanvas from './components/GraphCanvas.vue'
import { api, taxonomyGraph, type Graph, type TaxonomyNode } from './lib/api'
import './style.css'

const graph = ref<Graph>({ nodes: [], edges: [] })
const loading = ref(true)
const controller = new AbortController()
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
  }
}
onMounted(() => {
  void loadGraph()
  window.addEventListener('online', loadGraph)
})
onBeforeUnmount(() => {
  controller.abort()
  clearTimeout(retry)
  window.removeEventListener('online', loadGraph)
})
</script>

<template>
  <main class="graph-page" aria-label="猫科动物知识图谱" :aria-busy="loading">
    <GraphCanvas :graph="graph" />
  </main>
</template>
