import { computed, reactive, ref, shallowReactive } from 'vue'
import { api, asGraphNode, idPath, type Graph, type GraphEdge, type GraphNode } from './api'
import { isRegion, loadRegionSpeciesGroups, regionEdges } from './search'

export const relationLabels = { taxonomy: '分类', reported: '报告分布', uncertain: '不确定分布' }
type Relation = keyof typeof relationLabels

async function neighbors(node: GraphNode, taxonomy: Graph, signal: AbortSignal): Promise<Graph> {
  const id = node.id
  if (node.type === 'Species') {
    const graph = await api<Graph>(`/species/${idPath(id)}/graph?include=taxonomy,regions`, signal)
    // Reveal one hop at a time. Higher ranks can be opened from the genus.
    return { ...graph, edges: graph.edges.filter(edge => edge.source === id) }
  }
  if (isRegion(node)) {
    const groups = await loadRegionSpeciesGroups(id, signal)
    return { nodes: [node, ...groups.flatMap(group => group.members.map(asGraphNode))], edges: regionEdges(id, groups) }
  }
  return { nodes: taxonomy.nodes, edges: taxonomy.edges.filter(e => e.source === id || e.target === id) }
}

export function createLocalGraph(center: GraphNode, taxonomy: Graph) {
  const selectedId = ref(center.id)
  const relations = reactive(new Set<Relation>(['taxonomy', 'reported', 'uncertain']))
  const pinned = shallowReactive(new Map<string, GraphNode>())
  const expanded = shallowReactive(new Map<string, Graph>())
  const pending = shallowReactive(new Map<string, AbortController>())
  const failed = reactive(new Set<string>())
  const cache = new Map<string, Graph>()

  // Traverse only branches reachable from the center or a pin. A shared node
  // survives as long as any open branch reaches it, including through cycles.
  function collect(filter: boolean): Graph {
    const nodes = new Map([[center.id, center], ...pinned])
    const edges = new Map<string, GraphEdge>()
    let truncated = false
    for (const id of nodes.keys()) {
      const branch = expanded.get(id)
      if (!branch) continue
      if (branch.truncated) truncated = true
      const byId = new Map(branch.nodes.map(n => [n.id, n]))
      for (const edge of branch.edges) {
        const kind = edge.type === 'CHILD_OF' ? 'taxonomy' : edge.presenceQualifier ?? 'reported'
        if (filter && !relations.has(kind)) continue
        const other = byId.get(edge.source === id ? edge.target : edge.source)
        if (!other) continue
        if (!nodes.has(other.id)) nodes.set(other.id, other)
        edges.set(JSON.stringify([edge.source, edge.target, kind]), edge)
      }
    }
    return { centerId: center.id, nodes: [...nodes.values()], edges: [...edges.values()], truncated }
  }
  const graph = computed(() => collect(true))
  const selected = computed(() => graph.value.nodes.find(n => n.id === selectedId.value) ?? center)

  function cancel(id: string) {
    pending.get(id)?.abort()
    pending.delete(id)
  }
  function prune() {
    // Temporarily filtered branches should come back when their type is enabled.
    const reachable = new Set(collect(false).nodes.map(n => n.id))
    for (const id of expanded.keys()) if (!reachable.has(id)) expanded.delete(id)
    for (const id of pending.keys()) if (!reachable.has(id)) cancel(id)
    for (const id of failed) if (!reachable.has(id)) failed.delete(id)
    selectedId.value = selected.value.id
  }

  async function expand(node: GraphNode) {
    const id = node.id
    if (pending.has(id) || expanded.has(id)) return
    const request = new AbortController()
    pending.set(id, request)
    failed.delete(id)
    try {
      const branch = cache.get(id) ?? await neighbors(node, taxonomy, request.signal)
      if (request.signal.aborted) return
      cache.set(id, branch)
      expanded.set(id, branch)
    } catch {
      if (!request.signal.aborted) failed.add(id)
    } finally {
      if (pending.get(id) === request) pending.delete(id)
    }
  }
  function toggle(node: GraphNode) {
    selectedId.value = node.id
    if (pending.has(node.id)) cancel(node.id)
    else if (expanded.delete(node.id)) prune()
    else void expand(node)
  }
  function togglePin(node: GraphNode) {
    if (pinned.delete(node.id)) prune()
    else pinned.set(node.id, node)
  }
  function toggleRelation(kind: Relation) {
    if (!relations.delete(kind)) relations.add(kind)
    selectedId.value = selected.value.id
  }
  function dispose() {
    for (const id of pending.keys()) cancel(id)
  }

  void expand(center)
  return reactive({ center, graph, relations, pinned, expanded, pending, failed, selected, selectedId,
    toggle, togglePin, toggleRelation, dispose })
}

export type LocalGraph = ReturnType<typeof createLocalGraph>
