import type { GraphNode } from './api'
import type { PositionedLink, PositionedNode } from './graphLayout'
import type { Relationship } from './relationship'

// Work on copies so fitting and dragging this tree never rearrange the full graph.
export function relationshipLayout(path: Relationship, original: PositionedNode[]) {
  const byId = new Map(original.map(node => [node.id, node]))
  const nodes: PositionedNode[] = []
  const links: PositionedLink[] = []
  const levels = new Map<string, number>()
  const geographic = !!path.localEdges || path.common.type === 'Country' || path.common.type === 'Continent'
  const children = new Map<string, Map<string, GraphNode>>()
  for (const branch of path.branches) {
    for (let i = 1; i < branch.length; i++) {
      const parent = branch[i - 1]!, child = branch[i]!
      if (!children.has(parent.id)) children.set(parent.id, new Map())
      children.get(parent.id)!.set(child.id, child)
    }
  }

  // Give each leaf a column, then center each parent over its own subtree.
  // This also handles a selection that contains both a taxon and its descendant.
  let column = 0
  const spacing = geographic ? 220 : 158
  function place(item: GraphNode, level: number, parent?: PositionedNode) {
    const node: PositionedNode = {
      ...item, radius: byId.get(item.id)?.radius ?? 18,
      x: 0, y: level * (geographic ? 150 : 112), z: 0,
    }
    levels.set(node.id, level)
    nodes.push(node)
    if (parent && path.localEdges) {
      const edge = path.localEdges.get(item.id)
      if (edge) {
        const forward = edge.source === parent.id
        links.push({ source: forward ? parent : node, target: forward ? node : parent,
          kind: edge.type, uncertain: edge.presenceQualifier === 'uncertain' })
      }
    } else if (parent && (!path.presence || path.presence.has(item.id))) {
      links.push({ source: node, target: parent, kind: geographic ? 'REPORTED_IN' : 'CHILD_OF',
        uncertain: path.presence?.get(item.id) === 'uncertain' })
    }
    const first = column
    const descendants = children.get(item.id)
    if (descendants) {
      for (const child of descendants.values()) place(child, level + 1, node)
    } else column++
    node.x = (first + column - 1) / 2 * spacing
  }
  place(path.branches[0]![0]!, 0)
  const center = (column - 1) / 2 * spacing
  for (const node of nodes) node.x -= center
  return { nodes, links, levels, byId }
}

type PathLayout = ReturnType<typeof relationshipLayout>

const transitionMs = 360
const stepMs = 190
export function animatePath(layout: PathLayout, entering: boolean, update: (elapsed: number) => void) {
  const duration = transitionMs + (Math.max(...layout.levels.values()) + 1) * stepMs
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    update(duration)
    return
  }
  const start = performance.now()
  // A change of endpoints should not flash the entire graph back into view.
  const offset = entering ? 0 : transitionMs
  let frame: number
  function tick(now: number) {
    const elapsed = offset + Math.max(0, now - start)
    update(elapsed)
    if (elapsed < duration) frame = requestAnimationFrame(tick)
  }
  tick(start)
  return () => cancelAnimationFrame(frame)
}

export function pathFrame(layout: PathLayout, originalLinks: PositionedLink[], elapsed: number) {
  const progress = Math.min(1, elapsed / transitionMs)
  const remaining = (1 - progress) ** 3
  const { levels, byId } = layout
  const intensity = (id: string) => {
    const level = levels.get(id)
    if (level === undefined) return 1 - progress
    const lit = Math.min(1, Math.max(0, (elapsed - transitionMs) / stepMs - level))
    return .2 + .8 * lit
  }
  if (!remaining) return { nodes: layout.nodes, links: layout.links, intensity }
  const nodes = layout.nodes.map(node => {
    const from = byId.get(node.id)
    if (!from) return node
    return { ...node, x: node.x + (from.x - node.x) * remaining,
      y: node.y + (from.y - node.y) * remaining, z: from.z * remaining }
  })
  for (const node of byId.values()) if (!levels.has(node.id)) nodes.push(node)
  const fading = originalLinks.filter(link => !levels.has((link.source as PositionedNode).id) ||
    !levels.has((link.target as PositionedNode).id))
  return { nodes, links: [...layout.links, ...fading], intensity }
}
