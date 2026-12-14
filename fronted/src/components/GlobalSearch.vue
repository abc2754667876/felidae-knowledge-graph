<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import searchIcon from '../assets/icons/magnifyingglass.svg'
import { typeLabels, type GraphEdge, type GraphNode, type Region, type Species } from '../lib/api'
import { isRegion, loadRegionEdges, readHistory, saveHistory, searchGroups, searchPages, type SearchItem } from '../lib/search'

const props = defineProps<{ nodes: GraphNode[] }>()
const emit = defineEmits<{
  close: []
  select: [item: SearchItem, edges: GraphEdge[]]
  navigate: []
  clickSound: []
}>()
// Keep a photo or globe viewer open on cancellation, dismiss it on navigation.
const previousDialog = document.activeElement?.closest('dialog')
const dialog = ref<HTMLDialogElement>()
const input = ref<HTMLInputElement>()
const text = ref('')
const query = computed(() => text.value.trim())
const recent = ref(readHistory())
const speciesIds = ref(new Set<string>())
const regions = ref<Region[]>([])
const searching = ref(false)
const failed = ref(false)
const locating = ref(false)
const locationError = ref('')
const highlighted = ref<string>()
let locationRequest: AbortController | undefined

const groups = computed(() => {
  if (query.value) return searchGroups(props.nodes, query.value, speciesIds.value, regions.value)
  const items = recent.value.flatMap(item => isRegion(item) ? item : props.nodes.find(n => n.id === item.id) ?? [])
  return items.length ? [{ label: '最近搜索', items }] : []
})
const results = computed(() => groups.value.flatMap(group => group.items))
const active = computed(() => results.value.find(item => item.id === highlighted.value) ?? results.value[0])
const message = computed(() => {
  if (locating.value) return '正在加载地区分布…'
  if (locationError.value) return locationError.value
  if (!props.nodes.length) return '图谱数据暂不可用，请稍后重试'
  if (searching.value) return '正在搜索别名和地区…'
  if (failed.value) return '部分结果加载失败，请稍后重试'
  if (!results.value.length) return query.value ? '未找到匹配结果' : '可输入中文名、英文名、学名或别名'
  return ''
})

watch(query, (q, _, onCleanup) => {
  locationRequest?.abort()
  locating.value = false
  locationError.value = ''
  highlighted.value = undefined
  speciesIds.value = new Set()
  regions.value = []
  failed.value = false
  searching.value = !!q
  if (!q) return
  const controller = new AbortController()
  const { signal } = controller
  const timer = setTimeout(async () => {
    const responses = await Promise.allSettled([
      searchPages<Species>('/species', { q, includeDomestic: 'true' }, signal).then(items => {
        if (!signal.aborted) speciesIds.value = new Set(items.map(item => item.id))
      }),
      searchPages<Region>('/regions', { q }, signal).then(items => {
        if (!signal.aborted) regions.value = items
      }),
    ])
    if (signal.aborted) return
    failed.value = responses.some(response => response.status === 'rejected')
    searching.value = false
  }, 180)
  onCleanup(() => { clearTimeout(timer); controller.abort() })
})

function highlight(item: SearchItem) {
  if (locating.value) return
  if (active.value?.id !== item.id) emit('navigate')
  highlighted.value = item.id
}
function keyboard(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    input.value?.select()
    return
  }
  if (event.key === 'Enter' && active.value) {
    event.preventDefault()
    void select(active.value)
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    const items = results.value
    if (!active.value || locating.value) return
    const step = event.key === 'ArrowDown' ? 1 : -1
    highlight(items[(items.indexOf(active.value) + step + items.length) % items.length]!)
  }
}
watch(active, item => {
  if (item) document.getElementById('search-' + item.id)?.scrollIntoView({ block: 'nearest' })
}, { flush: 'post' })

async function select(item: SearchItem) {
  if (locating.value || !props.nodes.length) return
  emit('clickSound')
  let edges: GraphEdge[] = []
  if (isRegion(item)) {
    highlighted.value = item.id
    locating.value = true
    const request = locationRequest = new AbortController()
    try {
      edges = await loadRegionEdges(item.id, props.nodes, request.signal)
    } catch {
      if (!request.signal.aborted) locationError.value = '地区分布加载失败，请重新选择'
      return
    } finally {
      if (!request.signal.aborted) locating.value = false
    }
    if (request.signal.aborted) return
  }
  saveHistory([item, ...recent.value.filter(entry => entry.id !== item.id)].slice(0, 8))
  dialog.value?.close()
  previousDialog?.close()
  emit('select', item, edges)
}
function clearHistory() {
  locationRequest?.abort()
  locating.value = false
  locationError.value = ''
  recent.value = []
  saveHistory([])
  emit('clickSound')
  input.value?.focus()
}

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => {
  locationRequest?.abort()
  dialog.value?.close()
})
</script>

<template>
  <dialog ref="dialog" class="global-search" aria-label="全局搜索" @click.self="emit('close')" @cancel.prevent="emit('close')">
    <div class="search-panel">
      <div class="search-field">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(searchIcon)})` }" />
        <input ref="input" v-model="text" autofocus autocomplete="off" spellcheck="false" maxlength="200"
          role="combobox" aria-expanded="true" aria-controls="search-results" aria-autocomplete="list"
          :aria-activedescendant="active && 'search-' + active.id" aria-label="搜索物种、分类、地区"
          placeholder="搜索物种、分类、地区…" @keydown="keyboard" />
        <button type="button" aria-label="关闭搜索" @click="emit('close')">Esc</button>
      </div>
      <div v-if="!query && results.length" class="history-heading">
        最近搜索
        <button type="button" @click="clearHistory">清空记录</button>
      </div>
      <div id="search-results" role="listbox" aria-label="搜索结果" :aria-busy="searching || locating">
        <div v-for="group in groups" :key="group.label" role="group" :aria-label="group.label">
          <div v-if="query" class="group-title">{{ group.label }}</div>
          <div v-for="item in group.items" :id="'search-' + item.id" :key="item.id"
            role="option" :aria-selected="active?.id === item.id"
            @pointermove="highlight(item)" @mousedown.prevent @click="select(item)">
            <span class="item-label">{{ item.label }}</span>
            <span class="item-detail">{{ item.scientificName || item.nameEn }}</span>
            <span v-if="item.type !== 'Species'" class="item-type">{{ typeLabels[item.type] }}</span>
          </div>
        </div>
      </div>
      <div v-if="message" class="search-message" role="status">{{ message }}</div>
      <div v-if="results.length" class="search-keys" aria-hidden="true">↑ ↓ 选择　 ↵ 定位</div>
    </div>
  </dialog>
</template>

<style scoped>
.global-search {
  position: fixed; margin: min(15dvh, 128px) auto 0; width: min(560px, 100% - 28px);
  max-width: none; padding: 0; border: 0; border-radius: 22px; color: var(--text);
  background: var(--controls-background); box-shadow: 0 16px 64px rgb(0 0 0 / .24);
  -webkit-backdrop-filter: blur(32px) saturate(140%); backdrop-filter: blur(32px) saturate(140%);
}
.global-search[open] { animation: appear 180ms ease-out; }
.global-search::backdrop { background: rgb(0 0 0 / .28); }
.search-panel { border: 1px solid var(--tooltip-border); border-radius: inherit; overflow: hidden; }
.search-field, .history-heading, [role="option"] { display: flex; align-items: center; gap: 12px; }
.search-field { padding: 16px 20px; border-bottom: 1px solid var(--tooltip-border); }
input { min-width: 0; flex: 1; border: none; outline: none; color: var(--foreground); background: none; font: inherit; font-size: 17px; }
input::placeholder { color: var(--label); opacity: .8; }
button {
  font: inherit; font-size: 12px; padding: 4px 7px; background: var(--control-hover);
  color: var(--text); border: 0; border-radius: 6px; cursor: pointer;
}
button:hover { background: var(--control-active); }
#search-results { max-height: min(50dvh, 420px); overflow: auto; overscroll-behavior: contain; scrollbar-width: thin; }
[role="group"] { padding: 0 8px 8px; }
.group-title, .history-heading { color: var(--label); font-size: 12px; font-weight: 600; }
.group-title { padding: 14px 12px 6px; }
.history-heading { justify-content: space-between; padding: 10px 20px 6px; }
[role="option"] { padding: 11px 12px; border-radius: 12px; font-size: 15px; cursor: pointer; }
[aria-selected="true"] { background: var(--control-active); color: var(--foreground); }
.item-label, .item-detail { overflow-wrap: anywhere; }
.item-detail { margin-left: auto; text-align: right; font-size: 13px; color: var(--label); }
.item-type { font-size: 11px; flex-shrink: 0; padding: 2px 6px; background: var(--control-hover); border-radius: 5px; }
.search-message { text-align: center; padding: 18px 12px; font-size: 13px; }
.search-keys { border-top: 1px solid var(--tooltip-border); text-align: right; padding: 10px 20px; font-size: 12px; color: var(--label); }
@keyframes appear { from { opacity: 0; transform: translateY(-8px); } }
@media (prefers-reduced-motion: reduce) { .global-search[open] { animation: none; } }
@media (max-width: 500px) {
  .search-field { padding: 14px; gap: 8px; }
  input { font-size: 16px; }
  .search-keys { display: none; }
  .item-label { min-width: 4em; }
}
</style>
