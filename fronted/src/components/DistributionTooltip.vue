<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { loadRegionSpecies, type GlobeDistribution } from '../lib/distributionGlobe'
import LoadingSpinner from './LoadingSpinner.vue'

const props = defineProps<{
  distribution?: GlobeDistribution
  anchor?: HTMLElement
  pointer?: { x: number; y: number }
  taxonId?: string
}>()
const bounds = ref<DOMRect>()
watch(() => props.anchor, (anchor, _, onCleanup) => {
  if (!anchor) { bounds.value = undefined; return }
  const update = () => { bounds.value = anchor.getBoundingClientRect() }
  update()
  window.addEventListener('scroll', update, true)
  window.addEventListener('resize', update)
  onCleanup(() => {
    window.removeEventListener('scroll', update, true)
    window.removeEventListener('resize', update)
  })
}, { immediate: true })
const active = computed(() => (props.pointer || bounds.value) && props.distribution)
const position = computed(() => {
  const rect = bounds.value
  const point = rect ? { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } : props.pointer
  if (!point) return
  const { x, y } = point
  const above = y > window.innerHeight * .6
  const offset = rect ? rect.height / 2 + 8 : above ? 10 : 21
  const shift = rect
    ? `clamp(${12 - x}px, -50%, calc(100vw - ${x + 12}px - 100%))`
    : `${-100 * x / window.innerWidth}%`
  return {
    left: `${x}px`, top: `${y + (above ? -offset : offset)}px`,
    transform: `translate(${shift}, ${above ? -100 : 0}%)`,
  }
})

const labels = { reported: '报告分布', uncertain: '不确定分布' }
const groups = ref<{ presence: keyof typeof labels; names?: string }[]>([])
const cache = new Map<string, string>()
watch(active, (data, _, onCleanup) => {
  groups.value = []
  const taxonId = props.taxonId
  if (!data || !taxonId) return
  const controller = new AbortController()
  const { signal } = controller
  const regionId = data.region.id
  for (const presence of ['reported', 'uncertain'] as const) {
    if (data[presence] > 0) groups.value.push({ presence, names: cache.get(`${regionId}:${presence}`) })
  }
  // Avoid querying every country crossed while moving the pointer.
  const timer = window.setTimeout(() => {
    for (const group of groups.value) {
      if (group.names) continue
      void loadRegionSpecies(taxonId, regionId, group.presence, signal).then(names => {
        if (signal.aborted) return
        cache.set(`${regionId}:${group.presence}`, names)
        group.names = names
      }).catch(() => {
        if (!signal.aborted) group.names = '名单加载失败'
      })
    }
  }, 120)
  onCleanup(() => { clearTimeout(timer); controller.abort() })
}, { immediate: true })
</script>

<template>
  <div v-if="active" class="distribution-tooltip" :class="anchor ? 'region-chip-tooltip' : 'distribution-globe-tooltip'" role="tooltip" :style="position">
    <strong>{{ active.region.displayName }}<template v-if="!taxonId && active.uncertain && !active.reported">（不确定）</template></strong>
    <div v-for="group in groups" :key="group.presence" class="distribution-group">
      <span class="distribution-label">{{ labels[group.presence] }}</span>
      <span v-if="group.names">{{ group.names }}</span>
      <LoadingSpinner v-else />
    </div>
  </div>
</template>

<style scoped>
.distribution-tooltip {
  position: absolute;
  pointer-events: none;
  width: max-content;
  max-width: min(340px, 100% - 24px);
  padding: 10px 12px;
  border-radius: 12px;
  background: rgb(15 23 28 / .54);
  -webkit-backdrop-filter: blur(16px) saturate(135%);
  backdrop-filter: blur(16px) saturate(135%);
  box-shadow: 0 4px 16px rgb(0 0 0 / .18);
  color: white;
  font: 13px/1.7 system-ui, sans-serif;
  text-align: left;
  overflow-wrap: anywhere;
}
.region-chip-tooltip { position: fixed; z-index: 30; background: rgb(15 23 28 / .82); }
strong { display: block; font-weight: 600; }
.distribution-group { display: grid; grid-template-columns: 5em 1fr; gap: 10px; margin-top: 4px; }
.distribution-label { color: rgb(255 255 255 / .7); }
.loading-spinner { width: 14px; height: 14px; margin: auto 0; }
</style>
