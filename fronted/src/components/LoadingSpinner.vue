<template>
  <span class="loading-spinner" role="status" aria-label="正在加载" />
</template>

<style scoped>
.loading-spinner {
  display: block;
  width: 28px;
  height: 28px;
  margin: auto;
  background: currentColor;
  -webkit-mask: url('../assets/icons/progress.svg') center / contain no-repeat;
  mask: url('../assets/icons/progress.svg') center / contain no-repeat;
  animation: spin 800ms linear infinite;
  pointer-events: none;
}

@keyframes spin {
  to { transform: rotate(360deg); }
}

@media (prefers-reduced-motion: reduce) {
  .loading-spinner { animation: none; }
}
</style>
