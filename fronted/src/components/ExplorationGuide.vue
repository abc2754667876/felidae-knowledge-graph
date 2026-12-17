<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import dragIcon from '../assets/icons/pointer.arrow.motionlines.click.svg'
import mouseIcon from '../assets/icons/computermouse.fill.svg'
import clickIcon from '../assets/icons/pointer.arrow.rays.svg'
import closeIcon from '../assets/icons/xmark.svg'

const emit = defineEmits<{ complete: []; interact: [] }>()
const steps = [
  { icon: dragIcon, title: '长按鼠标左键并拖动', description: '移动知识图谱' },
  { icon: dragIcon, title: '右键拖动或 Shift + 左键拖动', description: '旋转知识图谱' },
  { icon: mouseIcon, title: '滚动鼠标滚轮', description: '缩放知识图谱' },
  { icon: clickIcon, title: '鼠标左键点击节点', description: '查看节点信息' },
  { icon: clickIcon, title: '鼠标右键点击节点', description: '选中节点' },
]
const dialog = ref<HTMLDialogElement>()
const index = ref(0)
const step = computed(() => steps[index.value]!)
const isLast = computed(() => index.value === steps.length - 1)

function advance() {
  emit('interact')
  if (isLast.value) emit('complete')
  else index.value++
}

onMounted(() => dialog.value?.showModal())
onBeforeUnmount(() => dialog.value?.close())
</script>

<template>
  <dialog ref="dialog" class="guide" aria-labelledby="guide-title" @cancel.prevent="emit('complete')">
    <header>
      <h2 id="guide-title">探索引导</h2>
      <button type="button" class="graph-control" aria-label="关闭探索引导" @click="emit('interact'); emit('complete')">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
      </button>
    </header>
    <div class="instruction" aria-live="polite" aria-atomic="true">
      <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(step.icon)})` }" />
      <h3>{{ step.title }}</h3>
      <p>{{ step.description }}</p>
      <div class="progress" role="img" :aria-label="`第 ${index + 1} 步，共 ${steps.length} 步`">
        <span v-for="n in steps.length" :key="n" :class="{ current: n === index + 1 }" />
      </div>
    </div>
    <footer>
      <button type="button" :disabled="index === 0" @click="emit('interact'); index--">上一步</button>
      <button type="button" class="next" autofocus @click="advance">{{ isLast ? '开始探索' : '下一步' }}</button>
    </footer>
  </dialog>
</template>

<style scoped>
.guide {
  --accent: #fff;
  --on-accent: #000;
  width: min(420px, 100% - 32px);
  max-width: none;
  max-height: calc(100dvh - 32px);
  padding: 18px 24px 24px;
  border: 1px solid rgb(255 255 255 / .16);
  border-radius: 28px;
  background: linear-gradient(150deg, rgb(255 255 255 / .06), transparent 60%), var(--controls-background);
  color: var(--foreground);
  box-shadow: 0 20px 72px rgb(0 0 0 / .4);
  -webkit-backdrop-filter: blur(32px) saturate(140%);
  backdrop-filter: blur(32px) saturate(140%);
}
[data-theme="light"] .guide {
  --accent: #000;
  --on-accent: #fff;
}
.guide::backdrop { background: rgb(0 0 0 / .48); }
header, footer, .progress { display: flex; align-items: center; }
header { justify-content: space-between; }
h2 { margin: 0; font-size: 17px; font-weight: 600; }
header button { margin-right: -6px; background: var(--control-hover); width: 32px; height: 32px; flex-basis: 32px; }
header button:hover { background: var(--control-active); }
header .graph-control-icon { width: 12px; height: 12px; }
.instruction { padding: clamp(16px, 5dvh, 40px) 0 26px; text-align: center; }
.instruction .graph-control-icon { width: 72px; height: 72px; margin: auto; color: var(--accent); }
h3 { margin: 24px 0 8px; font-size: clamp(20px, 5vw, 24px); font-weight: 600; }
p { margin: 0; color: var(--label); font-size: 16px; }
.progress { justify-content: center; gap: 7px; margin-top: 30px; }
.progress span { width: 6px; height: 6px; border-radius: 6px; background: var(--accent); opacity: .25; }
.progress .current { width: 18px; opacity: 1; }
footer { gap: 14px; }
footer button {
  flex: 1;
  min-height: 44px;
  border: 1px solid var(--accent);
  border-radius: 999px;
  font: inherit;
  font-weight: 600;
  color: var(--accent);
  background: transparent;
  cursor: pointer;
}
footer button:disabled { opacity: .45; cursor: default; }
footer button:not(.next):enabled:hover { background: var(--control-hover); }
footer .next { color: var(--on-accent); background: var(--accent); }
footer .next:hover { opacity: .85; }
footer button:focus-visible { outline: 2px solid currentColor; outline-offset: 3px; }
footer .next:focus-visible { outline-offset: -4px; }
@media (max-height: 420px) {
  .guide { padding-block: 12px 16px; }
  .instruction { padding: 10px 0 16px; }
  .instruction .graph-control-icon { width: 48px; height: 48px; }
  h3 { margin: 12px 0 4px; font-size: 20px; }
  .progress { margin-top: 14px; }
}
@media (prefers-reduced-motion: no-preference) {
  .guide[open] { animation: appear 180ms ease-out; }
  .progress span { transition: width 180ms ease, opacity 180ms ease; }
}
@keyframes appear {
  from { opacity: 0; transform: translateY(6px) scale(.98); }
}
</style>
