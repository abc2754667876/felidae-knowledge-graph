import { onBeforeUnmount, onMounted, watch } from 'vue'
import type { GraphCamera } from './graphCamera'

export function useIdleOrbit(camera: GraphCamera, enabled: () => boolean, blocked: () => boolean) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let timer: number | undefined
  let idle = false

  function reconcile() {
    if (idle && enabled() && !blocked() && !document.hidden && document.hasFocus() && !motion.matches) {
      camera.startIdleOrbit()
    } else camera.pauseIdleOrbit()
  }

  function pause() {
    window.clearTimeout(timer)
    idle = false
    camera.pauseIdleOrbit()
  }

  function schedule() {
    pause()
    if (enabled() && !document.hidden && document.hasFocus() && !motion.matches) {
      timer = window.setTimeout(() => { idle = true; reconcile() }, 5000)
    }
  }

  function visibilityChanged() {
    if (document.hidden) pause()
    else schedule()
  }

  const listeners = new AbortController()
  onMounted(() => {
    window.addEventListener('blur', pause, { signal: listeners.signal })
    window.addEventListener('focus', schedule, { signal: listeners.signal })
    document.addEventListener('visibilitychange', visibilityChanged, { signal: listeners.signal })
    motion.addEventListener('change', schedule, { signal: listeners.signal })
    watch(enabled, schedule, { immediate: true })
    // Keep the idle deadline and axis while inspecting a node; resume without
    // another five-second delay once neither hover nor selection blocks it.
    watch(blocked, reconcile, { flush: 'sync' })
  })
  onBeforeUnmount(() => {
    listeners.abort()
    pause()
  })
  return () => {
    camera.stopIdleOrbit()
    schedule()
  }
}
