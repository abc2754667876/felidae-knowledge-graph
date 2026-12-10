import { onBeforeUnmount, onMounted, watch } from 'vue'
import type { GraphCamera } from './graphCamera'

export function useIdleOrbit(camera: GraphCamera, enabled: () => boolean) {
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  let timer: number | undefined

  function pause() {
    window.clearTimeout(timer)
    camera.pauseIdleOrbit()
  }

  function schedule() {
    pause()
    if (enabled() && !document.hidden && document.hasFocus() && !motion.matches) {
      timer = window.setTimeout(() => camera.startIdleOrbit(), 5000)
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
