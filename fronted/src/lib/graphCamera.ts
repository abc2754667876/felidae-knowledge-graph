import { Euler, PerspectiveCamera, Quaternion, Vector3, MathUtils } from 'three'
import type { PositionedNode } from './graphLayout'

type Pose = { center: Vector3; distance: number; yaw: number; pitch: number }
type Sound = 'zoom' | 'move'
const world = (node: PositionedNode) => new Vector3(node.x, -node.y, node.z)
const orientation = (p: Pose) => new Quaternion().setFromEuler(new Euler(p.pitch, p.yaw, 0, 'YXZ'))
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches

const orbitRadiansPerMs = MathUtils.degToRad(1.2) / 1000

function randomOrbitAxis(pitch: number) {
  // A tilted axis gives a spatial orbit. Limit tilt near the poles so the
  // upright camera can follow a full revolution without flipping.
  const tiltLimit = Math.min(MathUtils.degToRad(18), Math.max(0, (1.48 - Math.abs(pitch)) / 2))
  const axis = new Vector3().setFromSphericalCoords(1, Math.random() * tiltLimit, Math.random() * 2 * Math.PI)
  return Math.random() < .5 ? axis.negate() : axis
}

export class GraphCamera {
  readonly lens = new PerspectiveCamera(44, 1, 1, 100000)
  private pose: Pose = { center: new Vector3(), distance: 800, yaw: 0, pitch: 0 }
  private goal?: Pose
  private orbitAxis?: Vector3
  private orbiting = false
  private readonly orbitOffset = new Vector3()
  private frame?: number
  private lastTime = 0
  private motionTime = 0
  private sound: Sound = 'zoom'
  private focal = 1
  private cx = 0
  private cy = 0
  private halfHeight = 1
  private height = 1
  private fitDistance = 800
  private subjects: PositionedNode[] = []
  private focusNode?: PositionedNode
  focus = 800
  speed = 0

  constructor(private refresh: () => void, private play: (sound: Sound) => void, private stop: () => void,
    private onViewChange: () => void) {}

  resize(width: number, height: number, inset: number) {
    this.height = height
    this.cx = width / 2
    this.cy = (height + inset) / 2
    this.halfHeight = Math.max(1, height - this.cy)
    this.lens.setViewOffset(width, height, 0, -inset / 2, width, height)
    this.focal = height * this.lens.projectionMatrix.elements[5] / 2
    this.update()
  }

  setSubjects(nodes: PositionedNode[]) {
    this.subjects = nodes
    this.schedule()
  }

  fit(nodes: PositionedNode[], animate = true) {
    if (!nodes.length) return
    const pose = this.fittedView(nodes)
    this.fitDistance = pose.distance
    this.move(pose, animate)
  }

  fittedView(nodes: PositionedNode[]) {
    const center = new Vector3()
    const bounds = (axis: 'x' | 'y') => {
      const values = nodes.map(n => n[axis])
      return (Math.min(...values) + Math.max(...values)) / 2
    }
    center.set(bounds('x'), -bounds('y'), nodes.find(n => n.type === 'Family')?.z ?? 0)
    const distance = Math.max(this.focal / 1.5, ...nodes.map(n => n.z - center.z + this.focal * Math.max(
      (Math.abs(n.x - center.x) + Math.max(46, n.label.length * 7)) / (this.cx * .8),
      (Math.abs(n.y + center.y) + 46) / (this.halfHeight * .8),
    )))
    return { center, distance, yaw: 0, pitch: 0 }
  }

  get currentView() { return { ...this.pose, center: this.pose.center.clone() } }

  // A cut changes focus with the lens. The switch timeline supplies its own easing.
  setShot(pose: Pose) {
    this.cancel()
    this.pose = pose
    this.focus = pose.distance
    this.updateLens()
    this.refresh()
  }

  get zoom() { return this.fitDistance / this.pose.distance }

  // The SVG hit layer uses the target plane as its coordinate system.
  get plane() {
    const local = this.pose.center.clone().applyQuaternion(this.lens.quaternion.clone().invert())
    const scale = this.focal / this.pose.distance
    return { x: this.cx - local.x * scale, y: this.cy + local.y * scale, scale }
  }

  project(node: PositionedNode) {
    const view = world(node).applyMatrix4(this.lens.matrixWorldInverse)
    const depth = -view.z
    const scale = this.focal / Math.max(this.lens.near, depth)
    const ndc = view.applyMatrix4(this.lens.projectionMatrix)
    return { node, depth, scale, x: this.cx * (1 + ndc.x), y: this.height * (1 - ndc.y) / 2 }
  }

  private offset(dx: number, dy: number, distance: number, pose: Pose) {
    return new Vector3(dx, -dy, 0).multiplyScalar(distance / this.focal).applyQuaternion(orientation(pose))
  }

  zoomBy(factor: number, x = this.cx, y = this.cy, anchor?: PositionedNode, nodes: PositionedNode[] = []) {
    if (factor === 1 || factor <= 0 || !Number.isFinite(factor)) return
    const base = this.goal ?? this.pose
    const center = base.center.clone()
    let distance = base.distance
    const forward = new Vector3(0, 0, -1).applyQuaternion(orientation(base))
    // Shift the orbit plane to the pointed object without moving the eye.
    const minimum = Math.max(80, this.focal / 6)
    if (anchor && factor > 1) {
      const shift = world(anchor).sub(center).dot(forward)
      if (distance + shift > minimum) {
        distance += shift
        center.addScaledVector(forward, shift)
      }
    }
    let next = MathUtils.clamp(distance / factor, minimum, this.fitDistance * 4)
    // Sweep the eye along the cursor ray so a large wheel delta cannot skip
    // through a foreground node between two animation frames.
    if (next < distance) {
      const eye = center.clone().addScaledVector(forward, -distance)
      const ray = this.offset(x - this.cx, y - this.cy, 1, base).add(forward)
      const length = ray.length()
      ray.normalize()
      for (const node of nodes) {
        const relative = world(node).sub(eye)
        const along = relative.dot(ray)
        if (along <= 0) continue
        const radius = node.radius + 22
        const chord = radius * radius - (relative.lengthSq() - along * along)
        if (chord > 0) next = Math.max(next, distance - Math.max(0, along - Math.sqrt(chord)) / length)
      }
    }
    center.add(this.offset(x - this.cx, y - this.cy, distance - next, base))
    this.move({ ...base, center, distance: next })
  }

  pan(dx: number, dy: number, animate = false) {
    const base = this.goal ?? this.pose
    const center = base.center.clone().sub(this.offset(dx, dy, base.distance, base))
    this.move({ ...base, center }, animate)
  }

  rotate(dx: number, dy: number) {
    const base = this.goal ?? this.pose
    this.move({ ...base, yaw: base.yaw - dx * .005,
      pitch: MathUtils.clamp(base.pitch - dy * .005, -1.48, 1.48) })
  }

  drag(node: PositionedNode, dx: number, dy: number) {
    this.onViewChange()
    const delta = this.offset(dx, dy, this.project(node).depth, this.pose)
    node.x += delta.x
    node.y -= delta.y
    node.z += delta.z
    this.refresh()
    this.schedule()
  }

  focusOn(node?: PositionedNode) {
    this.focusNode = node
    this.schedule()
  }

  captureView() {
    const pose = { ...this.pose, center: this.pose.center.clone() }
    const focusNode = this.focusNode
    const fitDistance = this.fitDistance
    this.cancel()
    return (animate = true) => {
      this.fitDistance = fitDistance
      this.focusOn(focusNode)
      this.move({ ...pose, center: pose.center.clone() }, animate)
    }
  }

  locate(node: PositionedNode, context: PositionedNode[] = []) {
    this.focusOn(node)
    const center = world(node)
    let distance = Math.max(150, this.focal / 2.4, node.radius * 9)
    // Keep the target centered and fit its neighbors in the current orientation.
    const inverse = orientation(this.pose).invert()
    for (const neighbor of context) {
      const offset = world(neighbor).sub(center).applyQuaternion(inverse)
      distance = Math.max(distance, offset.z + this.focal * Math.max(
        (Math.abs(offset.x) + 46) / (this.cx * .85),
        (Math.abs(offset.y) + 46) / (this.halfHeight * .85),
      ))
    }
    this.move({ ...this.pose, center, distance })
  }

  startIdleOrbit() {
    if (!this.subjects.length || reduced()) return
    this.orbitAxis ??= randomOrbitAxis(this.pose.pitch)
    this.orbiting = true
    this.schedule()
  }

  pauseIdleOrbit() {
    this.orbiting = false
  }

  stopIdleOrbit() {
    this.pauseIdleOrbit()
    this.orbitAxis = undefined
  }

  interruptMove() {
    if (this.goal) this.cancel()
  }

  cancel() {
    this.pauseIdleOrbit()
    if (this.frame !== undefined) cancelAnimationFrame(this.frame)
    if (this.goal) this.stop()
    this.frame = undefined
    this.goal = undefined
    this.speed = 0
  }

  private move(target: Pose, animate = true) {
    const p = this.pose
    if (p.center.equals(target.center) && p.distance === target.distance &&
        p.yaw === target.yaw && p.pitch === target.pitch) {
      this.interruptMove()
      return
    }
    this.onViewChange()
    this.sound = target.distance === p.distance ? 'move' : 'zoom'
    if (!animate || reduced()) {
      this.cancel()
      this.pose = target
      this.update()
      if (animate) this.play(this.sound)
      return
    }
    if (!this.goal) this.motionTime = 0
    this.goal = target
    this.play(this.sound)
    this.schedule()
  }

  private schedule() {
    if (this.frame !== undefined) return
    this.lastTime = performance.now()
    this.frame = requestAnimationFrame(this.tick)
  }

  private tick = (time: number) => {
    this.frame = undefined
    const dt = MathUtils.clamp(time - this.lastTime, 1, 64)
    const goal = this.goal
    const p = this.pose
    this.speed *= Math.exp(-dt / 75)
    if (goal) {
      this.motionTime += dt
      const ramp = Math.min(1, this.motionTime / 48)
      const blend = reduced() ? 1 : 1 - Math.exp(-dt * ramp / 85)
      const remaining = p.center.distanceTo(goal.center) + Math.abs(goal.distance - p.distance)
        + p.distance * (Math.abs(goal.yaw - p.yaw) + Math.abs(goal.pitch - p.pitch))
      this.speed = Math.min(1, remaining / p.distance * 2)
      if (remaining < .025 || blend === 1) {
        this.pose = goal
        this.goal = undefined
        this.stop()
      } else {
        p.center.lerp(goal.center, blend)
        p.distance = MathUtils.lerp(p.distance, goal.distance, blend)
        p.pitch = MathUtils.lerp(p.pitch, goal.pitch, blend)
        p.yaw = MathUtils.lerp(p.yaw, goal.yaw, blend)
        this.play(this.sound)
      }
    } else if (this.orbiting && this.orbitAxis) {
      const offset = this.orbitOffset.setFromSphericalCoords(1, Math.PI / 2 + p.pitch, p.yaw)
      offset.applyAxisAngle(this.orbitAxis, orbitRadiansPerMs * dt)
      p.yaw = Math.atan2(offset.x, offset.z)
      p.pitch = Math.atan2(-offset.y, Math.hypot(offset.x, offset.z))
    }
    this.update(dt)
    this.lastTime = time
  }

  private focusTarget() {
    const visibleDepth = (node: PositionedNode) => {
      const { x, y, depth } = this.project(node)
      return depth > 15 && x >= 0 && x <= this.cx * 2 && y >= 0 && y <= this.height ? depth : undefined
    }
    const selectedDepth = this.focusNode && visibleDepth(this.focusNode)
    if (selectedDepth !== undefined) return selectedDepth

    // The orbit pivot stays in world space. Let the optical working distance
    // travel with the eye, but keep it inside the visible graph's middle depths.
    const depths: number[] = []
    for (const node of this.subjects) {
      const depth = visibleDepth(node)
      if (depth !== undefined) depths.push(depth)
    }
    if (!depths.length) return this.pose.distance
    depths.sort((a, b) => a - b)
    const percentile = (fraction: number) => {
      const i = (depths.length - 1) * fraction
      return MathUtils.lerp(depths[Math.floor(i)]!, depths[Math.ceil(i)]!, i % 1)
    }
    return MathUtils.clamp(this.fitDistance, percentile(.2), percentile(.8))
  }

  private updateLens() {
    const p = this.pose
    this.lens.quaternion.copy(orientation(p))
    this.lens.position.set(0, 0, p.distance).applyQuaternion(this.lens.quaternion).add(p.center)
    this.lens.updateMatrixWorld()
  }

  private update(dt = 0) {
    this.updateLens()
    const target = this.focusTarget()
    const smooth = !reduced() && Math.abs(target - this.focus) > .1
    this.focus = smooth ? MathUtils.lerp(this.focus, target, 1 - Math.exp(-dt / 80)) : target
    this.refresh()
    if (this.goal || this.orbiting || smooth) this.schedule()
  }
}

export type Projection = ReturnType<GraphCamera['project']>
