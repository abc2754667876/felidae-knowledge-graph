<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import Globe, { type GlobeInstance } from 'globe.gl'
import { Mesh, MeshBasicMaterial, MeshPhongMaterial, SphereGeometry, TextureLoader, SRGBColorSpace } from 'three'
import closeIcon from '../assets/icons/xmark.svg'
import { createGraphAudio } from '../lib/graphAudio'
import { countryTooltip, joinDistributionCountries, loadGlobeDistribution, type CountryFeature, type DistributionCountry } from '../lib/distributionGlobe'

const props = defineProps<{ entityId: string; label: string; species?: boolean }>()
const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>(), surface = ref<HTMLDivElement>()
const loading = ref(true), error = ref(''), notice = ref(''), summary = ref('')
const audio = createGraphAudio()
let world: GlobeInstance | undefined
let controller: AbortController | undefined
let resizeObserver: ResizeObserver | undefined
let clouds: Mesh<SphereGeometry, MeshPhongMaterial> | undefined
let cloudFrame = 0
let disposed = false
let earthUrl: string | undefined
let sideMaterial: MeshBasicMaterial | undefined
let interacting = false, interactionUntil = 0
let interactionKind: 'zoom' | 'move' | undefined
const pointers = new Set<number>()
let removeControls: (() => void) | undefined
const listeners = new AbortController()
const motion = window.matchMedia('(prefers-reduced-motion: reduce)')

function close() { dialog.value?.close() }
function disposeScene() {
  interacting = false; interactionUntil = 0; interactionKind = undefined; pointers.clear()
  cancelAnimationFrame(cloudFrame)
  removeControls?.(); removeControls = undefined
  resizeObserver?.disconnect()
  if (clouds) {
    clouds.removeFromParent()
    clouds.geometry.dispose(); clouds.material.map?.dispose(); clouds.material.dispose()
    clouds = undefined
  }
  if (world) {
    const renderer = world.renderer()
    ;(world.globeMaterial() as MeshPhongMaterial).bumpMap?.dispose()
    world._destructor()
    renderer.forceContextLoss()
    world = undefined
  }
  sideMaterial?.dispose(); sideMaterial = undefined
  surface.value?.replaceChildren()
  if (earthUrl) { URL.revokeObjectURL(earthUrl); earthUrl = undefined }
  audio.stopInteractionSound()
}
function viewportAltitude() {
  return Math.max(1.9, 2.7 / Math.max(.25, (surface.value?.clientWidth || 1) / (surface.value?.clientHeight || 1)) - 1)
}
function changed() {
  // OrbitControls also emits correction/damping frames after a wheel event.
  // Keep the input's sound through those frames instead of inferring a new
  // gesture from tiny (or zero) camera-distance changes.
  if (interactionKind && (interacting || performance.now() < interactionUntil)) {
    audio.playInteractionSound(interactionKind)
  }
}
function pointerInput(event: PointerEvent) {
  if (event.type === 'pointerdown') {
    pointers.add(event.pointerId)
    audio.unlockInteractionAudio(event)
  }
  if (pointers.has(event.pointerId)) {
    interactionKind = pointers.size > 1 || (event.buttons & 4) !== 0 ? 'zoom' : 'move'
  }
}
function wheelInput(event: WheelEvent) {
  interactionKind = 'zoom'
  audio.unlockInteractionAudio(event)
}
function cancelAudio() {
  interacting = false; interactionUntil = 0; interactionKind = undefined; pointers.clear()
  audio.stopInteractionSound(); audio.closeAudioOutput()
}
function visibilityChanged() {
  if (document.hidden) { world?.pauseAnimation(); cancelAudio() }
  else world?.resumeAnimation()
}
function keyboard(event: KeyboardEvent) {
  if (!world || event.target instanceof HTMLButtonElement) return
  const position = world.pointOfView()
  const direction = { ArrowLeft: -8, ArrowRight: 8, ArrowUp: 8, ArrowDown: -8 }[event.key]
  if (direction) {
    interactionKind = 'move'
    event.preventDefault(); audio.unlockInteractionAudio(event)
    world.pointOfView(event.key === 'ArrowLeft' || event.key === 'ArrowRight'
      ? { lng: position.lng + direction } : { lat: Math.max(-85, Math.min(85, position.lat + direction)) })
    audio.playInteractionSound('move')
  } else if (['+', '=', '-', '_'].includes(event.key)) {
    interactionKind = 'zoom'
    event.preventDefault(); audio.unlockInteractionAudio(event)
    world.pointOfView({ altitude: Math.max(.45, Math.min(9, position.altitude * (['+', '='].includes(event.key) ? .85 : 1.15))) })
    audio.playInteractionSound('zoom')
  }
}
async function load() {
  controller?.abort()
  const current = controller = new AbortController()
  disposeScene()
  loading.value = true; error.value = ''; notice.value = ''
  try {
    const signal = AbortSignal.any([current.signal, AbortSignal.timeout(20000)])
    const [boundaries, distributions, earth] = await Promise.all([
      fetch('/globe/countries.geojson', { signal }).then(async response => {
        if (!response.ok) throw new Error('地图边界加载失败，请重试。')
        return await response.json() as { features: CountryFeature[] }
      }),
      loadGlobeDistribution(props.entityId, !!props.species, signal),
      fetch('/globe/earth-blue-marble.jpg', { signal }).then(response => {
        if (!response.ok) throw new Error('地球纹理加载失败，请重试。')
        return response.blob()
      }),
    ])
    if (disposed || current.signal.aborted || !surface.value) return
    earthUrl = URL.createObjectURL(earth)
    const image = new Image()
    image.src = earthUrl
    await image.decode()
    if (disposed || current.signal.aborted) return
    const { countries, unmapped } = joinDistributionCountries(boundaries.features, distributions)
    const highlighted = countries.filter(country => country.distribution)
    summary.value = `已标记 ${new Set(highlighted.map(item => item.distribution!.region.id)).size} 个国家／地区。青绿色为报告分布，琥珀色为不确定分布；两者并存时以琥珀色描边。`
    if (unmapped.length) notice.value = `以下地区暂无可用边界：${unmapped.map(item => item.region.displayName).join('、')}`
    if (!highlighted.length) notice.value = distributions.length ? '暂无可标记的国家级分布；大洲记录不展开为国家分布。' : '暂无公开分布记录。'
    sideMaterial = new MeshBasicMaterial({ visible: false })
    world = new Globe(surface.value, { animateIn: false, rendererConfig: { alpha: true, antialias: true } })
      .width(surface.value.clientWidth).height(surface.value.clientHeight)
      .backgroundColor('rgba(0,0,0,0)')
      .atmosphereColor('#83baff').atmosphereAltitude(.13)
      .globeImageUrl(earthUrl).bumpImageUrl('/globe/earth-topology.png')
      .polygonsData(highlighted)
      .polygonAltitude(item => (item as DistributionCountry).distribution ? .007 : .001)
      .polygonCapColor(item => {
        const data = (item as DistributionCountry).distribution
        return data ? data.reported ? 'rgba(75,225,180,0.46)' : 'rgba(255,186,86,0.48)' : 'rgba(0,0,0,0)'
      })
      .polygonSideMaterial(sideMaterial)
      .polygonStrokeColor(item => {
        const data = (item as DistributionCountry).distribution
        return data ? data.uncertain ? '#ffd18b' : '#80ebcd' : 'rgba(195,219,238,0.13)'
      })
      .polygonsTransitionDuration(0)
      .polygonLabel(item => countryTooltip(item as DistributionCountry))
      .onGlobeReady(() => { if (!disposed && !current.signal.aborted) loading.value = false })
    world.renderer().setPixelRatio(Math.min(window.devicePixelRatio, 2))
    const controls = world.controls()
    controls.enablePan = false; controls.minDistance = 145; controls.maxDistance = 1000
    controls.enableDamping = true; controls.dampingFactor = .09; controls.rotateSpeed = .65; controls.zoomSpeed = .8
    const start = () => { interacting = true }
    const end = () => { interacting = false; interactionUntil = performance.now() + 180 }
    controls.addEventListener('start', start); controls.addEventListener('change', changed); controls.addEventListener('end', end)
    removeControls = () => { controls.removeEventListener('start', start); controls.removeEventListener('change', changed); controls.removeEventListener('end', end) }
    // Focus a representative reported country, rather than an ocean or an uncertain record.
    const focus = [...highlighted].sort((a, b) => b.distribution!.reported - a.distribution!.reported)[0]
    world.pointOfView({ lat: focus?.properties.lat ?? 18, lng: focus?.properties.lng ?? 15, altitude: viewportAltitude() })
    let previousAltitude = viewportAltitude()
    resizeObserver = new ResizeObserver(() => {
      if (!world || !surface.value) return
      world.width(surface.value.clientWidth).height(surface.value.clientHeight)
      const altitude = viewportAltitude()
      world.pointOfView({ altitude: Math.max(.45, Math.min(9, world.pointOfView().altitude * altitude / previousAltitude)) })
      previousAltitude = altitude
    })
    resizeObserver.observe(surface.value)
    const sceneWorld = world
    new TextureLoader().load('/globe/clouds.png', texture => {
      if (disposed || current.signal.aborted || world !== sceneWorld) { texture.dispose(); return }
      texture.colorSpace = SRGBColorSpace
      clouds = new Mesh(new SphereGeometry(sceneWorld.getGlobeRadius() * 1.004, 64, 48),
        new MeshPhongMaterial({ map: texture, transparent: true, opacity: .28, depthWrite: false }))
      sceneWorld.scene().add(clouds)
      let previous = performance.now()
      const rotate = (now: number) => {
        if (clouds && !document.hidden && !motion.matches) clouds.rotation.y -= Math.min(now - previous, 50) * .000006
        previous = now
        cloudFrame = requestAnimationFrame(rotate)
      }
      cloudFrame = requestAnimationFrame(rotate)
    }, undefined, () => { /* Clouds are decorative; the earth and distribution remain usable. */ })
    if (document.hidden) world?.pauseAnimation()
  } catch (cause) {
    if (disposed || current.signal.aborted) return
    current.abort()
    disposeScene()
    loading.value = false
    error.value = cause instanceof Error ? cause.message : '地球加载失败，请重试。'
  }
}
onMounted(() => {
  dialog.value?.showModal()
  void Promise.allSettled([audio.loadSound('zoom'), audio.loadSound('move')])
  window.addEventListener('blur', cancelAudio, { signal: listeners.signal })
  document.addEventListener('visibilitychange', visibilityChanged, { signal: listeners.signal })
  void load()
})
onBeforeUnmount(() => {
  disposed = true; controller?.abort(); listeners.abort()
  dialog.value?.close()
  disposeScene(); audio.closeAudioOutput()
})
</script>
<template>
  <Teleport to="body">
    <dialog ref="dialog" class="distribution-globe" :aria-label="`${label}的分布地球`" aria-describedby="distribution-globe-description" @cancel.prevent="close" @close="emit('close')" @keydown.stop="keyboard">
      <p id="distribution-globe-description" class="visually-hidden">国家／地区级报告分布，不代表精确栖息范围。拖动旋转地球，滚轮或双指缩放；也可聚焦地球后用方向键旋转、加减键缩放。{{ summary }}</p>
      <div ref="surface" class="distribution-globe-surface" tabindex="0" aria-label="交互地球" :aria-busy="loading"
        @pointerdown.capture="pointerInput" @pointermove.capture="pointerInput" @pointerup.capture="pointers.delete($event.pointerId)" @pointercancel.capture="cancelAudio" @lostpointercapture="pointers.delete($event.pointerId)" @wheel.capture="wheelInput" />
      <p v-if="loading" class="distribution-globe-message" role="status">正在加载分布地球…</p>
      <p v-else-if="error" class="distribution-globe-message" role="alert">{{ error }} <button type="button" @click="load">重试</button></p>
      <p v-else-if="notice" class="distribution-globe-notice" role="status">{{ notice }}</p>
      <button type="button" class="photo-viewer-close" aria-label="关闭分布地球" autofocus @click="close">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
      </button>
    </dialog>
  </Teleport>
</template>
