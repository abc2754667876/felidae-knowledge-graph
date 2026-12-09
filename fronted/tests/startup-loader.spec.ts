import { test, expect } from '@playwright/test'

test.beforeEach(async ({ page }) => {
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
  await expect(page.locator('main')).not.toHaveAttribute('inert')
  await page.clock.runFor(400)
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
  await expect(page.locator('main')).not.toHaveAttribute('inert')
  await page.clock.runFor(400)
  await expect(page.getByRole('status')).toHaveCount(0)
  await page.clock.runFor(2000)
  await expect.poll(() => requests).toBe(2)
  await expect(page.getByRole('status')).toHaveCount(0)
})
