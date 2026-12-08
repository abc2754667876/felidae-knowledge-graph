<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './components/AppIcon.vue'
import GraphCanvas from './components/GraphCanvas.vue'
import {
  api,
  asGraphNode,
  idPath,
  rankTypes,
  safeSourceUrl,
  taxonomyGraph,
  typeLabels,
  type Evidence,
  type Graph,
  type GraphNode,
  type Page,
  type Region,
  type ReportedStatus,
  type Species,
  type SpeciesDetail,
  type TaxonDetail,
  type TaxonomyNode,
} from './lib/api'
import './style.css'

const theme = ref<'dark' | 'light'>('dark')
try {
  if (localStorage.getItem('felidae-theme') === 'light') theme.value = 'light'
} catch {
  /* Storage may be disabled. */
}
watch(
  theme,
  (value) => {
    document.documentElement.dataset.theme = value
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', value === 'dark' ? '#0b0e11' : '#f6f7f3')
    try {
      localStorage.setItem('felidae-theme', value)
    } catch {
      /* Theme still works for this visit. */
    }
  },
  { immediate: true },
)
const immersive = ref(false),
  mobilePanel = ref<'explore' | 'detail' | null>(null)
const taxonomy = ref<TaxonomyNode[]>([]),
  version = ref(''),
  loading = ref(true),
  loadError = ref('')
const graphLoading = ref(false),
  graphError = ref(''),
  graph = ref<Graph>({ nodes: [], edges: [] })
const scope = ref<TaxonomyNode>(),
  center = ref<SpeciesDetail>(),
  selected = ref<GraphNode>()
const showLabels = ref(true),
  showRelations = ref(false),
  includeTaxonomy = ref(true),
  includeRegions = ref(true)
const graphCanvas = ref<InstanceType<typeof GraphCanvas>>(),
  zoom = ref(100)
const query = ref(''),
  searchLoading = ref(false),
  searchError = ref(''),
  searchResult = ref<Species[]>([]),
  searchTotal = ref(0)
const detailLoading = ref(false),
  detailError = ref(''),
  speciesDetail = ref<SpeciesDetail>(),
  taxonDetail = ref<TaxonDetail>(),
  regionDetail = ref<Region>()
const status = ref<ReportedStatus | null>(null),
  statusError = ref('')
const evidenceOpen = ref(false),
  evidenceLoading = ref(false),
  evidenceError = ref(''),
  evidence = ref<Evidence[]>([]),
  evidenceTotal = ref(0)
const relatedSpecies = ref<Species[]>([]),
  relatedTotal = ref(0),
  relatedLoading = ref(false),
  relatedError = ref(''),
  relatedOpen = ref(false)
const expanded = ref(new Set<string>())
let initAbort: AbortController | undefined,
  graphAbort: AbortController | undefined,
  detailAbort: AbortController | undefined,
  searchAbort: AbortController | undefined,
  evidenceAbort: AbortController | undefined,
  relatedAbort: AbortController | undefined
let searchTimer: ReturnType<typeof setTimeout> | undefined
const allTaxa = computed(() => {
  const items: TaxonomyNode[] = []
  const visit = (node: TaxonomyNode) => {
    items.push(node)
    node.children.forEach(visit)
  }
  taxonomy.value.forEach(visit)
  return items
})
const subfamilies = computed(() =>
  allTaxa.value.filter((t) => t.rank === 'subfamily'),
)
const counts = computed(() => ({
  species: allTaxa.value.filter((t) => t.rank === 'species').length,
  genera: allTaxa.value.filter((t) => t.rank === 'genus').length,
}))
const title = computed(
  () => center.value?.displayName ?? scope.value?.displayName ?? '猫科分类全景',
)
const visibleGraph = computed<Graph>(() => {
  if (center.value) return graph.value
  return taxonomyGraph(scope.value ? [scope.value] : taxonomy.value)
})
const genusList = (subfamily: TaxonomyNode) => subfamily.children
const speciesCount = (node: TaxonomyNode): number =>
  node.rank === 'species'
    ? 1
    : node.children.reduce((sum, child) => sum + speciesCount(child), 0)
const selectedTaxon = computed(() =>
  allTaxa.value.find((t) => t.id === selected.value?.id),
)
const scientificName = computed(
  () =>
    speciesDetail.value?.scientificName ??
    taxonDetail.value?.scientificName ??
    regionDetail.value?.nameEn ??
    selectedTaxon.value?.scientificName,
)
const relationCount = computed(
  () =>
    visibleGraph.value.edges.filter(
      (e) => e.source === selected.value?.id || e.target === selected.value?.id,
    ).length,
)
const centerDistribution = computed(() =>
  graph.value.edges.filter((e) => e.type === 'REPORTED_IN'),
)
const statusNames: Record<string, string> = {
  EX: '灭绝',
  EW: '野外灭绝',
  CR: '极危',
  EN: '濒危',
  VU: '易危',
  NT: '近危',
  LC: '无危',
  DD: '数据缺乏',
  NE: '未评估',
}
const message = (error: unknown) =>
  error instanceof Error &&
  error.name !== 'TypeError' &&
  error.name !== 'TimeoutError'
    ? error.message
    : '无法连接数据服务，请检查网络后重试。'

async function loadTaxonomy() {
  initAbort?.abort()
  const controller = (initAbort = new AbortController())
  loading.value = true
  loadError.value = ''
  try {
    const data = await api<{ taxonomyVersion: string; items: TaxonomyNode[] }>(
      '/taxonomy',
      controller.signal,
    )
    if (controller.signal.aborted) return
    taxonomy.value = data.items
    version.value = data.taxonomyVersion
    if (data.items[0]) {
      expanded.value = new Set(data.items[0].children.map((n) => n.id))
    }
  } catch (error) {
    if (!controller.signal.aborted) loadError.value = message(error)
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}
function resetSelection() {
  detailAbort?.abort()
  evidenceAbort?.abort()
  relatedAbort?.abort()
  selected.value = undefined
  speciesDetail.value = undefined
  taxonDetail.value = undefined
  regionDetail.value = undefined
  detailError.value = ''
  detailLoading.value = false
  status.value = null
  statusError.value = ''
  evidenceOpen.value = false
  evidenceLoading.value = false
  evidenceError.value = ''
  evidence.value = []
  evidenceTotal.value = 0
  relatedOpen.value = false
  relatedLoading.value = false
  relatedError.value = ''
  relatedSpecies.value = []
  relatedTotal.value = 0
}
function overview(branch?: TaxonomyNode) {
  graphAbort?.abort()
  graphLoading.value = false
  graphError.value = ''
  center.value = undefined
  scope.value = branch
  resetSelection()
  mobilePanel.value = null
}
async function fetchGraph(id: string) {
  graphAbort?.abort()
  const controller = (graphAbort = new AbortController())
  graphLoading.value = true
  graphError.value = ''
  const node = graph.value.nodes.find((n) => n.id === id)
  graph.value = { centerId: id, nodes: node ? [node] : [], edges: [] }
  const include = [
    includeTaxonomy.value && 'taxonomy',
    includeRegions.value && 'regions',
  ]
    .filter(Boolean)
    .join(',')
  try {
    const data = await api<Graph>(
      `/species/${idPath(id)}/graph?include=${include}`,
      controller.signal,
    )
    if (!controller.signal.aborted) graph.value = data
  } catch (error) {
    if (!controller.signal.aborted) graphError.value = message(error)
  } finally {
    if (!controller.signal.aborted) graphLoading.value = false
  }
}
async function selectNode(node: GraphNode) {
  resetSelection()
  selected.value = node
  mobilePanel.value = 'detail'
  const controller = (detailAbort = new AbortController())
  detailLoading.value = true
  if (node.type === 'Species') {
    // Enter a species view immediately; clear the preceding graph while the next one loads.
    if (center.value?.id !== node.id) {
      center.value = {
        ...(selectedTaxon.value ?? {
          id: node.id,
          rank: 'species',
          displayName: node.label,
          scientificName: '',
          nameEn: null,
          nameZh: null,
        }),
        isDomestic: null,
        isExtinct: null,
        authority: null,
        authorityYear: null,
        typeLocality: null,
        taxonomyPath: [],
        taxonomyVersion: version.value,
      }
      graph.value = { centerId: node.id, nodes: [node], edges: [] }
      void fetchGraph(node.id)
    }
    void api<{ reportedStatus: ReportedStatus | null }>(
      `/species/${idPath(node.id)}/reported-status`,
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) status.value = data.reportedStatus
      })
      .catch((error) => {
        if (!controller.signal.aborted) statusError.value = message(error)
      })
  }
  try {
    if (node.type === 'Species') {
      const data = await api<SpeciesDetail>(
        `/species/${idPath(node.id)}`,
        controller.signal,
      )
      if (!controller.signal.aborted) {
        speciesDetail.value = data
        center.value = data
      }
    } else if (node.type === 'Country' || node.type === 'Continent') {
      const data = await api<Region>(
        `/regions/${idPath(node.id)}`,
        controller.signal,
      )
      if (!controller.signal.aborted) regionDetail.value = data
    } else {
      const data = await api<TaxonDetail>(
        `/taxa/${idPath(node.id)}`,
        controller.signal,
      )
      if (!controller.signal.aborted) taxonDetail.value = data
    }
  } catch (error) {
    if (!controller.signal.aborted) detailError.value = message(error)
  } finally {
    if (!controller.signal.aborted) detailLoading.value = false
  }
}
function toggleInclude(key: 'taxonomy' | 'regions') {
  if (key === 'taxonomy') {
    if (!includeRegions.value && includeTaxonomy.value) return
    includeTaxonomy.value = !includeTaxonomy.value
  } else {
    if (!includeTaxonomy.value && includeRegions.value) return
    includeRegions.value = !includeRegions.value
  }
  if (center.value) void fetchGraph(center.value.id)
}
function toggleBranch(id: string) {
  const next = new Set(expanded.value)
  if (next.has(id)) next.delete(id)
  else next.add(id)
  expanded.value = next
}
function toggleImmersive() {
  immersive.value = !immersive.value
  mobilePanel.value = null
}
function closeDetail() {
  resetSelection()
  mobilePanel.value = null
}
watch(query, (value) => {
  clearTimeout(searchTimer)
  searchAbort?.abort()
  searchResult.value = []
  searchError.value = ''
  searchTotal.value = 0
  if (!value.trim()) {
    searchLoading.value = false
    return
  }
  searchLoading.value = true
  searchTimer = setTimeout(() => {
    void search(value.trim())
  }, 280)
})
async function search(value: string) {
  searchAbort?.abort()
  const controller = (searchAbort = new AbortController())
  searchLoading.value = true
  searchError.value = ''
  try {
    const data = await api<Page<Species>>(
      `/species?q=${encodeURIComponent(value)}&includeDomestic=true&pageSize=100`,
      controller.signal,
    )
    if (!controller.signal.aborted) {
      searchResult.value = data.items
      searchTotal.value = data.page.total
    }
  } catch (error) {
    if (!controller.signal.aborted) searchError.value = message(error)
  } finally {
    if (!controller.signal.aborted) searchLoading.value = false
  }
}
async function loadEvidence(more = false) {
  if (!selected.value) return
  evidenceAbort?.abort()
  const controller = (evidenceAbort = new AbortController())
  evidenceOpen.value = true
  evidenceLoading.value = true
  evidenceError.value = ''
  const page = more ? Math.floor(evidence.value.length / 20) + 1 : 1
  try {
    const data = await api<Page<Evidence>>(
      `/species/${idPath(selected.value.id)}/evidence?pageSize=20&page=${page}`,
      controller.signal,
    )
    if (!controller.signal.aborted) {
      evidence.value = more ? [...evidence.value, ...data.items] : data.items
      evidenceTotal.value = data.page.total
    }
  } catch (error) {
    if (!controller.signal.aborted) evidenceError.value = message(error)
  } finally {
    if (!controller.signal.aborted) evidenceLoading.value = false
  }
}
async function loadRelated(more = false) {
  if (!selected.value) return
  relatedAbort?.abort()
  const controller = (relatedAbort = new AbortController())
  relatedOpen.value = true
  relatedLoading.value = true
  relatedError.value = ''
  const page = more ? Math.floor(relatedSpecies.value.length / 20) + 1 : 1
  try {
    const data = await api<Page<Species>>(
      `/regions/${idPath(selected.value.id)}/species?includeDomestic=true&pageSize=20&page=${page}`,
      controller.signal,
    )
    if (!controller.signal.aborted) {
      relatedSpecies.value = more
        ? [...relatedSpecies.value, ...data.items]
        : data.items
      relatedTotal.value = data.page.total
    }
  } catch (error) {
    if (!controller.signal.aborted) relatedError.value = message(error)
  } finally {
    if (!controller.signal.aborted) relatedLoading.value = false
  }
}
function keyboard(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    immersive.value = false
    mobilePanel.value = null
  }
  if ((event.ctrlKey || event.metaKey) && event.key === 'k') {
    event.preventDefault()
    immersive.value = false
    mobilePanel.value = 'explore'
    requestAnimationFrame(() =>
      document.getElementById('species-search')?.focus(),
    )
  }
}
onMounted(() => {
  void loadTaxonomy()
  window.addEventListener('keydown', keyboard)
})
onBeforeUnmount(() => {
  ;[
    initAbort,
    graphAbort,
    detailAbort,
    searchAbort,
    evidenceAbort,
    relatedAbort,
  ].forEach((c) => c?.abort())
  clearTimeout(searchTimer)
  window.removeEventListener('keydown', keyboard)
})
</script>

<template>
  <div class="app-shell" :class="{ immersive }">
    <header class="app-header">
      <a
        class="brand"
        href="#"
        aria-label="返回猫科分类全景"
        @click.prevent="overview()"
      >
        <span class="brand-mark"><AppIcon name="graph" :size="25" /></span>
        <span class="brand-word"
          >FELIDAE<span class="brand-subtitle">猫科动物知识图谱</span></span
        >
      </a>
      <div class="header-location">
        <span class="header-slash">/</span><span>知识图谱探索</span>
      </div>
      <div class="header-actions">
        <span v-if="version" class="version-tag"
          ><span class="live-dot" />{{ version }}</span
        >
        <button
          class="icon-button theme-toggle"
          :aria-label="theme === 'dark' ? '切换白色主题' : '切换黑色主题'"
          :title="theme === 'dark' ? '切换白色主题' : '切换黑色主题'"
          @click="theme = theme === 'dark' ? 'light' : 'dark'"
        >
          <AppIcon :name="theme === 'dark' ? 'sun' : 'moon'" />
        </button>
      </div>
    </header>

    <main class="workspace">
      <button
        v-if="mobilePanel && !immersive"
        class="panel-backdrop"
        aria-label="关闭面板"
        @click="mobilePanel = null"
      />
      <aside
        class="explorer-panel"
        :class="{ 'mobile-open': mobilePanel === 'explore' }"
        aria-label="搜索与分类导航"
      >
        <div class="panel-heading">
          <span class="eyebrow">EXPLORE</span
          ><button
            class="icon-button mobile-close"
            aria-label="关闭探索面板"
            @click="mobilePanel = null"
          >
            <AppIcon name="close" :size="18" />
          </button>
        </div>
        <h1>探索猫科世界<span class="accent">.</span></h1>
        <p class="panel-intro">从一个物种，发现它的关联。</p>
        <div class="search-field">
          <AppIcon name="search" :size="17" /><input
            id="species-search"
            v-model="query"
            maxlength="200"
            autocomplete="off"
            placeholder="搜索名称或学名"
            aria-label="搜索物种名称或学名"
          /><button
            v-if="query"
            class="icon-button"
            aria-label="清空搜索"
            @click="query = ''"
          >
            <AppIcon name="close" :size="14" /></button
          ><kbd v-else>⌘ K</kbd>
        </div>

        <div class="explorer-content">
          <template v-if="query.trim()">
            <div class="section-heading">
              <span>搜索结果</span
              ><span>{{
                searchLoading ? '检索中' : `${searchTotal} 个物种`
              }}</span>
            </div>
            <p v-if="searchLoading" class="inline-state">
              <span class="spinner" />正在检索物种…
            </p>
            <div v-else-if="searchError" class="inline-state error-state">
              {{ searchError
              }}<button class="text-button" @click="search(query.trim())">
                重新检索
              </button>
            </div>
            <p v-else-if="!searchResult.length" class="inline-state">
              没有找到匹配物种，试试其他名称或学名。
            </p>
            <button
              v-for="item in searchResult"
              :key="item.id"
              class="search-result"
              :class="{ active: selected?.id === item.id }"
              @click="selectNode(asGraphNode(item))"
            >
              <span class="result-dot" /><span
                ><strong>{{ item.displayName }}</strong
                ><em>{{ item.scientificName }}</em></span
              ><AppIcon name="arrow" :size="15" />
            </button>
          </template>
          <template v-else>
            <div class="section-heading">
              <span>分类导航</span><span>{{ counts.species }} 物种</span>
            </div>
            <button
              class="overview-button"
              :class="{ active: !center && !scope }"
              @click="overview()"
            >
              <AppIcon name="graph" :size="18" /><span>猫科全景</span
              ><span class="count-pill">{{ counts.genera }} 属</span>
            </button>
            <p v-if="loading" class="inline-state">
              <span class="spinner" />正在加载分类体系…
            </p>
            <div
              v-for="subfamily in subfamilies"
              :key="subfamily.id"
              class="taxonomy-group"
            >
              <div class="tree-row subfamily-row">
                <button
                  class="tree-disclosure"
                  :aria-label="`${expanded.has(subfamily.id) ? '收起' : '展开'}${subfamily.displayName}`"
                  :aria-expanded="expanded.has(subfamily.id)"
                  @click="toggleBranch(subfamily.id)"
                >
                  <AppIcon
                    name="chevron"
                    :size="13"
                    :class="{ rotated: expanded.has(subfamily.id) }"
                  /></button
                ><button
                  class="tree-select"
                  :class="{ active: selected?.id === subfamily.id }"
                  @click="selectNode(asGraphNode(subfamily))"
                >
                  <i class="type-dot subfamily-dot" />{{ subfamily.displayName
                  }}<span>{{ speciesCount(subfamily) }}</span>
                </button>
              </div>
              <div v-if="expanded.has(subfamily.id)" class="genus-list">
                <div v-for="genus in genusList(subfamily)" :key="genus.id">
                  <div class="tree-row">
                    <button
                      class="tree-disclosure"
                      :aria-label="`${expanded.has(genus.id) ? '收起' : '展开'}${genus.displayName}`"
                      :aria-expanded="expanded.has(genus.id)"
                      @click="toggleBranch(genus.id)"
                    >
                      <AppIcon
                        name="chevron"
                        :size="12"
                        :class="{ rotated: expanded.has(genus.id) }"
                      /></button
                    ><button
                      class="tree-select"
                      :class="{ active: selected?.id === genus.id }"
                      @click="selectNode(asGraphNode(genus))"
                    >
                      {{ genus.displayName
                      }}<span>{{ genus.children.length }}</span>
                    </button>
                  </div>
                  <div v-if="expanded.has(genus.id)" class="species-list">
                    <button
                      v-for="item in genus.children"
                      :key="item.id"
                      :class="{ active: selected?.id === item.id }"
                      @click="selectNode(asGraphNode(item))"
                    >
                      <span class="type-dot species-dot" />{{
                        item.displayName
                      }}
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </div>
        <div class="sidebar-footer">
          <AppIcon name="leaf" :size="17" /><span
            >每一条关系，皆有迹可循。</span
          >
        </div>
      </aside>

      <section class="canvas-panel" aria-label="知识图谱探索画布">
        <div class="canvas-toolbar">
          <div class="view-breadcrumb">
            <button
              v-if="center || scope"
              class="icon-button"
              aria-label="返回分类全景"
              @click="overview()"
            >
              <AppIcon name="back" :size="18" /></button
            ><span class="view-indicator" /><span>{{ title }}</span
            ><span v-if="center" class="small-tag">物种子图</span
            ><span v-else class="small-tag">分类图谱</span>
          </div>
          <button
            class="immersive-toggle"
            :aria-pressed="immersive"
            :title="immersive ? '退出沉浸模式（Esc）' : '沉浸模式'"
            @click="toggleImmersive"
          >
            <AppIcon
              :name="immersive ? 'collapse' : 'expand'"
              :size="16"
            /><span>{{ immersive ? '退出沉浸' : '沉浸模式' }}</span>
          </button>
        </div>
        <div class="canvas-body">
          <GraphCanvas
            v-if="!loading && !loadError && visibleGraph.nodes.length"
            ref="graphCanvas"
            :graph="visibleGraph"
            :selected-id="selected?.id"
            :show-labels="showLabels"
            :show-relations="showRelations"
            @select="selectNode"
            @zoom="zoom = $event"
          />
          <div
            v-if="
              loading ||
              loadError ||
              (!loading && !loadError && !visibleGraph.nodes.length)
            "
            class="canvas-state"
          >
            <span v-if="loading" class="spinner large" /><AppIcon
              v-else
              name="graph"
              :size="36"
            />
            <h2>
              {{
                loading
                  ? '正在连接猫科世界'
                  : loadError
                    ? '暂时无法加载图谱'
                    : '暂无公开分类数据'
              }}
            </h2>
            <p>
              {{
                loadError ||
                (loading
                  ? '载入分类节点与关系…'
                  : '数据就绪后，可在这里开始探索。')
              }}
            </p>
            <button
              v-if="loadError || !loading"
              class="primary-button"
              @click="loadTaxonomy"
            >
              <AppIcon name="reset" :size="16" />重新加载
            </button>
          </div>
          <div v-if="graphLoading" class="graph-loading" role="status">
            <span class="spinner" />正在加载物种关系…
          </div>
          <div v-if="graphError" class="graph-error" role="alert">
            <AppIcon name="info" :size="17" /><span>{{ graphError }}</span
            ><button
              class="text-button"
              @click="center && fetchGraph(center.id)"
            >
              重试
            </button>
          </div>
          <div v-if="visibleGraph.truncated" class="truncated-note">
            节点数量达到上限，当前展示部分关系。
          </div>
          <div class="graph-options">
            <div
              v-if="center"
              class="relationship-switches"
              aria-label="关系类型筛选"
            >
              <button
                :class="{ checked: includeTaxonomy }"
                :aria-pressed="includeTaxonomy"
                :disabled="includeTaxonomy && !includeRegions"
                @click="toggleInclude('taxonomy')"
              >
                <span class="option-check"
                  ><AppIcon
                    v-if="includeTaxonomy"
                    name="check"
                    :size="11" /></span
                >分类关系</button
              ><button
                :class="{ checked: includeRegions }"
                :aria-pressed="includeRegions"
                :disabled="includeRegions && !includeTaxonomy"
                @click="toggleInclude('regions')"
              >
                <span class="option-check"
                  ><AppIcon
                    v-if="includeRegions"
                    name="check"
                    :size="11" /></span
                >报告分布
              </button>
            </div>
            <div class="display-options">
              <button
                :class="{ checked: showLabels }"
                :aria-pressed="showLabels"
                @click="showLabels = !showLabels"
              >
                节点名称</button
              ><button
                :class="{ checked: showRelations }"
                :aria-pressed="showRelations"
                @click="showRelations = !showRelations"
              >
                关系名称
              </button>
            </div>
          </div>
          <div v-if="!loading && !loadError" class="canvas-caption">
            <span class="eyebrow">{{
              center ? 'SPECIES NETWORK' : 'THE FELIDAE NETWORK'
            }}</span>
            <p>
              {{ center ? '一隅物种，万缕关联。' : '看见猫科世界的脉络。' }}
            </p>
          </div>
          <div class="graph-legend" aria-label="节点图例">
            <span
              v-for="kind in center && includeRegions
                ? ([
                    'Family',
                    'Subfamily',
                    'Genus',
                    'Species',
                    'Country',
                    'Continent',
                  ] as const)
                : (['Family', 'Subfamily', 'Genus', 'Species'] as const)"
              :key="kind"
              ><i class="type-dot" :class="`${kind.toLowerCase()}-dot`" />{{
                typeLabels[kind]
              }}</span
            ><span v-if="center && includeRegions" class="uncertain-legend"
              ><i />不确定分布</span
            >
          </div>
        </div>
        <footer class="canvas-footer">
          <span
            ><span class="live-dot" />{{ visibleGraph.nodes.length }} 节点<span
              class="footer-separator"
              >/</span
            >{{ visibleGraph.edges.length }} 关系</span
          ><span class="canvas-hint">拖拽移动 · 滚轮缩放 · 点击节点探索</span
          ><span class="zoom-value">{{ zoom }}%</span>
        </footer>
      </section>

      <aside
        class="inspector-panel"
        :class="{ 'mobile-open': mobilePanel === 'detail' }"
        aria-label="节点详情"
      >
        <div class="inspector-heading">
          <span class="eyebrow">{{
            selected ? 'NODE DETAILS' : 'DISCOVER'
          }}</span><button
            v-if="selected"
            class="icon-button"
            aria-label="关闭节点详情"
            @click="closeDetail"
          >
            <AppIcon name="close" :size="17" /></button
          ><button
            v-else
            class="icon-button mobile-close"
            aria-label="关闭详情面板"
            @click="mobilePanel = null"
          >
            <AppIcon name="close" :size="17" />
          </button>
        </div>
        <div v-if="!selected" class="welcome-content">
          <div class="welcome-orbit">
            <span /><span /><span /><AppIcon name="graph" :size="34" />
          </div>
          <span class="eyebrow accent-text">A WORLD CONNECTED</span>
          <h2>从关联中，<br />重新认识猫科。</h2>
          <p>选择画布上的任意节点，<br />探索它的分类、分布与来源。</p>
          <div class="welcome-stats">
            <div>
              <strong>{{ counts.species || '—' }}</strong><span>公开物种</span>
            </div>
            <div>
              <strong>{{ counts.genera || '—' }}</strong><span>属</span>
            </div>
            <div>
              <strong>{{ subfamilies.length || '—' }}</strong><span>亚科</span>
            </div>
          </div>
          <div class="quick-explore">
            <div class="section-heading">
              <span>从这里开始</span><AppIcon name="arrow" :size="15" />
            </div>
            <button
              v-for="item in allTaxa.filter(
                (n) =>
                  n.rank === 'species' &&
                  [
                    'Panthera tigris',
                    'Panthera uncia',
                    'Acinonyx jubatus',
                  ].includes(n.scientificName),
              )"
              :key="item.id"
              @click="selectNode(asGraphNode(item))"
            >
              <span
                >{{ item.displayName }}<em>{{ item.scientificName }}</em></span
              ><AppIcon name="arrow" :size="16" />
            </button>
          </div>
          <p class="data-note">
            <AppIcon name="info" :size="14" /><span
              >分类基于
              {{
                version || 'MDD'
              }}，包含家养物种。图谱仅展示获准公开的事实与关系。</span
            >
          </p>
        </div>
        <div v-else class="detail-content">
          <div class="node-kind">
            <i
              class="type-dot"
              :class="`${selected.type.toLowerCase()}-dot`"
            />{{ typeLabels[selected.type] }}<span>{{ selected.type }}</span>
          </div>
          <h2 class="node-title">{{ selected.label }}</h2>
          <p v-if="scientificName" class="scientific-name">
            {{ scientificName }}
          </p>
          <p class="node-id">{{ selected.id }}</p>
          <div class="detail-summary">
            <AppIcon name="graph" :size="16" /><span
              >当前视图中有
              <strong>{{ relationCount }}</strong> 条直接关系</span
            >
          </div>
          <p v-if="detailLoading" class="inline-state">
            <span class="spinner" />正在加载节点资料…
          </p>
          <div v-if="detailError" class="inline-state error-state">
            {{ detailError
            }}<button class="text-button" @click="selectNode(selected!)">
              重试
            </button>
          </div>
          <template v-if="speciesDetail">
            <section class="detail-section">
              <h3>基本信息</h3>
              <dl class="facts">
                <div>
                  <dt>英文名称</dt>
                  <dd>{{ speciesDetail.nameEn || '暂无公开数据' }}</dd>
                </div>
                <div>
                  <dt>命名信息</dt>
                  <dd>
                    {{
                      [speciesDetail.authority, speciesDetail.authorityYear]
                        .filter(Boolean)
                        .join(', ') || '暂无公开数据'
                    }}
                  </dd>
                </div>
                <div>
                  <dt>家养物种</dt>
                  <dd>
                    {{
                      speciesDetail.isDomestic === null
                        ? '未明确'
                        : speciesDetail.isDomestic
                          ? '是'
                          : '否'
                    }}
                  </dd>
                </div>
                <div v-if="speciesDetail.typeLocality">
                  <dt>模式产地</dt>
                  <dd>{{ speciesDetail.typeLocality }}</dd>
                </div>
              </dl>
            </section>
            <section class="detail-section">
              <h3>分类路径</h3>
              <div class="taxonomy-path">
                <button
                  v-for="item in speciesDetail.taxonomyPath"
                  :key="item.id"
                  @click="selectNode(asGraphNode(item))"
                >
                  <i
                    class="type-dot"
                    :class="`${rankTypes[item.rank].toLowerCase()}-dot`"
                  /><span>{{ item.displayName }}</span
                  ><AppIcon name="arrow" :size="13" />
                </button>
                <div>
                  <i class="type-dot species-dot" /><span>{{
                    speciesDetail.displayName
                  }}</span>
                </div>
              </div>
            </section>
            <section class="detail-section">
              <h3>保护状态<span class="small-tag">转引快照</span></h3>
              <div v-if="status" class="status-card">
                <span class="status-code">{{ status.code }}</span>
                <div>
                  <strong>{{ statusNames[status.code] || status.code }}</strong>
                  <p>{{ status.sourceSnapshot || 'MDD 转引快照' }}</p>
                </div>
              </div>
              <p v-else class="muted-copy">
                {{ statusError || '暂无公开状态快照' }}
              </p>
              <p v-if="status?.asName" class="muted-copy">
                来源使用学名：{{ status.asName }}
              </p>
              <p class="muted-copy">来源快照不代表最新 IUCN 正式评估。</p>
            </section>
            <section
              v-if="
                includeRegions && center?.id === speciesDetail.id && !graphError
              "
              class="detail-section"
            >
              <h3>
                报告分布<span>{{
                  graphLoading
                    ? '加载中'
                    : `${centerDistribution.length} 条关系`
                }}</span>
              </h3>
              <p class="muted-copy">
                国家与大洲层级的来源报告；虚线表示不确定分布。
              </p>
              <div class="region-chips">
                <button
                  v-for="item in graph.nodes.filter(
                    (n) => n.type === 'Country' || n.type === 'Continent',
                  )"
                  :key="item.id"
                  @click="selectNode(item)"
                >
                  {{ item.label }}
                </button>
              </div>
            </section>
            <section class="detail-section evidence-section">
              <button
                class="section-action"
                :aria-expanded="evidenceOpen"
                @click="evidenceOpen ? (evidenceOpen = false) : loadEvidence()"
              >
                <span>事实与证据</span
                ><AppIcon
                  name="chevron"
                  :size="16"
                  :class="{ rotated: evidenceOpen }"
                /></button
              ><template v-if="evidenceOpen"
                ><article
                  v-for="(item, index) in evidence"
                  :key="`${item.statementId}-${item.sourceRecordId}-${item.releaseId}-${index}`"
                  class="evidence-item"
                >
                  <span class="evidence-predicate">{{ item.predicate }}</span><a
                    v-if="safeSourceUrl(item.sourceUrl)"
                    :href="safeSourceUrl(item.sourceUrl)"
                    target="_blank"
                    rel="noopener noreferrer"
                    >{{ item.sourceName || item.sourceId
                    }}<AppIcon name="external" :size="12"
                  /></a>
                  <p v-else>{{ item.sourceName || item.sourceId }}</p>
                  <small
                    >{{ item.releaseId
                    }}<span v-if="item.license">
                      · {{ item.license }}</span
                    ></small
                  >
                </article>
                <p v-if="evidenceLoading" class="inline-state">
                  <span class="spinner" />正在读取证据…
                </p>
                <div v-else-if="evidenceError" class="inline-state error-state">
                  {{ evidenceError
                  }}<button
                    class="text-button"
                    @click="loadEvidence(evidence.length > 0)"
                  >
                    重试
                  </button>
                </div>
                <button
                  v-else-if="evidence.length < evidenceTotal"
                  class="text-button"
                  @click="loadEvidence(true)"
                >
                  加载更多（{{ evidence.length }}/{{ evidenceTotal }}）
                </button>
                <p v-else-if="!evidence.length" class="muted-copy">
                  暂无公开证据。
                </p></template
              >
            </section>
          </template>
          <template v-if="taxonDetail">
            <section class="detail-section">
              <h3>分类关系</h3>
              <dl class="facts">
                <div>
                  <dt>分类等级</dt>
                  <dd>{{ typeLabels[selected.type] }}</dd>
                </div>
                <div v-if="taxonDetail.parent">
                  <dt>上级分类</dt>
                  <dd>
                    <button
                      class="text-button"
                      @click="selectNode(asGraphNode(taxonDetail!.parent!))"
                    >
                      {{ taxonDetail.parent.displayName }}
                    </button>
                  </dd>
                </div>
              </dl>
              <button
                v-if="selectedTaxon"
                class="primary-button wide"
                @click="overview(selectedTaxon)"
              >
                <AppIcon name="tree" :size="16" />仅查看此分类分支
              </button>
            </section>
            <section class="detail-section">
              <h3>
                直接下级<span>{{ taxonDetail.children.length }}</span>
              </h3>
              <button
                v-for="child in taxonDetail.children"
                :key="child.id"
                class="child-link"
                @click="selectNode(asGraphNode(child))"
              >
                <span
                  ><strong>{{ child.displayName }}</strong
                  ><em>{{ child.scientificName }}</em></span
                ><AppIcon name="arrow" :size="15" />
              </button>
            </section>
          </template>
          <template v-if="regionDetail"
            ><section class="detail-section">
              <h3>地区信息</h3>
              <dl class="facts">
                <div>
                  <dt>地区类型</dt>
                  <dd>
                    {{ regionDetail.kind === 'country' ? '国家' : '大洲' }}
                  </dd>
                </div>
                <div v-if="regionDetail.iso2">
                  <dt>ISO 代码</dt>
                  <dd>{{ regionDetail.iso2 }}</dd>
                </div>
              </dl>
              <p class="muted-copy">
                关联表示来源报告的分布，不等同于实时观测或精确栖息范围。
              </p>
            </section>
            <section class="detail-section">
              <button
                class="section-action"
                :aria-expanded="relatedOpen"
                @click="relatedOpen ? (relatedOpen = false) : loadRelated()"
              >
                <span>查看该地区物种</span
                ><AppIcon
                  name="chevron"
                  :size="16"
                  :class="{ rotated: relatedOpen }"
                /></button
              ><template v-if="relatedOpen"
                ><p class="muted-copy">仅含 reported 分布，包含家养物种。</p>
                <button
                  v-for="item in relatedSpecies"
                  :key="item.id"
                  class="child-link"
                  @click="selectNode(asGraphNode(item))"
                >
                  <span
                    ><strong>{{ item.displayName }}</strong
                    ><em>{{ item.scientificName }}</em></span
                  ><AppIcon name="arrow" :size="15" />
                </button>
                <p v-if="relatedLoading" class="inline-state">
                  <span class="spinner" />正在查询…
                </p>
                <div v-else-if="relatedError" class="inline-state error-state">
                  {{ relatedError
                  }}<button
                    class="text-button"
                    @click="loadRelated(relatedSpecies.length > 0)"
                  >
                    重试
                  </button>
                </div>
                <button
                  v-else-if="relatedSpecies.length < relatedTotal"
                  class="text-button"
                  @click="loadRelated(true)"
                >
                  加载更多（{{ relatedSpecies.length }}/{{ relatedTotal }}）
                </button>
                <p v-else-if="!relatedSpecies.length" class="muted-copy">
                  暂无公开的报告分布物种。
                </p></template
              >
            </section></template
          >
        </div>
        <div class="inspector-footer">
          <span>FELIDAE KNOWLEDGE GRAPH</span><span>01 / EXPLORE</span>
        </div>
      </aside>
      <nav class="mobile-nav" aria-label="移动端面板切换">
        <button
          :class="{ active: mobilePanel === 'explore' }"
          @click="mobilePanel = mobilePanel === 'explore' ? null : 'explore'"
        >
          <AppIcon name="search" :size="17" />搜索与分类</button
        ><button
          :class="{ active: mobilePanel === 'detail' }"
          @click="mobilePanel = mobilePanel === 'detail' ? null : 'detail'"
        >
          <AppIcon name="info" :size="17" />{{
            selected ? selected.label : '探索指南'
          }}
        </button>
      </nav>
    </main>
  </div>
</template>
