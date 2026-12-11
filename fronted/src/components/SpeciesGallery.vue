<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { getSpeciesPhotoUrls } from '../config/speciesPhotos'
import { createSpeciesPhotoCache } from '../lib/speciesPhotoCache'
import backwardIcon from '../assets/icons/chevron.backward.svg'
import forwardIcon from '../assets/icons/chevron.forward.svg'
const props = defineProps<{ speciesId: string; label: string }>()
const emit = defineEmits<{ 'photo-change': [] }>()
const urls = computed(() => getSpeciesPhotoUrls(props.speciesId))
const index = ref(0), src = ref<string>(), loading = ref(false)
const cache = createSpeciesPhotoCache()
function changePhoto(step: number) {
  index.value = (index.value + step + urls.value.length) % urls.value.length
  emit('photo-change')
}
watch(() => props.speciesId, () => { index.value = 0 })
watch(() => urls.value[index.value], async (url, _, onCleanup) => {
  let current = true
  let objectUrl: string | undefined
  onCleanup(() => { current = false; if (objectUrl) URL.revokeObjectURL(objectUrl) })
  src.value = undefined
  loading.value = !!url
  if (!url) return
  try {
    const blob = await cache.load(url)
    if (current) src.value = objectUrl = URL.createObjectURL(blob)
  } catch { /* Optional photos do not block species information. */ }
  finally { if (current) loading.value = false }
}, { immediate: true })
onBeforeUnmount(() => cache.dispose())
</script>
<template>
  <figure v-if="urls.length" class="species-gallery" aria-label="物种照片">
    <img v-if="src" :src="src" :alt="`${label}，第 ${index + 1} 张照片`" />
    <div v-else class="gallery-placeholder">{{ loading ? '照片加载中…' : '照片暂不可用' }}</div>
    <figcaption><span>{{ index + 1 }} / {{ urls.length }}</span>
      <div v-if="urls.length > 1" class="gallery-actions">
        <button type="button" aria-label="上一张照片" @click="changePhoto(-1)">
          <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(backwardIcon)})` }" />
        </button>
        <button type="button" aria-label="下一张照片" @click="changePhoto(1)">
          <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(forwardIcon)})` }" />
        </button>
      </div>
    </figcaption>
  </figure>
</template>
