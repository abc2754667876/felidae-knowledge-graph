import { expect, test, type Page } from '@playwright/test'

const species = ['虎', '雪豹'].map((displayName, i) => ({ displayName, id: 's' + i, rank: 'species', children: [] }))
const family = { id: 'family', rank: 'family', displayName: '猫科', children: [
  { id: 'genus', rank: 'genus', displayName: '豹属', children: species },
] }
const china = { id: 'iso3166:CN', kind: 'country', displayName: '中国', nameEn: 'China' }
const india = { id: 'in', kind: 'country', displayName: '印度' }
const continent = { id: 'asia', kind: 'continent', displayName: '亚洲' }
const members = species.map((s, i) => ({
  ...s, regionsSummary: { continents: [continent] }, reportedStatus: i ? null : { code: 'EN' },
}))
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
  await page.route('**/api/v1/regions?kind=country&*', route => {
    const page = new URL(route.request().url()).searchParams.get('page')
    return route.fulfill({ json: { data: { items: page === '1' ? [china] : [india], page: { total: 2 } } } })
  })
  await page.goto('/')
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false', { timeout: 10000 })
})

test('四种图谱切换，区分地区、保护状态和共同关系', async ({ page }) => {
  const button = trigger(page)
  await expect(button).toHaveAccessibleName('切换图谱，当前为分类图谱')
  await expect(button).toHaveText('')
  const icon = button.locator('.mode-icon')
  const initial = await icon.getAttribute('style')
  await button.click()
  await expect(page.getByRole('menu')).toHaveCSS('border-top-width', '0px')
  await expect(page.getByRole('menu')).toHaveCSS('backdrop-filter', /blur/)
  await expect(page.getByRole('menuitemradio')).toHaveText(['分类图谱', '地理图谱', '保护图谱', '关联图谱'])
  await expect(page.getByRole('menuitemradio', { name: '证据图谱' })).toHaveCount(0)
  await expect(page.getByRole('menuitemradio', { checked: true })).toHaveText('分类图谱')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(button).toHaveAccessibleName('切换图谱，当前为地理图谱')
  await expect(icon).not.toHaveAttribute('style', initial!)
  await expect(page.getByLabel('亚洲，大洲')).toHaveCount(1)
  await expect(page.locator('.graph-edge')).toHaveCount(2)
  const picker = page.getByRole('combobox', { name: '选择物种' })
  await expect(page.locator('.species-picker .picker-label')).toHaveText('选择物种')
  await expect(picker).toHaveValue('')
  await expect(picker.locator('option')).toHaveText(['虎', '雪豹'])
  await expect(page.locator('.species-picker')).toHaveCSS('border-radius', '999px')
  await picker.selectOption('s0')
  await expect(page.getByLabel('中国，国家')).toHaveCount(1)
  await expect(page.locator('.edge-uncertain')).toHaveCount(1)
  await expect(page.locator('.mode-context .mode-note')).toHaveCount(0)
  await expect(page.locator('.species-filter')).toHaveText('虎 · 1 个地区')
  await page.getByRole('button', { name: '清除物种筛选' }).click()
  await expect(picker).toHaveValue('')
  await expect(page.locator('.species-picker .picker-label')).toHaveText('选择物种')
  await expect(page.locator('.graph-node.node-species')).toHaveCount(2)
  await select(page, '保护图谱')
  await expect(page.locator('.mode-context')).toHaveCount(0)
  await expect(page.getByLabel('暂无记录，保护状态')).toHaveCount(1)
  await page.getByLabel('濒危 EN，保护状态').press('Enter')
  await expect(page.locator('.species-sidebar')).toHaveCount(0)
  await select(page, '关联图谱')
  await expect(page.locator('[data-relation=CHILD_OF]')).toHaveCount(2)
  await expect(page.locator('[data-relation=REPORTED_IN]')).toHaveCount(2)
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
  const spinner = page.getByRole('status', { name: '正在加载图谱' })
  await expect(spinner).toBeVisible()
  await expect(spinner).toHaveText('')
  const bounds = await spinner.boundingBox()
  const viewport = page.viewportSize()!
  expect(bounds!.x + bounds!.width / 2).toBeCloseTo(viewport.width / 2, 0)
  expect(bounds!.y + bounds!.height / 2).toBeCloseTo(viewport.height / 2, 0)
  await select(page, '保护图谱')
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'conservation')
  await expect(spinner).toHaveCount(0)
  release()
  await page.route('**/api/v1/regions?*', route => route.fulfill(list([])))
  await page.route('**/api/v1/species?*', route => route.fulfill(list([])))
  await page.getByRole('button', { name: '全局搜索' }).click()
  await page.locator('dialog input').fill('豹属')
  await page.getByRole('option', { name: /豹属/ }).click()
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'taxonomy')
  await expect(page.locator('.graph-node.node-genus')).toHaveClass(/node-active/)
})

test('地理筛选胶囊互换展开，按国家反查物种并切回物种分布', async ({ page }) => {
  await page.route('**/regions/*/species?*', route => {
    const url = new URL(route.request().url())
    const uncertain = url.searchParams.get('presence') === 'uncertain'
    const items = url.pathname.includes('iso3166%3ACN') ? species : species.slice(0, 1)
    return route.fulfill(list(uncertain ? items.slice(1) : items))
  })
  await select(page, '地理图谱')
  const cats = page.getByRole('combobox', { name: '选择物种' })
  const regions = page.getByRole('combobox', { name: '选择地区' })
  await expect(regions.locator('option')).toHaveText(['印度', '中国'])
  await expect(regions).toHaveValue('')
  await expect(regions).toHaveCSS('width', '44px')
  await regions.hover()
  await expect(cats).toHaveCSS('width', '44px')
  await expect(page.locator('.region-picker .picker-label')).toHaveCSS('opacity', '1')
  await page.mouse.move(0, 0)
  await expect(regions).toHaveCSS('width', '44px')
  await cats.focus()
  await page.keyboard.press('Tab')
  await expect(regions).toBeFocused()
  await expect(cats).toHaveCSS('width', '44px')
  await regions.selectOption('in')
  await expect(page.getByLabel('印度，国家')).toHaveClass(/is-center/)
  await expect(page.locator('.graph-node.node-species')).toHaveCount(1)
  await regions.selectOption(china.id)
  await expect(page.getByLabel('中国，国家')).toHaveClass(/is-center/)
  await expect(page.locator('.country-filter')).toHaveText('中国 · 2 种')
  await expect(page.locator('.graph-node.node-species')).toHaveCount(2)
  await expect(page.getByLabel('雪豹，物种')).toHaveAccessibleDescription('报告及不确定分布')
  await cats.hover()
  await expect(regions).toHaveCSS('width', '44px')
  await cats.selectOption('s0')
  await expect(page.locator('.country-filter')).toHaveCount(0)
  await expect(page.locator('.species-filter')).toHaveText('虎 · 1 个地区')
  await expect(cats).toHaveValue('s0')
  await expect(regions).toHaveValue('')
  await expect(page.locator('.edge-uncertain')).toHaveCount(1)
})

test('切换物种时按地区去重计数，空分布仍能清除筛选', async ({ page }) => {
  await page.route('**/species/s0/regions?*', route => route.fulfill(list([
    { ...china, presenceQualifier: 'reported' },
    { ...china, presenceQualifier: 'uncertain' },
    { ...india, presenceQualifier: 'reported' },
    { ...continent, presenceQualifier: 'reported' },
  ])))
  await page.route('**/species/s1/regions?*', route => route.fulfill(list([])))
  await select(page, '地理图谱')
  const cats = page.getByRole('combobox', { name: '选择物种' })
  await cats.selectOption('s0')
  await expect(page.locator('.species-filter')).toHaveText('虎 · 2 个地区')
  await cats.selectOption('s1')
  await expect(page.locator('.species-filter')).toHaveText('雪豹 · 0 个地区')
  await expect(page.locator('.mode-context .mode-note')).toHaveText('暂无国家分布记录')
  await page.getByRole('button', { name: '清除物种筛选' }).click()
  await expect(page.getByLabel('亚洲，大洲')).toHaveCount(1)
  await expect(page.locator('.mode-context .mode-note')).toHaveCount(0)
})

test('窄屏下地区加载失败可重试，切换失败时保留物种筛选', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 690 })
  await page.route('**/api/v1/regions?*', route => route.fulfill({ status: 503 }), { times: 1 })
  await select(page, '地理图谱')
  await page.getByRole('button', { name: '重新加载地区' }).click()
  const cats = page.getByRole('combobox', { name: '选择物种' })
  const regions = page.getByRole('combobox', { name: '选择地区' })
  await cats.selectOption('s0')
  await expect(cats).toHaveValue('s0')
  await regions.hover()
  await expect(cats).toHaveCSS('width', '44px')
  await expect(regions).toBeInViewport({ ratio: 1 })
  await regions.selectOption('in')
  await expect(page.getByRole('alert')).toBeVisible()
  await expect(cats).toHaveValue('s0')
  await expect(regions).toHaveValue('')
  await page.route('**/regions/in/species?*', route => route.fulfill(list([species[0]])))
  await page.getByRole('button', { name: '重试' }).click()
  await expect(page.getByLabel('印度，国家')).toHaveClass(/is-center/)
  await page.getByRole('button', { name: '清除地区筛选' }).click()
  await expect(page.getByLabel('亚洲，大洲')).toHaveCount(1)
  await page.mouse.move(0, 0)
  await expect(regions).toHaveCSS('width', '44px')
  await expect(page.locator('.species-picker .picker-label')).toHaveCSS('opacity', '1')
})
