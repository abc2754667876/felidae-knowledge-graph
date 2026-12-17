import { expect, test, type Page } from '@playwright/test'
import { prepareAudioGraph } from './helpers/graphAudio'

test.use({ storageState: { cookies: [], origins: [] } })

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [] } } }))
  await page.route('**/earth/*_marble.jpg', route => route.abort())
  await page.route('**/api/v1/audio/bgm', route => route.abort())
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
})

const guide = (page: Page) => page.getByRole('dialog', { name: '探索引导' })

async function expectCompleted(page: Page) {
  await expect(guide(page)).toHaveCount(0)
  await expect(page.locator('.graph-surface')).toBeFocused()
  await page.reload()
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  await expect(guide(page)).toHaveCount(0)
  await page.getByRole('button', { name: '全局搜索' }).click()
  await expect(page.getByRole('dialog', { name: '全局搜索' })).toBeVisible()
}

test('加载结束后按顺序展示五步引导，支持返回，开始探索后不再显示', async ({ page }) => {
  await page.goto('/')
  const dialog = guide(page)
  await expect(page.locator('.startup-loader')).toBeVisible()
  await expect(dialog).toHaveCount(0)
  await expect(dialog).toBeVisible()
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  await expect(dialog.locator('header .graph-control-icon')).toHaveCSS('mask-image', /^url\(/)
  await page.keyboard.press('Control+k')
  await expect(page.getByRole('dialog', { name: '全局搜索' })).toHaveCount(0)

  const previous = dialog.getByRole('button', { name: '上一步' })
  const next = dialog.getByRole('button', { name: '下一步' })
  await expect(previous).toBeDisabled()
  await next.click()
  await previous.click()
  const steps = [
    ['长按鼠标左键并拖动', '移动知识图谱'],
    ['右键拖动或 Shift + 左键拖动', '旋转知识图谱'],
    ['滚动鼠标滚轮', '缩放知识图谱'],
    ['鼠标左键点击节点', '查看节点信息'],
    ['鼠标右键点击节点', '选中节点'],
  ] as const
  for (const [index, [title, description]] of steps.entries()) {
    await expect(dialog.getByRole('heading', { name: title })).toBeVisible()
    await expect(dialog.getByText(description, { exact: true })).toBeVisible()
    await expect(dialog.locator('.instruction .graph-control-icon')).toHaveCSS('mask-image', /^url\(/)
    if (index < steps.length - 1) await next.click()
  }
  await dialog.getByRole('button', { name: '开始探索' }).click()
  await expectCompleted(page)
})

test('引导按钮每次点击播放一次音效，禁用的上一步保持静音', async ({ page }) => {
  await prepareAudioGraph(page)
  await page.goto('/')
  const dialog = guide(page)
  const starts = () => page.evaluate(() => window.graphAudioDiagnostics?.starts ?? 0)
  await dialog.getByRole('button', { name: '上一步' }).click({ force: true })
  expect(await starts()).toBe(0)
  const actions = ['下一步', '上一步', '下一步', '下一步', '下一步', '下一步', '开始探索']
  for (const [index, name] of actions.entries()) {
    await dialog.getByRole('button', { name }).click()
    await expect.poll(starts).toBe(index + 1)
  }
  await expect.poll(() => page.evaluate(() => window.graphAudioDiagnostics.peak)).toBeGreaterThan(0)
})

test('图标、进度和按钮随图谱主题切换黑白配色', async ({ page }) => {
  await page.goto('/')
  const dialog = guide(page)
  await expect(dialog).toBeVisible()
  const white = 'rgb(255, 255, 255)'
  const black = 'rgb(0, 0, 0)'
  const previous = dialog.getByRole('button', { name: '上一步' })
  const next = dialog.getByRole('button', { name: '下一步' })
  // The theme switch is behind the modal, so apply the theme directly.
  for (const [theme, accent, text] of [['dark', white, black], ['light', black, white]] as const) {
    await page.locator('main').evaluate((el, theme) => { el.dataset.theme = theme }, theme)
    await expect(dialog.locator('.instruction .graph-control-icon')).toHaveCSS('background-color', accent)
    await expect(dialog.locator('.progress .current')).toHaveCSS('background-color', accent)
    await expect(previous).toHaveCSS('border-top-color', accent)
    await expect(previous).toHaveCSS('color', accent)
    await next.hover()
    await expect(next).toHaveCSS('background-color', accent)
    await expect(next).toHaveCSS('color', text)
    await expect(next).toHaveCSS('outline-color', text)
  }
})

test('中途刷新仍显示引导，点击右上角关闭后不再显示', async ({ page }) => {
  await prepareAudioGraph(page)
  await page.goto('/')
  await guide(page).getByRole('button', { name: '下一步' }).click()
  await page.reload()
  await guide(page).getByRole('button', { name: '关闭探索引导' }).click()
  await expect.poll(() => page.evaluate(() => window.graphAudioDiagnostics?.starts)).toBe(1)
  await expectCompleted(page)
})

test('浏览器禁止本地存储时仍可用 Escape 关闭引导并操作图谱', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Blocked', 'SecurityError') } })
  })
  await page.goto('/')
  await expect(guide(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(guide(page)).toHaveCount(0)
  await expect(page.locator('.graph-surface')).toBeFocused()
})
