import { MathUtils, Vector3 } from 'three'
import { graphSwitch } from '../config/graphSwitch'
import type { GraphCamera } from './graphCamera'
import type { createLayout, PositionedNode } from './graphLayout'

type Layout = ReturnType<typeof createLayout>
type View = GraphCamera['currentView']

// 在 src/config/graphSwitch.ts 调整各段时长、镜头距离、惯性幅度和音效。
const coast = (t: number) => (1 - t) ** graphSwitch.coastExponent
const fx = graphSwitch.effects

// Screen coordinates in CSS pixels. Keep the final pan offset through the
// second cut so the background doesn't jump when the layout is replaced.
export interface SwitchFrame {
  x: number; y: number
  trailX: number; trailY: number
  radial: number; exposure: number; atmosphere: number; labels: number
}

function cutFrame(ms: number, arriving: boolean, x = 0, y = 0): SwitchFrame {
  const pulse = (duration: number) => (1 - Math.min(1, ms / Math.max(1, duration))) ** 2
  return {
    x, y, trailX: 0, trailY: 0,
    radial: (arriving ? -1 : 1) * fx.radialFraction * pulse(fx.radialMs),
    exposure: pulse(fx.exposureMs),
    atmosphere: arriving ? 1 - MathUtils.smoothstep(ms, 0, fx.fadeOutMs)
      : .4 + .6 * MathUtils.smoothstep(ms, 0, fx.fadeInMs),
    labels: arriving ? MathUtils.smoothstep(ms, fx.labelDelayMs, fx.labelDelayMs + fx.labelFadeMs) : 0,
  }
}

// Put the destination in the departing camera's coordinate system. Keep the
// layouts independent even when the same species appears in both graphs.
function panorama(from: Layout, to: Layout, target: View, origin: Vector3, rig: GraphCamera): Layout {
  const scale = rig.currentView.distance / (target.distance * graphSwitch.wideDistance)
  const copies = new Map<string, PositionedNode>()
  for (const node of to.nodes) {
    const point = new Vector3(node.x, -node.y, node.z).sub(target.center)
      .multiplyScalar(scale).applyQuaternion(rig.lens.quaternion).add(origin)
    copies.set(node.id, { ...node, id: 'incoming:' + node.id,
      x: point.x, y: -point.y, z: point.z, radius: node.radius * scale })
  }
  const links = to.links.map(link => ({
    ...link, source: copies.get((link.source as PositionedNode).id)!,
    target: copies.get((link.target as PositionedNode).id)!,
  }))
  return { nodes: [...from.nodes, ...copies.values()], links: [...from.links, ...links] }
}

export function beginGraphSwitch(rig: GraphCamera, from: Layout, width: number, height: number,
  signal: AbortSignal, show: (layout?: Layout) => void, sound: (kind?: 'switchZoom' | 'switchMove') => void,
  paint: (frame?: SwitchFrame) => void) {
  const original = rig.currentView
  const overview = rig.fittedView(from.nodes)
  const wide = { ...original, center: overview.center,
    distance: Math.max(overview.distance * graphSwitch.wideDistance, original.distance * graphSwitch.minPullBack) }
  let restore = original
  let panX = 0, panY = 0
  let cancelFrame: (() => void) | undefined

  function abort() {
    cancelFrame?.()
    sound()
    paint()
    show()
    rig.setShot(restore)
  }
  signal.addEventListener('abort', abort, { once: true })

  function animate(duration: number, draw: (t: number) => void) {
    return new Promise<void>(resolve => {
      let frame: number
      const start = performance.now()
      function tick(now: number) {
        const t = duration <= 0 ? 1 : Math.max(0, Math.min(1, (now - start) / duration))
        draw(t)
        if (t < 1) frame = requestAnimationFrame(tick)
        else {
          cancelFrame = undefined
          resolve()
        }
      }
      cancelFrame = () => { cancelAnimationFrame(frame); resolve() }
      tick(start)
    })
  }

  // 两张图谱都已就绪，先硬切，再让剩余距离随惯性逐渐减小。
  sound('switchZoom')
  show(from)
  const pulledBack = animate(graphSwitch.pullBackMs, t => {
    paint(cutFrame(t * graphSwitch.pullBackMs, false))
    rig.setShot({ ...wide, distance: wide.distance * (1 - graphSwitch.pullBackFraction * coast(t)) })
  })

  return {
    async panTo(to: Layout) {
      await pulledBack
      if (signal.aborted) return
      const angle = Math.random() * Math.PI * 2
      const x = Math.cos(angle), y = Math.sin(angle)
      // 额外间距按短边计算，避免竖屏纵向平移时两张图谱相隔太远。
      const span = 1 / Math.max(Math.abs(x) / width, Math.abs(y) / height)
      const pixels = span + graphSwitch.gapFraction * Math.min(width, height)
      panX = x * pixels
      panY = -y * pixels
      const offset = new Vector3(x, y, 0).multiplyScalar(pixels / rig.plane.scale)
        .applyQuaternion(rig.lens.quaternion)
      const end = wide.center.clone().add(offset)
      show(panorama(from, to, rig.fittedView(to.nodes), end, rig))
      sound('switchMove')
      await animate(graphSwitch.travelMs, t => {
        const progress = MathUtils.smoothstep(t, 0, 1)
        // Normalized derivative of smoothstep, opposite the graph's motion.
        const trail = fx.trailPx * 4 * t * (1 - t)
        paint({ x: panX * progress, y: panY * progress, trailX: x * trail, trailY: -y * trail,
          radial: 0, exposure: 0, atmosphere: 1, labels: 0 })
        rig.setShot({ ...wide, center: wide.center.clone().lerp(end, progress) })
      })
    },
    async zoomIn() {
      restore = rig.currentView
      sound('switchZoom')
      await animate(graphSwitch.pushInMs, t => {
        paint(cutFrame(t * graphSwitch.pushInMs, true, panX, panY))
        rig.setShot({ ...restore, distance: restore.distance * (1 + graphSwitch.pushInFraction * coast(t)) })
      })
      if (signal.aborted) return
      signal.removeEventListener('abort', abort)
      paint()
      rig.focusOn(undefined)
    },
  }
}
