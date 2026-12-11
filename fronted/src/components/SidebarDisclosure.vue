<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import chevronDownIcon from '../assets/icons/chevron.down.svg'
const props = defineProps<{ id: string; title: string; open: boolean; loading?: boolean }>()
const emit = defineEmits<{ toggle: [] }>()
const content = ref<HTMLElement>()
const height = ref(0)
let observer: ResizeObserver | undefined
let revealPending = false
function measure() { height.value = props.open ? content.value?.scrollHeight ?? 0 : 0 }
function reveal(event?: TransitionEvent) {
  if (event && event.propertyName !== 'height') return
  if (!revealPending || !props.open || props.loading) return
  const viewport = content.value?.closest('.species-sidebar-content')
  const first = content.value?.firstElementChild
  if (!viewport || !first) return
  const bounds = viewport.getBoundingClientRect(), item = first.getBoundingClientRect()
  if (item.bottom > bounds.bottom) viewport.scrollTo({ top: viewport.scrollTop + item.top - bounds.top - 12, behavior: 'smooth' })
  revealPending = false
}
onMounted(() => {
  observer = new ResizeObserver(measure)
  if (content.value) observer.observe(content.value)
  measure()
})
onBeforeUnmount(() => observer?.disconnect())
watch(() => props.open, open => { revealPending = open; measure() }, { flush: 'post' })
watch(() => props.loading, loading => {
  if (!loading && height.value === content.value?.scrollHeight) reveal()
}, { flush: 'post' })
</script>
<template>
  <div class="sidebar-disclosure-heading">
  <button type="button" class="sources-toggle" :aria-expanded="open" :aria-controls="id" @click="emit('toggle')">
    <span>{{ title }}</span>
    <span class="graph-control-icon sources-chevron" :class="{ 'is-open': open }" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(chevronDownIcon)})` }" />
  </button>
  <div v-if="$slots.actions" class="sidebar-disclosure-actions"><slot name="actions" /></div>
  </div>
  <div :id="id" class="sources-panel" :class="{ 'is-open': open }" :style="{ height: `${height}px` }" :aria-busy="loading" :aria-hidden="!open" :inert="!open" @transitionend.self="reveal">
    <div ref="content" class="sources-panel-content"><slot /></div>
  </div>
</template>
