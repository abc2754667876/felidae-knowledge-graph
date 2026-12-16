import { expect, test, type Page } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const fixture = (high: boolean) => fileURLToPath(new URL(`./fixtures/earth-${high ? '22k' : '4k'}.jpg`, import.meta.url))

const family = { id: 'family:felidae', rank: 'family', displayName: '猫科', scientificName: 'Felidae', nameEn: null, nameZh: '猫科' }
const subfamily = { id: 'subfamily:pantherinae', rank: 'subfamily', displayName: '豹亚科', scientificName: 'Pantherinae', nameEn: null, nameZh: '豹亚科' }
const genus = { id: 'genus:panthera', rank: 'genus', displayName: '豹属', scientificName: 'Panthera', nameEn: null, nameZh: '豹属' }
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
const snowLeopard = {
  ...tiger,
  id: 'mdd:leopard',
  displayName: '雪豹',
  scientificName: 'Panthera uncia',
  nameEn: 'Snow Leopard',
  nameZh: '雪豹',
}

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
                { ...snowLeopard, children: [] },
              ],
            },
          ],
        },
      ],
    },
  ],
}

async function setupRoutes(page: Page, enabled = true) {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: taxonomy } }))
  await page.route('**/api/v1/agent/status', route => route.fulfill({ json: { data: { enabled } } }))
  await page.route('https://felidae.oss-cn-beijing.aliyuncs.com/**', route => route.abort())
  await page.route('**/earth/*_marble.jpg', route =>
    route.fulfill({ path: fixture(route.request().url().includes('22k')), contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } }),
  )
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
  await page.route('**/api/v1/audio/bgm', route => route.abort())
  await page.route('**/api/v1/species/**', route => {
    const url = route.request().url()
    if (url.endsWith('/regions')) {
      return route.fulfill({ json: { data: { items: [], page: { number: 1, size: 20, total: 0 } } } })
    }
    if (url.endsWith('/reported-status')) {
      return route.fulfill({ json: { data: { speciesId: 'mdd:leopard', reportedStatus: null } } })
    }
    if (url.endsWith('/evidence')) {
      return route.fulfill({ json: { data: { items: [], page: { number: 1, size: 20, total: 0 } } } })
    }
    return route.fulfill({
      json: {
        data: {
          ...snowLeopard,
          taxonomyVersion: 'MDD-2.5',
          aliases: [],
          taxonomyPath: [family, subfamily, genus],
        },
      },
    })
  })
  await page.route('**/api/v1/taxa/**', route => {
    const url = route.request().url()
    if (url.endsWith('/stats')) {
      return route.fulfill({
        json: {
          data: {
            taxonId: family.id,
            taxonomyVersion: 'MDD-2.5',
            includeDomestic: true,
            counts: { subfamilies: 1, genera: 1, species: 2, wildSpecies: 2, domesticSpecies: 0, unknownDomesticSpecies: 0 },
            speciesByChild: [],
            reportedStatusCounts: [],
            missingReportedStatusCount: 0,
          },
        },
      })
    }
    if (url.includes('/species')) {
      return route.fulfill({
        json: {
          data: {
            items: [
              { ...tiger, reportedStatus: { code: 'EN' }, regionsSummary: { continents: [], reportedCountryCount: 1, uncertainCountryCount: 0, countryCount: 1 } },
              { ...snowLeopard, reportedStatus: { code: 'VU' }, regionsSummary: { continents: [], reportedCountryCount: 1, uncertainCountryCount: 0, countryCount: 1 } },
            ],
            page: { number: 1, size: 100, total: 2 },
          },
        },
      })
    }
    if (url.endsWith('/regions') || url.endsWith('/evidence')) {
      return route.fulfill({ json: { data: { items: [], page: { number: 1, size: 20, total: 0 } } } })
    }
    return route.fulfill({
      json: {
        data: {
          ...family,
          taxonomyVersion: 'MDD-2.5',
          parent: null,
          children: [],
          taxonomyPath: [],
        },
      },
    })
  })
}

async function waitForReady(page: Page) {
  await page.goto('/')
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(5)
}

function sseBody(frames: Array<{ event: string; data: unknown }>): string {
  return frames.map(f => `event: ${f.event}\ndata: ${JSON.stringify(f.data)}\n\n`).join('')
}

test.describe('猫科图谱智能体', () => {
  test('支持按钮、Ctrl/⌘+I 打开及 Esc 关闭', async ({ page }) => {
    await setupRoutes(page, true)
    await waitForReady(page)

    const toggle = page.getByRole('button', { name: '图谱智能体' })
    await toggle.click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    await expect(panel).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(panel).toHaveCount(0)

    await page.keyboard.press('Control+i')
    await expect(panel).toBeVisible()

    await panel.getByRole('button', { name: '关闭智能体' }).click()
    await expect(panel).toHaveCount(0)
  })

  test('流式展示回答、多节点高亮与点击实体跳转', async ({ page }) => {
    await setupRoutes(page, true)
    await page.route('**/api/v1/agent/chat', route => {
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sseBody([
          { event: 'status', data: { phase: 'tool_call', tool: 'compare_species', label: '正在横向对比物种特征与分布…' } },
          { event: 'action', data: { type: 'highlight_nodes', nodeIds: ['mdd:tiger', 'mdd:leopard'], focusNodeId: 'genus:panthera' } },
          { event: 'delta', data: { content: '**虎**与**雪豹**都属于豹属。' } },
          {
            event: 'done',
            data: {
              entities: [
                { id: 'mdd:tiger', type: 'Species', label: '虎', scientificName: 'Panthera tigris' },
                { id: 'mdd:leopard', type: 'Species', label: '雪豹', scientificName: 'Panthera uncia' },
              ],
              sources: ['MDD-2.5'],
            },
          },
        ]),
      })
    })

    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体' }).click()

    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    await panel.locator('.agent-starter').first().click()

    await expect(panel.locator('.agent-markdown strong').first()).toHaveText('虎')
    await expect(panel.getByText('数据依据：MDD-2.5')).toBeVisible()
    await expect(page.locator('.graph-node.node-active')).toHaveCount(2)

    await panel.getByRole('button', { name: /雪豹/ }).click()
    await expect(page.locator('.species-sidebar')).toBeVisible()
    await expect(page.locator('.species-sidebar h1')).toHaveText('雪豹')
  })

  test('支持 open_globe 联动打开分布地球', async ({ page }) => {
    await setupRoutes(page, true)
    await page.route('**/api/v1/agent/chat', route => {
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sseBody([
          { event: 'action', data: { type: 'open_globe', nodeId: 'family:felidae' } },
          { event: 'delta', data: { content: '已为你打开猫科全球分布地球。' } },
          { event: 'done', data: { entities: [], sources: ['MDD-2.5'] } },
        ]),
      })
    })

    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体' }).click()
    const input = page.getByLabel('向猫科图谱智能体提问')
    await input.fill('在地球上展示猫科全球分布')
    await input.press('Enter')

    await expect(page.getByRole('dialog', { name: /分布地球/ })).toBeVisible({ timeout: 15000 })
  })

  test('支持切换保护图谱、打开关系路径探索与物种对比面板', async ({ page }) => {
    await setupRoutes(page, true)
    let turn = 0
    await page.route('**/api/v1/agent/chat', route => {
      turn++
      if (turn === 1) {
        return route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sseBody([
            { event: 'action', data: { type: 'switch_graph', graphMode: 'conservation', nodeIds: ['mdd:tiger'] } },
            { event: 'delta', data: { content: '已为你切换到保护图谱并高亮虎。' } },
            { event: 'done', data: { entities: [], sources: ['MDD-2.5'] } },
          ]),
        })
      }
      if (turn === 2) {
        return route.fulfill({
          status: 200,
          contentType: 'text/event-stream; charset=utf-8',
          body: sseBody([
            { event: 'action', data: { type: 'open_path', nodeIds: ['mdd:tiger', 'mdd:leopard'] } },
            { event: 'delta', data: { content: '已展开虎和雪豹的分类亲缘路径。' } },
            { event: 'done', data: { entities: [], sources: ['MDD-2.5'] } },
          ]),
        })
      }
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sseBody([
          { event: 'action', data: { type: 'open_comparison', nodeIds: ['mdd:tiger', 'mdd:leopard'] } },
          { event: 'delta', data: { content: '已打开虎和雪豹的物种对比面板。' } },
          { event: 'done', data: { entities: [], sources: ['MDD-2.5'] } },
        ]),
      })
    })

    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体' }).click()
    const input = page.getByLabel('向猫科图谱智能体提问')

    await input.fill('看看保护图谱')
    await input.press('Enter')
    await expect(page.locator('.graph-page')).toHaveAttribute('data-graph-mode', 'conservation')
    await expect(page.locator('.graph-node.node-active')).toHaveCount(1)

    await input.fill('虎和雪豹是什么亲戚关系？')
    await input.press('Enter')
    await expect(page.getByRole('region', { name: '关系路径探索' })).toBeVisible()
    await page.getByRole('button', { name: '退出关系路径探索' }).click()

    await input.fill('对比虎和雪豹')
    await input.press('Enter')
    await expect(page.getByRole('region', { name: '物种对比' })).toBeVisible()
  })

  test('未配置模型与接口报错时给出友好提示且不破坏图谱', async ({ page }) => {
    await setupRoutes(page, false)
    await waitForReady(page)

    await page.getByRole('button', { name: '图谱智能体' }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    await expect(panel.getByRole('status')).toContainText('智能问答暂未开放')
    await expect(panel.getByLabel('向猫科图谱智能体提问')).toBeDisabled()

    await page.route('**/api/v1/agent/status', route => route.fulfill({ json: { data: { enabled: true } } }))
    await page.route('**/api/v1/agent/chat', route => {
      return route.fulfill({
        status: 429,
        json: { error: { code: 'rate_limited', message: '请求过于频繁，请稍后再试' } },
      })
    })

    await panel.getByRole('button', { name: '关闭智能体' }).click()
    await page.getByRole('button', { name: '图谱智能体' }).click()
    const input = page.getByLabel('向猫科图谱智能体提问')
    await expect(input).toBeEnabled()
    await input.fill('测试限流')
    await input.press('Enter')
    await expect(panel.getByRole('alert')).toHaveText('请求过于频繁，请稍后再试')
    await expect(page.locator('.graph-node')).toHaveCount(5)
  })

  test('流提前结束时保留已有文字并提示重试', async ({ page }) => {
    await setupRoutes(page, true)
    await page.route('**/api/v1/agent/chat', route => route.fulfill({
      contentType: 'text/event-stream',
      body: sseBody([{ event: 'delta', data: { content: '雪豹属于豹属。' } }]),
    }))
    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体' }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    await panel.locator('.agent-starter').first().click()
    await expect(panel.locator('.agent-markdown')).toContainText('雪豹属于豹属。')
    await expect(panel.getByRole('alert')).toHaveText('回答连接中断，请重试')
    await expect(panel.getByLabel('向猫科图谱智能体提问')).toBeEnabled()
  })

  test('探活失败与未配置分开提示并支持重新连接', async ({ page }) => {
    await setupRoutes(page, true)
    await page.route('**/api/v1/agent/status', route => route.fulfill({ status: 503, json: {} }))
    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体' }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    await expect(panel.getByRole('status')).toContainText('暂时无法连接')
    await page.route('**/api/v1/agent/status', route => route.fulfill({ json: { data: { enabled: true } } }))
    await panel.getByRole('button', { name: '重新连接' }).click()
    await expect(panel.getByRole('status')).toHaveCount(0)
    await expect(panel.getByLabel('向猫科图谱智能体提问')).toBeEnabled()
  })

  test('预设问题随场景动态变化并支持换一批', async ({ page }) => {
    await setupRoutes(page, true)
    await waitForReady(page)

    await page.getByRole('button', { name: '图谱智能体' }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    const starters = panel.locator('.agent-starter')
    await expect(starters).toHaveCount(4)

    const initialTexts = await starters.allInnerTexts()
    await panel.getByRole('button', { name: '换一批推荐问题' }).click()
    await expect(starters).toHaveCount(4)
    const refreshedTexts = await starters.allInnerTexts()
    expect(refreshedTexts).not.toEqual(initialTexts)

    await panel.getByRole('button', { name: '关闭智能体' }).click()
    await page.locator('.graph-node', { hasText: '雪豹' }).click()
    await expect(page.locator('.species-sidebar h1')).toHaveText('雪豹')

    await page.keyboard.press('Control+i')
    await expect(panel).toBeVisible()
    await expect(panel.locator('.agent-starters-title')).toContainText('雪豹')
    const contextualTexts = await starters.allInnerTexts()
    expect(contextualTexts.some(text => text.includes('雪豹'))).toBe(true)
  })

  test('移动端图谱智能体按钮不遮挡底部物种对比按钮', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await setupRoutes(page, true)
    await waitForReady(page)

    const fab = page.getByRole('button', { name: '图谱智能体' })
    await expect(fab).toBeVisible()
    const fabBox = (await fab.boundingBox())!
    const controlsBox = (await page.locator('.graph-controls').boundingBox())!
    expect(Math.abs(fabBox.x + fabBox.width / 2 - (controlsBox.x + controlsBox.width / 2))).toBeLessThan(1)
    expect(fabBox.y).toBeGreaterThanOrEqual(controlsBox.y + controlsBox.height + 12)
    expect(await fab.evaluate(element => element.closest('.graph-controls') === null)).toBe(true)
    expect(fabBox.y + fabBox.height).toBeLessThanOrEqual(667 - 16)

    await page.getByLabel('虎，物种', { exact: true }).locator('.node-dot').click({ button: 'right' })
    await page.getByLabel('雪豹，物种', { exact: true }).locator('.node-dot').click({ button: 'right' })

    const compare = page.getByRole('button', { name: '物种对比', exact: true })
    await expect(compare).toBeVisible()
    const actionsBox = (await compare.boundingBox())!
    const overlaps = fabBox.x < actionsBox.x + actionsBox.width && fabBox.x + fabBox.width > actionsBox.x &&
      fabBox.y < actionsBox.y + actionsBox.height && fabBox.y + fabBox.height > actionsBox.y
    expect(overlaps).toBe(false)

    await compare.click()
    await expect(page.getByRole('region', { name: '物种对比' })).toBeVisible()
  })
})
