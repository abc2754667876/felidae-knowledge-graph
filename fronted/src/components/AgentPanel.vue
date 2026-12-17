<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import closeIcon from '../assets/icons/xmark.svg'
import pencilIcon from '../assets/icons/pencil.line.svg'
import { useFloatingWindow, type WindowCorner } from '../lib/useFloatingWindow'
import { useFloatingLayer } from '../lib/useFloatingLayer'
import refreshIcon from '../assets/icons/arrow.trianglehead.2.clockwise.rotate.90.svg'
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
  open: boolean
  nodes?: GraphNode[]
  selectedNodeId?: string
  graphMode?: string
  theme: 'dark' | 'light'
}>()

const emit = defineEmits<{
  close: []
  action: [action: AgentUIAction]
  'select-entity': [entity: AgentEntityRef]
  'preview-entity': [id?: string]
  navigate: []
  'click-sound': []
}>()

const panel = ref<HTMLElement>()
const { windowStyle, gesture, start: startWindowGesture, move: moveWindow, finish: finishWindowGesture, keyboard: windowKeyboard } = useFloatingWindow()
const { host, sync: syncLayer } = useFloatingLayer(panel, () => props.open)
const corners: { corner: WindowCorner; label: string }[] = [
  { corner: 'nw', label: '左上' }, { corner: 'ne', label: '右上' },
  { corner: 'sw', label: '左下' }, { corner: 'se', label: '右下' },
]
let savedScrollTop = 0
let followLatest = true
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

function rememberScroll() {
  const el = thread.value
  if (!el?.clientHeight) return
  savedScrollTop = el.scrollTop
  followLatest = el.scrollHeight - el.clientHeight - el.scrollTop <= 1
}

function restoreScroll() {
  const el = thread.value
  if (props.open && el) el.scrollTop = followLatest ? el.scrollHeight : savedScrollTop
}

// Teleport moves the popover between the page and the active modal. When a
// dialog has already been removed, use the last visible scroll event instead.
watch(host, async () => {
  if (!props.open) return
  rememberScroll()
  await nextTick()
  restoreScroll()
})

async function resizeComposer() {
  if (!props.open) return
  await nextTick()
  const element = input.value
  if (!element || !props.open) return
  element.style.height = '0px'
  element.style.height = `${Math.min(element.scrollHeight, 120)}px`
}

watch([draft, () => windowStyle.value.width], () => { void resizeComposer() }, { flush: 'post' })

watch(
  [() => messages.value.length, () => messages.value.at(-1)?.content, statusLabel, streaming],
  () => { if (followLatest) restoreScroll() },
  { flush: 'post' },
)

onMounted(async () => {
  statusController = new AbortController()
  void refreshAgentStatus()
  await syncLayer()
  if (props.open) { await resizeComposer(); input.value?.focus({ preventScroll: true }) }
})

watch(() => props.open, async open => {
  if (!open) {
    rememberScroll()
    finishWindowGesture()
    emit('preview-entity')
    return
  }
  await syncLayer()
  if (!props.open) return
  await resizeComposer()
  restoreScroll()
  input.value?.focus({ preventScroll: true })
  if (enabled.value === false) void refreshAgentStatus()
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
  draft.value = ''
  savedScrollTop = 0
  followLatest = true
  refreshPrompts(true)
  emit('click-sound')
  input.value?.focus()
}

function closePanel() {
  finishWindowGesture()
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

  followLatest = true
  messages.value.push(userMsg, assistantMsg)
  const targetIndex = messages.value.length - 1

  streaming.value = true
  statusLabel.value = '正在连接图谱智能体…'
  const controller = activeController = new AbortController()

  try {
    await streamAgentChat(
      historyPayload,
      { selectedNodeId: props.selectedNodeId, graphMode: props.graphMode, theme: props.theme },
      {
        onStatus: (status) => {
          statusLabel.value = status.label
        },
        onReset: () => {
          const current = messages.value[targetIndex]
          if (current) current.content = ''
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

function handlePanelKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape' && !event.isComposing) { event.preventDefault(); closePanel() }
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
  <Teleport :to="host">
    <Transition name="agent-panel">
      <aside
        v-show="open"
        id="felidae-agent-panel"
        ref="panel"
        popover="manual"
        class="agent-panel"
        :class="{ 'is-moving': gesture?.kind === 'move', 'is-resizing': gesture && gesture.kind !== 'move' }"
        :style="windowStyle"
        role="region"
        aria-label="猫科图谱智能体"
        @keydown.stop="handlePanelKeydown"
        @pointerdown.stop
        @pointermove.stop="moveWindow"
        @pointerup.stop="finishWindowGesture"
        @pointercancel="finishWindowGesture"
        @lostpointercapture="finishWindowGesture"
        @wheel.stop
        @click.stop
      >
        <header class="agent-header" tabindex="0" aria-label="拖动标题栏移动智能体窗口"
          @pointerdown="startWindowGesture($event, 'move')" @keydown="windowKeyboard($event, 'move')">
          <div class="agent-title">
            <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(sparkleIcon)})` }" />
            <h2>猫科图谱智能体</h2>
          </div>
          <div class="agent-header-actions">
            <button
              v-if="messages.length"
              type="button"
              class="agent-close-btn agent-new-chat-btn"
              aria-label="清空对话"
              title="新对话"
              @click="clearConversation"
            >
              <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(pencilIcon)})` }" />
            </button>
            <button
              type="button"
              class="agent-close-btn"
              aria-label="关闭智能体"
              @click="closePanel"
            >
              <span class="graph-control-icon" aria-hidden="true" :style="{ '--control-icon': `url(${JSON.stringify(closeIcon)})` }" />
            </button>
          </div>
        </header>

        <div ref="thread" class="agent-thread" @scroll="rememberScroll">
          <div v-if="enabled === false" class="agent-notice" role="status">
            {{ statusError ? '暂时无法连接智能问答服务，请稍后重试。' : '智能问答暂未开放，请稍后再来。' }}
            <button type="button" class="agent-text-btn" @click="refreshAgentStatus">重新连接</button>
          </div>

          <div v-else-if="!messages.length" class="agent-empty">
            <div class="agent-starters-header">
              <span class="agent-starters-title">
                {{ selectedNodeLabel ? `围绕「${selectedNodeLabel}」提问` : '试试这样问' }}
              </span>
              <button
                type="button"
                class="agent-refresh-btn"
                aria-label="换一批推荐问题"
                title="换一批推荐问题"
                @click="refreshPrompts(true, true)"
              >
                <span class="graph-control-icon" aria-hidden="true"
                  :style="{ '--control-icon': `url(${JSON.stringify(refreshIcon)})` }" />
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
                  class="agent-status"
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
            rows="1"
            maxlength="2000"
            :disabled="enabled === false"
            aria-label="向猫科图谱智能体提问"
            placeholder="提问猫科动物问题..."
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
        <button v-for="item in corners" :key="item.corner" type="button"
          class="agent-resize-handle" :class="`corner-${item.corner}`"
          :aria-label="`从${item.label}角调整智能体窗口大小`" title="拖动调整大小；方向键微调"
          @pointerdown.stop="startWindowGesture($event, item.corner)"
          @keydown="windowKeyboard($event, item.corner)">
        </button>
      </aside>
    </Transition>
  </Teleport>
</template>

<style scoped>
.agent-panel {
  position: fixed;
  inset: auto;
  margin: 0;
  padding: 0;
  max-width: none;
  max-height: none;
  z-index: 40;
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
}
.agent-header {
  cursor: grab;
  touch-action: none;
  user-select: none;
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
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--foreground);
  cursor: pointer;
  transition: background 140ms ease, transform 180ms cubic-bezier(.22, 1.35, .36, 1);
}
.agent-close-btn:hover { transform: scale(1.08); }
.agent-close-btn:active { transform: scale(.9); }
.agent-close-btn .graph-control-icon { width: 11px; height: 11px; }
.agent-new-chat-btn .graph-control-icon { width: 16px; height: 16px; }
.agent-panel.is-moving .agent-header { cursor: grabbing; }
.agent-panel.is-moving, .agent-panel.is-resizing { user-select: none; }
.agent-resize-handle {
  position: absolute; z-index: 5; width: 22px; height: 22px;
  padding: 0; border: 0; background: transparent; color: var(--label); touch-action: none;
}
.corner-nw { top: 0; left: 0; cursor: nwse-resize; }
.corner-ne { top: 0; right: 0; cursor: nesw-resize; }
.corner-sw { bottom: 0; left: 0; cursor: nesw-resize; }
.corner-se { bottom: 0; right: 0; cursor: nwse-resize; }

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
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--label);
  cursor: pointer;
  transition: color 140ms ease, transform 120ms ease;
}
.agent-refresh-btn .graph-control-icon { width: 16px; height: 16px; }
.agent-refresh-btn:hover { color: var(--foreground); }
.agent-refresh-btn:active { transform: scale(.94); }
.agent-refresh-btn:focus-visible,
.agent-close-btn:focus-visible { outline: 2px solid var(--foreground); outline-offset: 2px; }
.agent-starters {
  display: flex;
  align-items: flex-start;
  flex-direction: column;
  gap: 8px;
}
.agent-starter {
  display: flex;
  max-width: 100%;
  overflow-wrap: anywhere;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  padding: 10px 12px;
  border: 0;
  border-radius: 12px;
  background: var(--control-hover);
  color: var(--foreground);
  font: inherit;
  font-size: 13px;
  line-height: 1.4;
  cursor: pointer;
  opacity: 0;
  animation: agent-item-in 260ms cubic-bezier(.16, 1, .3, 1) forwards;
  transition: background 150ms ease, transform 180ms cubic-bezier(.22, 1.35, .36, 1);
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
  transform: translateY(-1px);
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
.agent-status {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  align-self: flex-start;
  color: var(--label);
  font-size: 12px;
}
.agent-status :deep(.loading-spinner) {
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
  border: 0;
  border-radius: 999px;
  background: var(--control-hover);
  color: var(--foreground);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
  transition: background 140ms ease, transform 160ms cubic-bezier(.22, 1.35, .36, 1);
}
.agent-entity-chip:hover {
  background: var(--control-active);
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
  align-items: center;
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
  min-height: 20px;
  max-height: 120px;
  padding: 0;
  margin: 0;
  display: block;
  overflow-y: auto;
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
.agent-composer-actions { display: flex; align-items: center; flex-shrink: 0; }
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
@media (prefers-reduced-motion: reduce) {
  .agent-title .graph-control-icon,
  .agent-starter,
  .agent-message {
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

</style>
