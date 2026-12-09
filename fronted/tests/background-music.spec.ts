import { test, expect } from '@playwright/test'

const url = 'https://felidae.oss-cn-beijing.aliyuncs.com/sounds/bgm1.mp3'
// A real 24-second PCM fixture: exercises decoding and Cache Storage without OSS.
function music() {
  const rate = 8000, samples = rate * 24
  const data = Buffer.alloc(44 + samples * 2)
  data.write('RIFF'); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8)
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22)
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate * 2, 28)
  data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36)
  data.writeUInt32LE(samples * 2, 40)
  for (let i = 0; i < samples; i++) data.writeInt16LE(Math.round(Math.sin(i * 0.1) * 6000), 44 + i * 2)
  return data
}

test('API 返回前不加载图谱组件或音乐，缓存后刷新不再下载', async ({ page }) => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  let requests = 0
  const resources: string[] = []
  page.on('request', request => {
    if (request.url().includes('GraphCanvas.vue') || request.url() === url) resources.push(request.url())
  })
  await page.route('**/api/v1/taxonomy', async route => {
    await pending
    await route.fulfill({ json: { data: { items: [] } } })
  })
  await page.route(url, route => { requests++; return route.fulfill({ body: music(), contentType: 'audio/wav' }) })
  await page.goto('/')
  await expect(page.getByRole('status')).toBeVisible()
  expect(resources).toEqual([])
  release()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(requests).toBe(1)
  expect(await page.evaluate(async url => !!await (await caches.open('felidae-bgm-v1')).match(url), url)).toBe(true)
  await page.reload()
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(requests).toBe(1)
})

test('首轮 5 秒淡入，后续每轮提前 10 秒交叉淡化，交互不会停止 BGM', async ({ page }) => {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [] } } }))
  await page.route(url, route => route.fulfill({ body: music(), contentType: 'audio/wav' }))
  await page.addInitScript(() => {
    const Native = window.AudioContext
    const records: { starts: number[]; stops: number; ramps: number[][] } = { starts: [], stops: 0, ramps: [] }
    Object.assign(window, { bgmRecords: records })
    window.AudioContext = class extends Native {
      isBgm: boolean
      constructor(options?: AudioContextOptions) { super(options); this.isBgm = options?.latencyHint === 'playback' }
      createBufferSource() {
        const source = super.createBufferSource()
        if (this.isBgm) {
          const start = source.start.bind(source), stop = source.stop.bind(source)
          source.start = (when = 0) => { if ((source.buffer?.duration ?? 0) > 20) records.starts.push(when); start(when) }
          source.stop = (when = 0) => { records.stops++; stop(when) }
        }
        return source
      }
      createGain() {
        const gain = super.createGain()
        if (this.isBgm) {
          const ramps: number[] = []; records.ramps.push(ramps)
          const ramp = gain.gain.linearRampToValueAtTime.bind(gain.gain)
          gain.gain.linearRampToValueAtTime = (value, time) => { ramps.push(value, time); return ramp(value, time) }
        }
        return gain
      }
    }
  })
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  await page.mouse.click(300, 400)
  const records = () => page.evaluate(() => (window as unknown as { bgmRecords: { starts: number[]; stops: number; ramps: number[][] } }).bgmRecords)
  await expect.poll(async () => (await records()).starts.length).toBeGreaterThanOrEqual(2)
  const result = await records()
  expect(result.starts[1]! - result.starts[0]!).toBeCloseTo(14)
  expect(result.ramps[0]![1]! - result.starts[0]!).toBeCloseTo(5)
  expect(result.ramps[1]![1]! - result.starts[1]!).toBeCloseTo(10)
  expect(result.ramps[0]![3]! - result.starts[1]!).toBeCloseTo(10)
  await page.mouse.wheel(0, -100)
  await page.keyboard.press('+')
  await page.waitForTimeout(300)
  expect((await records()).stops).toBe(0)
  await expect.poll(async () => (await records()).starts.length, { timeout: 18000 }).toBeGreaterThanOrEqual(3)
  const later = await records()
  expect(later.starts[2]! - later.starts[1]!).toBeCloseTo(14)
  expect(later.ramps[2]![1]! - later.starts[2]!).toBeCloseTo(10)
})


test('OSS 跨域不可读时从固定代理加载并缓存', async ({ page }) => {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [] } } }))
  await page.route(url, route => route.abort())
  let requests = 0
  await page.route('**/api/v1/audio/bgm', route => {
    requests++
    return route.fulfill({ body: music(), contentType: 'audio/wav' })
  })
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  expect(requests).toBe(1)
  expect(await page.evaluate(async url => !!await (await caches.open('felidae-bgm-v1')).match(url), url)).toBe(true)
})
