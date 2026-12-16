<template>
  <div ref="containerRef" class="orb-container" :class="[className, { 'is-rendered': rendered }]" :style="style" aria-hidden="true">
    <canvas ref="canvasRef" class="orb-canvas" />
  </div>
</template>

<script setup lang="ts">
// Adapted from the Vue Bits Orb source supplied for this integration.
import { computed, onMounted, onUnmounted, ref, watch, type CSSProperties } from 'vue'

interface OrbProps {
  colors?: string[]
  hue?: number
  backgroundColor?: string
  size?: number
  glow?: number
  bleed?: number
  wobble?: number
  highlight?: number
  trail?: number
  tiltX?: number
  tiltY?: number
  speed?: number
  hoverIntensity?: number
  rotateOnHover?: boolean
  forceHoverState?: boolean
  followCursor?: boolean
  clickPulse?: boolean
  intro?: boolean
  opacity?: number
  paused?: boolean
  dpr?: number
  className?: string
  style?: CSSProperties
}

type RGB = [number, number, number]
const INTRO_SECONDS = 1.1
const FOCAL = 3.2
const VERTEX = `#version 300 es
in vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }`
const FRAGMENT = `#version 300 es
precision highp float;
uniform vec2 uResolution;
uniform float uTime;
uniform float uRotation;
uniform vec2 uReach;
uniform float uNear;
uniform float uAwake;
uniform vec3 uBackground;
uniform vec3 uColor1;
uniform vec3 uColor2;
uniform vec3 uColor3;
uniform float uScale;
uniform float uWobble;
uniform float uGlow;
uniform float uBleed;
uniform float uHighlight;
uniform float uSwirl;
uniform float uOrbit;
uniform vec2 uEcho;
uniform float uReveal;
uniform float uOpacity;
uniform float uTrail;
uniform vec2 uTilt;
out vec4 outColor;

vec3 hash33(vec3 p3) {
  p3 = fract(p3 * vec3(0.1031, 0.11369, 0.13787));
  p3 += dot(p3, p3.yxz + 19.19);
  return -1.0 + 2.0 * fract(vec3(p3.x + p3.y, p3.x + p3.z, p3.y + p3.z) * p3.zyx);
}
float snoise3(vec3 p) {
  const float K1 = 0.333333333;
  const float K2 = 0.166666667;
  vec3 i = floor(p + (p.x + p.y + p.z) * K1);
  vec3 d0 = p - (i - (i.x + i.y + i.z) * K2);
  vec3 e = step(vec3(0.0), d0 - d0.yzx);
  vec3 i1 = e * (1.0 - e.zxy);
  vec3 i2 = 1.0 - e.zxy * (1.0 - e);
  vec3 d1 = d0 - (i1 - K2);
  vec3 d2 = d0 - (i2 - K1);
  vec3 d3 = d0 - 0.5;
  vec4 h = max(0.6 - vec4(dot(d0, d0), dot(d1, d1), dot(d2, d2), dot(d3, d3)), 0.0);
  vec4 n = h * h * h * h * vec4(dot(d0, hash33(i)), dot(d1, hash33(i + i1)), dot(d2, hash33(i + i2)), dot(d3, hash33(i + 1.0)));
  return dot(vec4(31.316), n);
}
float light1(float intensity, float attenuation, float dist) { return intensity / (1.0 + dist * attenuation); }
float light2(float intensity, float attenuation, float dist) { return intensity / (1.0 + dist * dist * attenuation); }

vec4 draw(vec2 uv) {
  float rawLen = length(uv);
  vec2 dir = rawLen > 0.0001 ? uv / rawLen : vec2(1.0, 0.0);
  float reachAmount = length(uReach);
  vec2 reachDir = reachAmount > 0.00001 ? uReach / reachAmount : vec2(1.0, 0.0);
  float facing = exp((dot(dir, reachDir) - 1.0) * 3.2);
  float len = max(rawLen - reachAmount * facing * smoothstep(0.25, 0.65, rawLen), 0.0);
  uv = dir * len;
  float ang = atan(dir.y, dir.x);
  float invLen = len > 0.0 ? 1.0 / len : 0.0;
  float near = facing * uNear;
  float bgLuminance = dot(uBackground, vec3(0.299, 0.587, 0.114));
  float n0 = snoise3(vec3(uv * 0.65, uTime * 0.5)) * 0.5 + 0.5;
  float r0 = mix(0.8 - 0.04 * uWobble, 0.8 + 0.04 * uWobble, n0);
  float d0 = distance(uv, (r0 * invLen) * uv);
  float v0 = light1(1.0, 10.0 / uGlow, d0);
  v0 *= smoothstep(r0 * 1.05, r0, len);
  float reach = max(uBleed, 0.04);
  float innerFade = smoothstep(r0 * (1.0 - 0.2 * reach), r0 * (1.0 - 0.05 * reach), len);
  v0 *= mix(innerFade, 1.0, bgLuminance * 0.7 * min(uBleed, 1.0));
  float body = smoothstep(0.8 - 0.2 * reach, 0.8, len);
  float cl = cos(ang + uSwirl) * 0.5 + 0.5;
  vec2 pos = vec2(cos(uOrbit), sin(uOrbit)) * r0;
  float d = distance(uv, pos);
  vec2 head = vec2(cos(uOrbit), sin(uOrbit));
  float lag = atan(head.x * dir.y - head.y * dir.x, dot(dir, head));
  float trail = uTrail > 0.0 ? smoothstep(0.0, 0.35, lag) * exp(-max(lag, 0.0) * 2.6 / uTrail) : 0.0;
  float v1 = (light2(1.5, 5.0, d) + trail * 0.6) * uHighlight;
  v1 *= light1(1.0, 50.0, d0);
  float band = v0 * smoothstep(1.0, mix(0.6, 1.0, n0 * 0.5), len) * body;
  float heat = pow(clamp(band / 0.82, 0.0, 1.0), 3.0);
  float bloom = light2(1.0, 160.0 / uGlow, max(len - r0, 0.0)) * smoothstep(0.4, 0.0, len - r0) * step(r0, len);
  float v2 = smoothstep(1.0, mix(0.6, 1.0, n0 * 0.5), len);
  float v3 = body;
  vec3 colBase = mix(uColor1, uColor2, cl);
  float fadeAmount = mix(1.0, 0.1, bgLuminance);
  float echoD = abs(len - r0 - uEcho.x);
  float echo = light1(1.0, 60.0, echoD) * smoothstep(0.12, 0.0, echoD) * uEcho.y;
  vec3 darkCol = mix(uColor3, colBase, v0);
  darkCol = (darkCol + v1) * v2 * v3 * (1.0 + uAwake + near * 0.35) + mix(colBase, vec3(1.0), 0.25) * heat * (0.28 + near * 0.3);
  darkCol = clamp(darkCol + colBase * (bloom * 0.1 + echo), 0.0, 1.0);
  vec3 lightCol = (colBase + v1) * mix(1.0, v2 * v3, fadeAmount);
  lightCol = mix(uBackground, lightCol, clamp(v0 + echo, 0.0, 1.0));
  lightCol = mix(lightCol, colBase, clamp(v0, 0.0, 1.0) * clamp(near * 0.4 + uAwake, 0.0, 0.6));
  lightCol = clamp(mix(lightCol, vec3(1.0), clamp(v1 * 0.35, 0.0, 0.6)), 0.0, 1.0);
  vec3 finalCol = mix(darkCol, lightCol, bgLuminance);
  float intensity = max(max(finalCol.r, finalCol.g), finalCol.b);
  float alpha = mix(intensity, clamp(v0 + echo, 0.0, 1.0), bgLuminance);
  return vec4(finalCol / (intensity + 1e-5), alpha);
}
vec2 toPlane(vec2 p, out float hit) {
  float cx = cos(uTilt.x), sx = sin(uTilt.x), cy = cos(uTilt.y), sy = sin(uTilt.y);
  vec3 ex = vec3(cy, 0.0, -sy);
  vec3 ey = vec3(sy * sx, cx, cy * sx);
  vec3 normal = vec3(sy * cx, -sx, cy * cx);
  vec3 origin = vec3(0.0, 0.0, 3.2);
  vec3 ray = vec3(p, -3.2);
  float denom = dot(normal, ray);
  float t = -dot(normal, origin) / (abs(denom) > 0.00001 ? denom : -0.00001);
  hit = t > 0.0 ? 1.0 : 0.0;
  vec3 q = origin + ray * t;
  return vec2(dot(q, ex), dot(q, ey));
}
void main() {
  vec2 uv = (gl_FragCoord.xy - uResolution * 0.5) / min(uResolution.x, uResolution.y) * 2.0;
  uv *= uScale;
  float hit = 1.0;
  if (abs(uTilt.x) + abs(uTilt.y) > 0.0001) uv = toPlane(uv, hit);
  float s = sin(uRotation), c = cos(uRotation);
  uv = vec2(c * uv.x - s * uv.y, s * uv.x + c * uv.y);
  vec4 col = draw(uv);
  float dither = (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 255.0;
  float alpha = clamp(col.a * hit * uReveal * uOpacity + dither * step(0.001, col.a), 0.0, 1.0);
  outColor = vec4(col.rgb * alpha * alpha, alpha);
}`

const UNIFORMS = ['uResolution', 'uTime', 'uRotation', 'uReach', 'uNear', 'uAwake', 'uBackground', 'uColor1', 'uColor2', 'uColor3', 'uScale', 'uWobble', 'uGlow', 'uBleed', 'uHighlight', 'uSwirl', 'uOrbit', 'uEcho', 'uReveal', 'uOpacity', 'uTrail', 'uTilt'] as const
type Uniforms = Record<typeof UNIFORMS[number], WebGLUniformLocation | null>
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
const P = withDefaults(defineProps<OrbProps>(), {
  colors: () => ['#7cff67', '#4cc2e9', '#0c4a3a'], hue: 0, backgroundColor: '#000000',
  size: 1, glow: 1, bleed: 1, wobble: 1, highlight: 1, trail: 1, tiltX: 0, tiltY: 0,
  speed: 1, hoverIntensity: 1, rotateOnHover: true, forceHoverState: false,
  followCursor: true, clickPulse: true, intro: true, opacity: 1, paused: false,
})
const settings = computed(() => ({
  ...P,
  colors: [P.colors[0] ?? '#7cff67', P.colors[1] ?? P.colors[0] ?? '#4cc2e9', P.colors[2] ?? '#0c4a3a'] as [string, string, string],
  size: clamp(P.size, 0.1, 3), glow: clamp(P.glow, 0.1, 5), bleed: clamp(P.bleed, 0, 4),
  wobble: Math.max(0, P.wobble), highlight: Math.max(0, P.highlight), trail: Math.max(0, P.trail),
  tiltX: clamp(P.tiltX, -70, 70), tiltY: clamp(P.tiltY, -70, 70),
  hoverIntensity: Math.max(0, P.hoverIntensity), opacity: clamp(P.opacity, 0, 1),
}))
const containerRef = ref<HTMLDivElement>()
const canvasRef = ref<HTMLCanvasElement>()
const rendered = ref(false)
let wakeHandler: (() => void) | undefined
let teardown: (() => void) | undefined
watch(settings, () => wakeHandler?.())

onMounted(() => {
  const container = containerRef.value, canvas = canvasRef.value
  if (!container || !canvas) return
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false })
  if (!gl) return
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)
    if (!shader) return null
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader
    gl.deleteShader(shader)
    return null
  }
  const vertex = compile(gl.VERTEX_SHADER, VERTEX), fragment = compile(gl.FRAGMENT_SHADER, FRAGMENT)
  const program = gl.createProgram()
  if (!vertex || !fragment || !program) {
    if (vertex) gl.deleteShader(vertex)
    if (fragment) gl.deleteShader(fragment)
    if (program) gl.deleteProgram(program)
    return
  }
  gl.attachShader(program, vertex)
  gl.attachShader(program, fragment)
  gl.bindAttribLocation(program, 0, 'aPosition')
  gl.linkProgram(program)
  gl.deleteShader(vertex)
  gl.deleteShader(fragment)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { gl.deleteProgram(program); return }
  const u = Object.fromEntries(UNIFORMS.map(name => [name, gl.getUniformLocation(program, name)])) as Uniforms
  const buffer = gl.createBuffer(), vao = gl.createVertexArray()
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  const probe = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
  const cache = new Map<string, RGB>()
  const parse = (value: string): RGB => {
    const cached = cache.get(value)
    if (cached) return cached
    let rgb: RGB = [0, 0, 0]
    if (probe) {
      probe.clearRect(0, 0, 1, 1)
      probe.fillStyle = '#000000'
      probe.fillStyle = value
      probe.fillRect(0, 0, 1, 1)
      const data = probe.getImageData(0, 0, 1, 1).data
      if (data[3]) rgb = [(data[0] ?? 0) / 255, (data[1] ?? 0) / 255, (data[2] ?? 0) / 255]
    }
    cache.set(value, rgb)
    return rgb
  }
  const shiftHue = (rgb: RGB, degrees: number): RGB => {
    if (!degrees) return rgb
    const angle = degrees * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle)
    const [r, g, b] = rgb
    const y = .299 * r + .587 * g + .114 * b
    const i = .596 * r - .274 * g - .322 * b, q = .211 * r - .523 * g + .312 * b
    const ni = i * cos - q * sin, nq = i * sin + q * cos
    return [y + .956 * ni + .621 * nq, y - .272 * ni - .647 * nq, y - 1.106 * ni + 1.703 * nq]
  }
  const view = { width: 1, height: 1 }
  const pointer = { x: 0, y: 0, inside: false }
  const state = { time: 0, swirl: 0, orbit: 0, echo: 1, rotation: 0, hover: 0, near: 0, reachX: 0, reachY: 0, reachSpeedX: 0, reachSpeedY: 0, pulse: 0, pulseSpeed: 0, kick: P.intro && !motion.matches ? 2.5 : 0, reveal: P.intro && !motion.matches ? 0 : 1 }
  let raf = 0, last = 0, visible = true, lost = false
  const toOrb = (x: number, y: number): [number, number] => {
    const s = settings.value, side = Math.min(view.width, view.height)
    const scale = 1 / (s.size * (1 + state.pulse))
    let ux = (x - view.width / 2) / side * 2 * scale, uy = (view.height / 2 - y) / side * 2 * scale
    if (s.tiltX || s.tiltY) {
      const ax = -s.tiltX * Math.PI / 180, ay = s.tiltY * Math.PI / 180
      const cx = Math.cos(ax), sx = Math.sin(ax), cy = Math.cos(ay), sy = Math.sin(ay)
      const denom = sy * cx * ux - sx * uy - cy * cx * FOCAL
      const t = -(cy * cx * FOCAL) / (Math.abs(denom) > .00001 ? denom : -.00001)
      if (t <= 0) return [99, 99]
      const qx = ux * t, qy = uy * t, qz = FOCAL - FOCAL * t
      ux = qx * cy - qz * sy
      uy = qx * sy * sx + qy * cx + qz * cy * sx
    }
    const sin = Math.sin(state.rotation), cos = Math.cos(state.rotation)
    return [cos * ux - sin * uy, sin * ux + cos * uy]
  }
  const render = () => {
    if (lost) return
    const s = settings.value
    const [c1, c2, c3] = s.colors.map(value => shiftHue(parse(value), s.hue)) as [RGB, RGB, RGB]
    const reveal = state.reveal, back = reveal - 1
    const grow = 1 + 2.2 * back ** 3 + 1.2 * back ** 2
    gl.viewport(0, 0, canvas.width, canvas.height)
    gl.useProgram(program)
    gl.bindVertexArray(vao)
    gl.uniform2f(u.uResolution, canvas.width, canvas.height)
    gl.uniform1f(u.uTime, state.time)
    gl.uniform2f(u.uReach, state.reachX, state.reachY)
    gl.uniform1f(u.uNear, state.near)
    gl.uniform1f(u.uAwake, state.hover * s.hoverIntensity * .18)
    gl.uniform1f(u.uRotation, state.rotation)
    gl.uniform3fv(u.uBackground, parse(s.backgroundColor))
    gl.uniform3fv(u.uColor1, c1)
    gl.uniform3fv(u.uColor2, c2)
    gl.uniform3fv(u.uColor3, c3)
    gl.uniform1f(u.uScale, 1 / (s.size * (1 + state.pulse) * (.62 + .38 * grow)))
    gl.uniform1f(u.uWobble, s.wobble)
    gl.uniform1f(u.uGlow, s.glow)
    gl.uniform1f(u.uBleed, s.bleed)
    gl.uniform1f(u.uHighlight, s.highlight)
    gl.uniform2f(u.uEcho, state.echo * .55, state.echo < 1 ? (1 - state.echo) ** 2 : 0)
    gl.uniform1f(u.uSwirl, state.swirl)
    gl.uniform1f(u.uOrbit, state.orbit)
    const fade = Math.min(1, reveal / .55)
    gl.uniform1f(u.uReveal, fade * fade * (3 - 2 * fade))
    gl.uniform1f(u.uOpacity, s.opacity)
    gl.uniform1f(u.uTrail, s.trail)
    gl.uniform2f(u.uTilt, -s.tiltX * Math.PI / 180, s.tiltY * Math.PI / 180)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
  }
  const frame = (now: number) => {
    raf = 0
    if (!visible || document.hidden || lost) { last = 0; return }
    const s = settings.value, reduce = motion.matches
    const dt = last ? clamp((now - last) / 1000, .0005, .05) : 1 / 60
    last = now
    if (s.paused || reduce) { state.reveal = 1; render(); last = 0; return }
    const [px, py] = toOrb(pointer.x, pointer.y), distance = Math.hypot(px, py)
    const region = pointer.inside ? clamp((1.45 - distance) / .4, 0, 1) : 0
    const zone = region * region * (3 - 2 * region), aimed = zone * clamp((distance - .15) / .45, 0, 1)
    state.hover += ((s.forceHoverState ? 1 : zone) - state.hover) * (1 - Math.exp(-dt / .16))
    const reach = .075 * s.hoverIntensity * aimed
    const goalX = distance > .0001 ? px / distance * reach : 0, goalY = distance > .0001 ? py / distance * reach : 0
    state.reachSpeedX += (70 * (goalX - state.reachX) - 7 * state.reachSpeedX) * dt
    state.reachSpeedY += (70 * (goalY - state.reachY) - 7 * state.reachSpeedY) * dt
    state.reachX += state.reachSpeedX * dt
    state.reachY += state.reachSpeedY * dt
    state.near += (aimed * s.hoverIntensity - state.near) * (1 - Math.exp(-dt / .12))
    const step = dt * s.speed
    state.time += step
    state.swirl += step * 2 * (1 + state.kick)
    state.echo = Math.min(1, state.echo + dt / 1.2)
    if (s.rotateOnHover) state.rotation += dt * .3 * state.hover
    const aim = Math.atan2(py, px)
    if (s.followCursor && zone > .5) {
      const delta = Math.atan2(Math.sin(aim - state.orbit), Math.cos(aim - state.orbit))
      state.orbit += delta * (1 - Math.exp(-dt * 6))
    } else { state.orbit -= step }
    state.orbit = Math.atan2(Math.sin(state.orbit), Math.cos(state.orbit))
    state.pulseSpeed += (-170 * state.pulse - 11 * state.pulseSpeed) * dt
    state.pulse += state.pulseSpeed * dt
    state.kick *= Math.exp(-dt * 2.5)
    state.reveal = !s.intro ? 1 : Math.min(1, state.reveal + dt / INTRO_SECONDS)
    render()
    raf = requestAnimationFrame(frame)
  }
  const wake = () => { if (!raf && visible && !document.hidden && !lost) raf = requestAnimationFrame(frame) }
  const resize = () => {
    const width = Math.max(1, container.clientWidth), height = Math.max(1, container.clientHeight)
    const ratio = clamp(P.dpr || window.devicePixelRatio || 1, .5, 2)
    view.width = width; view.height = height
    canvas.width = Math.max(1, Math.round(width * ratio)); canvas.height = Math.max(1, Math.round(height * ratio))
    render(); wake()
  }
  const locate = (event: PointerEvent) => {
    const rect = container.getBoundingClientRect()
    pointer.x = event.clientX - rect.left; pointer.y = event.clientY - rect.top
    pointer.inside = pointer.x >= 0 && pointer.y >= 0 && pointer.x <= rect.width && pointer.y <= rect.height
  }
  const onPointerMove = (event: PointerEvent) => { locate(event); if (!P.paused) wake() }
  const onPointerDown = (event: PointerEvent) => {
    locate(event)
    if (!pointer.inside || !P.clickPulse || P.paused || motion.matches) return
    const [x, y] = toOrb(pointer.x, pointer.y)
    if (Math.hypot(x, y) > 1) return
    state.pulseSpeed += .9; state.kick = 2.2; state.echo = 0; wake()
  }
  const onPointerUp = (event: PointerEvent) => { if (event.pointerType !== 'mouse') pointer.inside = false }
  const onPointerLeave = () => { pointer.inside = false }
  const onVisibility = () => { last = 0; wake() }
  const onContextLost = () => { lost = true; rendered.value = false; cancelAnimationFrame(raf); raf = 0 }
  const resizeObserver = new ResizeObserver(resize)
  resizeObserver.observe(container)
  const intersection = new IntersectionObserver(entries => {
    visible = entries.some(entry => entry.isIntersecting)
    if (visible) { last = 0; wake() }
  })
  intersection.observe(container)
  // Capture also works when the enclosing graph toolbar stops pointer bubbling.
  window.addEventListener('pointermove', onPointerMove, { passive: true, capture: true })
  window.addEventListener('pointerdown', onPointerDown, { passive: true, capture: true })
  window.addEventListener('pointerup', onPointerUp, { passive: true, capture: true })
  window.addEventListener('pointercancel', onPointerUp, { passive: true, capture: true })
  document.documentElement.addEventListener('pointerleave', onPointerLeave)
  document.addEventListener('visibilitychange', onVisibility)
  motion.addEventListener('change', onVisibility)
  canvas.addEventListener('webglcontextlost', onContextLost)
  resize()
  rendered.value = true
  let lastDpr = P.dpr
  wakeHandler = () => { if (P.dpr !== lastDpr) { lastDpr = P.dpr; resize() } else { render(); wake() } }
  teardown = () => {
    cancelAnimationFrame(raf)
    wakeHandler = undefined
    resizeObserver.disconnect(); intersection.disconnect()
    window.removeEventListener('pointermove', onPointerMove, true)
    window.removeEventListener('pointerdown', onPointerDown, true)
    window.removeEventListener('pointerup', onPointerUp, true)
    window.removeEventListener('pointercancel', onPointerUp, true)
    document.documentElement.removeEventListener('pointerleave', onPointerLeave)
    document.removeEventListener('visibilitychange', onVisibility)
    motion.removeEventListener('change', onVisibility)
    canvas.removeEventListener('webglcontextlost', onContextLost)
    gl.deleteProgram(program); gl.deleteBuffer(buffer); gl.deleteVertexArray(vao)
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
})
onUnmounted(() => { teardown?.(); teardown = undefined })
</script>

<style scoped>
.orb-container { position: relative; z-index: 0; width: 100%; height: 100%; overflow: hidden; }
.orb-canvas { position: absolute; inset: 0; display: block; width: 100%; height: 100%; }
/* Keep a visible ring on devices where WebGL2 is unavailable or its context is lost. */
.orb-container::before {
  content: ''; position: absolute; inset: 18%; border-radius: 50%; padding: 2px;
  background: conic-gradient(#7cff67, #4cc2e9, #9eece9, #4cc2e9, #7cff67);
  mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  mask-composite: exclude; opacity: .85; animation: orb-fallback-swirl 6s linear infinite;
}
.orb-container.is-rendered::before { display: none; }
@keyframes orb-fallback-swirl { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .orb-container::before { animation: none; } }
</style>
