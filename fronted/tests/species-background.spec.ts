import { test, expect, type Page } from '@playwright/test'

const origin = 'https://felidae.oss-cn-beijing.aliyuncs.com'
const cacheName = 'felidae-species-photos-v1'
const firstUrl = `${origin}/images/1005982/1.jpg`
const image = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a6XcAAAAASUVORK5CYII=', 'base64')
const node = (page: Page, name = '虎') => page.getByLabel(`${name}，物种`, { exact: true })

async function ready(page: Page) {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [{
    id: 'family:felidae', rank: 'family', displayName: '猫科', scientificName: 'Felidae', children: [
      { id: 'mdd:1005982', rank: 'species', displayName: '虎', scientificName: 'Panthera tigris', children: [] },
      { id: 'mdd:1006019', rank: 'species', displayName: '豹', scientificName: 'Panthera pardus', children: [] },
    ],
  }] } } }))
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
  await page.route('**/api/v1/audio/bgm', route => route.abort())
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(3)
}

test('200ms 悬停后加载，离开渐隐；缓存后离线刷新仍可显示', async ({ page, context }) => {
  let requests = 0
  await page.route(`${origin}/images/**`, route => {
    requests++
    return route.fulfill({ body: image, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await ready(page)
  await page.clock.install()
  await page.clock.pauseAt(new Date())
  await node(page).dispatchEvent('mouseenter')
  await page.clock.runFor(199)
  expect(requests).toBe(0)
  await page.clock.runFor(1)
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  expect(requests).toBe(1)
  await page.clock.runFor(500)
  await expect(page.locator('.species-photo')).toHaveCSS('opacity', '1')
  const mask = () => page.locator('.species-photo').evaluate(el => getComputedStyle(el, '::after').backgroundImage)
  expect(await mask()).toContain('radial-gradient')
  expect(await mask()).toContain('rgba(0, 0, 0, 0.35)')
  expect(await mask()).toContain('rgb(0, 0, 0) 85%')
  await page.locator('.theme-toggle').click()
  expect(await mask()).toContain('rgba(255, 255, 255, 0.35)')
  expect(await mask()).toContain('rgb(255, 255, 255) 85%')
  await node(page).dispatchEvent('mouseleave')
  await expect(page.locator('.species-photo')).toHaveClass(/leave-active/)
  await page.clock.runFor(500)
  await expect(page.locator('.species-photo')).toHaveCount(0)
  expect(await page.evaluate(async ({ cacheName, url }) => !!await (await caches.open(cacheName)).match(url), { cacheName, url: firstUrl })).toBe(true)
  await page.clock.resume()
  await page.reload()
  await expect(page.getByRole('status')).toHaveCount(0)
  await context.setOffline(true)
  await node(page).dispatchEvent('mouseenter')
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  expect(requests).toBe(1)
})

test('悬停与刚选中时保持暗角，选中后移动才跟随，明暗主题均生效', async ({ page }) => {
  let requests = 0
  await page.route(`${origin}/images/**`, route => {
    requests++
    return route.fulfill({ body: image, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await ready(page)
  const dot = node(page).locator('.node-dot')
  const background = page.locator('.species-background')
  await dot.hover()
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  const src = await page.locator('.species-photo img').getAttribute('src')
  const box = (await dot.boundingBox())!
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
  await expect(background).not.toHaveClass(/is-following/)
  await expect(page.locator('.species-photo')).toHaveCSS('opacity', '1')
  await dot.click()
  await expect(background).not.toHaveClass(/is-following/)
  const camera = await page.locator('.graph-camera').getAttribute('transform')
  const focus = () => page.locator('.species-background').evaluate(el => {
    const style = getComputedStyle(el)
    return { x: Number.parseFloat(style.getPropertyValue('--photo-focus-x')), y: Number.parseFloat(style.getPropertyValue('--photo-focus-y')) }
  })
  await expect.poll(focus).toEqual({ x: 50, y: 50 })
  await page.mouse.move(320, 180)
  await expect(background).toHaveClass(/is-following/)
  await expect.poll(focus).toEqual({ x: 25, y: 25 })
  await page.mouse.move(960, 540)
  await expect.poll(focus).toEqual({ x: 75, y: 75 })
  const mask = () => page.locator('.species-photo').evaluate(el => getComputedStyle(el, '::after').backgroundImage)
  expect(await mask()).toContain('at 75% 75%')
  await page.locator('.theme-toggle').dispatchEvent('click')
  expect(await mask()).toContain('rgba(255, 255, 255, 0.35)')
  expect(await mask()).toContain('at 75% 75%')
  await expect(page.locator('.graph-camera')).toHaveAttribute('transform', camera!)
  // Toolbar gestures stop bubbling, but the spotlight should still follow.
  await page.locator('.graph-controls .graph-control').first().hover()
  await expect.poll(focus).not.toEqual({ x: 75, y: 75 })
  await page.setViewportSize({ width: 960, height: 640 })
  await page.mouse.move(240, 160)
  await expect.poll(focus).toEqual({ x: 25, y: 25 })
  await page.evaluate(() => window.dispatchEvent(new PointerEvent('pointerout', { relatedTarget: null })))
  await expect.poll(focus).toEqual({ x: 50, y: 50 })
  await expect(background).not.toHaveClass(/is-following/)
  await expect(page.locator('.species-photo img')).toHaveAttribute('src', src!)
  expect(requests).toBe(1)
})

test('选中物种固定原图，移出和悬停其他节点均不切换，取消选择后淡出', async ({ page }) => {
  let requests = 0
  await page.route(`${origin}/images/**`, route => {
    requests++
    return route.fulfill({ body: image, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await ready(page)
  await node(page).locator('.node-dot').click()
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  const src = await page.locator('.species-photo img').getAttribute('src')
  await page.mouse.move(5, 5)
  await page.waitForTimeout(500)
  await expect(page.locator('.species-photo img')).toHaveAttribute('src', src!)
  // The new inspector can cover this fixture node; exercise the hover state directly.
  await node(page, '豹').dispatchEvent('mouseenter')
  await page.waitForTimeout(300)
  await expect(page.locator('.species-photo img')).toHaveAttribute('src', src!)
  expect(requests).toBe(1)
  await node(page, '豹').dispatchEvent('mouseleave')
  await page.mouse.move(5, 5)
  await page.locator('.graph-surface').press('Escape')
  await expect(page.locator('.species-photo')).toHaveCount(0)
})

test('取消选择但鼠标仍悬停时保留原图，移出后才隐藏', async ({ page }) => {
  await page.route(`${origin}/images/**`, route => route.fulfill({ body: image, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } }))
  await ready(page)
  const dot = node(page).locator('.node-dot')
  await dot.click()
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  const src = await page.locator('.species-photo img').getAttribute('src')
  const box = (await dot.boundingBox())!
  await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
  await expect(page.locator('.species-background')).toHaveClass(/is-following/)
  await dot.click()
  await expect(page.locator('.species-background')).not.toHaveClass(/is-following/)
  await page.waitForTimeout(500)
  await expect(page.locator('.species-photo img')).toHaveAttribute('src', src!)
  await page.mouse.move(5, 5)
  await expect(page.locator('.species-photo')).toHaveCount(0)
})

test('快速划过不请求图片，迟到的图片不能覆盖当前物种', async ({ page }) => {
  let requests = 0
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route(`${origin}/images/**`, async route => {
    requests++
    if (route.request().url() === firstUrl) await pending
    await route.fulfill({ body: image, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await ready(page)
  await page.clock.install()
  await page.clock.pauseAt(new Date())
  await node(page).dispatchEvent('mouseenter')
  await page.clock.runFor(100)
  await node(page).dispatchEvent('mouseleave')
  await page.clock.runFor(300)
  expect(requests).toBe(0)
  await node(page).dispatchEvent('mouseenter')
  await page.clock.runFor(200)
  await expect.poll(() => requests).toBe(1)
  await node(page).dispatchEvent('mouseleave')
  await node(page, '豹').dispatchEvent('mouseenter')
  await page.clock.runFor(200)
  await expect(page.locator('.species-photo')).toHaveAttribute('data-species-id', 'mdd:1006019')
  release()
  await expect.poll(() => page.evaluate(async ({ cacheName, url }) => !!await (await caches.open(cacheName)).match(url), { cacheName, url: firstUrl })).toBe(true)
  await expect(page.locator('.species-photo')).toHaveAttribute('data-species-id', 'mdd:1006019')
  await node(page, '豹').dispatchEvent('mouseleave')
  await page.clock.runFor(500)
  await page.locator('.graph-node.node-family').dispatchEvent('mouseenter')
  await page.clock.runFor(300)
  expect(requests).toBe(2)
  await expect(page.locator('.species-photo')).toHaveCount(0)
})

test('OSS 跨域失败时回退代理；损坏缓存会重新下载', async ({ page }) => {
  let requests = 0
  await page.route(`${origin}/images/**`, route => route.abort())
  await page.route('**/api/v1/images/**', route => {
    requests++
    return route.fulfill({ body: image, contentType: 'image/jpeg' })
  })
  await ready(page)
  await page.evaluate(async ({ cacheName, url }) => {
    await (await caches.open(cacheName)).put(url, new Response('corrupt image'))
  }, { cacheName, url: firstUrl })
  await node(page).dispatchEvent('mouseenter')
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  expect(requests).toBe(1)
  await page.reload()
  await expect(page.getByRole('status')).toHaveCount(0)
  await node(page).dispatchEvent('mouseenter')
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  expect(requests).toBe(1)
})

test('缓存禁用时仍能展示，图片全部失败时保留图谱', async ({ page }) => {
  await page.addInitScript(() => {
    CacheStorage.prototype.open = () => Promise.reject(new Error('Storage disabled'))
  })
  await page.route(`${origin}/images/**`, route => route.fulfill({ body: image, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' } }))
  await ready(page)
  await node(page).dispatchEvent('mouseenter')
  await expect(page.locator('.species-photo')).toHaveAttribute('data-photo-url', firstUrl)
  await node(page).dispatchEvent('mouseleave')
  await expect(page.locator('.species-photo')).toHaveCount(0)
  await page.route(`${origin}/images/**`, route => route.fulfill({ status: 404 }))
  await node(page, '豹').dispatchEvent('mouseenter')
  await page.waitForTimeout(700)
  await expect(page.locator('.species-photo')).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(3)
})
