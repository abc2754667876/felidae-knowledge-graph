import type { InjectionKey } from 'vue'
import { api, idPath, loadAllTaxonMembers, type Distribution, type TaxonRegion, type Region, type Page } from './api'

export interface GlobeSubject {
  entityId: string
  label: string
  species?: boolean
  overview?: boolean
}
export const openGlobeKey: InjectionKey<(subject: GlobeSubject) => void> = Symbol('openGlobe')

// Only reported records contribute to the scale. Uncertain records have a separate outline.
export const reportScale = [
  { max: 2, label: '1–2', color: '#bcf6cd' },
  { max: 5, label: '3–5', color: '#43d9a1' },
  { max: 9, label: '6–9', color: '#009883' },
  { max: Infinity, label: '10+', color: '#005f78' },
]
export function distributionColor(reported: number) {
  const grade = reported > 0 && reportScale.find(entry => reported <= entry.max)
  return grade ? grade.color + 'c4' : '#ffba567a'
}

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
  const members = await loadAllTaxonMembers(taxonId, { regionId, presence }, signal)
  if (!members.length) throw new Error('地区物种名单不完整')
  return members.map(item => item.displayName || item.scientificName).join('、')
}

// Each input has already been deduplicated by loadGlobeDistribution.
export function compareDistributions(columns: { label: string; regions: GlobeDistribution[] }[]) {
  const legend = columns.map(({ label }, index) => ({
    label, color: `hsl(${(168 + index * 137.5) % 360}, 82%, 65%)`,
  }))
  const shared = { label: '共同分布', color: '#ffcf62' }
  const partial = { label: '部分物种共同报告', color: '#c6a1ff' }
  const byRegion = new Map<string, { region: Region; names: string[]; color: string }>()
  for (const [index, column] of columns.entries()) {
    for (const { region, reported } of column.regions) {
      if (!reported) continue
      const entry = byRegion.get(region.id) ?? { region, names: [], color: legend[index]!.color }
      entry.names.push(column.label)
      if (entry.names.length === columns.length) entry.color = shared.color
      else if (entry.names.length > 1) entry.color = partial.color
      byRegion.set(region.id, entry)
    }
  }
  if (columns.length > 2) legend.push(partial)
  legend.push(shared)
  const items = Array.from(byRegion.values(), ({ region, names }) => ({ region, reported: names.length, uncertain: 0 }))
  return { items, legend, byRegion }
}

export type DistributionComparison = ReturnType<typeof compareDistributions>
