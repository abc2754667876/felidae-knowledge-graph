import {
  forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY,
  type SimulationLinkDatum, type SimulationNodeDatum,
} from 'd3-force'
import type { Graph, GraphNode, NodeType } from './api'

export interface PositionedNode extends GraphNode, SimulationNodeDatum {
  x: number
  y: number
  radius: number
}
export interface PositionedLink extends SimulationLinkDatum<PositionedNode> {
  kind: string
  uncertain: boolean
}

// Hashes are based on IDs, so API ordering does not change the composition.
function noise(id: string, salt = '') {
  let value = 2166136261
  for (const char of id + salt) value = Math.imul(value ^ char.charCodeAt(0), 16777619)
  return (value >>> 0) / 4294967296
}
function randomSource() {
  let seed = 0x2f6e2b1
  return () => {
    seed = Math.imul(1664525, seed) + 1013904223 | 0
    return (seed >>> 0) / 4294967296
  }
}
const radii: Record<NodeType, number> = {
  Family: 29, Subfamily: 23, Genus: 16, Species: 9, Country: 8, Continent: 13,
}

export function createLayout(graph: Graph, previous: PositionedNode[] = [], previousGraph?: Graph) {
  const input = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id, 'en'))
  const byId = new Map(input.map((node) => [node.id, node]))
  const edges = graph.edges.filter((e) => byId.has(e.source) && byId.has(e.target))
    .sort((a, b) => `${a.source}:${a.target}:${a.type}`.localeCompare(`${b.source}:${b.target}:${b.type}`, 'en'))
  const parent = new Map(edges.filter((e) => e.type === 'CHILD_OF').map((e) => [e.source, e.target]))
  const children = new Map<string, string[]>()
  for (const [child, id] of parent) children.set(id, [...(children.get(id) ?? []), child])
  const mass = new Map<string, number>()
  function weight(id: string): number {
    if (mass.has(id)) return mass.get(id)!
    mass.set(id, 1)
    const value = (children.get(id) ?? []).reduce((sum, child) => sum + weight(child), 0) || 1
    mass.set(id, value)
    return value
  }
  input.forEach((n) => weight(n.id))
  function radius(node: GraphNode) {
    const variation = (noise(node.id, 'radius') - .5) * (node.type === 'Species' ? 3 : 2)
    const size = node.type === 'Genus' || node.type === 'Subfamily' ? Math.sqrt(weight(node.id)) * .7 : 0
    return radii[node.type] + variation + size
  }
  function length(link: PositionedLink) {
    const source = link.source as PositionedNode
    const target = link.target as PositionedNode
    const variation = noise(source.id + target.id, 'length')
    if (link.kind !== 'CHILD_OF') return 60 + variation * 40
    if (target.type === 'Family') return 120 + variation * 40
    if (source.type === 'Species') return 50 + variation * 40
    return 100 + variation * 80
  }
  const makeLinks = (ids: Set<string>): PositionedLink[] => edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => ({ source: e.source, target: e.target, kind: e.type, uncertain: e.presenceQualifier === 'uncertain' }))

  // Relax the taxonomy backbone first. Branch mass affects both its initial
  // footprint and repulsion; no generation is assigned a radius or angular slot.
  const anchors = new Map<string, { x: number; y: number }>()
  input.filter((n) => !parent.has(n.id) && n.type === 'Family')
    .forEach((n) => anchors.set(n.id, { x: -70, y: -45 }))
  const subfamilies = input.filter((n) => n.type === 'Subfamily')
    .sort((a, b) => weight(b.id) - weight(a.id) || a.id.localeCompare(b.id))
  subfamilies.forEach((n, i) => {
    const size = Math.sqrt(weight(n.id))
    anchors.set(n.id, i === 0
      ? { x: 80 + size * 9, y: 70 + size * 5 }
      : { x: -170 - size * 9, y: -100 - size * 8 + (i - 1) * 140 })
  })
  for (const node of input.filter((n) => n.type === 'Genus')) {
    const anchor = anchors.get(parent.get(node.id) ?? '') ?? { x: 0, y: 0 }
    const spread = 120 + Math.sqrt(weight(parent.get(node.id) ?? node.id)) * 30
    anchors.set(node.id, {
      x: anchor.x + (noise(node.id, 'x') - .5) * spread * 2,
      y: anchor.y + (noise(node.id, 'y') - .5) * spread * 1.5,
    })
  }
  const backbone = input.filter((n) => n.type !== 'Species' && n.type !== 'Country' && n.type !== 'Continent')
    .map((n) => ({ ...n, ...(anchors.get(n.id) ?? { x: 0, y: 0 }), radius: radius(n) }))
  const backboneLinks = makeLinks(new Set(backbone.map((n) => n.id)))
  forceSimulation(backbone).stop().randomSource(randomSource())
    .force('links', forceLink<PositionedNode, PositionedLink>(backboneLinks).id((n) => n.id).distance(length).strength(.55))
    .force('charge', forceManyBody<PositionedNode>().strength((n) => -450 - Math.sqrt(weight(n.id)) * 160))
    .force('collision', forceCollide<PositionedNode>().radius((n) => n.radius + 55))
    .force('x', forceX<PositionedNode>((n) => anchors.get(n.id)?.x ?? 0).strength(.055))
    .force('y', forceY<PositionedNode>((n) => anchors.get(n.id)?.y ?? 0).strength(.055))
    .tick(300)
  backbone.forEach((n) => anchors.set(n.id, { x: n.x, y: n.y }))

  const old = new Map(previous.map((n) => [n.id, n]))
  const affected = new Set(input.filter((n) => !old.has(n.id)).map((n) => n.id))
  // Added or removed children only relax their immediate neighborhood. Distant
  // nodes and the camera retain the user's spatial context and manual placement.
  const edgeKey = (e: Graph['edges'][number]) => `${e.source}:${e.target}:${e.type}`
  const beforeEdges = new Set(previousGraph?.edges.map(edgeKey) ?? [])
  const afterEdges = new Set(edges.map(edgeKey))
  for (const e of previousGraph?.edges ?? []) if (!afterEdges.has(edgeKey(e))) {
    affected.add(e.source)
    affected.add(e.target)
  }
  if (previousGraph) for (const e of edges) if (!beforeEdges.has(edgeKey(e))) {
    affected.add(e.source)
    affected.add(e.target)
  }
  for (let hop = 0; hop < 2; hop++) {
    const nearby = new Set(affected)
    for (const e of edges) if (nearby.has(e.source) || nearby.has(e.target)) {
      affected.add(e.source)
      affected.add(e.target)
    }
  }
  const positioned: PositionedNode[] = input.map((node) => {
    const saved = old.get(node.id)
    const anchor = saved ?? old.get(parent.get(node.id) ?? '') ?? anchors.get(node.id)
      ?? anchors.get(parent.get(node.id) ?? '') ?? { x: 0, y: 0 }
    const scatter = node.type === 'Species' ? 110 : 25
    const x = saved?.x ?? anchor.x + (noise(node.id, 'seed-x') - .5) * scatter
    const y = saved?.y ?? anchor.y + (noise(node.id, 'seed-y') - .5) * scatter
    return { ...node, x, y, radius: radius(node),
      ...(saved && !affected.has(node.id) ? { fx: saved.x, fy: saved.y } : {}),
    }
  })
  const links = makeLinks(new Set(byId.keys()))
  const groupAnchor = (node: PositionedNode) => {
    if (old.has(node.id)) return old.get(node.id)!
    return anchors.get(node.type === 'Species' ? parent.get(node.id) ?? node.id : node.id) ?? node
  }
  forceSimulation(positioned).stop().randomSource(randomSource())
    .force('links', forceLink<PositionedNode, PositionedLink>(links).id((n) => n.id).distance(length).strength((l) => (l.source as PositionedNode).type === 'Species' ? .65 : .5))
    .force('charge', forceManyBody<PositionedNode>().strength((n) => n.type === 'Species' ? -100 : -450).distanceMax(600))
    .force('collision', forceCollide<PositionedNode>().radius((n) => Math.max(n.radius + 15, Math.min(65, n.label.length * 5 + 10))).iterations(3))
    .force('cluster-x', forceX<PositionedNode>((n) => groupAnchor(n).x).strength(.025))
    .force('cluster-y', forceY<PositionedNode>((n) => groupAnchor(n).y).strength(.025))
    .tick(previous.length ? 180 : 360)
  for (const node of positioned) { delete node.fx; delete node.fy }
  return { nodes: positioned, links }
}
