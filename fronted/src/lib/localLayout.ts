import type { Graph, GraphNode } from './api'
import type { PositionedLink, PositionedNode } from './graphLayout'

// Keep the existing coordinates, including manual placements. Only new neighbors
// need space, so unfolding a branch never pulls another branch across the scene.
export function localLayout(graph: Graph, previous: PositionedNode[]) {
  const saved = new Map(previous.map(n => [n.id, n]))
  const placed = new Map<string, PositionedNode>()
  const adjacent = new Map<string, Set<string>>()
  const byId = new Map(graph.nodes.map(n => [n.id, n]))
  for (const node of graph.nodes) {
    adjacent.set(node.id, new Set())
    const old = saved.get(node.id)
    if (old) placed.set(node.id, old)
  }
  for (const { source, target } of graph.edges) {
    adjacent.get(source)!.add(target)
    adjacent.get(target)!.add(source)
  }

  function place(node: GraphNode, x: number, y: number, z: number) {
    const radius = node.id === graph.centerId ? 23 : node.type === 'Country' ? 9 : node.type === 'Species' ? 12 : 15
    placed.set(node.id, { ...node, x, y, z, radius })
  }
  const centerId = graph.centerId!
  if (!placed.has(centerId)) place(byId.get(centerId)!, 0, 0, 0)
  const root = placed.get(centerId)!
  for (const hub of placed.values()) {
    const children = [...adjacent.get(hub.id)!].filter(id => !placed.has(id))
    // Distribute the first neighbors evenly. Outer rings have more room, so
    // increase their capacity to keep large country lists compact.
    const start = hub.id === root.id ? -Math.PI / 2 : Math.atan2(hub.y - root.y, hub.x - root.x)
    const firstRadius = Math.max(146, Math.min(20, children.length) * 13)
    let index = 0
    for (let ring = 0; index < children.length; ring++) {
      const distance = firstRadius + ring * 90
      const slots = ring ? Math.floor(2 * Math.PI * distance / 80) : Math.min(20, children.length)
      for (let i = 0; i < slots && index < children.length; i++) {
        const angle = start + 2 * Math.PI * i / slots + ring * .26
        const x = hub.x + distance * Math.cos(angle)
        const y = hub.y + distance * Math.sin(angle)
        if ([...placed.values()].some(n => Math.hypot(n.x - x, n.y - y) < 68)) continue
        place(byId.get(children[index++]!)!, x, y, 26 * Math.sin(2 * angle + ring))
      }
    }
  }
  const links: PositionedLink[] = graph.edges.map(edge => ({
    source: placed.get(edge.source)!, target: placed.get(edge.target)!,
    kind: edge.type, uncertain: edge.presenceQualifier === 'uncertain',
  }))
  return { nodes: [...placed.values()], links }
}
