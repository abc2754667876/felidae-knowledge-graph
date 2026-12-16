import { test, expect, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const species = (displayName: string, scientificName: string, id = displayName) =>
  ({ id, rank: 'species', displayName, scientificName, children: [] })
const taxon = (rank: string, displayName: string, ...children: unknown[]) =>
  ({ id: displayName, displayName, rank, children })
const taxonomy = [taxon('family', '猫科',
  taxon('subfamily', '豹亚科', taxon('genus', '豹属',
    species('虎', 'Panthera tigris'), species('雪豹', 'Panthera uncia', 'mdd:1006024'))),
  taxon('subfamily', '猫亚科', taxon('genus', '猎豹属', species('猎豹', 'Acinonyx jubatus'))))]
const texture = fileURLToPath(new URL('./fixtures/earth-4k.jpg', import.meta.url))
const pick = (page: Page, name: string) => page.getByLabel(name + '，物种', { exact: true }).locator('.node-dot').click({ button: 'right' })
const compare = (page: Page) => page.getByRole('button', { name: '物种对比', exact: true })

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', route => route.abort())
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: taxonomy } } }))
  await page.route('**/earth/**', route => route.fulfill({ path: texture, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route('**/images/**', route => route.fulfill({ path: texture, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route('**/api/v1/species/*/reported-status', route => route.fulfill({
    json: { data: { reportedStatus: { code: decodeURIComponent(route.request().url()).includes('虎') ? 'EN' : 'VU' } } },
  }))
  await page.route('**/api/v1/species/*/regions?**', route => {
    const url = new URL(route.request().url())
    const tiger = decodeURIComponent(url.pathname).includes('虎')
    const items = url.searchParams.get('page') === '1'
      ? [{ id: 'CN', displayName: '中国', kind: 'country', presenceQualifier: tiger ? 'uncertain' : 'reported' }]
      : [{ id: 'IN', displayName: '印度', kind: 'country', presenceQualifier: 'reported' }]
    return route.fulfill({ json: { data: { items, page: { total: 2 } } } })
  })
  await page.goto('/')
  await expect(page.locator('.graph-page')).toHaveAttribute('aria-busy', 'false', { timeout: 10000 })
})

test('多选入口互换展开状态，移出复原，键盘聚焦也可展开', async ({ page }) => {
  const path = page.getByRole('button', { name: '关系路径探索' })
  const button = compare(page)
  await pick(page, '虎')
  await expect(button).toHaveCount(0)
  await pick(page, '雪豹')
  await expect(button).toHaveCSS('width', '42px')
  await expect(button).toHaveCSS('height', '42px')
  await expect(button.locator('.graph-control-icon')).toHaveCSS('mask-image', /svg/)
  await expect(button.locator('.action-label')).toHaveCSS('opacity', '0')
  await expect(button).toHaveCSS('transition-property', /flex-grow/)
  await button.hover()
  await expect(path).toHaveCSS('width', '42px')
  await expect(button.locator('.action-label')).toHaveCSS('opacity', '1')
  await expect(path.locator('.action-label')).toHaveCSS('opacity', '0')
  await page.mouse.move(20, 20)
  await expect(button).toHaveCSS('width', '42px')
  await expect(path.locator('.action-label')).toHaveCSS('opacity', '1')
  await path.focus()
  await page.keyboard.press('Tab')
  await expect(button).toBeFocused()
  await expect(path).toHaveCSS('width', '42px')
})

test('混选只比较物种，按选择顺序显示分类、保护状态与分布地区', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 320, height: 680 })
  await page.getByLabel('豹属，属', { exact: true }).press('Shift+Enter')
  await pick(page, '虎')
  await expect(compare(page)).toBeDisabled()
  await pick(page, '雪豹')
  await pick(page, '猎豹')
  await expect(compare(page).locator('.path-count')).toHaveText('3')
  await compare(page).click()
  const panel = page.getByRole('region', { name: '物种对比' })
  const surface = (await page.locator('.graph-surface').boundingBox())!
  const overlay = (await panel.boundingBox())!
  expect(surface.width).toBe(320)
  expect(surface.height).toBe(680)
  expect(overlay.y).toBeGreaterThan(surface.y)
  expect(overlay.y + overlay.height).toBeLessThanOrEqual(surface.y + surface.height)
  await expect(panel.getByRole('columnheader')).toHaveText(['对比维度', '虎', '雪豹', '猎豹'])
  await expect(panel.locator('header')).toHaveText('物种对比')
  await expect(panel).toContainText('Panthera uncia')
  await expect(panel).toContainText('猫科›猫亚科›猎豹属›猎豹')
  await expect(panel.getByRole('rowheader')).toHaveText(['照片', '学名', '所属属', '所属亚科', '保护状态', '分类路径', '分布地区'])
  await expect(panel).toContainText('EN 濒危')
  await expect(panel).toContainText('中国（不确定）')
  await expect(panel.locator('.region-chip').filter({ hasText: '印度' })).toHaveCount(3)
  await expect(panel.locator('footer, .shared')).toHaveCount(0)
  await expect(page.locator('.node-picked')).toHaveCount(3)
  await panel.locator('.table-scroll').evaluate(el => { el.scrollLeft = el.scrollWidth })
  await expect(panel.getByRole('columnheader', { name: '猎豹' })).toBeInViewport()
  await expect(panel.getByRole('columnheader', { name: '对比维度' })).toBeInViewport()
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.node-picked')).toHaveCount(0)
})

test('照片和报告分布地球可单独退出，对比面板保留', async ({ page }) => {
  await pick(page, '虎')
  await pick(page, '雪豹')
  await compare(page).click()
  const panel = page.locator('.comparison-panel')
  await expect(panel.getByRole('row', { name: /所属属/ }).getByRole('cell')).toHaveText(['豹属', '豹属'])
  await panel.getByRole('button', { name: '查看大图' }).click()
  await expect(page.getByRole('dialog', { name: '雪豹大图预览' })).toBeVisible()
  await page.keyboard.press('Escape')
  await panel.getByRole('button', { name: '在地球上对比报告分布' }).click()
  const globe = page.getByRole('dialog', { name: '物种对比的分布地球' })
  await expect(globe.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  await expect(globe.locator('.comparison-legend span')).toHaveText(['虎', '雪豹', '共同分布'])
  await globe.locator('canvas').hover()
  await expect(globe.getByRole('tooltip')).toHaveText('印度 虎、雪豹')
  await page.keyboard.press('Escape')
  await expect(globe).toHaveCount(0)
  await panel.getByRole('button', { name: '退出物种对比' }).click()
  await expect(panel).toHaveCount(0)
})

test('保护状态缺失时仍可独立重试分布，打开搜索退出对比', async ({ page }) => {
  await page.route('**/api/v1/species/*/reported-status', route => route.fulfill({ json: { data: { reportedStatus: null } } }))
  await page.route('**/api/v1/species/*/regions?**', route => route.fulfill({ status: 503 }), { times: 1 })
  await pick(page, '虎')
  await pick(page, '猎豹')
  await compare(page).click()
  const panel = page.locator('.comparison-panel')
  await expect(panel.getByRole('row', { name: /保护状态/ }).getByRole('cell')).toHaveText(['暂无记录', '暂无记录'])
  const globeButton = panel.getByRole('button', { name: '在地球上对比报告分布' })
  await expect(globeButton).toHaveCount(0)
  await panel.getByRole('button', { name: '重试分布' }).click()
  await expect(globeButton).toBeVisible()
  await page.keyboard.press('Control+k')
  await expect(panel).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: '全局搜索' })).toBeVisible()
})
