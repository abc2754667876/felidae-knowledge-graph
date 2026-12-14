import { api, idPath, type Distribution, type TaxonRegion, type Region, type Page } from './api'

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

// Fetch every page independently of how many chips are expanded in the sidebar.
export async function loadGlobeDistribution(entityId: string, species: boolean, signal: AbortSignal) {
  const items: GlobeDistribution[] = []
  for (let page = 1; ; page++) {
    const data = await api<Page<Distribution | TaxonRegion>>(
      `/${species ? 'species' : 'taxa'}/${idPath(entityId)}/regions?page=${page}&pageSize=100`, signal)
    for (const item of data.items) {
      if ('region' in item) items.push({ region: item.region, reported: item.reportedSpeciesCount, uncertain: item.uncertainSpeciesCount })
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

export function countryTooltip(country: DistributionCountry, species: boolean) {
  const element = document.createElement('div')
  element.className = 'distribution-globe-tooltip'
  const title = document.createElement('strong')
  const { distribution } = country
  title.textContent = distribution?.region.displayName || country.properties.name
  element.append(title)
  if (species) {
    element.classList.add('distribution-globe-tooltip--species')
    if (distribution?.uncertain && !distribution.reported) title.textContent += '（不确定）'
    return element
  }
  const detail = document.createElement('div')
  detail.textContent = distribution
    ? `报告分布 ${distribution.reported} 种 · 不确定分布 ${distribution.uncertain} 种`
    : '暂无公开分布记录'
  const note = document.createElement('small')
  note.textContent = '国家／地区级记录，不代表境内完整栖息范围'
  element.append(detail, note)
  return element
}
