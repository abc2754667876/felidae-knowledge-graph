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
.startup-loader {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: grid;
  place-items: center;
  background: #080808;
  cursor: wait;
}

.startup-logo {
  position: relative;
  width: clamp(120px, 12vw, 168px);
  aspect-ratio: 934.731 / 1000;
}

/* Use the asset's alpha channel, so its original black fill stays untouched. */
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
  background: rgb(255 255 255 / .12);
}

.startup-logo-face::after {
  content: '';
  position: absolute;
  top: -110%;
  left: -65%;
  width: 32%;
  height: 180%;
  background: linear-gradient(90deg,
    rgb(255 255 255 / 0),
    rgb(255 255 255 / .2) 22%,
    #fff 42%,
    #fff 58%,
    rgb(255 255 255 / .2) 78%,
    rgb(255 255 255 / 0));
  filter: blur(16px);
  transform: rotate(45deg);
  animation: logo-shimmer 2.15s cubic-bezier(.77, 0, .175, 1) infinite both;
}

.startup-logo-glow {
  position: absolute;
  inset: 0;
  /* Blur the duplicate itself so it cannot brighten the whole face. */
  filter: blur(8px);
  animation: logo-glow 2.15s cubic-bezier(.455, .03, .515, .955) infinite both;
}

@keyframes logo-shimmer {
  0% { top: -110%; left: -65%; }
  92%, 100% { top: 100%; left: 145%; }
}

@keyframes logo-glow {
  0%, 22%, 92%, 100% { opacity: .06; }
  42% { opacity: .16; }
}

.startup-loader-leave-active { transition: opacity 300ms ease; }
.startup-loader-leave-to { opacity: 0; }

@media (prefers-reduced-motion: reduce) {
  .startup-logo-face, .startup-logo-glow { animation: none; }
  .startup-logo-face::after { display: none; }
  .startup-logo-glow { opacity: .08; }
  .startup-loader-leave-active { transition: none; }
}
</style>
