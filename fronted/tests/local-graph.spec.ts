import { expect, test, type Page } from '@playwright/test'

const species = ['雪豹', '虎', '豹'].map((displayName, i) => ({
  id: 's:' + i, displayName, rank: 'species', children: [],
}))
const genus = { id: 'genus', displayName: '豹属', rank: 'genus', children: species }
const family = { id: 'family', displayName: '猫科', rank: 'family', children: [genus] }
const china = { id: 'iso:CN', type: 'Country', label: '中国' }
const asia = { id: 'asia', type: 'Continent', label: '亚洲' }

function graph(index: number) {
  const centerId = species[index]!.id
  const areas = index ? [china, { id: 'in', type: 'Country', label: '印度' }] : [china, asia]
  return { json: { data: {
    centerId,
    nodes: [
      { id: centerId, type: 'Species', label: species[index]!.displayName },
      { id: 'genus', type: 'Genus', label: '豹属' }, { id: 'family', type: 'Family', label: '猫科' }, ...areas,
    ],
    edges: [
      { source: centerId, target: 'genus', type: 'CHILD_OF' },
      { source: 'genus', target: 'family', type: 'CHILD_OF' },
      ...areas.map(area => ({ source: centerId, target: area.id, type: 'REPORTED_IN', presenceQualifier: 'reported' })),
      { source: centerId, target: china.id, type: 'REPORTED_IN', presenceQualifier: 'uncertain' },
    ],
  } } }
}

async function enter(page: Page) {
  await page.goto('/')
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false', { timeout: 10000 })
  await page.getByLabel('雪豹，物种').press('Enter')
  await page.getByRole('button', { name: '关系探索', exact: true }).click()
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'local')
  await expect(page.locator('.species-sidebar')).toHaveCount(0)
}

test.beforeEach(async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('https://felidae.oss-cn-beijing.aliyuncs.com/**', route => route.abort())
  await page.route('**/api/v1/**', route => route.abort())
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [family] } } }))
  await page.route('**/species/s%3A0/graph?include=taxonomy,regions', route => route.fulfill(graph(0)))
  await page.route('**/species/s%3A1/graph?include=taxonomy,regions', route => route.fulfill(graph(1)))
  await page.route('**/regions/*/species?*', route => {
    const url = new URL(route.request().url())
    const items = url.searchParams.get('presence') === 'reported' ? species.slice(0, 2) : species.slice(0, 1)
    return route.fulfill({ json: { data: { items, page: { total: items.length } } } })
  })
})

test('由物种进入，逐步展开地区和其他物种，收起时保留共享节点', async ({ page }) => {
  await enter(page)
  const explorer = page.getByRole('region', { name: '关系探索', exact: true })
  await expect(explorer.locator('strong')).toHaveText('雪豹关系探索')
  await expect(explorer.getByRole('button')).toHaveCount(1)
  await expect(explorer.getByRole('combobox')).toHaveCount(0)
  await expect(explorer.locator('.graph-control-icon')).toHaveCSS('mask-image', /svg/)
  await expect(page.locator('.edge-uncertain')).toHaveCount(1)
  await expect(page.locator('.graph-node.is-center')).toHaveAccessibleName('雪豹，物种')
  await expect(page.locator('.graph-node')).toHaveCount(4)
  await expect(page.locator('.graph-edge')).toHaveCount(4)
  const cn = page.getByLabel('中国，国家或地区')
  await cn.click()
  const tiger = page.getByLabel('虎，物种')
  await expect(tiger).toBeVisible()
  await expect(page.locator('.graph-edge')).toHaveCount(5)
  await tiger.click()
  await expect(page.getByLabel('印度，国家或地区')).toBeVisible()
  await page.getByLabel('亚洲，大洲').click()
  await expect(page.getByLabel('亚洲，大洲')).toHaveAttribute('aria-expanded', 'true')
  await cn.click()
  await expect(cn).toHaveAttribute('aria-expanded', 'false')
  await expect(tiger).toBeVisible()
  await page.getByLabel('亚洲，大洲').click()
  await expect(tiger).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(4)
  await page.getByRole('button', { name: '返回完整图谱' }).click()
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'taxonomy')
  await expect(page.locator('.graph-node')).toHaveCount(5)
  await expect(page.locator('.species-sidebar')).toHaveCount(0)
})

test('窄屏下固定节点并展开分类，Esc 退出', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  await enter(page)
  const cn = page.getByLabel('中国，国家或地区')
  await cn.click()
  const tiger = page.getByLabel('虎，物种')
  await tiger.click({ button: 'right', modifiers: ['Shift'] })
  await expect(tiger).toHaveClass(/node-pinned/)
  const position = await tiger.getAttribute('transform')
  const box = (await tiger.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 30, box.y + 30, { steps: 4 })
  await page.mouse.up()
  await expect(tiger).toHaveAttribute('transform', position!)
  await cn.click()
  await expect(cn).toHaveAttribute('aria-expanded', 'false')
  await expect(tiger).toBeVisible()
  await tiger.press('p')
  await expect(tiger).toHaveCount(0)
  await page.getByLabel('豹属，属').click()
  await expect(tiger).toBeVisible()
  await expect(page.getByLabel('猫科，科', { exact: true })).toBeVisible()
  await page.getByLabel('豹属，属').click()
  await expect(tiger).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'taxonomy')
  await expect(page.locator('.graph-surface')).toBeFocused()
})

test('加载失败可重试，收起上游后丢弃迟到的地区结果', async ({ page }) => {
  await page.route('**/species/s%3A0/graph?*', route => route.fulfill({ status: 503 }), { times: 1 })
  await enter(page)
  await expect(page.getByRole('alert')).toContainText('加载失败')
  await page.getByRole('button', { name: '重试' }).click()
  let release!: () => void
  const held = new Promise<void>(resolve => { release = resolve })
  await page.route('**/regions/iso%3ACN/species?*', async route => {
    await held
    await route.fallback()
  })
  const cn = page.getByLabel('中国，国家或地区')
  await cn.press('Enter')
  await expect(page.getByRole('status')).toContainText('正在加载中国')
  const cancelled = page.waitForEvent('requestfailed', req => req.url().includes('iso%3ACN/species'))
  await page.getByLabel('雪豹，物种').press('Enter')
  await cancelled
  release()
  await expect(page.locator('.graph-node')).toHaveCount(1)
  await page.getByLabel('雪豹，物种').click()
  await expect(cn).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.graph-node')).toHaveCount(4)
})

test('双击只定位镜头，不展开地区、不收起已展开的分类', async ({ page }) => {
  await enter(page)
  await page.clock.install()
  const cn = page.getByLabel('中国，国家或地区')
  const requests: string[] = []
  page.on('request', req => {
    if (req.url().includes('/regions/')) requests.push(req.url())
  })
  const focus = async (node: typeof cn) => {
    await node.dblclick()
    await page.clock.fastForward(600)
    const box = (await node.boundingBox())!
    const viewport = page.viewportSize()!
    expect(box.x + box.width / 2).toBeCloseTo(viewport.width / 2, 1)
    expect(box.y + box.height / 2).toBeCloseTo((viewport.height + 104) / 2, 1)
    await expect(page.locator('.species-sidebar')).toHaveCount(0)
  }
  await focus(cn)
  await expect(cn).toHaveAttribute('aria-expanded', 'false')
  expect(requests).toHaveLength(0)
  await page.getByRole('button', { name: '适应屏幕', exact: true }).click()
  const genus = page.getByLabel('豹属，属')
  await genus.click()
  await expect(genus).toHaveAttribute('aria-expanded', 'true')
  await focus(genus)
  await expect(genus).toHaveAttribute('aria-expanded', 'true')
  await expect(page.getByLabel('虎，物种')).toBeVisible()
})

test('左键拖动节点，右键或 Shift 加左键拖动旋转，均不切换分支，Shift 加右键切换固定', async ({ page }) => {
  await enter(page)
  const genus = page.getByLabel('豹属，属')
  const center = page.getByLabel('雪豹，物种')
  const drag = async (button: 'left' | 'right') => {
    const box = (await genus.boundingBox())!
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down({ button })
    await page.mouse.move(x + 65, y + 45, { steps: 5 })
    await page.mouse.up({ button })
  }
  const start = await genus.getAttribute('transform')
  const other = await center.getAttribute('transform')
  await drag('left')
  await expect(genus).not.toHaveAttribute('transform', start!)
  await expect(center).toHaveAttribute('transform', other!)
  const depth = await genus.getAttribute('data-depth')
  await drag('right')
  await expect(genus).not.toHaveAttribute('data-depth', depth!)
  const rotatedDepth = await genus.getAttribute('data-depth')
  await page.keyboard.down('Shift')
  await drag('left')
  await page.keyboard.up('Shift')
  await expect(genus).not.toHaveAttribute('data-depth', rotatedDepth!)
  await expect(page.locator('.node-picked')).toHaveCount(0)
  await expect(genus).not.toHaveClass(/node-pinned/)
  await genus.click({ button: 'right', modifiers: ['Shift'] })
  await expect(genus).toHaveClass(/node-pinned/)
  await genus.click({ button: 'right', modifiers: ['Shift'] })
  await expect(genus).not.toHaveClass(/node-pinned/)
  await expect(genus).toHaveAttribute('aria-expanded', 'false')
})

test('右键多选物种后打开对比，退出恢复局部图的视角和已展开分支', async ({ page }) => {
  await enter(page)
  const cn = page.getByLabel('中国，国家或地区')
  const snow = page.getByLabel('雪豹，物种')
  const tiger = page.getByLabel('虎，物种')
  await cn.click()
  await tiger.click({ button: 'right' })
  await expect(tiger).toHaveClass(/node-picked/)
  await expect(tiger).not.toHaveClass(/node-pinned/)
  await expect(page.locator('.selection-actions button')).toHaveCount(0)
  await cn.click({ button: 'right' })
  const compare = page.getByRole('button', { name: '物种对比', exact: true })
  await expect(compare).toBeDisabled()
  await snow.click({ button: 'right' })
  await expect(compare).toBeEnabled()
  await expect(compare.locator('.path-count')).toHaveText('2')
  await expect(page.locator('.relationship-toggle .path-count')).toHaveText('3')
  const before = await tiger.getAttribute('transform')
  await compare.click()
  const panel = page.getByRole('region', { name: '物种对比' })
  await expect(panel.getByRole('columnheader')).toHaveText(['对比维度', '虎', '雪豹'])
  await expect(page.locator('.node-picked')).toHaveCount(2)
  await page.keyboard.press('Escape')
  await expect(panel).toHaveCount(0)
  await expect(page.locator('.node-picked')).toHaveCount(0)
  await expect(cn).toHaveAttribute('aria-expanded', 'true')
  await expect(tiger).toHaveAttribute('transform', before!)
  await expect(page.getByRole('button', { name: '返回完整图谱' })).toBeVisible()
})

test('右键选择两个地区查看经物种相连的路径，退出后可取消和清空多选', async ({ page }) => {
  await enter(page)
  const cn = page.getByLabel('中国，国家或地区')
  const asia = page.getByLabel('亚洲，大洲')
  const path = page.getByRole('button', { name: '关系路径探索', exact: true })
  await cn.click({ button: 'right' })
  await asia.click({ button: 'right' })
  await expect(page.locator('.path-markers circle')).toHaveCount(2)
  await expect(path).toBeInViewport()
  await expect(page.getByRole('button', { name: '物种对比', exact: true })).toBeDisabled()
  await path.click()
  await expect(page.locator('.relationship-panel')).toContainText('中国、亚洲')
  await expect(page.locator('.graph-node')).toHaveCount(3)
  await expect(page.getByLabel('雪豹，物种')).toBeVisible()
  await expect(page.locator('.graph-edge')).toHaveCount(2)
  await expect(page.locator('.edge-uncertain')).toHaveCount(0)
  await cn.press('Enter')
  await page.getByRole('button', { name: '退出关系路径探索' }).click()
  await expect(cn).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.graph-node')).toHaveCount(4)
  await cn.press('Shift+Enter')
  await asia.click({ button: 'right' })
  await expect(path).toBeVisible()
  await asia.click({ button: 'right' })
  await expect(path).toHaveCount(0)
  await page.mouse.click(100, 200)
  await expect(page.locator('.node-picked')).toHaveCount(0)
  await cn.click({ button: 'right' })
  await page.keyboard.press('Escape')
  await expect(page.locator('.node-picked')).toHaveCount(0)
  await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'local')
})

test('收起分支时同步移除消失的多选节点，退出局部图时清空其余选择', async ({ page }) => {
  await enter(page)
  const cn = page.getByLabel('中国，国家或地区')
  await cn.click()
  await page.getByLabel('虎，物种').click({ button: 'right' })
  await page.getByLabel('雪豹，物种').click({ button: 'right' })
  await expect(page.locator('.selection-actions button')).toHaveCount(2)
  await cn.click()
  await expect(page.locator('.selection-actions button')).toHaveCount(0)
  await expect(page.locator('.node-picked')).toHaveCount(1)
  await page.getByRole('button', { name: '返回完整图谱' }).click()
  await expect(page.locator('.node-picked')).toHaveCount(0)
})
