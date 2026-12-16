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
  await expect(page.locator('.graph-node.is-center')).toHaveAccessibleName('雪豹，物种')
  await expect(page.locator('.graph-node')).toHaveCount(4)
  await expect(page.locator('.graph-edge')).toHaveCount(4)
  const cn = page.getByLabel('中国，国家或地区')
  await cn.dblclick()
  const tiger = page.getByLabel('虎，物种')
  await expect(tiger).toBeVisible()
  await expect(page.locator('.graph-edge')).toHaveCount(5)
  await tiger.dblclick()
  await expect(page.getByLabel('印度，国家或地区')).toBeVisible()
  await page.getByLabel('亚洲，大洲').click()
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

test('窄屏下按类型筛选、固定节点并展开分类，Esc 退出', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 })
  await enter(page)
  const cn = page.getByLabel('中国，国家或地区')
  await cn.click()
  const tiger = page.getByLabel('虎，物种')
  await tiger.click()
  await page.getByRole('button', { name: '固定节点' }).click()
  await expect(tiger).toHaveClass(/node-pinned/)
  const position = await tiger.getAttribute('transform')
  const box = (await tiger.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + 30, box.y + 30, { steps: 4 })
  await page.mouse.up()
  await expect(tiger).toHaveAttribute('transform', position!)
  await cn.click()
  await expect(tiger).toBeVisible()
  await page.getByRole('button', { name: '不确定分布' }).click()
  await expect(page.locator('.edge-uncertain')).toHaveCount(0)
  await expect(cn).toBeVisible()
  await page.getByRole('button', { name: '报告分布', exact: true }).click()
  await expect(cn).toHaveCount(0)
  await tiger.press('Shift+Enter')
  await expect(tiger).toHaveCount(0)
  await page.getByLabel('豹属，属').dblclick()
  await expect(page.locator('.graph-node')).toHaveCount(5)
  await page.getByRole('button', { name: '分类', exact: true }).click()
  await expect(page.locator('.graph-node')).toHaveCount(1)
  await page.getByRole('button', { name: '分类', exact: true }).click()
  await expect(page.locator('.graph-node')).toHaveCount(5)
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
  await page.getByRole('button', { name: '展开关联' }).click()
  await expect(cn).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('.graph-node')).toHaveCount(4)
})
