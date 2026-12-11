import type { GlobeInstance } from 'globe.gl'

const IDLE_MS = 5000
// Approximately 23h 56m 4s per sidereal day, displayed at 144x time (~10min/rev).
// Geographic Y is the north/south polar axis. For an eastward-spinning Earth,
// the observer's longitude in Earth-fixed coordinates decreases over time.
const DEGREES_PER_MS = 360 / ((23 * 3600 + 56 * 60 + 4) * 1000) * 144

export function createGlobeIdleRotation(world: GlobeInstance, blocked: () => boolean) {
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  const listeners = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame: number | undefined
  let rotating = false, previousTime = 0, disposed = false

  const available = () => !disposed && !document.hidden && document.hasFocus() && !motion.matches
  const canRotate = () => available() && !blocked()
  function pause() {
    clearTimeout(timer); timer = undefined
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined; rotating = false
  }
  function tick(now: number) {
    if (!canRotate()) { pause(); return }
    const elapsed = Math.min(1000, Math.max(0, now - previousTime))
    previousTime = now
    const { lng } = world.pointOfView()
    const next = ((lng - elapsed * DEGREES_PER_MS + 180) % 360 + 360) % 360 - 180
    // Preserve latitude, zoom and the current pose when entering/leaving idle.
    world.pointOfView({ lng: next })
    world.controls().update()
    frame = requestAnimationFrame(tick)
  }
  function activity() {
    pause()
    if (!available()) return
    timer = setTimeout(() => {
      timer = undefined
      if (!canRotate()) return
      rotating = true
      previousTime = performance.now()
      frame = requestAnimationFrame(tick)
    }, IDLE_MS)
  }
  function visibilityChanged() { if (document.hidden) pause(); else activity() }
  window.addEventListener('blur', pause, { signal: listeners.signal })
  window.addEventListener('focus', activity, { signal: listeners.signal })
  document.addEventListener('visibilitychange', visibilityChanged, { signal: listeners.signal })
  motion.addEventListener('change', activity, { signal: listeners.signal })
  activity()
  return {
    activity,
    get rotating() { return rotating },
    dispose() { disposed = true; listeners.abort(); pause() },
  }
}
