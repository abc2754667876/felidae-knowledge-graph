import { api, idPath, type Distribution, type TaxonRegion, type TaxonMember, type Region, type Page } from './api'

export interface CountryFeature {
  type: 'Feature'
  properties: { code: string; name: string; lat: number; lng: number }
  geometry: { type: 'Polygon' | 'MultiPolygon'; coordinates: number[][][] | number[][][][] }
}
export interface GlobeDistribution {
  region: Region
  reported: number
  uncertain: number
}
export interface DistributionCountry extends CountryFeature {
  distribution?: GlobeDistribution
}

export function taxonDistribution(item: TaxonRegion): GlobeDistribution {
  return { region: item.region, reported: item.reportedSpeciesCount, uncertain: item.uncertainSpeciesCount }
}

// Fetch every page independently of how many chips are expanded in the sidebar.
export async function loadGlobeDistribution(entityId: string, species: boolean, signal: AbortSignal) {
  const items: GlobeDistribution[] = []
  for (let page = 1; ; page++) {
    const data = await api<Page<Distribution | TaxonRegion>>(
      `/${species ? 'species' : 'taxa'}/${idPath(entityId)}/regions?page=${page}&pageSize=100`, signal)
    for (const item of data.items) {
      if ('region' in item) items.push(taxonDistribution(item))
      else items.push({ region: item, reported: item.presenceQualifier === 'reported' ? 1 : 0, uncertain: item.presenceQualifier === 'uncertain' ? 1 : 0 })
    }
    if (items.length >= data.page.total) break
    if (!data.items.length) throw new Error('分布分页数据不完整，请重试。')
  }
  // A region may have both qualifiers. Preserve both instead of overwriting one.
  const regions = new Map<string, GlobeDistribution>()
  for (const item of items) {
    const previous = regions.get(item.region.id)
    if (previous) {
      previous.reported = Math.max(previous.reported, item.reported)
      previous.uncertain = Math.max(previous.uncertain, item.uncertain)
    } else regions.set(item.region.id, { ...item })
  }
  return [...regions.values()]
}

export function joinDistributionCountries(features: CountryFeature[], distributions: GlobeDistribution[]) {
  const byCode = new Map(distributions.filter(item => item.region.kind === 'country').map(item => [
    (item.region.iso2 || item.region.id.split(':').at(-1) || '').toUpperCase(), item,
  ]))
  const countries: DistributionCountry[] = features.map(feature => ({ ...feature, distribution: byCode.get(feature.properties.code) }))
  const mapped = new Set(countries.filter(item => item.distribution).map(item => item.distribution!.region.id))
  return { countries, unmapped: distributions.filter(item => item.region.kind === 'country' && !mapped.has(item.region.id)) }
}

export async function loadRegionSpecies(taxonId: string, regionId: string, presence: Distribution['presenceQualifier'], signal: AbortSignal) {
  const names: string[] = []
  const path = `/taxa/${idPath(taxonId)}/species?regionId=${idPath(regionId)}&presence=${presence}`
  for (let page = 1; ; page++) {
    const data = await api<Page<TaxonMember>>(`${path}&page=${page}&pageSize=100`, signal)
    if (!data.items.length) throw new Error('地区物种名单不完整')
    names.push(...data.items.map(item => item.displayName || item.scientificName))
    if (names.length >= data.page.total) return names.join('、')
  }
}
