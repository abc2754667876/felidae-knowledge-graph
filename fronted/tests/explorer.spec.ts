import { test, expect, type Page } from '@playwright/test'

const family = {
  id: 'family:felidae',
  rank: 'family',
  displayName: '猫科',
  scientificName: 'Felidae',
  nameEn: null,
  nameZh: '猫科',
}
const subfamily = {
  id: 'subfamily:pantherinae',
  rank: 'subfamily',
  displayName: '豹亚科',
  scientificName: 'Pantherinae',
  nameEn: null,
  nameZh: '豹亚科',
}
const genus = {
  id: 'genus:panthera',
  rank: 'genus',
  displayName: '豹属',
  scientificName: 'Panthera',
  nameEn: null,
  nameZh: '豹属',
}
const tiger = {
  id: 'mdd:tiger',
  rank: 'species',
  displayName: '虎',
  scientificName: 'Panthera tigris',
  nameEn: 'Tiger',
  nameZh: '虎',
  isDomestic: false,
  isExtinct: false,
}
const leopard = {
  ...tiger,
  id: 'mdd:leopard',
  displayName: '雪豹',
  scientificName: 'Panthera uncia',
  nameEn: 'Snow Leopard',
  nameZh: '雪豹',
}
const china = {
  id: 'iso3166:CN',
  kind: 'country',
  displayName: '中国',
  nameEn: 'China',
  iso2: 'CN',
}
const list = <T>(items: T[]) => ({
  items,
  page: { number: 1, size: 20, total: items.length },
})
const detail = (species = tiger) => ({
  ...species,
  authority: 'Linnaeus',
  authorityYear: '1758',
  typeLocality: null,
  taxonomyVersion: 'MDD-2.5',
  taxonomyPath: [family, subfamily, genus],
})
const taxonomy = {
  taxonomyVersion: 'MDD-2.5',
  items: [
    {
      ...family,
      children: [
        {
          ...subfamily,
          children: [
            {
              ...genus,
              children: [
                { ...tiger, children: [] },
                { ...leopard, children: [] },
              ],
            },
          ],
        },
      ],
    },
  ],
}

async function mockApi(page: Page) {
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url()),
      path = decodeURIComponent(url.pathname).replace('/api/v1', '')
    let data: unknown
    const species = path.includes('mdd:leopard') ? leopard : tiger
    if (path === '/taxonomy') data = taxonomy
    else if (path === '/species')
      data = list(
        url.searchParams.get('q')?.includes('不存在') ? [] : [tiger, leopard],
      )
    else if (path.endsWith('/graph')) {
      const include = url.searchParams.get('include') || 'taxonomy,regions'
      data = {
        centerId: species.id,
        truncated: false,
        nodes: [
          { id: species.id, type: 'Species', label: species.displayName },
          ...(include.includes('taxonomy')
            ? [{ id: genus.id, type: 'Genus', label: '豹属' }]
            : []),
          ...(include.includes('regions')
            ? [{ id: china.id, type: 'Country', label: '中国' }]
            : []),
        ],
        edges: [
          ...(include.includes('taxonomy')
            ? [{ source: species.id, target: genus.id, type: 'CHILD_OF' }]
            : []),
          ...(include.includes('regions')
            ? [
                {
                  source: species.id,
                  target: china.id,
                  type: 'REPORTED_IN',
                  presenceQualifier: 'uncertain',
                },
              ]
            : []),
        ],
      }
    } else if (path.endsWith('/reported-status'))
      data = {
        reportedStatus: {
          code: 'EN',
          rawValue: 'EN',
          asName: null,
          sourceSnapshot: 'IUCN via MDD',
        },
      }
    else if (path.endsWith('/evidence'))
      data = list([
        {
          statementId: 'st:1',
          sourceRecordId: 'r:1',
          releaseId: 'mdd:2.5',
          sourceId: 'source:mdd',
          predicate: 'REPORTED_IN',
          sourceName: 'Mammal Diversity Database',
          sourceUrl: 'https://example.org/source',
          citation: 'MDD',
          license: 'CC-BY-4.0',
        },
      ])
    else if (path.startsWith('/species/')) data = detail(species)
    else if (path === '/taxa/genus:panthera')
      data = { ...genus, parent: subfamily, children: [tiger, leopard] }
    else if (path === '/taxa/subfamily:pantherinae')
      data = { ...subfamily, parent: family, children: [genus] }
    else if (path === '/taxa/family:felidae')
      data = { ...family, parent: null, children: [subfamily] }
    else if (path.endsWith('/species')) data = list([tiger])
    else if (path.startsWith('/regions/')) data = china
    else
      return route.fulfill({
        status: 404,
        json: { error: { code: 'not_found' } },
      })
    await route.fulfill({ json: { data } })
  })
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
})

test('分类全景、节点键盘访问、分类分支和返回', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.graph-node')).toHaveCount(5)
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark')
  const genusNode = page.getByRole('button', {
    name: '豹属，属，查看详情',
    exact: true,
  })
  await genusNode.focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.node-title')).toHaveText('豹属')
  await page.getByRole('button', { name: '仅查看此分类分支' }).click()
  await expect(page.locator('.graph-node')).toHaveCount(3)
  await page.getByRole('button', { name: '返回分类全景' }).click()
  await expect(page.locator('.graph-node')).toHaveCount(5)
})

test('物种搜索、子图筛选、不确定分布、证据与地区反查', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('textbox', { name: '搜索物种名称或学名' }).fill('虎')
  await page.locator('.search-result').first().click()
  await expect(page.locator('.node-title')).toHaveText('虎')
  await expect(page.locator('.node-country')).toHaveCount(1)
  await expect(page.locator('.edge-uncertain')).toHaveCount(1)
  await expect(page.locator('.status-code')).toHaveText('EN')
  await page.getByRole('button', { name: '事实与证据' }).click()
  await expect(
    page.getByRole('link', { name: 'Mammal Diversity Database' }),
  ).toHaveAttribute('href', 'https://example.org/source')
  await page.getByRole('button', { name: '报告分布', exact: true }).click()
  await expect(page.locator('.node-country')).toHaveCount(0)
  await expect(
    page.getByRole('button', { name: '分类关系', exact: true }),
  ).toBeDisabled()
  await page.getByRole('button', { name: '报告分布', exact: true }).click()
  await expect(page.locator('.node-country')).toHaveCount(1)
  await page
    .getByRole('button', { name: '中国，国家，查看详情', exact: true })
    .focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('.node-title')).toHaveText('中国')
  await page.getByRole('button', { name: '查看该地区物种' }).click()
  await expect(page.locator('.child-link')).toContainText('虎')
})

test('主题切换后刷新仍保留，沉浸模式可用 Escape 退出', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '切换白色主题' }).click()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light')
  await page.getByRole('button', { name: '沉浸模式', exact: true }).click()
  await expect(page.locator('.explorer-panel')).toBeHidden()
  await expect(page.locator('.inspector-panel')).toBeHidden()
  await page.keyboard.press('Escape')
  await expect(page.locator('.explorer-panel')).toBeVisible()
  const shadows = await page
    .locator('body *')
    .evaluateAll(
      (elements) =>
        elements.filter(
          (el) =>
            getComputedStyle(el).boxShadow !== 'none' ||
            getComputedStyle(el).textShadow !== 'none',
        ).length,
    )
  expect(shadows).toBe(0)
})

test('网络失败显示重试，空搜索不显示旧结果', async ({ page }) => {
  let failures = 1
  await page.route('**/api/v1/taxonomy', (route) =>
    failures-- > 0
      ? route.fulfill({
          status: 503,
          json: { error: { code: 'database_unavailable' } },
        })
      : route.fallback(),
  )
  await page.goto('/')
  await expect(
    page.getByRole('heading', { name: '暂时无法加载图谱' }),
  ).toBeVisible()
  await page.getByRole('button', { name: '重新加载' }).click()
  await expect(page.locator('.graph-node')).toHaveCount(5)
  await page.getByRole('textbox', { name: '搜索物种名称或学名' }).fill('不存在')
  await expect(
    page.getByText('没有找到匹配物种，试试其他名称或学名。'),
  ).toBeVisible()
  await expect(page.locator('.search-result')).toHaveCount(0)
})

test('物种子图失败可重试，快速切换不会展示过期详情', async ({ page }) => {
  let failures = 1
  await page.route('**/api/v1/species/mdd%3Atiger/graph?*', (route) =>
    failures-- > 0
      ? route.fulfill({
          status: 503,
          json: { error: { code: 'database_unavailable' } },
        })
      : route.fallback(),
  )
  await page.route('**/api/v1/species/mdd%3Atiger', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 700))
    await route.fulfill({ json: { data: detail(tiger) } })
  })
  await page.goto('/')
  await page.locator('.quick-explore button').first().click()
  await expect(page.getByRole('alert')).toBeVisible()
  await page.getByRole('alert').getByRole('button', { name: '重试' }).click()
  await expect(page.locator('.node-country')).toHaveCount(1)
  await page.getByRole('textbox', { name: '搜索物种名称或学名' }).fill('豹')
  await page.locator('.search-result').nth(1).click()
  await expect(page.locator('.node-title')).toHaveText('雪豹')
  await expect(page.locator('.scientific-name')).toHaveText('Panthera uncia')
  await page.waitForTimeout(800)
  await expect(page.locator('.node-title')).toHaveText('雪豹')
  await expect(page.locator('.view-breadcrumb')).toContainText('雪豹')
})

test('移动端搜索与详情抽屉，不发生水平溢出', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('.graph-node')).toHaveCount(5)
  await page.getByRole('button', { name: '搜索与分类', exact: true }).click()
  await expect(page.locator('.explorer-panel')).toBeVisible()
  await page.getByRole('textbox', { name: '搜索物种名称或学名' }).fill('虎')
  await page.locator('.search-result').first().click()
  await expect(page.locator('.inspector-panel')).toBeVisible()
  await expect(page.locator('.explorer-panel')).toBeHidden()
  await expect(page.locator('.node-title')).toHaveText('虎')
  await page.getByRole('button', { name: '关闭节点详情' }).click()
  await expect(page.locator('.inspector-panel')).toBeHidden()
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true)
})

test('图谱缩放、节点拖拽和画布复位', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.graph-node')).toHaveCount(5)
  const initialZoom = await page.locator('.zoom-value').textContent()
  await page.getByRole('button', { name: '放大图谱' }).click()
  await expect(page.locator('.zoom-value')).not.toHaveText(initialZoom!)
  await page.getByRole('button', { name: '适应画布' }).click()
  await expect(page.locator('.zoom-value')).toHaveText(initialZoom!)
  const node = page.getByRole('button', {
    name: '豹属，属，查看详情',
    exact: true,
  })
  const original = await node.getAttribute('transform'),
    box = await node.boundingBox()
  expect(box).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + 15)
  await page.mouse.down()
  await page.mouse.move(box!.x + box!.width / 2 + 45, box!.y + 55, {
    steps: 6,
  })
  await page.mouse.up()
  await expect(node).not.toHaveAttribute('transform', original!)
  await expect(page.locator('.node-title')).toHaveCount(0)
})
