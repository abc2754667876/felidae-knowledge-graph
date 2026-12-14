<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { createBackgroundMusic } from './lib/backgroundMusic'
import { preloadEarthTextures } from './lib/earthTextureCache'

import GlobalSearch from './components/GlobalSearch.vue'
import searchIcon from './assets/icons/magnifyingglass.svg'
import { isRegion, loadRegionEdges, type SearchItem } from './lib/search'
import StartupLoader from './components/StartupLoader.vue'
import SpeciesBackground from './components/SpeciesBackground.vue'
import SpeciesSidebar from './components/SpeciesSidebar.vue'
import logo from './assets/icons/logo.svg'
import sunIcon from './assets/icons/sun.max.fill.svg'
import moonIcon from './assets/icons/moon.fill.svg'
import { api, taxonomyGraph, type Graph, type GraphEdge, type TaxonomyNode } from './lib/api'
import './style.css'

const GraphCanvas = defineAsyncComponent(() => import('./components/GraphCanvas.vue'))
const graphCanvas = ref<InstanceType<typeof GraphCanvas>>()

const taxonomy = ref<Graph>({ nodes: [], edges: [] })
const region = ref<{ node: SearchItem; edges: GraphEdge[] }>()
const previewRegion = ref<{ node: SearchItem; edges: GraphEdge[] }>()
const graph = computed<Graph>(() => {
  const regions = [region.value, previewRegion.value].filter((item, index, items) =>
    item && !items.slice(index + 1).some(next => next?.node.id === item.node.id))
  return {
    nodes: [...taxonomy.value.nodes, ...regions.flatMap(item => item ? [item.node] : [])],
    edges: [...taxonomy.value.edges, ...regions.flatMap(item => item?.edges ?? [])],
  }
})
const searchOpen = ref(false)
let previewRequest: AbortController | undefined
const previewEdges = new Map<string, GraphEdge[]>()
function openSearch() {
  if (showStartupLoader.value || searchOpen.value) return
  searchOpen.value = true
  graphCanvas.value?.startSearchPreview()
  previewEdges.clear()
  void graphCanvas.value?.playSidebarSound(true)
}
function searchShortcut(event: KeyboardEvent) {
  if (event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return
  event.preventDefault()
  openSearch()
}
function closeSearch() {
  previewRequest?.abort()
  graphCanvas.value?.endSearchPreview()
  previewRegion.value = undefined
  searchOpen.value = false
  void graphCanvas.value?.playSidebarSound(false)
}
async function previewResult(item?: SearchItem) {
  previewRequest?.abort()
  if (!item) {
    graphCanvas.value?.previewNode()
    previewRegion.value = undefined
    return
  }
  const request = previewRequest = new AbortController()
  if (isRegion(item)) {
    try {
      const edges = previewEdges.get(item.id) ?? await loadRegionEdges(item.id, taxonomy.value.nodes, request.signal)
      if (request.signal.aborted || !searchOpen.value) return
      previewEdges.set(item.id, edges)
      previewRegion.value = { node: item, edges }
    } catch {
      // An unavailable preview must still allow selecting or leaving the result.
      return
    }
  } else {
    previewRegion.value = undefined
  }
  await nextTick()
  if (!request.signal.aborted && searchOpen.value) graphCanvas.value?.previewNode(item.id)
}
async function locateResult(item: SearchItem, edges: GraphEdge[]) {
  previewRequest?.abort()
  graphCanvas.value?.endSearchPreview(true)
  previewRegion.value = undefined
  searchOpen.value = false
  region.value = isRegion(item) ? { node: item, edges } : undefined
  if (sidebarSpeciesId.value && selectedTaxonId.value === item.id) sidebar.value?.resetMember()
  await nextTick()
  graphCanvas.value?.focusNode(item.id, true)
}
function selectionChanged(id?: string, previousId?: string) {
  if (region.value?.node.id === previousId) region.value = undefined
  selectedTaxonId.value = region.value?.node.id === id ? undefined : id
  sidebarSpeciesId.value = undefined
}
const sidebar = ref<InstanceType<typeof SpeciesSidebar>>()
const loading = ref(true)
const backgroundSpeciesId = ref<string>()
const selectedSpeciesId = ref<string>()
const sidebarSpeciesId = ref<string>()
const selectedTaxonId = ref<string>()
const selectedTaxon = computed(() => graph.value.nodes.find(node => node.id === selectedTaxonId.value))
const theme = ref<'dark' | 'light'>('dark')
const themeAction = computed(() => theme.value === 'dark' ? '切换为日间模式' : '切换为夜间模式')
function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
  void graphCanvas.value?.playModeToggleSound()
}
const hoveringHeader = ref(false)
const headerOverlapsGraph = ref(false)
const showHeader = computed(() => !headerOverlapsGraph.value || hoveringHeader.value)
const initialLoadSettled = ref(false)
const resourcesSettled = ref(false)
const canvasResourcesSettled = ref(false)
const maximumDurationElapsed = ref(false)
const minimumDurationElapsed = ref(false)
const showStartupLoader = computed(() => !initialLoadSettled.value || !minimumDurationElapsed.value ||
  (!maximumDurationElapsed.value && (!resourcesSettled.value || !canvasResourcesSettled.value)))
const controller = new AbortController()
let minimumDurationTimer: ReturnType<typeof setTimeout> | undefined
let maximumDurationTimer: ReturnType<typeof setTimeout> | undefined
let music: ReturnType<typeof createBackgroundMusic> | undefined
let retry: ReturnType<typeof setTimeout> | undefined
let attempts = 0

async function loadGraph() {
  clearTimeout(retry)
  loading.value = true
  try {
    const data = await api<{ items: TaxonomyNode[] }>('/taxonomy', controller.signal, initialLoadSettled.value ? 12000 : 0)
    if (!controller.signal.aborted) {
      taxonomy.value = taxonomyGraph(data.items)
      attempts = 0
    }
  } catch {
    // Keep the canvas free of interface elements; recover when the service returns.
    if (!controller.signal.aborted) {
      retry = setTimeout(loadGraph, Math.min(30000, 2000 * 2 ** attempts++))
    }
  } finally {
    loading.value = false
    if (!controller.signal.aborted && !initialLoadSettled.value) {
      initialLoadSettled.value = true
      music = createBackgroundMusic()
      void music.preload().catch(() => {
        // An unavailable optional resource must never block the graph.
      }).finally(() => { resourcesSettled.value = true })
    }
  }
}
onMounted(() => {
  preloadEarthTextures()
  minimumDurationTimer = setTimeout(() => {
    minimumDurationElapsed.value = true
  }, 1500)
  maximumDurationTimer = setTimeout(() => { maximumDurationElapsed.value = true }, 5000)
  void loadGraph()
  window.addEventListener('keydown', searchShortcut, true)
  window.addEventListener('online', loadGraph)
})
onBeforeUnmount(() => {
  previewRequest?.abort()
  controller.abort()
  music?.dispose()
  clearTimeout(maximumDurationTimer)
  clearTimeout(retry)
  clearTimeout(minimumDurationTimer)
  window.removeEventListener('keydown', searchShortcut, true)
  window.removeEventListener('online', loadGraph)
})
</script>

<template>
  <main class="graph-page" :data-theme="theme" aria-label="猫科动物知识图谱" :aria-busy="loading || showStartupLoader" :inert="showStartupLoader">
    <SpeciesBackground :species-id="sidebarSpeciesId ?? backgroundSpeciesId" :selected-species-id="sidebarSpeciesId ?? selectedSpeciesId" />
    <GraphCanvas ref="graphCanvas" v-if="initialLoadSettled" @resources-ready="canvasResourcesSettled = true" :graph="graph" :theme="theme" :ready="!showStartupLoader && !searchOpen" :top-inset="104" :occlusion-height="80"
      @header-overlap="headerOverlapsGraph = $event" @background-species="backgroundSpeciesId = $event"
      @selected-species="selectedSpeciesId = $event" @selected-node="selectionChanged" />
    <Transition name="species-sidebar">
      <SpeciesSidebar ref="sidebar" v-if="selectedTaxonId" :species-id="selectedTaxonId" :node-type="selectedTaxon?.type"
        :label="selectedTaxon?.label"
        @photo-change="graphCanvas?.playButtonClickSound()"
        @viewer-toggle="graphCanvas?.playButtonClickSound()"
        @sources-toggle="graphCanvas?.playButtonClickSound()"
        @link-click="graphCanvas?.playLinkClickSound()"
        @member-open="sidebarSpeciesId = $event" @member-return="sidebarSpeciesId = undefined"
        @close="graphCanvas?.clearSelection()" />
    </Transition>
    <div
      class="titlebar-reveal"
      :class="{ 'is-visible': showHeader }"
      @pointerenter="hoveringHeader = $event.pointerType === 'mouse'"
      @pointerleave="hoveringHeader = false"
    >
      <Transition name="titlebar">
        <header v-show="showHeader" class="titlebar" :class="{ 'has-content-behind': headerOverlapsGraph }">
          <div class="titlebar-brand">
            <span class="titlebar-logo" aria-hidden="true" :style="{ '--brand-logo': `url(${JSON.stringify(logo)})` }" />
            <span class="titlebar-name">FELIDAE</span>
          </div>
          <div class="titlebar-actions">
            <button
              type="button"
              class="graph-control theme-toggle"
              :aria-label="themeAction"
              :title="themeAction"
              :aria-pressed="theme === 'light'"
              @click="toggleTheme"
            >
              <span class="graph-control-icon" aria-hidden="true"
                :style="{ '--control-icon': `url(${JSON.stringify(theme === 'dark' ? moonIcon : sunIcon)})` }" />
            </button>
            <button type="button" class="graph-control search-toggle" aria-label="全局搜索" aria-haspopup="dialog"
              aria-keyshortcuts="Meta+K Control+K" title="全局搜索 (⌘ K / Ctrl K)" @click="openSearch">
              <span class="graph-control-icon" aria-hidden="true"
                :style="{ '--control-icon': `url(${JSON.stringify(searchIcon)})` }" />
            </button>
          </div>
        </header>
      </Transition>
    </div>
    <GlobalSearch v-if="searchOpen" :nodes="taxonomy.nodes" @close="closeSearch" @select="locateResult"
      @preview="previewResult"
      @navigate="graphCanvas?.playNodeMouseEnterSound()" @click-sound="graphCanvas?.playButtonClickSound()" />
  </main>
  <StartupLoader v-if="showStartupLoader" />
</template>
