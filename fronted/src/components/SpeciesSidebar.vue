<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { api, idPath, safeSourceUrl, type SpeciesDetail, type Distribution, type Page, type Evidence, type SpeciesReportedStatus } from '../lib/api'
import SpeciesGallery from './SpeciesGallery.vue'
import closeIcon from '../assets/icons/xmark.svg'
import chevronDownIcon from '../assets/icons/chevron.down.svg'
import { useSidebarResize } from '../lib/useSidebarResize'
const { sidebar, resizing, currentWidth, minWidth, maxWidth, widthStyle, startResize, resize, stopResize, resizeWithKeyboard } = useSidebarResize()
const props = defineProps<{ speciesId: string; label?: string }>()
const emit = defineEmits<{ close: []; 'photo-change': []; 'viewer-toggle': []; 'sources-toggle': [] }>()
function resource<T>() {
  return reactive<{ data: T | undefined; loading: boolean; error: string }>({ data: undefined, loading: false, error: '' })
}
const detail = resource<SpeciesDetail>(), regions = resource<Page<Distribution>>()
const status = resource<SpeciesReportedStatus>(), evidence = resource<Page<Evidence>>()
const sourcesOpen = ref(false), regionPage = ref(1), evidencePage = ref(1)
const sourcesContent = ref<HTMLElement>()
const sourcesHeight = ref(0)
let sourcesObserver: ResizeObserver | undefined
let revealSourcesPending = false
function measureSources() {
  sourcesHeight.value = sourcesOpen.value ? sourcesContent.value?.scrollHeight ?? 0 : 0
}
function revealSources(event?: TransitionEvent) {
  if (event && event.propertyName !== 'height') return
  if (!revealSourcesPending || !sourcesOpen.value || evidence.loading) return
  const content = sourcesContent.value
  const viewport = content?.closest('.species-sidebar-content')
  const first = content?.firstElementChild
  if (!viewport || !first) return
  const bounds = viewport.getBoundingClientRect(), item = first.getBoundingClientRect()
  if (item.bottom > bounds.bottom) {
    viewport.scrollTo({ top: viewport.scrollTop + item.top - bounds.top - 12, behavior: 'smooth' })
  }
  revealSourcesPending = false
}
onMounted(() => {
  sourcesObserver = new ResizeObserver(measureSources)
  if (sourcesContent.value) sourcesObserver.observe(sourcesContent.value)
})
onBeforeUnmount(() => sourcesObserver?.disconnect())
watch(sourcesOpen, measureSources, { flush: 'post' })
watch(() => evidence.loading, (loading) => {
  if (!loading && sourcesHeight.value === sourcesContent.value?.scrollHeight) revealSources()
}, { flush: 'post' })
const predicates: Record<string, string> = {
  scientificName: '学名', nameEn: '英文名', displayNameZh: '中文名', alias: '别名',
  isDomestic: '家养属性', isExtinct: '灭绝属性', authority: '命名人', authorityYear: '命名年份',
  typeLocality: '模式产地', typeLocalityPoint: '模式产地坐标', taxonomyFlagged: '分类待核标记',
  taxonomyNotes: '分类备注', subspeciesRaw: '亚种原文', CHILD_OF: '分类关系',
  REPORTED_IN: '报告分布', reportedConservationStatus: '转引保护状态',
}
const statusLabels: Record<string, string> = { EX: '灭绝', EW: '野外灭绝', CR: '极危', EN: '濒危', VU: '易危', NT: '近危', LC: '无危', DD: '数据缺乏', NE: '未评估' }
const species = computed(() => detail.data)
const reportedStatus = computed(() => status.data?.reportedStatus)
const regionGroups = computed(() => [
  { qualifier: 'reported', label: '报告分布' },
  { qualifier: 'uncertain', label: '不确定分布' },
].map(group => ({ ...group, items: regions.data?.items.filter(region => region.presenceQualifier === group.qualifier) ?? [] }))
  .filter(group => group.items.length > 0))
const title = computed(() => species.value?.displayName || props.label || '物种详情')
let controller: AbortController
let evidenceController: AbortController | undefined
async function request<T>(state: { data: T | undefined; loading: boolean; error: string }, path: string, signal: AbortSignal, append = false) {
  state.loading = true
  state.error = ''
  try {
    const data = await api<T>(path, signal)
    if (signal.aborted) return
    if (append && state.data) {
      const previous = state.data as unknown as Page<unknown>, next = data as Page<unknown>
      state.data = { ...next, items: [...previous.items, ...next.items] } as T
    } else state.data = data
  } catch (error) {
    if (!signal.aborted) state.error = error instanceof Error ? error.message : '加载失败，请重试。'
  } finally { if (!signal.aborted) state.loading = false }
}
const path = () => `/species/${idPath(props.speciesId)}`
const loadDetail = () => request(detail, path(), controller.signal)
const loadStatus = () => request(status, `${path()}/reported-status`, controller.signal)
async function loadRegions(more = false) {
  const next = more ? regionPage.value + 1 : 1
  const signal = controller.signal
  await request(regions, `${path()}/regions?page=${next}&pageSize=100`, signal, more)
  if (!regions.error && !signal.aborted) regionPage.value = next
}
function loadEvidence(more = false) {
  evidenceController?.abort()
  evidenceController = new AbortController()
  const next = more ? evidencePage.value + 1 : 1
  const query = new URLSearchParams({ page: String(next), pageSize: '20' })
  const signal = evidenceController.signal
  return request(evidence, `${path()}/evidence?${query}`, signal, more).then(() => {
    if (!signal.aborted && !evidence.error) evidencePage.value = next
  })
}
watch(() => props.speciesId, (_, __, onCleanup) => {
  const current = new AbortController()
  controller = current
  onCleanup(() => { current.abort(); evidenceController?.abort() })
  for (const state of [detail, regions, status, evidence]) {
    state.data = undefined; state.error = ''; state.loading = false
  }
  sourcesOpen.value = false
  regionPage.value = evidencePage.value = 1
  void Promise.allSettled([loadDetail(), loadRegions(), loadStatus()])
}, { immediate: true, flush: 'sync' })
watch(sourcesOpen, (open) => {
  if (!open) { evidenceController?.abort(); evidence.loading = false; return }
  evidence.data = undefined
  void loadEvidence()
})
function toggleSources() {
  sourcesOpen.value = !sourcesOpen.value
  revealSourcesPending = sourcesOpen.value
  emit('sources-toggle')
}
function factValue(item: Evidence) {
  return item.valueString ?? (item.valueBoolean == null ? undefined : item.valueBoolean ? '是' : '否') ?? item.objectId ?? item.rawValue ?? '未提供事实值'
}
</script>
<template>
  <aside ref="sidebar" class="species-sidebar" :class="{ 'is-resizing': resizing }" :style="widthStyle" aria-labelledby="species-title" @keydown.esc.stop.prevent="emit('close')">
    <div class="sidebar-resize-handle" role="separator" tabindex="0" aria-label="调整侧边栏宽度" aria-orientation="vertical"
      aria-controls="species-sidebar-content" :aria-valuemin="minWidth" :aria-valuemax="maxWidth" :aria-valuenow="currentWidth"
      @pointerdown.stop.prevent="startResize" @pointermove.stop="resize" @pointerup.stop="stopResize"
      @pointercancel.stop="stopResize" @lostpointercapture="stopResize" @keydown="resizeWithKeyboard" @click.stop />
    <header class="species-sidebar-header">
      <h1 id="species-title">{{ title }}</h1>
      <button type="button" class="sidebar-close" aria-label="关闭物种详情" @click="emit('close')">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
      </button>
    </header>
    <div id="species-sidebar-content" class="species-sidebar-content">
      <SpeciesGallery :species-id="speciesId" :label="title" @photo-change="emit('photo-change')" @viewer-toggle="emit('viewer-toggle')" />
      <section aria-label="基本信息" :aria-busy="detail.loading">
        <p v-if="detail.loading" class="sidebar-muted">正在加载物种资料…</p>
        <p v-if="detail.error" class="sidebar-error" role="alert">{{ detail.error }} <button type="button" @click="loadDetail">重试资料</button></p>
        <template v-if="species">
          <h2>分类与命名</h2>
          <p class="taxonomy-path">{{ species.taxonomyPath.map(taxon => taxon.displayName).join(' › ') || '暂无分类路径' }}</p>
          <dl class="species-facts">
            <dt>中文名</dt><dd>{{ species.nameZh || '暂无记录' }}</dd>
            <dt>学名</dt><dd class="species-latin">{{ species.scientificName || '暂无记录' }}</dd>
            <dt>英文名</dt><dd>{{ species.nameEn || '暂无记录' }}</dd>
            <dt>类别</dt><dd>{{ species.isDomestic == null ? '暂无记录' : species.isDomestic ? '家养物种' : '野生物种' }}<span v-if="species.isExtinct"> · 已灭绝</span><span v-if="species.taxonomyFlagged"> · 分类待核</span></dd>
            <dt>别名</dt><dd>{{ species.aliases?.join('、') || '暂无记录' }}</dd>
            <dt>命名人</dt><dd>{{ species.authority || '暂无记录' }}</dd>
            <dt>命名年份</dt><dd>{{ species.authorityYear || '暂无记录' }}</dd>
            <dt>模式产地</dt><dd>{{ species.typeLocality || '暂无记录' }}</dd>
            <template v-if="species.typeLocalityPoint"><dt>产地坐标</dt><dd>{{ species.typeLocalityPoint.latitude }}°, {{ species.typeLocalityPoint.longitude }}°</dd></template>
            <dt>分类版本</dt><dd>{{ species.taxonomyVersion }}</dd>
          </dl>
          <template v-if="species.taxonomyNotes?.trim()">
            <h3>分类备注</h3><p class="species-prose">{{ species.taxonomyNotes }}</p>
          </template>
          <template v-if="species.subspeciesRaw?.trim()">
            <h3>亚种原文</h3><p class="species-prose">{{ species.subspeciesRaw }}</p>
          </template>
        </template>
      </section>
      <section v-if="regionGroups.length || regions.loading || regions.error" aria-label="报告分布" :aria-busy="regions.loading">
        <h2>报告分布<template v-if="regions.data">（{{ regions.data.page.total }}）</template></h2>
        <div v-for="group in regionGroups" :key="group.qualifier" class="region-group" role="group" :aria-label="group.label">
          <h3>{{ group.label }}</h3>
          <div class="region-list">
            <span v-for="region in group.items" :key="region.id" class="region-chip">{{ region.displayName }}</span>
          </div>
        </div>
        <p v-if="regions.loading" class="sidebar-muted">正在加载分布…</p>
        <p v-if="regions.error" class="sidebar-error" role="alert">{{ regions.error }} <button type="button" @click="loadRegions(!!regions.data)">重试分布</button></p>
        <button v-if="regions.data && regions.data.items.length < regions.data.page.total && !regions.error" type="button" class="sidebar-text-button" :disabled="regions.loading" @click="loadRegions(true)">加载更多分布</button>
      </section>
      <section aria-label="保护状态" :aria-busy="status.loading">
        <h2>保护状态</h2>
        <p v-if="status.loading" class="sidebar-muted">正在加载保护状态…</p>
        <p v-if="status.error" class="sidebar-error" role="alert">{{ status.error }} <button type="button" @click="loadStatus">重试状态</button></p>
        <p v-if="reportedStatus" class="reported-status"><strong>{{ reportedStatus.code || '未提供代码' }}</strong> {{ statusLabels[reportedStatus.code || ''] || reportedStatus.rawValue }}</p>
        <p v-else-if="status.data" class="sidebar-muted">暂无转引保护状态记录</p>
      </section>
      <section class="species-sources" aria-label="事实来源">
        <button type="button" class="sources-toggle" :aria-expanded="sourcesOpen" aria-controls="species-evidence" @click="toggleSources">
          <span>查看来源与事实证据</span>
          <span class="graph-control-icon sources-chevron" :class="{ 'is-open': sourcesOpen }" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(chevronDownIcon)})` }" />
        </button>
        <div id="species-evidence" class="sources-panel" :class="{ 'is-open': sourcesOpen }" :style="{ height: `${sourcesHeight}px` }" :aria-busy="evidence.loading" :aria-hidden="!sourcesOpen" :inert="!sourcesOpen" @transitionend.self="revealSources">
          <div ref="sourcesContent" class="sources-panel-content">
            <article v-for="item in evidence.data?.items" :key="item.statementId" class="evidence-card">
              <h3>{{ predicates[item.predicate] || item.predicate }}</h3><p class="species-prose">{{ factValue(item) }}</p>
              <a v-if="safeSourceUrl(item.sourceUrl)" :href="safeSourceUrl(item.sourceUrl)" target="_blank" rel="noopener noreferrer">{{ item.sourceName || item.sourceId }} ↗</a>
              <p v-else>{{ item.sourceName || item.sourceId }}</p>
              <dl class="species-facts">
                <dt>来源记录</dt><dd>{{ item.sourceRecordId }}</dd><dt>发布版本</dt><dd>{{ item.sourceVersion || item.releaseId }}</dd>
                <template v-if="item.asName"><dt>学名限定</dt><dd>{{ item.asName }}</dd></template>
                <template v-if="item.taxonNameAtSource"><dt>来源学名</dt><dd>{{ item.taxonNameAtSource }}</dd></template>
                <template v-if="item.sourceSnapshot"><dt>来源快照</dt><dd>{{ item.sourceSnapshot }}</dd></template>
                <template v-if="item.presenceQualifier"><dt>分布限定</dt><dd>{{ item.presenceQualifier === 'uncertain' ? '不确定' : '报告分布' }}</dd></template>
                <template v-if="item.license"><dt>许可</dt><dd>{{ item.license }}</dd></template>
              </dl>
            </article>
            <p v-if="evidence.loading" class="sidebar-muted">正在加载证据…</p>
            <p v-if="evidence.error" class="sidebar-error" role="alert">{{ evidence.error }} <button type="button" @click="loadEvidence(!!evidence.data)">重试来源</button></p>
            <p v-if="evidence.data && !evidence.data.items.length" class="sidebar-muted">暂无来源证据</p>
            <button v-if="evidence.data && evidence.data.items.length < evidence.data.page.total && !evidence.error" type="button" class="sidebar-text-button" :disabled="evidence.loading" @click="loadEvidence(true)">加载更多证据</button>
          </div>
        </div>
      </section>
    </div>
  </aside>
</template>
