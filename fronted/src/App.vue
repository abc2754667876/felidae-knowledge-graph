<script setup lang="ts">
import { computed, defineAsyncComponent, nextTick, onBeforeUnmount, onMounted, provide, ref, shallowRef, watch } from 'vue'
import { graphSwitch } from './config/graphSwitch'
import { createBackgroundMusic } from './lib/backgroundMusic'
import { preloadEarthTextures } from './lib/earthTextureCache'

import { openGlobeKey, type GlobeSubject } from './lib/distributionGlobe'
import ExplorationGuide from './components/ExplorationGuide.vue'
import GeographyFilters from './components/GeographyFilters.vue'
import GraphFilters from './components/GraphFilters.vue'
import { relatedNodes } from './lib/graphFilters'
import GraphModeMenu from './components/GraphModeMenu.vue'
import LoadingSpinner from './components/LoadingSpinner.vue'
import { countryView, loadGraphView, modeLabels, type GraphMode, type GraphView } from './lib/graphModes'
import comparisonIcon from './assets/icons/rectangle.split.3x1.fill.svg'
import SpeciesComparison from './components/SpeciesComparison.vue'
import pathIcon from './assets/icons/point.3.filled.connected.trianglepath.dotted.svg'
import LocalExplorer from './components/LocalExplorer.vue'
import { createLocalGraph, type LocalGraph } from './lib/localGraph'
import RelationshipExplorer from './components/RelationshipExplorer.vue'
import { classificationPath, localPath, regionPath, type Relationship } from './lib/relationship'
import GlobalSearch from './components/GlobalSearch.vue'
import searchIcon from './assets/icons/magnifyingglass.svg'
import sparkleIcon from './assets/icons/sparkles.svg'
import Orb from './components/Orb.vue'
import type { AgentEntityRef, AgentUIAction } from './lib/agent'
import { isRegion, loadRegionEdges, loadRegionSpeciesGroups, type RegionSpeciesGroup, type SearchItem } from './lib/search'
import StartupLoader from './components/StartupLoader.vue'
import SpeciesBackground from './components/SpeciesBackground.vue'
import SpeciesSidebar from './components/SpeciesSidebar.vue'
import logo from './assets/icons/logo.svg'
import sunIcon from './assets/icons/sun.max.fill.svg'
import moonIcon from './assets/icons/moon.fill.svg'
import { api, taxonomyGraph, type Graph, type GraphEdge, type Region, type Species, type TaxonomyNode } from './lib/api'
import './style.css'

const DistributionGlobe = defineAsyncComponent(() => import('./components/DistributionGlobe.vue'))
const globe = shallowRef<GlobeSubject>()
const AgentPanel = defineAsyncComponent(() => import('./components/AgentPanel.vue'))
const agentOpen = ref(false)
const agentMounted = ref(false)
const GraphCanvas = defineAsyncComponent(() => import('./components/GraphCanvas.vue'))
const graphCanvas = ref<InstanceType<typeof GraphCanvas>>()

const taxonomy = ref<Graph>({ nodes: [], edges: [] })
const region = ref<{ node: SearchItem; edges: GraphEdge[] }>()
const previewRegion = ref<{ node: SearchItem; edges: GraphEdge[] }>()
const menuOpen = ref(false)
const filtersOpen = ref(false)
watch(filtersOpen, open => { void graphCanvas.value?.playSidebarSound(open) })
const matches = shallowRef<Set<string>>()
const view = shallowRef<GraphView>()
const dimension = computed(() => view.value?.mode ?? 'taxonomy')
const base = computed(() => view.value?.graph ?? taxonomy.value)
const subjects = computed(() => taxonomy.value.nodes.filter(n => n.type === 'Species'))
const local = shallowRef<LocalGraph>()
function openLocal(id: string) {
  const center = subjects.value.find(node => node.id === id)
  if (!center) return
  cancelSwitch()
  menuOpen.value = filtersOpen.value = false
  applyView({ mode: 'taxonomy', graph: taxonomy.value })
  local.value = createLocalGraph(center, taxonomy.value)
}
function closeLocal() {
  pickedIds.value = []
  local.value?.dispose()
  local.value = undefined
  graphCanvas.value?.focusSurface()
  void graphCanvas.value?.playModeToggleSound()
}
const pending = ref<'switching' | 'loading'>()
const failed = ref<{ mode: GraphMode; subject?: string | Region; fromMenu: boolean }>()
let viewRequest: AbortController | undefined

function cancelSwitch() {
  viewRequest?.abort()
  pending.value = undefined
  failed.value = undefined
}
function applyView(result: GraphView, playToggle = true) {
  pickedIds.value = []
  region.value = undefined
  graphCanvas.value?.clearSelection()
  view.value = result.mode === 'taxonomy' ? undefined : result
  if (playToggle) void graphCanvas.value?.playModeToggleSound()
}
async function switchGraph(next: GraphMode, subject?: string | Region, fromMenu = false) {
  cancelSwitch()
  const subjectId = typeof subject === 'object' ? subject.id : subject
  if (next === dimension.value && subjectId === (view.value?.country?.id ?? view.value?.speciesId)) return
  const request = viewRequest = new AbortController()
  const menuSwitch = fromMenu && next !== dimension.value
  const earliestLoadingEnd = performance.now() + graphSwitch.minLoadingMs
  pending.value = 'loading'
  try {
    const result = typeof subject === 'object'
      ? countryView(subject, await loadRegionSpeciesGroups(subject.id, request.signal))
      : await loadGraphView(next, taxonomy.value, request.signal, subject)
    if (request.signal.aborted) return
    // 加载和布局已用掉的时间从最短等待时间中扣除。
    const flyTo = menuSwitch && graphCanvas.value?.prepareGraphSwitch(result.graph, request.signal)
    const remaining = earliestLoadingEnd - performance.now()
    if (menuSwitch && remaining > 0) {
      await new Promise(resolve => window.setTimeout(resolve, remaining))
      if (request.signal.aborted) return
    }
    pending.value = 'switching'
    if (exploring.value) {
      closeExplorer()
      await nextTick()
      if (request.signal.aborted) return
    }
    if (flyTo) {
      // 加载提示消失后单独计时，慢请求也保留完整的停顿。
      await nextTick()
      await new Promise(resolve => window.setTimeout(resolve, graphSwitch.departureHoldMs))
      if (request.signal.aborted) return
      await flyTo(() => applyView(result, false))
    } else applyView(result)
  } catch {
    if (!request.signal.aborted) {
      cancelSwitch()
      failed.value = { mode: next, subject, fromMenu }
    }
  } finally {
    if (!request.signal.aborted) pending.value = undefined
  }
}
function changeSubject(event: Event) {
  const select = event.target as HTMLSelectElement
  const id = select.value
  // Keep the picker in sync with the displayed graph until the request succeeds.
  select.value = view.value?.speciesId ?? ''
  void switchGraph(dimension.value, id || undefined)
}
function chooseMode(next: GraphMode) {
  if (next === dimension.value && !view.value?.country) return cancelSwitch()
  const subject = sidebarSpeciesId.value ?? selectedSpeciesId.value ?? view.value?.speciesId
  void switchGraph(next, next === 'evidence' ? subject : undefined, true)
}
function openGlobe(subject: GlobeSubject) {
  cancelSwitch()
  globe.value = subject
  void graphCanvas.value?.playButtonClickSound()
}
provide(openGlobeKey, openGlobe)
function openOverview() {
  const family = taxonomy.value.nodes.find(node => node.type === 'Family')
  if (family) openGlobe({ entityId: family.id, label: family.label, overview: true })
}
function closeGlobe() {
  globe.value = undefined
  void graphCanvas.value?.playButtonClickSound()
}
async function showCountry(country: Region, groups: RegionSpeciesGroup[], member?: Species) {
  closeGlobe()
  await leaveExploration()
  // Wait until the modal releases focus and any explorer restores its camera.
  await nextTick()
  if (member) {
    pickedIds.value = []
    if (!base.value.nodes.some(node => node.id === member.id)) await switchGraph('taxonomy')
    region.value = undefined
    await nextTick()
    graphCanvas.value?.focusNode(member.id, true)
  } else {
    applyView(countryView(country, groups))
  }
}

const graph = computed<Graph>(() => {
  if (local.value) return local.value.graph
  const { nodes, edges } = base.value
  const regions = [region.value, previewRegion.value].filter((item, index, items) =>
    item && !nodes.some(n => n.id === item.node.id) && !items.slice(index + 1).some(next => next?.node.id === item.node.id))
  if (!regions.length) return base.value
  return {
    nodes: [...nodes, ...regions.flatMap(item => item ? [item.node] : [])],
    edges: [...edges, ...regions.flatMap(item => item?.edges ?? [])],
  }
})
const highlighted = computed(() => matches.value && relatedNodes(graph.value, matches.value))
const mode = ref<'path' | 'comparison'>()
const exploring = computed(() => !!mode.value)
const pickedIds = ref<string[]>([])
const selection = computed(() => {
  const nodes = new Map(graph.value.nodes.map(node => [node.id, node]))
  return pickedIds.value.flatMap(id => nodes.get(id) ?? [])
})
// Collapsing a branch or releasing a pin can remove selected nodes.
watch(() => local.value?.graph, current => {
  if (current && pickedIds.value.length !== selection.value.length) {
    pickedIds.value = selection.value.map(node => node.id)
  }
})
const species = computed(() => selection.value.filter(node => node.type === 'Species'))
const speciesIds = computed(() => species.value.map(node => node.id))
const selectedPath = computed(() => {
  if (!exploring.value || selection.value.length < 2) return
  if (mode.value === 'comparison') return classificationPath(taxonomy.value, speciesIds.value)
  const areas = selection.value.filter(isRegion)
  if (areas.length > 1) return localPath(graph.value, selection.value)
  const area = areas[0]
  return area ? regionPath(graph.value, selection.value, area) : classificationPath(taxonomy.value, pickedIds.value)
})
const distribution = ref<Relationship>()
function togglePick(id?: string) {
  if (exploring.value) return
  if (!id) {
    pickedIds.value = []
    return
  }
  const node = graph.value.nodes.find(n => n.id === id)
  if (!node || (!isRegion(node) && !taxonomy.value.nodes.some(n => n.id === id))) return
  if (!local.value && isRegion(node) && !pickedIds.value.includes(id) && selection.value.some(isRegion)) {
    pickedIds.value = selection.value.filter(item => !isRegion(item)).map(item => item.id)
  }
  pickedIds.value = pickedIds.value.includes(id)
    ? pickedIds.value.filter(picked => picked !== id) : [...pickedIds.value, id]
  void graphCanvas.value?.playButtonClickSound()
}
function openExplorer(next: 'path' | 'comparison') {
  if (selection.value.length < 2 || (next === 'comparison' && species.value.length < 2)) return
  cancelSwitch()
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
async function leaveExploration() {
  if (exploring.value) {
    closeExplorer()
    await nextTick()
  }
  if (local.value) {
    closeLocal()
    await nextTick()
  }
}
async function openSearch() {
  if (!startupDismissed.value || !guideCompleted.value || searchOpen.value) return
  menuOpen.value = false
  filtersOpen.value = false
  cancelSwitch()
  await leaveExploration()
  pickedIds.value = []
  searchOpen.value = true
  graphCanvas.value?.startSearchPreview()
  previewEdges.clear()
  void graphCanvas.value?.playSidebarSound(true)
}
const agentControlVisible = computed(() => guideCompleted.value && !agentOpen.value && !exploring.value)
function toggleAgent() {
  if (!startupDismissed.value || !guideCompleted.value) return
  if (agentOpen.value) { closeAgent(); return }
  agentMounted.value = true
  agentOpen.value = true
  void graphCanvas.value?.playSidebarSound(true)
}
function closeAgent() {
  if (!agentOpen.value) return
  agentOpen.value = false
  graphCanvas.value?.previewNode()
  void graphCanvas.value?.playSidebarSound(false)
}
async function ensureTaxonomyMode() {
  await leaveExploration()
  if (dimension.value !== 'taxonomy' || view.value?.country) {
    await switchGraph('taxonomy')
  }
}
async function locateAgentEntity(entity: AgentEntityRef) {
  await ensureTaxonomyMode()
  if (entity.type === 'Country' || entity.type === 'Continent') {
    try {
      const edges = await loadRegionEdges(entity.id, taxonomy.value.nodes, controller.signal)
      await locateResult({ id: entity.id, type: entity.type, label: entity.label }, edges)
    } catch {
      // Keep the panel responsive if a region edge request fails.
    }
    return
  }
  const node = taxonomy.value.nodes.find(n => n.id === entity.id)
  await locateResult(node ?? { id: entity.id, type: entity.type, label: entity.label }, [])
}
async function handleAgentAction(action: AgentUIAction) {
  switch (action.type) {
    case 'focus_node':
    case 'open_sidebar': {
      if (!action.nodeId) return
      await ensureTaxonomyMode()
      region.value = undefined
      graphCanvas.value?.highlightNodes()
      await nextTick()
      graphCanvas.value?.focusNode(action.nodeId, true)
      break
    }
    case 'highlight_nodes': {
      await ensureTaxonomyMode()
      region.value = undefined
      graphCanvas.value?.clearSelection()
      await nextTick()
      graphCanvas.value?.highlightNodes(action.nodeIds, action.focusNodeId)
      break
    }
    case 'show_region': {
      if (!action.regionId) return
      await ensureTaxonomyMode()
      try {
        const reg = await api<Region>(`/regions/${encodeURIComponent(action.regionId)}`, controller.signal)
        const edges = await loadRegionEdges(reg.id, taxonomy.value.nodes, controller.signal)
        const node: SearchItem = {
          id: reg.id,
          type: reg.kind === 'continent' ? 'Continent' : 'Country',
          label: reg.displayName,
          nameEn: reg.nameEn,
          iso2: reg.iso2,
        }
        region.value = { node, edges }
        await nextTick()
        graphCanvas.value?.focusNode(reg.id, true)
      } catch {
        // Ignore unavailable region errors.
      }
      break
    }
    case 'open_globe': {
      const target = (action.nodeId && taxonomy.value.nodes.find(n => n.id === action.nodeId))
        ?? taxonomy.value.nodes.find(n => n.type === 'Family')
      if (target) {
        openGlobe({
          entityId: target.id,
          label: target.label,
          species: target.type === 'Species',
          overview: target.type === 'Family',
        })
      }
      break
    }
    case 'switch_graph': {
      if (globe.value) closeGlobe()
      await leaveExploration()
      const targetMode = action.graphMode ?? 'taxonomy'
      if (targetMode === 'geography' && action.regionId) {
        try {
          const reg = await api<Region>(`/regions/${encodeURIComponent(action.regionId)}`, controller.signal)
          await switchGraph('geography', reg)
        } catch {
          return
        }
      } else if (targetMode === 'geography' && action.nodeId) {
        await switchGraph('geography', action.nodeId)
      } else {
        await switchGraph(targetMode)
      }
      if (action.nodeIds?.length) {
        await nextTick()
        graphCanvas.value?.highlightNodes(action.nodeIds)
      }
      break
    }
    case 'open_path': {
      if (globe.value) closeGlobe()
      await ensureTaxonomyMode()
      const validIds = [...new Set(action.nodeIds ?? [])].filter(id => taxonomy.value.nodes.some(n => n.id === id))
      if (validIds.length < 2) return
      graphCanvas.value?.clearSelection()
      pickedIds.value = validIds
      await nextTick()
      openExplorer('path')
      break
    }
    case 'open_comparison': {
      if (globe.value) closeGlobe()
      await ensureTaxonomyMode()
      const validSpeciesIds = [...new Set(action.nodeIds ?? [])]
        .filter(id => taxonomy.value.nodes.some(n => n.id === id && n.type === 'Species'))
        .slice(0, 4)
      if (validSpeciesIds.length < 2) return
      graphCanvas.value?.clearSelection()
      pickedIds.value = validSpeciesIds
      await nextTick()
      openExplorer('comparison')
      break
    }
  }
}
function handleShortcut(event: KeyboardEvent) {
  if (!event.isComposing && !event.altKey && !event.shiftKey && (event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'i') {
    event.preventDefault()
    event.stopPropagation()
    toggleAgent()
    return
  }
  if (event.key === 'Escape' && (menuOpen.value || filtersOpen.value)) return
  const inAgent = event.target instanceof Element && !!event.target.closest('.agent-panel')
  if (event.target instanceof Element && event.target.closest('dialog[open]') && !inAgent) return
  if (event.key === 'Escape' && !event.isComposing && agentOpen.value && inAgent) {
    event.preventDefault()
    event.stopPropagation()
    closeAgent()
    return
  }
  if (event.key === 'Escape' && !event.isComposing && (exploring.value || pickedIds.value.length || local.value)) {
    event.stopPropagation()
    if (exploring.value) closeExplorer()
    else if (pickedIds.value.length) togglePick()
    else closeLocal()
    return
  }
  if (event.isComposing || event.altKey || event.shiftKey || !(event.metaKey || event.ctrlKey)) return
  const key = event.key.toLowerCase()
  if (key === 'k') {
    event.preventDefault()
    void openSearch()
  }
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
  const visible = base.value.nodes.some(n => n.id === item.id)
  if (!visible && (!isRegion(item) || view.value?.speciesId || view.value?.country)) {
    previewRegion.value = undefined
    graphCanvas.value?.previewNode()
    return
  }
  if (isRegion(item) && !visible) {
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
  if (!base.value.nodes.some(n => n.id === item.id)) {
    if (item.type === 'Species' && view.value?.speciesId) {
      await switchGraph(dimension.value, item.id)
    } else if (!isRegion(item) || view.value?.speciesId || view.value?.country) {
      await switchGraph('taxonomy')
    }
  }
  region.value = isRegion(item) && !base.value.nodes.some(n => n.id === item.id) ? { node: item, edges } : undefined
  if (sidebarSpeciesId.value && selectedTaxonId.value === item.id) sidebar.value?.resetMember()
  await nextTick()
  graphCanvas.value?.focusNode(item.id, true)
}
function selectionChanged(id?: string, previousId?: string) {
  if (region.value?.node.id === previousId) region.value = undefined
  selectedTaxonId.value = taxonomy.value.nodes.some(n => n.id === id) ? id : undefined
  selectedDetail.value = id ? view.value?.details?.get(id) : undefined
  sidebarSpeciesId.value = undefined
}
const selectedDetail = ref<string>()
const sidebar = ref<InstanceType<typeof SpeciesSidebar>>()
const loading = ref(true)
const backgroundSpeciesId = ref<string>()
const selectedSpeciesId = ref<string>()
const sidebarSpeciesId = ref<string>()
const selectedTaxonId = ref<string>()
const selectedTaxon = computed(() => graph.value.nodes.find(node => node.id === selectedTaxonId.value))
const activeSidebarId = computed(() => local.value ? undefined : sidebarSpeciesId.value ?? selectedTaxonId.value)
const snowLeopardId = 'mdd:1006024'
watch(activeSidebarId, (id, previousId) => {
  if (id === snowLeopardId) void graphCanvas.value?.playSnowLeopardSound(true)
  else if (!id && previousId === snowLeopardId) void graphCanvas.value?.playSnowLeopardSound(false)
})
const theme = ref<'dark' | 'light'>('dark')
const themeAction = computed(() => theme.value === 'dark' ? '切换为日间模式' : '切换为夜间模式')
function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
  void graphCanvas.value?.playModeToggleSound()
}
const hoveringHeader = ref(false)
const headerOverlapsGraph = ref(false)
const showHeader = computed(() => !!pending.value || menuOpen.value || filtersOpen.value || !headerOverlapsGraph.value || hoveringHeader.value)
const startupDismissed = ref(false)
const initialLoadSettled = ref(false)
const resourcesSettled = ref(false)
const canvasResourcesSettled = ref(false)
const maximumDurationElapsed = ref(false)
const minimumDurationElapsed = ref(false)
const showStartupLoader = computed(() => !initialLoadSettled.value || !minimumDurationElapsed.value ||
  (!maximumDurationElapsed.value && (!resourcesSettled.value || !canvasResourcesSettled.value)))
const guideKey = 'felidae-guide-completed'
function readGuideCompleted() {
  try { return localStorage.getItem(guideKey) === 'true' } catch { return false }
}
const guideCompleted = ref(readGuideCompleted())
async function completeGuide() {
  guideCompleted.value = true
  try { localStorage.setItem(guideKey, 'true') } catch { /* Keep the in-memory preference. */ }
  await nextTick()
  graphCanvas.value?.focusSurface()
}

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
  local.value?.dispose()
  previewRequest?.abort()
  cancelSwitch()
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
  <main class="graph-page" :class="{ exploring, 'startup-pending': showStartupLoader }" :data-theme="theme" :data-graph-mode="local ? 'local' : dimension" aria-label="猫科动物知识图谱" :aria-busy="loading || !startupDismissed || !!pending" :inert="!startupDismissed">
    <SpeciesBackground :species-id="sidebarSpeciesId ?? backgroundSpeciesId" :selected-species-id="sidebarSpeciesId ?? selectedSpeciesId" />
    <GraphCanvas ref="graphCanvas" v-if="initialLoadSettled" @resources-ready="canvasResourcesSettled = true" :local="local" :graph="graph" :view-key="local ? 'local' : dimension + (view?.speciesId ?? view?.country?.id ?? '')" :theme="theme" :ready="!local && startupDismissed && guideCompleted && !searchOpen && !exploring && !pending && !globe && !filtersOpen"
      :highlighted="local || exploring || searchOpen ? undefined : highlighted"
      :agent-control-visible="agentControlVisible"
      :exploring="exploring" :relationship="distribution ?? selectedPath" :picked-ids="mode === 'comparison' ? speciesIds : pickedIds" @pick="togglePick" :top-inset="104" :occlusion-height="80"
      @header-overlap="headerOverlapsGraph = $event" @background-species="backgroundSpeciesId = $event"
      @selected-species="selectedSpeciesId = $event" @selected-node="selectionChanged">
      <template #controls-end>
        <Transition name="agent-fab">
          <button v-show="agentControlVisible" type="button"
            class="graph-control agent-fab" aria-label="图谱智能体"
            :aria-expanded="agentOpen" aria-keyshortcuts="Meta+I Control+I"
            title="图谱智能体 (⌘ I / Ctrl I)"
            @pointerenter="$event.pointerType === 'mouse' && graphCanvas?.playNodeMouseEnterSound()"
            @click="toggleAgent">
            <Orb class="agent-fab-orb" :colors="['#7cff67', '#4cc2e9', '#0c4a3a']"
              :background-color="theme === 'dark' ? '#080808' : '#ffffff'"
              :size="0.82" :glow="0.85" :bleed="0.55" :speed="0.75" :intro="false" :rotate-on-hover="false" />
            <span class="graph-control-icon" aria-hidden="true"
              :style="{ '--control-icon': `url(${JSON.stringify(sparkleIcon)})` }" />
            <span class="agent-fab-tip" aria-hidden="true">图谱智能体 <kbd>Ctrl I</kbd></span>
          </button>
        </Transition>
      </template>
    </GraphCanvas>
    <LocalExplorer v-if="local && !exploring" :session="local" @close="closeLocal" />
    <div v-if="pending === 'loading'" class="mode-loading">
      <LoadingSpinner aria-label="正在加载图谱" />
    </div>
    <div v-else-if="failed" class="mode-feedback mode-glass">
      <span role="alert">{{ modeLabels[failed.mode] }}加载失败</span>
      <button type="button" @click="switchGraph(failed.mode, failed.subject, failed.fromMenu)">重试</button>
      <button type="button" aria-label="关闭提示" @click="failed = undefined">×</button>
    </div>
    <GeographyFilters v-if="view?.mode === 'geography'" v-show="!exploring && !pickedIds.length"
      :view="view" :subjects="subjects" @select="switchGraph('geography', $event)" />
    <div v-else-if="view && !exploring && !pickedIds.length && (view.note || dimension === 'evidence')"
      class="mode-context mode-glass">
      <label v-if="dimension === 'evidence'">
        证据物种
        <select :value="view.speciesId ?? ''" @change="changeSubject">
          <option v-for="node in subjects" :key="node.id" :value="node.id">{{ node.label }}</option>
        </select>
      </label>
      <span v-if="selectedDetail || view.note" class="mode-note">{{ selectedDetail || view.note }}</span>
    </div>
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
      <SpeciesSidebar ref="sidebar" v-if="selectedTaxonId && !local" @explore="openLocal" :species-id="selectedTaxonId" :node-type="selectedTaxon?.type"
        :label="selectedTaxon?.label"
        @photo-change="graphCanvas?.playButtonClickSound()"
        @viewer-toggle="graphCanvas?.playButtonClickSound()"
        @sources-toggle="graphCanvas?.playButtonClickSound()"
        @link-click="graphCanvas?.playLinkClickSound()"
        @member-open="sidebarSpeciesId = $event" @member-return="sidebarSpeciesId = undefined"
        @close="graphCanvas?.clearSelection()" />
    </Transition>
    <div
      v-show="!local" class="titlebar-reveal"
      :class="{ 'is-visible': showHeader }"
      @pointerenter="hoveringHeader = $event.pointerType === 'mouse'"
      @pointerleave="hoveringHeader = false"
    >
      <Transition name="titlebar">
        <header v-show="showHeader" class="titlebar" :class="{ 'has-content-behind': headerOverlapsGraph }">
          <div class="titlebar-tools">
            <GraphModeMenu v-model:open="menuOpen" :current="dimension" @select="chooseMode" @globe="openOverview"
              @navigate="graphCanvas?.playNodeMouseEnterSound()"
              @interact="graphCanvas?.playButtonClickSound()" />
            <GraphFilters v-model:open="filtersOpen" v-model:matches="matches" :taxonomy="taxonomy" :graph="graph" />
          </div>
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
    <AgentPanel v-if="agentMounted" :open="agentOpen" :nodes="taxonomy.nodes" :selected-node-id="selectedTaxonId" :graph-mode="dimension" :theme="theme"
      @close="closeAgent" @action="handleAgentAction" @select-entity="locateAgentEntity"
      @preview-entity="graphCanvas?.previewNode($event)"
      @navigate="graphCanvas?.playNodeMouseEnterSound()" @click-sound="graphCanvas?.playButtonClickSound()" />
    <DistributionGlobe v-if="globe" v-bind="globe" @close="closeGlobe" @explore="showCountry"
      @region-toggle="graphCanvas?.playSidebarSound($event)" />
    <GlobalSearch v-if="searchOpen" :nodes="taxonomy.nodes" @close="closeSearch" @select="locateResult"
      @preview="previewResult"
      @navigate="graphCanvas?.playNodeMouseEnterSound()" @click-sound="graphCanvas?.playButtonClickSound()" />
    <ExplorationGuide v-if="startupDismissed && !guideCompleted" @complete="completeGuide"
      @interact="graphCanvas?.playButtonClickSound()" />
  </main>
  <Transition name="startup" @after-leave="startupDismissed = true">
    <StartupLoader v-if="showStartupLoader" />
  </Transition>
</template>
