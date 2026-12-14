<script setup lang="ts">
import { computed, ref, watch } from 'vue'

const props = defineProps<{
  anchor?: HTMLElement
  pointer?: { x: number; y: number }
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
</script>

<template>
  <div class="species-tooltip" :class="{ 'region-chip-tooltip': anchor }" role="tooltip" :style="position">
    <slot />
  </div>
</template>

<style scoped>
.species-tooltip {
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
:slotted(strong) { display: block; font-weight: 600; }
:slotted(.loading-spinner) { width: 14px; height: 14px; margin: auto 0; }
</style>
