import type { NodeType } from './api'
import type { GraphCamera } from './graphCamera'
import type { PositionedLink, PositionedNode } from './graphLayout'
import { depthStyle, type Point, type Segment } from './graphRenderer'

const rankOpacity: Partial<Record<NodeType, number>> = {
  Family: 1, Subfamily: .82, Genus: .60, Species: .40,
}
export const selectionDim = .6

export function projectScene(camera: GraphCamera, nodes: PositionedNode[], links: PositionedLink[],
  active: string | undefined, singleSelection: string | undefined, connected: Set<string>, light: boolean,
  intensity?: (id: string) => number, highlighted?: Set<string>, litIds?: Set<string>) {
  const blurScale = (light ? 4 : 4.6) * (1 + .25 * camera.speed)
  const points = nodes.map(node => {
    const view = camera.project(node)
    const important = connected.has(node.id)
    const { blur, opacity, nearFade } = depthStyle(view.depth, camera.focus, blurScale, light, important)
    // Keep rank contrast stable as the camera orbits. Labels and edges retain the full depth fade.
    const rank = rankOpacity[node.type]
    let nodeOpacity = rank === undefined ? opacity : rank * nearFade
    if (active === node.id || litIds?.has(node.id)) nodeOpacity = nearFade
    else if (singleSelection) nodeOpacity *= selectionDim
    else if (active && !connected.has(node.id)) nodeOpacity = opacity * .16
    if (intensity) {
      const strength = intensity(node.id)
      return { ...view, blur, opacity: opacity * strength, nodeOpacity: (important ? nearFade : nodeOpacity) * strength }
    }
    if (highlighted && !highlighted.has(node.id) && active !== node.id) nodeOpacity *= .16
    return { ...view, blur, opacity, nodeOpacity }
  }).sort((a, b) => b.depth - a.depth)
  const byId = new Map(points.map(point => [point.node.id, point]))
  const edges: Segment[] = []
  for (const link of links) {
    let source = byId.get((link.source as PositionedNode).id)!
    let target = byId.get((link.target as PositionedNode).id)!
    if (source.depth <= 15 && target.depth <= 15) continue
    // Clip a crossing segment in world space before perspective division.
    if (source.depth <= 15) source = clip(camera, source, target)
    if (target.depth <= 15) target = clip(camera, target, source)
    const filtered = !!highlighted && (!highlighted.has(source.node.id) || !highlighted.has(target.node.id))
    edges.push({ link, source, target, filtered,
      active: intensity ? connected.has(source.node.id) && connected.has(target.node.id)
        : litIds?.size ? litIds.has(source.node.id) && litIds.has(target.node.id)
        : source.node.id === active || target.node.id === active,
      backbone: link.kind === 'CHILD_OF' && source.node.type !== 'Species' })
  }
  return { points: points.filter(p => p.opacity > 0), byId, edges, blurScale, plane: camera.plane, zoom: camera.zoom }
}

function clip(camera: GraphCamera, a: Point, b: Point): Point {
  const t = (15 - a.depth) / (b.depth - a.depth)
  const between = (axis: 'x' | 'y' | 'z') => a.node[axis] + (b.node[axis] - a.node[axis]) * t
  return { ...camera.project({ ...a.node, x: between('x'), y: between('y'), z: between('z'), radius: 0 }),
    opacity: 0, nodeOpacity: 0, blur: 3.6 }
}

export function edgePath({ source: a, target: b }: Segment, plane: GraphCamera['plane']) {
  const dx = b.x - a.x, dy = b.y - a.y
  const length = Math.hypot(dx, dy) || 1
  const start = (a.node.radius + 3) * a.scale / length
  const end = (b.node.radius + 5) * b.scale / length
  if (start + end >= 1) return ''
  const at = (t: number) => [(a.x + dx * t - plane.x) / plane.scale, (a.y + dy * t - plane.y) / plane.scale]
  return `M${at(start)}L${at(1 - end)}`
}
