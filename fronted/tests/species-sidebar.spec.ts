import { test, expect, type Page } from '@playwright/test'
import { prepareAudioGraph } from './helpers/graphAudio'

const tiger = 'mdd:1005982', leopard = 'mdd:1006019'
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6XcAAAAASUVORK5CYII=', 'base64')
const taxon = (id: string, name: string) => ({ id, rank: 'species', displayName: name, scientificName: id === tiger ? 'Panthera tigris' : 'Panthera pardus', children: [] })
const details = (id: string) => ({ ...taxon(id, id === tiger ? '虎' : '豹'), nameZh: id === tiger ? '虎' : '豹', nameEn: 'Tiger', aliases: ['老虎'], authority: 'Linnaeus', authorityYear: '1758', typeLocality: 'Asia', taxonomyPath: [{ displayName: '猫科' }, { displayName: '豹属' }], taxonomyVersion: 'MDD-2.5', taxonomyNotes: '分类备注原文', subspeciesRaw: '亚种原文内容', isDomestic: false, isExtinct: false })
const pageData = (items: unknown[], total = items.length, number = 1) => ({ items, page: { number, size: 100, total } })
async function setup(page: Page, override?: (url: URL) => object | undefined) {
  const calls: string[] = []
  await page.route('**/api/v1/**', async route => {
    const url = new URL(route.request().url())
    if (url.pathname.includes('/species/')) calls.push(url.pathname + url.search)
    const custom = override?.(url)
    if (custom) return route.fulfill({ json: { data: custom } })
    if (url.pathname.endsWith('/taxonomy')) return route.fulfill({ json: { data: { items: [{ id: 'family:felidae', rank: 'family', displayName: '猫科', children: [taxon(tiger, '虎'), taxon(leopard, '豹')] }] } } })
    if (url.pathname.endsWith('/regions')) return route.fulfill({ json: { data: pageData([{ id: 'CN', displayName: '中国', presenceQualifier: 'reported' }, { id: 'XX', displayName: '待确认地区', presenceQualifier: 'uncertain' }]) } })
    if (url.pathname.endsWith('/reported-status')) return route.fulfill({ json: { data: { reportedStatus: { code: 'EN', rawValue: 'Endangered', asName: '旧学名限定', taxonNameAtSource: '来源旧学名', sourceSnapshot: 'MDD 快照', sourceVersion: '2.5' } } } })
    if (url.pathname.endsWith('/evidence')) return route.fulfill({ json: { data: pageData([{ statementId: 's1', predicate: url.searchParams.get('predicate') || 'scientificName', valueString: 'Panthera tigris', sourceName: 'MDD', sourceId: 'mdd', sourceRecordId: 'record:1', releaseId: 'mdd:2.5', sourceUrl: 'https://example.com/source', citation: '来源引文', license: 'CC BY' }]) } })
    if (url.pathname.includes('/species/')) return route.fulfill({ json: { data: details(decodeURIComponent(url.pathname.split('/').at(-1)!)) } })
    return route.abort()
  })
  await page.route('https://felidae.oss-cn-beijing.aliyuncs.com/**', route => route.fulfill({ body: image, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
  await page.goto('/')
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(3)
  return calls
}
const select = (page: Page, name = '虎') => page.getByLabel(`${name}，物种`, { exact: true }).press('Enter')

test('侧边栏左缘悬停显示拖动柄，拖动改变宽度并在重开和刷新后恢复', async ({ page }) => {
  await setup(page)
  await select(page)
  const sidebar = page.getByRole('complementary')
  const handle = page.getByRole('separator', { name: '调整侧边栏宽度' })
  await expect(sidebar).not.toHaveClass(/enter-active/)
  const graphBox = await page.locator('.graph-surface').boundingBox()
  const initial = (await sidebar.boundingBox())!
  expect(initial.width).toBeCloseTo(page.viewportSize()!.width / 3, 0)
  await expect.poll(() => handle.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('0')
  await handle.hover()
  await expect.poll(() => handle.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('0.6')
  const grip = (await handle.boundingBox())!
  await page.mouse.move(grip.x + 5, grip.y + grip.height / 2)
  await page.mouse.down()
  await page.mouse.move(grip.x - 175, grip.y + grip.height / 2, { steps: 8 })
  await expect(sidebar).toHaveClass(/is-resizing/)
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(initial.width + 180, 0)
  await page.mouse.up()
  await expect(sidebar).not.toHaveClass(/is-resizing/)
  const width = (await sidebar.boundingBox())!.width
  expect(await page.locator('.graph-surface').boundingBox()).toEqual(graphBox)
  await page.mouse.move(400, 100)
  await expect.poll(() => handle.evaluate(el => getComputedStyle(el, '::after').opacity)).toBe('0')
  await sidebar.getByRole('button', { name: '关闭物种详情' }).click()
  await expect(sidebar).toHaveCount(0)
  await select(page, '豹')
  await expect(sidebar).not.toHaveClass(/enter-active/)
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(width, 0)
  await page.reload()
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  await select(page)
  await expect(sidebar).not.toHaveClass(/enter-active/)
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(width, 0)
  await page.screenshot({ path: 'test-results/species-sidebar-resized.png' })
})

test('调整宽度支持键盘、拖动边界和窄屏适配，取消拖动后清除拖动状态', async ({ page }) => {
  await setup(page)
  await select(page)
  const sidebar = page.getByRole('complementary')
  const handle = page.getByRole('separator', { name: '调整侧边栏宽度' })
  await expect(sidebar).not.toHaveClass(/enter-active/)
  await handle.focus()
  const initial = (await sidebar.boundingBox())!.width
  await handle.press('ArrowLeft')
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(initial + 24, 0)
  await handle.press('Home')
  await expect(sidebar).toHaveCSS('width', '320px')
  await handle.press('End')
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(Math.floor(page.viewportSize()!.width * .92), 0)
  const grip = (await handle.boundingBox())!
  const y = grip.y + grip.height / 2
  await page.mouse.move(grip.x + 5, y)
  await page.mouse.down()
  await page.mouse.move(page.viewportSize()!.width - 1, y)
  await expect(sidebar).toHaveCSS('width', '320px')
  await page.mouse.move(0, y)
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(Math.floor(page.viewportSize()!.width * .92), 0)
  await handle.dispatchEvent('pointercancel', { pointerId: 1 })
  await page.mouse.up()
  await expect(sidebar).not.toHaveClass(/is-resizing/)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThanOrEqual(390 * .92)
  await handle.focus()
  await handle.press('Home')
  await handle.press('ArrowRight')
  await expect(sidebar).toHaveCSS('width', '320px')
  await page.getByRole('button', { name: '关闭物种详情' }).click()
  await expect(sidebar).toHaveCount(0)
  await select(page)
  await expect(sidebar).toHaveCSS('width', '320px')
})

test('大图从当前照片打开，保持原比例并支持循环切换、键盘和关闭后恢复焦点', async ({ page }) => {
  await setup(page)
  await page.route('**/images/1006019/*.jpg', route => {
    const portrait = route.request().url().endsWith('/2.jpg')
    return route.fulfill({ contentType: 'image/svg+xml', body: `<svg xmlns="http://www.w3.org/2000/svg" width="${portrait ? 600 : 1200}" height="${portrait ? 1200 : 600}"><rect width="100%" height="100%" fill="tan"/></svg>`, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await select(page, '豹')
  const gallery = page.locator('.species-gallery')
  await gallery.getByRole('button', { name: '下一张照片' }).click()
  await expect(gallery.getByRole('img')).toHaveAttribute('alt', '豹，第 2 张照片')
  const currentSrc = await gallery.getByRole('img').getAttribute('src')
  await gallery.getByRole('button', { name: '查看大图' }).click()
  const viewer = page.getByRole('dialog', { name: '豹大图预览' })
  await expect(viewer.getByRole('img')).toHaveAttribute('src', currentSrc!)
  const portrait = (await viewer.getByRole('img').boundingBox())!
  expect(portrait.width / portrait.height).toBeCloseTo(.5, 2)
  expect(portrait.height).toBeLessThanOrEqual(page.viewportSize()!.height)
  expect(await viewer.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter)).toBe('blur(12px)')
  await viewer.getByRole('button', { name: '下一张照片' }).click()
  await expect(viewer.getByRole('img')).toHaveAttribute('alt', '豹，第 1 张照片')
  const landscape = (await viewer.getByRole('img').boundingBox())!
  expect(landscape.width / landscape.height).toBeCloseTo(2, 2)
  await page.keyboard.press('ArrowLeft')
  await expect(viewer.getByRole('img')).toHaveAttribute('alt', '豹，第 2 张照片')
  await page.keyboard.press('ArrowRight')
  await expect(viewer.getByRole('img')).toHaveAttribute('alt', '豹，第 1 张照片')
  await page.keyboard.press('Escape')
  await expect(viewer).not.toBeVisible()
  await expect(page.getByRole('complementary')).toBeVisible()
  await expect(gallery.getByRole('button', { name: '查看大图' })).toBeFocused()
  await expect(gallery.getByRole('img')).toHaveAttribute('alt', '豹，第 1 张照片')
  await gallery.getByRole('button', { name: '查看大图' }).click()
  await viewer.getByRole('button', { name: '关闭大图' }).click()
  await expect(viewer).not.toBeVisible()
})

test('移动端单张大图隐藏切换按钮，点击背景关闭且不关闭侧边栏', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await setup(page)
  await select(page)
  await page.getByRole('button', { name: '查看大图' }).click()
  const viewer = page.getByRole('dialog')
  await expect(viewer.getByRole('img')).toBeInViewport({ ratio: 1 })
  await expect(viewer.getByRole('button', { name: '下一张照片' })).toHaveCount(0)
  await expect(viewer.getByRole('button', { name: '上一张照片' })).toHaveCount(0)
  await page.keyboard.press('ArrowRight')
  await expect(viewer).toContainText('1 / 1')
  await viewer.click({ position: { x: 8, y: 100 } })
  await expect(viewer).not.toBeVisible()
  await expect(page.getByRole('complementary')).toBeVisible()
})

test('点击首屏仅三个接口，浮层保留图谱尺寸，来源按需展开，关闭和重新打开', async ({ page }) => {
  const calls = await setup(page)
  const graphBox = await page.locator('.graph-surface').boundingBox()
  await page.getByLabel('虎，物种', { exact: true }).locator('.node-dot').click()
  const sidebar = page.getByRole('complementary')
  await expect(sidebar).toHaveClass(/species-sidebar-enter-active/)
  await expect(sidebar.getByRole('heading', { name: '虎', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('heading', { name: '报告分布（2）', exact: true })).toBeVisible()
  const conservation = sidebar.getByRole('region', { name: '保护状态', exact: true })
  await expect(conservation.getByRole('heading', { name: '保护状态', exact: true })).toBeVisible()
  await expect(conservation).toContainText('EN 濒危')
  await expect(conservation.locator('dl')).toHaveCount(0)
  await expect(sidebar).toContainText('亚种原文内容')
  const reportedRegions = sidebar.getByRole('group', { name: '报告分布', exact: true })
  const uncertainRegions = sidebar.getByRole('group', { name: '不确定分布', exact: true })
  await expect(reportedRegions.locator('.region-chip')).toHaveText(['中国'])
  await expect(uncertainRegions.locator('.region-chip')).toHaveText(['待确认地区'])
  const chipBackground = await reportedRegions.locator('.region-chip').evaluate(el => getComputedStyle(el).backgroundColor)
  await expect(uncertainRegions.locator('.region-chip')).toHaveCSS('background-color', chipBackground)
  expect(calls).toHaveLength(3)
  expect(await page.locator('.graph-surface').boundingBox()).toEqual(graphBox)
  await expect(sidebar).not.toHaveClass(/enter-active/)
  await page.screenshot({ path: 'test-results/species-sidebar-desktop.png' })
  const box = (await sidebar.boundingBox())!
  expect(box.width).toBeCloseTo(graphBox!.width / 3, 0)
  await expect(sidebar).toHaveCSS('border-left-width', '0px')
  await expect(sidebar).toHaveCSS('border-top-left-radius', '28px')
  await expect(sidebar).toHaveCSS('backdrop-filter', 'blur(32px) saturate(1.35)')
  await sidebar.getByRole('button', { name: '查看来源与事实证据' }).click()
  const titleSize = await conservation.getByRole('heading').evaluate(el => getComputedStyle(el).fontSize)
  await expect(sidebar.getByRole('button', { name: '查看来源与事实证据' })).toHaveCSS('font-size', titleSize)
  await expect(sidebar.getByRole('combobox')).toHaveCount(0)
  await expect(sidebar.getByRole('link', { name: 'MDD' })).toBeVisible()
  expect(calls.filter(url => url.includes('/evidence'))).toHaveLength(1)
  expect(calls.find(url => url.includes('/evidence'))).not.toContain('predicate=')
  await expect(sidebar.locator('.evidence-card h3')).toHaveText('学名')
  await sidebar.getByRole('button', { name: '关闭物种详情' }).click()
  await expect(sidebar).toHaveClass(/species-sidebar-leave-active/)
  await expect(sidebar).toHaveCount(0)
  await select(page)
  await expect(sidebar).toBeVisible()
  await sidebar.getByRole('button', { name: '关闭物种详情' }).focus()
  await page.keyboard.press('Escape')
  await expect(sidebar).toHaveCount(0)
})

test('快速切换物种不会被旧响应覆盖，单个接口失败不影响其他资料，支持重试', async ({ page }) => {
  await setup(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v1/species/mdd%3A1005982', async route => {
    await pending
    await route.fulfill({ json: { data: details(tiger) } }).catch(() => {})
  })
  let fail = true
  await page.route('**/api/v1/species/mdd%3A1006019/regions?**', route => fail ? route.fulfill({ status: 503 }) : route.fulfill({ json: { data: pageData([]) } }))
  await select(page)
  await expect(page.getByRole('region', { name: '基本信息' }).getByRole('status', { name: '正在加载' })).toBeVisible()
  await select(page, '豹')
  await expect(page.getByRole('heading', { name: '豹', exact: true })).toBeVisible()
  release()
  await expect(page.getByRole('complementary')).toContainText('数据服务暂时不可用')
  await expect(page.getByRole('region', { name: '保护状态', exact: true })).toContainText('EN 濒危')
  fail = false
  await page.getByRole('button', { name: '重试分布' }).click()
  await expect(page.getByRole('region', { name: '报告分布', exact: true })).toHaveCount(0)
  await expect(page.getByRole('heading', { name: '豹', exact: true })).toBeVisible()
})

test('分布与证据分页、空状态及移动端适配', async ({ page }) => {
  await setup(page, url => {
    if (url.pathname.endsWith('/regions')) {
      const next = url.searchParams.get('page') === '2'
      return pageData([{ id: next ? 'RU' : 'CN', displayName: next ? '俄罗斯' : '中国', presenceQualifier: 'reported' }], 2, next ? 2 : 1)
    }
    if (url.pathname.endsWith('/reported-status')) return { reportedStatus: null }
    if (url.pathname.endsWith('/evidence')) {
      const next = url.searchParams.get('page') === '2'
      return pageData([{ statementId: next ? 's2' : 's1', predicate: 'alias', valueString: next ? '别名二' : '别名一', sourceUrl: 'javascript:alert(1)' }], 2, next ? 2 : 1)
    }
  })
  await select(page)
  const sidebar = page.getByRole('complementary')
  await expect(sidebar).toContainText('暂无转引保护状态记录')
  await expect(sidebar.getByRole('group', { name: '报告分布', exact: true })).toBeVisible()
  await expect(sidebar.getByRole('group', { name: '不确定分布', exact: true })).toHaveCount(0)
  await sidebar.getByRole('button', { name: '加载更多分布' }).click()
  await expect(sidebar.locator('.region-chip')).toHaveCount(2)
  await sidebar.getByRole('button', { name: '查看来源与事实证据' }).click()
  await sidebar.getByRole('button', { name: '加载更多证据' }).click()
  await expect(sidebar.locator('.evidence-card')).toHaveCount(2)
  await expect(sidebar.getByRole('link')).toHaveCount(0)
  await sidebar.getByRole('button', { name: '查看来源与事实证据' }).click()
  await page.route('**/api/v1/species/**/evidence?**', route => route.fulfill({ json: { data: pageData([]) } }))
  await sidebar.getByRole('button', { name: '查看来源与事实证据' }).click()
  await expect(sidebar).toContainText('暂无来源证据')
  await page.locator('.theme-toggle').dispatchEvent('click')
  await expect(sidebar).toHaveCSS('background-color', 'rgba(250, 250, 248, 0.72)')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(sidebar).not.toHaveClass(/enter-active/)
  expect((await sidebar.boundingBox())!.width).toBeCloseTo(390 * .92, 0)
  expect((await page.locator('.graph-surface').boundingBox())!.width).toBe(390)
  await sidebar.locator('.species-sidebar-content').evaluate(el => { el.scrollTop = 0 })
  await page.screenshot({ path: 'test-results/species-sidebar-mobile.png' })
})

test('延迟返回的事实长列表完整展开，分页和重新展开后仍可见', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await setup(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/api/v1/species/**/evidence?**', async route => {
    await pending
    const more = new URL(route.request().url()).searchParams.get('page') === '2'
    const items = Array.from({ length: more ? 1 : 20 }, (_, index) => ({
      statementId: `fact:${more ? 20 : index}`, predicate: 'alias',
      valueString: `事实 ${more ? 21 : index + 1}：较长的事实内容用于验证异步加载后完整展示。`,
      sourceRecordId: 'record:long-source-record-identifier', releaseId: 'mdd:2.5',
    }))
    await route.fulfill({ json: { data: pageData(items, 21, more ? 2 : 1) } })
  })
  await select(page)
  const toggle = page.getByRole('button', { name: '查看来源与事实证据' })
  const panel = page.locator('#species-evidence')
  const cards = panel.locator('.evidence-card')
  await toggle.click()
  const spinner = panel.getByRole('status', { name: '正在加载' })
  await expect(spinner).toBeVisible()
  await expect(spinner).toBeEmpty()
  await expect(spinner).toHaveCSS('animation-iteration-count', 'infinite')
  await expect(panel).toHaveCSS('opacity', '1')
  release()
  await expect(cards).toHaveCount(20)
  await expect(cards.first()).toBeInViewport({ ratio: 1 })
  const fullyExpanded = () => panel.evaluate(el =>
    el.getBoundingClientRect().height >= el.firstElementChild!.getBoundingClientRect().height - 1)
  await expect.poll(fullyExpanded).toBe(true)
  await cards.last().scrollIntoViewIfNeeded()
  await expect(cards.last()).toBeInViewport()
  await page.getByRole('button', { name: '加载更多证据' }).click()
  await expect(cards).toHaveCount(21)
  await expect.poll(fullyExpanded).toBe(true)
  await cards.last().scrollIntoViewIfNeeded()
  await expect(cards.last()).toBeInViewport()
  await toggle.click()
  await expect.poll(async () => (await panel.boundingBox())!.height).toBe(0)
  await toggle.click()
  await expect(cards).toHaveCount(20)
  await expect(cards.first()).toBeInViewport({ ratio: 1 })
  await expect.poll(fullyExpanded).toBe(true)
})


declare global { interface Window { linkClickStarts: { frames: number; rate: number; energy: number; loop: boolean }[] } }

test('来源链接点击、键盘和中键各播放一次指定音效，保留新标签页导航', async ({ page }) => {
  await prepareAudioGraph(page)
  await page.addInitScript(() => {
    window.linkClickStarts = []
    const createSource = AudioContext.prototype.createBufferSource
    AudioContext.prototype.createBufferSource = function () {
      const source = createSource.call(this)
      const start = source.start.bind(source)
      source.start = (...args: Parameters<typeof source.start>) => {
        const buffer = source.buffer
        if (buffer && buffer.length > 1) window.linkClickStarts.push({ frames: buffer.length, rate: buffer.sampleRate,
          energy: buffer.getChannelData(0).reduce((sum, value) => sum + value * value, 0), loop: source.loop })
        start(...args)
      }
      return source
    }
  })
  await page.route('**/earth/*_marble.jpg', route => route.abort())
  await page.context().route('https://example.com/source', route => route.fulfill({ body: 'Source', contentType: 'text/html' }))
  await setup(page)
  await select(page)
  await page.getByRole('button', { name: '查看来源与事实证据' }).click()
  const link = page.getByRole('complementary').getByRole('link', { name: 'MDD ↗' })
  await expect(link).toHaveAttribute('target', '_blank')
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  const expected = await page.evaluate(async () => {
    const bytes = await (await fetch('/src/assets/sound_effects/link_click.ogg')).arrayBuffer()
    const buffer = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(bytes)
    return { frames: buffer.length, rate: buffer.sampleRate,
      energy: buffer.getChannelData(0).reduce((sum, value) => sum + value * value, 0), loop: false }
  })
  for (const input of ['mouse', 'keyboard']) {
    const before = await page.evaluate(() => window.linkClickStarts.length)
    const opened = page.waitForEvent('popup')
    if (input === 'keyboard') await link.press('Enter')
    else await link.click()
    const popup = await opened
    await popup.waitForURL('https://example.com/source')
    await expect.poll(() => page.evaluate(() => window.linkClickStarts.length)).toBe(before + 1)
    const actual = await page.evaluate(() => window.linkClickStarts.at(-1))
    expect(actual).toEqual(expected)
    // The link has real audio samples, even after opening another tab.
    await expect.poll(() => page.evaluate(() => window.graphAudioDiagnostics.peak)).toBeGreaterThan(0)
    await popup.close()
    await page.bringToFront()
    await expect(page.getByRole('complementary')).toBeVisible()
  }
  const before = await page.evaluate(() => window.linkClickStarts.length)
  await link.click({ button: 'middle' })
  await expect.poll(() => page.evaluate(() => window.linkClickStarts.length)).toBe(before + 1)
  expect(await page.evaluate(() => window.linkClickStarts.at(-1))).toEqual(expected)
})
