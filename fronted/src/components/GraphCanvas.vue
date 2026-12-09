<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import plusIcon from '../assets/icons/plus.svg'
import minusIcon from '../assets/icons/minus.svg'
import fitIcon from '../assets/icons/viewfinder.svg'
import tagIcon from '../assets/icons/tag.svg'
import tagSlashIcon from '../assets/icons/tag.slash.svg'
import zoomSoundUrl from '../assets/sound_effects/graph_zoom.ogg'
import moveSoundUrl from '../assets/sound_effects/graph_move.ogg'
import modeToggleSoundUrl from '../assets/sound_effects/mode_toggle.wav'
import { placeLabels } from '../lib/graphLabels'
import type { Graph } from '../lib/api'
import { typeLabels } from '../lib/api'
import { createLayout, type PositionedNode, type PositionedLink as Link } from '../lib/graphLayout'

function iconMask(url: string) {
  return { '--control-icon': `url(${JSON.stringify(url)})` }
}

const props = withDefaults(defineProps<{ graph: Graph; topInset?: number; occlusionHeight?: number }>(), {
  topInset: 0, occlusionHeight: 0,
})
const emit = defineEmits<{ interact: []; 'resources-ready': []; 'header-overlap': [overlaps: boolean] }>()
const surface = ref<HTMLElement>()
const width = ref(800),
  height = ref(700)
const nodes = ref<PositionedNode[]>([]),
  links = ref<Link[]>([])
type Camera = { x: number; y: number; scale: number }
const camera = ref<Camera>({ x: 400, y: 350, scale: 1 })
let cameraTarget: Camera | undefined
let cameraFrame: number | undefined
let cameraTime = 0
type InteractionSound = 'zoom' | 'move'
type SoundKind = InteractionSound | 'modeToggle'
const soundUrls: Record<SoundKind, string> = { zoom: zoomSoundUrl, move: moveSoundUrl, modeToggle: modeToggleSoundUrl }
// 音效音量：0 为静音，1 为原始音量。
const soundVolume: Record<SoundKind, number> = { zoom: 0.16, move: 0.12, modeToggle: 0.16 }
// 每次重复的周期，单位为秒；短音效会补静音到该长度。
const soundRepeatInterval: Record<InteractionSound, number> = { zoom: 0.1, move: 0.08 }
const sounds: Partial<Record<SoundKind, Promise<AudioBuffer>>> = {}
let decodingContext: OfflineAudioContext | undefined
let audioContext: AudioContext | undefined
let audioUnlocked = false
let soundSource: AudioBufferSourceNode | undefined
let soundGain: GainNode | undefined
let soundGeneration = 0
let activeSound: InteractionSound | undefined
let soundTimer: ReturnType<typeof setTimeout> | undefined
let cameraSound: InteractionSound = 'zoom'

function stopInteractionSound() {
  clearTimeout(soundTimer)
  soundTimer = undefined
  soundGeneration++
  soundSource?.stop()
  soundSource?.disconnect()
  soundSource = undefined
  soundGain?.disconnect()
  soundGain = undefined
  activeSound = undefined
}
function loadSound(kind: SoundKind) {
  // Preloading must not open Safari's speaker session before a user gesture.
  const context = decodingContext ??= new OfflineAudioContext(1, 1, 48000)
  return sounds[kind] ??= fetch(soundUrls[kind])
    .then((response) => {
      if (!response.ok) throw new Error(`音效加载失败：${response.status}`)
      return response.arrayBuffer()
    })
    .then((data) => context.decodeAudioData(data))
    .then((buffer) => {
      if (kind === 'modeToggle') return buffer
      // loopEnd cannot extend an audio file: pad the buffer for longer periods.
      const loop = context.createBuffer(buffer.numberOfChannels,
        Math.max(1, Math.round(soundRepeatInterval[kind] * buffer.sampleRate)), buffer.sampleRate)
      const end = Math.min(loop.length, Math.ceil(soundLoopEnd(buffer) * buffer.sampleRate))
      for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
        loop.copyToChannel(buffer.getChannelData(channel).subarray(0, end), channel)
      }
      return loop
    }).catch((error: unknown) => {
      delete sounds[kind]
      throw error
    })
}
function getAudioContext() {
  return audioContext ??= new AudioContext({ latencyHint: 'interactive' })
}
function closeAudioOutput() {
  const context = audioContext
  audioContext = undefined
  audioUnlocked = false
  void context?.close().catch(() => {})
}
function unlockInteractionAudio(event?: Event) {
  if (event && !event.isTrusted) return
  try {
    const context = getAudioContext()
    // Safari needs a source started synchronously inside the trusted gesture;
    // a running context or a resolved resume() alone does not prove output works.
    if (!audioUnlocked) {
      const source = context.createBufferSource()
      source.buffer = context.createBuffer(1, 1, context.sampleRate)
      source.connect(context.destination)
      source.onended = () => source.disconnect()
      source.start()
      audioUnlocked = true
    }
    // Retry even when Safari reports running, and never reuse a pending resume.
    void context.resume().catch(() => {
      if (context === audioContext) audioUnlocked = false
    })
  } catch {
    audioUnlocked = false
  }
}
function soundLoopEnd(buffer: AudioBuffer) {
  // Keep the audible tail but skip the near-silent padding between repetitions.
  const samples = buffer.getChannelData(0)
  let peak = 0
  for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
  if (!peak) return buffer.duration
  let end = samples.length - 1
  while (end > 0 && Math.abs(samples[end]!) < peak * 0.01) end--
  return Math.min(buffer.duration, (end + 1) / buffer.sampleRate + 0.003)
}
function playInteractionSound(kind: InteractionSound) {
  if (document.hidden) return
  if (activeSound !== kind) {
    stopInteractionSound()
    activeSound = kind
    const generation = soundGeneration
    // Audio restrictions or an unavailable device must not interrupt the graph.
    try {
      const buffer = loadSound(kind)
      const context = getAudioContext()
      void Promise.all([buffer, context.resume()]).then(([buffer]) => {
        if (generation !== soundGeneration || context !== audioContext || document.hidden) return
        const source = context.createBufferSource()
        source.buffer = buffer
        source.loop = true
        source.loopEnd = buffer.duration
        const gain = context.createGain()
        gain.gain.value = soundVolume[kind]
        source.connect(gain)
        gain.connect(context.destination)
        source.start()
        soundSource = source
        soundGain = gain
      }).catch(() => {
        if (generation === soundGeneration) stopInteractionSound()
      })
    } catch {
      // Web Audio may be unavailable in the current browser.
    }
  }
  // Wheel, pointer and key events have no shared end event. Stay audible while
  // input (or the smooth camera animation) continues, then stop when it is idle.
  clearTimeout(soundTimer)
  soundTimer = setTimeout(stopInteractionSound, 160)
}

function stopCameraAnimation() {
  if (cameraFrame !== undefined) {
    cancelAnimationFrame(cameraFrame)
    stopInteractionSound()
  }
  cameraFrame = undefined
  cameraTarget = undefined
}
function animateCamera(time: number) {
  const target = cameraTarget!
  // Time-based damping keeps the same feel at different refresh rates.
  // Input updates the destination while the rendered camera catches up.
  const blend = 1 - Math.exp(-(time - cameraTime) / 85)
  cameraTime = time
  const current = camera.value
  const next = {
    x: current.x + (target.x - current.x) * blend,
    y: current.y + (target.y - current.y) * blend,
    scale: current.scale + (target.scale - current.scale) * blend,
  }
  if (Math.hypot(target.x - next.x, target.y - next.y) < 0.05 &&
      Math.abs(target.scale - next.scale) < 0.0001) {
    camera.value = target
    cameraFrame = undefined
    cameraTarget = undefined
    stopInteractionSound()
    return
  }
  camera.value = next
  playInteractionSound(cameraSound)
  cameraFrame = requestAnimationFrame(animateCamera)
}
function moveCamera(target: Camera, animate = true) {
  const current = camera.value
  const changed = target.scale !== current.scale || target.x !== current.x || target.y !== current.y
  cameraSound = target.scale !== current.scale ? 'zoom' : 'move'
  if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    stopCameraAnimation()
    camera.value = target
    if (animate && changed) playInteractionSound(cameraSound)
    return
  }
  if (!changed) {
    stopCameraAnimation()
    return
  }
  playInteractionSound(cameraSound)
  cameraTarget = target
  if (cameraFrame === undefined) {
    cameraTime = performance.now()
    cameraFrame = requestAnimationFrame(animateCamera)
  }
}
const hovered = ref<string>()
const dragging = ref(false)
const selected = ref<string>()
const active = computed(() => hovered.value ?? selected.value)
const labelMode = ref<'progressive' | 'all'>('all')
function toggleLabelMode() {
  labelMode.value = labelMode.value === 'all' ? 'progressive' : 'all'
  void playModeToggleSound()
}
async function playModeToggleSound() {
  try {
    const context = getAudioContext()
    const [buffer] = await Promise.all([loadSound('modeToggle'), context.resume()])
    if (context !== audioContext || document.hidden) return
    const source = context.createBufferSource()
    source.buffer = buffer
    const gain = context.createGain()
    gain.gain.value = soundVolume.modeToggle
    source.connect(gain)
    gain.connect(context.destination)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
    }
    source.start()
  } catch {
    // 音效加载或播放失败不影响模式切换。
  }
}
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
const labels = computed(() => {
  const detailZoom = camera.value.scale / fitScale.value
  const screenNodes = nodes.value.map((node) => {
    const focused = node.id === hovered.value || node.id === selected.value
    const screenRadius = node.radius * camera.value.scale
    // Unlock finer ranks progressively, then let screen-space collision checks
    // decide which labels fit near their nodes. Hidden labels still block text
    // from covering their circles.
    const labelVisible = labelMode.value === 'all' || focused || node.type === 'Family' || node.type === 'Subfamily' ||
      ((node.type === 'Genus' || node.type === 'Continent') && detailZoom >= 1.3 && screenRadius >= 8) ||
      ((node.type === 'Species' || node.type === 'Country') && detailZoom >= 1.85 && screenRadius >= 5.5)
    const size = node.type === 'Family' ? 16 : node.type === 'Subfamily' ? 15 : 12
    return {
      id: node.id, text: node.label, type: node.type,
      x: camera.value.x + node.x * camera.value.scale,
      y: camera.value.y + node.y * camera.value.scale,
      radius: screenRadius,
      labelVisible,
      maxOffset: labelMode.value === 'all' || focused || node.type === 'Family' || node.type === 'Subfamily' ? 76 :
        node.type === 'Species' || node.type === 'Country' ? 14 : 30,
      fontSize: size, width: textWidth(node.label, size, size >= 15 ? 600 : 500),
      priority: node.id === active.value ? 100 : connected.value.has(node.id) ? 50 :
        node.type === 'Family' ? 40 : node.type === 'Subfamily' ? 30 : node.type === 'Genus' ? 20 : 10,
    }
  })
  const labelCandidates = new Set(screenNodes.filter((node) => node.labelVisible).map((node) => node.id))
  const screenEdges = links.value.flatMap((link, index) => {
    const focused = Boolean(active.value && isActiveEdge(link))
    if (!focused && (!showRelations.value || !labelCandidates.has(endpoint(link.source).id) || !labelCandidates.has(endpoint(link.target).id))) return []
    const text = link.kind === 'CHILD_OF' ? '属于' : link.uncertain ? '分布待确认' : '报告分布于'
    return [{ id: String(index), source: endpoint(link.source).id, target: endpoint(link.target).id,
      text, width: textWidth(text, 10, 400), active: Boolean(active.value && isActiveEdge(link)) }]
  })
  const controlMargin = width.value <= 600 ? 16 : 24
  const controlWidth = 50, controlHeight = 176
  return placeLabels(screenNodes, screenEdges, width.value, height.value, [{
    x: controlMargin - 6, y: height.value - controlMargin - controlHeight - 6,
    width: controlWidth + 12, height: controlHeight + 12,
  }])
})
// Screen-space geometry follows camera animation and node dragging without DOM reads.
const headerOverlap = computed(() => {
  const barHeight = Math.min(props.occlusionHeight, height.value)
  if (barHeight <= 0) return false
  const { x, y, scale } = camera.value
  const point = (node: PositionedNode) => ({ x: x + node.x * scale, y: y + node.y * scale })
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
  if (nodes.value.some((node) => {
    const p = point(node)
    const radius = (node.radius + (node.type !== 'Species' || active.value === node.id ? 7 : 1)) * scale
    return Math.hypot(p.x - Math.max(0, Math.min(width.value, p.x)),
      p.y - Math.max(0, Math.min(barHeight, p.y))) < radius
  })) return true
  if (links.value.some((link) => {
    const source = endpoint(link.source), target = endpoint(link.target)
    const a = point(source), b = point(target)
    const dx = b.x - a.x, dy = b.y - a.y, distance = Math.hypot(dx, dy) || 1
    return intersectsLine(
      { x: a.x + dx / distance * (source.radius + 3) * scale, y: a.y + dy / distance * (source.radius + 3) * scale },
      { x: b.x - dx / distance * (target.radius + 5) * scale, y: b.y - dy / distance * (target.radius + 5) * scale },
    )
  })) return true
  return [...labels.value.nodes, ...labels.value.edges].some((label) =>
    label.x < width.value && label.x + label.width > 0 && label.y < barHeight && label.y + label.height > 0 ||
    label.node && Math.hypot(label.centerX - label.node.x, label.centerY - label.node.y) > label.node.radius + label.height + 12 &&
      intersectsLine(label.node, { x: label.centerX, y: label.centerY }))
})
watch(headerOverlap, (overlaps) => emit('header-overlap', overlaps), { immediate: true })

function keyboard(event: KeyboardEvent) {
  const step = 40
  if (event.key.startsWith('Arrow')) stopCameraAnimation()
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
  if (event.key.startsWith('Arrow')) playInteractionSound('move')
  emit('interact')
}
function fit() {
  fitCamera()
}
function fitCamera(animate = true) {
  if (!nodes.value.length) return
  const left = Math.min(...nodes.value.map((n) => n.x - Math.max(50, n.label.length * 7))),
    right = Math.max(...nodes.value.map((n) => n.x + Math.max(50, n.label.length * 7)))
  const top = Math.min(...nodes.value.map((n) => n.y - 40)),
    bottom = Math.max(...nodes.value.map((n) => n.y + 50))
  const scale = Math.min(
    Math.max(1, width.value * .8) / (right - left),
    Math.max(1, (height.value - props.topInset) * .8) / (bottom - top),
    1.5,
  )
  fitScale.value = scale
  moveCamera({
    x: width.value / 2 - ((left + right) / 2) * scale,
    y: props.topInset + (height.value - props.topInset) / 2 - ((top + bottom) / 2) * scale,
    scale,
  }, animate)
}
let previousGraph: Graph | undefined
function layout() {
  const initial = !nodes.value.length
  const next = createLayout(props.graph, nodes.value, previousGraph)
  previousGraph = { nodes: props.graph.nodes.map((n) => ({ ...n })), edges: props.graph.edges.map((e) => ({ ...e })) }
  nodes.value = next.nodes
  links.value = next.links
  if (!nodes.value.some((n) => n.id === selected.value)) selected.value = undefined
  if (initial) fitCamera(false)
}
function zoomBy(factor: number, x = width.value / 2, y = height.value / 2) {
  const old = cameraTarget ?? camera.value,
    scale = Math.min(3.5, Math.max(0.15, old.scale * factor)),
    ratio = scale / old.scale
  moveCamera({
    x: x - (x - old.x) * ratio,
    y: y - (y - old.y) * ratio,
    scale,
  })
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
  { x: number; y: number; node?: PositionedNode; moved: boolean } | undefined
let pinchDistance = 0
function pointerDown(event: PointerEvent, node?: PositionedNode) {
  if (event.button !== 0) return
  emit('interact')
  stopCameraAnimation()
  surface.value?.setPointerCapture(event.pointerId)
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
  stopCameraAnimation()
  const dx = event.clientX - gesture.x,
    dy = event.clientY - gesture.y
  if (!gesture.moved && Math.hypot(dx, dy) < 4) return
  if (dx === 0 && dy === 0) return
  gesture.moved = true
  dragging.value = true
  playInteractionSound('move')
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
  if (event.type !== 'pointerup') stopCameraAnimation()
  if (event.type === 'pointerup' && pointers.size === 1 && gesture && !gesture.moved) {
    selected.value = gesture.node?.id === selected.value ? undefined : gesture.node?.id
  }
  pointers.delete(event.pointerId)
  if (activeSound === 'move' || event.type !== 'pointerup') stopInteractionSound()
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
function cancelInteraction() {
  stopCameraAnimation()
  stopInteractionSound()
  // Safari can keep reporting running after losing its audio output in the
  // background. A fresh session on the next gesture avoids reusing that output.
  closeAudioOutput()
  pointers.clear()
  gesture = undefined
  pinchDistance = 0
  dragging.value = false
}
function visibilityChanged() {
  if (document.hidden) cancelInteraction()
}
onMounted(() => {
  // Decode ahead of the first gesture; resume the context from user input.
  void Promise.allSettled((['zoom', 'move', 'modeToggle'] as const).map(async (kind) => loadSound(kind)))
    .then(() => emit('resources-ready'))
  window.addEventListener('blur', cancelInteraction)
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) {
    document.addEventListener(type, unlockInteractionAudio, true)
  }
  document.addEventListener('visibilitychange', visibilityChanged)
  observer = new ResizeObserver(([entry]) => {
    if (!entry) return
    width.value = entry.contentRect.width
    height.value = entry.contentRect.height
    fitCamera(false)
  })
  observer.observe(surface.value!)
  layout()
})
watch(() => props.graph, layout)
onBeforeUnmount(() => {
  observer?.disconnect()
  window.removeEventListener('blur', cancelInteraction)
  for (const type of ['pointerdown', 'pointerup', 'click', 'keydown']) {
    document.removeEventListener(type, unlockInteractionAudio, true)
  }
  document.removeEventListener('visibilitychange', visibilityChanged)
  cancelInteraction()
})
defineExpose({ fit, zoomBy, playModeToggleSound })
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
          @mouseenter="hovered = node.id; emit('interact')"
          @mouseleave="hovered = undefined"
          @focus="hovered = node.id"
          @blur="hovered = undefined"
          @keydown.enter.prevent="selected = selected === node.id ? undefined : node.id; emit('interact')"
          @keydown.space.prevent="selected = selected === node.id ? undefined : node.id; emit('interact')"
        >
          <title>{{ node.label }} · {{ typeLabels[node.type] }}</title>
          <circle class="node-hit" :r="Math.max(node.radius + 10, 18)" />
          <circle
            v-if="node.type !== 'Species' || active === node.id"
            class="node-halo"
            :r="node.radius + 7"
          />
          <circle class="node-dot" :r="node.radius" />

        </g>
      </g>
      <g class="graph-labels" aria-hidden="true">
        <g v-for="label in labels.nodes" :key="label.id"
          :class="[`node-${label.node!.type.toLowerCase()}`, {
            'node-muted': active && !connected.has(label.id),
            'node-active': active === label.id,
          }]">
          <line v-if="Math.hypot(label.centerX - label.node!.x, label.centerY - label.node!.y) > label.node!.radius + label.height + 12"
            class="label-leader" :x1="label.node!.x" :y1="label.node!.y"
            :x2="label.centerX" :y2="label.centerY" />
          <text class="node-label" :data-node-id="label.id"
            :class="{ 'major-label': label.node!.type === 'Family' || label.node!.type === 'Subfamily',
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
    <div
      class="graph-controls"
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
      <button
        type="button"
        class="graph-control label-mode-toggle"
        :aria-label="labelMode === 'all' ? '隐藏标签' : '显示标签'"
        :aria-pressed="labelMode === 'all'"
        aria-describedby="label-mode-tip"
        @click.stop="toggleLabelMode"
      >
        <span class="graph-control-icon" aria-hidden="true" :style="iconMask(labelMode === 'all' ? tagIcon : tagSlashIcon)" />
        <span id="label-mode-tip" class="control-tooltip" role="tooltip">
          {{ labelMode === 'all' ? '隐藏标签' : '显示标签' }}
        </span>
      </button>
    </div>
  </div>
</template>
