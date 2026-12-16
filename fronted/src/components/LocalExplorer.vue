<script setup lang="ts">
import { computed } from 'vue'
import type { LocalGraph } from '../lib/localGraph'

const props = defineProps<{ session: LocalGraph }>()
const emit = defineEmits<{ close: [] }>()
const current = computed(() => props.session.selected)
</script>

<template>
  <section aria-label="关系探索">
    <header>
      <button type="button" class="back" @click="emit('close')">
        <span class="graph-control-icon" aria-hidden="true" />返回完整图谱
      </button>
      <strong>{{ session.center.label }}关系探索</strong>
    </header>
    <div v-if="session.failed.has(current.id)" class="mode-feedback mode-glass" role="alert">
      {{ current.label }}的关联数据加载失败
      <button type="button" @click="session.toggle(current)">重试</button>
    </div>
    <div v-else class="notice" role="status">
      <template v-if="session.pending.has(current.id)">正在加载{{ current.label }}的关联节点…</template>
      <template v-else-if="session.expanded.get(current.id)?.edges.length === 0">暂无关联记录</template>
      <template v-else-if="session.graph.truncated">关联记录较多，仅显示部分结果</template>
    </div>
  </section>
</template>

<style scoped>
header {
  position: absolute; inset: 0 0 auto; padding: 18px 24px; display: grid; align-items: center;
  grid-template-columns: 1fr auto 1fr; gap: 10px; color: var(--foreground); font-size: 14px;
  pointer-events: none;
}
strong { text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.back {
  display: flex; align-items: center; justify-self: start; gap: 6px; pointer-events: auto;
  font: inherit; color: inherit; cursor: pointer; white-space: nowrap; min-height: 34px;
  padding: 6px 12px; border: 0; border-radius: 20px; background: var(--control-hover);
}
.back:hover { background: var(--control-active); }
.graph-control-icon { --control-icon: url('../assets/icons/arrow.backward.svg'); width: 15px; height: 15px; }
.notice { position: absolute; inset: 56px 0 auto; text-align: center; font-size: 12px; color: var(--label); pointer-events: none; }
@media (max-width: 600px) {
  header { grid-template-columns: auto 1fr; padding: 12px; font-size: 13px; gap: 6px; }
  strong { text-align: right; }
  .back { padding-inline: 8px; }
}
@media (max-height: 420px) {
  header { padding-block: 5px; }
}
</style>
