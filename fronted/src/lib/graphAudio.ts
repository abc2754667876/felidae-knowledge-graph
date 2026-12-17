import { graphSwitch } from '../config/graphSwitch'
import snowLeopardSoundUrl from '../assets/sound_effects/zhe_shi_xue_bao.mp3'
import snowLeopardCloseSoundUrl from '../assets/sound_effects/xue_bao_bi_zui.mp3'
import zoomSoundUrl from '../assets/sound_effects/graph_zoom.ogg'
import moveSoundUrl from '../assets/sound_effects/graph_move.ogg'
import switchZoom from '../assets/sound_effects/graph_switch_zoom.mp3'
import switchMove from '../assets/sound_effects/graph_switch_move.mp3'
import modeToggleSoundUrl from '../assets/sound_effects/mode_toggle.wav'
import menuAppearSoundUrl from '../assets/sound_effects/menu_appear.ogg'
import menuDisappearSoundUrl from '../assets/sound_effects/menu_disappear.ogg'
import buttonClickSoundUrl from '../assets/sound_effects/button_click.ogg'
import linkClickSoundUrl from '../assets/sound_effects/link_click.ogg'
import nodeMouseEnterSoundUrl from '../assets/sound_effects/node_mouse_enter.ogg'

export function createGraphAudio() {
  type InteractionSound = 'zoom' | 'move'
  type SwitchSound = 'switchZoom' | 'switchMove'
  type SingleSound = SwitchSound | 'modeToggle' | 'menuAppear' | 'menuDisappear' | 'snowLeopard' | 'snowLeopardClose' | 'buttonClick' | 'linkClick' | 'nodeMouseEnter'
  type SoundKind = InteractionSound | SingleSound
  const soundUrls: Record<SoundKind, string> = {
    switchZoom, switchMove, zoom: zoomSoundUrl, move: moveSoundUrl, modeToggle: modeToggleSoundUrl,
    menuAppear: menuAppearSoundUrl, menuDisappear: menuDisappearSoundUrl,
    snowLeopard: snowLeopardSoundUrl, snowLeopardClose: snowLeopardCloseSoundUrl,
    buttonClick: buttonClickSoundUrl, linkClick: linkClickSoundUrl, nodeMouseEnter: nodeMouseEnterSoundUrl,
  }
  // 音效音量：0 为静音，1 为原始音量。
  const soundVolume: Record<SoundKind, number> = {
    switchZoom: graphSwitch.zoomVolume, switchMove: graphSwitch.moveVolume,
    zoom: 0.16, move: 0.12, modeToggle: 0.16, menuAppear: 0.16,
    menuDisappear: 0.16, snowLeopard: 0.16, snowLeopardClose: 0.16,
    buttonClick: 0.16, linkClick: 0.16, nodeMouseEnter: 0.16,
  }
  // 每次重复的周期，单位为秒；短音效会补静音到该长度。
  const soundRepeatInterval: Record<InteractionSound, number> = { zoom: 0.1, move: 0.08 }
  const sounds: Partial<Record<SoundKind, Promise<AudioBuffer>>> = {}
  let linkClickBuffer: AudioBuffer | undefined
  let decodingContext: OfflineAudioContext | undefined
  let audioContext: AudioContext | undefined
  let audioUnlocked = false
  let soundSource: AudioBufferSourceNode | undefined
  let soundGain: GainNode | undefined
  let soundGeneration = 0
  let activeSound: InteractionSound | undefined
  let soundTimer: ReturnType<typeof setTimeout> | undefined


  function stopInteractionSound() {
    clearTimeout(soundTimer)
    soundTimer = undefined
    soundGeneration++
    soundSource?.stop()
    soundSource?.disconnect()
    soundSource = undefined
    soundGain?.disconnect()
    soundGain = undefined
    activeSound = undefined
  }
  function loadSound(kind: SoundKind) {
    // Preloading must not open Safari's speaker session before a user gesture.
    const context = decodingContext ??= new OfflineAudioContext(1, 1, 48000)
    return sounds[kind] ??= fetch(soundUrls[kind])
      .then((response) => {
        if (!response.ok) throw new Error(`音效加载失败：${response.status}`)
        return response.arrayBuffer()
      })
      .then((data) => context.decodeAudioData(data))
      .then((buffer) => {
        if (kind !== 'zoom' && kind !== 'move') return buffer
        // loopEnd cannot extend an audio file: pad the buffer for longer periods.
        const loop = context.createBuffer(buffer.numberOfChannels,
          Math.max(1, Math.round(soundRepeatInterval[kind] * buffer.sampleRate)), buffer.sampleRate)
        const end = Math.min(loop.length, Math.ceil(soundLoopEnd(buffer) * buffer.sampleRate))
        for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
          loop.copyToChannel(buffer.getChannelData(channel).subarray(0, end), channel)
        }
        return loop
      }).then(buffer => {
        if (kind === 'linkClick') linkClickBuffer = buffer
        return buffer
      }).catch((error: unknown) => {
        delete sounds[kind]
        throw error
      })
  }
  function getAudioContext() {
    return audioContext ??= new AudioContext({ latencyHint: 'interactive' })
  }
  function closeAudioOutput() {
    const context = audioContext
    audioContext = undefined
    audioUnlocked = false
    void context?.close().catch(() => {})
  }
  function unlockInteractionAudio(event?: Event) {
    if (event && !event.isTrusted) return
    try {
      const context = getAudioContext()
      // Safari needs a source started synchronously inside the trusted gesture;
      // a running context or a resolved resume() alone does not prove output works.
      if (!audioUnlocked) {
        const source = context.createBufferSource()
        source.buffer = context.createBuffer(1, 1, context.sampleRate)
        source.connect(context.destination)
        source.onended = () => source.disconnect()
        source.start()
        audioUnlocked = true
      }
      // Retry even when Safari reports running, and never reuse a pending resume.
      void context.resume().catch(() => {
        if (context === audioContext) audioUnlocked = false
      })
    } catch {
      audioUnlocked = false
    }
  }
  function soundLoopEnd(buffer: AudioBuffer) {
    // Keep the audible tail but skip the near-silent padding between repetitions.
    const samples = buffer.getChannelData(0)
    let peak = 0
    for (const sample of samples) peak = Math.max(peak, Math.abs(sample))
    if (!peak) return buffer.duration
    let end = samples.length - 1
    while (end > 0 && Math.abs(samples[end]!) < peak * 0.01) end--
    return Math.min(buffer.duration, (end + 1) / buffer.sampleRate + 0.003)
  }
  function playInteractionSound(kind: InteractionSound) {
    if (document.hidden) return
    if (activeSound !== kind) {
      stopInteractionSound()
      activeSound = kind
      const generation = soundGeneration
      // Audio restrictions or an unavailable device must not interrupt the graph.
      try {
        const buffer = loadSound(kind)
        const context = getAudioContext()
        void Promise.all([buffer, context.resume()]).then(([buffer]) => {
          if (generation !== soundGeneration || context !== audioContext || document.hidden) return
          const source = context.createBufferSource()
          source.buffer = buffer
          source.loop = true
          source.loopEnd = buffer.duration
          const gain = context.createGain()
          gain.gain.value = soundVolume[kind]
          source.connect(gain)
          gain.connect(context.destination)
          source.start()
          soundSource = source
          soundGain = gain
        }).catch(() => {
          if (generation === soundGeneration) stopInteractionSound()
        })
      } catch {
        // Web Audio may be unavailable in the current browser.
      }
    }
    // Wheel, pointer and key events have no shared end event. Stay audible while
    // input (or the smooth camera animation) continues, then stop when it is idle.
    clearTimeout(soundTimer)
    soundTimer = setTimeout(stopInteractionSound, 160)
  }

  async function playSingleSound(kind: SingleSound, signal?: AbortSignal) {
    try {
      const context = getAudioContext()
      const [buffer] = await Promise.all([loadSound(kind), context.resume()])
      if (context !== audioContext || document.hidden || signal?.aborted) return
      const source = context.createBufferSource()
      source.buffer = buffer
      const gain = context.createGain()
      gain.gain.value = soundVolume[kind]
      source.connect(gain)
      gain.connect(context.destination)
      const fadeOut = () => {
        const now = context.currentTime
        const end = now + graphSwitch.fadeOutMs / 1000 // Web Audio 的时间单位是秒。
        gain.gain.setValueAtTime(gain.gain.value, now)
        gain.gain.linearRampToValueAtTime(0, end)
        source.stop(end)
      }
      signal?.addEventListener('abort', fadeOut, { once: true })
      source.onended = () => {
        signal?.removeEventListener('abort', fadeOut)
        source.disconnect()
        gain.disconnect()
      }
      source.start()
    } catch {
      // 音效加载或播放失败不影响界面操作。
    }
  }
  let switchSound: AbortController | undefined
  function playSwitchSound(kind?: SwitchSound) {
    // The move clip swells gradually under the first zoom. Fade both at the
    // next cut instead of letting the long movement tail play over arrival.
    if (kind !== 'switchMove') {
      switchSound?.abort()
      switchSound = undefined
    }
    if (kind) {
      switchSound ??= new AbortController()
      void playSingleSound(kind, switchSound.signal)
    }
  }
  function playLinkClickSound() {
    try {
      // A foreground tab opened by the link blurs this page and closes the
      // interaction output. Let this short click finish on its own output.
      const context = new AudioContext({ latencyHint: 'interactive' })
      let closed = false
      const close = () => {
        if (closed) return
        closed = true; clearTimeout(timer)
        void context.close().catch(() => {})
      }
      const timer = setTimeout(close, 5000)
      const play = (buffer: AudioBuffer) => {
        if (closed) return
        const source = context.createBufferSource(), gain = context.createGain()
        source.buffer = buffer; gain.gain.value = soundVolume.linkClick
        source.connect(gain); gain.connect(context.destination)
        source.onended = () => { source.disconnect(); gain.disconnect(); close() }
        source.start()
      }
      if (linkClickBuffer) {
        play(linkClickBuffer) // Start inside the gesture, before opening the tab.
        void context.resume().catch(close)
      } else {
        const prime = context.createBufferSource()
        prime.buffer = context.createBuffer(1, 1, context.sampleRate)
        prime.connect(context.destination); prime.onended = () => prime.disconnect(); prime.start()
        void Promise.all([loadSound('linkClick'), context.resume()]).then(([buffer]) => play(buffer)).catch(close)
      }
    } catch { /* Optional audio must not interfere with link navigation. */ }
  }
  return {
    preloadSounds: () => Promise.allSettled((Object.keys(soundUrls) as SoundKind[]).map(async kind => loadSound(kind))),
    loadSound, playSwitchSound, unlockInteractionAudio, closeAudioOutput,
    playButtonClickSound: () => playSingleSound('buttonClick'),
    playLinkClickSound,
    playNodeMouseEnterSound() {
      // 悬停无法解锁浏览器音频；跳过未解锁的事件，避免延迟到点击时播放。
      if (!audioUnlocked || audioContext?.state !== 'running') return
      return playSingleSound('nodeMouseEnter')
    },
    playSnowLeopardSound: (open: boolean) => playSingleSound(open ? 'snowLeopard' : 'snowLeopardClose'),
    playModeToggleSound: () => playSingleSound('modeToggle'),
    playSidebarSound: (open: boolean) => playSingleSound(open ? 'menuAppear' : 'menuDisappear'),
    playInteractionSound, stopInteractionSound,
    stopMove() {
      if (activeSound === 'move') stopInteractionSound()
    },
  }
}
