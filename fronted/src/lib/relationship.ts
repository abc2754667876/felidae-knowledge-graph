import type { Graph, GraphNode, Region } from './api'
import { loadGlobeDistribution } from './distributionGlobe'

export interface Relationship {
  // Each branch runs from the shared root down to a selected node.
  branches: GraphNode[][]
  common: GraphNode
  presence?: Map<string, 'reported' | 'uncertain'>
}

export function classificationPath(graph: Graph, ids: string[]): Relationship | undefined {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  const parents = new Map(graph.edges.filter(edge => edge.type === 'CHILD_OF').map(edge => [edge.source, edge.target]))
  function lineage(id: string) {
    const branch: GraphNode[] = []
    let node = nodes.get(id)
    while (node && !branch.includes(node)) {
      branch.unshift(node)
      node = nodes.get(parents.get(node.id) ?? '')
    }
    return branch
  }
  const branches = [...new Set(ids)].map(lineage)
  if (branches.length < 2) return
  let common: GraphNode | undefined
  for (const [index, node] of branches[0]!.entries()) {
    if (!branches.every(branch => branch[index] === node)) break
    common = node
  }
  if (common) return { branches, common }
}

export async function sharedRegions(selection: GraphNode[], signal: AbortSignal) {
  const distributions = await Promise.all(selection.map(node =>
    loadGlobeDistribution(node.id, node.type === 'Species', signal)))
  // The distribution loader has already merged duplicate records for each region.
  const counts = new Map<string, number>()
  for (const items of distributions) {
    for (const { region, reported } of items) {
      if (reported) counts.set(region.id, (counts.get(region.id) ?? 0) + 1)
    }
  }
  return (distributions[0] ?? []).filter(item => counts.get(item.region.id) === selection.length)
    .map(item => item.region).sort((a, b) => a.displayName.localeCompare(b.displayName, 'zh'))
}

export function distributionPath(selection: GraphNode[], region: Region): Relationship {
  const common: GraphNode = {
    id: region.id, label: region.displayName, type: region.kind === 'country' ? 'Country' : 'Continent',
  }
  return { branches: selection.map(node => [common, node]), common }
}

// A search result can also put a region on the canvas. Use only its existing
// reports, propagating them to parent taxa without inferring new species records.
export function regionPath(graph: Graph, selection: GraphNode[], region: GraphNode): Relationship {
  const parents = new Map(graph.edges.filter(edge => edge.type === 'CHILD_OF').map(edge => [edge.source, edge.target]))
  const presence = new Map<string, 'reported' | 'uncertain'>()
  for (const edge of graph.edges) {
    if (edge.type !== 'REPORTED_IN' || edge.target !== region.id || !edge.presenceQualifier) continue
    let id: string | undefined = edge.source
    while (id && presence.get(id) !== 'reported' && presence.get(id) !== edge.presenceQualifier) {
      presence.set(id, edge.presenceQualifier)
      id = parents.get(id)
    }
  }
  const branches = selection.filter(node => node.id !== region.id).map(node => [region, node])
  return { common: region, branches, presence }
}
