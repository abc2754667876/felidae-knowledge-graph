export interface LabelBox { x: number; y: number; width: number; height: number }
export interface ScreenNode {
  id: string
  x: number
  y: number
  radius: number
  text: string
  type: string
  width: number
  fontSize: number
  priority: number
  labelVisible: boolean
  preferSide?: boolean
  maxOffset: number
}
export interface ScreenEdge {
  id: string
  source: string
  target: string
  text: string
  width: number
  active: boolean
}
export interface PlacedLabel extends LabelBox {
  id: string
  text: string
  centerX: number
  centerY: number
  node?: ScreenNode
  active?: boolean
}

function overlaps(a: LabelBox, b: LabelBox, gap = 4) {
  return a.x < b.x + b.width + gap && a.x + a.width + gap > b.x &&
    a.y < b.y + b.height + gap && a.y + a.height + gap > b.y
}
function hitsNode(box: LabelBox, node: ScreenNode) {
  const dx = node.x - Math.max(box.x, Math.min(node.x, box.x + box.width))
  const dy = node.y - Math.max(box.y, Math.min(node.y, box.y + box.height))
  return dx * dx + dy * dy < (node.radius + 5) ** 2
}

// All measurements are in screen pixels. Zooming never changes label size or
// padding. Nodes take precedence over relationships; active nodes are placed first.
export function placeLabels(nodes: ScreenNode[], edges: ScreenEdge[], width: number, height: number, reserved: LabelBox[] = []) {
  const occupied: LabelBox[] = [...reserved]
  const nodeLabels: PlacedLabel[] = [], edgeLabels: PlacedLabel[] = []
  const inView = (b: LabelBox) => b.x >= 8 && b.y >= 8 && b.x + b.width <= width - 8 && b.y + b.height <= height - 8
  const visible = nodes.filter((n) => n.x + n.radius >= 0 && n.y + n.radius >= 0 && n.x - n.radius <= width && n.y - n.radius <= height)
  // Points arrive in painter order. A fully occluded disk should not leave
  // a floating caption in front of its occluder.
  const sorted = visible.filter((n, index) => {
    if (!n.labelVisible) return false
    if (n.priority >= 90) return true
    for (let i = index + 1; i < visible.length; i++) {
      const front = visible[i]!
      if (front.radius > n.radius && (front.x - n.x) ** 2 + (front.y - n.y) ** 2 < (front.radius - n.radius) ** 2) return false
    }
    return true
  }).sort((a, b) => b.priority - a.priority || a.id.localeCompare(b.id, 'en'))
  const boxAt = (x: number, y: number, w: number, h: number): LabelBox => ({ x: x - w / 2, y: y - h / 2, width: w, height: h })
  for (const node of sorted) {
    const w = node.width + 8, h = node.fontSize + 8
    const candidates: { x: number; y: number }[] = []
    if (node.type === 'Family' && node.radius >= Math.hypot(w, h) / 2) candidates.push({ x: node.x, y: node.y })
    // Prefer below the node, then the sides and above. Additional candidates
    // resolve crowded clusters without moving the graph's established positions.
    for (const extra of [0, 14, 30, 50, 76].filter((offset) => offset <= node.maxOffset)) {
      const dx = node.radius + w / 2 + 9 + extra
      const dy = node.radius + h / 2 + 9 + extra
      const below = { x: node.x, y: node.y + dy }
      const right = { x: node.x + dx, y: node.y }
      const left = { x: node.x - dx, y: node.y }
      // Keep vertical paths clear and mirror the labels of the two branches.
      if (!node.preferSide) candidates.push(below, right, left)
      else if (node.x < width / 2) candidates.push(left, right, below)
      else candidates.push(right, left, below)
      candidates.push(
        { x: node.x, y: node.y - dy },
        { x: node.x + dx * .8, y: node.y + dy * .8 },
        { x: node.x - dx * .8, y: node.y + dy * .8 },
        { x: node.x + dx * .8, y: node.y - dy * .8 },
        { x: node.x - dx * .8, y: node.y - dy * .8 },
      )
    }
    for (const point of candidates) {
      const box = boxAt(point.x, point.y, w, h)
      if (!inView(box) || occupied.some((b) => overlaps(box, b)) || visible.some((n) => n.id !== node.id && hitsNode(box, n))) continue
      occupied.push(box)
      nodeLabels.push({ ...box, id: node.id, text: node.text, centerX: point.x, centerY: point.y, node })
      break
    }
  }
  const byId = new Map(nodes.map((n) => [n.id, n]))
  for (const edge of [...edges].sort((a, b) => Number(b.active) - Number(a.active) || a.id.localeCompare(b.id, 'en'))) {
    const source = byId.get(edge.source), target = byId.get(edge.target)
    if (!source || !target) continue
    const dx = target.x - source.x, dy = target.y - source.y
    const distance = Math.hypot(dx, dy) || 1
    let placed = false
    for (const fraction of [.5, .35, .65, .25, .75]) {
      for (const offset of [-12, 12, -24, 24, -36, 36, -48, 48]) {
        const x = source.x + dx * fraction - dy / distance * offset
        const y = source.y + dy * fraction + dx / distance * offset
        const box = boxAt(x, y, edge.width + 8, 18)
        if (!inView(box) || occupied.some((b) => overlaps(box, b)) || visible.some((n) => hitsNode(box, n))) continue
        occupied.push(box)
        edgeLabels.push({ ...box, id: edge.id, text: edge.text, centerX: x, centerY: y, active: edge.active })
        placed = true
        break
      }
      if (placed) break
    }
    // An edge without free label space keeps its line; never cover a node name.
  }
  return { nodes: nodeLabels, edges: edgeLabels }
}
