import { test, expect, type Page } from '@playwright/test'

async function finishStartupTransition(page: Page) {
  const loader = page.locator('.startup-loader')
  await expect(loader).toHaveClass(/startup-leave-active/)
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true')
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: '全局搜索' })).toHaveCount(0)
  await page.clock.runFor(700)
  await expect(loader).toHaveCount(0)
  await expect(page.locator('main')).not.toHaveAttribute('inert')
}

test.beforeEach(async ({ page }) => {
  await page.route('**/earth/*_marble.jpg', route => route.abort())
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
  await page.route('**/api/v1/audio/bgm', route => route.abort())
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
})

test('空数据立即返回时，开场仍完整展示至少 1.5 秒', async ({ page }) => {
  await page.route('**/api/v1/taxonomy', (route) => route.fulfill({ json: { data: { items: [] } } }))
  const response = page.waitForResponse('**/api/v1/taxonomy')
  await page.goto('/')
  await response
  const loader = page.getByRole('status')
  await expect(loader).toBeVisible()
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await expect(page.locator('.startup-logo-mask').first()).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  const mask = await page.locator('.startup-logo-face').evaluate((el) => getComputedStyle(el).maskImage)
  expect(mask).toContain('logo.svg')
  await page.clock.runFor(1499)
  await expect(loader).not.toHaveClass(/leave-active/)
  await page.clock.runFor(1)
  await finishStartupTransition(page)
  await expect(loader).toHaveCount(0)
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false')
})

test('慢请求超过 1.5 秒后继续展示，失败后退出且后台重试不重复遮挡', async ({ page }) => {
  let release!: () => void
  const pending = new Promise<void>((resolve) => { release = resolve })
  let requests = 0
  await page.route('**/api/v1/taxonomy', async (route) => {
    requests++
    if (requests === 1) await pending
    await route.fulfill({ status: 503, json: {} })
  })
  await page.goto('/')
  await expect.poll(() => requests).toBe(1)
  await page.clock.runFor(2000)
  await expect(page.getByRole('status')).toBeVisible()
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  release()
  await finishStartupTransition(page)
  await expect(page.getByRole('status')).toHaveCount(0)
  await page.clock.runFor(2000)
  await expect.poll(() => requests).toBe(2)
  await expect(page.getByRole('status')).toHaveCount(0)
})


test('其他资源超时则在 5 秒显示图谱，音乐继续后台加载', async ({ page }) => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/sounds/bgm1.mp3', async route => { await pending; await route.abort() })
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [] } } }))
  await page.goto('/')
  await page.clock.runFor(4999)
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  await page.clock.runFor(1)
  await finishStartupTransition(page)
  await expect(page.getByRole('status')).toHaveCount(0)
  release()
})

test('API 超过 5 秒时持续等待，返回后过渡进入且不再等待音乐', async ({ page }) => {
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v1/taxonomy', async route => {
    await pending
    await route.fulfill({ json: { data: { items: [] } } })
  })
  await page.goto('/')
  await page.clock.runFor(13000)
  await expect(page.locator('main')).toHaveAttribute('inert', '')
  release()
  await finishStartupTransition(page)
  await expect(page.getByRole('status')).toHaveCount(0)
})

test('减少动态效果时直接进入页面', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [] } } }))
  await page.goto('/')
  await page.clock.runFor(1600)
  await expect(page.locator('main')).not.toHaveClass(/startup-pending/)
  await page.clock.runFor(50)
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  await expect(page.locator('main')).not.toHaveAttribute('inert')
  await expect(page.locator('main')).toHaveCSS('opacity', '1')
})
