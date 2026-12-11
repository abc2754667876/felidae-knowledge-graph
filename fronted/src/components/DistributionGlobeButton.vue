<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue'
import globeIcon from '../assets/icons/globe.europe.africa.fill.svg'
defineProps<{ entityId: string; label: string; species?: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
const DistributionGlobe = defineAsyncComponent(() => import('./DistributionGlobe.vue'))
const open = ref(false)
function close() { open.value = false; emit('toggle') }
</script>
<template>
  <button type="button" class="distribution-globe-button" :aria-label="`在地球上查看${label}的分布`" title="在地球上查看分布" aria-haspopup="dialog" @click="open = true; emit('toggle')">
    <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(globeIcon)})` }" />
  </button>
  <DistributionGlobe v-if="open" :key="entityId" :entity-id="entityId" :label="label" :species="species" @close="close" />
</template>
