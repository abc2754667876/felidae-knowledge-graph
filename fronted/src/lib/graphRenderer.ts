import { Color, ColorManagement } from 'three'
import type { Projection } from './graphCamera'
import type { PositionedLink } from './graphLayout'

export type Point = Projection & { opacity: number; nodeOpacity: number; blur: number }
export type Segment = { source: Point; target: Point; link: PositionedLink; active: boolean; backbone: boolean; filtered: boolean }

// Use the same reciprocal-depth tolerance for billboards and line fragments.
// At rest, depths from about 0.88 to 1.16 times the focus distance stay sharp.
const focusTolerance = .14
const maxBlur = 3.6

export function depthStyle(depth: number, focus: number, blurScale: number, light: boolean, important: boolean) {
  const distance = Math.max(1, depth)
  const defocus = Math.max(0, Math.abs(1 - focus / distance) - focusTolerance)
  const blur = Math.min(maxBlur, defocus * blurScale)
  const fog = Math.max(0, distance / focus - 1)
  const nearFade = Math.min(1, Math.max(0, (depth - 15) / 46))
  const opacity = nearFade * (important ? 1 : .19 + .81 * Math.exp(-fog * (light ? 1.55 : 1.85)))
  return { blur, opacity, nearFade }
}

// Each instance is a camera-facing disk or a projected 3D segment. Interpolate
// reciprocal eye depth in screen space so crossings use the real depth buffer.
const vertex = `#version 300 es
layout(location=0) in vec4 startPoint;
layout(location=1) in vec4 endPoint;
layout(location=2) in vec4 fill;
layout(location=3) in vec4 border;
layout(location=4) in vec4 shape;
layout(location=5) in vec4 optics;
uniform vec2 viewport;
out vec2 local;
out vec4 color;
out vec4 stroke;
out vec4 params;
out vec2 effects;
void main() {
  vec2 uv = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  vec2 pixel;
  float inverseDepth;
  if (shape.x > 0.) {
    local = (uv * 2. - 1.) * (shape.x + shape.z + shape.y + 2. * optics.x + 2.);
    pixel = startPoint.xy + local;
    inverseDepth = 1. / startPoint.z;
    effects = optics.xy;
  } else {
    vec2 delta = endPoint.xy - startPoint.xy;
    float len = max(length(delta), .001);
    vec2 normal = vec2(-delta.y, delta.x) / len;
    float t = mix(startPoint.w / len, 1. - endPoint.w / len, uv.x);
    local = vec2(t * len, (uv.y * 2. - 1.) * (shape.y + 5.));
    pixel = startPoint.xy + delta * t + normal * local.y;
    inverseDepth = mix(1. / startPoint.z, 1. / endPoint.z, t);
    effects = mix(optics.xy, optics.zw, t);
  }
  gl_Position = vec4(pixel / viewport * vec2(2., -2.) + vec2(-1., 1.), 1. - 2. * inverseDepth, 1.);
  color = fill;
  stroke = border;
  params = shape;
}`

const fragment = `#version 300 es
precision highp float;
in vec2 local;
in vec4 color;
in vec4 stroke;
in vec4 params;
in vec2 effects;
out vec4 result;
uniform vec3 halo;
uniform vec3 ring;
uniform float aa;
uniform float focusDistance;
uniform float aperture;
float coverage(float d, float softness) {
  return 1. - smoothstep(-softness, softness, d);
}
void main() {
  float softness = aa + effects.x * 1.65;
  if (params.x > 0.) {
    float d = length(local) - params.x;
    float outer = coverage(d - params.y * .5, softness);
    float inner = coverage(d + params.y * .5, softness);
    vec3 rgb = mix(stroke.rgb, color.rgb, inner);
    float alpha = outer;
    if (params.z > 0.) {
      float edge = d - params.z;
      float line = coverage(abs(edge) - .55, softness) * params.w / max(1., softness);
      float glow = coverage(edge, softness) * stroke.a;
      float extra = (1. - outer) * (line + glow);
      rgb = (rgb * outer + extra * mix(halo, ring, line / max(.001, line + glow))) / max(.001, outer + extra);
      alpha += extra;
    }
    result = vec4(rgb, alpha * effects.y * color.a);
  } else {
    if (params.w > 0. && mod(local.x, 9.) > 4.) discard;
    // gl_FragCoord.z contains 1 - 1 / depth. A long segment can
    // cross the focal plane even when both endpoints are out of focus.
    float defocus = max(0., abs(1. - focusDistance * (1. - gl_FragCoord.z)) - ${focusTolerance});
    softness = aa + min(${maxBlur}, defocus * aperture) * 1.65;
    float width = params.y * .5;
    float alpha = coverage(abs(local.y) - width, softness) * min(1., (width + aa) / softness);
    result = vec4(color.rgb, alpha * color.a * effects.y);
  }
  if (result.a < .004) discard;
}`

export function createRenderer(canvas: HTMLCanvasElement) {
  const context = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: true })
  if (!context) return
  const gl = context
  const program = gl.createProgram()!
  function compile(type: number, source: string) {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    gl.attachShader(program, shader)
    gl.deleteShader(shader)
  }
  compile(gl.VERTEX_SHADER, vertex)
  compile(gl.FRAGMENT_SHADER, fragment)
  gl.linkProgram(program)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.error(gl.getProgramInfoLog(program))
    gl.deleteProgram(program)
    return
  }
  gl.useProgram(program)
  const buffer = gl.createBuffer()
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer)
  const stride = 24
  for (let i = 0; i < 6; i++) {
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, 4, gl.FLOAT, false, stride * 4, i * 16)
    gl.vertexAttribDivisor(i, 1)
  }
  gl.enable(gl.DEPTH_TEST)
  gl.enable(gl.BLEND)
  gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
  const uniform = (name: string) => gl.getUniformLocation(program, name)
  const viewport = uniform('viewport'), aa = uniform('aa')
  const focusDistance = uniform('focusDistance'), aperture = uniform('aperture')
  const colors = new Map<string, number[]>()
  function palette() {
    const style = getComputedStyle(canvas)
    colors.clear()
    function color(name: string) {
      const css = style.getPropertyValue('--' + name).trim()
      // Parse minified #rgb as well as #rrggbb. Our shader writes CSS channel
      // values directly, so bypass Three's usual sRGB-to-linear conversion.
      return new Color().setStyle(css, ColorManagement.workingColorSpace).toArray()
    }
    for (const name of ['taxon', 'node', 'edge', 'edge-active', 'active-node',
      'family-border', 'subfamily-border', 'genus-border', 'node-border', 'connected-border', 'active-border'])
      colors.set(name, color(name))
    gl.uniform3fv(uniform('halo'), color('halo'))
    gl.uniform3fv(uniform('ring'), color('halo-border'))
  }
  palette()
  let data = new Float32Array()
  let slowFrames = 0, last = 0
  let cap = 2
  function draw(width: number, height: number, points: Point[], edges: Segment[],
    active: string | undefined, connected: Set<string>, focus: number, blurScale: number, litIds?: Set<string>,
    haloOpacity = 1) {
    const now = performance.now()
    const dt = now - last
    last = now
    if (dt < 100 && dt > 25) slowFrames++
    else slowFrames = Math.max(0, slowFrames - 1)
    if (slowFrames > 10) cap = 1
    const ratio = Math.min(devicePixelRatio, cap, Math.sqrt(6000000 / (width * height)))
    const w = Math.round(width * ratio), h = Math.round(height * ratio)
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w
      canvas.height = h
    }
    gl.viewport(0, 0, w, h)
    gl.uniform2f(viewport, width, height)
    gl.uniform1f(aa, .7 / ratio)
    gl.uniform1f(focusDistance, focus)
    gl.uniform1f(aperture, blurScale * (cap === 1 ? .72 : 1))
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    const size = (points.length + edges.length) * stride
    if (data.length < size) {
      data = new Float32Array(size)
      gl.bufferData(gl.ARRAY_BUFFER, data.byteLength, gl.DYNAMIC_DRAW)
    }
    let offset = 0
    const quality = cap === 1 ? .72 : 1
    for (const { node, x, y, depth, scale, blur, nodeOpacity } of points) {
      if (!nodeOpacity) continue
      const lit = active === node.id || !!litIds?.has(node.id), related = connected.has(node.id)
      const type = node.type.toLowerCase()
      const base = colors.has(type + '-border') ? type : 'node'
      const fill = lit ? 'active-node' : type === 'country' || type === 'continent' ? 'node' : 'taxon'
      const border = lit ? 'active' : related ? 'connected' : base
      const line = lit || base === 'family' ? 3 : base === 'subfamily' ? 4 : 2
      data.set([x, y, depth, 0, 0, 0, 0, 0,
        ...colors.get(fill)!, nodeOpacity,
        ...colors.get(border + '-border')!, (lit ? .1 : .045) * haloOpacity,
        node.radius * scale, line * scale, lit || type !== 'species' ? 7 * scale : 0, (lit ? .6 : .22) * haloOpacity,
        blur * quality, 1, 0, 0], offset)
      offset += stride
    }
    // Draw the far-to-near disks first. Translucent lines only read depth,
    // otherwise a faint foreground link punches a gap in a disk behind it.
    submit(offset)
    offset = 0
    for (const { source: a, target: b, link, active: lit, backbone, filtered } of edges) {
      const start = (a.node.radius + 3) * a.scale, end = (b.node.radius + 5) * b.scale
      if (Math.hypot(a.x - b.x, a.y - b.y) <= start + end) continue
      const alpha = filtered ? .08 : lit ? .95 : active ? .08 : backbone ? .65 : .48
      data.set([a.x, a.y, a.depth, start, b.x, b.y, b.depth, end,
        ...colors.get(lit ? 'edge-active' : 'edge')!, alpha, 0, 0, 0, 0,
        0, lit ? 1.8 : backbone ? 1.4 : 1, 0, Number(link.uncertain),
        a.blur * quality, a.opacity, b.blur * quality, b.opacity], offset)
      offset += stride
    }
    gl.depthMask(false)
    submit(offset)
    gl.depthMask(true)
  }
  function submit(offset: number) {
    if (!offset) return
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, offset)
    gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, offset / stride)
  }
  return { draw, palette, dispose() { gl.deleteBuffer(buffer); gl.deleteProgram(program) } }
}
