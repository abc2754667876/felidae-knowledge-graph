import type { GlobeInstance } from 'globe.gl'

export function createGlobeZoomInertia(world: GlobeInstance, audio: {
  isZoomInput: () => boolean
  play: () => void
  stop: () => void
}) {
  const controls = world.controls()
  const motion = matchMedia('(prefers-reduced-motion: reduce)')
  let distance = world.camera().position.length()
  let target = Math.log(distance), velocity = 0
  let frame: number | undefined, previousTime = 0
  let applying = false
  const clamp = (value: number) => Math.max(controls.minDistance, Math.min(controls.maxDistance, value))

  function apply(value: number) {
    applying = true
    world.pointOfView({ altitude: clamp(value) / world.getGlobeRadius() - 1 })
    controls.update()
    distance = world.camera().position.length()
    applying = false
  }
  function cancel() {
    if (frame !== undefined) { cancelAnimationFrame(frame); audio.stop() }
    frame = undefined; velocity = 0
    distance = world.camera().position.length()
    target = Math.log(distance)
  }
  function tick(now: number) {
    const dt = Math.min(.05, Math.max(0, (now - previousTime) / 1000))
    previousTime = now
    // Exact critically damped spring in logarithmic distance: proportional
    // zoom, no overshoot, and the same gentle tail at 60Hz and 120Hz.
    const omega = 24
    const offset = Math.log(distance) - target
    const coefficient = velocity + omega * offset
    const decay = Math.exp(-omega * dt)
    const next = target + (offset + coefficient * dt) * decay
    velocity = (velocity - omega * coefficient * dt) * decay
    const settled = Math.abs(next - target) < .00005 && Math.abs(velocity) < .001
    apply(Math.exp(settled ? target : next))
    audio.play()
    if (settled) { frame = undefined; velocity = 0; audio.stop() }
    else frame = requestAnimationFrame(tick)
  }
  function by(factor: number) {
    if (!Number.isFinite(factor) || factor <= 0 || factor === 1) return
    if (frame === undefined) { distance = world.camera().position.length(); target = Math.log(distance) }
    const next = Math.log(clamp(Math.exp(target) * factor))
    // Reverse promptly when the user changes direction instead of fighting
    // the residual velocity of the previous wheel/pinch movement.
    if ((next - target) * velocity < 0) velocity = 0
    target = next
    if (motion.matches) { apply(Math.exp(target)); audio.play(); return }
    if (frame === undefined && Math.abs(Math.log(distance) - target) > .000001) {
      previousTime = performance.now()
      frame = requestAnimationFrame(tick)
    }
  }
  function change() {
    const next = world.camera().position.length()
    if (!applying && audio.isZoomInput() && Math.abs(next - distance) > .000001) {
      // OrbitControls zooms immediately even with enableDamping. Capture its
      // wheel/pinch/middle-button delta and restore the current smooth pose.
      const factor = next / distance
      world.pointOfView({ altitude: distance / world.getGlobeRadius() - 1 })
      by(factor)
    } else distance = next
  }
  controls.addEventListener('change', change)
  motion.addEventListener('change', cancel)
  return {
    by, cancel,
    get active() { return frame !== undefined },
    dispose() {
      cancel()
      controls.removeEventListener('change', change)
      motion.removeEventListener('change', cancel)
    },
  }
}
