<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Region, Species } from '../lib/api'
import { loadRegionSpeciesGroups, type RegionSpeciesGroup } from '../lib/search'
import { getSpeciesThumbnail } from '../config/speciesPhotos'
import AppIcon from './AppIcon.vue'
import LoadingSpinner from './LoadingSpinner.vue'

const props = defineProps<{ region: Region }>()
const emit = defineEmits<{ close: []; explore: [groups: RegionSpeciesGroup[], member?: Species] }>()
const labels = { reported: '报告分布物种', uncertain: '不确定分布物种' }
const panel = ref<HTMLElement>()
const groups = shallowRef<RegionSpeciesGroup[]>()
const error = ref(false)
const photos = computed(() => new Map(groups.value?.flatMap(group =>
  group.members.map(member => [member.id, getSpeciesThumbnail(member.id)] as const))))
let request: AbortController
async function load() {
  const current = request = new AbortController()
  error.value = false
  try {
    const result = await loadRegionSpeciesGroups(props.region.id, current.signal)
    if (!current.signal.aborted) groups.value = result.filter(group => group.members.length)
  } catch {
    if (!current.signal.aborted) {
      current.abort()
      error.value = true
    }
  }
}
onMounted(() => {
  panel.value?.focus({ preventScroll: true })
  void load()
})
onBeforeUnmount(() => request.abort())
</script>

<template>
  <section ref="panel" class="region-panel" tabindex="-1" aria-labelledby="region-heading">
    <header>
      <div>
        <h2 id="region-heading">{{ region.displayName }}</h2>
        <span v-if="region.nameEn && region.nameEn !== region.displayName" lang="en">{{ region.nameEn }}</span>
      </div>
      <button type="button" aria-label="关闭地区详情" @click="emit('close')"><AppIcon name="close" :size="17" /></button>
    </header>
    <div v-if="error" role="alert" class="region-state">
      地区物种加载失败
      <button type="button" @click="load">重试</button>
    </div>
    <div v-else-if="!groups" class="region-state"><LoadingSpinner aria-label="正在加载地区物种" /></div>
    <div v-else-if="!groups.length" role="status" class="region-state">暂无猫科动物分布记录</div>
    <template v-else>
      <div class="region-members" role="group" aria-label="当地猫科动物">
        <section v-for="group in groups" :key="group.presence" :class="group.presence">
          <h3>{{ labels[group.presence] }}<span>{{ group.members.length }} 种</span></h3>
          <button v-for="member in group.members" :key="member.id" type="button" class="region-member"
            @click="emit('explore', groups, member)">
            <span class="portrait">
              <img v-if="photos.get(member.id)" :src="photos.get(member.id)" alt="" loading="lazy"
                @error="($event.target as HTMLImageElement).hidden = true" />
            </span>
            <span>{{ member.displayName || member.scientificName }}
              <i v-if="member.displayName && member.scientificName !== member.displayName">{{ member.scientificName }}</i>
            </span>
            <AppIcon name="chevron" :size="16" />
          </button>
        </section>
      </div>
      <button type="button" class="region-all" @click="emit('explore', groups)">
        <AppIcon name="graph" :size="17" />在知识图谱中查看全部
      </button>
    </template>
  </section>
</template>

<style scoped>
.region-panel {
  position: absolute; right: 20px; top: 80px; width: min(340px, 100% - 40px); max-height: calc(100dvh - 110px);
  display: flex; flex-direction: column; gap: 14px; padding: 20px; outline: none; border-radius: 24px;
  background: linear-gradient(135deg, rgb(255 255 255 / .14), rgb(255 255 255 / .07));
  -webkit-backdrop-filter: blur(28px) saturate(140%) brightness(.72);
  backdrop-filter: blur(28px) saturate(140%) brightness(.72);
  box-shadow: 0 16px 52px rgb(0 0 0 / .26), inset 0 0 0 1px rgb(255 255 255 / .09);
  font-size: 14px; overflow: auto; overscroll-behavior: contain;
}
header, h3, .region-state { display: flex; align-items: center; gap: 10px; }
header { justify-content: space-between; align-items: flex-start; }
h2, h3 { margin: 0; font-weight: 600; }
h2 { font-size: 22px; }
header span, .region-member i { display: block; margin-top: 3px; font-size: 12px; color: rgb(255 255 255 / .65); }
.region-state { justify-content: center; min-height: 84px; }
.region-panel button { font: inherit; flex: none; }
.region-panel button:focus-visible { outline-offset: -2px; }
header button { width: 32px; height: 32px; }
.region-state button { width: auto; height: 32px; padding: 0 12px; border-radius: 16px; }
.region-members { overflow-y: auto; min-height: 74px; }
.region-panel, .region-members { scrollbar-width: none; }
.region-panel::-webkit-scrollbar, .region-members::-webkit-scrollbar { display: none; }
.region-members section + section { margin-top: 16px; }
h3 { font-size: 13px; padding: 5px 4px 9px; color: rgb(255 255 255 / .72); }
h3 span, .region-member svg { margin-left: auto; }
.region-panel .region-member {
  text-align: left; justify-content: flex-start; gap: 12px; background: transparent;
  width: 100%; padding: 7px 5px; height: auto; border-radius: 13px; overflow-wrap: anywhere;
}
.region-member:hover { background: rgb(255 255 255 / .09); }
.portrait { flex: none; width: 42px; height: 42px; border-radius: 12px; overflow: hidden; background: #697578 url('../assets/icons/cat.fill.svg') center / 52% no-repeat; }
.portrait img { width: 100%; height: 100%; object-fit: cover; }
.region-member svg { flex: none; opacity: .6; }
.region-panel .region-all { width: 100%; gap: 8px; border-radius: 14px; }
@media (max-width: 720px) {
  .region-panel { inset: auto 12px max(12px, env(safe-area-inset-bottom)); width: auto; max-height: 46dvh; padding: 16px; gap: 10px; }
}
@media (max-height: 480px) {
  .region-panel { top: 70px; bottom: 8px; max-height: none; padding: 12px; gap: 6px; }
}
</style>
