<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch, watchEffect } from 'vue'
import plusIcon from '../assets/icons/plus.svg'
import minusIcon from '../assets/icons/minus.svg'
import fitIcon from '../assets/icons/viewfinder.svg'
import { createGraphAudio } from '../lib/graphAudio'
import { useIdleOrbit } from '../lib/useIdleOrbit'
import type { Relationship } from '../lib/relationship'
import { animatePath, pathFrame, relationshipLayout } from '../lib/relationshipLayout'
import { beginGraphSwitch, type SwitchFrame } from '../lib/graphSwitch'
import GraphSwitchEffects from './GraphSwitchEffects.vue'
import { GraphCamera } from '../lib/graphCamera'
import { createRenderer } from '../lib/graphRenderer'
import { projectScene, edgePath, selectionDim } from '../lib/graphScene'
import { placeLabels, type PlacedLabel } from '../lib/graphLabels'
import type { LocalGraph } from '../lib/localGraph'
import { localLayout } from '../lib/localLayout'
import { isRegion } from '../lib/search'
import type { Graph } from '../lib/api'
import { edgeLabels } from '../lib/graphModes'
import { typeLabels } from '../lib/api'
import { createLayout, type PositionedNode, type PositionedLink as Link } from '../lib/graphLayout'

function iconMask(url: string) {
  return { '--control-icon': `url(${JSON.stringify(url)})` }
}

const props = withDefaults(defineProps<{ agentControlVisible?: boolean; graph: Graph; local?: LocalGraph; highlighted?: Set<string>; viewKey: string; pickedIds: string[]; exploring?: boolean; relationship?: Relationship; theme: string; ready: boolean; topInset?: number; occlusionHeight?: number }>(), {
  topInset: 0, occlusionHeight: 0,
})
const emit = defineEmits<{ pick: [id?: string]; interact: []; 'resources-ready': []; 'header-overlap': [overlaps: boolean]; 'background-species': [id: string | undefined]; 'selected-species': [id: string | undefined]; 'selected-node': [id: string | undefined, previousId: string | undefined] }>()
const surface = ref<HTMLElement>()
const width = ref(800),
  height = ref(700)
const horizontalControls = computed(() => props.exploring && width.value <= 600 && height.value >= 350)
const nodes = shallowRef<PositionedNode[]>([]), links = shallowRef<Link[]>([])
const { preloadSounds, playSwitchSound, unlockInteractionAudio, closeAudioOutput, playModeToggleSound, playSidebarSound, playSnowLeopardSound,
  playButtonClickSound, playLinkClickSound, playNodeMouseEnterSound, playInteractionSound, stopInteractionSound, stopMove } = createGraphAudio()
const canvas = ref<HTMLCanvasElement>()
const renderer = shallowRef<ReturnType<typeof createRenderer>>()
const revision = ref(0)
const rig: GraphCamera = new GraphCamera(() => revision.value++, playInteractionSound, stopInteractionSound, () => resetIdleOrbit())
function restoreRenderer() {
  renderer.value = createRenderer(canvas.value!)
}
function loseRenderer(event: Event) {
  event.preventDefault()
  renderer.value = undefined
}
const hovered = ref<string>()
const pointerHoveredId = ref<string>()
const dragging = ref(false)
const selected = ref<string>()
const activeLocal = computed(() => props.exploring ? undefined : props.local)
const picked = computed(() => new Set(props.pickedIds))
const agentHighlights = shallowRef(new Set<string>())
const previewed = ref<string>()
let restoreSearchView: (() => void) | undefined
const pointerActive = ref(false)
const resetIdleOrbit = useIdleOrbit(rig, () => props.ready && nodes.value.length > 0,
  () => !!hovered.value || !!pointerHoveredId.value || !!selected.value || !!picked.value.size || pointerActive.value)
const selectedSpeciesId = computed(() => nodes.value.find(node => node.id === selected.value && node.type === 'Species')?.id)
const backgroundSpeciesId = computed(() => {
  if (props.local || props.exploring || picked.value.size) return
  const hoveredSpecies = nodes.value.find(node => node.id === pointerHoveredId.value && node.type === 'Species')
  return selectedSpeciesId.value ?? hoveredSpecies?.id
})
watch(backgroundSpeciesId, id => emit('background-species', id), { immediate: true })
watch(selectedSpeciesId, id => emit('selected-species', id), { immediate: true })
const selectedTaxonId = computed(() => nodes.value.find(node => node.id === selected.value && ['Family', 'Subfamily', 'Genus', 'Species'].includes(node.type))?.id)
watch(selected, (id, previousId) => emit('selected-node', id, previousId))
watch(selectedTaxonId, (id, previousId) => {
  if (!!id !== !!previousId) void playSidebarSound(!!id)
}, { immediate: true })
function enterNode(node: PositionedNode) {
  if (active.value !== node.id && !pointerActive.value) void playNodeMouseEnterSound()
  hovered.value = node.id
  pointerHoveredId.value = node.id
  emit('interact')
}
function leaveNode() {
  hovered.value = undefined
  pointerHoveredId.value = undefined
}
// Restore the view from before exploration after the overlay closes.
// Resizing the surface first also handles an orientation change while exploring.
let restoreView: ReturnType<GraphCamera['captureView']> | undefined
watch(() => props.exploring, open => {
  if (open) restoreView = rig.captureView()
}, { flush: 'sync' })
watch(() => props.exploring, open => {
  if (open) return
  resizeSurface()
  restoreView?.(false)
  restoreView = undefined
  resetIdleOrbit()
}, { flush: 'post' })
const pathLayout = computed(() => props.relationship && relationshipLayout(props.relationship, nodes.value))
const viewNodes = computed(() => pathLayout.value?.nodes ?? nodes.value)
const elapsed = ref(0)
watch(pathLayout, (layout, previous, onCleanup) => {
  leaveNode()
  rig.setSubjects(viewNodes.value)
  if (props.exploring) fit()
  if (layout) {
    const cancel = animatePath(layout, !previous, time => { elapsed.value = time })
    if (cancel) onCleanup(cancel)
  }
})
const singleSelection = computed(() => !props.exploring && !previewed.value && !picked.value.size
  ? selectedTaxonId.value : undefined)
const panorama = shallowRef<ReturnType<typeof createLayout>>()
const switchFrame = shallowRef<SwitchFrame>()
// 远景时让柔光替代节点原有的描边光圈。
const haloOpacity = computed(() => 1 - (switchFrame.value?.atmosphere ?? 0))
const active = computed(() => panorama.value ? undefined : props.relationship?.common.id ?? previewed.value ?? singleSelection.value ?? hovered.value ?? selected.value ?? multiHighlighted.value?.values().next().value)
const multiHighlighted = computed(() =>
  !panorama.value && agentHighlights.value.size && !pathLayout.value && !previewed.value && !singleSelection.value && !hovered.value && !selected.value
    ? agentHighlights.value
    : undefined
)
// Keep all agent targets visible without changing the user's applied filters.
const filterIds = computed(() => props.highlighted && multiHighlighted.value
  ? new Set([...props.highlighted, ...multiHighlighted.value])
  : props.highlighted)
const scene = computed(() => {
  void revision.value
  if (panorama.value) {
    return projectScene(rig, panorama.value.nodes, panorama.value.links, undefined, undefined, connected.value, props.theme === 'light')
  }
  const frame = pathLayout.value && pathFrame(pathLayout.value, links.value, elapsed.value)
  return projectScene(rig, frame?.nodes ?? nodes.value, frame?.links ?? links.value,
    active.value, singleSelection.value, connected.value, props.theme === 'light', frame?.intensity, filterIds.value, multiHighlighted.value)
})
const camera = computed(() => scene.value.plane)
const markedPoints = computed(() => scene.value.points.filter(({ node }) =>
  picked.value.size ? picked.value.has(node.id)
    : activeLocal.value?.pinned.has(node.id) || activeLocal.value?.selectedId === node.id))
const connected = computed(() => {
  if (panorama.value) return new Set<string>()
  if (pathLayout.value) return new Set(pathLayout.value.levels.keys())
  // Keep the selected node's incident edges lit without lighting their other endpoints.
  if (singleSelection.value && props.viewKey === 'taxonomy') return new Set([singleSelection.value])
  if (multiHighlighted.value) return new Set([...picked.value, ...multiHighlighted.value])
  return connectedIds(active.value)
})
function connectedIds(id?: string) {
  const set = new Set(picked.value)
  if (!id) return set
  set.add(id)
  props.graph.edges.forEach((e) => {
    if (e.source === id || e.target === id) {
      set.add(e.source)
      set.add(e.target)
    }
  })
  return set
}
watchEffect(() => {
  renderer.value?.draw(width.value, height.value, scene.value.points, scene.value.edges,
    active.value, connected.value, rig.focus, scene.value.blurScale, multiHighlighted.value, haloOpacity.value)
})
watch(() => props.theme, () => {
  renderer.value?.palette()
  revision.value++
}, { flush: 'post' })
watch([selected, nodes], () => rig.focusOn(nodes.value.find(node => node.id === (previewed.value ?? selected.value))))
function filtered(id: string) {
  return !panorama.value && !!filterIds.value && !filterIds.value.has(id) && active.value !== id
}
function labelStyle(id: string) {
  const point = scene.value.byId.get(id)!
  const opacity = Math.min(1, point.opacity * 1.12) * (1 - point.blur * .08)
  if (filtered(id)) return { opacity: opacity * .12 }
  const muted = active.value && !connected.value.has(id) && selected.value !== id
  return { opacity: muted ? opacity * (singleSelection.value ? selectionDim : .16) : opacity }
}
function leaderStart(label: PlacedLabel) {
  const node = label.node!
  const dx = label.centerX - node.x, dy = label.centerY - node.y
  const fraction = (node.radius + 3) / Math.hypot(dx, dy)
  return { x: node.x + dx * fraction, y: node.y + dy * fraction }
}
const textWidths = new Map<string, number>()
let textContext: CanvasRenderingContext2D | null | undefined
function textWidth(text: string, size: number, weight: number) {
  const key = `${size}:${weight}:${text}`
  if (!textWidths.has(key)) {
    textContext ??= document.createElement('canvas').getContext('2d')
    if (textContext) textContext.font = `${weight} ${size}px ${getComputedStyle(surface.value ?? document.documentElement).fontFamily}`
    textWidths.set(key, (textContext?.measureText(text).width ?? text.length * size) + (size >= 15 ? text.length : 0))
  }
  return textWidths.get(key)!
}
// Two qualifiers for the same species share a line on screen. Keep that
// distinction readable on the species itself, even when edge labels collide.
const countryNotes = computed(() => {
  const notes = new Map<string, string>()
  const center = props.graph.centerId
  if (!center || props.exploring) return notes
  for (const edge of props.graph.edges) {
    if (edge.target !== center || edge.type !== 'REPORTED_IN') continue
    const note = edge.presenceQualifier === 'uncertain' ? '不确定分布' : '报告分布'
    notes.set(edge.source, notes.has(edge.source) ? '报告及不确定分布' : note)
  }
  return notes
})
const labels = computed(() => {
  if (panorama.value) return { nodes: [], edges: [] }
  const detailZoom = scene.value.zoom
  const screenNodes = scene.value.points.map(({ node, x, y, scale }) => {
    const focused = picked.value.has(node.id) || activeLocal.value?.selectedId === node.id ||
      !!multiHighlighted.value?.has(node.id) || node.id === hovered.value || node.id === selected.value ||
      (pathLayout.value && connected.value.has(node.id) && (node.type === 'Species' || node.id === active.value))
    const screenRadius = node.radius * scale
    const hub = node.id === props.graph.centerId || node.type === 'ConservationStatus' || node.type === 'Source' || node.type === 'DatasetRelease' ||
      (node.type === 'Continent' && props.viewKey !== 'taxonomy') || (node.type === 'Species' && node.radius > 20)
    const labelVisible = screenRadius >= 2 || detailZoom >= 1 || focused || hub ||
      node.type === 'Family' || node.type === 'Subfamily'
    const size = node.type === 'Family' ? 16 : (node.type === 'Subfamily' || hub) ? 15 : 12
    const note = countryNotes.value.get(node.id)
    const text = note && note !== '报告分布' ? `${node.label}（${note}）` : node.label
    return {
      id: node.id, text, type: node.type,
      x, y,
      radius: screenRadius,
      labelVisible,
      preferSide: !!pathLayout.value && node.type !== 'Species',
      maxOffset: 76,
      fontSize: size, width: textWidth(text, size, size >= 15 ? 600 : 500),
      priority: node.id === active.value ? 100 : focused ? 90 : props.highlighted?.has(node.id) ? 70 : connected.value.has(node.id) ? 50 :
        node.type === 'Family' ? 40 : node.type === 'Subfamily' || hub ? 30 : node.type === 'Genus' ? 20 : 10,
    }
  })
  const labelCandidates = new Set(screenNodes.filter((node) => node.labelVisible).map((node) => node.id))
  const countryFocused = countryNotes.value.size > 0 && active.value === props.graph.centerId
  const screenEdges = countryFocused ? [] : scene.value.edges.flatMap(({ link, source, target, active, filtered }, index) => {
    if (filtered) return []
    if (pathLayout.value && (!active || (link.kind === 'CHILD_OF' && detailZoom < 1.65))) return []
    if (!active && (detailZoom < 1.65 || !labelCandidates.has(source.node.id) || !labelCandidates.has(target.node.id))) return []
    const text = link.uncertain ? '分布待确认' : edgeLabels[link.kind]
    return [{ id: String(index), source: source.node.id, target: target.node.id,
      text, width: textWidth(text, 10, 400), active }]
  })
  const controlMargin = width.value <= 600 ? 16 : 24
  const controlWidth = 50, controlHeight = 134 + (props.agentControlVisible ? 62 : 0)
  if (horizontalControls.value) {
    return placeLabels(screenNodes, screenEdges, width.value, height.value, [
      { x: (width.value - controlHeight) / 2 - 6, y: 74, width: controlHeight + 12, height: controlWidth + 12 },
    ])
  }
  const reserved = [{
    x: controlMargin - 6, y: height.value - controlMargin - controlHeight - 6,
    width: controlWidth + 12, height: controlHeight + 12,
  }]
  if (!props.local && !props.exploring && !picked.value.size && props.viewKey !== 'taxonomy' && props.viewKey !== 'association') {
    const w = Math.min(280, width.value - 90)
    reserved.push({ x: (width.value - w) / 2 + (width.value <= 600 ? 28 : 0), y: height.value - 78, width: w, height: 78 })
  }
  if (!props.exploring && picked.value.size >= 2) {
    reserved.push({ x: width.value / 2 + (width.value <= 380 ? 32 : 0) - 121, y: height.value - controlMargin - 48, width: 242, height: 54 })
  }
  return placeLabels(screenNodes, screenEdges, width.value, height.value, reserved)
})
// Screen-space geometry follows camera animation and node dragging without DOM reads.
const headerOverlap = computed(() => {
  const barHeight = Math.min(props.occlusionHeight, height.value)
  if (barHeight <= 0) return false
  const intersectsLine = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    let start = 0, end = 1
    for (const [origin, delta, limit] of [[a.x, b.x - a.x, width.value], [a.y, b.y - a.y, barHeight]] as const) {
      if (delta === 0) {
        if (origin < 0 || origin > limit) return false
      } else {
        const first = -origin / delta, last = (limit - origin) / delta
        start = Math.max(start, Math.min(first, last))
        end = Math.min(end, Math.max(first, last))
        if (start > end) return false
      }
    }
    return true
  }
  if (scene.value.points.some(p => {
    const radius = (p.node.radius + (p.node.type !== 'Species' || active.value === p.node.id ? 7 : 1)) * p.scale
    return Math.hypot(p.x - Math.max(0, Math.min(width.value, p.x)),
      p.y - Math.max(0, Math.min(barHeight, p.y))) < radius
  })) return true
  if (scene.value.edges.some(edge => intersectsLine(edge.source, edge.target))) return true
  return [...labels.value.nodes, ...labels.value.edges].some((label) =>
    label.x < width.value && label.x + label.width > 0 && label.y < barHeight && label.y + label.height > 0 ||
    label.node && Math.hypot(label.centerX - label.node.x, label.centerY - label.node.y) > label.node.radius + label.height + 12 &&
      intersectsLine(label.node, { x: label.centerX, y: label.centerY }))
})
watch(headerOverlap, (overlaps) => emit('header-overlap', overlaps), { immediate: true })

function keyboard(event: KeyboardEvent) {
  const step = 40
  switch (event.key) {
    case '+': case '=': zoomBy(1.2); break
    case '-': case '_': zoomBy(1 / 1.2); break
    case '0': case 'Home': fit(); break
    case 'ArrowLeft': rig.pan(step, 0, true); break
    case 'ArrowRight': rig.pan(-step, 0, true); break
    case 'ArrowUp': rig.pan(0, step, true); break
    case 'ArrowDown': rig.pan(0, -step, true); break
    case 'Escape': hovered.value = undefined; selected.value = undefined; break
    default: return
  }
  event.preventDefault()
  emit('interact')
}
function fit() {
  rig.fit(viewNodes.value)
}
function focusNode(id: string, focusSurface = false) {
  if (props.exploring) return
  const node = nodes.value.find(n => n.id === id)
  if (!node) return
  if (focusSurface) surface.value?.focus({ preventScroll: true })
  leaveNode()
  if (props.local) {
    cancelLocalClick(id)
    props.local.selectedId = id
  } else selected.value = id
  const neighbors = isRegion(node) ? connectedIds(id) : undefined
  rig.locate(node, neighbors ? nodes.value.filter(n => neighbors.has(n.id) && n !== node) : [])
}
function startSearchPreview() {
  restoreSearchView = rig.captureView()
}
function previewNode(id?: string) {
  if (!id) {
    if (previewed.value) {
      previewed.value = undefined
      restoreSearchView?.()
    }
    return
  }
  const node = nodes.value.find(n => n.id === id)
  if (!node || !restoreSearchView) return
  previewed.value = id
  const region = node.type === 'Country' || node.type === 'Continent'
  rig.locate(node, region ? nodes.value.filter(n => connected.value.has(n.id) && n !== node) : [])
}
function endSearchPreview(commit = false) {
  if (!commit) previewNode()
  previewed.value = undefined
  restoreSearchView = undefined
}
let previousGraph: Graph | undefined
let previousKey: string | undefined
let endTransition: (() => void) | undefined
function transitionNodes(before: PositionedNode[], after: PositionedNode[]) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const old = new Map(before.map(n => [n.id, n]))
  const moves = after.flatMap(node => {
    const start = old.get(node.id)
    return start ? [{ node, start, end: { ...node } }] : []
  })
  if (!moves.length) return
  let frame: number
  const startTime = performance.now()
  function update(now: number) {
    const remaining = Math.max(0, 1 - Math.max(0, now - startTime) / 420) ** 3
    for (const { node, start, end } of moves) {
      for (const axis of ['x', 'y', 'z'] as const) node[axis] = end[axis] + (start[axis] - end[axis]) * remaining
    }
    revision.value++
    if (remaining) frame = requestAnimationFrame(update)
    else endTransition = undefined
  }
  update(startTime)
  endTransition = () => {
    cancelAnimationFrame(frame)
    update(startTime + 420)
  }
}
let prepared: ReturnType<typeof createLayout> | undefined
let stopFlight: AbortController | undefined
function prepareGraphSwitch(graph: Graph, signal: AbortSignal) {
  if (!nodes.value.length || !graph.nodes.length || props.local || props.exploring ||
    matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const destination = createLayout(graph)
  return async (commit: () => void) => {
    endTransition?.()
    leaveNode()
    stopInteractionSound()
    const trigger = document.activeElement
    stopFlight = new AbortController()
    const animation = AbortSignal.any([signal, stopFlight.signal])
    const graphHeight = Math.max(1, height.value - props.topInset)
    const flight = beginGraphSwitch(rig, { nodes: nodes.value, links: links.value }, width.value, graphHeight,
      animation, layout => {
        panorama.value = layout
        if (!layout) stopFlight = undefined
      }, playSwitchSound, frame => { switchFrame.value = frame })
    await flight.panTo(destination)
    if (signal.aborted) return
    prepared = destination
    panorama.value = undefined
    commit()
    await nextTick()
    if (animation.aborted) return
    if (document.activeElement === trigger || document.activeElement === document.body) focusSurface()
    await flight.zoomIn()
    if (!animation.aborted) stopFlight = undefined
  }
}
function layout() {
  endTransition?.()
  const previous = nodes.value
  const initial = !previous.length
  const switched = previousKey !== props.viewKey
  previousKey = props.viewKey
  const arriving = !!prepared
  const next = prepared ?? (props.local ? localLayout(props.graph, switched ? [] : previous)
    : switched ? createLayout(props.graph) : createLayout(props.graph, previous, previousGraph))
  prepared = undefined
  previousGraph = { nodes: props.graph.nodes.map((n) => ({ ...n })), edges: props.graph.edges.map((e) => ({ ...e })) }
  rig.setSubjects(next.nodes)
  nodes.value = next.nodes
  links.value = next.links
  if (!nodes.value.some((n) => n.id === selected.value)) selected.value = undefined
  if (!nodes.value.some(n => n.id === hovered.value)) hovered.value = undefined
  if (!nodes.value.some(n => n.id === pointerHoveredId.value)) pointerHoveredId.value = undefined
  if (props.local) {
    if (switched) leaveNode()
    if (!props.exploring && (switched || previous.length !== next.nodes.length)) rig.fit(next.nodes, !initial)
  } else if (initial || switched) {
    leaveNode()
    rig.fit(nodes.value, !initial && !arriving)
    // Frame the final country layout before animation restores the old coordinates.
    if (props.graph.centerId) focusNode(props.graph.centerId)
    if (!initial && !arriving) transitionNodes(previous, next.nodes)
  }
}
function zoomBy(factor: number, x?: number, y?: number) {
  const anchor = x === undefined || y === undefined ? undefined :
    [...scene.value.points].reverse().find(p => Math.hypot(p.x - x, p.y - y) <= Math.max(14, p.node.radius * p.scale))
  rig.zoomBy(factor, x, y, anchor?.node, viewNodes.value)
}
function wheel(event: WheelEvent) {
  emit('interact')
  const box = surface.value!.getBoundingClientRect()
  const delta = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? height.value : 1)
  zoomBy(
    Math.exp(-delta * 0.0015),
    event.clientX - box.left,
    event.clientY - box.top,
  )
}
const pointers = new Map<number, { x: number; y: number }>()
let gesture:
  { x: number; y: number; node?: PositionedNode; rotate: boolean; moved: boolean; started: number } | undefined
let pinchDistance = 0
function pointerDown(event: PointerEvent, node?: PositionedNode) {
  endTransition?.()
  const rotate = event.shiftKey || event.button === 2
  if (event.button !== 0 && !rotate) return
  pointerActive.value = true
  emit('interact')
  rig.interruptMove()
  const capture = event.currentTarget as Element
  capture.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size === 2) {
    stopInteractionSound()
    const [a, b] = [...pointers.values()]
    pinchDistance = Math.hypot(a!.x - b!.x, a!.y - b!.y)
    if (gesture) {
      gesture.moved = true
      gesture.node = undefined
    }
    return
  }
  gesture = { x: event.clientX, y: event.clientY, node, rotate, moved: false, started: event.timeStamp }
}
function pointerMove(event: PointerEvent) {
  if (!pointers.has(event.pointerId) || !gesture) return
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()],
      distance = Math.hypot(a!.x - b!.x, a!.y - b!.y),
      box = surface.value!.getBoundingClientRect()
    if (pinchDistance)
      zoomBy(
        distance / pinchDistance,
        (a!.x + b!.x) / 2 - box.left,
        (a!.y + b!.y) / 2 - box.top,
      )
    pinchDistance = distance
    return
  }
  const dx = event.clientX - gesture.x,
    dy = event.clientY - gesture.y
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return
  if (dx === 0 && dy === 0) return
  gesture.moved = true
  dragging.value = true
  playInteractionSound('move')
  if (gesture.rotate) rig.rotate(dx, dy)
  else if (gesture.node) {
    if (!activeLocal.value?.pinned.has(gesture.node.id)) rig.drag(gesture.node, dx, dy)
  } else rig.pan(dx, dy)
  gesture.x = event.clientX
  gesture.y = event.clientY
}
function togglePin(node: PositionedNode) {
  const local = activeLocal.value
  if (!local) return
  local.selectedId = node.id
  local.togglePin(node)
}
function togglePick(id: string) {
  if (props.exploring) return
  if (selectedTaxonId.value) selected.value = undefined
  emit('pick', id)
}
function toggleNodeSelection(id?: string) {
  if (props.exploring) return
  if (props.local && id) {
    const node = nodes.value.find(n => n.id === id)
    if (node) props.local.toggle(node)
    return
  }
  if (picked.value.size) emit('pick')
  agentHighlights.value = new Set()
  selected.value = id === selected.value ? undefined : id
  if (id === 'mdd:1006024') void playSnowLeopardSound()
}
// Defer branch changes so the first click of a double-click cannot move
// the target or start a request. Keep clicks on different nodes independent.
const localClicks = new Map<string, number>()
let tappedId: string | undefined
function cancelLocalClick(id: string) {
  window.clearTimeout(localClicks.get(id))
  localClicks.delete(id)
}
function clearLocalClicks() {
  for (const id of localClicks.keys()) cancelLocalClick(id)
  tappedId = undefined
}
watch(activeLocal, clearLocalClicks)
function clickLocal(event: MouseEvent, node: PositionedNode) {
  const local = activeLocal.value
  if (!local || tappedId !== node.id || event.detail > 1) return
  cancelLocalClick(node.id)
  localClicks.set(node.id, window.setTimeout(() => {
    localClicks.delete(node.id)
    if (nodes.value.includes(node)) local.toggle(node)
  }, 320))
}
function pointerUp(event: PointerEvent) {
  if (!pointers.has(event.pointerId)) return
  tappedId = undefined
  if (event.type !== 'pointerup') rig.interruptMove()
  if (event.type === 'pointerup' && pointers.size === 1 && gesture && !gesture.moved) {
    const longPress = event.pointerType === 'touch' && event.timeStamp - gesture.started >= 450
    if (activeLocal.value && event.button === 2 && event.shiftKey && gesture.node) togglePin(gesture.node)
    else if ((event.button === 2 || longPress) && gesture.node) togglePick(gesture.node.id)
    else if (activeLocal.value && gesture.node && !gesture.rotate) tappedId = gesture.node.id
    else if (!gesture.rotate) toggleNodeSelection(gesture.node?.id)
  }
  pointers.delete(event.pointerId)
  if (event.type !== 'pointerup') stopInteractionSound()
  else if (!gesture?.rotate) stopMove()
  if (pointers.size === 1 && gesture) {
    const remaining = [...pointers.values()][0]!
    gesture.x = remaining.x
    gesture.y = remaining.y
    gesture.moved = true
    rig.interruptMove()
  }
  if (!pointers.size) {
    gesture = undefined
    dragging.value = false
    pointerActive.value = false
  }
  pinchDistance = 0
}
let observer: ResizeObserver | undefined
function cancelInteraction() {
  clearLocalClicks()
  rig.cancel()
  stopInteractionSound()
  // Safari can keep reporting running after losing its audio output in the
  // background. A fresh session on the next gesture avoids reusing that output.
  closeAudioOutput()
  pointers.clear()
  gesture = undefined
  pinchDistance = 0
  dragging.value = false
  leaveNode()
  pointerActive.value = false
}
function resizeSurface() {
  const element = surface.value
  if (!element || !element.clientWidth || !element.clientHeight) return false
  if (element.clientWidth === width.value && element.clientHeight === height.value) return false
  width.value = element.clientWidth
  height.value = element.clientHeight
  rig.resize(width.value, height.value, horizontalControls.value ? 140 : props.topInset)
  return true
}
function visibilityChanged() {
  if (document.hidden) cancelInteraction()
}
onMounted(() => {
  // Decode ahead of the first gesture; resume the context from user input.
  void preloadSounds().then(() => emit('resources-ready'))
  window.addEventListener('blur', cancelInteraction)
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) {
    document.addEventListener(type, unlockInteractionAudio, true)
  }
  document.addEventListener('visibilitychange', visibilityChanged)
  observer = new ResizeObserver(() => {
    if (resizeSurface()) {
      stopFlight?.abort()
      rig.fit(viewNodes.value, false)
    }
  })
  restoreRenderer()
  width.value = surface.value!.clientWidth
  height.value = surface.value!.clientHeight
  rig.resize(width.value, height.value, horizontalControls.value ? 140 : props.topInset)
  observer.observe(surface.value!)
  layout()
})
watch([() => props.graph, () => props.viewKey], layout)
watch(() => props.graph.centerId, id => {
  if (!props.local && id && id !== selected.value) focusNode(id)
})
onBeforeUnmount(() => {
  stopFlight?.abort()
  endTransition?.()
  renderer.value?.dispose()
  observer?.disconnect()
  window.removeEventListener('blur', cancelInteraction)
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) {
    document.removeEventListener(type, unlockInteractionAudio, true)
  }
  document.removeEventListener('visibilitychange', visibilityChanged)
  cancelInteraction()
})
function focusSurface() {
  surface.value?.focus({ preventScroll: true })
}
function highlightNodes(ids?: string[], focusId?: string) {
  agentHighlights.value = new Set(ids)
  if (focusId) {
    const node = nodes.value.find(n => n.id === focusId)
    if (node) rig.locate(node, [])
  }
}
function clearSelection() {
  agentHighlights.value = new Set()
  selected.value = undefined
  focusSurface()
}
defineExpose({ prepareGraphSwitch, focusSurface, focusNode, highlightNodes, startSearchPreview, previewNode, endSearchPreview, fit, zoomBy, playSidebarSound, playNodeMouseEnterSound, playModeToggleSound, playButtonClickSound, playLinkClickSound, clearSelection })
</script>

<template>
  <div
    ref="surface"
    class="graph-surface"
    :inert="!!panorama"
    @pointerdown.capture="stopFlight?.abort()"
    @keydown.capture="stopFlight?.abort()"
    @wheel.capture="stopFlight?.abort()"
    :class="{ dragging }"
    tabindex="0"
    role="region"
    :aria-label="local ? '关系探索，单击或回车展开或收起节点，双击或 F 键定位，右键或 Shift 加回车多选，Shift 加右键或 P 键固定或取消固定，左键拖动节点，右键拖动旋转，Esc 清空多选或返回上一级' : '交互图谱，滚轮或双指缩放，拖动平移，右键单击或 Shift 加回车多选节点，右键或 Shift 拖动旋转，双击节点定位；加减键缩放，方向键平移，0 键复位'"
    @dblclick.self="fit"
    @contextmenu.prevent
    @keydown="keyboard"
    @wheel.prevent="wheel"
    @pointerdown="pointerDown($event)"
    @pointermove="pointerMove"
    @pointerup="pointerUp"
    @pointercancel="pointerUp"
    @lostpointercapture="pointerUp"
  >
    <GraphSwitchEffects v-if="switchFrame" :frame="switchFrame" :width="width" :height="height"
      :top-inset="topInset" :light="theme === 'light'" :points="scene.points" :edges="scene.edges" />
    <canvas class="graph-webgl" ref="canvas" aria-hidden="true"
      @webglcontextlost="loseRenderer" @webglcontextrestored="restoreRenderer" />
    <svg
      class="graph-svg"
      :class="{ accelerated: renderer }"
      @dblclick.self="fit"
      :viewBox="`0 0 ${width} ${height}`"
      aria-label="猫科动物交互式知识图谱"
    >
      <g
        class="graph-camera"
        :transform="`translate(${camera.x},${camera.y}) scale(${camera.scale})`"
      >
        <g class="graph-edges">
          <g
            v-for="(edge, index) in scene.edges"
            :key="index"
            v-memo="[renderer, active, edge.link, edge.active, edge.filtered, renderer ? null : edge]"
            class="graph-edge" :data-relation="edge.link.kind"
            :class="{
              'edge-backbone': edge.backbone,
              'edge-active': edge.active,
              'edge-muted': edge.filtered || (active && !edge.active),
            }"
          >
            <path
              :d="renderer ? undefined : edgePath(edge, camera)"
              :style="renderer ? undefined : { opacity: (edge.source.opacity + edge.target.opacity) * (relationship ? .47 : .32),
                filter: 'blur(' + (edge.source.blur + edge.target.blur) / (2 * camera.scale) + 'px)' }"
              :class="{ 'edge-uncertain': edge.link.uncertain }"
            />

          </g>
        </g>
        <g
          v-for="{ node, x, y, scale, nodeOpacity, blur, depth } in scene.points"
          :key="node.id"
          class="graph-node"
          :class="[
            `node-${node.type.toLowerCase()}`,
            {
              'node-active': active === node.id || multiHighlighted?.has(node.id),
              'node-pinned': activeLocal?.pinned.has(node.id),
              'node-expanded': activeLocal?.expanded.has(node.id),
              'node-picked': picked.has(node.id),
              'node-filtered': filtered(node.id),
              'node-connected': active && connected.has(node.id),
              'is-center': graph.centerId === node.id,
              'node-muted': active && !connected.has(node.id),
            },
          ]"
          :transform="`translate(${(x-camera.x)/camera.scale},${(y-camera.y)/camera.scale}) scale(${scale/camera.scale})`"
          :data-depth="depth"
          :style="renderer ? undefined : { filter: 'blur(' + blur / scale + 'px)', opacity: nodeOpacity }"
          @click="clickLocal($event, node)"
          @dblclick.stop="(!local || tappedId === node.id) && focusNode(node.id)"
          @keydown.f.prevent="focusNode(node.id)"
          @keydown.p.exact="togglePin(node)"
          role="graphics-symbol"
          tabindex="0"
          :aria-label="`${node.label}，${typeLabels[node.type]}`"
          @pointerdown.stop="pointerDown($event, node)"
          @mouseenter="enterNode(node)"
          @mouseleave="leaveNode"
          @focus="hovered = node.id"
          @blur="hovered = undefined"
          :aria-expanded="activeLocal?.expanded.has(node.id)"
          :aria-description="picked.has(node.id) ? '已多选' : activeLocal?.pinned.has(node.id) ? '已固定' : countryNotes.get(node.id)"
          @keydown.enter.prevent="$event.shiftKey ? togglePick(node.id) : toggleNodeSelection(node.id); emit('interact')"
          @keydown.space.prevent="toggleNodeSelection(node.id); emit('interact')"
        >
          <title>{{ node.label }} · {{ typeLabels[node.type] }}</title>
          <circle class="node-hit" :r="Math.max(node.radius + 5 / scale, 10 / scale)" />
          <circle
            v-if="node.type !== 'Species' || active === node.id || multiHighlighted?.has(node.id)"
            class="node-halo"
            :opacity="haloOpacity"
            :r="node.radius + 7"
          />
          <circle class="node-dot" :r="node.radius" />

        </g>
      </g>
      <g v-if="!panorama" class="path-markers" aria-hidden="true">
        <circle v-for="{ node, x, y, scale } in markedPoints" :key="node.id"
          :stroke-dasharray="activeLocal && !picked.size && !activeLocal.pinned.has(node.id) ? '3 4' : undefined"
          :cx="x" :cy="y" :r="node.radius * scale + 6" />
      </g>
      <g class="graph-labels" :opacity="switchFrame?.labels" aria-hidden="true">
        <g v-for="label in labels.nodes" :key="label.id" :style="labelStyle(label.id)"
          :class="[`node-${label.node!.type.toLowerCase()}`, {
            'node-muted': active && !connected.has(label.id),
            'node-active': active === label.id || multiHighlighted?.has(label.id),
          }]">
          <line v-if="Math.hypot(label.centerX - label.node!.x, label.centerY - label.node!.y) > label.node!.radius + label.height + 12"
            class="label-leader" :x1="leaderStart(label).x" :y1="leaderStart(label).y"
            :x2="label.centerX" :y2="label.centerY" />
          <text class="node-label" :data-node-id="label.id"
            :class="{ 'major-label': label.node!.fontSize >= 15,
              'label-inside': label.centerX === label.node!.x && label.centerY === label.node!.y }"
            :x="label.centerX" :y="label.centerY" dominant-baseline="central" text-anchor="middle"
          >{{ label.text }}</text>
        </g>
        <text v-for="label in labels.edges" :key="`edge-${label.id}`"
          class="edge-label" :class="{ 'label-active': label.active, 'label-muted': active && !label.active }"
          :x="label.centerX" :y="label.centerY" dominant-baseline="central" text-anchor="middle"
        >{{ label.text }}</text>
      </g>
    </svg>
    <div class="graph-controls-dock" :class="{ horizontal: horizontalControls }"
      @pointerdown.stop @pointerup.stop @pointermove.stop @wheel.stop @keydown.stop>
      <div
        class="graph-controls" :class="{ horizontal: horizontalControls }"
        role="group"
        aria-label="知识图谱视图控制"
        @click.capture="emit('interact')"
        @pointerdown.stop
        @pointerup.stop
        @pointermove.stop
        @wheel.stop
        @keydown.stop
      >
        <button type="button" class="graph-control" aria-label="放大视图"
          aria-describedby="zoom-in-tip" @click.stop="zoomBy(1.2)">
          <span class="graph-control-icon" aria-hidden="true" :style="iconMask(plusIcon)" />
          <span id="zoom-in-tip" class="control-tooltip" role="tooltip">放大视图</span>
        </button>
        <button type="button" class="graph-control" aria-label="缩小视图"
          aria-describedby="zoom-out-tip" @click.stop="zoomBy(1 / 1.2)">
          <span class="graph-control-icon" aria-hidden="true" :style="iconMask(minusIcon)" />
          <span id="zoom-out-tip" class="control-tooltip" role="tooltip">缩小视图</span>
        </button>
        <button type="button" class="graph-control" aria-label="适应屏幕"
          aria-describedby="fit-tip" @click.stop="fit">
          <span class="graph-control-icon" aria-hidden="true" :style="iconMask(fitIcon)" />
          <span id="fit-tip" class="control-tooltip" role="tooltip">适应屏幕</span>
        </button>
      </div>
      <slot name="controls-end" />
    </div>
  </div>
</template>
