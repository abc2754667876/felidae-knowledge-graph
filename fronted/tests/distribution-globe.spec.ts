import { test, expect, type Page, type Route } from '@playwright/test'
import { fileURLToPath } from 'node:url'
import { prepareAudioGraph } from './helpers/graphAudio'

const family = { id: 'family:felidae', rank: 'family', displayName: '猫科', scientificName: 'Felidae' }
const subfamily = { id: 'subfamily:felinae', rank: 'subfamily', displayName: '猫亚科', scientificName: 'Felinae' }
const genus = { id: 'genus:felis', rank: 'genus', displayName: '猫属', scientificName: 'Felis' }
const species = { id: 'mdd:1005982', rank: 'species', displayName: '虎', scientificName: 'Panthera tigris' }
const region = (code: string, name: string) => ({ id: `iso3166:${code}`, kind: 'country', iso2: code, displayName: name })
const pageData = (items: unknown[], total = items.length, number = 1) => ({ items, page: { number, size: 100, total } })
const fixture = (high: boolean) => fileURLToPath(new URL(`./fixtures/earth-${high ? '22k' : '4k'}.jpg`, import.meta.url))
const fulfillTexture = (route: Route) => route.fulfill({ path: fixture(route.request().url().includes('22k')), contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } })
declare global { interface Window { earthUploads: number[]; earthView: { lat: number; lng: number; distance: number }; earthZoomFrames: { distance: number; time: number }[] } }
async function setup(page: Page, textureRoute = fulfillTexture, waitForStartup = true) {
  await prepareAudioGraph(page)
  const calls: string[] = [], errors: string[] = [], earthRequests: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  await page.route('**/api/v1/**', route => {
    const url = new URL(route.request().url()), path = decodeURIComponent(url.pathname)
    calls.push(path + url.search)
    let data: unknown
    if (path.endsWith('/taxonomy')) data = { items: [{ ...family, children: [{ ...subfamily, children: [{ ...genus, children: [{ ...species, children: [] }] }] }] }] }
    else if (path.endsWith('/stats')) data = { counts: { species: 1, genera: 1, subfamilies: 1, wildSpecies: 1, domesticSpecies: 0 }, reportedStatusCounts: [], missingReportedStatusCount: 1 }
    else if (path.endsWith('/regions')) {
      const more = url.searchParams.get('page') === '2'
      const entries = more ? [{ ...region('US', '美国'), presenceQualifier: 'uncertain' }]
        : [{ ...region('CN', '中国'), presenceQualifier: 'reported' }, { ...region('CN', '中国'), presenceQualifier: 'uncertain' }]
      data = pageData(path.includes('/taxa/') ? entries.map(item => ({ region: item, reportedSpeciesCount: item.presenceQualifier === 'reported' ? 1 : 0, uncertainSpeciesCount: item.presenceQualifier === 'uncertain' ? 1 : 0, speciesCount: 1 })) : entries, 3, more ? 2 : 1)
    } else if (path.endsWith('/reported-status')) data = { reportedStatus: null }
    else if (path.endsWith('/evidence') || path.endsWith('/species')) data = pageData([])
    else {
      const entity = [family, subfamily, genus, species].find(item => path.endsWith(item.id))
      if (!entity) return route.abort()
      data = { ...entity, taxonomyPath: [], children: [], aliases: [], taxonomyVersion: 'MDD-2.5' }
    }
    return route.fulfill({ json: { data } })
  })
  await page.route('https://felidae.oss-cn-beijing.aliyuncs.com/**', route => route.abort())
  await page.route('**/earth/*_marble.jpg', route => {
    earthRequests.push(route.request().url())
    return textureRoute(route)
  })
  await page.addInitScript(() => {
    window.earthUploads = []
    const upload = WebGL2RenderingContext.prototype.texSubImage2D
    WebGL2RenderingContext.prototype.texSubImage2D = function (...args: Parameters<typeof upload>) {
      const image = args.at(-1)
      if (image instanceof ImageBitmap && image.width > 1) window.earthUploads.push(image.width)
      return Reflect.apply(upload, this, args)
    }
  })
  await page.goto('/')
  if (waitForStartup) await expect(page.locator('.startup-loader')).toHaveCount(0)
  return { calls, errors, earthRequests }
}
async function open(page: Page, label = '虎', type = '物种') {
  await page.getByLabel(`${label}，${type}`, { exact: true }).press('Enter')
  const button = page.getByRole('button', { name: `在地球上查看${label}的分布` })
  await button.click()
  const dialog = page.getByRole('dialog', { name: `${label}的分布地球` })
  await expect(dialog).toBeVisible()
  return { dialog, button }
}

for (const [code, name, presenceQualifier, expected] of [
  ['MM', '缅甸', 'reported', '缅甸'],
  ['KH', '柬埔寨', 'uncertain', '柬埔寨（不确定）'],
] as const) {
  test(`物种地球悬停标签仅显示“${expected}”`, async ({ page }) => {
    await setup(page)
    const data = pageData([{ ...region(code, name), presenceQualifier }])
    await page.route('**/species/**/regions?**', route => route.fulfill({ json: { data } }))
    const { dialog } = await open(page)
    await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
    await dialog.locator('canvas').hover()
    const tooltip = dialog.locator('.distribution-globe-tooltip')
    await expect(tooltip).toHaveText(expected)
    await expect(tooltip).toHaveCSS('backdrop-filter', /blur\(/)
  })
}

for (const [taxon, type, country, reported, uncertain] of [
  [family, '科', region('DZ', '阿尔及利亚'), ['猎豹', '狞猫', '亚非野猫', '沙漠猫'], ['薮猫', '豹']],
  [subfamily, '亚科', region('IN', '印度'), ['豹猫', '渔猫'], []],
  [genus, '属', region('KG', '吉尔吉斯斯坦'), [], ['丛林猫']],
] as const) {
  test(`${type}的地球悬停标签按分布类型列出当地物种，隐藏空分类并缓存名单`, async ({ page }) => {
    await setup(page)
    const data = pageData([{ region: country, reportedSpeciesCount: reported.length, uncertainSpeciesCount: uncertain.length, speciesCount: reported.length + uncertain.length }])
    await page.route('**/taxa/**/regions?**', route => route.fulfill({ json: { data } }))
    const queries: string[] = []
    await page.route('**/taxa/**/species?**', route => {
      const url = new URL(route.request().url())
      const query = url.searchParams
      if (!query.has('regionId')) return route.fallback()
      const presence = query.get('presence')
      const names = presence === 'reported' ? reported : uncertain
      const number = Number(query.get('page'))
      queries.push(`${decodeURIComponent(url.pathname)} ${query.get('regionId')} ${presence} ${number}`)
      const items = names.slice((number - 1) * 2, number * 2).map(displayName => ({ displayName }))
      return route.fulfill({ json: { data: pageData(items, names.length, number) } })
    })
    const { dialog } = await open(page, taxon.displayName, type)
    await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
    const canvas = dialog.locator('canvas')
    await canvas.hover()
    const tooltip = dialog.getByRole('tooltip')
    const expected = [country.displayName, reported.length && '报告分布' + reported.join('、'), uncertain.length && '不确定分布' + uncertain.join('、')].filter(Boolean).join('')
    await expect(tooltip).toHaveText(expected)
    await expect(tooltip).toHaveCSS('backdrop-filter', /blur\(/)
    await expect(tooltip).toHaveCSS('border-width', '0px')
    await page.screenshot({ path: `test-results/globe-tooltip-${taxon.rank}.png`, clip: { x: 425, y: 240, width: 430, height: 270 } })
    await page.mouse.move(10, 10)
    await expect(tooltip).toHaveCount(0)
    await canvas.hover()
    await expect(tooltip).toHaveText(expected)
    const prefix = `/api/v1/taxa/${taxon.id}/species ${country.id}`
    expect(queries.sort()).toEqual([
      ...(reported.length ? [`${prefix} reported 1`] : []),
      ...(reported.length > 2 ? [`${prefix} reported 2`] : []),
      ...(uncertain.length ? [`${prefix} uncertain 1`] : []),
    ])
  })
}

test('物种地球透明渲染完整分页，保留两种限定，支持旋转缩放音效、关闭和焦点恢复', async ({ page }) => {
  const { calls, errors } = await setup(page)
  const { dialog, button } = await open(page)
  await expect(dialog.locator('canvas')).toBeVisible()
  await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  await expect(dialog.locator('#distribution-globe-description')).toContainText('已标记 2 个国家')
  expect(calls.some(call => call.includes('mdd:1005982/regions?page=2'))).toBe(true)
  await expect(dialog).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  expect(await dialog.evaluate(el => getComputedStyle(el, '::backdrop').backdropFilter)).toBe('blur(12px)')
  const surface = dialog.getByLabel('交互地球')
  await surface.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => page.evaluate(() => window.graphAudioDiagnostics.starts)).toBeGreaterThan(0)
  await expect.poll(() => page.evaluate(() => window.graphAudioDiagnostics.peak)).toBeGreaterThan(0)
  const starts = await page.evaluate(() => window.graphAudioDiagnostics.starts)
  await page.mouse.move(600, 350)
  await page.mouse.wheel(0, -200)
  await expect.poll(() => page.evaluate(() => window.graphAudioDiagnostics.starts)).toBeGreaterThan(starts)
  await page.mouse.down()
  await page.mouse.move(700, 390, { steps: 12 })
  await page.mouse.up()
  await page.screenshot({ path: 'test-results/distribution-globe-species.png' })
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(button).toBeFocused()
  await expect(page.getByRole('complementary')).toBeVisible()
  await button.click()
  await expect(page.getByRole('dialog').locator('canvas')).toBeVisible()
  await page.getByRole('button', { name: '关闭分布地球' }).click()
  await expect(button).toBeFocused()
  expect(errors).toEqual([])
})

test('滚轮和双指缩放只播放缩放音效，拖动只播放移动音效，含惯性修正帧', async ({ page }) => {
  await setup(page)
  const { dialog } = await open(page)
  await expect(dialog.locator('canvas')).toBeVisible()
  await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  const settle = () => page.evaluate(() => new Promise<void>(resolve => {
    let frames = 20
    function frame() { if (--frames === 0) resolve(); else requestAnimationFrame(frame) }
    requestAnimationFrame(frame)
  }))
  const loops = () => page.evaluate(() => window.graphAudioDiagnostics.loopDurations)
  const clear = () => page.evaluate(() => { window.graphAudioDiagnostics.loopDurations = [] })
  // The padded source buffers identify the actual sound being played:
  // zoom = 0.10 s; move = 0.08 s. Checking only start() misses a wrong sound.
  const onlySound = async (duration: number) => {
    await expect.poll(async () => (await loops()).length).toBeGreaterThan(0)
    await settle()
    expect((await loops()).every(value => Math.abs(value - duration) < .0001)).toBe(true)
  }
  await dialog.getByLabel('交互地球').click({ position: { x: 620, y: 350 } })
  await settle()
  await clear()
  await page.mouse.wheel(0, -200)
  await onlySound(.10)
  await clear()
  await page.mouse.down()
  await page.mouse.move(730, 400, { steps: 12 })
  await page.mouse.up()
  await onlySound(.08)
  await page.setViewportSize({ width: 390, height: 844 })
  await settle()
  await clear()
  const cdp = await page.context().newCDPSession(page)
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: 150, y: 420, id: 1 }, { x: 240, y: 420, id: 2 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: 110, y: 420, id: 1 }, { x: 280, y: 420, id: 2 }] })
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await onlySound(.10)
  await cdp.detach()
  await page.getByRole('button', { name: '关闭分布地球' }).click()
})

for (const reducedMotion of [false, true]) {
  test(`地球缩放${reducedMotion ? '遵循减少动态效果' : '具有自然拖尾且平滑停稳，反向输入及时响应'}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: reducedMotion ? 'reduce' : 'no-preference' })
    await page.addInitScript(() => {
      window.earthZoomFrames = []
      const names = new WeakMap<WebGLUniformLocation, string>()
      const getLocation = WebGL2RenderingContext.prototype.getUniformLocation
      WebGL2RenderingContext.prototype.getUniformLocation = function (program, name) {
        const location = getLocation.call(this, program, name)
        if (location) names.set(location, name)
        return location
      }
      const matrix = WebGL2RenderingContext.prototype.uniformMatrix4fv
      WebGL2RenderingContext.prototype.uniformMatrix4fv = function (...args: Parameters<typeof matrix>) {
        if (args[0] && names.get(args[0]) === 'modelViewMatrix') {
          const values = args[2] as Float32Array
          const distance = Math.hypot(values[12]!, values[13]!, values[14]!)
          const previous = window.earthZoomFrames.at(-1)
          if (!previous || Math.abs(distance - previous.distance) > .002) {
            window.earthZoomFrames.push({ distance, time: performance.now() })
          }
        }
        return Reflect.apply(matrix, this, args)
      }
    })
    await setup(page)
    const { dialog } = await open(page)
    await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
    await dialog.getByLabel('交互地球').focus()
    await page.mouse.move(600, 350)
    const baseline = await page.evaluate(() => window.earthZoomFrames.at(-1)!.distance)
    await page.evaluate(() => { window.earthZoomFrames = [] })
    await page.mouse.wheel(0, -160)
    await page.evaluate(() => new Promise<void>(resolve => {
      const until = performance.now() + 900
      function frame() { if (performance.now() >= until) resolve(); else requestAnimationFrame(frame) }
      requestAnimationFrame(frame)
    }))
    const samples = await page.evaluate(() => window.earthZoomFrames)
    expect(samples.at(-1)!.distance).toBeLessThan(baseline - 5)
    if (reducedMotion) expect(samples.length).toBeLessThanOrEqual(3)
    else {
      expect(samples.length).toBeGreaterThan(8)
      expect(samples.at(-1)!.time - samples[0]!.time).toBeGreaterThan(200)
      expect(samples.every((sample, index) => index === 0 || sample.distance <= samples[index - 1]!.distance + .01)).toBe(true)
      const steps = samples.slice(1).map((sample, index) => Math.abs(sample.distance - samples[index]!.distance))
      expect(steps.at(-1)!).toBeLessThan(Math.max(...steps) * .1)
    }
    const settled = samples.at(-1)!.distance
    await page.mouse.wheel(0, 160)
    await expect.poll(() => page.evaluate(() => window.earthZoomFrames.at(-1)!.distance)).toBeGreaterThan(settled + 5)
    await page.getByRole('button', { name: '关闭分布地球' }).click()
    const count = await page.evaluate(() => window.earthZoomFrames.length)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    expect(await page.evaluate(() => window.earthZoomFrames.length)).toBe(count)
  })
}

async function captureEarthView(page: Page) {
  await page.addInitScript(() => {
    const names = new WeakMap<WebGLUniformLocation, string>()
    const getLocation = WebGL2RenderingContext.prototype.getUniformLocation
    WebGL2RenderingContext.prototype.getUniformLocation = function (program, name) {
      const location = getLocation.call(this, program, name)
      // Select the Phong globe surface; polygon and atmosphere matrices
      // have different local rotations and are unsuitable as a camera probe.
      if (location && name === 'modelViewMatrix' && getLocation.call(this, program, 'shininess')) names.set(location, name)
      return location
    }
    const matrix = WebGL2RenderingContext.prototype.uniformMatrix4fv
    WebGL2RenderingContext.prototype.uniformMatrix4fv = function (...args: Parameters<typeof matrix>) {
      if (args[0] && names.get(args[0]) === 'modelViewMatrix') {
        const m = args[2] as Float32Array
        const x = -(m[0]! * m[12]! + m[1]! * m[13]! + m[2]! * m[14]!)
        const y = -(m[4]! * m[12]! + m[5]! * m[13]! + m[6]! * m[14]!)
        const z = -(m[8]! * m[12]! + m[9]! * m[13]! + m[10]! * m[14]!)
        window.earthView = { lat: Math.asin(y / Math.hypot(x, y, z)) * 180 / Math.PI,
          lng: Math.atan2(x, z) * 180 / Math.PI, distance: Math.hypot(m[12]!, m[13]!, m[14]!) }
      }
      return Reflect.apply(matrix, this, args)
    }
  })
}
const earthView = (page: Page) => page.evaluate(() => window.earthView)
const angleDifference = (a: number, b: number) => ((a - b + 180) % 360 + 360) % 360 - 180

test('闲置满五秒才自西向东自转，极轴及缩放稳定，交互、失焦和关闭暂停且保持静音', async ({ page }) => {
  test.setTimeout(60000)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await captureEarthView(page)
  await setup(page)
  const { dialog } = await open(page)
  await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  await page.bringToFront()
  await page.clock.install({ time: new Date('2026-12-11T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-12-11T00:00:01Z'))
  await dialog.getByLabel('交互地球').click({ position: { x: 50, y: 100 } })
  await page.clock.runFor(32)
  const initial = await earthView(page)
  await page.clock.fastForward(4900)
  expect(angleDifference((await earthView(page)).lng, initial.lng)).toBeCloseTo(0, 3)
  await page.clock.runFor(1200)
  const rotating = await earthView(page)
  // A fixed inertial observer sees decreasing geographic longitude while the
  // Earth spins eastward; at 144x time this is approximately 0.6 degrees/sec.
  const rotation = angleDifference(rotating.lng, initial.lng)
  expect(rotation).toBeLessThan(-.5)
  expect(rotation).toBeGreaterThan(-.9)
  expect(rotating.lat).toBeCloseTo(initial.lat, 3)
  expect(rotating.distance).toBeCloseTo(initial.distance, 2)
  expect(await page.evaluate(() => window.graphAudioDiagnostics.loopDurations)).toEqual([])
  await page.mouse.down()
  await page.clock.runFor(32)
  const held = await earthView(page)
  await page.clock.fastForward(8000)
  expect(angleDifference((await earthView(page)).lng, held.lng)).toBeCloseTo(0, 3)
  await page.mouse.up()
  await page.clock.fastForward(4999)
  expect(angleDifference((await earthView(page)).lng, held.lng)).toBeCloseTo(0, 3)
  await page.clock.runFor(600)
  expect(angleDifference((await earthView(page)).lng, held.lng)).toBeLessThan(-.2)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => false })
    window.dispatchEvent(new Event('blur'))
  })
  await page.clock.runFor(32)
  const blurred = await earthView(page)
  await page.clock.fastForward(8000)
  expect(angleDifference((await earthView(page)).lng, blurred.lng)).toBeCloseTo(0, 3)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hasFocus', { configurable: true, value: () => true })
    window.dispatchEvent(new Event('focus'))
  })
  await page.clock.fastForward(4999)
  expect(angleDifference((await earthView(page)).lng, blurred.lng)).toBeCloseTo(0, 3)
  await page.clock.runFor(600)
  expect(angleDifference((await earthView(page)).lng, blurred.lng)).toBeLessThan(-.2)
  await page.getByRole('button', { name: '关闭分布地球' }).click()
  await expect(dialog).toHaveCount(0)
})

test('缩放拖尾结束后重新等待五秒自转，减少动态效果时保持静止', async ({ page }) => {
  test.setTimeout(60000)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await captureEarthView(page)
  await setup(page)
  const { dialog } = await open(page)
  await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  await page.bringToFront()
  await page.clock.install({ time: new Date('2026-12-11T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-12-11T00:00:01Z'))
  await dialog.getByLabel('交互地球').click({ position: { x: 50, y: 100 } })
  await page.clock.runFor(32)
  await page.clock.fastForward(4400)
  await dialog.locator('canvas').dispatchEvent('wheel', { deltaY: -160, deltaMode: 0 })
  await page.clock.runFor(1000)
  const zoomed = await earthView(page)
  await page.clock.fastForward(4000)
  expect(angleDifference((await earthView(page)).lng, zoomed.lng)).toBeCloseTo(0, 3)
  await page.clock.runFor(1500)
  expect(angleDifference((await earthView(page)).lng, zoomed.lng)).toBeLessThan(-.1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.clock.runFor(32)
  const reduced = await earthView(page)
  await page.clock.fastForward(10000)
  expect(angleDifference((await earthView(page)).lng, reduced.lng)).toBeCloseTo(0, 3)
  await page.getByRole('button', { name: '关闭分布地球' }).click()
})

for (const [label, type] of [['猫科', '科'], ['猫亚科', '亚科'], ['猫属', '属']]) {
  test(`${type}的地球按钮独立于分布折叠开关，并使用当前分类的全部汇总`, async ({ page }) => {
    const { calls, errors } = await setup(page)
    const { dialog } = await open(page, label, type)
    await expect(dialog.locator('canvas')).toBeVisible()
    await expect(dialog.locator('#distribution-globe-description')).toContainText('已标记 2 个国家')
    const id = type === '科' ? family.id : type === '亚科' ? subfamily.id : genus.id
    expect(calls.some(call => call.includes(`/taxa/${id}/regions?page=2`))).toBe(true)
    await page.getByRole('button', { name: '关闭分布地球' }).click()
    await expect(page.getByRole('button', { name: '分布汇总', exact: true })).toHaveAttribute('aria-expanded', 'false')
    await page.getByRole('button', { name: '分布汇总', exact: true }).click()
    await expect(page.locator('#taxon-regions')).toContainText('中国')
    expect(errors).toEqual([])
  })
}

test('地图失败可重试；大洲和空记录不伪造国家分布；窄屏保持透明', async ({ page }) => {
  await setup(page)
  let fail = true
  await page.route('**/globe/countries.geojson', route => fail ? route.fulfill({ status: 503 }) : route.continue())
  const { dialog } = await open(page)
  await expect(dialog.getByRole('alert')).toContainText('地图边界加载失败')
  fail = false
  await page.route('**/species/**/regions?**', route => route.fulfill({ json: { data: pageData([{ id: 'continent:Asia', kind: 'continent', displayName: '亚洲', presenceQualifier: 'reported' }]) } }))
  await dialog.getByRole('button', { name: '重试' }).click()
  await expect(dialog.locator('canvas')).toBeVisible()
  await expect(dialog.getByRole('status')).toContainText('大洲记录不展开为国家分布')
  await page.setViewportSize({ width: 390, height: 844 })
  await expect.poll(async () => (await dialog.locator('canvas').boundingBox())!.width).toBe(390)
  await page.screenshot({ path: 'test-results/distribution-globe-mobile.png' })
  await page.getByRole('button', { name: '关闭分布地球' }).click()
})

test('加载期间关闭取消请求，不影响原侧栏且不遗留画布', async ({ page }) => {
  const { errors } = await setup(page)
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/globe/countries.geojson', async route => { await pending; await route.fulfill({ json: { features: [] } }).catch(() => {}) })
  const { dialog, button } = await open(page)
  await expect(dialog.getByRole('status', { name: '正在加载' })).toBeVisible()
  await page.getByRole('button', { name: '关闭分布地球' }).click()
  release()
  await expect(dialog).toHaveCount(0)
  await expect(button).toBeFocused()
  await expect(page.locator('.distribution-globe-surface')).toHaveCount(0)
  expect(errors).toEqual([])
})

test('首屏预取不阻塞开场，先上传 4K，22K 就绪后替换且不重置视角', async ({ page }) => {
  let release!: () => void
  const highReady = new Promise<void>(resolve => { release = resolve })
  const { earthRequests, errors } = await setup(page, async route => {
    if (route.request().url().includes('22k')) await highReady
    await fulfillTexture(route)
  }, false)
  await expect(page.locator('.startup-loader')).toBeVisible()
  await expect.poll(() => earthRequests.length).toBe(2)
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  const { dialog } = await open(page)
  await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  await expect.poll(() => page.evaluate(() => window.earthUploads)).toEqual([128])
  const canvas = await dialog.locator('canvas').elementHandle()
  await dialog.getByLabel('交互地球').focus()
  await page.keyboard.press('ArrowRight')
  release()
  await expect.poll(() => page.evaluate(() => window.earthUploads)).toEqual([128, 256])
  expect(await canvas!.evaluate(el => el.isConnected)).toBe(true)
  await page.getByRole('button', { name: '关闭分布地球' }).click()
  expect(errors).toEqual([])
})

test('两级贴图刷新后从本地缓存读取，损坏缓存自动重新下载', async ({ page }) => {
  const { earthRequests } = await setup(page)
  let { dialog } = await open(page)
  await expect.poll(() => page.evaluate(() => window.earthUploads)).toEqual([128, 256])
  expect(earthRequests).toHaveLength(2)
  await page.reload()
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  ;({ dialog } = await open(page))
  await expect.poll(() => page.evaluate(() => window.earthUploads)).toEqual([128, 256])
  expect(earthRequests).toHaveLength(2)
  await page.evaluate(async () => {
    const cache = await caches.open('felidae-earth-textures-v1')
    await cache.put('https://felidae.oss-cn-beijing.aliyuncs.com/earth/22k_marble.jpg', new Response('broken jpeg'))
  })
  await page.reload()
  await expect(page.locator('.startup-loader')).toHaveCount(0)
  ;({ dialog } = await open(page))
  await expect.poll(() => page.evaluate(() => window.earthUploads)).toEqual([128, 256])
  expect(earthRequests.filter(url => url.includes('4k'))).toHaveLength(1)
  expect(earthRequests.filter(url => url.includes('22k'))).toHaveLength(2)
  await dialog.getByRole('button', { name: '关闭分布地球' }).click()
})

test('22K 失败保留 4K；关闭期间下载完成后重开仍可升级', async ({ page }) => {
  let fail = true
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await setup(page, async route => {
    if (route.request().url().includes('22k')) {
      if (fail) { await route.fulfill({ status: 503 }); return }
      await pending
    }
    await fulfillTexture(route)
  })
  const { dialog, button } = await open(page)
  await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  expect(await page.evaluate(() => window.earthUploads)).toEqual([128])
  fail = false
  await page.getByRole('button', { name: '关闭分布地球' }).click()
  await button.click()
  await expect(dialog.getByLabel('交互地球')).toHaveAttribute('aria-busy', 'false')
  await page.getByRole('button', { name: '关闭分布地球' }).click()
  release()
  await expect.poll(() => page.evaluate(async () => !!await (await caches.open('felidae-earth-textures-v1')).match('https://felidae.oss-cn-beijing.aliyuncs.com/earth/22k_marble.jpg'))).toBe(true)
  const previous = (await page.evaluate(() => window.earthUploads)).length
  await button.click()
  await expect.poll(() => page.evaluate(() => window.earthUploads.slice(-2))).toEqual([128, 256])
  expect((await page.evaluate(() => window.earthUploads)).length).toBeGreaterThan(previous)
  await dialog.getByRole('button', { name: '关闭分布地球' }).click()
})

test('OSS 无 CORS 时回退固定代理，存储不可用仍可展示并适配纹理上限', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'caches', { value: { open() { throw new Error('storage disabled') } } })
    const getParameter = WebGL2RenderingContext.prototype.getParameter
    WebGL2RenderingContext.prototype.getParameter = function (parameter: number) {
      return parameter === this.MAX_TEXTURE_SIZE ? 128 : getParameter.call(this, parameter)
    }
  })
  const { earthRequests, errors } = await setup(page, async route => {
    if (route.request().url().startsWith('https://')) await route.abort()
    else await fulfillTexture(route)
  })
  const { dialog } = await open(page)
  await expect.poll(() => page.evaluate(() => window.earthUploads)).toEqual([128, 128])
  expect(earthRequests.filter(url => url.includes('/api/v1/earth/'))).toHaveLength(2)
  expect(earthRequests).toHaveLength(4)
  await dialog.getByRole('button', { name: '关闭分布地球' }).click()
  expect(errors).toEqual([])
})
