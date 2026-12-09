<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { Graph } from '../lib/api'
import { typeLabels } from '../lib/api'
import { createLayout, type PositionedNode, type PositionedLink as Link } from '../lib/graphLayout'

const props = defineProps<{ graph: Graph }>()
const surface = ref<HTMLElement>()
const width = ref(800),
  height = ref(700)
const nodes = ref<PositionedNode[]>([]),
  links = ref<Link[]>([])
const camera = ref({ x: 400, y: 350, scale: 1 })
const hovered = ref<string>()
const dragging = ref(false)
const selected = ref<string>()
const active = computed(() => hovered.value ?? selected.value)
const fitScale = ref(1)
const showRelations = computed(() => camera.value.scale >= fitScale.value * 1.65)
function isActiveEdge(link: Link) {
  return endpoint(link.source).id === active.value || endpoint(link.target).id === active.value
}
const connected = computed(() => {
  const set = new Set<string>()
  if (!active.value) return set
  set.add(active.value)
  props.graph.edges.forEach((e) => {
    if (e.source === active.value || e.target === active.value) {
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
function edgeLabel(link: Link) {
  const s = endpoint(link.source), t = endpoint(link.target)
  let angle = Math.atan2(t.y - s.y, t.x - s.x) * 180 / Math.PI
  if (angle > 90) angle -= 180
  if (angle < -90) angle += 180
  return `translate(${(s.x + t.x) / 2},${(s.y + t.y) / 2}) rotate(${angle})`
}
function keyboard(event: KeyboardEvent) {
  const step = 40
  switch (event.key) {
    case '+': case '=': zoomBy(1.2); break
    case '-': case '_': zoomBy(1 / 1.2); break
    case '0': case 'Home': fit(); break
    case 'ArrowLeft': camera.value.x += step; break
    case 'ArrowRight': camera.value.x -= step; break
    case 'ArrowUp': camera.value.y += step; break
    case 'ArrowDown': camera.value.y -= step; break
    case 'Escape': hovered.value = undefined; selected.value = undefined; break
    default: return
  }
  event.preventDefault()
}
function fit() {
  if (!nodes.value.length) return
  const left = Math.min(...nodes.value.map((n) => n.x - Math.max(50, n.label.length * 7))),
    right = Math.max(...nodes.value.map((n) => n.x + Math.max(50, n.label.length * 7)))
  const top = Math.min(...nodes.value.map((n) => n.y - 40)),
    bottom = Math.max(...nodes.value.map((n) => n.y + 50))
  const scale = Math.min(
    Math.max(1, width.value * .8) / (right - left),
    Math.max(1, height.value * .8) / (bottom - top),
    1.5,
  )
  fitScale.value = scale
  camera.value = {
    x: width.value / 2 - ((left + right) / 2) * scale,
    y: height.value / 2 - ((top + bottom) / 2) * scale,
    scale,
  }
}
let previousGraph: Graph | undefined
function layout() {
  const initial = !nodes.value.length
  const next = createLayout(props.graph, nodes.value, previousGraph)
  previousGraph = { nodes: props.graph.nodes.map((n) => ({ ...n })), edges: props.graph.edges.map((e) => ({ ...e })) }
  nodes.value = next.nodes
  links.value = next.links
  if (!nodes.value.some((n) => n.id === selected.value)) selected.value = undefined
  if (initial) fit()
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
    if (gesture) {
      gesture.moved = true
      gesture.node = undefined
    }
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
  if (!pointers.has(event.pointerId)) return
  if (event.type === 'pointerup' && pointers.size === 1 && gesture && !gesture.moved) {
    selected.value = gesture.node?.id === selected.value ? undefined : gesture.node?.id
  }
  pointers.delete(event.pointerId)
  if (surface.value?.hasPointerCapture(event.pointerId)) surface.value.releasePointerCapture(event.pointerId)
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
    tabindex="0"
    role="region"
    aria-label="交互图谱，滚轮或双指缩放，拖动平移；加减键缩放，方向键平移，0 键复位"
    @keydown="keyboard"
    @wheel.prevent="wheel"
    @pointerdown="pointerDown($event)"
    @pointermove="pointerMove"
    @pointerup="pointerUp"
    @pointercancel="pointerUp"
    @lostpointercapture="pointerUp"
  >
    <svg
      class="graph-svg"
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
            v-for="(link, index) in links"
            :key="index"
            class="graph-edge"
            :class="{
              'edge-backbone': link.kind === 'CHILD_OF' && endpoint(link.source).type !== 'Species',
              'edge-active': active && isActiveEdge(link),
              'edge-muted': active && !isActiveEdge(link),
            }"
          >
            <path
              :d="edgePath(link)"
              :class="{ 'edge-uncertain': link.uncertain }"
            />
            <text
              v-if="showRelations || (active && isActiveEdge(link))"
              class="edge-label"
              :transform="edgeLabel(link)"
              y="-7"
              text-anchor="middle"
            >{{ link.kind === 'CHILD_OF' ? '属于' : link.uncertain ? '分布待确认' : '报告分布于' }}</text>
          </g>
        </g>
        <g
          v-for="node in nodes"
          :key="node.id"
          class="graph-node"
          :class="[
            `node-${node.type.toLowerCase()}`,
            {
              'node-active': active === node.id,
              'node-connected': active && connected.has(node.id),
              'is-center': graph.centerId === node.id,
              'node-muted': active && !connected.has(node.id),
            },
          ]"
          :transform="`translate(${node.x},${node.y})`"
          role="graphics-symbol"
          tabindex="0"
          :aria-label="`${node.label}，${typeLabels[node.type]}`"
          @pointerdown.stop="pointerDown($event, node)"
          @mouseenter="hovered = node.id"
          @mouseleave="hovered = undefined"
          @focus="hovered = node.id"
          @blur="hovered = undefined"
          @keydown.enter.prevent="selected = selected === node.id ? undefined : node.id"
          @keydown.space.prevent="selected = selected === node.id ? undefined : node.id"
        >
          <title>{{ node.label }} · {{ typeLabels[node.type] }}</title>
          <circle class="node-hit" :r="Math.max(node.radius + 10, 18)" />
          <circle
            v-if="node.type !== 'Species' || active === node.id"
            class="node-halo"
            :r="node.radius + 7"
          />
          <circle class="node-dot" :r="node.radius" />
          <text
            class="node-label"
            :class="{
              'major-label':
                node.type === 'Family' || node.type === 'Subfamily',
            }"
            :y="node.type === 'Family' ? 5 : node.radius + 21"
            text-anchor="middle"
          >
            {{ node.label }}
          </text>
        </g>
      </g>
    </svg>
  </div>
</template>
