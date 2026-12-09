import { expect, test as base } from '@playwright/test'
import { prepareAudioGraph } from './helpers/graphAudio'

const test = base.extend({
  browser: async ({ playwright }, use) => {
    const browser = await playwright.webkit.launch()
    await use(browser)
    await browser.close()
  },
})
test.use({ trace: 'off' })
test.beforeEach(async ({ page }) => { await prepareAudioGraph(page) })

test('WebKit 首次缩放、拖动及页面重新获得焦点后都有音频信号', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  // Preloading only uses an offline decoder, not a live output session.
  expect(await page.evaluate(() => window.graphAudioDiagnostics)).toBeUndefined()
  await page.getByRole('button', { name: '放大视图', exact: true }).click()
  const signal = () => page.evaluate(() => ({
    state: window.graphAudioDiagnostics.context.state,
    peak: window.graphAudioDiagnostics.peak,
    starts: window.graphAudioDiagnostics.starts,
  }))
  await expect.poll(async () => (await signal()).peak).toBeGreaterThan(0.005)
  await expect(page.getByText('点击开启音效')).toHaveCount(0)
  await page.evaluate(() => {
    const previous = window.graphAudioDiagnostics.context
    window.dispatchEvent(new Event('blur'))
    Object.assign(window, { previousGraphAudioContext: previous })
  })
  await page.mouse.move(300, 500)
  await page.mouse.down()
  await page.mouse.move(350, 530, { steps: 5 })
  await expect.poll(async () => (await signal()).peak).toBeGreaterThan(0.005)
  expect(await page.evaluate(() => window.graphAudioDiagnostics.context !==
    (window as unknown as { previousGraphAudioContext: AudioContext }).previousGraphAudioContext)).toBe(true)
  await page.mouse.up()
  const starts = (await signal()).starts
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await signal()).starts).toBeGreaterThan(starts)
  await expect.poll(async () => (await signal()).state).toBe('running')
})
