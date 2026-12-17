import { expect, test, type Page } from '@playwright/test'

const asia = { id: 'asia', kind: 'continent', displayName: '亚洲' }
const china = { id: 'iso3166:CN', kind: 'country', displayName: '中国' }
const subfamilies = ['豹亚科', '猫亚科'].map((displayName, i) => ({ id: 'sub' + i, rank: 'subfamily', displayName }))
const genera = ['豹属', '猫属'].map((displayName, i) => ({ id: 'gen' + i, rank: 'genus', displayName }))
const members = ['虎', '雪豹', '家猫', '野猫'].map((displayName, i) => ({
  id: 's' + i, rank: 'species', displayName, children: [], isDomestic: i === 2,
  subfamily: subfamilies[i >> 1], genus: genera[i >> 1],
  reportedStatus: i === 2 ? null : { code: ['EN', 'VU', '', 'LC'][i] },
  regionsSummary: { continents: i === 2 ? [] : [asia], reportedCountryCount: i < 2 ? 1 : 0, uncertainCountryCount: i === 3 ? 1 : 0 },
}))
const family = { id: 'f', rank: 'family', displayName: '猫科', children: subfamilies.map((sub, i) => ({
  ...sub, children: [{ ...genera[i], children: members.filter(m => m.subfamily === sub) }],
})) }
const regions = [
  { region: asia, reportedSpeciesCount: 2, uncertainSpeciesCount: 1, speciesCount: 3 },
  { region: china, reportedSpeciesCount: 2, uncertainSpeciesCount: 1, speciesCount: 3 },
]
function list(items: unknown[], total = items.length) {
  return { json: { data: { items, page: { total } } } }
}
const trigger = (page: Page) => page.getByRole('button', { name: '图谱条件筛选' })
const panel = (page: Page) => page.getByRole('dialog', { name: '图谱条件筛选' })
const results = (page: Page) => page.locator('.graph-node.node-species:not(.node-filtered)')

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/api/v1/**', route => route.abort())
  await page.route('**/api/v1/taxonomy', route => route.fulfill(list([family])))
  await page.route('**/taxa/f/species?*', route => route.fulfill(list(members)))
  await page.route('**/taxa/f/regions?*', route => {
    const index = Number(new URL(route.request().url()).searchParams.get('page')) - 1
    return route.fulfill(list([regions[index]], regions.length))
  })
  await page.route('**/regions/*/species?*', route => {
    const url = new URL(route.request().url())
    const uncertain = url.pathname.includes('asia') ? 1 : 3
    const presence = url.searchParams.get('presence')
    const items = presence === 'uncertain' ? [members[uncertain]] : [members[0], members[1], members[3]]
    return route.fulfill(list(items))
  })
  await page.goto('/')
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false', { timeout: 10000 })
})

test('组合筛选只在应用时生效，保留分类主干和布局，重置恢复全部节点', async ({ page }) => {
  const form = panel(page)
  const positions = () => page.locator('.graph-node').evaluateAll(nodes => nodes.map(n => n.getAttribute('transform')))
  const before = await positions()
  await trigger(page).click()
  await form.getByLabel('豹亚科').check()
  await expect(form.getByLabel('属', { exact: true }).locator('option')).toHaveText(['全部属', '豹属'])
  await form.getByLabel('属', { exact: true }).selectOption('gen0')
  await form.getByLabel('大洲').selectOption('asia')
  await form.getByLabel('国家或地区').selectOption(china.id)
  await form.getByLabel('野生物种').check()
  await form.getByLabel('濒危 EN').check()
  await form.getByLabel('易危 VU').check()
  await expect(form.getByRole('status')).toHaveText('匹配 2 种')
  await form.getByLabel('易危 VU').uncheck()
  await expect(form.getByRole('status')).toHaveText('匹配 1 种')
  await expect(results(page)).toHaveCount(4)
  await form.getByText('应用筛选').click()
  await expect(trigger(page)).toHaveText('1')
  await expect(results(page)).toHaveAccessibleName('虎，物种')
  await expect(page.locator('.graph-node:not(.node-filtered)')).toHaveCount(4)
  await expect(page.locator('.graph-edge:not(.edge-muted)')).toHaveCount(3)
  expect(await positions()).toEqual(before)
  await trigger(page).click()
  await form.getByLabel('家养物种').check()
  await page.keyboard.press('Escape')
  await expect(trigger(page)).toBeFocused()
  await trigger(page).click()
  await expect(form.getByLabel('家养物种')).not.toBeChecked()
  await expect(form.getByLabel('濒危 EN')).toBeChecked()
  await form.getByText('重置').click()
  await expect(page.locator('.node-filtered, .edge-muted')).toHaveCount(0)
  await expect(trigger(page)).toHaveText('')
})

test('全局不确定分布覆盖大洲和国家，地区限定只匹配本地记录，切换图谱保留条件', async ({ page }) => {
  const form = panel(page)
  await trigger(page).click()
  await form.getByLabel('分布记录').selectOption('uncertain')
  await form.getByText('应用筛选').click()
  await expect(results(page)).toHaveCount(2)
  await trigger(page).click()
  await form.getByLabel('国家或地区').selectOption(china.id)
  await form.getByText('应用筛选').click()
  await expect(results(page)).toHaveAccessibleName('野猫，物种')
  await page.locator('.mode-trigger').click()
  await page.getByRole('menuitemradio', { name: '保护图谱' }).click()
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'conservation', { timeout: 8000 })
  await expect(page.getByLabel('无危 LC，保护状态')).not.toHaveClass(/node-filtered/)
  await expect(page.getByLabel('濒危 EN，保护状态')).toHaveClass(/node-filtered/)
  await trigger(page).click()
  await form.getByLabel('家养物种').check()
  await expect(form.getByRole('status')).toHaveText('无匹配物种')
  await form.getByLabel('分布记录').selectOption('all')
  await form.getByLabel('国家或地区').selectOption('')
  await form.getByLabel('暂无记录').check()
  await form.getByText('应用筛选').click()
  await expect(results(page)).toHaveAccessibleName('家猫，物种')
})

test('窄屏按钮与品牌保持间距，加载失败可重试，两个菜单互斥', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await page.route('**/taxa/f/species?*', route => route.fulfill({ status: 503 }), { times: 1 })
  const mode = page.locator('.mode-trigger')
  const button = trigger(page)
  const box = await button.boundingBox()
  const left = await mode.boundingBox()
  expect(left!.x + left!.width).toBeLessThan(box!.x)
  expect(box!.x + box!.width).toBeLessThan((await page.locator('.titlebar-brand').boundingBox())!.x)
  await button.click()
  await expect(panel(page).getByRole('alert')).toBeVisible()
  await expect(panel(page).getByText('应用筛选')).toBeDisabled()
  await panel(page).getByText('重试').click()
  await expect(panel(page).getByRole('status')).toHaveText('匹配 4 种')
  await expect(panel(page).getByText('应用筛选')).toBeInViewport()
  await mode.click()
  await expect(panel(page)).toBeHidden()
  await button.click()
  await expect(page.getByRole('menu')).toBeHidden()
  await page.mouse.click(310, 300)
  await expect(panel(page)).toBeHidden()
})

test('取消地区筛选后忽略迟到的响应，SVG 模式下淡化无关节点、标签与边', async ({ page }) => {
  await page.locator('.graph-webgl').dispatchEvent('webglcontextlost')
  await expect(page.locator('.graph-svg')).not.toHaveClass(/accelerated/)
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/regions/*/species?*', async route => {
    await held
    await route.fulfill(list([members[0]]))
  })
  const form = panel(page)
  await trigger(page).click()
  const request = page.waitForRequest('**/regions/*/species?*')
  await form.getByLabel('国家或地区').selectOption(china.id)
  await request
  await expect(form.getByText('应用筛选')).toBeDisabled()
  await form.getByLabel('国家或地区').selectOption('')
  await form.getByLabel('家养物种').check()
  release()
  await expect(form.getByRole('status')).toHaveText('匹配 1 种')
  await form.getByText('应用筛选').click()
  await expect(results(page)).toHaveAccessibleName('家猫，物种')
  await expect(results(page)).toHaveCSS('opacity', '0.4')
  await expect(page.getByLabel('虎，物种', { exact: true })).toHaveCSS('opacity', '0.064')
  await expect(page.locator('.graph-edge.edge-muted').first()).toHaveCSS('opacity', '0.13')
  const label = page.locator('[data-node-id="s0"]')
  await expect.poll(() => label.evaluate(el => Number(getComputedStyle(el.parentElement!).opacity))).toBeLessThanOrEqual(.12)
})
