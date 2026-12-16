export type Rank = 'family' | 'subfamily' | 'genus' | 'species'
export type NodeType =
  'Family' | 'Subfamily' | 'Genus' | 'Species' | 'Country' | 'Continent'
  | 'ConservationStatus' | 'Statement' | 'SourceRecord' | 'DatasetRelease' | 'Source'
export interface Taxon {
  id: string
  rank: Rank
  displayName: string
  scientificName: string
  nameEn: string | null
  nameZh: string | null
}
export interface TaxonomyNode extends Taxon {
  children: TaxonomyNode[]
}
export interface Page<T> {
  items: T[]
  page: { number: number; size: number; total: number }
}
export interface Species extends Taxon {
  isDomestic: boolean | null
  isExtinct: boolean | null
}
export interface SpeciesDetail extends Species {
  aliases: string[]
  taxonomyNotes: string | null
  subspeciesRaw: string | null
  taxonomyFlagged: boolean | null
  typeLocalityPoint: { longitude: number; latitude: number } | null
  authority: string | null
  authorityYear: string | null
  typeLocality: string | null
  taxonomyPath: Taxon[]
  taxonomyVersion: string
}
export interface TaxonDetail extends Taxon {
  parent: Taxon | null
  children: (Taxon & { speciesCount: number })[]
  taxonomyPath: Taxon[]
  taxonomyVersion: string
}
export interface TaxonStatistics {
  taxonId: string
  taxonomyVersion: string
  counts: { subfamilies: number; genera: number; species: number; wildSpecies: number; domesticSpecies: number; unknownDomesticSpecies: number }
  speciesByChild: (Taxon & { speciesCount: number })[]
  reportedStatusCounts: { code: string; speciesCount: number }[]
  missingReportedStatusCount: number
}
export interface TaxonMember extends Species {
  taxonomyFlagged: boolean | null
  genus: Taxon | null
  subfamily: Taxon | null
  reportedStatus: Omit<ReportedStatus, 'evidence'> | null
  regionsSummary?: { continents: Region[]; reportedCountryCount: number; uncertainCountryCount: number; countryCount: number }
}
export interface TaxonRegion {
  region: Region
  reportedSpeciesCount: number
  uncertainSpeciesCount: number
  speciesCount: number
}
export const statusLabels: Record<string, string> = { EX: '灭绝', EW: '野外灭绝', CR: '极危', EN: '濒危', VU: '易危', NT: '近危', LC: '无危', DD: '数据缺乏', NE: '未评估' }
export interface Region {
  id: string
  kind: 'country' | 'continent'
  displayName: string
  nameEn: string | null
  iso2: string | null
}
export interface GraphNode {
  id: string
  type: NodeType
  label: string
  scientificName?: string
  nameEn?: string | null
  nameZh?: string | null
}
export interface GraphEdge {
  source: string
  target: string
  type: 'CHILD_OF' | 'REPORTED_IN' | 'REPORTED_STATUS' | 'SUBJECT' | 'SUPPORTED_BY' | 'IN_RELEASE' | 'FROM_SOURCE'
  presenceQualifier?: 'reported' | 'uncertain'
}
export interface Graph {
  nodes: GraphNode[]
  edges: GraphEdge[]
  centerId?: string
  truncated?: boolean
}
export interface SourceEvidence {
  statementId: string
  sourceRecordId: string
  releaseId: string
  sourceId: string
  sourceName: string | null
  sourceUrl: string | null
  citation: string | null
  license: string | null
}
export const predicates: Record<string, string> = {
  scientificName: '学名', nameEn: '英文名', displayNameZh: '中文名', alias: '别名',
  isDomestic: '家养属性', isExtinct: '灭绝属性', authority: '命名人', authorityYear: '命名年份',
  typeLocality: '模式产地', typeLocalityPoint: '模式产地坐标', taxonomyFlagged: '分类待核标记',
  taxonomyNotes: '分类备注', subspeciesRaw: '亚种原文', CHILD_OF: '分类关系',
  REPORTED_IN: '报告分布', reportedConservationStatus: '转引保护状态',
}
export interface Evidence extends SourceEvidence {
  predicate: string
  valueKind: string
  valueString: string | null
  valueBoolean: boolean | null
  objectId: string | null
  rawValue: string | null
  taxonNameAtSource: string | null
  asName: string | null
  sourceSnapshot: string | null
  presenceQualifier: string | null
  sourceVersion: string | null
  reportedCode: string | null
}
export interface Distribution extends Region {
  presenceQualifier: 'reported' | 'uncertain'
  evidence: SourceEvidence[]
}
export interface SpeciesReportedStatus {
  speciesId: string
  reportedStatus: ReportedStatus | null
}
export interface ReportedStatus {
  evidence: SourceEvidence[]
  code: string | null
  rawValue: string | null
  asName: string | null
  sourceSnapshot: string | null
  taxonNameAtSource: string | null
  sourceVersion: string | null
}

export const typeLabels: Record<NodeType, string> = {
  Family: '科',
  Subfamily: '亚科',
  Genus: '属',
  Species: '物种',
  Country: '国家或地区',
  Continent: '大洲',
  ConservationStatus: '保护状态',
  Statement: '知识事实',
  SourceRecord: '来源记录',
  DatasetRelease: '发布版本',
  Source: '数据来源',
}
export const rankTypes: Record<Rank, NodeType> = {
  family: 'Family',
  subfamily: 'Subfamily',
  genus: 'Genus',
  species: 'Species',
}
export const asGraphNode = (t: Taxon): GraphNode => ({
  id: t.id,
  type: rankTypes[t.rank],
  label: t.displayName,
  scientificName: t.scientificName,
  nameEn: t.nameEn,
  nameZh: t.nameZh,
})
export const idPath = (id: string) => encodeURIComponent(id)

export async function api<T>(path: string, signal?: AbortSignal, timeoutMs = 12000): Promise<T> {
  const response = await fetch(`/api/v1${path}`, {
    signal: timeoutMs > 0
      ? signal ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs)
      : signal,
  })
  if (!response.ok) {
    const messages: Record<number, string> = {
      400: '查询参数有误，请调整后重试。',
      404: '该节点不存在或暂未公开。',
      503: '数据服务暂时不可用，请稍后重试。',
    }
    throw new Error(messages[response.status] ?? '数据加载失败，请稍后重试。')
  }
  const body = (await response.json()) as { data: T }
  return body.data
}

export async function loadAllTaxonMembers(taxonId: string, filters: Record<string, string>, signal: AbortSignal) {
  const members: TaxonMember[] = []
  const path = `/taxa/${idPath(taxonId)}/species?${new URLSearchParams(filters)}`
  for (let page = 1; ; page++) {
    const data = await api<Page<TaxonMember>>(`${path}&page=${page}&pageSize=100`, signal)
    members.push(...data.items)
    if (members.length >= data.page.total) return members
    if (!data.items.length) throw new Error('物种名单不完整')
  }
}

export function taxonomyGraph(roots: TaxonomyNode[]): Graph {
  const nodes: GraphNode[] = [],
    edges: GraphEdge[] = []
  function visit(node: TaxonomyNode, parent?: string) {
    nodes.push(asGraphNode(node))
    if (parent)
      edges.push({ source: node.id, target: parent, type: 'CHILD_OF' })
    node.children.forEach((child) => visit(child, node.id))
  }
  roots.forEach((root) => visit(root))
  return { nodes, edges }
}

export function safeSourceUrl(value: string | null): string | undefined {
  if (!value) return undefined
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : undefined
  } catch {
    return undefined
  }
}
