import { test, expect, type Page } from '@playwright/test'
import { taxonomyGraph, type Rank, type TaxonomyNode } from '../src/lib/api'
import { classificationPath } from '../src/lib/relationship'
import { relationshipLayout, pathFrame } from '../src/lib/relationshipLayout'

function taxon(rank: Rank, id: string, ...children: TaxonomyNode[]): TaxonomyNode {
  return { id, rank, displayName: id, scientificName: '', nameEn: null, nameZh: id, children }
}
const taxonomy = [taxon('family', '猫科',
  taxon('subfamily', '豹亚科',
    taxon('genus', '豹属', taxon('species', '虎'), taxon('species', '雪豹')),
    taxon('genus', '云豹属', taxon('species', '云豹'))),
  taxon('subfamily', '猫亚科', taxon('genus', '猎豹属', taxon('species', '猎豹'))))]
const graph = taxonomyGraph(taxonomy)
const node = (page: Page, label: string) => page.getByLabel(label + '，物种', { exact: true })
const action = (page: Page) => page.getByRole('button', { name: '关系路径探索', exact: true })
const pick = (page: Page, name: string) => node(page, name).locator('.node-dot').click({ button: 'right' })
async function open(page: Page, ...names: string[]) {
  for (const name of names) await pick(page, name)
  await action(page).click()
}
const projection = (page: Page) => page.locator('.graph-node').evaluateAll(nodes =>
  nodes.map(node => [node.getAttribute('transform'), node.getAttribute('data-depth')]))
test('只沿分类边寻找最近共同上级，保留从科到分叉点的主干并按层点亮', () => {
  const mixed = { ...graph, edges: [...graph.edges, { source: '虎', target: '云豹属', type: 'REPORTED_IN' as const }] }
  for (const [other, ancestor, count] of [['雪豹', '豹属', 5], ['云豹', '豹亚科', 6], ['猎豹', '猫科', 7]] as const) {
    const path = classificationPath(mixed, ['虎', other])!
    expect(path.common.label).toBe(ancestor)
    const layout = relationshipLayout(path, [])
    expect(layout.nodes).toHaveLength(count)
    expect(layout.links).toHaveLength(count - 1)
    const frame = pathFrame(layout, [], 600)
    expect(frame.intensity('猫科')).toBeGreaterThan(frame.intensity('豹亚科'))
    expect(frame.intensity('豹亚科')).toBeGreaterThan(frame.intensity('虎'))
  }
  for (const invalid of ['虎', '未知']) expect(classificationPath(graph, ['虎', invalid])).toBeUndefined()
  const path = classificationPath(graph, ['虎', '猎豹', '雪豹', '豹属', '云豹'])!
  const layout = relationshipLayout(path, [])
  expect(path.common.id).toBe('猫科')
  expect(layout.links).toHaveLength(graph.edges.length)
  expect(new Set(layout.nodes.map(node => node.x + ',' + node.y)).size).toBe(graph.nodes.length)
  expect(classificationPath(graph, ['豹属', '虎'])?.common.id).toBe('豹属')
  expect(classificationPath({ ...graph, edges: [] }, ['虎', '雪豹'])).toBeUndefined()
})

test.describe('关系路径探索', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/earth/**', route => route.abort())
    await page.route('**/api/v1/**', route => route.abort())
    await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: taxonomy } } }))
    await page.goto('/')
    await expect(page.locator('.graph-page')).toHaveAttribute('aria-busy', 'false', { timeout: 10000 })
  })

  test('右键切换多选，第二个节点触发弹性入口，支持跨属多分支探索', async ({ page }) => {
    await expect(action(page)).toHaveCount(0)
    await pick(page, '虎')
    await expect(page.locator('.node-picked')).toHaveCount(1)
    await expect(action(page)).toHaveCount(0)
    await pick(page, '雪豹')
    await expect(action(page)).toHaveCSS('animation-name', 'path-rise')
    await expect(action(page).locator('.graph-control-icon')).toHaveCSS('mask-image', /svg/)
    await pick(page, '雪豹')
    await expect(action(page)).toHaveCount(0)
    await pick(page, '雪豹')
    await pick(page, '猎豹')
    await expect(page.locator('.path-markers circle')).toHaveCount(3)
    await expect(action(page).locator('.path-count')).toHaveText('3')
    await expect(page.locator('.species-sidebar')).toHaveCount(0)
    await action(page).click()
    await expect(page.locator('.path-names')).toHaveText('虎、雪豹、猎豹')
    await expect(page.locator('.explanation')).toContainText('最近共同上级是猫科')
    await expect(page.locator('.explanation')).not.toContainText('演化年代或遗传距离')
    await expect(page.locator('.graph-node')).toHaveCount(8)
    await expect(page.locator('.graph-edge.edge-active')).toHaveCount(7)
    await expect(page.locator('.node-label')).toHaveCount(8)
    await expect(node(page, '云豹')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(page.locator('.relationship-panel')).toHaveCount(0)
    await expect(page.locator('.graph-node')).toHaveCount(graph.nodes.length)
    await expect(page.locator('.node-picked')).toHaveCount(0)
    await expect(action(page)).toHaveCount(0)
    await node(page, '虎').locator('.node-dot').click()
    await expect(page.locator('.species-sidebar')).toBeVisible()
  })

  test('在节点上右键拖动只旋转，关闭后恢复进入前的平移、缩放和旋转', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const before = await projection(page)
    const dot = (await node(page, '虎').locator('.node-dot').boundingBox())!
    await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(dot.x + 52, dot.y + 18, { steps: 5 })
    await page.mouse.up({ button: 'right' })
    await expect(page.locator('.node-picked')).toHaveCount(0)
    expect(await projection(page)).not.toEqual(before)
    await page.locator('.graph-surface').press('ArrowLeft')
    await page.locator('.graph-surface').press('+')
    await pick(page, '虎')
    await pick(page, '雪豹')
    const saved = await projection(page)
    await action(page).click()
    await expect(page.locator('.explanation')).toContainText('最近共同上级是豹属')
    await page.locator('.graph-surface').press('-')
    await page.getByRole('button', { name: '退出关系路径探索' }).click()
    await expect.poll(() => projection(page)).toEqual(saved)
    await page.getByLabel('豹属，属', { exact: true }).press('Shift+Enter')
    await node(page, '虎').press('Shift+Enter')
    await action(page).click()
    await expect(page.locator('.graph-node')).toHaveCount(4)
    await expect(page.locator('.explanation')).toContainText('豹属的分类分支')
    await page.keyboard.press('Escape')
    await expect.poll(() => projection(page)).toEqual(saved)
  })

  test('分页取交集、排除不确定记录、切换地区，窄屏工具栏避开路径节点', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 320, height: 680 })
    const region = (id: string, presenceQualifier = 'reported') => ({ id, displayName: id, kind: 'country', presenceQualifier })
    const requests: string[] = []
    await page.route('**/api/v1/species/*/regions?**', route => {
      const url = new URL(route.request().url())
      requests.push(url.href)
      const tiger = decodeURIComponent(url.pathname).includes('虎')
      const items = url.searchParams.get('page') === '1'
        ? [region('中国'), region('蒙古', tiger ? 'uncertain' : 'reported')]
        : [region('印度'), region(tiger ? '泰国' : '吉尔吉斯斯坦')]
      return route.fulfill({ json: { data: { items, page: { total: 4 } } } })
    })
    await open(page, '虎', '雪豹', '猎豹')
    await expect(page.locator('.graph-node')).toHaveCount(8)
    expect(requests).toHaveLength(0)
    await page.getByRole('button', { name: '共同分布' }).click()
    const regions = page.getByRole('group', { name: '共同报告分布地区' })
    await expect(regions.getByRole('button')).toHaveText(['印度', '中国'])
    expect(requests).toHaveLength(6)
    await expect(page.locator('.explanation')).not.toContainText('共同报告分布')
    await expect(page.locator('.explanation')).not.toContainText('实际栖息地重叠')
    await expect(regions.getByRole('button', { pressed: true })).toHaveText('印度')
    const china = regions.getByRole('button', { name: '中国' })
    await expect(china).toHaveCSS('border-radius', '10px')
    await china.click()
    await expect(regions.getByRole('button', { pressed: true })).toHaveText('中国')
    await expect(page.getByLabel('中国，国家')).toBeVisible()
    await expect(page.locator('.graph-node')).toHaveCount(4)
    await expect(page.locator('.graph-edge.edge-active')).toHaveCount(3)
    const controls = await page.locator('.graph-controls').boundingBox()
    for (const dot of await page.locator('.node-dot').all()) {
      const box = (await dot.boundingBox())!
      expect(box.y).toBeGreaterThan(controls!.y + controls!.height)
    }
    const surface = (await page.locator('.graph-surface').boundingBox())!
    const panel = (await page.locator('.relationship-panel').boundingBox())!
    expect(surface.height).toBe(680)
    expect(panel.y + panel.height).toBeLessThanOrEqual(surface.y + surface.height)
    expect(panel.y).toBeGreaterThan(surface.y)
    await page.getByRole('button', { name: '分类路径' }).click()
    await expect(page.locator('.node-country')).toHaveCount(0)
    await expect(page.locator('.graph-node')).toHaveCount(8)
    await page.getByRole('button', { name: '退出关系路径探索' }).click()
    await expect(page.locator('.graph-node')).toHaveCount(graph.nodes.length)
  })

  test('共同分布复用加载动画，长列表隐藏滚动条且末项仍可选', async ({ page }) => {
    const response = Promise.withResolvers<void>()
    const items = Array.from({ length: 40 }, (_, i) => ({
      region: { id: String(i), displayName: `测试地区${i}`, kind: 'country' },
      reportedSpeciesCount: 1, uncertainSpeciesCount: 0,
    }))
    await page.route('**/api/v1/taxa/*/regions?**', async route => {
      await response.promise
      await route.fulfill({ json: { data: { items, page: { total: items.length } } } })
    })
    await page.getByLabel('猫科，科', { exact: true }).press('Shift+Enter')
    await page.getByLabel('豹属，属', { exact: true }).press('Shift+Enter')
    await action(page).click()
    await page.getByRole('button', { name: '共同分布' }).click()
    const panel = page.locator('.relationship-panel')
    await expect(panel.locator('.loading-spinner')).toBeVisible()
    await expect(panel).not.toContainText('正在查询共同分布地区')
    response.resolve()
    const list = panel.getByRole('group', { name: '共同报告分布地区' })
    await expect(list.getByRole('button')).toHaveCount(items.length)
    await expect(panel.locator('.loading-spinner')).toHaveCount(0)
    await expect(panel).not.toContainText('分类节点按其成员物种的报告汇总')
    await expect(list).toHaveCSS('scrollbar-width', 'none')
    const last = list.getByRole('button').last()
    await last.click()
    await expect(last).toHaveAttribute('aria-pressed', 'true')
    expect(await list.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
  })

  test('搜索添加的地区也可参与多选，保留分布限定并在退出时恢复地区视图', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const list = (items: unknown[]) => ({ data: { items, page: { total: items.length } } })
    await page.route('**/api/v1/regions?**', route => route.fulfill({
      json: list([{ id: 'CN', displayName: '中国', kind: 'country' }]),
    }))
    await page.route('**/api/v1/regions/CN/species?**', route => route.fulfill({
      json: list([{ id: route.request().url().includes('presence=reported') ? '雪豹' : '虎' }]),
    }))
    await page.keyboard.press('Control+k')
    await page.getByRole('combobox').fill('中国')
    await page.getByRole('option', { name: /中国/ }).click()
    await page.locator('.graph-node.node-country').locator('.node-dot').click({ button: 'right' })
    await node(page, '虎').press('Shift+Enter')
    await page.getByLabel('豹属，属', { exact: true }).press('Shift+Enter')
    const saved = await projection(page)
    await action(page).click()
    await expect(page.locator('.graph-node')).toHaveCount(3)
    await expect(page.locator('.edge-active')).toHaveCount(2)
    await expect(page.locator('.edge-uncertain')).toHaveCount(1)
    await page.keyboard.press('Escape')
    await expect.poll(() => projection(page)).toEqual(saved)
  })

  test('关闭时取消分布查询，旧结果不能覆盖新选择', async ({ page }) => {
    const slow = Promise.withResolvers<void>()
    const waiting = Promise.withResolvers<void>()
    await page.route('**/api/v1/species/*/regions?**', async route => {
      const url = decodeURIComponent(route.request().url())
      if (url.includes('雪豹')) {
        waiting.resolve()
        await slow.promise
      }
      const regions = url.includes('虎') ? ['中国', '印度'] : [url.includes('雪豹') ? '中国' : '印度']
      const items = regions.map(id => ({ id, displayName: id, kind: 'country', presenceQualifier: 'reported' }))
      await route.fulfill({ json: { data: { items, page: { total: items.length } } } })
    })
    await open(page, '虎', '雪豹')
    await page.getByRole('button', { name: '共同分布' }).click()
    await waiting.promise
    const aborted = page.waitForEvent('requestfailed', request => decodeURIComponent(request.url()).includes('/雪豹/regions'))
    await page.keyboard.press('Escape')
    await aborted
    slow.resolve()
    await open(page, '虎', '猎豹')
    await page.getByRole('button', { name: '共同分布' }).click()
    await expect(page.getByLabel('印度，国家')).toBeVisible()
    await expect(page.getByRole('group', { name: '共同报告分布地区' }).getByRole('button')).toHaveText(['印度'])
  })

  test('共同分布请求失败可以重试，无交集时明确提示', async ({ page }) => {
    let error = true
    await page.route('**/api/v1/species/*/regions?**', route => error
      ? route.fulfill({ status: 503 })
      : route.fulfill({ json: { data: { items: [], page: { total: 0 } } } }))
    await open(page, '虎', '猎豹')
    await page.getByRole('button', { name: '共同分布' }).click()
    await expect(page.locator('.explanation')).toContainText('加载失败')
    error = false
    await page.getByRole('button', { name: '重试' }).click()
    await expect(page.locator('.explanation p:last-child')).toHaveText('暂无共同报告分布地区')
    await page.keyboard.press('Control+k')
    await expect(page.locator('.relationship-panel')).toHaveCount(0)
    await expect(page.getByRole('dialog', { name: '全局搜索' })).toBeVisible()
  })
})
