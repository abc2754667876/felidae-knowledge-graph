export const BGM_URL = 'https://felidae.oss-cn-beijing.aliyuncs.com/sounds/bgm1.mp3'
const CACHE_NAME = 'felidae-bgm-v1'
const VOLUME = 0.16
const gestures = ['pointerdown', 'pointerup', 'click', 'keydown'] as const

// Separate sources, gains and lifecycle from GraphCanvas's short interaction sounds.
export function createBackgroundMusic() {
  const controller = new AbortController()
  let buffer: AudioBuffer | undefined
  let context: AudioContext | undefined
  let disposed = false
  let started = false
  let nextStart = 0
  let round = 0
  let timer: ReturnType<typeof setInterval> | undefined
  const voices = new Map<AudioBufferSourceNode, GainNode>()

  function schedule() {
    if (!context || !buffer || disposed || context.state !== 'running') return
    // Schedule against the audio clock, ahead of the JS timer, for gapless overlap.
    while (nextStart < context.currentTime + buffer.duration) {
      const start = Math.max(nextStart, context.currentTime)
      const end = start + buffer.duration
      const source = context.createBufferSource()
      const gain = context.createGain()
      source.buffer = buffer
      gain.gain.setValueAtTime(0, start)
      gain.gain.linearRampToValueAtTime(VOLUME, start + (round++ === 0 ? 5 : 10))
      gain.gain.setValueAtTime(VOLUME, end - 10)
      gain.gain.linearRampToValueAtTime(0, end)
      source.connect(gain)
      gain.connect(context.destination)
      voices.set(source, gain)
      source.onended = () => {
        source.disconnect()
        gain.disconnect()
        voices.delete(source)
      }
      source.start(start)
      nextStart = end - 10
    }
  }

  function play() {
    if (!buffer || !context || context.state !== 'running' || started || document.hidden || disposed) return
    started = true
    nextStart = context.currentTime
    schedule()
    timer = setInterval(schedule, 1000)
  }

  function unlock(event: Event) {
    if (!event.isTrusted || document.hidden || disposed) return
    try {
      context ??= new AudioContext({ latencyHint: 'playback' })
      // Unlock synchronously in the gesture, including Safari when decoding is pending.
      const source = context.createBufferSource()
      source.buffer = context.createBuffer(1, 1, context.sampleRate)
      source.connect(context.destination)
      source.onended = () => source.disconnect()
      source.start()
      void context.resume().then(play).catch(() => {})
    } catch { /* Music is optional when Web Audio is unavailable. */ }
  }

  function visibilityChanged() {
    if (!context) return
    if (document.hidden) void context.suspend().catch(() => {})
    else void context.resume().then(() => { play(); schedule() }).catch(() => {})
  }

  async function preload() {
    let cache: Cache | undefined
    try { cache = await caches.open(CACHE_NAME) } catch { /* Private mode/quota: use the network. */ }
    const decoder = new OfflineAudioContext(1, 1, 48000)
    async function decode(response: Response) {
      if (!response.ok) throw new Error(`背景音乐加载失败：${response.status}`)
      const decoded = await decoder.decodeAudioData(await response.arrayBuffer())
      if (decoded.duration <= 20) throw new Error('背景音乐必须长于 20 秒以支持 10 秒交叉淡化')
      return decoded
    }
    let cached: Response | undefined
    try { cached = await cache?.match(BGM_URL) } catch { /* Cache may be unavailable. */ }
    if (cached) {
      try { buffer = await decode(cached) } catch {
        await cache?.delete(BGM_URL).catch(() => {})
      }
    }
    if (!buffer && !disposed) {
      let response: Response
      try {
        response = await fetch(BGM_URL, { signal: controller.signal })
      } catch (error) {
        if (controller.signal.aborted) throw error
        // OSS currently has no CORS headers; the fixed same-origin endpoint
        // retrieves exactly the same file without requiring bucket configuration.
        response = await fetch('/api/v1/audio/bgm', { signal: controller.signal })
      }
      const copy = response.clone()
      buffer = await decode(response)
      await cache?.put(BGM_URL, copy).catch(() => {})
    }
    if (!disposed) play()
  }

  for (const gesture of gestures) document.addEventListener(gesture, unlock, true)
  document.addEventListener('visibilitychange', visibilityChanged)
  return {
    preload,
    dispose() {
      disposed = true
      controller.abort()
      clearInterval(timer)
      for (const gesture of gestures) document.removeEventListener(gesture, unlock, true)
      document.removeEventListener('visibilitychange', visibilityChanged)
      for (const [source, gain] of voices) {
        source.onended = null
        source.stop()
        source.disconnect()
        gain.disconnect()
      }
      voices.clear()
      void context?.close().catch(() => {})
      buffer = undefined
    },
  }
}
