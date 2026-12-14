<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { createBackgroundMusic } from './lib/backgroundMusic'
import { preloadEarthTextures } from './lib/earthTextureCache'

import comparisonIcon from './assets/icons/rectangle.split.3x1.fill.svg'
import SpeciesComparison from './components/SpeciesComparison.vue'
import pathIcon from './assets/icons/point.3.filled.connected.trianglepath.dotted.svg'
import RelationshipExplorer from './components/RelationshipExplorer.vue'
import { classificationPath, regionPath, type Relationship } from './lib/relationship'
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
const mode = ref<'path' | 'comparison'>()
const exploring = computed(() => !!mode.value)
const pickedIds = ref<string[]>([])
const selection = computed(() => {
  const nodes = new Map(graph.value.nodes.map(node => [node.id, node]))
  return pickedIds.value.flatMap(id => nodes.get(id) ?? [])
})
const species = computed(() => selection.value.filter(node => node.type === 'Species'))
const speciesIds = computed(() => species.value.map(node => node.id))
const selectedPath = computed(() => {
  if (!exploring.value || selection.value.length < 2) return
  if (mode.value === 'comparison') return classificationPath(taxonomy.value, speciesIds.value)
  const area = selection.value.find(isRegion)
  return area ? regionPath(graph.value, selection.value, area) : classificationPath(taxonomy.value, pickedIds.value)
})
const distribution = ref<Relationship>()
function togglePick(id?: string) {
  if (exploring.value) return
  if (!id) {
    pickedIds.value = []
    return
  }
  pickedIds.value = pickedIds.value.includes(id)
    ? pickedIds.value.filter(picked => picked !== id) : [...pickedIds.value, id]
  void graphCanvas.value?.playButtonClickSound()
}
function openExplorer(next: 'path' | 'comparison') {
  if (selection.value.length < 2 || (next === 'comparison' && species.value.length < 2)) return
  mode.value = next
  void graphCanvas.value?.playSidebarSound(true)
}
function closeExplorer() {
  mode.value = undefined
  distribution.value = undefined
  pickedIds.value = []
  graphCanvas.value?.focusSurface()
  void graphCanvas.value?.playSidebarSound(false)
}
const searchOpen = ref(false)
let previewRequest: AbortController | undefined
const previewEdges = new Map<string, GraphEdge[]>()
async function openSearch() {
  if (showStartupLoader.value || searchOpen.value) return
  if (exploring.value) {
    closeExplorer()
    await nextTick()
  }
  pickedIds.value = []
  searchOpen.value = true
  graphCanvas.value?.startSearchPreview()
  previewEdges.clear()
  void graphCanvas.value?.playSidebarSound(true)
}
function handleShortcut(event: KeyboardEvent) {
  if (event.target instanceof Element && event.target.closest('dialog[open]')) return
  if (event.key === 'Escape' && !event.isComposing && (exploring.value || pickedIds.value.length)) {
    event.stopPropagation()
    if (exploring.value) closeExplorer()
    else togglePick()
    return
  }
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
      pickedIds.value = selection.value.map(node => node.id)
      if (exploring.value && (mode.value === 'comparison' ? species.value : selection.value).length < 2) closeExplorer()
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
  window.addEventListener('keydown', handleShortcut, true)
  window.addEventListener('online', loadGraph)
})
onBeforeUnmount(() => {
  previewRequest?.abort()
  controller.abort()
  music?.dispose()
  clearTimeout(maximumDurationTimer)
  clearTimeout(retry)
  clearTimeout(minimumDurationTimer)
  window.removeEventListener('keydown', handleShortcut, true)
  window.removeEventListener('online', loadGraph)
})
</script>

<template>
  <main class="graph-page" :class="{ exploring }" :data-theme="theme" aria-label="猫科动物知识图谱" :aria-busy="loading || showStartupLoader" :inert="showStartupLoader">
    <SpeciesBackground :species-id="sidebarSpeciesId ?? backgroundSpeciesId" :selected-species-id="sidebarSpeciesId ?? selectedSpeciesId" />
    <GraphCanvas ref="graphCanvas" v-if="initialLoadSettled" @resources-ready="canvasResourcesSettled = true" :graph="graph" :theme="theme" :ready="!showStartupLoader && !searchOpen && !exploring"
      :exploring="exploring" :relationship="distribution ?? selectedPath" :picked-ids="mode === 'comparison' ? speciesIds : pickedIds" @pick="togglePick" :top-inset="104" :occlusion-height="80"
      @header-overlap="headerOverlapsGraph = $event" @background-species="backgroundSpeciesId = $event"
      @selected-species="selectedSpeciesId = $event" @selected-node="selectionChanged" />
    <RelationshipExplorer v-if="mode === 'path'" :selection="selection" :selected-path="selectedPath"
      @distribution="distribution = $event" @close="closeExplorer" @interact="graphCanvas?.playButtonClickSound()" />
    <SpeciesComparison v-if="mode === 'comparison'" :selection="species" :path="selectedPath"
      @close="closeExplorer" @interact="graphCanvas?.playButtonClickSound()" />
    <TransitionGroup name="path-action" tag="div" class="selection-actions">
      <button v-if="!exploring && pickedIds.length >= 2" key="path" type="button" aria-label="关系路径探索"
        class="graph-control relationship-toggle" @click="openExplorer('path')">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(pathIcon)})` }" />
        <span class="action-label">关系路径探索<span class="path-count">{{ pickedIds.length }}</span></span>
      </button>
      <button v-if="!exploring && pickedIds.length >= 2" key="comparison" type="button" aria-label="物种对比"
        :aria-disabled="species.length < 2" :title="species.length < 2 ? '请至少选择两个物种节点' : undefined"
        class="graph-control comparison-toggle" @click="openExplorer('comparison')">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(comparisonIcon)})` }" />
        <span class="action-label">物种对比<span class="path-count">{{ species.length }}</span></span>
      </button>
    </TransitionGroup>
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
