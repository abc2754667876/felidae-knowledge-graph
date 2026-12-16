import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'

export type WindowCorner = 'nw' | 'ne' | 'sw' | 'se'
interface Frame { x: number; y: number; width: number; height: number }
interface Gesture { id: number; kind: 'move' | WindowCorner; x: number; y: number; frame: Frame; handle: HTMLElement }
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value))

export function useFloatingWindow() {
  const preferred = shallowRef<Frame>()
  const viewport = ref({ x: 0, y: 0, width: window.innerWidth, height: window.innerHeight })
  const gesture = shallowRef<Gesture>()
  const bounds = computed(() => {
    const v = viewport.value, gap = v.width <= 600 ? 12 : 24
    return { left: v.x + gap, top: v.y + gap, right: v.x + Math.max(gap + 1, v.width - gap), bottom: v.y + Math.max(gap + 1, v.height - gap) }
  })
  const minimum = computed(() => ({ width: Math.min(320, bounds.value.right - bounds.value.left), height: Math.min(280, bounds.value.bottom - bounds.value.top) }))
  const frame = computed<Frame>(() => {
    const b = bounds.value
    const source = preferred.value ?? { x: b.left, y: b.bottom - Math.min(560, viewport.value.height - 112), width: 400, height: Math.min(560, viewport.value.height - 112) }
    const width = clamp(source.width, minimum.value.width, b.right - b.left)
    const height = clamp(source.height, minimum.value.height, b.bottom - b.top)
    return { x: clamp(source.x, b.left, b.right - width), y: clamp(source.y, b.top, b.bottom - height), width, height }
  })
  const windowStyle = computed(() => ({ left: `${frame.value.x}px`, top: `${frame.value.y}px`, width: `${frame.value.width}px`, height: `${frame.value.height}px` }))
  function measure() {
    const v = window.visualViewport
    viewport.value = { x: v?.offsetLeft ?? 0, y: v?.offsetTop ?? 0, width: v?.width ?? window.innerWidth, height: v?.height ?? window.innerHeight }
  }
  function start(event: PointerEvent, kind: Gesture['kind']) {
    if (!event.isPrimary || event.button !== 0) return
    if (kind === 'move' && (event.target as Element).closest('button, input, textarea, select, a')) return
    event.preventDefault()
    const handle = event.currentTarget as HTMLElement
    handle.setPointerCapture(event.pointerId)
    gesture.value = { id: event.pointerId, kind, x: event.clientX, y: event.clientY, frame: { ...frame.value }, handle }
  }
  function apply(source: Frame, kind: Gesture['kind'], dx: number, dy: number) {
    const b = bounds.value, min = minimum.value
    if (kind === 'move') {
      preferred.value = { ...source, x: clamp(source.x + dx, b.left, b.right - source.width), y: clamp(source.y + dy, b.top, b.bottom - source.height) }
      return
    }
    let { x, y, width, height } = source
    if (kind.includes('w')) { x = clamp(source.x + dx, b.left, source.x + source.width - min.width); width = source.x + source.width - x }
    else width = clamp(source.width + dx, min.width, b.right - source.x)
    if (kind.includes('n')) { y = clamp(source.y + dy, b.top, source.y + source.height - min.height); height = source.y + source.height - y }
    else height = clamp(source.height + dy, min.height, b.bottom - source.y)
    preferred.value = { x, y, width, height }
  }
  function move(event: PointerEvent) {
    const g = gesture.value
    if (g && g.id === event.pointerId) apply(g.frame, g.kind, event.clientX - g.x, event.clientY - g.y)
  }
  function finish(event?: PointerEvent) {
    const g = gesture.value
    if (!g || (event && g.id !== event.pointerId)) return
    gesture.value = undefined
    if (g.handle.hasPointerCapture(g.id)) g.handle.releasePointerCapture(g.id)
  }
  function keyboard(event: KeyboardEvent, kind: Gesture['kind']) {
    if (event.target !== event.currentTarget) return
    const step = event.shiftKey ? 48 : 16
    const delta: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const movement = delta[event.key]
    if (!movement) return
    event.preventDefault(); event.stopPropagation()
    apply(frame.value, kind, ...movement)
  }
  onMounted(() => {
    measure()
    window.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
  })
  onBeforeUnmount(() => {
    finish()
    window.removeEventListener('resize', measure)
    window.visualViewport?.removeEventListener('resize', measure)
    window.visualViewport?.removeEventListener('scroll', measure)
  })
  return { frame, windowStyle, gesture, start, move, finish, keyboard }
}
