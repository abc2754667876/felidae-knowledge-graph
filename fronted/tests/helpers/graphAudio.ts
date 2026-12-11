import type { Page } from '@playwright/test'

declare global {
  interface Window {
    graphAudioDiagnostics: { context: AudioContext; peak: number; starts: number; volume: number; loopDurations: number[] }
  }
}

export async function prepareAudioGraph(page: Page) {
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
  await page.route('**/api/v1/audio/bgm', route => route.abort())
  await page.route('**/api/v1/taxonomy', (route) => route.fulfill({ json: { data: { items: [{
    id: 'family:felidae', rank: 'family', displayName: '猫科',
    scientificName: 'Felidae', nameEn: null, nameZh: '猫科', children: [],
  }] } } }))
  await page.addInitScript(() => {
    const NativeAudioContext = window.AudioContext
    window.AudioContext = class extends NativeAudioContext {
      constructor(...args: ConstructorParameters<typeof AudioContext>) {
        super(...args)
        window.graphAudioDiagnostics = { context: this, peak: 0, starts: 0, volume: 0, loopDurations: [] }
      }
      createGain() {
        const gain = super.createGain()
        const diagnostics = window.graphAudioDiagnostics
        const analyser = this.createAnalyser()
        gain.connect(analyser)
        const samples = new Float32Array(analyser.fftSize)
        // Measure real samples after the volume node, not merely start() calls.
        window.setInterval(() => {
          analyser.getFloatTimeDomainData(samples)
          for (const value of samples) {
            diagnostics.peak = Math.max(diagnostics.peak, Math.abs(value))
          }
          diagnostics.volume = gain.gain.value
        }, 10)
        return gain
      }
      createBufferSource() {
        const source = super.createBufferSource()
        const diagnostics = window.graphAudioDiagnostics
        const start = source.start.bind(source)
        source.start = (...args: Parameters<typeof source.start>) => {
          if (source.buffer!.length > 1) diagnostics.starts++
          if (source.loop) diagnostics.loopDurations.push(source.buffer!.duration)
          start(...args)
        }
        return source
      }
    }
  })
}
