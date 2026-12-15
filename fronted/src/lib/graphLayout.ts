import {
  forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, forceZ,
  type SimulationLinkDatum, type SimulationNodeDatum,
} from 'd3-force-3d'
import type { Graph, GraphNode, NodeType } from './api'

export interface PositionedNode extends GraphNode, SimulationNodeDatum {
  x: number
  y: number
  z: number
  radius: number
}
export interface PositionedLink extends SimulationLinkDatum<PositionedNode> {
  kind: Graph['edges'][number]['type']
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
  ConservationStatus: 22, Statement: 8, SourceRecord: 15, DatasetRelease: 17, Source: 21,
}

export function createLayout(graph: Graph, previous: PositionedNode[] = [], previousGraph?: Graph) {
  const input = [...graph.nodes].sort((a, b) => a.id.localeCompare(b.id, 'en'))
  const themed = !input.some(n => n.type === 'Family')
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
  const singleSpecies = input.filter(n => n.type === 'Species').length === 1
  function radius(node: GraphNode) {
    const variation = (noise(node.id, 'radius') - .5) * (node.type === 'Species' ? 3 : 2)
    const size = node.type === 'Genus' || node.type === 'Subfamily' ? Math.sqrt(weight(node.id)) * .7 : 0
    if (node.type === 'Country' && node.id === graph.centerId) return 23
    if (themed && node.type === 'Continent') return 21 + variation
    if (themed && node.type === 'Species' && singleSpecies && !graph.centerId) return 23
    return radii[node.type] + variation + size
  }
  function length(link: PositionedLink) {
    const source = link.source as PositionedNode
    const target = link.target as PositionedNode
    const variation = noise(source.id + target.id, 'length')
    if (link.kind === 'SUBJECT' || link.kind === 'SUPPORTED_BY') return 175 + variation * 70
    if (link.kind === 'IN_RELEASE' || link.kind === 'FROM_SOURCE') return 180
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
  const anchors = new Map<string, { x: number; y: number; z: number }>()
  input.filter((n) => !parent.has(n.id) && n.type === 'Family')
    .forEach((n) => anchors.set(n.id, { x: 0, y: 0, z: 0 }))
  const subfamilies = input.filter((n) => n.type === 'Subfamily')
    .sort((a, b) => weight(b.id) - weight(a.id) || a.id.localeCompare(b.id))
  subfamilies.forEach((n, i) => {
    const size = Math.sqrt(weight(n.id))
    anchors.set(n.id, i === 0
      ? { x: 80 + size * 9, y: 70 + size * 5, z: -65 }
      : { x: -170 - size * 9, y: -100 - size * 8 + (i - 1) * 140, z: 85 })
  })
  for (const node of input.filter((n) => n.type === 'Genus')) {
    const anchor = anchors.get(parent.get(node.id) ?? '') ?? { x: 0, y: 0, z: 0 }
    const spread = 120 + Math.sqrt(weight(parent.get(node.id) ?? node.id)) * 30
    anchors.set(node.id, {
      x: anchor.x + (noise(node.id, 'x') - .5) * spread * 2,
      y: anchor.y + (noise(node.id, 'y') - .5) * spread * 1.5,
      z: anchor.z + (noise(node.id, 'depth') - .5) * spread * 1.4,
    })
  }
  const backbone = input.filter((n) => ['Family', 'Subfamily', 'Genus'].includes(n.type))
    .map((n) => ({ ...n, ...(anchors.get(n.id) ?? { x: 0, y: 0, z: 0 }), radius: radius(n) }))
  const backboneLinks = makeLinks(new Set(backbone.map((n) => n.id)))
  forceSimulation(backbone, 3).stop().randomSource(randomSource())
    .force('links', forceLink<PositionedNode, PositionedLink>(backboneLinks).id((n) => n.id).distance(length).strength(.55))
    .force('charge', forceManyBody<PositionedNode>().strength((n) => -450 - Math.sqrt(weight(n.id)) * 160))
    .force('collision', forceCollide<PositionedNode>().radius((n) => n.radius + 55))
    .force('x', forceX<PositionedNode>((n) => anchors.get(n.id)?.x ?? 0).strength(.055))
    .force('y', forceY<PositionedNode>((n) => anchors.get(n.id)?.y ?? 0).strength(.055))
    .force('z', forceZ<PositionedNode>((n) => anchors.get(n.id)?.z ?? 0).strength(.07))
    .tick(300)
  backbone.forEach((n) => anchors.set(n.id, { x: n.x, y: n.y, z: n.z }))

  // Spread the hubs in the overview. Shared species are pulled toward every
  // connected hub, while evidence follows the sequence from fact to source.
  const hubs = input.filter(n => n.type === 'ConservationStatus' || n.type === 'Continent' || (n.type === 'Country' && n.id === graph.centerId))
  if (themed) hubs.forEach((node, i) => {
    const angle = i * 2 * Math.PI / hubs.length
    const radius = hubs.length > 1 ? 245 : 0
    anchors.set(node.id, { x: radius * Math.cos(angle), y: radius * .72 * Math.sin(angle), z: 70 * Math.sin(2 * angle) })
  })
  if (input.some(n => n.type === 'Statement')) {
    const columns: NodeType[] = ['Species', 'Statement', 'SourceRecord', 'DatasetRelease', 'Source']
    columns.forEach((type, index) => {
      const column = input.filter(n => n.type === type)
      column.forEach((n, i) => anchors.set(n.id, {
        x: (index - 2) * 185, y: (i - (column.length - 1) / 2) * Math.min(160, 520 / column.length),
        z: 100 * (noise(n.id) - .5),
      }))
    })
  }
  const old = new Map(previous.map((n) => [n.id, n]))
  const affected = new Set(input.filter((n) => !old.has(n.id)).map((n) => n.id))
  // Added or removed children only relax their immediate neighborhood. Distant
  // nodes and the camera retain the user's spatial context and manual placement.
  const edgeKey = (e: Graph['edges'][number]) => `${e.source}:${e.target}:${e.type}`
  // Temporary region links must not rearrange the taxonomy or undo manual drags.
  const beforeEdges = new Set(previousGraph?.edges.map(edgeKey) ?? [])
  const afterEdges = new Set(edges.map(edgeKey))
  for (const e of previousGraph?.edges ?? []) if (e.type === 'CHILD_OF' && !afterEdges.has(edgeKey(e))) {
    affected.add(e.source)
    affected.add(e.target)
  }
  if (previousGraph) for (const e of edges) if (e.type === 'CHILD_OF' && !beforeEdges.has(edgeKey(e))) {
    affected.add(e.source)
    affected.add(e.target)
  }
  for (let hop = 0; hop < 2; hop++) {
    const nearby = new Set(affected)
    for (const e of edges) if (e.type === 'CHILD_OF' && (nearby.has(e.source) || nearby.has(e.target))) {
      affected.add(e.source)
      affected.add(e.target)
    }
  }
  const positioned: PositionedNode[] = input.map((node) => {
    const saved = old.get(node.id)
    const anchor = saved ?? old.get(parent.get(node.id) ?? '') ?? anchors.get(node.id)
      ?? anchors.get(parent.get(node.id) ?? '') ?? { x: 0, y: 0, z: 0 }
    const scatter = node.type === 'Species' ? 110 : 25
    const x = saved?.x ?? anchor.x + (noise(node.id, 'seed-x') - .5) * scatter
    const y = saved?.y ?? anchor.y + (noise(node.id, 'seed-y') - .5) * scatter
    const z = saved?.z ?? anchor.z + (noise(node.id, 'seed-z') - .5) * scatter
    return { ...node, x, y, z, radius: radius(node),
      ...(saved && !affected.has(node.id) ? { fx: saved.x, fy: saved.y, fz: saved.z } : {}),
    }
  })
  const links = makeLinks(new Set(byId.keys()))
  const groupAnchor = (node: PositionedNode) => {
    if (old.has(node.id)) return old.get(node.id)!
    return anchors.get(node.type === 'Species' ? parent.get(node.id) ?? node.id : node.id) ?? node
  }
  const strength = (n: PositionedNode) => {
    if (themed && anchors.has(n.id)) return n.type === 'Statement' ? .18 : .75
    return .025
  }
  forceSimulation(positioned, 3).stop().randomSource(randomSource())
    .force('links', forceLink<PositionedNode, PositionedLink>(links).id((n) => n.id).distance(length).strength((l) => (l.source as PositionedNode).type === 'Species' ? .65 : .5))
    .force('charge', forceManyBody<PositionedNode>().strength((n) => n.type === 'Species' ? -100 : -450).distanceMax(600))
    .force('collision', forceCollide<PositionedNode>().radius((n) => Math.max(n.radius + 15, Math.min(65, n.label.length * 5 + 10))).iterations(3))
    .force('cluster-x', forceX<PositionedNode>((n) => groupAnchor(n).x).strength(strength))
    .force('cluster-y', forceY<PositionedNode>((n) => groupAnchor(n).y).strength(strength))
    .force('cluster-z', forceZ<PositionedNode>((n) => groupAnchor(n).z).strength(.065))
    .tick(previous.length ? 180 : 360)
  for (const node of positioned) { delete node.fx; delete node.fy; delete node.fz }
  if (!previous.length) separateSightlines(positioned)
  return { nodes: positioned, links }
}

// A 3D collision force alone permits several branches along the same sightline.
// Relax the initial view once, preserving the depth and the user's later edits.
function separateSightlines(nodes: PositionedNode[]) {
  if (!nodes.length) return
  const span = (axis: 'x' | 'y') => {
    const coords = nodes.map(n => n[axis])
    const low = Math.min(...coords), high = Math.max(...coords)
    return { center: (low + high) / 2, size: high - low }
  }
  const horizontal = span('x'), vertical = span('y')
  const stretch = Math.min(1.6, Math.max(1, 1.9 * vertical.size / Math.max(1, horizontal.size)))
  const distance = Math.max(600, (vertical.size + 92) * 1.85, (horizontal.size * stretch + 92) * .9)
  const root = nodes.find(n => n.type === 'Family')
  const points = nodes.map(node => {
    const scale = distance / Math.max(distance * .5, distance + (root?.z ?? 0) - node.z)
    return { node, scale, x: (node.x - horizontal.center) * stretch * scale,
      y: (node.y - vertical.center) * scale, radius: (node.radius + 19) * scale }
  })
  for (let pass = 0; pass < 24; pass++) {
    for (let i = 0; i < points.length; i++) {
      const a = points[i]!
      for (let j = 0; j < i; j++) {
        const b = points[j]!
        const dx = a.x - b.x, dy = a.y - b.y
        const length = Math.hypot(dx, dy)
        if (length >= a.radius + b.radius || !length) continue
        const push = (a.radius + b.radius - length) / length
        const share = b.radius / (a.radius + b.radius)
        a.x += dx * push * share
        a.y += dy * push * share
        b.x -= dx * push * (1 - share)
        b.y -= dy * push * (1 - share)
      }
    }
  }
  for (const point of points) {
    point.node.x = point.x / point.scale + horizontal.center
    point.node.y = point.y / point.scale + vertical.center
  }
}
