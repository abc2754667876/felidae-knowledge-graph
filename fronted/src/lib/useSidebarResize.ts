import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

const storageKey = 'felidae-sidebar-width'
function readWidth() {
  try {
    const value = Number(localStorage.getItem(storageKey))
    return Number.isFinite(value) && value > 0 ? value : undefined
  } catch { return undefined }
}
// Keep the preference across remounts even when browser storage is unavailable.
const preferredWidth = ref(readWidth())

export function useSidebarResize() {
  const sidebar = ref<HTMLElement>()
  const resizing = ref(false)
  const currentWidth = ref(0)
  const containerWidth = ref(window.innerWidth)
  const maxWidth = computed(() => Math.floor(containerWidth.value * .92))
  const minWidth = computed(() => Math.min(320, maxWidth.value))
  const widthStyle = computed(() => preferredWidth.value == null ? undefined : {
    '--sidebar-width': `clamp(min(320px, 92%), ${preferredWidth.value}px, 92%)`,
  })
  let observer: ResizeObserver | undefined
  let drag: { id: number; x: number; width: number; handle: HTMLElement } | undefined

  function measure() {
    if (!sidebar.value) return
    containerWidth.value = sidebar.value.parentElement!.clientWidth
    currentWidth.value = Math.round(sidebar.value.getBoundingClientRect().width)
  }
  function setWidth(width: number) {
    measure()
    preferredWidth.value = Math.max(minWidth.value, Math.min(maxWidth.value, width))
  }
  function saveWidth() {
    try { localStorage.setItem(storageKey, String(preferredWidth.value)) } catch { /* Keep the in-memory preference. */ }
  }
  function startResize(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || !sidebar.value) return
    const handle = event.currentTarget as HTMLElement
    handle.setPointerCapture(event.pointerId)
    drag = { id: event.pointerId, x: event.clientX, width: sidebar.value.getBoundingClientRect().width, handle }
    resizing.value = true
  }
  function resize(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId) return
    setWidth(drag.width + drag.x - event.clientX)
  }
  function stopResize(event?: PointerEvent) {
    if (!drag || (event && event.pointerId !== drag.id)) return
    const { handle, id } = drag
    drag = undefined
    resizing.value = false
    if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id)
    if (preferredWidth.value != null) saveWidth()
  }
  function resizeWithKeyboard(event: KeyboardEvent) {
    measure()
    const widths: Record<string, number> = {
      ArrowLeft: currentWidth.value + 24, ArrowRight: currentWidth.value - 24,
      Home: minWidth.value, End: maxWidth.value,
    }
    const width = widths[event.key]
    if (width == null) return
    event.preventDefault()
    event.stopPropagation()
    setWidth(width)
    saveWidth()
  }
  onMounted(() => {
    const element = sidebar.value!
    measure()
    observer = new ResizeObserver(measure)
    observer.observe(element)
    observer.observe(element.parentElement!)
  })
  onBeforeUnmount(() => {
    stopResize()
    observer?.disconnect()
  })
  return { sidebar, resizing, currentWidth, minWidth, maxWidth, widthStyle, startResize, resize, stopResize, resizeWithKeyboard }
}
