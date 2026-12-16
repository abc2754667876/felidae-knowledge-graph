<script setup lang="ts">
import { computed } from 'vue'
import { typeLabels } from '../lib/api'
import { relationLabels, type LocalGraph } from '../lib/localGraph'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ session: LocalGraph }>()
const emit = defineEmits<{ close: [] }>()
const current = computed(() => props.session.selected)
const pinned = computed(() => props.session.pinned.has(current.value.id))
const loading = computed(() => props.session.pending.has(current.value.id))
const branch = computed(() => props.session.expanded.get(current.value.id))
const failed = computed(() => props.session.failed.has(current.value.id))
</script>

<template>
  <section aria-label="关系探索">
    <header>
      <button type="button" class="back" @click="emit('close')"><AppIcon name="back" :size="17" />返回完整图谱</button>
      <strong>{{ session.center.label }} · 关系探索</strong>
      <div role="group" aria-label="关系类型" class="relations">
        <button v-for="(label, key) in relationLabels" :key="key" type="button"
          :aria-pressed="session.relations.has(key)" @click="session.toggleRelation(key)">
          <span :class="key" />{{ label }}
        </button>
      </div>
    </header>
    <div class="panel mode-glass">
      <div class="actions">
        <select aria-label="当前节点" :value="current.id"
          @change="session.selectedId = ($event.target as HTMLSelectElement).value">
          <option v-for="node in session.graph.nodes" :key="node.id" :value="node.id">
            {{ node.label }} · {{ typeLabels[node.type] }}{{ session.pinned.has(node.id) ? ' (已固定)' : '' }}
          </option>
        </select>
        <button type="button" @click="session.toggle(current)">
          <AppIcon :name="branch || loading ? 'minus' : 'plus'" :size="14" />
          {{ loading ? '取消加载' : failed ? '重试' : branch ? '收起分支' : '展开关联' }}
        </button>
        <button type="button" :aria-pressed="pinned" @click="session.togglePin(current)">
          {{ pinned ? '取消固定' : '固定节点' }}
        </button>
      </div>
      <div role="status">
        <template v-if="loading">正在加载{{ current.label }}的关联节点…</template>
        <span v-else-if="failed" role="alert">{{ current.label }}的关联数据加载失败</span>
        <template v-else-if="!session.relations.size">请选择要显示的关系类型</template>
        <template v-else-if="branch && !branch.edges.length">暂无关联记录</template>
        <template v-else-if="branch && !session.graph.edges.some(e => e.source === current.id || e.target === current.id)">
          当前筛选下暂无关联记录
        </template>
        <template v-else-if="session.graph.truncated">关联记录较多，仅显示部分结果</template>
        <template v-else>双击节点展开，单击收起。地区可直接点击展开。</template>
      </div>
    </div>
  </section>
</template>

<style scoped>
header, .relations, button, .actions { display: flex; align-items: center; }
header {
  position: absolute; inset: 0 0 auto; padding: 18px 24px; display: grid;
  grid-template-columns: 1fr auto 1fr; gap: 10px; color: var(--foreground); font-size: 14px;
}
strong { text-align: center; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button, select {
  font: inherit; color: inherit; cursor: pointer; white-space: nowrap; min-height: 34px;
  gap: 5px; padding: 6px 12px; border: 0; border-radius: 20px; background: var(--control-hover);
}
button:hover { background: var(--control-active); }
button[aria-pressed=true] { color: var(--background); background: var(--foreground); }
.back { justify-self: start; }
.relations { justify-self: end; gap: 5px; font-size: 13px; }
.relations span { width: 14px; border-top: 1.5px solid; }
.relations .taxonomy { display: none; }
.relations .uncertain { border-top-style: dashed; }
.panel {
  left: 50%; transform: translateX(-50%); bottom: max(12px, env(safe-area-inset-bottom));
  flex-direction: column; max-width: calc(100% - 16px); width: max-content; padding: 10px;
  box-shadow: var(--controls-shadow); border-radius: 24px; text-align: center;
}
.actions { gap: 6px; max-width: 100%; }
select { min-width: 0; max-width: 240px; text-overflow: ellipsis; }
option { color: var(--foreground); background: var(--background); }
[role=status] { font-size: 12px; color: var(--label); }
@media (max-width: 800px) {
  header { grid-template-columns: auto 1fr; padding: 12px; font-size: 13px; gap: 6px; }
  strong { text-align: right; }
  .relations { grid-column: 1 / -1; justify-self: center; }
  button, select { padding-inline: 8px; }
  .panel { font-size: 12px; }
}
@media (max-height: 420px) {
  .panel { bottom: 4px; padding-block: 5px; gap: 2px; }
  header { padding-block: 5px; }
}
</style>
