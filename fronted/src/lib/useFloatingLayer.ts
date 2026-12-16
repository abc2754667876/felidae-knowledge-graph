import { nextTick, onBeforeUnmount, onMounted, shallowRef, watch, type Ref } from 'vue'

// A non-modal manual popover stays above page content. When another modal opens,
// move the same DOM into it so the agent remains interactive, not inert behind it.
export function useFloatingLayer(element: Ref<HTMLElement | undefined>, isOpen: () => boolean) {
  const host = shallowRef<HTMLElement | string>('.graph-page')
  let observer: MutationObserver | undefined
  let order: HTMLDialogElement[] = []
  let revision = 0
  let disposed = false
  let pendingRaise = false
  async function sync(raise = false) {
    pendingRaise ||= raise
    const current = ++revision
    await nextTick()
    const node = element.value
    if (!node || disposed || current !== revision) return
    if (typeof node.showPopover !== 'function') {
      node.removeAttribute('popover')
      return
    }
    if (!isOpen()) {
      if (node.matches(':popover-open')) node.hidePopover()
    } else if (node.isConnected) {
      if (pendingRaise && node.matches(':popover-open')) node.hidePopover()
      if (!node.matches(':popover-open')) node.showPopover()
      pendingRaise = false
    }
  }
  function refresh(records: MutationRecord[] = []) {
    for (const record of records) {
      if (record.type === 'attributes' && record.target instanceof HTMLDialogElement && record.target.open) {
        order = order.filter(dialog => dialog !== record.target)
        order.push(record.target)
      }
    }
    order = order.filter(dialog => dialog.isConnected && dialog.open)
    for (const dialog of document.querySelectorAll<HTMLDialogElement>('dialog[open]')) {
      if (!order.includes(dialog)) order.push(dialog)
    }
    const next = order.at(-1) ?? '.graph-page'
    if (next !== host.value) { host.value = next; void sync(true) }
  }
  onMounted(() => {
    refresh()
    void sync()
    observer = new MutationObserver(records => {
      const changed = records.some(record => record.type === 'attributes' ? record.target instanceof HTMLDialogElement :
        [...record.addedNodes, ...record.removedNodes].some(node => node instanceof Element && (node instanceof HTMLDialogElement || node.querySelector('dialog'))))
      if (changed) refresh(records)
    })
    observer.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['open'] })
  })
  watch(isOpen, () => { if (isOpen()) refresh(); void sync() })
  onBeforeUnmount(() => {
    disposed = true
    observer?.disconnect()
    const node = element.value
    if (node && typeof node.hidePopover === 'function' && node.matches(':popover-open')) node.hidePopover()
  })
  return { host, sync }
}
