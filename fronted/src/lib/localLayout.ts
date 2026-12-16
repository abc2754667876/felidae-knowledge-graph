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
  for (const hub of placed.values()) {
    const children = [...adjacent.get(hub.id)!].filter(id => !placed.has(id)).sort()
    const spread = Math.max(180, 56 * Math.sqrt(children.length))
    children.forEach((id, i) => {
      const { x, y, z } = neighborPosition(hub, i, spread, placed)
      place(byId.get(id)!, x, y, z)
    })
  }
  const links: PositionedLink[] = graph.edges.map(edge => ({
    source: placed.get(edge.source)!, target: placed.get(edge.target)!,
    kind: edge.type, uncertain: edge.presenceQualifier === 'uncertain',
  }))
  return { nodes: [...placed.values()], links }
}

const goldenTurn = (3 - Math.sqrt(5)) / 2
const samples = 32

function neighborPosition(hub: PositionedNode, index: number, spread: number, placed: Map<string, PositionedNode>) {
  // Interleave front and back slices of the volume, even for small branches.
  // Use the hub's own depth so successive expansions can also travel along Z.
  const depth = .95 * (2 * ((.25 + index * goldenTurn) % 1) - 1)
  // Vary the reach independently of the angle so even sparse branches
  // occupy the interior instead of maximizing every link to the same length.
  const reach = spread * (.72 + .28 * ((index * Math.SQRT2) % 1))
  const z = hub.z + reach * depth
  const slice = reach * Math.sqrt(1 - depth * depth)
  const eyeDistance = 3.5 * spread - reach * depth
  let best = { x: hub.x, y: hub.y, z }
  let bestScore = -1
  // Sample the cross-section at different radii. Favor both 3D separation
  // and clear sightlines in the initial view without moving existing nodes.
  for (let i = 0; i < samples; i++) {
    const angle = (index + i) * goldenTurn * 2 * Math.PI - Math.PI / 2
    const distance = slice * Math.sqrt(1 - i / samples)
    const x = hub.x + distance * Math.cos(angle)
    const y = hub.y + distance * Math.sin(angle)
    // Approximate the fitted perspective from the front of this branch.
    // Compare against the ray at each neighbor's depth, not just its XY point.
    const slopeX = (x - hub.x) / eyeDistance
    const slopeY = (y - hub.y) / eyeDistance
    let score = Infinity
    for (const other of placed.values()) {
      const dx = x - other.x, dy = y - other.y, dz = z - other.z
      const front = (dx + slopeX * dz) ** 2 + (dy + slopeY * dz) ** 2
      const xy = dx * dx + dy * dy
      // Keep some clearance when viewed from the side or above, too.
      const side = Math.min(dx * dx, dy * dy) + dz * dz
      score = Math.min(score, front * 2, xy * 2, side * 4, xy + dz * dz)
      if (score <= bestScore) break
    }
    if (score > bestScore) {
      bestScore = score
      best = { x, y, z }
    }
  }
  return best
}
