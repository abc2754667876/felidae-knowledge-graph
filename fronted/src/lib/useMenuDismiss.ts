import { watch, type Ref } from 'vue'

export function useMenuDismiss(root: Ref<HTMLElement | undefined>, open: Ref<boolean>) {
  watch(open, (visible, _, onCleanup) => {
    if (!visible) return
    function outside(event: Event) {
      if (!root.value?.contains(event.target as Node)) open.value = false
    }
    const controller = new AbortController()
    document.addEventListener('pointerdown', outside, { capture: true, signal: controller.signal })
    document.addEventListener('focusin', outside, { signal: controller.signal })
    onCleanup(() => controller.abort())
  })
}
