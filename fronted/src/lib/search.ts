import { api, idPath, type GraphEdge, type GraphNode, type Page, type Region, type Species } from './api'

export interface SearchItem extends GraphNode {
  iso2?: string | null
}

export function isRegion(item: SearchItem) {
  return item.type === 'Country' || item.type === 'Continent'
}

export function searchGroups(nodes: GraphNode[], query: string, speciesIds: Set<string>, regions: Region[]) {
  const term = query.toLowerCase()
  const groups = new Map<string, SearchItem[]>()
  const scores = new Map<string, number>()
  function add(item: SearchItem, remoteMatch: boolean) {
    let score = remoteMatch ? 3 : Infinity
    for (const name of [item.label, item.nameZh, item.nameEn, item.scientificName, item.iso2]) {
      const value = name?.toLowerCase()
      if (value?.includes(term)) score = Math.min(score, value === term ? 0 : value.startsWith(term) ? 1 : 2)
    }
    if (!Number.isFinite(score)) return
    scores.set(item.id, score)
    const group = isRegion(item) ? '地区' : item.type === 'Species' ? '物种' : '分类'
    if (!groups.has(group)) groups.set(group, [])
    groups.get(group)!.push(item)
  }
  // Only offer species the current graph can locate, including alias-only matches.
  for (const node of nodes) add(node, speciesIds.has(node.id))
  for (const region of regions) add({
    id: region.id, type: region.kind === 'country' ? 'Country' : 'Continent',
    label: region.displayName, nameEn: region.nameEn, iso2: region.iso2,
  }, true)
  const compare = (a: SearchItem, b: SearchItem) => scores.get(a.id)! - scores.get(b.id)!
  return Array.from(groups, ([label, items]) => ({ label, items: items.sort(compare) }))
    .sort((a, b) => compare(a.items[0]!, b.items[0]!))
}

export async function searchPages<T>(path: string, params: Record<string, string>, signal: AbortSignal) {
  const items: T[] = []
  for (let page = 1; ; page++) {
    const query = new URLSearchParams({ ...params, page: String(page), pageSize: '100' })
    const data = await api<Page<T>>(`${path}?${query}`, signal)
    items.push(...data.items)
    if (items.length >= data.page.total) return items
    if (!data.items.length) throw new Error('搜索结果不完整')
  }
}

export async function loadRegionEdges(id: string, nodes: GraphNode[], signal: AbortSignal) {
  const species = new Set(nodes.filter(n => n.type === 'Species').map(n => n.id))
  // The combined list omits the qualifier, so fetch the two kinds separately.
  const groups = await Promise.all((['reported', 'uncertain'] as const).map(async presence => {
    const members = await searchPages<Species>(`/regions/${idPath(id)}/species`, { presence, includeDomestic: 'true' }, signal)
    return members.filter(m => species.has(m.id)).map((member): GraphEdge => ({
      source: member.id, target: id, type: 'REPORTED_IN', presenceQualifier: presence,
    }))
  }))
  return groups.flat()
}

const historyKey = 'felidae-recent-searches'
export function readHistory(): SearchItem[] {
  try {
    const saved = JSON.parse(localStorage.getItem(historyKey) ?? '[]')
    return saved.filter((item: SearchItem) => typeof item?.id === 'string' && typeof item.label === 'string').slice(0, 8)
  } catch { return [] }
}
export function saveHistory(items: SearchItem[]) {
  try {
    localStorage.setItem(historyKey, JSON.stringify(items))
  } catch { /* Search stays available when storage is disabled. */ }
}
