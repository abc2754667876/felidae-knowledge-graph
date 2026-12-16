<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import closeIcon from '../assets/icons/xmark.svg'
import sparkleIcon from '../assets/icons/sparkles.svg'
import LoadingSpinner from './LoadingSpinner.vue'
import {
  checkAgentStatus,
  renderAgentMarkdown,
  streamAgentChat,
  type AgentChatMessage,
  type AgentEntityRef,
  type AgentUIAction,
} from '../lib/agent'
import { buildDynamicPrompts } from '../lib/agentPrompts'
import type { GraphNode } from '../lib/api'

interface ThreadMessage extends AgentChatMessage {
  id: number
  entities?: AgentEntityRef[]
  sources?: string[]
  error?: string
}

const props = defineProps<{
  nodes?: GraphNode[]
  selectedNodeId?: string
  graphMode?: string
  theme: 'dark' | 'light'
  sidebarOpen?: boolean
}>()

const emit = defineEmits<{
  close: []
  action: [action: AgentUIAction]
  'select-entity': [entity: AgentEntityRef]
  'preview-entity': [id?: string]
  navigate: []
  'click-sound': []
}>()

const input = ref<HTMLTextAreaElement>()
const thread = ref<HTMLElement>()
const draft = ref('')
const messages = ref<ThreadMessage[]>([])
const enabled = ref<boolean | null>(null)
const statusError = ref(false)
const streaming = ref(false)
const statusLabel = ref('')
const starterPrompts = ref<string[]>([])
const promptBatchKey = ref(0)
let nextId = 1
let activeController: AbortController | undefined
let statusController: AbortController | undefined

const selectedNodeLabel = computed(() =>
  props.nodes?.find(n => n.id === props.selectedNodeId)?.label ?? '',
)

function refreshPrompts(avoidCurrent = true, playSound = false) {
  starterPrompts.value = buildDynamicPrompts(
    {
      nodes: props.nodes,
      selectedNodeId: props.selectedNodeId,
      graphMode: props.graphMode,
    },
    avoidCurrent ? starterPrompts.value : [],
  )
  promptBatchKey.value++
  if (playSound) emit('click-sound')
}

refreshPrompts(false)

watch(
  () => [props.selectedNodeId, props.graphMode, props.nodes?.length],
  () => {
    if (messages.value.length === 0) refreshPrompts(false)
  },
)

async function scrollToBottom() {
  await nextTick()
  if (thread.value) thread.value.scrollTop = thread.value.scrollHeight
}

watch(
  () => [messages.value.length, messages.value[messages.value.length - 1]?.content, statusLabel.value],
  () => { void scrollToBottom() },
)

onMounted(async () => {
  statusController = new AbortController()
  await refreshAgentStatus()
  await nextTick()
  input.value?.focus()
})

async function refreshAgentStatus() {
  statusError.value = false
  try { enabled.value = await checkAgentStatus(statusController?.signal) }
  catch { enabled.value = false; statusError.value = true }
}

onBeforeUnmount(() => {
  statusController?.abort()
  activeController?.abort()
  emit('preview-entity')
})

function stopStreaming() {
  activeController?.abort()
  activeController = undefined
  streaming.value = false
  statusLabel.value = ''
}

function clearConversation() {
  stopStreaming()
  messages.value = []
  refreshPrompts(true)
  emit('click-sound')
  input.value?.focus()
}

function closePanel() {
  stopStreaming()
  emit('preview-entity')
  emit('close')
}

async function sendPrompt(text?: string) {
  const content = (text ?? draft.value).trim()
  if (!content || streaming.value || enabled.value === false) return
  emit('click-sound')
  if (!text) draft.value = ''

  const userMsg: ThreadMessage = { id: nextId++, role: 'user', content }
  const assistantMsg: ThreadMessage = { id: nextId++, role: 'assistant', content: '' }
  const historyPayload: AgentChatMessage[] = [
    ...messages.value
      .filter(m => m.content.trim().length > 0 && !m.error)
      .map(m => ({
        role: m.role,
        content: m.role === 'assistant' ? m.content.slice(0, 1800) : m.content,
      })),
    { role: userMsg.role, content: userMsg.content },
  ].slice(-10)

  messages.value.push(userMsg, assistantMsg)
  const targetIndex = messages.value.length - 1

  streaming.value = true
  statusLabel.value = '正在连接图谱向导…'
  const controller = activeController = new AbortController()

  try {
    await streamAgentChat(
      historyPayload,
      { selectedNodeId: props.selectedNodeId, graphMode: props.graphMode, theme: props.theme },
      {
        onStatus: (status) => {
          statusLabel.value = status.label
        },
        onDelta: (delta) => {
          statusLabel.value = ''
          const current = messages.value[targetIndex]
          if (current) current.content += delta
        },
        onAction: (action) => {
          emit('action', action)
        },
        onDone: (done) => {
          statusLabel.value = ''
          const current = messages.value[targetIndex]
          if (current) {
            current.entities = done.entities
            current.sources = done.sources
          }
        },
        onError: (_code, message) => {
          statusLabel.value = ''
          const current = messages.value[targetIndex]
          if (current) current.error = message
        },
      },
      controller.signal,
    )
  } catch (err) {
    if (!controller.signal.aborted) {
      const current = messages.value[targetIndex]
      if (current) current.error = err instanceof Error ? err.message : '连接中断，请重试'
    }
  } finally {
    if (activeController === controller) {
      activeController = undefined
      streaming.value = false
      statusLabel.value = ''
    }
  }
}

function handleKeydown(event: KeyboardEvent) {
  if (event.isComposing || event.keyCode === 229) return
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    void sendPrompt()
  }
}

function selectEntity(entity: AgentEntityRef) {
  emit('click-sound')
  emit('preview-entity')
  emit('select-entity', entity)
}
</script>

<template>
  <aside
    class="agent-panel"
    :class="{ 'sidebar-open': sidebarOpen }"
    role="region"
    aria-label="猫科图谱向导"
    @keydown.esc.stop="closePanel"
  >
    <header class="agent-header">
      <div class="agent-title">
        <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(sparkleIcon)})` }" />
        <h2>猫科图谱向导</h2>
      </div>
      <div class="agent-header-actions">
        <button
          v-if="messages.length"
          type="button"
          class="agent-text-btn"
          aria-label="清空对话"
          @click="clearConversation"
        >
          清空
        </button>
        <button
          type="button"
          class="agent-close-btn"
          aria-label="关闭向导"
          @click="closePanel"
        >
          <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
        </button>
      </div>
    </header>

    <div ref="thread" class="agent-thread">
      <div v-if="enabled === false" class="agent-notice" role="status">
        {{ statusError ? '暂时无法连接智能问答服务，请稍后重试。' : '智能问答暂未开放，请稍后再来。' }}
        <button type="button" class="agent-text-btn" @click="refreshAgentStatus">重新连接</button>
      </div>

      <div v-else-if="!messages.length" class="agent-empty">
        <p class="agent-intro">
          基于真实 MDD v2.5 分类与地区分布数据回答问题，并同步高亮、定位 3D 图谱或打开分布地球。
        </p>
        <div class="agent-starters-header">
          <span class="agent-starters-title">
            {{ selectedNodeLabel ? `围绕「${selectedNodeLabel}」提问` : '试试这样问' }}
          </span>
          <button
            type="button"
            class="agent-refresh-btn"
            aria-label="换一批推荐问题"
            @click="refreshPrompts(true, true)"
          >
            换一批
          </button>
        </div>
        <div class="agent-starters" aria-label="推荐问题">
          <button
            v-for="prompt in starterPrompts"
            :key="`${promptBatchKey}-${prompt}`"
            type="button"
            class="agent-starter"
            @click="sendPrompt(prompt)"
          >
            <span>{{ prompt }}</span>
            <span class="agent-starter-arrow" aria-hidden="true">→</span>
          </button>
        </div>
      </div>

      <div v-else class="agent-messages">
        <article
          v-for="(msg, idx) in messages"
          :key="msg.id"
          class="agent-message"
          :class="`is-${msg.role}`"
        >
          <div v-if="msg.role === 'user'" class="agent-user-bubble">
            {{ msg.content }}
          </div>
          <div v-else class="agent-assistant-body">
            <div
              v-if="streaming && idx === messages.length - 1 && statusLabel"
              class="agent-status-pill"
              role="status"
            >
              <LoadingSpinner />
              <span>{{ statusLabel }}</span>
            </div>

            <div
              v-if="msg.content"
              class="agent-markdown"
              v-html="renderAgentMarkdown(msg.content)"
            />

            <div v-if="msg.error" class="agent-error" role="alert">
              {{ msg.error }}
            </div>

            <div v-if="msg.entities?.length" class="agent-entities" aria-label="涉及实体">
              <button
                v-for="entity in msg.entities"
                :key="entity.id"
                type="button"
                class="agent-entity-chip"
                @pointerenter="$event.pointerType === 'mouse' && (emit('navigate'), emit('preview-entity', entity.id))"
                @pointerleave="emit('preview-entity')"
                @click="selectEntity(entity)"
              >
                <span>{{ entity.label }}</span>
                <span v-if="entity.scientificName" class="agent-entity-sci">{{ entity.scientificName }}</span>
              </button>
            </div>

            <div v-if="msg.sources?.length" class="agent-sources">
              数据依据：{{ msg.sources.join(' · ') }}
            </div>
          </div>
        </article>
      </div>
    </div>

    <form class="agent-composer" @submit.prevent="sendPrompt()">
      <textarea
        ref="input"
        v-model="draft"
        rows="2"
        maxlength="2000"
        :disabled="enabled === false"
        aria-label="向猫科图谱向导提问"
        placeholder="提问物种分类、地区分布或亲缘关系…（Enter 发送）"
        @keydown="handleKeydown"
      />
      <div class="agent-composer-actions">
        <button
          v-if="streaming"
          type="button"
          class="agent-send-btn is-stop"
          @click="stopStreaming"
        >
          停止
        </button>
        <button
          v-else
          type="submit"
          class="agent-send-btn"
          :disabled="!draft.trim() || enabled === false"
        >
          发送
        </button>
      </div>
    </form>
  </aside>
</template>

<style scoped>
.agent-panel {
  position: fixed;
  right: 24px;
  top: 92px;
  bottom: 24px;
  width: min(400px, calc(100vw - 32px));
  z-index: 18;
  display: flex;
  flex-direction: column;
  border-radius: 22px;
  border: 1px solid var(--tooltip-border);
  background: var(--controls-background);
  color: var(--text);
  box-shadow: 0 18px 56px rgb(0 0 0 / .28), inset 0 1px 0 rgb(255 255 255 / .12);
  -webkit-backdrop-filter: blur(32px) saturate(140%);
  backdrop-filter: blur(32px) saturate(140%);
  overflow: hidden;
  transition: right 260ms cubic-bezier(.22, 1, .36, 1);
}
.agent-panel.sidebar-open {
  right: auto;
  left: 24px;
  bottom: 216px;
}
.agent-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 14px 16px;
  border-bottom: 1px solid var(--tooltip-border);
  flex-shrink: 0;
}
.agent-title {
  display: flex;
  align-items: center;
  gap: 8px;
  color: var(--foreground);
}
.agent-title .graph-control-icon {
  animation: agent-sparkle-in 440ms cubic-bezier(.16, 1, .3, 1);
}
.agent-title h2 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.agent-header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
}
.agent-text-btn {
  border: 0;
  border-radius: 8px;
  padding: 5px 10px;
  background: var(--control-hover);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 140ms ease, transform 120ms ease;
}
.agent-text-btn:hover { background: var(--control-active); }
.agent-text-btn:active { transform: scale(.94); }
.agent-close-btn {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--control-hover);
  color: var(--foreground);
  cursor: pointer;
  transition: background 140ms ease, transform 180ms cubic-bezier(.22, 1.35, .36, 1);
}
.agent-close-btn:hover { background: var(--control-active); transform: scale(1.08); }
.agent-close-btn:active { transform: scale(.9); }
.agent-close-btn .graph-control-icon { width: 11px; height: 11px; }

.agent-thread {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 16px;
  scrollbar-width: thin;
}
.agent-notice {
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--control-hover);
  font-size: 13px;
  line-height: 1.6;
}
.agent-intro {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.6;
  color: var(--label);
}
.agent-starters-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 8px;
}
.agent-starters-title {
  font-size: 12px;
  font-weight: 500;
  color: var(--label);
}
.agent-refresh-btn {
  border: 0;
  border-radius: 8px;
  padding: 4px 8px;
  background: var(--control-hover);
  color: var(--text);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 140ms ease, transform 120ms ease;
}
.agent-refresh-btn:hover { background: var(--control-active); }
.agent-refresh-btn:active { transform: scale(.94); }
.agent-starters {
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.agent-starter {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  padding: 10px 12px;
  border: 1px solid var(--tooltip-border);
  border-radius: 12px;
  background: var(--control-hover);
  color: var(--foreground);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  opacity: 0;
  animation: agent-item-in 260ms cubic-bezier(.16, 1, .3, 1) forwards;
  transition: background 150ms ease, border-color 160ms ease, transform 180ms cubic-bezier(.22, 1.35, .36, 1);
}
.agent-starter:nth-child(1) { animation-delay: 40ms; }
.agent-starter:nth-child(2) { animation-delay: 80ms; }
.agent-starter:nth-child(3) { animation-delay: 120ms; }
.agent-starter:nth-child(4) { animation-delay: 160ms; }
.agent-starter-arrow {
  flex-shrink: 0;
  color: var(--label);
  opacity: 0;
  transform: translateX(-4px);
  transition: opacity 150ms ease, transform 180ms cubic-bezier(.16, 1, .3, 1);
}
.agent-starter:hover {
  background: var(--control-active);
  border-color: rgb(255 255 255 / .22);
  transform: translateY(-1px);
}
[data-theme='light'] .agent-starter:hover {
  border-color: rgb(0 0 0 / .18);
}
.agent-starter:hover .agent-starter-arrow,
.agent-starter:focus-visible .agent-starter-arrow {
  opacity: .85;
  transform: translateX(0);
}
.agent-starter:active {
  transform: scale(.985);
}

.agent-messages {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.agent-message {
  animation: agent-msg-in 220ms cubic-bezier(.16, 1, .3, 1);
}
.agent-message.is-user {
  display: flex;
  justify-content: flex-end;
}
.agent-user-bubble {
  max-width: 86%;
  padding: 9px 13px;
  border-radius: 14px 14px 4px 14px;
  background: var(--control-active);
  color: var(--foreground);
  font-size: 13.5px;
  line-height: 1.5;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.agent-assistant-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.agent-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  align-self: flex-start;
  padding: 5px 10px;
  border: 1px solid var(--tooltip-border);
  border-radius: 999px;
  background: var(--control-hover);
  color: var(--label);
  font-size: 12px;
  animation: agent-pill-pulse 1.8s ease-in-out infinite;
}
.agent-status-pill :deep(.loading-spinner) {
  width: 14px;
  height: 14px;
  margin: 0;
}
.agent-markdown {
  font-size: 13.5px;
  line-height: 1.65;
  color: var(--text);
  overflow-wrap: anywhere;
}
.agent-markdown :deep(p) { margin: 0 0 8px; }
.agent-markdown :deep(p:last-child) { margin-bottom: 0; }
.agent-markdown :deep(h2),
.agent-markdown :deep(h3),
.agent-markdown :deep(h4) {
  margin: 10px 0 6px;
  font-size: 14px;
  color: var(--foreground);
}
.agent-markdown :deep(ul),
.agent-markdown :deep(ol) {
  margin: 4px 0 8px;
  padding-left: 18px;
}
.agent-markdown :deep(li) { margin: 3px 0; }
.agent-markdown :deep(code) {
  padding: 1px 5px;
  border-radius: 4px;
  background: var(--control-hover);
  font-size: 12px;
}
.agent-markdown :deep(.agent-table-wrap) {
  margin: 8px 0;
  overflow-x: auto;
  border: 1px solid var(--tooltip-border);
  border-radius: 10px;
}
.agent-markdown :deep(table) {
  width: 100%;
  border-collapse: collapse;
  font-size: 12px;
  line-height: 1.45;
}
.agent-markdown :deep(th),
.agent-markdown :deep(td) {
  padding: 6px 9px;
  text-align: left;
  border-bottom: 1px solid var(--tooltip-border);
  white-space: nowrap;
}
.agent-markdown :deep(th) {
  background: var(--control-hover);
  color: var(--foreground);
  font-weight: 600;
}
.agent-markdown :deep(tr:last-child td) { border-bottom: 0; }
.agent-error {
  padding: 8px 10px;
  border-radius: 10px;
  background: rgb(220 38 38 / .16);
  color: #fca5a5;
  font-size: 12.5px;
}
[data-theme='light'] .agent-error { color: #b91c1c; }

.agent-entities {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}
.agent-entity-chip {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 9px;
  border: 1px solid var(--tooltip-border);
  border-radius: 999px;
  background: var(--control-hover);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 140ms ease, border-color 150ms ease, transform 160ms cubic-bezier(.22, 1.35, .36, 1);
}
.agent-entity-chip:hover {
  background: var(--control-active);
  border-color: rgb(255 255 255 / .24);
  transform: translateY(-1px);
}
[data-theme='light'] .agent-entity-chip:hover {
  border-color: rgb(0 0 0 / .2);
}
.agent-entity-chip:active {
  transform: scale(.95);
}
.agent-entity-sci {
  font-style: italic;
  color: var(--label);
  font-size: 11px;
}
.agent-sources {
  font-size: 11px;
  color: var(--label);
}

.agent-composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  padding: 12px 14px;
  border-top: 1px solid var(--tooltip-border);
  flex-shrink: 0;
  transition: background 160ms ease, border-color 160ms ease;
}
.agent-composer:focus-within {
  background: rgb(255 255 255 / .03);
}
[data-theme='light'] .agent-composer:focus-within {
  background: rgb(0 0 0 / .025);
}
.agent-composer textarea {
  flex: 1;
  min-width: 0;
  resize: none;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--foreground);
  font: inherit;
  font-size: 13.5px;
  line-height: 1.45;
}
.agent-composer textarea::placeholder { color: var(--label); opacity: .8; }
.agent-composer-actions { display: flex; align-items: center; }
.agent-send-btn {
  border: 0;
  border-radius: 10px;
  padding: 7px 14px;
  background: var(--control-active);
  color: var(--foreground);
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
  transition: filter 140ms ease, transform 150ms cubic-bezier(.22, 1.35, .36, 1), opacity 140ms ease;
}
.agent-send-btn:disabled { opacity: .45; cursor: default; }
.agent-send-btn:not(:disabled):hover { filter: brightness(1.12); transform: translateY(-1px); }
.agent-send-btn:not(:disabled):active { transform: scale(.94); }

@keyframes agent-sparkle-in {
  from { opacity: 0; transform: rotate(-28deg) scale(.7); }
  to { opacity: 1; transform: rotate(0) scale(1); }
}
@keyframes agent-item-in {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes agent-msg-in {
  from { opacity: 0; transform: translateY(6px); }
  to { opacity: 1; transform: translateY(0); }
}
@keyframes agent-pill-pulse {
  0%, 100% { border-color: var(--tooltip-border); }
  50% { border-color: rgb(255 255 255 / .28); }
}

@media (prefers-reduced-motion: reduce) {
  .agent-title .graph-control-icon,
  .agent-starter,
  .agent-message,
  .agent-status-pill {
    animation: none;
    opacity: 1;
  }
  .agent-text-btn,
  .agent-close-btn,
  .agent-starter,
  .agent-starter-arrow,
  .agent-entity-chip,
  .agent-composer,
  .agent-send-btn {
    transition: none;
  }
}

@media (max-width: 600px) {
  .agent-panel,
  .agent-panel.sidebar-open {
    left: 12px;
    right: 12px;
    top: 84px;
    bottom: 12px;
    width: auto;
  }
}
</style>
