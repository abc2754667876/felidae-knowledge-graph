<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import type { Region, Species } from '../lib/api'
import type { RegionSpeciesGroup } from '../lib/search'
import RegionSpeciesPanel from './RegionSpeciesPanel.vue'
import SpeciesTooltip from './SpeciesTooltip.vue'
import DistributionTooltip from './DistributionTooltip.vue'
import LoadingSpinner from './LoadingSpinner.vue'
import Globe, { type GlobeInstance } from 'globe.gl'
import { Color, MeshBasicMaterial, type MeshPhongMaterial, Texture, SRGBColorSpace } from 'three'
import closeIcon from '../assets/icons/xmark.svg'
import { createGraphAudio } from '../lib/graphAudio'
import { createGlobeZoomInertia } from '../lib/globeZoomInertia'
import { createGlobeIdleRotation } from '../lib/globeIdleRotation'
import { invalidateEarthTexture, waitForEarthTexture, type EarthTextureImage } from '../lib/earthTextureCache'
import { distributionColor, type DistributionComparison, type GlobeDistribution, joinDistributionCountries, loadGlobeDistribution, type CountryFeature, type DistributionCountry } from '../lib/distributionGlobe'

const props = defineProps<{ entityId?: string; label: string; species?: boolean; overview?: boolean; comparison?: DistributionComparison }>()
const emit = defineEmits<{ close: []; regionToggle: [open: boolean]; explore: [region: Region, groups: RegionSpeciesGroup[], member?: Species] }>()
const areas = shallowRef<GlobeDistribution[]>([])
const selected = shallowRef<Region>()
const dialog = ref<HTMLDialogElement>(), surface = ref<HTMLDivElement>()
const visible = ref(true)
let pendingExplore: { region: Region; groups: RegionSpeciesGroup[]; member?: Species } | undefined
const loading = ref(true), error = ref(''), notice = ref(''), summary = ref('')
const hovered = shallowRef<GlobeDistribution>()
const pointer = shallowRef<{ x: number; y: number }>()
const audio = createGraphAudio()
let world: GlobeInstance | undefined
let zoomInertia: ReturnType<typeof createGlobeZoomInertia> | undefined
let idleRotation: ReturnType<typeof createGlobeIdleRotation> | undefined
let controller: AbortController | undefined
let resizeObserver: ResizeObserver | undefined
let surfaceTexture: Texture | undefined
let surfaceBitmap: ImageBitmap | undefined
let disposed = false
let sideMaterial: MeshBasicMaterial | undefined
let interacting = false, interactionUntil = 0
let interactionKind: 'zoom' | 'move' | undefined
const pointers = new Set<number>()
let removeControls: (() => void) | undefined
const listeners = new AbortController()

function close() {
  if (!visible.value) return
  cancelAudio()
  visible.value = false
}
function exploreCountry(groups: RegionSpeciesGroup[], member?: Species) {
  if (!visible.value || !selected.value) return
  pendingExplore = { region: selected.value, groups, member }
  close()
}
function finishClose() {
  // Keep the native modal and WebGL scene alive until the fade completes.
  dialog.value?.close()
  if (pendingExplore) emit('explore', pendingExplore.region, pendingExplore.groups, pendingExplore.member)
  else emit('close')
}
function selectCountry(region?: Region) {
  if (disposed || props.comparison || loading.value) return
  if (selected.value?.id !== region?.id) emit('regionToggle', !!region)
  selected.value = region
  idleRotation?.activity()
  pointer.value = undefined
}
function pickCountry(event: Event) {
  const id = (event.target as HTMLSelectElement).value
  const region = areas.value.find(item => item.region.id === id)?.region
  selectCountry(region)
  const feature = world?.polygonsData().find((item): item is DistributionCountry =>
    (item as DistributionCountry).distribution?.region.id === id)
  if (feature) {
    zoomInertia?.cancel()
    const { lat, lng } = feature.properties
    world?.pointOfView({ lat, lng }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 480)
  }
}
function dismissCountry() {
  selectCountry()
  surface.value?.focus({ preventScroll: true })
}
function disposeScene() {
  hovered.value = undefined
  pointer.value = undefined
  idleRotation?.dispose(); idleRotation = undefined
  zoomInertia?.dispose(); zoomInertia = undefined
  interacting = false; interactionUntil = 0; interactionKind = undefined; pointers.clear()
  removeControls?.(); removeControls = undefined
  resizeObserver?.disconnect()
  if (world) {
    const renderer = world.renderer()
    world._destructor()
    renderer.forceContextLoss()
    world = undefined
  }
  sideMaterial?.dispose(); sideMaterial = undefined
  surface.value?.replaceChildren()
  surfaceTexture?.dispose(); surfaceTexture = undefined
  surfaceBitmap?.close(); surfaceBitmap = undefined
  audio.stopInteractionSound()
}
function viewportAltitude() {
  return Math.max(1.9, 2.7 / Math.max(.25, (surface.value?.clientWidth || 1) / (surface.value?.clientHeight || 1)) - 1)
}
function changed() {
  if (idleRotation?.rotating) return // Automatic rotation is silent and does not reset its own idle clock.
  idleRotation?.activity()
  // OrbitControls also emits correction/damping frames after a wheel event.
  // Keep the input's sound through those frames instead of inferring a new
  // gesture from tiny (or zero) camera-distance changes.
  if (interactionKind && (interacting || performance.now() < interactionUntil)) {
    audio.playInteractionSound(interactionKind)
  }
}
function pointerInput(event: PointerEvent) {
  pointer.value = { x: event.clientX, y: event.clientY }
  if (event.type === 'pointerdown') {
    pointers.add(event.pointerId)
    audio.unlockInteractionAudio(event)
  }
  if (pointers.has(event.pointerId)) {
    idleRotation?.activity()
    interactionKind = pointers.size > 1 || (event.buttons & 4) !== 0 ? 'zoom' : 'move'
    if (interactionKind === 'move') zoomInertia?.cancel()
  }
}
function wheelInput(event: WheelEvent) {
  idleRotation?.activity()
  interactionKind = 'zoom'
  audio.unlockInteractionAudio(event)
}
function cancelAudio() {
  zoomInertia?.cancel()
  interacting = false; interactionUntil = 0; interactionKind = undefined; pointers.clear()
  audio.stopInteractionSound(); audio.closeAudioOutput()
  idleRotation?.activity()
}
function visibilityChanged() {
  if (document.hidden) { world?.pauseAnimation(); cancelAudio() }
  else world?.resumeAnimation()
}
function keyboard(event: KeyboardEvent) {
  if (!world || event.target !== surface.value) return
  const position = world.pointOfView()
  const direction = { ArrowLeft: -8, ArrowRight: 8, ArrowUp: 8, ArrowDown: -8 }[event.key]
  if (direction) {
    idleRotation?.activity()
    zoomInertia?.cancel()
    interactionKind = 'move'
    event.preventDefault(); audio.unlockInteractionAudio(event)
    world.pointOfView(event.key === 'ArrowLeft' || event.key === 'ArrowRight'
      ? { lng: position.lng + direction } : { lat: Math.max(-85, Math.min(85, position.lat + direction)) })
    audio.playInteractionSound('move')
  } else if (['+', '=', '-', '_'].includes(event.key)) {
    idleRotation?.activity()
    interactionKind = 'zoom'
    event.preventDefault(); audio.unlockInteractionAudio(event)
    zoomInertia?.by(['+', '='].includes(event.key) ? .85 : 1.15)
  }
}
async function applyTexture(image: EarthTextureImage, scene: GlobeInstance, signal: AbortSignal) {
  const renderer = scene.renderer()
  const scale = Math.min(1, renderer.capabilities.maxTextureSize / Math.max(image.width, image.height))
  const bitmap = await createImageBitmap(image.blob, {
    imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none',
    resizeWidth: Math.max(1, Math.floor(image.width * scale)),
    resizeHeight: Math.max(1, Math.floor(image.height * scale)), resizeQuality: 'high',
  })
  if (disposed || signal.aborted || world !== scene) { bitmap.close(); return }
  const texture = new Texture(bitmap)
  texture.flipY = false // ImageBitmap was flipped during decoding.
  texture.colorSpace = SRGBColorSpace
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy())
  texture.needsUpdate = true
  try { renderer.initTexture(texture) }
  catch (cause) { texture.dispose(); bitmap.close(); throw cause }
  const material = scene.globeMaterial() as MeshPhongMaterial
  material.map = texture; material.color = new Color('white'); material.needsUpdate = true
  surfaceTexture?.dispose(); surfaceBitmap?.close()
  surfaceTexture = texture; surfaceBitmap = bitmap
}
async function upgradeTexture(scene: GlobeInstance, signal: AbortSignal) {
  try {
    const image = await waitForEarthTexture('22k', signal)
    if (disposed || signal.aborted || world !== scene) return
    try { await applyTexture(image, scene, signal) }
    catch { await invalidateEarthTexture('22k') }
  } catch { /* Keep the usable 4K globe if the background upgrade fails. */ }
}
async function load() {
  controller?.abort()
  const current = controller = new AbortController()
  disposeScene()
  loading.value = true; error.value = ''; notice.value = ''
  try {
    const signal = AbortSignal.any([current.signal, AbortSignal.timeout(20000)])
    const [boundaries, distributions, preview] = await Promise.all([
      fetch('/globe/countries.geojson', { signal }).then(async response => {
        if (!response.ok) throw new Error('地图边界加载失败，请重试。')
        return await response.json() as { features: CountryFeature[] }
      }),
      props.comparison?.items ?? loadGlobeDistribution(props.entityId!, !!props.species, signal),
      waitForEarthTexture('4k', signal).then(image => ({ image, quality: '4k' as const }))
        .catch(() => waitForEarthTexture('22k', signal).then(image => ({ image, quality: '22k' as const }))),
    ])
    if (disposed || current.signal.aborted || !surface.value) return
    const { countries, unmapped } = joinDistributionCountries(boundaries.features, distributions)
    areas.value = distributions.filter(item => item.region.kind === 'country')
      .sort((a, b) => a.region.displayName.localeCompare(b.region.displayName, 'zh-CN'))
    const highlighted = countries.filter(country => country.distribution)
    summary.value = `已标记 ${new Set(highlighted.map(item => item.distribution!.region.id)).size} 个国家／地区。` +
      (props.comparison ? '只显示报告分布。' : '点击标记的地区查看当地全部猫科物种。琥珀色描边表示有不确定分布。')
    if (unmapped.length) notice.value = `以下地区暂无可用边界：${unmapped.map(item => item.region.displayName).join('、')}`
    if (!highlighted.length) notice.value = distributions.length ? '暂无可标记的国家级分布；大洲记录不展开为国家分布。' : '暂无公开分布记录。'
    sideMaterial = new MeshBasicMaterial({ visible: false })
    world = new Globe(surface.value, { animateIn: false, rendererConfig: { alpha: true, antialias: true } })
      .width(surface.value.clientWidth).height(surface.value.clientHeight)
      .backgroundColor('rgba(0,0,0,0)')
      .atmosphereColor('#83baff').atmosphereAltitude(.13)
      .polygonsData(highlighted)
      .polygonAltitude(item => (item as DistributionCountry).distribution ? .007 : .001)
      .polygonCapColor(item => {
        const data = (item as DistributionCountry).distribution
        const color = data && props.comparison?.byRegion.get(data.region.id)?.color
        if (color) return `#${new Color(color).getHexString()}99`
        if (data && !props.species) return distributionColor(data.reported)
        return data ? data.reported ? 'rgba(75,225,180,0.46)' : 'rgba(255,186,86,0.48)' : 'rgba(0,0,0,0)'
      })
      .polygonSideMaterial(sideMaterial)
      .polygonStrokeColor(item => {
        const data = (item as DistributionCountry).distribution
        if (data && props.comparison) return props.comparison.byRegion.get(data.region.id)!.color
        return data ? data.uncertain ? '#ffd18b' : '#80ebcd' : 'rgba(195,219,238,0.13)'
      })
      .polygonsTransitionDuration(0)
      .polygonLabel(() => '')
      .onPolygonHover(item => { hovered.value = (item as DistributionCountry | null)?.distribution })
    if (!props.comparison) {
      world.onPolygonClick(item => selectCountry((item as DistributionCountry).distribution?.region))
    }
    world.renderer().setPixelRatio(Math.min(window.devicePixelRatio, 2))
    const controls = world.controls()
    controls.enablePan = false; controls.minDistance = 145; controls.maxDistance = 1000
    controls.zoomToCursor = false
    controls.enableDamping = true; controls.dampingFactor = .09; controls.rotateSpeed = .65; controls.zoomSpeed = .8
    const start = () => { interacting = true; idleRotation?.activity() }
    const end = () => { interacting = false; interactionUntil = performance.now() + 180; idleRotation?.activity() }
    controls.addEventListener('start', start); controls.addEventListener('change', changed); controls.addEventListener('end', end)
    removeControls = () => { controls.removeEventListener('start', start); controls.removeEventListener('change', changed); controls.removeEventListener('end', end) }
    // Focus a representative reported country, rather than an ocean or an uncertain record.
    const focus = [...highlighted].sort((a, b) => b.distribution!.reported - a.distribution!.reported)[0]
    world.pointOfView({ lat: focus?.properties.lat ?? 18, lng: focus?.properties.lng ?? 15, altitude: viewportAltitude() })
    zoomInertia = createGlobeZoomInertia(world, {
      isZoomInput: () => interactionKind === 'zoom' && (interacting || performance.now() < interactionUntil),
      play: () => audio.playInteractionSound('zoom'),
      stop: audio.stopInteractionSound,
    })
    let previousAltitude = viewportAltitude()
    resizeObserver = new ResizeObserver(() => {
      if (!world || !surface.value) return
      zoomInertia?.cancel()
      interacting = false; interactionUntil = 0; interactionKind = undefined
      world.width(surface.value.clientWidth).height(surface.value.clientHeight)
      const altitude = viewportAltitude()
      world.pointOfView({ altitude: Math.max(.45, Math.min(9, world.pointOfView().altitude * altitude / previousAltitude)) })
      previousAltitude = altitude
    })
    resizeObserver.observe(surface.value)
    const sceneWorld = world
    await applyTexture(preview.image, sceneWorld, current.signal)
    if (disposed || current.signal.aborted || world !== sceneWorld) return
    loading.value = false
    idleRotation = createGlobeIdleRotation(sceneWorld, () => !!selected.value || pointers.size > 0 || interacting || !!zoomInertia?.active)
    if (preview.quality !== '22k') void upgradeTexture(sceneWorld, current.signal)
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
  if (selected.value) emit('regionToggle', false)
  disposed = true; controller?.abort(); listeners.abort()
  dialog.value?.close()
  disposeScene(); audio.closeAudioOutput()
})
</script>
<template>
  <Teleport to="body">
    <Transition name="globe-view" @after-leave="finishClose">
      <dialog v-show="visible" :inert="!visible" ref="dialog" class="distribution-globe" :aria-label="`${label}的分布地球`" aria-describedby="distribution-globe-description" @cancel.prevent="selected ? dismissCountry() : close()" @keydown.stop="keyboard">
        <p id="distribution-globe-description" class="visually-hidden">国家／地区级报告分布，不代表精确栖息范围。拖动旋转地球，滚轮或双指缩放；也可聚焦地球后用方向键旋转、加减键缩放。{{ summary }}</p>
        <div ref="surface" class="distribution-globe-surface" tabindex="0" aria-label="交互地球" :aria-busy="loading"
          @pointerdown.capture="pointerInput" @pointermove.capture="pointerInput" @pointerleave="pointer = undefined" @pointerup.capture="pointers.delete($event.pointerId)" @pointercancel.capture="cancelAudio" @lostpointercapture="pointers.delete($event.pointerId)" @wheel.capture="wheelInput" />
        <template v-if="comparison">
          <div v-if="!loading && !error" class="comparison-legend" aria-label="报告分布图例">
            <span v-for="entry in comparison.legend" :key="entry.color">
              <i :style="{ background: entry.color }" />{{ entry.label }}
            </span>
          </div>
          <SpeciesTooltip v-if="hovered && pointer" :pointer="pointer">
            <strong>{{ hovered.region.displayName }}</strong>
            {{ comparison.byRegion.get(hovered.region.id)?.names.join('、') }}
          </SpeciesTooltip>
        </template>
        <template v-else-if="!loading && !error && areas.length">
          <select class="keyboard-country" aria-label="选择国家或地区" :value="selected?.id ?? ''" @change="pickCountry">
            <option value="">选择国家或地区</option>
            <option v-for="area in areas" :key="area.region.id" :value="area.region.id">{{ area.region.displayName }}</option>
          </select>
          <RegionSpeciesPanel v-if="selected" :key="selected.id" :region="selected" @close="dismissCountry"
            @explore="exploreCountry" />
          <SpeciesTooltip v-if="overview && hovered && pointer && !selected" :pointer="pointer">
            <strong>{{ hovered.region.displayName }}</strong>
            <div v-if="hovered.reported">报告分布 {{ hovered.reported }} 种</div>
            <div v-if="hovered.uncertain">不确定分布 {{ hovered.uncertain }} 种</div>
          </SpeciesTooltip>
          <DistributionTooltip v-else-if="!overview && !selected" :distribution="hovered" :pointer="pointer" :taxon-id="species ? undefined : entityId" />
        </template>
        <LoadingSpinner v-if="loading" />
        <p v-else-if="error" class="distribution-globe-message" role="alert">{{ error }} <button type="button" @click="load">重试</button></p>
        <p v-else-if="notice && !selected" class="distribution-globe-notice" role="status">{{ notice }}</p>
        <button type="button" class="photo-viewer-close" aria-label="关闭分布地球" autofocus @click="close">
          <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
        </button>
      </dialog>
    </Transition>
  </Teleport>
</template>

<style scoped>
.globe-view-leave-active,
.globe-view-leave-active::backdrop { transition: opacity 360ms ease; }
.globe-view-leave-active .distribution-globe-surface {
  transition: transform 360ms cubic-bezier(.22, 1, .36, 1);
}
.globe-view-leave-to, .globe-view-leave-to::backdrop { opacity: 0; }
.globe-view-leave-to .distribution-globe-surface { transform: translateY(12px) scale(.94); }
@media (prefers-reduced-motion: reduce) {
  .globe-view-leave-active, .globe-view-leave-active::backdrop,
  .globe-view-leave-active .distribution-globe-surface { transition: none; }
}

.keyboard-country {
  position: absolute; bottom: 20px; left: 50%; transform: translateX(-50%); z-index: 1;
  padding: 8px 12px; border-radius: 10px; font: inherit;
}
.keyboard-country:not(:focus) { clip-path: inset(50%); pointer-events: none; }
.comparison-legend {
  position: absolute; bottom: max(20px, env(safe-area-inset-bottom)); left: 50%; transform: translateX(-50%);
  width: max-content; max-width: calc(100% - 40px); max-height: 24dvh;
  display: flex; gap: 8px 16px; flex-wrap: wrap; overflow: auto; padding: 10px 14px;
  font-size: 13px; background: rgb(0 0 0 / .6); border-radius: 16px; backdrop-filter: blur(12px);
}
.comparison-legend span { display: flex; align-items: center; gap: 6px; }
.comparison-legend i { width: 10px; height: 10px; border-radius: 50%; }
</style>
