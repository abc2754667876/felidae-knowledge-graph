<script setup lang="ts">
import { ref, watchEffect } from 'vue'
import type { SwitchFrame } from '../lib/graphSwitch'
import type { Point, Segment } from '../lib/graphRenderer'

const props = defineProps<{
  frame: SwitchFrame
  width: number
  height: number
  topInset: number
  light: boolean
  points: Point[]
  edges: Segment[]
}>()
const layer = ref<HTMLCanvasElement>()

// Stationary particles at different depths. Wrap beyond the viewport so even
// a long diagonal pan has a continuous background without a giant texture.
const particles = Array.from({ length: 260 }, () => ({
  x: Math.random(), y: Math.random(), depth: Math.random() ** 2, brightness: .09 + Math.random() * .28,
}))
const wrap = (value: number, size: number) => value - Math.floor(value / size) * size

watchEffect(() => {
  const ctx = layer.value?.getContext('2d')
  if (!ctx) return
  const { frame, width, height, topInset, light, points, edges } = props
  const { atmosphere, exposure, radial, trailX, trailY } = frame
  const cx = width / 2, cy = (height + topInset) / 2
  const radius = Math.hypot(cx, cy)
  const tint = light ? '#557995' : '#cbeaff'
  ctx.clearRect(0, 0, width, height)
  if (!atmosphere && !exposure) return

  const glow = (x: number, y: number, r: number, color: string, opacity: number, soft = false) => {
    const gradient = ctx.createRadialGradient(x, y, 0, x, y, r)
    gradient.addColorStop(0, color)
    if (soft) {
      // 近似高斯衰减，外缘的亮度和斜率都逐渐趋近于零。
      gradient.addColorStop(.2, color + 'cc')
      gradient.addColorStop(.4, color + '69')
      gradient.addColorStop(.6, color + '23')
      gradient.addColorStop(.8, color + '08')
    }
    gradient.addColorStop(1, color + '00')
    ctx.fillStyle = gradient
    ctx.globalAlpha = opacity
    ctx.fillRect(x - r, y - r, r * 2, r * 2)
  }

  ctx.globalAlpha = atmosphere * .085
  ctx.fillStyle = '#5683a0'
  ctx.fillRect(0, 0, width, height)
  const short = Math.min(width, height)
  for (const p of particles.slice(0, 9)) {
    const x = wrap(p.x * width - frame.x * (.12 + .16 * p.depth), width)
    const y = wrap(p.y * height - frame.y * (.12 + .16 * p.depth), height)
    const fade = Math.min(1, x / short * 5, (width - x) / short * 5, y / short * 5, (height - y) / short * 5)
    glow(x, y, short * (.44 + p.brightness), '#6699b5', atmosphere * fade * .075)
  }

  ctx.lineCap = 'round'
  ctx.strokeStyle = tint
  for (const p of particles) {
    const speed = .1 + .68 * p.depth
    const x = wrap(p.x * (width + 64) - frame.x * speed, width + 64) - 32
    const y = wrap(p.y * (height + 64) - frame.y * speed, height + 64) - 32
    ctx.globalAlpha = atmosphere * p.brightness * (light ? .65 : 1)
    ctx.lineWidth = .8 + p.depth
    ctx.beginPath()
    ctx.moveTo(x, y)
    ctx.lineTo(x + .1 + speed * (trailX + radial * (x - cx)), y + speed * (trailY + radial * (y - cy)))
    ctx.stroke()
  }

  const shade = ctx.createRadialGradient(cx, cy, radius * .25, cx, cy, radius)
  shade.addColorStop(0, '#00000000')
  shade.addColorStop(1, light ? '#537485' : '#020508')
  ctx.globalAlpha = atmosphere * (light ? .16 : .62)
  ctx.fillStyle = shade
  ctx.fillRect(0, 0, width, height)
  if (exposure) glow(cx, cy, radius, tint, exposure * (light ? .10 : .17))

  // Sample only projected geometry, keeping labels and controls out of the blur.
  for (const { node, x, y, scale, nodeOpacity } of points) {
    const r = node.radius * scale * 6 + 7
    if (x < -r || x > width + r || y < -r || y > height + r) continue
    glow(x, y, r, tint, atmosphere * nodeOpacity * (light ? .15 : .19), true)
  }
  const strength = Math.min(1, Math.hypot(trailX, trailY) / 6 + Math.abs(radial) * 25)
  if (!strength) return
  ctx.fillStyle = tint
  ctx.lineWidth = 1
  for (let i = 1; i <= 10; i++) {
    const t = i / 10
    const opacity = strength * (1 - t * .9)
    ctx.save()
    ctx.translate(t * (trailX - radial * cx), t * (trailY - radial * cy))
    ctx.scale(1 + t * radial, 1 + t * radial)
    ctx.globalAlpha = opacity * .035
    ctx.beginPath()
    for (const { source, target } of edges) {
      ctx.moveTo(source.x, source.y)
      ctx.lineTo(target.x, target.y)
    }
    ctx.stroke()
    for (const { node, x, y, scale, nodeOpacity } of points) {
      ctx.globalAlpha = opacity * nodeOpacity * .105
      ctx.beginPath()
      ctx.arc(x, y, node.radius * scale, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }
}, { flush: 'post' })
</script>

<template>
  <canvas ref="layer" class="graph-switch-effects" :width="width" :height="height" aria-hidden="true" />
</template>

<style scoped>
.graph-switch-effects { position: absolute; inset: 0; pointer-events: none; }
</style>
