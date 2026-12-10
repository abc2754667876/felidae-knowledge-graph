<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { getSpeciesPhotoUrls } from '../config/speciesPhotos'
import { createSpeciesPhotoCache } from '../lib/speciesPhotoCache'

const props = defineProps<{ speciesId?: string; selectedSpeciesId?: string }>()
const cache = createSpeciesPhotoCache()
const surface = ref<HTMLElement>()
const listeners = new AbortController()
const photo = ref<{ src: string; speciesId: string; url: string }>()
const liveUrls = new Set<string>()
const lastPhoto = new Map<string, string>()
let timer: ReturnType<typeof setTimeout> | undefined
let revision = 0
let pointer: { x: number; y: number } | undefined
let lastPointer: { x: number; y: number } | undefined
const following = ref(false)
let frame: number | undefined

function updateSpotlight() {
  if (frame !== undefined) return
  frame = requestAnimationFrame(() => {
    frame = undefined
    const element = surface.value
    if (!element) return
    const box = element.getBoundingClientRect()
    const focus = following.value ? pointer : undefined
    const x = focus && box.width ? Math.max(0, Math.min(100, (focus.x - box.left) / box.width * 100)) : 50
    const y = focus && box.height ? Math.max(0, Math.min(100, (focus.y - box.top) / box.height * 100)) : 50
    // CSS-only updates avoid rerendering the graph on every pointer movement.
    element.style.setProperty('--photo-focus-x', `${x}%`)
    element.style.setProperty('--photo-focus-y', `${y}%`)
  })
}
function moveSpotlight(event: PointerEvent) {
  if (event.pointerType === 'touch') return
  const previous = lastPointer
  lastPointer = { x: event.clientX, y: event.clientY }
  if (!props.speciesId || props.selectedSpeciesId !== props.speciesId) return
  if (previous?.x === event.clientX && previous.y === event.clientY) return
  following.value = true
  pointer = lastPointer
  if (photo.value) updateSpotlight()
}
function resetSpotlight() {
  following.value = false
  pointer = undefined
  updateSpotlight()
}
function leaveWindow(event: PointerEvent) {
  if (!event.relatedTarget) resetSpotlight()
}
onMounted(() => {
  window.addEventListener('pointermove', moveSpotlight, { capture: true, passive: true, signal: listeners.signal })
  window.addEventListener('pointerout', leaveWindow, { signal: listeners.signal })
  window.addEventListener('blur', resetSpotlight, { signal: listeners.signal })
  window.addEventListener('resize', updateSpotlight, { signal: listeners.signal })
})

// Every new selection starts with the original centered vignette. Only a
// subsequent pointer movement enables tracking, without reloading the photo.
watch([() => props.speciesId, () => props.selectedSpeciesId], resetSpotlight)

watch(() => props.speciesId, id => {
  clearTimeout(timer)
  const current = ++revision
  photo.value = undefined
  if (!id) return
  timer = setTimeout(async () => {
    const urls = getSpeciesPhotoUrls(id)
    // Randomize on each visit and avoid the previous photo when possible.
    const candidates = urls.filter(url => url !== lastPhoto.get(id))
    const first = (candidates.length ? candidates : urls)[Math.floor(Math.random() * (candidates.length || urls.length))]
    if (!first) return
    for (const url of [first, ...urls.filter(url => url !== first)]) {
      if (current !== revision) return
      try {
        const blob = await cache.load(url)
        if (current !== revision) return
        const src = URL.createObjectURL(blob)
        liveUrls.add(src)
        photo.value = { src, speciesId: id, url }
        updateSpotlight()
        lastPhoto.set(id, url)
        return
      } catch { /* Try another photo; optional images never block the graph. */ }
    }
  }, 200)
})

function release(element: Element) {
  const src = (element as HTMLElement).dataset.src
  if (src && liveUrls.delete(src)) URL.revokeObjectURL(src)
}
onBeforeUnmount(() => {
  ++revision
  clearTimeout(timer)
  listeners.abort()
  if (frame !== undefined) cancelAnimationFrame(frame)
  cache.dispose()
  for (const src of liveUrls) URL.revokeObjectURL(src)
  liveUrls.clear()
})
</script>

<template>
  <div ref="surface" class="species-background" :class="{ 'is-following': following }" aria-hidden="true">
    <Transition name="species-photo" @after-leave="release">
      <div v-if="photo" :key="photo.src" class="species-photo"
        :data-src="photo.src" :data-species-id="photo.speciesId" :data-photo-url="photo.url">
        <img :src="photo.src" alt="" draggable="false" />
      </div>
    </Transition>
  </div>
</template>
