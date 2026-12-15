<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import cat from '../assets/icons/cat.fill.svg'
import globe from '../assets/icons/globe.fill.svg'
import chevron from '../assets/icons/chevron.down.svg'
import type { GraphNode, Region } from '../lib/api'
import type { GraphView } from '../lib/graphModes'
import { searchPages } from '../lib/search'

const props = defineProps<{ view: GraphView; subjects: GraphNode[] }>()
const emit = defineEmits<{ select: [subject?: string | Region] }>()
const mask = (icon: string) => ({ '--control-icon': `url(${JSON.stringify(icon)})` })
const speciesName = computed(() => props.subjects.find(node => node.id === props.view.speciesId)?.label)
// Each filtered graph contains the selected node and one node per distinct match.
const matchCount = computed(() => props.view.graph.nodes.length - 1)

const controller = new AbortController()
const countries = ref<Region[]>([])
const loading = ref(false)
const failed = ref(false)
async function loadCountries() {
  loading.value = true
  failed.value = false
  try {
    const regions = await searchPages<Region>('/regions', { kind: 'country' }, controller.signal)
    countries.value = regions.filter(region => region.kind === 'country')
      .sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh-CN'))
  } catch {
    if (!controller.signal.aborted) failed.value = true
  } finally {
    loading.value = false
  }
}
onMounted(loadCountries)
onBeforeUnmount(() => controller.abort())

function choose(event: Event, kind: 'species' | 'country') {
  const select = event.target as HTMLSelectElement
  const id = select.value
  // Keep both pickers on the displayed graph until the new request succeeds.
  if (kind === 'country') {
    select.value = props.view.country?.id ?? ''
    const country = countries.value.find(region => region.id === id)
    if (country) emit('select', country)
  } else {
    select.value = props.view.speciesId ?? ''
    emit('select', id)
  }
}
</script>

<template>
  <div class="mode-context geography-filters">
    <div class="mode-glass picker species-picker" :class="{ current: !view.country }">
      <span class="graph-control-icon" aria-hidden="true" :style="mask(cat)" />
      <span class="picker-label" aria-hidden="true">
        <span v-if="view.speciesId" class="filter-summary species-filter">
          <span>{{ speciesName }}</span> · {{ matchCount }} 个地区
        </span>
        <span v-else>选择物种</span>
        <span class="graph-control-icon arrow" :style="mask(chevron)" />
      </span>
      <select aria-label="选择物种" :value="view.speciesId ?? ''" @change="choose($event, 'species')">
        <option v-for="node in subjects" :key="node.id" :value="node.id">{{ node.label }}</option>
      </select>
      <button v-if="view.speciesId" type="button" class="clear" aria-label="清除物种筛选" @click="emit('select')">×</button>
    </div>
    <div class="mode-glass picker region-picker" :class="{ current: view.country }">
      <span class="graph-control-icon" aria-hidden="true" :style="mask(globe)" />
      <span class="picker-label" aria-hidden="true">
        <span v-if="failed">加载失败，重试</span>
        <span v-else-if="view.country" class="filter-summary country-filter">
          <span>{{ view.country.displayName }}</span> · {{ matchCount }} 种
        </span>
        <span v-else-if="loading">加载地区中…</span>
        <span v-else>{{ countries.length ? '选择地区' : '暂无地区' }}</span>
        <span v-if="countries.length" class="graph-control-icon arrow" :style="mask(chevron)" />
      </span>
      <button v-if="failed" type="button" class="retry" aria-label="重新加载地区" @click="loadCountries" />
      <select v-else aria-label="选择地区" :disabled="!countries.length" :value="view.country?.id ?? ''" @change="choose($event, 'country')">
        <option v-for="region in countries" :key="region.id" :value="region.id">{{ region.displayName }}</option>
      </select>
      <button v-if="view.country" type="button" class="clear" aria-label="清除地区筛选" @click="emit('select')">×</button>
    </div>
    <span v-if="view.note" class="mode-glass mode-note">{{ view.note }}</span>
  </div>
</template>

<style scoped>
.geography-filters {
  display: flex; flex-direction: row; gap: 8px; width: 184px;
  transition: width 320ms cubic-bezier(.22,.8,.25,1);
}
.geography-filters:has(.clear) { width: 268px; }
/* Keep the opposite picker under the pointer as the selected summary collapses. */
.geography-filters:has(.species-filter) { justify-content: flex-end; }
.picker:not(:has(.clear)) { max-width: 132px; }
.picker {
  position: relative; flex: 0 0 44px; min-width: 0; height: 44px; overflow: hidden; white-space: nowrap;
  justify-content: safe center; border-radius: 999px; padding: 0 13px; font-size: 14px;
  box-shadow: var(--controls-shadow);
  transition: flex-grow 320ms cubic-bezier(.22,.8,.25,1);
}
.picker-label {
  display: flex; align-items: center; gap: 8px; min-width: 0; opacity: 0;
  transition: opacity 120ms ease;
}
.filter-summary { display: flex; min-width: 0; gap: 4px; }
.filter-summary span { overflow: hidden; text-overflow: ellipsis; }
.arrow { width: 10px; height: 10px; }
.picker select, .retry { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
.picker:has(:focus-visible) { outline: 2px solid var(--foreground); outline-offset: 3px; }
.clear {
  position: relative; visibility: hidden; flex: none; border: 0; background: var(--control-hover); border-radius: 50%;
  width: 26px; height: 26px; padding: 0; color: inherit; font-size: 18px; cursor: pointer;
}
/* Hover takes priority, then keyboard focus, then the applied filter. */
.picker:hover,
.geography-filters:not(:has(.picker:hover)) .picker:has(:focus-visible),
.geography-filters:not(:has(.picker:hover, :focus-visible)) .picker.current {
  flex-grow: 1;
  .picker-label { opacity: 1; transition-delay: 100ms; }
  .clear { visibility: visible; }
}
.mode-note { bottom: calc(100% + 8px); justify-content: center; }
@media (max-width: 370px) {
  .geography-filters { max-width: calc(100% - 92px); }
  .picker, .picker-label { gap: 5px; font-size: 13px; }
  .filter-summary { gap: 2px; }
  .picker:has(.clear) .arrow { display: none; }
}
@media (prefers-reduced-motion: reduce) {
  .geography-filters, .picker, .picker-label { transition: none; }
}
</style>
