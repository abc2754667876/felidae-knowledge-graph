<script setup lang="ts">
import logoUrl from '../assets/icons/logo.svg'
</script>

<template>
  <div class="startup-loader" role="status" aria-label="正在加载猫科动物知识图谱">
    <div class="startup-logo" :style="{ '--startup-logo': `url('${logoUrl}')` }" aria-hidden="true">
      <div class="startup-logo-glow"><div class="startup-logo-mask" /></div>
      <div class="startup-logo-face startup-logo-mask" />
    </div>
  </div>
</template>

<style scoped>
/* 最短停留时间由 App.vue 中 minimumDurationTimer 的延时控制（单位：毫秒）。
   本组件只控制视觉效果；animation 的时长表示单次循环时长，不是最短停留时间。 */
.startup-loader {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  background: #080808; /* 全屏遮罩背景色，建议与图谱背景保持一致。 */
  cursor: wait;
}

.startup-logo {
  position: relative;
  /* 尺寸：最小 120px，随窗口宽度取 12vw，最大 168px；也可改为固定值，如 160px。 */
  width: clamp(120px, 12vw, 168px);
  /* 保持原始 SVG 的宽高比，高度会随宽度自动变化。 */
  aspect-ratio: 934.731 / 1000;
}

/* 使用 SVG 的透明轮廓作为遮罩，白色来自 CSS，无需修改 logo.svg 的原始填色。 */
.startup-logo-mask {
  width: 100%;
  height: 100%;
  background: #fff;
  -webkit-mask: var(--startup-logo) center / contain no-repeat;
  mask: var(--startup-logo) center / contain no-repeat;
}

.startup-logo-face {
  position: relative;
  isolation: isolate;
  background: rgb(255 255 255 / .12); /* Logo 底色亮度：透明度 0～1，越大越亮。 */
}

/* 扫光层由 Logo 遮罩裁切，只在图形内部显示。 */
.startup-logo-face::after {
  content: '';
  position: absolute;
  /* 起始位置，与 logo-shimmer 的 0% 保持一致；百分比相对于 Logo 容器尺寸。 */
  top: -110%;
  left: -65%;
  /* 光带宽度与长度：宽度越大，扫过的亮区越宽；长度需足够覆盖倾斜后的 Logo。 */
  width: 32%;
  height: 180%;
  /* 两端透明，中间为纯白亮芯；42%～58% 的间距越大，纯白亮芯越宽。
     两侧 .2 控制过渡区域亮度，22% 和 78% 控制过渡位置。 */
  background: linear-gradient(90deg,
    rgb(255 255 255 / 0),
    rgb(255 255 255 / .2) 22%,
    #fff 42%,
    #fff 58%,
    rgb(255 255 255 / .2) 78%,
    rgb(255 255 255 / 0));
  filter: blur(16px); /* 亮芯模糊：越大越柔和、越扩散，同时峰值亮度会降低。 */
  transform: rotate(45deg); /* 光带自身的倾斜角度；移动方向由下方关键帧控制。 */
  /* 2.15s 为扫光周期，越大越慢；贝塞尔曲线控制加速与减速，infinite 表示循环。
     修改周期时，建议同步修改 logo-glow 的周期，让扫光与柔光保持同步。 */
  animation: logo-shimmer 2.15s cubic-bezier(.77, 0, .175, 1) infinite both;
}

.startup-logo-glow {
  position: absolute;
  inset: 0;
  /* 模糊 Logo 副本形成背后柔光，避免直接叠加清晰的白色 Logo。
     模糊半径越大，柔光范围越广；亮度由下方 logo-glow 的 opacity 控制。 */
  filter: blur(8px);
  animation: logo-glow 2.15s cubic-bezier(.455, .03, .515, .955) infinite both;
}

@keyframes logo-shimmer {
  /* 从左上方移向右下方；修改起点/终点的 top、left 可调整扫光路径。
     92% 时到达终点，剩余 8% 停在图形外，再开始下一轮。 */
  0% { top: -110%; left: -65%; }
  92%, 100% { top: 100%; left: 145%; }
}

@keyframes logo-glow {
  /* 百分比是一个循环内的时间点：前 22% 保持微光，42% 达到最亮，92% 回落。
     opacity 范围为 0～1；.06 为最低亮度，.16 为最高亮度。 */
  0%, 22%, 92%, 100% { opacity: .06; }
  42% { opacity: .16; }
}

.startup-leave-active { transition: opacity 600ms ease; }
.startup-leave-active .startup-logo {
  transition: opacity 300ms ease, transform 600ms cubic-bezier(.22, 1, .36, 1);
}
.startup-leave-to { opacity: 0; }
.startup-leave-to .startup-logo { opacity: 0; transform: scale(1.08); }

@media (prefers-reduced-motion: reduce) {
  .startup-leave-active, .startup-leave-active .startup-logo { transition: none; }
  /* 系统开启“减少动态效果”时，隐藏扫光、关闭动画，只保留静态 Logo。 */
  .startup-logo-face, .startup-logo-glow { animation: none; }
  .startup-logo-face::after { display: none; }
  .startup-logo-glow { opacity: .08; } /* 减少动态效果时的固定柔光亮度。 */
}
</style>
