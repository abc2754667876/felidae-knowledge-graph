<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { loadRegionSpecies, type GlobeDistribution } from '../lib/distributionGlobe'
import SpeciesTooltip from './SpeciesTooltip.vue'
import LoadingSpinner from './LoadingSpinner.vue'

const props = defineProps<{
  distribution?: GlobeDistribution
  anchor?: HTMLElement
  pointer?: { x: number; y: number }
  taxonId?: string
}>()
const active = computed(() => (props.pointer || props.anchor) && props.distribution)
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
  <SpeciesTooltip v-if="active" :anchor="anchor" :pointer="pointer" class="distribution-tooltip" :class="{ 'distribution-globe-tooltip': !anchor }">
    <strong>{{ active.region.displayName }}<template v-if="!taxonId && active.uncertain && !active.reported">（不确定）</template></strong>
    <div v-for="group in groups" :key="group.presence" class="distribution-group">
      <span class="distribution-label">{{ labels[group.presence] }}</span>
      <span v-if="group.names">{{ group.names }}</span>
      <LoadingSpinner v-else />
    </div>
  </SpeciesTooltip>
</template>

<style scoped>
.distribution-group { display: grid; grid-template-columns: 5em 1fr; gap: 10px; margin-top: 4px; }
.distribution-label { color: rgb(255 255 255 / .7); }
.loading-spinner { width: 14px; height: 14px; margin: auto 0; }
</style>
