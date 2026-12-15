<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import cat from '../assets/icons/cat.fill.svg'
import geography from '../assets/icons/globe.fill.svg'
import globe from '../assets/icons/globe.europe.africa.fill.svg'
import shield from '../assets/icons/shield.pattern.checkered.svg'
import link from '../assets/icons/link.svg'
import evidence from '../assets/icons/text.page.fill.badge.magnifyingglass.svg'
import chevron from '../assets/icons/chevron.down.svg'
import { modeLabels, type GraphMode } from '../lib/graphModes'

const props = defineProps<{ current: GraphMode }>()
const open = defineModel<boolean>('open', { required: true })
const emit = defineEmits<{ select: [mode: GraphMode]; interact: []; navigate: []; globe: [] }>()
const icons = { taxonomy: cat, geography, conservation: shield, association: link, evidence }
const modes: GraphMode[] = ['taxonomy', 'geography', 'conservation', 'association']
const itemCount = modes.length + 1
const root = ref<HTMLElement>()
const trigger = ref<HTMLButtonElement>()
const menu = ref<HTMLElement>()
const mask = (icon: string) => ({ '--control-icon': `url(${JSON.stringify(icon)})` })

function hoverItem(event: PointerEvent) {
  if (event.pointerType === 'mouse') emit('navigate')
}
function close() {
  open.value = false
  trigger.value?.focus({ preventScroll: true })
}
async function show(index = Math.max(0, modes.indexOf(props.current))) {
  open.value = true
  await nextTick()
  menu.value?.querySelectorAll('button')[index]?.focus()
}
function toggle() {
  emit('interact')
  if (open.value) close()
  else void show()
}
function navigate(event: KeyboardEvent) {
  const index = Array.from(menu.value!.querySelectorAll('button')).indexOf(event.target as HTMLButtonElement)
  switch (event.key) {
    case 'ArrowDown': void show((index + 1) % itemCount); break
    case 'ArrowUp': void show((index + itemCount - 1) % itemCount); break
    case 'Home': void show(0); break
    case 'End': void show(itemCount - 1); break
    default: return
  }
  event.preventDefault()
}
function outside(event: Event) {
  if (open.value && !root.value?.contains(event.target as Node)) open.value = false
}
onMounted(() => {
  document.addEventListener('pointerdown', outside, true)
  document.addEventListener('focusin', outside)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside, true)
  document.removeEventListener('focusin', outside)
})
</script>

<template>
  <div class="mode-switch" ref="root" @keydown.esc.stop.prevent="close">
    <button ref="trigger" type="button" class="graph-control mode-trigger" aria-haspopup="menu"
      :aria-label="`切换图谱，当前为${modeLabels[current]}`" :aria-expanded="open" aria-controls="graph-modes"
      @click="toggle" @keydown.down.prevent="show(0)" @keydown.up.prevent="show(itemCount - 1)">
      <span aria-hidden="true" class="graph-control-icon mode-icon" :style="mask(icons[current])" />
      <span aria-hidden="true" class="graph-control-icon chevron" :style="mask(chevron)" />
    </button>
    <Transition name="dropdown">
      <div v-if="open" ref="menu" id="graph-modes" role="menu" aria-label="切换图谱" @keydown="navigate">
        <button v-for="mode in modes" :key="mode" type="button" role="menuitemradio" tabindex="-1" @pointerenter="hoverItem"
          :aria-checked="mode === current" @click="close(); emit('select', mode)">
          <span aria-hidden="true" class="graph-control-icon" :style="mask(icons[mode])" />
          {{ modeLabels[mode] }}
        </button>
        <button type="button" role="menuitem" tabindex="-1" @pointerenter="hoverItem" aria-haspopup="dialog"
          @click="close(); emit('globe')">
          <span aria-hidden="true" class="graph-control-icon" :style="mask(globe)" />
          地球探索
        </button>
      </div>
    </Transition>
  </div>
</template>

<style scoped>
.mode-switch { position: absolute; left: 24px; top: 21px; color: var(--foreground); }
.mode-trigger { gap: 9px; width: 64px; border-radius: 19px; }
.mode-icon { width: 23px; height: 23px; }
.chevron { width: 11px; height: 11px; transition: transform 180ms ease; }
.mode-trigger[aria-expanded="true"] .chevron { transform: rotate(180deg); }
[role="menu"] {
  position: absolute; left: 0; top: calc(100% + 10px); width: 164px;
  display: grid; gap: 4px;
  padding: 6px; border: 0; border-radius: 18px; overflow-y: auto; max-height: calc(100dvh - 82px);
  background: linear-gradient(135deg, rgb(255 255 255 / .08), transparent 70%), var(--menu-glass);
  box-shadow: 0 10px 38px rgb(0 0 0 / .16), inset 0 0 0 1px rgb(255 255 255 / .12);
  -webkit-backdrop-filter: blur(28px) saturate(150%); backdrop-filter: blur(28px) saturate(150%);
  transform-origin: top left;
}
[role="menuitem"], [role="menuitemradio"] {
  display: flex; width: 100%; align-items: center; gap: 12px; padding: 0 12px; min-height: 41px;
  font: inherit; font-size: 14px; color: inherit; background: transparent; border: 0; border-radius: 12px; cursor: pointer;
}
[role="menu"] button:hover, [role="menu"] button:focus-visible { background: var(--control-hover); outline: none; }
[aria-checked="true"] { background: var(--control-active); font-weight: 600; }
[aria-checked="true"]::after {
  content: ''; width: 5px; height: 10px; transform: rotate(45deg) translateY(-2px);
  border: solid currentColor; border-width: 0 1.6px 1.6px 0; margin-left: auto;
}
.dropdown-enter-active, .dropdown-leave-active { transition: transform 160ms ease, opacity 160ms ease; }
.dropdown-enter-from, .dropdown-leave-to { opacity: 0; transform: translateY(-4px) scale(.96); }
@media (max-width: 600px) { .mode-switch { left: 16px; } }
@media (prefers-reduced-motion: reduce) {
  .dropdown-enter-active, .dropdown-leave-active, .chevron { transition: none; }
}
</style>
