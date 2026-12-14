import { test, expect, type Page } from '@playwright/test'
import { prepareAudioGraph } from './helpers/graphAudio'
const family = { id: 'mdd:2.5:family:Felidae', rank: 'family', displayName: '猫科', scientificName: 'Felidae', nameZh: '猫科', nameEn: 'Cats' }
const subfamily = { id: 'mdd:2.5:subfamily:Felinae', rank: 'subfamily', displayName: '猫亚科', scientificName: 'Felinae', nameZh: '猫亚科', nameEn: null }
const genus = { id: 'mdd:2.5:genus:Acinonyx', rank: 'genus', displayName: '猎豹属', scientificName: 'Acinonyx', nameZh: '猎豹属', nameEn: null }
const species = { id: 'mdd:1005979', rank: 'species', displayName: '猎豹', scientificName: 'Acinonyx jubatus', nameZh: '猎豹', nameEn: 'Cheetah' }
const pageData = (items: unknown[], total = items.length, number = 1) => ({ items, page: { number, size: 20, total } })
async function setup(page: Page) {
  const calls: URL[] = []
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url()), path = decodeURIComponent(url.pathname)
    if (path.includes('/taxa/')) calls.push(url)
    let data: unknown
    if (path.endsWith('/taxonomy')) data = { items: [{ ...family, children: [{ ...subfamily, children: [{ ...genus, children: [{ ...species, children: [] }] }] }] }] }
    else if (path.endsWith('/stats')) data = { counts: { subfamilies: 1, genera: 1, species: 2, wildSpecies: 1, domesticSpecies: 1, unknownDomesticSpecies: 0 }, reportedStatusCounts: [{ code: 'VU', speciesCount: 1 }], missingReportedStatusCount: 1 }
    else if (path.endsWith('/species')) {
      const more = url.searchParams.get('page') === '2'
      data = pageData([{ ...species, id: more ? 'member:2' : species.id, displayName: more ? '第二个物种' : '猎豹', isDomestic: false, taxonomyFlagged: true, genus, reportedStatus: { code: 'VU' }, regionsSummary: { continents: [{ displayName: '非洲' }], reportedCountryCount: 10, uncertainCountryCount: 2 } }], 2, more ? 2 : 1)
    } else if (path.endsWith('/regions')) data = pageData([{ region: { id: 'CN', displayName: '中国' }, speciesCount: 1, reportedSpeciesCount: 1, uncertainSpeciesCount: 0 }])
    else if (path.endsWith('/evidence')) data = pageData([{ statementId: 'fact:1', predicate: 'scientificName', valueString: '当前节点事实', sourceName: 'MDD', sourceUrl: 'https://example.com/source', sourceRecordId: 'record:1' }])
    else {
      const taxon = [family, subfamily, genus].find(item => path.endsWith(item.id))
      if (!taxon) return route.abort()
      const index = [family, subfamily, genus].findIndex(item => item.id === taxon.id)
      data = { ...taxon, taxonomyVersion: 'MDD-2.5', taxonomyPath: [family, subfamily, genus].slice(0, index), children: [{ ...[subfamily, genus, species][index], speciesCount: 2 }] }
    }
    return route.fulfill({ json: { data } })
  })
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
  await page.goto('/')
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  return calls
}
const select = (page: Page, label: string) => page.getByLabel(label, { exact: true }).press('Enter')

for (const label of ['猫科，科', '猫亚科，亚科']) {
  test(`${label}首屏两个请求，名录、分布及当前节点证据按需加载`, async ({ page }) => {
    const calls = await setup(page)
    await select(page, label)
    const sidebar = page.getByRole('complementary')
    await expect(sidebar.getByRole('heading', { name: '分类信息', exact: true })).toBeVisible()
    await expect(sidebar).toContainText('VU 易危 · 1 种')
    await expect(sidebar.locator('.taxonomy-path')).toHaveText(label.startsWith('猫科') ? '猫科' : '猫科 › 猫亚科')
    expect(calls).toHaveLength(2)
    await sidebar.getByRole('button', { name: '物种名录', exact: true }).click()
    await expect(sidebar.locator('.taxon-member')).toHaveCount(1)
    expect(calls[2]!.searchParams.get('include')).toBe('reportedStatus,regionsSummary')
    await expect(sidebar.locator('#taxon-members')).toContainText('猎豹属')
    await sidebar.getByRole('button', { name: '加载更多物种' }).click()
    await expect(sidebar.locator('.taxon-member')).toHaveCount(2)
    await sidebar.getByRole('button', { name: '分布汇总', exact: true }).click()
    await expect(sidebar.locator('#taxon-regions')).toContainText('中国（1种）')
    await sidebar.getByRole('button', { name: '查看来源与事实证据' }).click()
    await expect(sidebar.locator('.evidence-card').last()).toContainText('当前节点事实')
    expect(calls.filter(url => url.pathname.endsWith('/evidence'))).toHaveLength(1)
    expect(decodeURIComponent(calls.at(-1)!.pathname)).toContain(label.startsWith('猫科') ? family.id : subfamily.id)
    await sidebar.getByRole('button', { name: '关闭分类详情' }).click()
    await expect(sidebar).toHaveCount(0)
  })
}

test('转引状态悬停按完整名录分组，未记录、未评估和数据缺乏各自独立', async ({ page }) => {
  await setup(page)
  const items = [
    { displayName: '猎豹', reportedStatus: { code: 'VU' } },
    { displayName: '物种甲', reportedStatus: null },
    { displayName: '物种乙', reportedStatus: { code: 'NE' } },
    { displayName: '物种丙', reportedStatus: { code: 'DD' } },
    { displayName: '雪豹', reportedStatus: { code: 'VU' } },
  ]
  const data = {
    counts: { species: items.length, wildSpecies: items.length, domesticSpecies: 0, genera: 2, subfamilies: 2 },
    reportedStatusCounts: [{ code: 'VU', speciesCount: 2 }, { code: 'DD', speciesCount: 1 }, { code: 'NE', speciesCount: 1 }],
    missingReportedStatusCount: 1,
  }
  await page.route('**/taxa/**/stats', route => route.fulfill({ json: { data } }))
  const queries: string[] = []
  await page.route('**/taxa/**/species?**', route => {
    const url = new URL(route.request().url())
    const number = Number(url.searchParams.get('page'))
    queries.push(`${decodeURIComponent(url.pathname)} ${url.searchParams.get('include')} ${number}`)
    return route.fulfill({ json: { data: pageData(items.slice((number - 1) * 3, number * 3), items.length, number) } })
  })
  await select(page, '猫科，科')
  const stats = page.getByRole('region', { name: '分类统计' })
  const tooltip = page.getByRole('tooltip')
  const vu = stats.getByText('VU 易危 · 2 种')
  await expect(vu).toBeVisible()
  expect(queries).toEqual([])
  await vu.hover()
  await expect(tooltip).toHaveText('VU 易危猎豹、雪豹')
  await expect(tooltip).toBeInViewport({ ratio: 1 })
  const box = (await vu.boundingBox())!
  await page.screenshot({ path: 'test-results/status-tooltip.png', clip: { x: box.x - 60, y: box.y - 120, width: 455, height: 240 } })
  await stats.getByText('未记录转引状态：1 种').hover()
  await expect(tooltip).toHaveText('未记录转引状态物种甲')
  await stats.getByText('NE 未评估 · 1 种').hover()
  await expect(tooltip).toHaveText('NE 未评估物种乙')
  await page.mouse.move(0, 0)
  await expect(tooltip).toHaveCount(0)
  await stats.getByText('DD 数据缺乏 · 1 种').focus()
  await expect(tooltip).toHaveText('DD 数据缺乏物种丙')
  await page.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)
  await expect(stats).toBeVisible()
  expect(queries).toEqual([1, 2].map(number => `/api/v1/taxa/${family.id}/species reportedStatus ${number}`))
})

test('属的转引保护状态复用已加载的完整名录，未记录为零时不显示浮层', async ({ page }) => {
  const calls = await setup(page)
  const data = { counts: { species: 1 }, reportedStatusCounts: [{ code: 'VU', speciesCount: 1 }], missingReportedStatusCount: 0 }
  await page.route('**/taxa/**/stats', route => route.fulfill({ json: { data } }))
  await page.route('**/taxa/**/species?**', route => {
    if (!route.request().url().includes('regionsSummary')) return route.fallback()
    return route.fulfill({ json: { data: pageData([{ ...species, genus, reportedStatus: { code: 'VU' } }]) } })
  })
  await select(page, '猎豹属，属')
  await expect(page.locator('.taxon-member')).toBeVisible()
  await page.getByText('VU 易危 · 1 种').hover()
  await expect(page.getByRole('tooltip')).toHaveText('VU 易危猎豹')
  await page.getByText('未记录转引状态：0 种').hover()
  await expect(page.getByRole('tooltip')).toHaveCount(0)
  expect(calls.filter(url => url.pathname.endsWith('/species'))).toHaveLength(0)
})

test('分布汇总显示去重总数，悬停或聚焦仅查询有记录的物种名单', async ({ page }) => {
  await setup(page)
  const regions = [
    { region: { id: 'iso3166:CN', displayName: '中国' }, speciesCount: 2, reportedSpeciesCount: 2, uncertainSpeciesCount: 1 },
    { region: { id: 'iso3166:IN', displayName: '印度' }, speciesCount: 1, reportedSpeciesCount: 1, uncertainSpeciesCount: 0 },
    { region: { id: 'iso3166:KH', displayName: '柬埔寨' }, speciesCount: 1, reportedSpeciesCount: 0, uncertainSpeciesCount: 1 },
  ]
  await page.route('**/taxa/**/regions?**', route => route.fulfill({ json: { data: pageData(regions) } }))
  const queries: string[] = []
  await page.route('**/taxa/**/species?**', route => {
    const url = new URL(route.request().url())
    const id = url.searchParams.get('regionId'), presence = url.searchParams.get('presence')
    queries.push(`${id} ${presence}`)
    const names = presence === 'uncertain' ? ['豹'] : id === 'iso3166:CN' ? ['虎', '豹'] : ['虎']
    return route.fulfill({ json: { data: pageData(names.map(displayName => ({ displayName }))) } })
  })
  await select(page, '猫科，科')
  await page.getByRole('button', { name: '分布汇总', exact: true }).click()
  const chips = page.locator('#taxon-regions .region-chip')
  await expect(chips).toHaveText(['中国（2种）', '印度（1种）', '柬埔寨（1种）'])
  expect(queries).toEqual([])
  const tooltip = page.getByRole('tooltip')
  await chips.first().hover()
  await expect(tooltip).toHaveText('中国报告分布虎、豹不确定分布豹')
  await expect(tooltip).toBeInViewport({ ratio: 1 })
  await page.screenshot({ path: 'test-results/taxon-region-tooltip.png', clip: { x: 805, y: 460, width: 475, height: 220 } })
  await chips.nth(1).hover()
  await expect(tooltip).toHaveText('印度报告分布虎')
  await page.mouse.move(0, 0)
  await expect(tooltip).toHaveCount(0)
  await chips.last().focus()
  await expect(tooltip).toHaveText('柬埔寨不确定分布豹')
  await expect(tooltip).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Escape')
  await expect(tooltip).toHaveCount(0)
  await expect(chips.last()).toBeFocused()
  expect(queries.sort()).toEqual(['iso3166:CN reported', 'iso3166:CN uncertain', 'iso3166:IN reported', 'iso3166:KH uncertain'])
})

test('属首屏三个请求，成员包含状态、分类标记与分布摘要，切换分类重置折叠状态', async ({ page }) => {
  const calls = await setup(page)
  await select(page, '猎豹属，属')
  const sidebar = page.getByRole('complementary')
  await expect(sidebar.locator('.taxon-member')).toBeVisible()
  await expect(sidebar.locator('.taxon-member')).toContainText('分类待核')
  await expect(sidebar.locator('.taxon-member')).toContainText('VU 易危')
  await expect(sidebar.locator('.taxon-member')).toContainText('报告分布 10 国 · 不确定分布 2 国')
  expect(calls).toHaveLength(3)
  await expect(sidebar).toContainText('所属亚科')
  await sidebar.getByRole('button', { name: '分布汇总', exact: true }).click()
  await expect(sidebar.locator('#taxon-regions')).toContainText('中国')
  await select(page, '猫亚科，亚科')
  await expect(sidebar.getByRole('heading', { name: '猫亚科', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '物种名录', exact: true })).toHaveAttribute('aria-expanded', 'false')
  await expect(sidebar.getByRole('button', { name: '分布汇总', exact: true })).toHaveAttribute('aria-expanded', 'false')
  expect(calls).toHaveLength(6)
  await sidebar.getByRole('button', { name: '关闭分类详情' }).focus()
  await page.keyboard.press('Escape')
  await expect(sidebar).toHaveCount(0)
})

test('分类请求失败可独立重试，切换后忽略旧详情响应，窄屏复用宽度和主题', async ({ page }) => {
  await setup(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route(`**/taxa/${encodeURIComponent(family.id)}`, async route => {
    await pending
    await route.fulfill({ json: { data: { ...family, displayName: '过期标题' } } }).catch(() => {})
  })
  let fail = true
  await page.route('**/taxa/**/stats', route => fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: { data: { counts: { species: 1, genera: 1, wildSpecies: 1, domesticSpecies: 0 }, reportedStatusCounts: [], missingReportedStatusCount: 1 } } }))
  await select(page, '猫科，科')
  await expect(page.getByRole('region', { name: '基本信息' }).getByRole('status', { name: '正在加载' })).toBeVisible()
  await select(page, '猎豹属，属')
  release()
  const sidebar = page.getByRole('complementary')
  await expect(sidebar.getByRole('heading', { name: '猎豹属', exact: true })).toBeVisible()
  await expect(sidebar).toContainText('数据服务暂时不可用')
  await expect(sidebar.locator('.taxon-member')).toBeVisible()
  fail = false
  await sidebar.getByRole('button', { name: '重试统计' }).click()
  await expect(sidebar.getByRole('region', { name: '分类统计' })).toContainText('未记录转引状态：1 种')
  await page.locator('.theme-toggle').dispatchEvent('click')
  await expect(sidebar).toHaveCSS('background-color', 'rgba(250, 250, 248, 0.72)')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(sidebar).not.toHaveClass(/enter-active/)
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(390 * .92, 0)
  await page.screenshot({ path: 'test-results/taxon-sidebar-mobile.png' })
})


test('各分类层级共用开关音效，层级切换不重播，展开内容播放按钮音效', async ({ page }) => {
  await prepareAudioGraph(page)
  await setup(page)
  const starts = () => page.evaluate(() => window.graphAudioDiagnostics?.starts ?? 0)
  await select(page, '猫科，科')
  await expect.poll(starts).toBe(1)
  await select(page, '猫亚科，亚科')
  await expect(page.getByRole('heading', { name: '猫亚科', exact: true })).toBeVisible()
  expect(await starts()).toBe(1)
  await select(page, '猎豹属，属')
  await expect(page.locator('.taxon-member')).toBeVisible()
  expect(await starts()).toBe(1)
  await page.getByRole('button', { name: '查看来源与事实证据' }).click()
  await expect.poll(starts).toBe(2)
  await page.getByRole('button', { name: '分布汇总', exact: true }).click()
  await expect.poll(starts).toBe(3)
  await page.getByRole('button', { name: '关闭分类详情' }).click()
  await expect.poll(starts).toBe(4)
  await expect(page.getByRole('complementary')).toHaveCount(0)
})


test('种切换到科时批量更新节点属性，不向种接口发送分类节点请求', async ({ page }) => {
  await setup(page)
  const speciesCalls: string[] = []
  page.on('request', request => {
    if (request.url().includes('/api/v1/species/')) speciesCalls.push(request.url())
  })
  await select(page, '猎豹，物种')
  await expect.poll(() => speciesCalls.length).toBe(3)
  speciesCalls.length = 0
  await select(page, '猫科，科')
  await expect(page.getByRole('heading', { name: '分类信息', exact: true })).toBeVisible()
  expect(speciesCalls).toEqual([])
})

async function mockSpecies(page: Page) {
  const calls: string[] = []
  await page.route('**/api/v1/species/**', route => {
    const url = new URL(route.request().url())
    calls.push(url.pathname)
    let data: unknown
    if (url.pathname.endsWith('/regions')) data = pageData([])
    else if (url.pathname.endsWith('/reported-status')) data = { reportedStatus: null }
    else if (url.pathname.endsWith('/evidence')) data = pageData([])
    else data = { ...species, aliases: [], taxonomyPath: [family, subfamily, genus], taxonomyVersion: 'MDD-2.5', isDomestic: false, isExtinct: false }
    return route.fulfill({ json: { data } })
  })
  return calls
}

for (const label of ['猫科，科', '猫亚科，亚科', '猎豹属，属']) {
  test(`${label}名录卡片打开物种侧边栏并返回原名录`, async ({ page }) => {
    const taxonCalls = await setup(page)
    const speciesCalls = await mockSpecies(page)
    await select(page, label)
    const sidebar = page.getByRole('complementary')
    if (!label.startsWith('猎豹属')) await sidebar.getByRole('button', { name: '物种名录', exact: true }).click()
    const card = sidebar.getByRole('button', { name: '查看猎豹的物种详情' })
    await expect(card).toBeVisible()
    await expect(card.locator('.taxon-member-heading strong')).toHaveCSS('font-size', '18px')
    await expect(card.locator('.taxon-member-heading .graph-control-icon')).toHaveCSS('mask-image', /data:image\/svg\+xml/)
    if (label.startsWith('猎豹属')) { await expect(sidebar).not.toHaveClass(/enter-active/); await card.scrollIntoViewIfNeeded(); await page.screenshot({ path: 'test-results/taxon-member-navigation.png' }) }
    await card.scrollIntoViewIfNeeded()
    await card.evaluate(element => element.addEventListener('click', () => { element.setAttribute('data-scroll-before', String(element.closest('.species-sidebar-content')?.scrollTop ?? 0)) }, { capture: true, once: true }))
    const initialTaxonCalls = taxonCalls.length
    await card.click({ position: { x: (await card.boundingBox())!.width - 10, y: (await card.boundingBox())!.height - 10 } })
    const scrollBefore = Number(await sidebar.locator('.taxon-member').first().getAttribute('data-scroll-before'))
    await expect(sidebar.getByRole('heading', { name: '猎豹', exact: true })).toBeVisible()
    await expect(sidebar.getByRole('heading', { name: '分类与命名' })).toBeVisible()
    await expect(sidebar.getByRole('button', { name: '返回上一级分类侧边栏' })).toBeFocused()
    await expect(sidebar.locator('.taxon-member')).not.toBeVisible()
    await expect.poll(() => speciesCalls.length).toBe(3)
    expect(speciesCalls.every(path => decodeURIComponent(path).includes(species.id))).toBe(true)
    await sidebar.getByRole('button', { name: '返回上一级分类侧边栏' }).click()
    await expect(sidebar.getByRole('heading', { name: label.split('，')[0], exact: true })).toBeVisible()
    await expect(card).toBeVisible()
    await expect(card).toBeFocused()
    await expect.poll(() => sidebar.locator('.species-sidebar-content').evaluate((element, target) => Math.abs(element.scrollTop - target), scrollBefore)).toBeLessThanOrEqual(1.5)
    await expect(sidebar.getByRole('button', { name: /^物种名录/ })).toHaveAttribute('aria-expanded', 'true')
    expect(taxonCalls).toHaveLength(initialTaxonCalls)
    await sidebar.getByRole('button', { name: '关闭分类详情' }).click()
    await expect(sidebar).toHaveCount(0)
  })
}

test('图谱直接选择物种时无返回按钮，从名录进入后选择其他节点清除返回路径', async ({ page }) => {
  await setup(page)
  await mockSpecies(page)
  await select(page, '猎豹，物种')
  const sidebar = page.getByRole('complementary')
  await expect(sidebar.getByRole('button', { name: '返回上一级分类侧边栏' })).toHaveCount(0)
  await select(page, '猎豹属，属')
  await sidebar.getByRole('button', { name: '查看猎豹的物种详情' }).click()
  await expect(sidebar.getByRole('button', { name: '返回上一级分类侧边栏' })).toBeVisible()
  await select(page, '猫亚科，亚科')
  await expect(sidebar.getByRole('heading', { name: '猫亚科', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('button', { name: '返回上一级分类侧边栏' })).toHaveCount(0)
})
