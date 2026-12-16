<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import LoadingSpinner from './LoadingSpinner.vue'
import { type GraphNode, type Region, typeLabels } from '../lib/api'
import { distributionPath, sharedRegions, type Relationship } from '../lib/relationship'

const props = defineProps<{ selection: GraphNode[]; selectedPath?: Relationship }>()
const emit = defineEmits<{ close: []; distribution: [path?: Relationship]; interact: [] }>()
const closeButton = ref<HTMLButtonElement>()
onMounted(() => closeButton.value?.focus({ preventScroll: true }))
const names = computed(() => props.selection.map(node => node.label).join('、'))
const common = computed(() => props.selectedPath?.common)
const includesCommon = computed(() => props.selection.some(node => node.id === common.value?.id))
const hasTaxon = computed(() => props.selection.some(node => ['Family', 'Subfamily', 'Genus'].includes(node.type)))
const geography = ref(false)
const regions = ref<Region[]>([])
const selectedRegion = ref('')
const loading = ref(false)
const failed = ref(false)
const retry = ref(0)
const path = computed(() => {
  const region = regions.value.find(item => item.id === selectedRegion.value)
  if (region) return distributionPath(props.selection, region)
})
watch(path, value => emit('distribution', value))

watch([() => props.selection, geography, retry], async ([selection, showRegions], _, onCleanup) => {
  regions.value = []
  selectedRegion.value = ''
  failed.value = loading.value = false
  if (!showRegions) return
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const result = await sharedRegions(selection, controller.signal)
    if (controller.signal.aborted) return
    regions.value = result
    selectedRegion.value = result[0]?.id ?? ''
  } catch {
    if (!controller.signal.aborted) failed.value = true
  } finally {
    if (!controller.signal.aborted) loading.value = false
  }
}, { flush: 'sync' })

</script>

<template>
  <section class="relationship-panel" aria-label="关系路径探索">
    <div class="path-heading">
      <strong v-if="selectedPath?.localEdges">局部关系路径</strong>
      <strong v-else-if="selectedPath?.presence">地区分布关系</strong>
      <div v-else class="modes" role="group" aria-label="关系类型">
        <button type="button" :aria-pressed="!geography" @click="geography = false; emit('interact')">分类路径</button>
        <button type="button" :aria-pressed="geography" @click="geography = true; emit('interact')">共同分布</button>
      </div>
      <button ref="closeButton" type="button" aria-label="退出关系路径探索" class="close" @click="emit('close')"><AppIcon name="close" :size="18" /></button>
    </div>
    <div class="explanation" aria-live="polite">
      <p class="path-names">{{ names }}</p>
      <small v-if="selectedPath?.localEdges">从{{ common?.label }}出发，沿已展开的关系显示最短路径。虚线表示不确定分布，无连线表示当前图中没有路径。</small>
      <template v-else-if="selectedPath?.presence">
        <small>实线表示报告分布，虚线表示不确定分布。无连线表示暂无记录。<template v-if="hasTaxon">分类节点按成员物种汇总。</template></small>
      </template>
      <template v-else-if="!geography">
        <template v-if="common">
          <p v-if="includesCommon">所选节点均位于<strong>{{ common.label }}</strong>的分类分支上。</p>
          <p v-else>最近共同上级是<strong>{{ common.label }}</strong>（{{ typeLabels[common.type] }}）。</p>
        </template>
        <p v-else>当前分类树中未找到共同上级。</p>
      </template>
      <LoadingSpinner v-else-if="loading" />
      <p v-else-if="failed">分布数据加载失败。<button type="button" @click="retry++">重试</button></p>
      <p v-else-if="!regions.length">暂无共同报告分布地区</p>
      <div v-else class="region-list" role="group" aria-label="共同报告分布地区">
        <button v-for="region in regions" :key="region.id" type="button" class="region-chip"
          :aria-pressed="selectedRegion === region.id" @click="selectedRegion = region.id; emit('interact')">
          {{ region.displayName }}
        </button>
      </div>
    </div>
  </section>
</template>

<style scoped>
.relationship-panel {
  width: min(540px, 100% - 24px); margin: 0; padding: 14px 18px;
  position: absolute; z-index: 5; left: 50%; bottom: max(16px, env(safe-area-inset-bottom));
  transform: translateX(-50%); max-height: 48dvh; overflow: auto;
  background: var(--controls-background); border: 1px solid var(--tooltip-border);
  backdrop-filter: blur(22px) saturate(135%); border-radius: 24px;
  box-shadow: 0 6px 24px rgb(0 0 0 / .16); text-align: center; font-size: 14px;
}
.path-heading, .modes { display: flex; align-items: center; justify-content: center; gap: 10px; }
.path-heading { position: relative; margin-bottom: 12px; }
.modes { padding: 3px; background: var(--control-hover); border-radius: 22px; gap: 0; }
button { font: inherit; color: inherit; border: 0; cursor: pointer; }
button:not(.region-chip) { background: transparent; border-radius: 20px; }
.modes button { padding: 6px 14px; }
button:not(.region-chip, [aria-pressed=true]):hover { background: var(--control-hover); }
.region-list {
  justify-content: center; margin: 4px 0 0; padding: 4px;
  max-height: min(160px, 24dvh); overflow-y: auto; overscroll-behavior: contain;
}
.relationship-panel, .region-list { scrollbar-width: none; }
.relationship-panel::-webkit-scrollbar, .region-list::-webkit-scrollbar { display: none; }
.region-chip { font-size: 13px; overflow-wrap: anywhere; }
.region-chip:hover:not([aria-pressed=true]) { background: var(--control-active); }
.region-chip:focus-visible { outline: 2px solid var(--foreground); outline-offset: 2px; }
.modes button[aria-pressed=true], .region-chip[aria-pressed=true] { background: var(--foreground); color: var(--background); }
.close { position: absolute; right: -4px; padding: 7px; display: flex; }
.path-names { font-weight: 600; margin-bottom: 6px; overflow-wrap: anywhere; }
.explanation { margin-top: 12px; line-height: 1.5; }
p { margin: 0; }
strong { margin: 0 4px; white-space: nowrap; }
small { display: block; margin-top: 4px; color: var(--label); font-size: 12px; }
.explanation p button { text-decoration: underline; padding: 0 4px; }
@media (max-width: 480px), (max-height: 500px) {
  .relationship-panel { padding: 10px; margin-bottom: 8px; font-size: 13px; }
  .path-heading, .explanation { margin: 6px 0; }
}
</style>
