<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { getSpeciesPhotoUrls } from '../config/speciesPhotos'
import { createSpeciesPhotoCache } from '../lib/speciesPhotoCache'

const props = defineProps<{ speciesId?: string }>()
const cache = createSpeciesPhotoCache()
const photo = ref<{ src: string; speciesId: string; url: string }>()
const liveUrls = new Set<string>()
const lastPhoto = new Map<string, string>()
let timer: ReturnType<typeof setTimeout> | undefined
let revision = 0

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
  cache.dispose()
  for (const src of liveUrls) URL.revokeObjectURL(src)
  liveUrls.clear()
})
</script>

<template>
  <div class="species-background" aria-hidden="true">
    <Transition name="species-photo" @after-leave="release">
      <div v-if="photo" :key="photo.src" class="species-photo"
        :data-src="photo.src" :data-species-id="photo.speciesId" :data-photo-url="photo.url">
        <img :src="photo.src" alt="" draggable="false" />
      </div>
    </Transition>
  </div>
</template>
