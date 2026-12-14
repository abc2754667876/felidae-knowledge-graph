import { expect, test, type Page } from '@playwright/test'

const species = ['虎', '雪豹'].map((displayName, i) => ({ displayName, id: 's' + i, rank: 'species', children: [] }))
const family = { id: 'family', rank: 'family', displayName: '猫科', children: [
  { id: 'genus', rank: 'genus', displayName: '豹属', children: species },
] }
const continent = { id: 'asia', kind: 'continent', displayName: '亚洲' }
const members = species.map((s, i) => ({
  ...s, regionsSummary: { continents: [continent] }, reportedStatus: i ? null : { code: 'EN' },
}))
const fact = { statementId: 'st', sourceRecordId: 'record', releaseId: 'release', sourceId: 'source',
  sourceVersion: '2.5', sourceName: 'MDD', predicate: 'scientificName', valueString: 'Panthera tigris' }
function list(items: unknown[]) {
  return { json: { data: { items, page: { total: items.length } } } }
}
const trigger = (page: Page) => page.getByRole('button', { name: /^切换图谱/ })
async function select(page: Page, name: string) {
  await trigger(page).click()
  await page.getByRole('menuitemradio', { name }).click()
}

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/**', route => route.abort())
  await page.route('**/api/v1/taxonomy', route => route.fulfill(list([family])))
  await page.route('**/taxa/family/species?*', route => route.fulfill(list(members)))
  await page.route('**/species/s0/regions?*', route => route.fulfill(list([
    { id: 'cn', displayName: '中国', kind: 'country', presenceQualifier: 'uncertain' },
    { ...continent, presenceQualifier: 'reported' },
  ])))
  await page.route('**/species/s0/evidence?*', route => route.fulfill(list([fact, fact])))
  await page.route('**/species/s1/evidence?*', route => route.fulfill(list([])))
  await page.goto('/')
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false')
})

test('五种图谱切换，区分地区、保护状态、共同关系和事实来源', async ({ page }) => {
  const button = trigger(page)
  await expect(button).toHaveAccessibleName('切换图谱，当前为分类图谱')
  await expect(button).toHaveText('')
  const icon = button.locator('.mode-icon')
  const initial = await icon.getAttribute('style')
  await button.click()
  await expect(page.getByRole('menu')).toHaveCSS('border-top-width', '0px')
  await expect(page.getByRole('menu')).toHaveCSS('backdrop-filter', /blur/)
  await expect(page.getByRole('menuitemradio')).toHaveText(['分类图谱', '地理图谱', '保护图谱', '关联图谱', '证据图谱'])
  await expect(page.getByRole('menuitemradio', { checked: true })).toHaveText('分类图谱')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(button).toHaveAccessibleName('切换图谱，当前为地理图谱')
  await expect(icon).not.toHaveAttribute('style', initial!)
  await expect(page.getByLabel('亚洲，大洲')).toHaveCount(1)
  await expect(page.locator('.graph-edge')).toHaveCount(2)
  await page.getByRole('combobox').selectOption('s0')
  await expect(page.getByLabel('中国，国家')).toHaveCount(1)
  await expect(page.locator('.edge-uncertain')).toHaveCount(1)
  await page.getByRole('combobox').selectOption('')
  await expect(page.locator('.graph-node.node-species')).toHaveCount(2)
  await select(page, '保护图谱')
  await expect(page.getByLabel('暂无记录，保护状态')).toHaveCount(1)
  await page.getByLabel('濒危 EN，保护状态').press('Enter')
  await expect(page.locator('.species-sidebar')).toHaveCount(0)
  await select(page, '关联图谱')
  await expect(page.locator('[data-relation=CHILD_OF]')).toHaveCount(2)
  await expect(page.locator('[data-relation=REPORTED_IN]')).toHaveCount(2)
  await select(page, '证据图谱')
  await expect(page.locator('.graph-edge')).toHaveCount(4)
  await expect(page.getByLabel('MDD，数据来源')).toHaveCount(1)
  await expect(page.getByLabel('2.5，发布版本')).toHaveCount(1)
  await page.locator('.graph-node.node-statement').press('Enter')
  await expect(page.locator('.mode-note')).toContainText('Panthera tigris')
  await page.getByRole('combobox').selectOption('s1')
  await expect(page.locator('.mode-note')).toHaveText('暂无公开证据')
  await select(page, '分类图谱')
  await expect(icon).toHaveAttribute('style', initial!)
  await expect(page.getByLabel('猫科，科', { exact: true })).toHaveCount(1)
  await expect(page.locator('.graph-edge')).toHaveCount(3)
})

test('窄屏下菜单可关闭，加载失败保留当前图谱并可重试', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 690 })
  const button = trigger(page)
  const box = await button.boundingBox()
  expect(box!.x + box!.width).toBeLessThan((await page.locator('.titlebar-brand').boundingBox())!.x)
  await button.click()
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  await button.click()
  await page.mouse.click(260, 140)
  await expect(button).toHaveAttribute('aria-expanded', 'false')
  await page.route('**/taxa/family/species?*', route => route.fulfill({ status: 503 }), { times: 1 })
  await select(page, '地理图谱')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'taxonomy')
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'geography')
})

test('切换取消尚未完成的请求，搜索可定位当前图谱以外的分类', async ({ page }) => {
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/taxa/family/species?include=regionsSummary*', async route => {
    await held
    await route.fulfill(list(members))
  })
  await select(page, '地理图谱')
  await expect(page.getByRole('status')).toContainText('正在加载地理图谱')
  await select(page, '保护图谱')
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'conservation')
  release()
  await page.route('**/api/v1/regions?*', route => route.fulfill(list([])))
  await page.route('**/api/v1/species?*', route => route.fulfill(list([])))
  await page.getByRole('button', { name: '全局搜索' }).click()
  await page.locator('dialog input').fill('豹属')
  await page.getByRole('option', { name: /豹属/ }).click()
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'taxonomy')
  await expect(page.locator('.graph-node.node-genus')).toHaveClass(/node-active/)
})
