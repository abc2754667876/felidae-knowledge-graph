<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import LoadingSpinner from './LoadingSpinner.vue'
import { api, idPath, safeSourceUrl, type SpeciesDetail, type Distribution, type Page, type Evidence, statusLabels, type NodeType, type SpeciesReportedStatus } from '../lib/api'
import SpeciesGallery from './SpeciesGallery.vue'
import closeIcon from '../assets/icons/xmark.svg'
import backIcon from '../assets/icons/arrow.backward.svg'
import SidebarDisclosure from './SidebarDisclosure.vue'
import TaxonSidebarContent from './TaxonSidebarContent.vue'
import DistributionGlobeButton from './DistributionGlobeButton.vue'
import { useSidebarResize } from '../lib/useSidebarResize'
const { sidebar, resizing, currentWidth, minWidth, maxWidth, widthStyle, startResize, resize, stopResize, resizeWithKeyboard } = useSidebarResize()
const props = defineProps<{ speciesId: string; label?: string; nodeType?: NodeType }>()
const emit = defineEmits<{ close: []; 'photo-change': []; 'viewer-toggle': []; 'sources-toggle': []; 'link-click': []; 'member-open': [id: string]; 'member-return': [] }>()
function resource<T>() {
  return reactive<{ data: T | undefined; loading: boolean; error: string }>({ data: undefined, loading: false, error: '' })
}
const detail = resource<SpeciesDetail>(), regions = resource<Page<Distribution>>()
const status = resource<SpeciesReportedStatus>(), evidence = resource<Page<Evidence>>()
const sourcesOpen = ref(false), regionPage = ref(1), evidencePage = ref(1)
const drilledMember = ref<{ id: string; label: string }>()
const originScrollTop = ref(0)
const content = ref<HTMLElement>()
const taxonContent = ref<HTMLElement>()
let restoreObserver: ResizeObserver | undefined
onBeforeUnmount(() => restoreObserver?.disconnect())
const backButton = ref<HTMLButtonElement>()
const activeId = computed(() => drilledMember.value?.id ?? props.speciesId)
const isSpecies = computed(() => !!drilledMember.value || !props.nodeType || props.nodeType === 'Species')
function openMember(member: { id: string; label: string }) {
  restoreObserver?.disconnect()
  originScrollTop.value = content.value?.scrollTop ?? 0
  drilledMember.value = member
  emit('sources-toggle')
  emit('member-open', member.id)
  void nextTick(() => { if (content.value) content.value.scrollTop = 0; backButton.value?.focus() })
}
function returnToTaxon() {
  const memberId = drilledMember.value?.id
  drilledMember.value = undefined
  emit('sources-toggle')
  emit('member-return')
  void nextTick(() => {
    restoreObserver?.disconnect()
    const restoreScroll = () => {
      const viewport = content.value
      if (!viewport || viewport.scrollHeight - viewport.clientHeight < originScrollTop.value - 1) return
      viewport.scrollTop = originScrollTop.value
      restoreObserver?.disconnect()
    }
    if (taxonContent.value) {
      restoreObserver = new ResizeObserver(restoreScroll)
      restoreObserver.observe(taxonContent.value)
    }
    restoreScroll()
    const cards = content.value?.querySelectorAll<HTMLButtonElement>('.taxon-member')
    Array.from(cards ?? []).find(card => card.dataset.memberId === memberId)?.focus({ preventScroll: true })
  })
}
function resetMember() {
  drilledMember.value = undefined
  emit('member-return')
}
watch(() => props.speciesId, resetMember)
defineExpose({ resetMember })
const predicates: Record<string, string> = {
  scientificName: '学名', nameEn: '英文名', displayNameZh: '中文名', alias: '别名',
  isDomestic: '家养属性', isExtinct: '灭绝属性', authority: '命名人', authorityYear: '命名年份',
  typeLocality: '模式产地', typeLocalityPoint: '模式产地坐标', taxonomyFlagged: '分类待核标记',
  taxonomyNotes: '分类备注', subspeciesRaw: '亚种原文', CHILD_OF: '分类关系',
  REPORTED_IN: '报告分布', reportedConservationStatus: '转引保护状态',
}
const species = computed(() => detail.data)
const reportedStatus = computed(() => status.data?.reportedStatus)
const regionGroups = computed(() => [
  { qualifier: 'reported', label: '报告分布' },
  { qualifier: 'uncertain', label: '不确定分布' },
].map(group => ({ ...group, items: regions.data?.items.filter(region => region.presenceQualifier === group.qualifier) ?? [] }))
  .filter(group => group.items.length > 0))
const taxonTitle = ref('')
const title = computed(() => (isSpecies.value ? species.value?.displayName : taxonTitle.value) || drilledMember.value?.label || props.label || (isSpecies.value ? '物种详情' : '分类详情'))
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
const path = () => `/${isSpecies.value ? 'species' : 'taxa'}/${idPath(activeId.value)}`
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
watch(() => [activeId.value, props.nodeType, isSpecies.value], (_, __, onCleanup) => {
  const current = new AbortController()
  controller = current
  onCleanup(() => { current.abort(); evidenceController?.abort() })
  for (const state of [detail, regions, status, evidence]) {
    state.data = undefined; state.error = ''; state.loading = false
  }
  taxonTitle.value = ''
  sourcesOpen.value = false
  regionPage.value = evidencePage.value = 1
  if (isSpecies.value) void Promise.allSettled([loadDetail(), loadRegions(), loadStatus()])
}, { immediate: true })
watch(sourcesOpen, (open) => {
  if (!open) { evidenceController?.abort(); evidence.loading = false; return }
  evidence.data = undefined
  void loadEvidence()
})
function toggleSources() {
  sourcesOpen.value = !sourcesOpen.value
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
      <button v-if="drilledMember" ref="backButton" type="button" class="sidebar-back" aria-label="返回上一级分类侧边栏" @click="returnToTaxon"><span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(backIcon)})` }" /></button>
      <h1 id="species-title">{{ title }}</h1>
      <button type="button" class="sidebar-close" :aria-label="isSpecies ? '关闭物种详情' : '关闭分类详情'" @click="emit('close')">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
      </button>
    </header>
    <div id="species-sidebar-content" ref="content" class="species-sidebar-content">
      <div v-if="nodeType && nodeType !== 'Species'" v-show="!drilledMember" ref="taxonContent" class="taxon-sidebar-content"><TaxonSidebarContent :key="speciesId" :taxon-id="speciesId" :node-type="nodeType" @title="taxonTitle = $event" @toggle="emit('sources-toggle')" @member-select="openMember" /></div>
      <template v-if="isSpecies">
      <SpeciesGallery :species-id="activeId" :label="title" @photo-change="emit('photo-change')" @viewer-toggle="emit('viewer-toggle')" />
      <section aria-label="基本信息" :aria-busy="detail.loading">
        <LoadingSpinner v-if="detail.loading" />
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
        <div class="distribution-heading"><h2>报告分布<template v-if="regions.data">（{{ regions.data.page.total }}）</template></h2><DistributionGlobeButton :key="activeId" :entity-id="activeId" :label="title" species @toggle="emit('viewer-toggle')" /></div>
        <div v-for="group in regionGroups" :key="group.qualifier" class="region-group" role="group" :aria-label="group.label">
          <h3>{{ group.label }}</h3>
          <div class="region-list">
            <span v-for="region in group.items" :key="region.id" class="region-chip">{{ region.displayName }}</span>
          </div>
        </div>
        <LoadingSpinner v-if="regions.loading" />
        <p v-if="regions.error" class="sidebar-error" role="alert">{{ regions.error }} <button type="button" @click="loadRegions(!!regions.data)">重试分布</button></p>
        <button v-if="regions.data && regions.data.items.length < regions.data.page.total && !regions.error && !regions.loading" type="button" class="sidebar-text-button" @click="loadRegions(true)">加载更多分布</button>
      </section>
      <section aria-label="保护状态" :aria-busy="status.loading">
        <h2>保护状态</h2>
        <LoadingSpinner v-if="status.loading" />
        <p v-if="status.error" class="sidebar-error" role="alert">{{ status.error }} <button type="button" @click="loadStatus">重试状态</button></p>
        <p v-if="reportedStatus" class="reported-status"><strong>{{ reportedStatus.code || '未提供代码' }}</strong> {{ statusLabels[reportedStatus.code || ''] || reportedStatus.rawValue }}</p>
        <p v-else-if="status.data" class="sidebar-muted">暂无转引保护状态记录</p>
      </section>
      </template>
      <section class="species-sources" aria-label="事实来源">
        <SidebarDisclosure id="species-evidence" title="查看来源与事实证据" :open="sourcesOpen" :loading="evidence.loading" @toggle="toggleSources">
            <article v-for="item in evidence.data?.items" :key="item.statementId" class="evidence-card">
              <h3>{{ predicates[item.predicate] || item.predicate }}</h3><p class="species-prose">{{ factValue(item) }}</p>
              <a v-if="safeSourceUrl(item.sourceUrl)" :href="safeSourceUrl(item.sourceUrl)" target="_blank" rel="noopener noreferrer" @click="emit('link-click')" @auxclick="$event.button === 1 && emit('link-click')">{{ item.sourceName || item.sourceId }} ↗</a>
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
            <LoadingSpinner v-if="evidence.loading" />
            <p v-if="evidence.error" class="sidebar-error" role="alert">{{ evidence.error }} <button type="button" @click="loadEvidence(!!evidence.data)">重试来源</button></p>
            <p v-if="evidence.data && !evidence.data.items.length" class="sidebar-muted">暂无来源证据</p>
            <button v-if="evidence.data && evidence.data.items.length < evidence.data.page.total && !evidence.error && !evidence.loading" type="button" class="sidebar-text-button" @click="loadEvidence(true)">加载更多证据</button>
        </SidebarDisclosure>
      </section>
    </div>
  </aside>
</template>
