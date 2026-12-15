import { asGraphNode, idPath, loadAllTaxonMembers, predicates, statusLabels, type Evidence, type Graph, type GraphEdge,
  type GraphNode, type Region, type TaxonMember } from './api'
import { loadGlobeDistribution, type GlobeDistribution } from './distributionGlobe'
import { regionEdges, searchPages, type RegionSpeciesGroup } from './search'

export const modeLabels = {
  taxonomy: '分类图谱', geography: '地理图谱', conservation: '保护图谱', association: '关联图谱', evidence: '证据图谱',
}
export type GraphMode = keyof typeof modeLabels
export interface GraphView {
  mode: GraphMode
  graph: Graph
  speciesId?: string
  country?: Region
  details?: Map<string, string>
  note?: string
}

export const edgeLabels: Record<GraphEdge['type'], string> = {
  CHILD_OF: '属于', REPORTED_IN: '报告分布于', REPORTED_STATUS: '转引状态',
  SUBJECT: '描述', SUPPORTED_BY: '依据', IN_RELEASE: '收录于', FROM_SOURCE: '发布自',
}

function overview(mode: 'geography' | 'association' | 'conservation', taxonomy: Graph, members: TaxonMember[]): GraphView {
  const species = taxonomy.nodes.filter(n => n.type === 'Species')
  const nodes = new Map(species.map(n => [n.id, n]))
  const edges: GraphEdge[] = []
  if (mode === 'association') {
    // Keep the genus links alongside shared distributions, without the upper taxonomy tree.
    for (const node of taxonomy.nodes) if (node.type === 'Genus') nodes.set(node.id, node)
    for (const e of taxonomy.edges) if (nodes.has(e.source) && nodes.has(e.target)) edges.push(e)
  }
  const byId = new Map(members.map(m => [m.id, m]))
  for (const { id } of species) {
    const member = byId.get(id)
    if (!member) throw new Error('物种名单不完整')
    if (mode === 'conservation') {
      const code = member.reportedStatus?.code
      const target = 'status:' + (code || 'missing')
      const label = code ? [statusLabels[code], code].filter(Boolean).join(' ') : '暂无记录'
      nodes.set(target, { id: target, type: 'ConservationStatus', label })
      edges.push({ source: id, target, type: 'REPORTED_STATUS' })
    } else {
      if (!member.regionsSummary) throw new Error('缺少分布摘要')
      for (const region of member.regionsSummary.continents) {
        nodes.set(region.id, { id: region.id, type: 'Continent', label: region.displayName })
        edges.push({ source: id, target: region.id, type: 'REPORTED_IN' })
      }
    }
  }
  return { mode, graph: { nodes: [...nodes.values()], edges } }
}

export function countryView(country: Region, groups: RegionSpeciesGroup[]): GraphView {
  const species = new Map(groups.flatMap(group => group.members).map(item => [item.id, asGraphNode(item)]))
  const hub: GraphNode = { id: country.id, type: 'Country', label: country.displayName, nameEn: country.nameEn }
  return {
    mode: 'geography', country,
    graph: { nodes: [hub, ...species.values()], edges: regionEdges(country.id, groups), centerId: country.id },
  }
}

function countries(species: GraphNode, regions: GlobeDistribution[]): GraphView {
  const nodes = [species]
  const edges: GraphEdge[] = []
  for (const { region, reported, uncertain } of regions) {
    if (region.kind !== 'country') continue
    nodes.push({ id: region.id, type: 'Country', label: region.displayName })
    for (const presenceQualifier of ['reported', 'uncertain'] as const) {
      if (presenceQualifier === 'reported' ? reported : uncertain)
        edges.push({ source: species.id, target: region.id, type: 'REPORTED_IN', presenceQualifier })
    }
  }
  return { mode: 'geography', speciesId: species.id, graph: { nodes, edges },
    note: !edges.length ? '暂无国家分布记录' : undefined }
}

function evidenceGraph(species: GraphNode, facts: Evidence[], names: Map<string, string>): GraphView {
  const nodes = new Map([[species.id, species]])
  const edges = new Map<string, GraphEdge>()
  const details = new Map<string, string>()
  function connect(source: string, target: string, type: GraphEdge['type']) {
    edges.set(JSON.stringify([source, target, type]), { source, target, type })
  }
  for (const fact of facts) {
    const { statementId, sourceRecordId, releaseId, sourceId, objectId } = fact
    const predicate = predicates[fact.predicate] ?? fact.predicate
    const value = fact.reportedCode ?? fact.valueString ??
      (fact.valueBoolean != null ? (fact.valueBoolean ? '是' : '否') : undefined) ??
      (objectId && (names.get(objectId) ?? objectId))
    const description = [predicate, value, fact.presenceQualifier === 'uncertain' && '待确认'].filter(Boolean).join(' · ')
    const source = fact.sourceName || sourceId
    nodes.set(statementId, { id: statementId, type: 'Statement',
      label: description.length > 18 ? description.slice(0, 17) + '…' : description })
    nodes.set(sourceRecordId, { id: sourceRecordId, type: 'SourceRecord', label: '来源记录' })
    nodes.set(releaseId, { id: releaseId, type: 'DatasetRelease', label: fact.sourceVersion || releaseId })
    const label = source.startsWith('Mammal Diversity Database') ? 'Mammal Diversity Database' : source
    nodes.set(sourceId, { id: sourceId, type: 'Source', label })
    details.set(statementId, description)
    details.set(sourceRecordId, fact.citation || sourceRecordId)
    details.set(releaseId, [source, fact.sourceVersion, fact.license].filter(Boolean).join(' · '))
    details.set(sourceId, [source, fact.sourceUrl].filter(Boolean).join(' · '))
    connect(statementId, species.id, 'SUBJECT')
    connect(statementId, sourceRecordId, 'SUPPORTED_BY')
    connect(sourceRecordId, releaseId, 'IN_RELEASE')
    connect(releaseId, sourceId, 'FROM_SOURCE')
  }
  return { mode: 'evidence', speciesId: species.id, details, graph: { nodes: [...nodes.values()], edges: [...edges.values()] },
    note: facts.length ? undefined : '暂无公开证据' }
}

export async function loadGraphView(mode: GraphMode, taxonomy: Graph, signal: AbortSignal, speciesId?: string): Promise<GraphView> {
  if (mode === 'taxonomy') return { mode, graph: taxonomy }
  if (mode === 'evidence' || (mode === 'geography' && speciesId)) {
    const subject = taxonomy.nodes.find(n => n.type === 'Species' && (!speciesId || n.id === speciesId))
    if (!subject) throw new Error('未找到物种')
    if (mode === 'geography') return countries(subject, await loadGlobeDistribution(subject.id, true, signal))
    const facts = await searchPages<Evidence>(`/species/${idPath(subject.id)}/evidence`, {}, signal)
    const names = new Map(taxonomy.nodes.map(n => [n.id, n.label]))
    if (facts.some(f => f.predicate === 'REPORTED_IN')) {
      try {
        const regions = await loadGlobeDistribution(subject.id, true, signal)
        for (const { region } of regions) names.set(region.id, region.displayName)
      } catch (error) {
        // The statement still carries its region ID if display names are unavailable.
        if (signal.aborted) throw error
      }
    }
    return evidenceGraph(subject, facts, names)
  }
  const root = taxonomy.nodes.find(n => n.type === 'Family')
  if (!root) throw new Error('未找到猫科')
  const include = mode === 'conservation' ? 'reportedStatus' : 'regionsSummary'
  const members = await loadAllTaxonMembers(root.id, { include, includeDomestic: 'true' }, signal)
  return overview(mode, taxonomy, members)
}
