import { api } from './api'

export interface AgentChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AgentEntityRef {
  id: string
  type: 'Family' | 'Subfamily' | 'Genus' | 'Species' | 'Country' | 'Continent'
  label: string
  scientificName?: string
}

export interface AgentUIAction {
  type:
    | 'focus_node'
    | 'highlight_nodes'
    | 'show_region'
    | 'open_sidebar'
    | 'open_globe'
    | 'switch_graph'
    | 'open_path'
    | 'open_comparison'
  graphMode?: 'taxonomy' | 'geography' | 'conservation' | 'association'
  nodeId?: string
  nodeIds?: string[]
  focusNodeId?: string
  regionId?: string
}

export interface AgentStatusEvent {
  phase: string
  tool?: string
  label: string
}

export interface AgentDoneEvent {
  entities: AgentEntityRef[]
  sources: string[]
}

export interface AgentStreamHandlers {
  onStatus?: (status: AgentStatusEvent) => void
  onReset?: () => void
  onDelta?: (content: string) => void
  onAction?: (action: AgentUIAction) => void
  onDone?: (done: AgentDoneEvent) => void
  onError?: (code: string, message: string) => void
}

export async function checkAgentStatus(signal?: AbortSignal): Promise<boolean> {
  const data = await api<{ enabled: boolean }>('/agent/status', signal, 5000)
  return !!data?.enabled
}

export async function streamAgentChat(
  messages: AgentChatMessage[],
  context: { selectedNodeId?: string; graphMode?: string; theme?: string },
  handlers: AgentStreamHandlers,
  signal?: AbortSignal,
): Promise<void> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  if (signal?.aborted) controller.abort()
  let timedOut = false
  const timeout = () => { timedOut = true; controller.abort() }
  const totalTimer = setTimeout(timeout, 330_000)
  let idleTimer = setTimeout(timeout, 45_000)
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
  let terminal = false
  try {
    const response = await fetch('/api/v1/agent/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      body: JSON.stringify({ messages, context }),
      signal: controller.signal,
    })

    if (!response.ok) {
      let code = `http_${response.status}`
      let message = '智能体服务暂不可用，请稍后重试'
      try {
        const errJson = (await response.json()) as { error?: { code?: string; message?: string } }
        if (errJson?.error?.code) code = errJson.error.code
        if (errJson?.error?.message) message = errJson.error.message
      } catch {
        // Ignore non-JSON error payloads.
      }
      handlers.onError?.(code, message)
      return
    }

    if (!response.headers.get('content-type')?.includes('text/event-stream')) {
      handlers.onError?.('invalid_stream', '服务返回了异常响应，请重试')
      return
    }
    if (!response.body) {
      handlers.onError?.('stream_unavailable', '浏览器未收到流式响应')
      return
    }

    reader = response.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    const dispatchFrame = (frame: string) => {
      const lines = frame.split(/\r?\n/)
      let eventName = 'message'
      const dataLines: string[] = []
      for (const line of lines) {
        if (line.startsWith('event:')) {
          eventName = line.slice(6).trim()
        } else if (line.startsWith('data:')) {
          dataLines.push(line.slice(5).trimStart())
        }
      }
      if (!dataLines.length) return
      const rawData = dataLines.join('\n')
      let parsed: any
      try { parsed = JSON.parse(rawData) } catch { throw new Error('回答数据异常，请重试') }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('回答数据异常，请重试')
      switch (eventName) {
        case 'status':
          handlers.onStatus?.(parsed as AgentStatusEvent)
          break
        case 'reset':
          handlers.onReset?.()
          break
        case 'delta':
          if (typeof parsed?.content === 'string') handlers.onDelta?.(parsed.content)
          break
        case 'action':
          handlers.onAction?.(parsed as AgentUIAction)
          break
        case 'done':
          terminal = true
          handlers.onDone?.({
            entities: Array.isArray(parsed?.entities) ? parsed.entities : [],
            sources: Array.isArray(parsed?.sources) ? parsed.sources : [],
          })
          break
        case 'error':
          terminal = true
          handlers.onError?.(parsed?.code ?? 'agent_error', parsed?.message ?? '智能体处理失败')
          break
      }
    }

    while (!terminal) {
      const { done, value } = await reader.read()
      if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError')
      if (done) break
      clearTimeout(idleTimer)
      idleTimer = setTimeout(timeout, 45_000)
      buffer += decoder.decode(value, { stream: true })
      if (buffer.length > 1_048_576) throw new Error('回答数据过大，请重试')
      let boundary = buffer.search(/\r?\n\r?\n/)
      while (boundary !== -1 && !terminal) {
        const frame = buffer.slice(0, boundary)
        const sepMatch = buffer.slice(boundary).match(/^\r?\n\r?\n/)
        buffer = buffer.slice(boundary + (sepMatch?.[0].length ?? 2))
        if (frame.trim()) dispatchFrame(frame)
        boundary = buffer.search(/\r?\n\r?\n/)
      }
    }
    const trailing = buffer + decoder.decode()
    if (!terminal && trailing.trim()) dispatchFrame(trailing)
    if (!terminal) handlers.onError?.('stream_interrupted', '回答连接中断，请重试')
  } catch (err) {
    if (timedOut) throw new Error('响应超时，请稍后重试')
    throw err
  } finally {
    clearTimeout(totalTimer)
    clearTimeout(idleTimer)
    signal?.removeEventListener('abort', abort)
    if (reader) { await reader.cancel().catch(() => {}); reader.releaseLock() }
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function formatInline(raw: string): string {
  const escaped = escapeHtml(raw)
  return escaped
    .replace(/`([^`]+)`/g, '<code>$1</code>')
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
}

function parseTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map(cell => cell.trim())
}

function isTableSeparator(line: string): boolean {
  const cells = parseTableRow(line)
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell))
}

export function renderAgentMarkdown(source: string): string {
  if (!source.trim()) return ''
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const blocks: string[] = []
  let listItems: string[] = []
  let listTag: 'ul' | 'ol' | '' = ''
  let paragraph: string[] = []

  const flushParagraph = () => {
    if (!paragraph.length) return
    blocks.push(`<p>${paragraph.map(formatInline).join('<br>')}</p>`)
    paragraph = []
  }

  const flushList = () => {
    if (!listItems.length || !listTag) return
    blocks.push(`<${listTag}>${listItems.join('')}</${listTag}>`)
    listItems = []
    listTag = ''
  }

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i]!.trim()
    if (!trimmed) {
      flushParagraph()
      flushList()
      continue
    }
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      lines[i + 1]!.trim().includes('|') &&
      isTableSeparator(lines[i + 1]!)
    ) {
      flushParagraph()
      flushList()
      const headers = parseTableRow(trimmed)
      const bodyRows: string[][] = []
      let j = i + 2
      while (j < lines.length) {
        const rowLine = lines[j]!.trim()
        if (!rowLine || !rowLine.includes('|')) break
        bodyRows.push(parseTableRow(rowLine))
        j++
      }
      const thead = `<thead><tr>${headers.map(h => `<th>${formatInline(h)}</th>`).join('')}</tr></thead>`
      const tbody = bodyRows.length
        ? `<tbody>${bodyRows.map(row => `<tr>${headers.map((_, col) => `<td>${formatInline(row[col] ?? '')}</td>`).join('')}</tr>`).join('')}</tbody>`
        : ''
      blocks.push(`<div class="agent-table-wrap"><table>${thead}${tbody}</table></div>`)
      i = j - 1
      continue
    }
    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/)
    if (heading) {
      flushParagraph()
      flushList()
      const level = Math.min(4, heading[1]!.length + 1)
      blocks.push(`<h${level}>${formatInline(heading[2]!)}</h${level}>`)
      continue
    }
    const ulMatch = trimmed.match(/^[-*]\s+(.+)$/)
    if (ulMatch) {
      flushParagraph()
      if (listTag && listTag !== 'ul') flushList()
      listTag = 'ul'
      listItems.push(`<li>${formatInline(ulMatch[1]!)}</li>`)
      continue
    }
    const olMatch = trimmed.match(/^\d+\.\s+(.+)$/)
    if (olMatch) {
      flushParagraph()
      if (listTag && listTag !== 'ol') flushList()
      listTag = 'ol'
      listItems.push(`<li>${formatInline(olMatch[1]!)}</li>`)
      continue
    }
    flushList()
    paragraph.push(trimmed)
  }

  flushParagraph()
  flushList()
  return blocks.join('')
}
