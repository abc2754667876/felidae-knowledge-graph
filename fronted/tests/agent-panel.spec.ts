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
    await expect(panel).toBeHidden()

    await page.keyboard.press('Control+i')
    await expect(panel).toBeVisible()

    await panel.getByRole('button', { name: '关闭智能体' }).click()
    await expect(panel).toBeHidden()
  })

  test('流式展示回答、多节点高亮与点击实体跳转', async ({ page }) => {
    await setupRoutes(page, true)
    await page.route('**/api/v1/agent/chat', route => {
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream; charset=utf-8',
        body: sseBody([
          { event: 'delta', data: { content: '临时回答' } },
          { event: 'reset', data: {} },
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

    await expect(panel.locator('.agent-markdown')).toHaveText('虎与雪豹都属于豹属。')
    await expect(panel.locator('.agent-markdown strong').first()).toHaveText('虎')
    await expect(panel.getByText('数据依据：MDD-2.5')).toBeVisible()
    await expect(page.locator('.graph-node.node-active')).toHaveCount(2)

    await panel.getByRole('button', { name: /雪豹/ }).click()
    await expect(page.locator('.species-sidebar')).toBeVisible()
    await expect(page.locator('.species-sidebar h1')).toHaveText('雪豹')
  })

  test('从局部关系探索返回完整图谱高亮智能体目标，清除高亮后恢复筛选', async ({ page }) => {
    await setupRoutes(page)
    await page.route('**/taxa/*/regions?*', route => route.fulfill({
      json: { data: { items: [], page: { total: 0 } } },
    }))
    await page.route('**/species/*/graph?*', route => route.fulfill({
      json: { data: { centerId: tiger.id, nodes: [], edges: [] } },
    }))
    await page.route('**/api/v1/agent/chat', route => route.fulfill({
      contentType: 'text/event-stream',
      body: sseBody([
        { event: 'action', data: { type: 'highlight_nodes', nodeIds: [genus.id, snowLeopard.id] } },
        { event: 'done', data: { entities: [], sources: [] } },
      ]),
    }))
    await waitForReady(page)
    const filter = page.getByRole('button', { name: '图谱条件筛选' })
    await filter.click()
    await page.getByLabel('濒危 EN').check()
    await page.getByRole('button', { name: '应用筛选' }).click()
    const leopard = page.getByLabel('雪豹，物种', { exact: true })
    await expect(leopard).toHaveClass(/node-filtered/)
    await page.getByLabel('虎，物种', { exact: true }).press('Enter')
    await page.getByRole('button', { name: '关系探索', exact: true }).click()
    await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'local')
    await expect(leopard).toHaveCount(0)

    await page.keyboard.press('Control+i')
    await page.locator('.agent-starter').first().click()
    await expect(page.locator('main')).toHaveAttribute('data-graph-mode', 'taxonomy')
    await expect(page.locator('.graph-node.node-active:not(.node-filtered)')).toHaveCount(2)
    await expect(page.locator('.edge-active:not(.edge-muted)')).toHaveCount(1)
    await page.getByLabel('向猫科图谱智能体提问').press('Escape')
    await expect(page.locator('.agent-panel')).toBeHidden()
    await page.locator('.graph-surface').click({ position: { x: 100, y: 180 } })
    await expect(page.locator('.graph-node.node-active')).toHaveCount(0)
    await expect(filter).toHaveText('1')
    await expect(leopard).toHaveClass(/node-filtered/)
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
          { event: 'done', data: { entities: [{ id: family.id, type: 'Family', label: '猫科', scientificName: 'Felidae' }], sources: ['MDD-2.5'] } },
        ]),
      })
    })

    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体' }).click()
    const input = page.getByLabel('向猫科图谱智能体提问')
    await input.fill('在地球上展示猫科全球分布')
    await input.press('Enter')

    await expect(page.getByRole('dialog', { name: /分布地球/ })).toBeVisible({ timeout: 15000 })
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    await expect(panel).toBeVisible()
    await expect(panel.locator('.agent-markdown')).toContainText('已为你打开')
    await expect(panel).toHaveJSProperty('isConnected', true)
    await expect(page.locator('.distribution-globe .agent-panel')).toBeVisible()
    await expect(panel.locator('.agent-resize-handle').first()).toHaveCSS('width', '22px')
    expect(await panel.locator('.agent-entity-chip').evaluate(el => el.clientWidth)).toBeGreaterThan(60)
    expect(await panel.locator('.agent-send-btn').evaluate(el => el.clientWidth)).toBeGreaterThan(44)
    await panel.getByLabel('向猫科图谱智能体提问').fill('继续查看分布')
    await panel.getByLabel('清空对话').click()
    await expect(panel.locator('.agent-starter')).toHaveCount(4)
    expect(await panel.locator('.agent-starter').evaluateAll(items => items.every(el =>
      el.clientWidth > 44 && el.scrollHeight <= el.clientHeight && el.scrollWidth <= el.clientWidth,
    ))).toBe(true)
  })

  test('开关分布地球保留回答的阅读位置和底部位置', async ({ page }) => {
    await setupRoutes(page)
    await page.route('**/species/*/regions?*', route => route.fulfill({
      json: { data: {
        items: [{ id: 'iso3166:CN', kind: 'country', iso2: 'CN', displayName: '中国', presenceQualifier: 'reported' }],
        page: { number: 1, size: 100, total: 1 },
      } },
    }))
    await page.route('**/api/v1/agent/chat', route => route.fulfill({
      contentType: 'text/event-stream',
      body: sseBody([
        { event: 'delta', data: { content: '雪豹属于豹属。\n\n'.repeat(45) } },
        { event: 'done', data: { entities: [], sources: ['MDD-2.5'] } },
      ]),
    }))
    await waitForReady(page)
    await page.getByLabel('雪豹，物种', { exact: true }).press('Enter')
    const openGlobe = page.getByRole('button', { name: '在地球上查看雪豹的分布' })
    await expect(openGlobe).toBeVisible()
    await page.getByRole('button', { name: '图谱智能体' }).click()
    await page.locator('.agent-starter').first().click()
    await expect(page.locator('.agent-sources')).toBeVisible()
    const thread = page.locator('.agent-thread')
    const top = () => thread.evaluate(el => el.scrollTop)
    const bottom = await thread.evaluate(el => el.scrollHeight - el.clientHeight)
    expect(bottom).toBeGreaterThan(500)
    for (const [before, inside] of [[bottom, 230], [150, bottom]] as const) {
      await thread.evaluate((el, y) => { el.scrollTop = y }, before)
      await openGlobe.click()
      await expect(page.locator('.distribution-globe .agent-thread')).toBeVisible()
      await expect.poll(top).toBe(before)
      await thread.evaluate((el, y) => { el.scrollTop = y }, inside)
      await page.getByRole('button', { name: '关闭分布地球' }).click()
      await expect(page.locator('.graph-page > .agent-panel .agent-thread')).toBeVisible()
      await expect.poll(top).toBe(inside)
    }
  })

  test('关闭重开保留对话、草稿、滚动位置和窗口尺寸，新对话按钮才会清空', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await setupRoutes(page, true)
    let requests = 0
    await page.route('**/api/v1/agent/chat', route => {
      requests++
      return route.fulfill({ contentType: 'text/event-stream', body: sseBody([
        { event: 'delta', data: { content: Array.from({ length: 35 }, (_, i) => `第 ${i + 1} 条：雪豹属于豹属。`).join('\n\n') } },
        { event: 'done', data: { entities: [], sources: ['MDD-2.5'] } },
      ]) })
    })
    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体', exact: true }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    const input = panel.getByLabel('向猫科图谱智能体提问')
    await input.fill('介绍雪豹')
    await input.press('Enter')
    await expect(panel.locator('.agent-markdown')).toContainText('第 35 条')
    await expect(panel.getByRole('button', { name: '停止', exact: true })).toHaveCount(0)
    await input.fill('尚未发送的草稿')
    const header = (await panel.locator('.agent-header').boundingBox())!
    await page.mouse.move(header.x + 120, header.y + 22)
    await page.mouse.down()
    await page.mouse.move(header.x + 360, header.y - 158, { steps: 6 })
    await page.mouse.up()
    const handle = (await panel.getByRole('button', { name: '从右下角调整智能体窗口大小' }).boundingBox())!
    await page.mouse.move(handle.x + 11, handle.y + 11)
    await page.mouse.down()
    await page.mouse.move(handle.x + 131, handle.y + 91, { steps: 6 })
    await page.mouse.up()
    const frame = (await panel.boundingBox())!
    await panel.locator('.agent-thread').evaluate(el => { el.scrollTop = 150 })
    await panel.evaluate(el => el.setAttribute('data-retained-instance', 'yes'))
    const reset = panel.getByRole('button', { name: '清空对话', exact: true })
    await expect(reset).toHaveText('')
    await expect(reset.locator('.graph-control-icon')).toBeVisible()
    await panel.getByRole('button', { name: '关闭智能体', exact: true }).click()
    await expect(page.locator('.agent-panel')).toBeHidden()
    await expect(page.locator('.agent-panel')).toHaveCount(1)
    await page.keyboard.press('Control+i')
    await expect(panel).toHaveAttribute('data-retained-instance', 'yes')
    await expect(input).toHaveValue('尚未发送的草稿')
    await expect(panel.locator('.agent-markdown')).toContainText('第 35 条')
    await expect(panel).toHaveCSS('transform', 'none')
    expect(await panel.boundingBox()).toEqual(frame)
    await expect.poll(() => panel.locator('.agent-thread').evaluate(el => el.scrollTop)).toBe(150)
    expect(requests).toBe(1)
    await reset.click()
    await expect(panel.locator('.agent-messages')).toHaveCount(0)
    await expect(input).toHaveValue('')
    await expect(panel.locator('.agent-starter')).toHaveCount(4)
    expect(await panel.boundingBox()).toEqual(frame)
  })

  test('四角均可缩放，标题栏可移动，窗口始终保持在屏幕内', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await setupRoutes(page, true)
    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体', exact: true }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    const header = (await panel.locator('.agent-header').boundingBox())!
    await page.mouse.move(header.x + 100, header.y + 24)
    await page.mouse.down()
    await page.mouse.move(header.x + 300, header.y - 126, { steps: 6 })
    await page.mouse.up()
    for (const [corner, dx, dy] of [['左上', 24, 20], ['右上', 28, -20], ['左下', -24, 28], ['右下', 28, 28]] as const) {
      const before = (await panel.boundingBox())!
      const handle = (await panel.getByRole('button', { name: `从${corner}角调整智能体窗口大小` }).boundingBox())!
      await page.mouse.move(handle.x + 11, handle.y + 11)
      await page.mouse.down()
      await page.mouse.move(handle.x + 11 + dx, handle.y + 11 + dy, { steps: 4 })
      await page.mouse.up()
      const after = (await panel.boundingBox())!
      expect(after.width).toBeCloseTo(before.width + (corner.includes('左') ? -dx : dx), 0)
      expect(after.height).toBeCloseTo(before.height + (corner.includes('上') ? -dy : dy), 0)
    }
    const southeast = panel.getByRole('button', { name: '从右下角调整智能体窗口大小' })
    const beforeKeyboard = (await panel.boundingBox())!
    await southeast.focus()
    await southeast.press('ArrowRight')
    await expect.poll(async () => (await panel.boundingBox())!.width).toBe(beforeKeyboard.width + 16)
    await page.setViewportSize({ width: 375, height: 667 })
    await expect.poll(async () => { const box = (await panel.boundingBox())!; return box.x + box.width }).toBeLessThanOrEqual(363)
    const mobile = (await panel.boundingBox())!
    expect(mobile.x).toBeGreaterThanOrEqual(12)
    expect(mobile.y).toBeGreaterThanOrEqual(12)
    expect(mobile.x + mobile.width).toBeLessThanOrEqual(363)
    expect(mobile.y + mobile.height).toBeLessThanOrEqual(655)
    await page.setViewportSize({ width: 1440, height: 1000 })
    await expect.poll(async () => (await panel.boundingBox())!.width).toBe(beforeKeyboard.width + 16)
  })

  test('关闭窗口不会取消正在进行的回答，重开后继续同一段对话', async ({ page }) => {
    await setupRoutes(page, true)
    let finish!: () => void
    let started!: () => void
    const released = new Promise<void>(resolve => { finish = resolve })
    const requested = new Promise<void>(resolve => { started = resolve })
    let requests = 0
    await page.route('**/api/v1/agent/chat', async route => {
      requests++
      started()
      await released
      await route.fulfill({ contentType: 'text/event-stream', body: sseBody([
        { event: 'delta', data: { content: '雪豹属于豹属，回答已在后台完成。' } },
        { event: 'done', data: { entities: [], sources: ['MDD-2.5'] } },
      ]) })
    })
    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体', exact: true }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    const input = panel.getByLabel('向猫科图谱智能体提问')
    await input.fill('请介绍雪豹')
    await input.press('Enter')
    await requested
    await expect(panel.locator('.agent-status')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    await expect(panel.locator('.agent-status')).toHaveCSS('border-width', '0px')
    await panel.getByRole('button', { name: '关闭智能体', exact: true }).click()
    await expect(page.locator('.agent-panel')).toBeHidden()
    finish()
    await expect(page.locator('.agent-panel .agent-markdown')).toContainText('回答已在后台完成')
    await page.keyboard.press('Control+i')
    await expect(panel).toBeVisible()
    await expect(panel.locator('.agent-user-bubble')).toHaveText('请介绍雪豹')
    await expect(panel.locator('.agent-markdown')).toContainText('回答已在后台完成')
    expect(requests).toBe(1)
  })

  test('操作搜索和图谱不会自动关闭窗口，搜索弹窗上方仍可编辑智能体', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await setupRoutes(page, true)
    await waitForReady(page)
    await page.getByRole('button', { name: '图谱智能体', exact: true }).click()
    const panel = page.getByRole('region', { name: '猫科图谱智能体' })
    const input = panel.getByLabel('向猫科图谱智能体提问')
    await input.fill('保留草稿')
    await page.keyboard.press('Control+k')
    const search = page.getByRole('dialog', { name: '全局搜索', exact: true })
    await expect(search).toBeVisible()
    await expect(panel).toBeVisible()
    await expect.poll(() => panel.evaluate(el => el.matches(':popover-open'))).toBe(true)
    await input.fill('搜索打开时继续编辑')
    const point = (await panel.boundingBox())!
    expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x + 40, y + 30)?.closest('.agent-panel'), point)).toBe(true)
    await search.getByRole('combobox').focus()
    await page.keyboard.press('Escape')
    await expect(search).toHaveCount(0)
    await expect(panel).toBeVisible()
    await expect(input).toHaveValue('搜索打开时继续编辑')
    await page.locator('.graph-surface').focus()
    await page.keyboard.press('Escape')
    await expect(panel).toBeVisible()
    await input.focus()
    await page.keyboard.press('Escape')
    await expect(panel).toBeHidden()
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

    expect(await starters.evaluateAll(items => items.some(el => el.clientWidth < el.parentElement!.clientWidth))).toBe(true)
    const initialTexts = await starters.allInnerTexts()
    await panel.getByRole('button', { name: '换一批推荐问题' }).click()
    await expect(starters).toHaveCount(4)
    const refreshedTexts = await starters.allInnerTexts()
    expect(refreshedTexts).not.toEqual(initialTexts)

    await panel.getByRole('button', { name: '关闭智能体' }).click()
    await page.locator('.graph-node', { hasText: '雪豹' }).click()
    await expect(page.locator('.species-sidebar h1')).toHaveText('雪豹')

    await page.getByRole('button', { name: '图谱智能体' }).click()
    await expect(panel).toBeVisible()
    await expect(panel.locator('.agent-starters-title')).toContainText('雪豹')
    const contextualTexts = await starters.allInnerTexts()
    expect(contextualTexts.some(text => text.includes('雪豹'))).toBe(true)
  })

  test('移动端打开物种侧栏后仍可点击智能体入口', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 })
    await setupRoutes(page)
    await waitForReady(page)
    await page.getByLabel('雪豹，物种', { exact: true }).press('Enter')
    await expect(page.locator('.species-sidebar h1')).toHaveText('雪豹')
    await page.getByRole('button', { name: '图谱智能体' }).click()
    await expect(page.locator('.agent-starters-title')).toContainText('雪豹')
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
