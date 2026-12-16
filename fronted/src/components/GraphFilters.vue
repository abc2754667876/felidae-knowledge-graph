<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, toRaw, watch } from 'vue'
import filterIcon from '../assets/icons/line.3.horizontal.decrease.svg'
import { statusLabels, type Graph } from '../lib/api'
import { distributionMatches, emptyFilters, hasFilters, loadFilterData, matchingSpecies, type FilterData } from '../lib/graphFilters'
import { useMenuDismiss } from '../lib/useMenuDismiss'
import LoadingSpinner from './LoadingSpinner.vue'

const props = defineProps<{ taxonomy: Graph; graph: Graph }>()
const open = defineModel<boolean>('open', { required: true })
const matches = defineModel<Set<string>>('matches')
const root = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const panel = ref<HTMLFormElement>()
useMenuDismiss(root, open)

const applied = shallowRef(emptyFilters())
const draft = ref(emptyFilters())
const data = shallowRef<FilterData>()
const distribution = shallowRef<{ region: string; presence: string; ids?: Set<string> }>()
const failed = ref(false)
const loading = ref(false)
const retry = ref(0)
const family = computed(() => props.taxonomy.nodes.find(n => n.type === 'Family')?.id)
const subfamilies = computed(() => props.taxonomy.nodes.filter(n => n.type === 'Subfamily'))
const genera = computed(() => {
  const selected = draft.value.subfamilies
  const children = props.taxonomy.edges.filter(e => selected.includes(e.target)).map(e => e.source)
  return props.taxonomy.nodes.filter(n => n.type === 'Genus' && (!selected.length || children.includes(n.id)))
})
watch(genera, options => {
  if (!options.some(n => n.id === draft.value.genus)) draft.value.genus = ''
})
const continents = computed(() => data.value?.regions.filter(r => r.region.kind === 'continent'))
const countries = computed(() => data.value?.regions.filter(r => r.region.kind === 'country'))
const statuses = computed(() => {
  const codes = new Set(data.value?.members.map(m => m.reportedStatus?.code || 'missing'))
  return [...Object.keys(statusLabels), 'missing'].filter(code => codes.has(code) || ['CR', 'EN', 'VU'].includes(code))
})
// All continent memberships are already in the catalog.
const regionId = computed(() => draft.value.country || (draft.value.presence === 'all' ? '' : draft.value.continent))
watch([open, family, regionId, () => draft.value.presence, retry], async ([visible, id, region, presence], _, onCleanup) => {
  if (!visible || !id) return
  failed.value = false
  if (distribution.value?.region === region && distribution.value.presence === presence) {
    loading.value = false
    return
  }
  const controller = new AbortController()
  const { signal } = controller
  onCleanup(() => controller.abort())
  loading.value = true
  try {
    const catalog = data.value ?? await loadFilterData(id, signal)
    if (signal.aborted) return
    data.value = catalog
    const ids = await distributionMatches(catalog, region, presence, signal)
    if (!signal.aborted) distribution.value = { region, presence, ids }
  } catch {
    if (!signal.aborted) failed.value = true
  } finally {
    if (!signal.aborted) loading.value = false
  }
})

const preview = computed(() => matchingSpecies(data.value?.members ?? [], draft.value, distribution.value?.ids))
function count(ids: Set<string>) {
  return props.graph.nodes.filter(n => n.type === 'Species' && ids.has(n.id)).length
}
const previewCount = computed(() => count(preview.value))
const appliedCount = computed(() => matches.value && count(matches.value))
function close() {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}
async function toggle() {
  if (open.value) return close()
  draft.value = structuredClone(applied.value)
  open.value = true
  await nextTick()
  panel.value?.focus({ preventScroll: true })
}
function apply(reset = false) {
  if (!reset && (loading.value || failed.value || !data.value)) return
  const active = !reset && hasFilters(draft.value)
  applied.value = active ? toRaw(draft.value) : emptyFilters()
  matches.value = active ? preview.value : undefined
  close()
}
</script>

<template>
  <div ref="root" class="filter-menu" @keydown.esc.stop.prevent="close">
    <button ref="trigger" type="button" class="graph-control filter-trigger" aria-label="图谱条件筛选"
      aria-haspopup="dialog" :aria-expanded="open" aria-controls="graph-filters"
      :title="matches ? `图谱条件筛选 · 当前图谱匹配 ${appliedCount} 种` : '图谱条件筛选'" @click="toggle">
      <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(filterIcon)})` }" />
      <span v-if="matches" class="path-count" aria-hidden="true">{{ appliedCount }}</span>
    </button>
    <Transition name="dropdown">
      <form v-if="open" id="graph-filters" ref="panel" role="dialog" aria-label="图谱条件筛选" tabindex="-1"
        class="titlebar-menu" @submit.prevent="apply()">
        <div class="filter-fields">
          <fieldset>
            <legend>分类</legend>
            <div class="choices">
              <label v-for="node in subfamilies" :key="node.id">
                <input type="checkbox" v-model="draft.subfamilies" :value="node.id" />{{ node.label }}
              </label>
            </div>
            <select v-model="draft.genus" aria-label="属">
              <option value="">全部属</option>
              <option v-for="node in genera" :key="node.id" :value="node.id">{{ node.label }}</option>
            </select>
          </fieldset>
          <fieldset>
            <legend>分布地区</legend>
            <div class="regions">
              <select v-model="draft.continent" aria-label="大洲">
                <option value="">全部大洲</option>
                <option v-for="{ region } in continents" :key="region.id" :value="region.id">{{ region.displayName }}</option>
              </select>
              <select v-model="draft.country" aria-label="国家或地区">
                <option value="">全部国家或地区</option>
                <option v-for="{ region } in countries" :key="region.id" :value="region.id">{{ region.displayName }}</option>
              </select>
            </div>
            <select v-model="draft.presence" aria-label="分布记录">
              <option value="all">全部分布记录</option>
              <option value="reported">报告分布</option>
              <option value="uncertain">不确定分布</option>
            </select>
          </fieldset>
          <fieldset>
            <legend>保护状态</legend>
            <div class="choices">
              <label v-for="code in statuses" :key="code">
                <input type="checkbox" v-model="draft.statuses" :value="code" />
                {{ code === 'missing' ? '暂无记录' : statusLabels[code] + ' ' + code }}
              </label>
            </div>
          </fieldset>
          <fieldset>
            <legend>物种类别</legend>
            <div class="choices">
              <label><input type="checkbox" v-model="draft.domestic" :value="false" />野生物种</label>
              <label><input type="checkbox" v-model="draft.domestic" :value="true" />家养物种</label>
            </div>
          </fieldset>
        </div>
        <footer>
          <span v-if="failed" role="alert">加载失败 <button type="button" @click="retry++">重试</button></span>
          <LoadingSpinner v-else-if="loading || !data" />
          <span v-else role="status">{{ previewCount ? `匹配 ${previewCount} 种` : '无匹配物种' }}</span>
          <button type="button" @click="apply(true)">重置</button>
          <button type="submit" :disabled="failed || loading || !data">应用筛选</button>
        </footer>
      </form>
    </Transition>
  </div>
</template>

<style scoped>
.filter-trigger .graph-control-icon { width: 21px; height: 21px; }
.filter-trigger .path-count { position: absolute; top: -6px; right: -1px; min-width: 17px; height: 17px; font-size: 10px; }
#graph-filters {
  width: min(332px, 100vw - 32px); display: flex; flex-direction: column; outline: none;
  font-size: 14px; overflow: hidden;
}
.filter-fields { overflow-y: auto; overscroll-behavior: contain; padding: 16px 18px 12px; }
fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
fieldset + fieldset { margin-top: 16px; }
legend { font-weight: 600; padding: 0; margin-bottom: 6px; }
.choices, .regions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 2px 8px; }
.regions { grid-template-columns: minmax(0, 1fr) minmax(136px, 1fr); }
label { display: flex; align-items: center; gap: 8px; min-height: 32px; cursor: pointer; }
input {
  appearance: none; width: 16px; height: 16px; margin: 0; border-radius: 5px; cursor: pointer;
  border: 1px solid var(--edge-text); display: grid; place-items: center;
}
input:checked { background: var(--foreground); border-color: var(--foreground); }
input:checked::after {
  content: ''; width: 4px; height: 8px; transform: translateY(-1px) rotate(45deg);
  border: solid var(--background); border-width: 0 1.6px 1.6px 0;
}
select, footer button {
  color: inherit; font: inherit; border: 0; background: var(--control-hover);
  padding: 0 10px; height: 34px; border-radius: 10px; cursor: pointer;
}
select {
  appearance: none; width: 100%; text-overflow: ellipsis; padding-right: 26px;
  background-image: linear-gradient(45deg, transparent 42%, currentColor 44% 60%, transparent 62%),
    linear-gradient(-45deg, transparent 42%, currentColor 44% 60%, transparent 62%);
  background-size: 5px 5px; background-repeat: no-repeat; background-position: right 15px center, right 10px center;
}
fieldset > select { margin-top: 6px; }
option { background: var(--background); color: var(--foreground); }
footer { display: flex; align-items: center; gap: 6px; border-top: 1px solid var(--tooltip-border); padding: 12px 14px; }
footer button { white-space: nowrap; background: transparent; }
footer [role="alert"] button { padding: 0 4px; text-decoration: underline; }
footer span { margin-right: auto; font-size: 13px; }
footer .loading-spinner { margin-left: 6px; width: 18px; height: 18px; }
footer button:hover, select:hover, label:hover input:not(:checked) { background-color: var(--control-active); }
footer button[type="submit"] { background: var(--foreground); color: var(--background); font-weight: 600; padding-inline: 14px; border-radius: 18px; }
footer button:disabled { opacity: .5; cursor: wait; }
:is(input, select, button):focus-visible { outline: 2px solid var(--foreground); outline-offset: 2px; }
</style>
