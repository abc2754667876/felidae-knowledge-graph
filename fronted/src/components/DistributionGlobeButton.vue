<script setup lang="ts">
import { inject } from 'vue'
import { openGlobeKey } from '../lib/distributionGlobe'
import globeIcon from '../assets/icons/globe.europe.africa.fill.svg'
const props = defineProps<{ entityId: string; label: string; species?: boolean }>()
const openGlobe = inject(openGlobeKey)!
</script>
<template>
  <button type="button" class="distribution-globe-button" :aria-label="`在地球上查看${label}的分布`" title="在地球上查看分布" aria-haspopup="dialog" @click="openGlobe({ ...props })">
    <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(globeIcon)})` }" />
  </button>
</template>
