import { idPath, loadAllTaxonMembers, type Graph, type Species, type TaxonMember, type TaxonRegion } from './api'
import { searchPages } from './search'

export interface GraphFilters {
  subfamilies: string[]
  genus: string
  continent: string
  country: string
  presence: 'all' | 'reported' | 'uncertain'
  statuses: string[]
  domestic: boolean[]
}

export function emptyFilters(): GraphFilters {
  return { subfamilies: [], genus: '', continent: '', country: '', presence: 'all', statuses: [], domestic: [] }
}

export function hasFilters(f: GraphFilters) {
  return !!(f.subfamilies.length || f.genus || f.continent || f.country || f.presence !== 'all' || f.statuses.length || f.domestic.length)
}

export async function loadFilterData(family: string, signal: AbortSignal) {
  const [members, regions] = await Promise.all([
    loadAllTaxonMembers(family, { include: 'reportedStatus,regionsSummary', includeDomestic: 'true' }, signal),
    searchPages<TaxonRegion>(`/taxa/${idPath(family)}/regions`, { includeDomestic: 'true', presence: 'all' }, signal),
  ])
  if (members.some(m => !m.regionsSummary)) throw new Error('缺少分布摘要')
  regions.sort((a, b) => a.region.displayName.localeCompare(b.region.displayName, 'zh-CN'))
  return { members, regions }
}

export type FilterData = Awaited<ReturnType<typeof loadFilterData>>

// The qualifier applies to the most specific selected region. Continent records
// are independent facts, so a country does not imply membership in a continent.
export async function distributionMatches(data: FilterData, regionId: string, presence: GraphFilters['presence'], signal: AbortSignal) {
  const inRegion = (id: string) => searchPages<Species>(`/regions/${idPath(id)}/species`, { presence, includeDomestic: 'true' }, signal)
  if (regionId) return new Set((await inRegion(regionId)).map(member => member.id))
  if (presence === 'all') return

  const countryCount = presence === 'reported' ? 'reportedCountryCount' : 'uncertainCountryCount'
  const ids = new Set(data.members.filter(m => m.regionsSummary![countryCount] > 0).map(m => m.id))
  // Summaries omit continent qualifiers. Only mixed groups need another lookup.
  const count = presence === 'reported' ? 'reportedSpeciesCount' : 'uncertainSpeciesCount'
  await Promise.all(data.regions.map(async item => {
    if (item.region.kind !== 'continent' || !item[count]) return
    if (item[count] === item.speciesCount) {
      for (const m of data.members) {
        if (m.regionsSummary!.continents.some(c => c.id === item.region.id)) ids.add(m.id)
      }
    } else {
      for (const member of await inRegion(item.region.id)) ids.add(member.id)
    }
  }))
  return ids
}

export function matchingSpecies(members: TaxonMember[], f: GraphFilters, distribution?: Set<string>) {
  return new Set(members.filter(m =>
    (!f.subfamilies.length || (m.subfamily && f.subfamilies.includes(m.subfamily.id))) &&
    (!f.genus || m.genus?.id === f.genus) &&
    (!f.continent || m.regionsSummary!.continents.some(c => c.id === f.continent)) &&
    (!distribution || distribution.has(m.id)) &&
    (!f.statuses.length || f.statuses.includes(m.reportedStatus?.code || 'missing')) &&
    (!f.domestic.length || (m.isDomestic != null && f.domestic.includes(m.isDomestic)))
  ).map(m => m.id))
}

// Follow only outgoing edges so a shared genus, status or region never brings
// unrelated species back into the highlighted set.
export function relatedNodes(graph: Graph, matches: Set<string>) {
  const targets = new Map<string, string[]>()
  for (const { source, target } of graph.edges) {
    if (!targets.has(source)) targets.set(source, [])
    targets.get(source)!.push(target)
  }
  const ids = new Set(graph.nodes.filter(n => n.type === 'Species' && matches.has(n.id)).map(n => n.id))
  for (const id of ids) {
    for (const target of targets.get(id) ?? []) ids.add(target)
  }
  return ids
}
