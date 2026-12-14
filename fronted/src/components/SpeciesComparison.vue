<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, ref, shallowReactive, watch } from 'vue'
import { api, idPath, statusLabels, type GraphNode, type SpeciesReportedStatus } from '../lib/api'
import { compareDistributions, loadGlobeDistribution } from '../lib/distributionGlobe'
import type { Relationship } from '../lib/relationship'
import { getSpeciesPhotoUrls } from '../config/speciesPhotos'
import globeIcon from '../assets/icons/globe.europe.africa.fill.svg'
import AppIcon from './AppIcon.vue'
import LoadingSpinner from './LoadingSpinner.vue'
import SpeciesGallery from './SpeciesGallery.vue'

const DistributionGlobe = defineAsyncComponent(() => import('./DistributionGlobe.vue'))
const props = defineProps<{ selection: GraphNode[]; path?: Relationship }>()
const emit = defineEmits<{ close: []; interact: [] }>()
const closeButton = ref<HTMLButtonElement>()
const globeOpen = ref(false)
onMounted(() => closeButton.value?.focus({ preventScroll: true }))

// A failed cell can be retried independently of the other species and fields.
function useField<T>(load: (id: string, signal: AbortSignal) => Promise<T>) {
  const values = shallowReactive(new Map<string, T | false>())
  let controller: AbortController
  async function request(id: string) {
    const { signal } = controller
    values.delete(id)
    try {
      const value = await load(id, signal)
      if (!signal.aborted) values.set(id, value)
    } catch {
      if (!signal.aborted) values.set(id, false)
    }
  }
  watch(() => props.selection, (selection, _, onCleanup) => {
    controller = new AbortController()
    onCleanup(() => controller.abort())
    values.clear()
    for (const node of selection) void request(node.id)
  }, { immediate: true })
  return { values, request }
}
const status = useField(async (id, signal) => {
  const { reportedStatus } = await api<SpeciesReportedStatus>(`/species/${idPath(id)}/reported-status`, signal)
  const code = reportedStatus?.code
  if (!code) return reportedStatus?.rawValue || null
  return statusLabels[code] ? `${code} ${statusLabels[code]}` : code
})
const distribution = useField((id, signal) => loadGlobeDistribution(id, true, signal))
const columns = computed(() => props.selection.map((node, index) => ({
  node, branch: props.path?.branches[index] ?? [], status: status.values.get(node.id),
  regions: distribution.values.get(node.id),
})))
const hasPhotos = computed(() => props.selection.some(node => getSpeciesPhotoUrls(node.id).length))
const comparison = computed(() => {
  const entries = []
  for (const { node, regions } of columns.value) {
    if (!regions) return
    entries.push({ label: node.label, regions })
  }
  return compareDistributions(entries)
})
const traits = computed(() => [
  { label: '学名', values: columns.value.map(({ node }) => node.scientificName ?? null) },
  { label: '所属属', values: columns.value.map(({ branch }) => branch.find(n => n.type === 'Genus')?.label ?? null) },
  { label: '所属亚科', values: columns.value.map(({ branch }) => branch.find(n => n.type === 'Subfamily')?.label ?? null) },
  { label: '保护状态', values: columns.value.map(column => column.status) },
])
watch(() => props.selection, () => { globeOpen.value = false })
function toggleGlobe(open: boolean) {
  globeOpen.value = open
  emit('interact')
}
</script>

<template>
  <section class="comparison-panel" aria-label="物种对比">
    <header>
      <strong>物种对比</strong>
      <button v-if="comparison?.items.some(item => item.region.kind === 'country')" type="button"
        class="distribution-globe-button" aria-label="在地球上对比报告分布" title="在地球上对比报告分布"
        aria-haspopup="dialog" @click="toggleGlobe(true)">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(globeIcon)})` }" />
      </button>
      <button ref="closeButton" type="button" aria-label="退出物种对比" class="close" @click="emit('close')">
        <AppIcon name="close" :size="18" />
      </button>
    </header>
    <div class="table-scroll" tabindex="0" aria-label="横向滚动查看物种">
      <table aria-label="物种属性对比">
        <thead>
          <tr>
            <th scope="col">对比维度</th>
            <th v-for="{ node } in columns" :key="node.id" scope="col">{{ node.label }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-if="hasPhotos">
            <th scope="row">照片</th>
            <td v-for="{ node } in columns" :key="node.id">
              <SpeciesGallery :species-id="node.id" :label="node.label"
                @viewer-toggle="emit('interact')" @photo-change="emit('interact')" />
            </td>
          </tr>
          <tr v-for="row in traits" :key="row.label">
            <th scope="row">{{ row.label }}</th>
            <td v-for="(value, i) in row.values" :key="columns[i]!.node.id">
              <button v-if="value === false" type="button" class="retry" @click="status.request(columns[i]!.node.id)">重试状态</button>
              <LoadingSpinner v-else-if="value === undefined" />
              <template v-else>{{ value || '暂无记录' }}</template>
            </td>
          </tr>
          <tr>
            <th scope="row">分类路径</th>
            <td v-for="{ node, branch } in columns" :key="node.id">
              <template v-for="(taxon, i) in branch" :key="taxon.id">
                <span v-if="i" class="separator">›</span>
                <span>{{ taxon.label }}</span>
              </template>
              <template v-if="!branch.length">暂无记录</template>
            </td>
          </tr>
          <tr>
            <th scope="row">分布地区</th>
            <td v-for="{ node, regions } in columns" :key="node.id">
              <button v-if="regions === false" type="button" class="retry" @click="distribution.request(node.id)">重试分布</button>
              <LoadingSpinner v-else-if="!regions" />
              <template v-else-if="!regions.length">暂无记录</template>
              <div v-else class="regions">
                <span v-for="{ region, reported, uncertain } in regions" :key="region.id" class="region-chip">
                  {{ region.displayName }}<template v-if="uncertain">{{ reported ? '（另有不确定记录）' : '（不确定）' }}</template>
                </span>
              </div>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <DistributionGlobe v-if="globeOpen && comparison" label="物种对比" :comparison="comparison" @close="toggleGlobe(false)" />
  </section>
</template>

<style scoped>
.comparison-panel {
  display: flex; flex-direction: column; width: max-content;
  position: absolute; z-index: 5; left: 50%; bottom: max(16px, env(safe-area-inset-bottom));
  transform: translateX(-50%); max-width: calc(100% - 24px); max-height: 56dvh; overflow: hidden;
  border-radius: 24px; border: 1px solid var(--tooltip-border); background: var(--controls-background);
  backdrop-filter: blur(22px) saturate(135%); box-shadow: 0 6px 24px rgb(0 0 0 / .16);
  font-size: 13px; line-height: 1.5;
}
header { display: flex; align-items: center; gap: 10px; padding: 10px 16px; }
header strong { font-size: 16px; white-space: nowrap; }
header button:first-of-type { margin-left: auto; }
button { color: inherit; cursor: pointer; }
.close, .retry { background: transparent; border: 0; font: inherit; border-radius: 18px; padding: 7px; display: flex; }
.close:hover, .retry:hover { background: var(--control-hover); }
.retry { margin: auto; text-decoration: underline; }
.table-scroll { overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
table { border-spacing: 0; text-align: center; table-layout: fixed; width: max-content; }
th, td { padding: 8px 12px; width: 246px; overflow-wrap: anywhere; border-bottom: 1px solid var(--tooltip-border); }
th { position: sticky; z-index: 1; background: color-mix(in srgb, var(--foreground) 5%, var(--background)); }
thead th { top: 0; font-size: 15px; }
th:first-child { left: 0; width: 114px; font-size: 13px; font-weight: 500; }
thead th:first-child { z-index: 2; }
.separator { padding: 0 5px; color: var(--edge-text); }
tr:last-child td { vertical-align: top; }
.comparison-panel :deep(.gallery-preview img) { position: absolute; inset: 0; }
.regions { display: flex; flex-wrap: wrap; gap: 5px; justify-content: center; }
.region-chip { padding: 3px 7px; }
.loading-spinner { width: 16px; height: 16px; }
@media (max-height: 540px) and (min-width: 570px) {
  .comparison-panel { left: auto; right: 12px; transform: none; max-width: 55%; max-height: calc(100dvh - 92px); }
}
@media (max-width: 650px), (max-height: 540px) {
  .comparison-panel { font-size: 12px; }
  header { padding: 6px 10px; gap: 5px; }
  th, td { padding: 6px; width: clamp(115px, calc(50vw - 47px), 205px); }
  th:first-child { width: 68px; font-size: 12px; }
  .comparison-panel :deep(figcaption) { padding: 12px 4px 4px; }
}
@media (max-height: 540px) and (min-width: 570px) {
  th, td { width: clamp(115px, calc(27.5vw - 35px), 205px); }
}
</style>
