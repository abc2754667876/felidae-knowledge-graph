<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import LoadingSpinner from './LoadingSpinner.vue'
import { getSpeciesPhotoUrls } from '../config/speciesPhotos'
import { createSpeciesPhotoCache } from '../lib/speciesPhotoCache'
import backwardIcon from '../assets/icons/chevron.backward.svg'
import forwardIcon from '../assets/icons/chevron.forward.svg'
import closeIcon from '../assets/icons/xmark.svg'
const props = defineProps<{ speciesId: string; label: string }>()
const emit = defineEmits<{ 'photo-change': []; 'viewer-toggle': [] }>()
const urls = computed(() => getSpeciesPhotoUrls(props.speciesId))
const index = ref(0), src = ref<string>(), loading = ref(false)
const cache = createSpeciesPhotoCache()
const viewer = ref<HTMLDialogElement>()
function openViewer() {
  if (!src.value || !viewer.value || viewer.value.open) return
  viewer.value.showModal()
  emit('viewer-toggle')
}
function closeViewer() {
  if (!viewer.value?.open) return
  viewer.value.close()
  emit('viewer-toggle')
}
function viewerKeydown(event: KeyboardEvent) {
  if (urls.value.length > 1 && ['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault()
    changePhoto(event.key === 'ArrowLeft' ? -1 : 1)
  }
}
function changePhoto(step: number) {
  if (urls.value.length < 2) return
  index.value = (index.value + step + urls.value.length) % urls.value.length
  emit('photo-change')
}
watch(() => props.speciesId, () => { viewer.value?.close(); index.value = 0 })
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
onBeforeUnmount(() => { viewer.value?.close(); cache.dispose() })
</script>
<template>
  <figure v-if="urls.length" class="species-gallery" aria-label="物种照片">
    <button type="button" class="gallery-preview" aria-label="查看大图" aria-haspopup="dialog" :disabled="!src" @click="openViewer">
      <img v-if="src" :src="src" :alt="`${label}，第 ${index + 1} 张照片`" />
      <LoadingSpinner v-else-if="loading" />
      <span v-else class="gallery-placeholder">照片暂不可用</span>
    </button>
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
  <Teleport to="body">
    <dialog ref="viewer" class="photo-viewer" :aria-label="`${label}大图预览`" @cancel.prevent="closeViewer" @click.self="closeViewer" @keydown.stop="viewerKeydown">
      <button type="button" class="photo-viewer-close" aria-label="关闭大图" autofocus @click="closeViewer">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
      </button>
      <img v-if="src" class="photo-viewer-image" :src="src" :alt="`${label}，第 ${index + 1} 张照片`" />
      <LoadingSpinner v-else-if="loading" />
      <p v-else class="photo-viewer-placeholder" role="status">照片暂不可用</p>
      <div class="photo-viewer-toolbar">
        <button v-if="urls.length > 1" type="button" aria-label="上一张照片" @click="changePhoto(-1)">
          <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(backwardIcon)})` }" />
        </button>
        <span aria-live="polite">{{ index + 1 }} / {{ urls.length }}</span>
        <button v-if="urls.length > 1" type="button" aria-label="下一张照片" @click="changePhoto(1)">
          <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(forwardIcon)})` }" />
        </button>
      </div>
    </dialog>
  </Teleport>
</template>
