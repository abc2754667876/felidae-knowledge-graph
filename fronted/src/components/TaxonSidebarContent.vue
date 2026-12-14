<script setup lang="ts">
import { computed, onBeforeUnmount, reactive, ref, shallowRef, useId, watch } from 'vue'
import LoadingSpinner from './LoadingSpinner.vue'
import { api, idPath, loadAllTaxonMembers, statusLabels, typeLabels, type NodeType, type TaxonDetail, type TaxonStatistics, type TaxonMember, type TaxonRegion, type Page } from '../lib/api'
import SidebarDisclosure from './SidebarDisclosure.vue'
import SpeciesTooltip from './SpeciesTooltip.vue'
import DistributionTooltip from './DistributionTooltip.vue'
import { taxonDistribution, type GlobeDistribution } from '../lib/distributionGlobe'
import DistributionGlobeButton from './DistributionGlobeButton.vue'
import forwardIcon from '../assets/icons/chevron.forward.svg'
const props = defineProps<{ taxonId: string; nodeType: NodeType }>()
const emit = defineEmits<{ title: [title: string]; toggle: []; 'member-select': [member: { id: string; label: string }] }>()
function resource<T>() { return reactive<{ data: T | undefined; loading: boolean; error: string }>({ data: undefined, loading: false, error: '' }) }
const detail = resource<TaxonDetail>(), stats = resource<TaxonStatistics>()
const members = resource<Page<TaxonMember>>(), regions = resource<Page<TaxonRegion>>()
const membersOpen = ref(props.nodeType === 'Genus'), regionsOpen = ref(false)
const tooltipId = useId()
const tip = shallowRef<{ anchor: HTMLElement; distribution?: GlobeDistribution; status?: string | null }>()
function showTip(event: Event, item: TaxonRegion | string | null) {
  const anchor = event.currentTarget as HTMLElement
  if (tip.value?.anchor === anchor) return
  tip.value = item !== null && typeof item === 'object'
    ? { anchor, distribution: taxonDistribution(item) }
    : { anchor, status: item }
}
function hideTip(event: Event) {
  if (tip.value?.anchor !== event.currentTarget) return
  tip.value = undefined
  event.stopPropagation()
}
const controller = new AbortController()
onBeforeUnmount(() => controller.abort())
const path = `/taxa/${idPath(props.taxonId)}`
async function request<T>(state: { data: T | undefined; loading: boolean; error: string }, url: string, append = false) {
  if (state.loading) return
  state.loading = true; state.error = ''
  try {
    const data = await api<T>(url, controller.signal)
    if (controller.signal.aborted) return
    if (append && state.data) {
      const previous = state.data as unknown as Page<unknown>, next = data as unknown as Page<unknown>
      state.data = { ...next, items: [...previous.items, ...next.items] } as T
    } else state.data = data
  } catch (error) {
    if (!controller.signal.aborted) state.error = error instanceof Error ? error.message : '加载失败，请重试。'
  } finally { if (!controller.signal.aborted) state.loading = false }
}
async function loadDetail() {
  await request(detail, path)
  if (detail.data) emit('title', detail.data.displayName)
}
const loadStats = () => request(stats, `${path}/stats`)
function loadMembers(more = false) {
  const page = more ? (members.data?.page.number ?? 0) + 1 : 1
  return request(members, `${path}/species?include=reportedStatus,regionsSummary&page=${page}&pageSize=20`, more)
}
function loadRegions(more = false) {
  const page = more ? (regions.data?.page.number ?? 0) + 1 : 1
  return request(regions, `${path}/regions?page=${page}&pageSize=100`, more)
}
function toggleMembers() {
  membersOpen.value = !membersOpen.value; emit('toggle')
  if (membersOpen.value && !members.data) void loadMembers()
}
function toggleRegions() {
  tip.value = undefined
  regionsOpen.value = !regionsOpen.value; emit('toggle')
  if (regionsOpen.value && !regions.data) void loadRegions()
}
const taxonomyPath = computed(() => detail.data ? [...detail.data.taxonomyPath, detail.data] : [])
const statusCounts = computed(() => stats.data?.reportedStatusCounts.filter(item => item.speciesCount > 0) ?? [])
// A null status means the source has no record. NE and DD are explicit codes.
const statusMembers = resource<TaxonMember[]>()
async function loadStatusMembers() {
  if (statusMembers.loading || statusMembers.data) return
  statusMembers.loading = true
  try {
    statusMembers.data = await loadAllTaxonMembers(props.taxonId, { include: 'reportedStatus' }, controller.signal)
  } catch {
    if (!controller.signal.aborted) statusMembers.error = '名单加载失败'
  } finally { statusMembers.loading = false }
}
watch(() => tip.value?.status, (code, _, onCleanup) => {
  if (code === undefined || statusMembers.data || statusMembers.loading) return
  statusMembers.error = ''
  if (members.data && members.data.items.length === members.data.page.total) {
    statusMembers.data = members.data.items
    return
  }
  const timer = window.setTimeout(loadStatusMembers, 120)
  onCleanup(() => clearTimeout(timer))
})
const statusNames = computed(() => statusMembers.data
  ?.filter(member => (member.reportedStatus?.code ?? null) === tip.value?.status)
  .map(member => member.displayName || member.scientificName).join('、'))
const memberGroups = computed(() => {
  const groups = new Map<string, { id: string; name: string; items: TaxonMember[] }>()
  for (const member of members.data?.items ?? []) {
    const id = member.genus?.id ?? 'unknown'
    if (!groups.has(id)) groups.set(id, { id, name: member.genus?.displayName ?? '属信息未记录', items: [] })
    groups.get(id)!.items.push(member)
  }
  return [...groups.values()]
})
void loadDetail()
void loadStats()
if (props.nodeType === 'Genus') void loadMembers()
</script>
<template>
  <section aria-label="基本信息" :aria-busy="detail.loading">
    <LoadingSpinner v-if="detail.loading" />
    <p v-if="detail.error" class="sidebar-error" role="alert">{{ detail.error }} <button type="button" @click="loadDetail">重试资料</button></p>
    <template v-if="detail.data">
      <h2>分类信息</h2>
      <p class="taxonomy-path">{{ taxonomyPath.map(taxon => taxon.displayName).join(' › ') }}</p>
      <dl class="species-facts">
        <dt>中文名</dt><dd>{{ detail.data.nameZh || '暂无记录' }}</dd>
        <dt>学名</dt><dd class="species-latin">{{ detail.data.scientificName || '暂无记录' }}</dd>
        <dt>英文名</dt><dd>{{ detail.data.nameEn || '暂无记录' }}</dd>
        <dt>分类等级</dt><dd>{{ typeLabels[nodeType] }}</dd>
        <template v-for="ancestor in detail.data.taxonomyPath" :key="ancestor.id">
          <dt>{{ ancestor.rank === 'family' ? '所属科' : ancestor.rank === 'subfamily' ? '所属亚科' : '所属分类' }}</dt><dd>{{ ancestor.displayName }}</dd>
        </template>
        <dt>分类版本</dt><dd>{{ detail.data.taxonomyVersion }}</dd>
      </dl>
      <template v-if="nodeType !== 'Genus'">
        <h3>下属分类</h3>
        <dl class="species-facts"><template v-for="child in detail.data.children" :key="child.id"><dt>{{ child.displayName }}</dt><dd><span class="species-latin">{{ child.scientificName }}</span> · {{ child.speciesCount }} 种</dd></template></dl>
        <p v-if="!detail.data.children.length" class="sidebar-muted">暂无下属分类记录</p>
      </template>
    </template>
  </section>
  <section aria-label="分类统计" :aria-busy="stats.loading">
    <h2>分类统计</h2>
    <LoadingSpinner v-if="stats.loading" />
    <p v-if="stats.error" class="sidebar-error" role="alert">{{ stats.error }} <button type="button" @click="loadStats">重试统计</button></p>
    <dl v-if="stats.data" class="species-facts">
      <template v-if="nodeType === 'Family'"><dt>亚科数</dt><dd>{{ stats.data.counts.subfamilies }}</dd></template>
      <template v-if="nodeType !== 'Genus'"><dt>属数</dt><dd>{{ stats.data.counts.genera }}</dd></template>
      <dt>物种数</dt><dd>{{ stats.data.counts.species }}</dd>
      <dt>野生物种</dt><dd>{{ stats.data.counts.wildSpecies }}</dd>
      <dt>家养物种</dt><dd>{{ stats.data.counts.domesticSpecies }}</dd>
      <template v-if="stats.data.counts.unknownDomesticSpecies"><dt>类别未记录</dt><dd>{{ stats.data.counts.unknownDomesticSpecies }}</dd></template>
    </dl>
    <template v-if="stats.data">
      <h3>转引保护状态统计</h3>
      <div class="region-list">
        <span v-for="status in statusCounts" :key="status.code" class="region-chip" tabindex="0"
          :aria-describedby="tip?.status === status.code ? tooltipId : undefined"
          @mouseenter="showTip($event, status.code)" @mouseleave="hideTip"
          @focus="showTip($event, status.code)" @blur="hideTip" @keydown.esc="hideTip">{{ status.code }} {{ statusLabels[status.code] || status.code }} · {{ status.speciesCount }} 种</span>
      </div>
      <p class="sidebar-muted">
        <span v-if="stats.data.missingReportedStatusCount" class="missing-status" tabindex="0"
          :aria-describedby="tip?.status === null ? tooltipId : undefined"
          @mouseenter="showTip($event, null)" @mouseleave="hideTip"
          @focus="showTip($event, null)" @blur="hideTip" @keydown.esc="hideTip">未记录转引状态：{{ stats.data.missingReportedStatusCount }} 种</span>
        <span v-else>未记录转引状态：0 种</span>
      </p>
    </template>
  </section>
  <section aria-label="物种名录">
    <SidebarDisclosure id="taxon-members" :title="`物种名录${members.data ? `（${members.data.page.total}）` : ''}`" :open="membersOpen" :loading="members.loading" @toggle="toggleMembers">
      <div v-for="group in memberGroups" :key="group.id">
        <h3 v-if="nodeType !== 'Genus'">{{ group.name }}</h3>
        <button v-for="member in group.items" :key="member.id" type="button" class="evidence-card taxon-member" :data-member-id="member.id" :aria-label="`查看${member.displayName}的物种详情`" @click="emit('member-select', { id: member.id, label: member.displayName })">
          <span class="taxon-member-heading"><strong>{{ member.displayName }}</strong><span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(forwardIcon)})` }" /></span><span class="species-latin taxon-member-scientific">{{ member.scientificName }}</span>
          <p>{{ member.isDomestic == null ? '类别未记录' : member.isDomestic ? '家养物种' : '野生物种' }}<span v-if="member.isExtinct"> · 已灭绝</span><span v-if="member.taxonomyFlagged"> · 分类待核</span></p>
          <p>转引保护状态：{{ member.reportedStatus ? `${member.reportedStatus.code || ''} ${statusLabels[member.reportedStatus.code || ''] || member.reportedStatus.rawValue || ''}` : '暂无记录' }}</p>
          <template v-if="member.regionsSummary">
            <p>{{ member.regionsSummary.continents.map(region => region.displayName).join('、') || '暂无大洲记录' }}</p>
            <p>报告分布 {{ member.regionsSummary.reportedCountryCount }} 国 · 不确定分布 {{ member.regionsSummary.uncertainCountryCount }} 国</p>
          </template>
          <p v-else class="sidebar-muted">暂无分布摘要</p>
        </button>
      </div>
      <LoadingSpinner v-if="members.loading" />
      <p v-if="members.error" class="sidebar-error" role="alert">{{ members.error }} <button type="button" @click="loadMembers(!!members.data)">重试名录</button></p>
      <p v-if="members.data && !members.data.items.length" class="sidebar-muted">暂无物种记录</p>
      <button v-if="members.data && members.data.items.length < members.data.page.total && !members.error && !members.loading" class="sidebar-text-button" type="button" @click="loadMembers(true)">加载更多物种</button>
    </SidebarDisclosure>
  </section>
  <section aria-label="分布汇总">
    <SidebarDisclosure id="taxon-regions" :title="`分布汇总${regions.data ? `（${regions.data.page.total}）` : ''}`" :open="regionsOpen" :loading="regions.loading" @toggle="toggleRegions">
      <template #actions><DistributionGlobeButton :entity-id="taxonId" :label="detail.data?.displayName || '当前分类'" @toggle="emit('toggle')" /></template>
      <div class="region-list">
        <span v-for="item in regions.data?.items" :key="item.region.id" class="region-chip" tabindex="0"
          :aria-describedby="tip?.distribution?.region.id === item.region.id ? tooltipId : undefined"
          @mouseenter="showTip($event, item)" @mouseleave="hideTip"
          @focus="showTip($event, item)" @blur="hideTip" @keydown.esc="hideTip">{{ item.region.displayName }}（{{ item.speciesCount }}种）</span>
      </div>
      <LoadingSpinner v-if="regions.loading" />
      <p v-if="regions.error" class="sidebar-error" role="alert">{{ regions.error }} <button type="button" @click="loadRegions(!!regions.data)">重试分布</button></p>
      <p v-if="regions.data && !regions.data.items.length" class="sidebar-muted">暂无分布记录</p>
      <button v-if="regions.data && regions.data.items.length < regions.data.page.total && !regions.error && !regions.loading" class="sidebar-text-button" type="button" @click="loadRegions(true)">加载更多分布</button>
    </SidebarDisclosure>
  </section>
  <Teleport to="body">
    <DistributionTooltip :id="tooltipId" :anchor="tip?.anchor" :distribution="tip?.distribution" :taxon-id="taxonId" />
    <SpeciesTooltip v-if="tip?.status !== undefined" :id="tooltipId" :anchor="tip.anchor">
      <strong>{{ tip.status === null ? '未记录转引状态' : `${tip.status} ${statusLabels[tip.status] || ''}` }}</strong>
      <span v-if="statusMembers.error">{{ statusMembers.error }}</span>
      <span v-else-if="statusMembers.data">{{ statusNames || '暂无物种记录' }}</span>
      <LoadingSpinner v-else />
    </SpeciesTooltip>
  </Teleport>
</template>
