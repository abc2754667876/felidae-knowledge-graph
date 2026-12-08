<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force'
import type { Graph, GraphNode, NodeType } from '../lib/api'
import { typeLabels } from '../lib/api'
import AppIcon from './AppIcon.vue'

const props = defineProps<{
  graph: Graph
  selectedId?: string
  showLabels: boolean
  showRelations: boolean
}>()
const emit = defineEmits<{
  select: [node: GraphNode]
  zoom: [value: number]
}>()
interface PositionedNode extends GraphNode, SimulationNodeDatum {
  x: number
  y: number
  radius: number
}
interface Link extends SimulationLinkDatum<PositionedNode> {
  kind: string
  uncertain: boolean
}
const surface = ref<HTMLElement>()
const width = ref(800),
  height = ref(700)
const nodes = ref<PositionedNode[]>([]),
  links = ref<Link[]>([])
const camera = ref({ x: 400, y: 350, scale: 1 })
const hovered = ref<string>()
const dragging = ref(false)
const radii: Record<NodeType, number> = {
  Family: 25,
  Subfamily: 19,
  Genus: 13,
  Species: 7,
  Country: 8,
  Continent: 13,
}
const connected = computed(() => {
  const set = new Set<string>()
  if (!hovered.value) return set
  set.add(hovered.value)
  props.graph.edges.forEach((e) => {
    if (e.source === hovered.value || e.target === hovered.value) {
      set.add(e.source)
      set.add(e.target)
    }
  })
  return set
})
function endpoint(value: Link['source']): PositionedNode {
  return value as PositionedNode
}
function edgePath(link: Link) {
  const s = endpoint(link.source),
    t = endpoint(link.target)
  const dx = t.x - s.x,
    dy = t.y - s.y,
    distance = Math.hypot(dx, dy) || 1
  return `M${s.x + (dx / distance) * (s.radius + 3)},${s.y + (dy / distance) * (s.radius + 3)}L${t.x - (dx / distance) * (t.radius + 5)},${t.y - (dy / distance) * (t.radius + 5)}`
}
function fit() {
  if (!nodes.value.length) return
  const left = Math.min(...nodes.value.map((n) => n.x - 65)),
    right = Math.max(...nodes.value.map((n) => n.x + 65))
  const top = Math.min(...nodes.value.map((n) => n.y - 40)),
    bottom = Math.max(...nodes.value.map((n) => n.y + 50))
  const scale = Math.min(
    (width.value - 70) / (right - left),
    (height.value - 100) / (bottom - top),
    1.5,
  )
  camera.value = {
    x: width.value / 2 - ((left + right) / 2) * scale,
    y: height.value / 2 - ((top + bottom) / 2) * scale,
    scale,
  }
  emit('zoom', Math.round(scale * 100))
}
function layout() {
  hovered.value = undefined
  const children = new Map<string, string[]>(),
    byId = new Map(props.graph.nodes.map((n) => [n.id, n]))
  props.graph.edges
    .filter((e) => e.type === 'CHILD_OF')
    .forEach((e) =>
      children.set(e.target, [...(children.get(e.target) ?? []), e.source]),
    )
  const anchors = new Map<string, { x: number; y: number }>()
  if (!props.graph.centerId) {
    const leafCount = (id: string): number =>
      (children.get(id) ?? []).reduce(
        (sum, child) => sum + leafCount(child),
        0,
      ) || 1
    function place(id: string, start: number, span: number, depth: number) {
      const angle = start + span / 2 - Math.PI / 2,
        radius = [0, 125, 295, 455][depth] ?? 455
      anchors.set(id, {
        x: Math.cos(angle) * radius,
        y: Math.sin(angle) * radius,
      })
      let cursor = start
      ;(children.get(id) ?? []).forEach((child) => {
        const part = (span * leafCount(child)) / leafCount(id)
        place(child, cursor, part, depth + 1)
        cursor += part
      })
    }
    props.graph.nodes
      .filter((n) => !props.graph.edges.some((e) => e.source === n.id))
      .forEach((n) => place(n.id, 0, Math.PI * 2, 0))
  } else {
    anchors.set(props.graph.centerId, { x: 0, y: 0 })
    const regions = props.graph.nodes.filter(
      (n) => n.type === 'Country' || n.type === 'Continent',
    )
    regions.forEach((n, i) => {
      const a = (i / regions.length) * Math.PI * 2
      anchors.set(n.id, { x: Math.cos(a) * 300, y: Math.sin(a) * 300 })
    })
    props.graph.nodes
      .filter(
        (n) =>
          n.id !== props.graph.centerId &&
          n.type !== 'Country' &&
          n.type !== 'Continent',
      )
      .forEach((n, i) => anchors.set(n.id, { x: -100 - i * 100, y: -80 }))
  }
  const positioned = props.graph.nodes.map((n) => ({
    ...n,
    ...(anchors.get(n.id) ?? { x: 0, y: 0 }),
    radius: radii[n.type],
  }))
  const graphLinks: Link[] = props.graph.edges
    .filter((e) => byId.has(e.source) && byId.has(e.target))
    .map((e) => ({
      source: e.source,
      target: e.target,
      kind: e.type,
      uncertain: e.presenceQualifier === 'uncertain',
    }))
  const simulation = forceSimulation(positioned)
    .stop()
    .force(
      'links',
      forceLink<PositionedNode, Link>(graphLinks)
        .id((n) => n.id)
        .distance(props.graph.centerId ? 155 : 110)
        .strength(0.12),
    )
    .force('charge', forceManyBody().strength(-110))
    .force(
      'collision',
      forceCollide<PositionedNode>()
        .radius((n) =>
          Math.max(n.radius + 12, Math.min(n.label.length * 5, 55)),
        )
        .iterations(3),
    )
    .force(
      'x',
      forceX<PositionedNode>((n) => anchors.get(n.id)?.x ?? 0).strength(0.3),
    )
    .force(
      'y',
      forceY<PositionedNode>((n) => anchors.get(n.id)?.y ?? 0).strength(0.3),
    )
  simulation.tick(160)
  nodes.value = positioned
  links.value = graphLinks
  fit()
}
function zoomBy(factor: number, x = width.value / 2, y = height.value / 2) {
  const old = camera.value,
    scale = Math.min(3.5, Math.max(0.15, old.scale * factor)),
    ratio = scale / old.scale
  camera.value = {
    x: x - (x - old.x) * ratio,
    y: y - (y - old.y) * ratio,
    scale,
  }
  emit('zoom', Math.round(scale * 100))
}
function wheel(event: WheelEvent) {
  const box = surface.value!.getBoundingClientRect()
  zoomBy(
    Math.exp(-event.deltaY * 0.0015),
    event.clientX - box.left,
    event.clientY - box.top,
  )
}
const pointers = new Map<number, { x: number; y: number }>()
let gesture:
  { x: number; y: number; node?: PositionedNode; moved: boolean } | undefined
let pinchDistance = 0
function pointerDown(event: PointerEvent, node?: PositionedNode) {
  if (event.button !== 0) return
  surface.value?.setPointerCapture(event.pointerId)
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()]
    pinchDistance = Math.hypot(a!.x - b!.x, a!.y - b!.y)
    if (gesture) gesture.moved = true
    return
  }
  gesture = { x: event.clientX, y: event.clientY, node, moved: false }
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
  gesture.moved = true
  dragging.value = true
  if (gesture.node) {
    gesture.node.x += dx / camera.value.scale
    gesture.node.y += dy / camera.value.scale
  } else {
    camera.value.x += dx
    camera.value.y += dy
  }
  gesture.x = event.clientX
  gesture.y = event.clientY
}
function pointerUp(event: PointerEvent) {
  if (
    event.type !== 'pointercancel' &&
    pointers.size === 1 &&
    gesture?.node &&
    !gesture.moved
  )
    emit('select', gesture.node)
  pointers.delete(event.pointerId)
  if (pointers.size === 1 && gesture) {
    const remaining = [...pointers.values()][0]!
    gesture.x = remaining.x
    gesture.y = remaining.y
    gesture.moved = true
  }
  if (!pointers.size) {
    gesture = undefined
    dragging.value = false
  }
  pinchDistance = 0
}
let observer: ResizeObserver | undefined
onMounted(() => {
  observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    width.value = entry.contentRect.width
    height.value = entry.contentRect.height
    fit()
  })
  observer.observe(surface.value!)
  layout()
})
watch(() => props.graph, layout)
onBeforeUnmount(() => observer?.disconnect())
defineExpose({ fit, zoomBy })
</script>

<template>
  <div
    ref="surface"
    class="graph-surface"
    :class="{ dragging }"
    @wheel.prevent="wheel"
    @pointerdown="pointerDown($event)"
    @pointermove="pointerMove"
    @pointerup="pointerUp"
    @pointercancel="pointerUp"
  >
    <svg
      class="graph-svg"
      :viewBox="`0 0 ${width} ${height}`"
      aria-label="猫科动物交互式知识图谱"
    >
      <defs>
        <marker
          id="edge-arrow"
          viewBox="0 0 10 10"
          refX="8"
          refY="5"
          markerWidth="5"
          markerHeight="5"
          orient="auto-start-reverse"
        >
          <path
            d="M0 1 9 5 0 9"
            fill="none"
            stroke="context-stroke"
            stroke-width="1.4"
          />
        </marker>
      </defs>
      <g
        :transform="`translate(${camera.x},${camera.y}) scale(${camera.scale})`"
      >
        <g class="graph-edges">
          <g
            v-for="(link, index) in links"
            :key="index"
            :class="{
              'edge-active':
                hovered &&
                (endpoint(link.source).id === hovered ||
                  endpoint(link.target).id === hovered),
              'edge-muted':
                hovered &&
                !(
                  endpoint(link.source).id === hovered ||
                  endpoint(link.target).id === hovered
                ),
            }"
          >
            <path
              :d="edgePath(link)"
              :class="{ 'edge-uncertain': link.uncertain }"
              marker-end="url(#edge-arrow)"
            />
            <text
              v-if="showRelations"
              :x="(endpoint(link.source).x + endpoint(link.target).x) / 2"
              :y="(endpoint(link.source).y + endpoint(link.target).y) / 2 - 5"
              text-anchor="middle"
            >
              {{
                link.kind === 'CHILD_OF'
                  ? '属于'
                  : link.uncertain
                    ? '分布待确认'
                    : '报告分布于'
              }}
            </text>
          </g>
        </g>
        <g
          v-for="node in nodes"
          :key="node.id"
          class="graph-node"
          :class="[
            `node-${node.type.toLowerCase()}`,
            {
              selected: selectedId === node.id,
              'is-center': graph.centerId === node.id,
              'node-muted': hovered && !connected.has(node.id),
            },
          ]"
          :transform="`translate(${node.x},${node.y})`"
          role="button"
          tabindex="0"
          :aria-label="`${node.label}，${typeLabels[node.type]}，查看详情`"
          :aria-pressed="selectedId === node.id"
          @pointerdown.stop="pointerDown($event, node)"
          @mouseenter="hovered = node.id"
          @mouseleave="hovered = undefined"
          @keydown.enter.prevent="emit('select', node)"
          @keydown.space.prevent="emit('select', node)"
        >
          <title>{{ node.label }} · {{ typeLabels[node.type] }}</title>
          <circle class="node-hit" :r="Math.max(node.radius + 10, 18)" />
          <circle
            v-if="selectedId === node.id || graph.centerId === node.id"
            class="node-halo"
            :r="node.radius + 7"
          />
          <circle class="node-dot" :r="node.radius" />
          <text
            v-if="showLabels || selectedId === node.id || hovered === node.id"
            class="node-label"
            :class="{
              'major-label':
                node.type === 'Family' || node.type === 'Subfamily',
            }"
            :y="node.radius + 19"
            text-anchor="middle"
          >
            {{ node.label }}
          </text>
        </g>
      </g>
    </svg>
    <div class="canvas-controls" @pointerdown.stop @wheel.stop>
      <button
        class="icon-button"
        aria-label="放大图谱"
        title="放大"
        @click="zoomBy(1.25)"
      >
        <AppIcon name="plus" />
      </button>
      <button
        class="icon-button"
        aria-label="缩小图谱"
        title="缩小"
        @click="zoomBy(0.8)"
      >
        <AppIcon name="minus" />
      </button>
      <span class="control-divider" />
      <button
        class="icon-button"
        aria-label="适应画布"
        title="适应画布"
        @click="fit"
      >
        <AppIcon name="fit" />
      </button>
    </div>
  </div>
</template>
