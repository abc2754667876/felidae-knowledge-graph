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
  await page.route('**/api/v1/taxonomy', (route) =>
    route.fulfill({ json: { data: taxonomy } }),
  )
}

test.beforeEach(async ({ page }) => {
  await mockApi(page)
  await page.route('**/sounds/bgm1.mp3', route => route.abort())
  await page.route('**/api/v1/audio/bgm', route => route.abort())
})

async function ready(page: Page) {
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(5)
}
const camera = (page: Page) => page.locator('.graph-camera')
type SoundEvent = { action: 'play' | 'pause'; duration: number; loop: boolean; loopEnd: number }
declare global {
  interface Window { graphSoundEvents: SoundEvent[]; restoreGraphAudio?: () => void }
}

test.describe('图谱交互音效', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      window.graphSoundEvents = []
      const createSource = AudioContext.prototype.createBufferSource
      AudioContext.prototype.resume = () => Promise.resolve()
      AudioContext.prototype.createBufferSource = function () {
        const source = createSource.call(this)
        const record = (action: SoundEvent['action']) => {
          if (source.buffer!.length === 1) return // Safari output priming is silent.
          window.graphSoundEvents.push({ action, duration: source.buffer!.duration,
            loop: source.loop, loopEnd: source.loopEnd })
        }
        source.start = () => record('play')
        source.stop = () => record('pause')
        return source
      }
    })
    await ready(page)
    await page.clock.install()
    await page.clock.pauseAt(new Date())
  })

  const events = (page: Page) => page.evaluate(() => window.graphSoundEvents)

  test('悬停和选中节点暂停旋转，解除后立即静音恢复', async ({ page }) => {
    const depths = () => page.locator('.graph-node').evaluateAll(nodes =>
      nodes.map(node => [node.getAttribute('aria-label'), node.getAttribute('data-depth')]))
    const familyNode = page.locator('.graph-node.node-family')
    await page.mouse.move(30, 220)
    await page.mouse.down()
    await page.mouse.move(50, 220)
    await page.mouse.up()
    const initial = await depths()
    await page.clock.runFor(3000)
    await familyNode.dispatchEvent('mouseenter')
    await page.clock.runFor(2500)
    expect(await depths()).toEqual(initial)
    await familyNode.dispatchEvent('mouseleave')
    const beforeOrbit = await events(page)
    await page.clock.runFor(64)
    const rotating = await depths()
    expect(rotating).not.toEqual(initial)
    expect(await events(page)).toEqual(beforeOrbit)

    await familyNode.dispatchEvent('mouseenter')
    const paused = await depths()
    await page.clock.runFor(1000)
    expect(await depths()).toEqual(paused)
    // Selection continues blocking after the pointer leaves.
    await familyNode.dispatchEvent('keydown', { key: 'Enter' })
    await familyNode.dispatchEvent('mouseleave')
    await page.clock.runFor(1000)
    expect(await depths()).toEqual(paused)
    // Deselecting while still hovering must not restart rotation either.
    await familyNode.dispatchEvent('mouseenter')
    await familyNode.dispatchEvent('keydown', { key: 'Enter' })
    await page.clock.runFor(1000)
    expect(await depths()).toEqual(paused)
    await familyNode.dispatchEvent('mouseleave')
    await page.clock.runFor(64)
    expect(await depths()).not.toEqual(paused)
    expect(await events(page)).toEqual(beforeOrbit)

    // Real pointer selection pauses too, and Escape resumes in the next frame.
    await familyNode.locator('.node-dot').click({ force: true })
    await familyNode.dispatchEvent('mouseleave')
    const selected = await depths()
    await page.clock.runFor(1000)
    expect(await depths()).toEqual(selected)
    await page.locator('.graph-surface').press('Escape')
    await page.clock.runFor(64)
    expect(await depths()).not.toEqual(selected)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.clock.runFor(50)
    const reduced = await depths()
    await page.clock.runFor(6000)
    expect(await depths()).toEqual(reduced)
  })

  test('滚轮、按钮及键盘缩放循环播放，动画结束后停止', async ({ page }) => {
    expect(await events(page)).toEqual([])
    const surface = page.locator('.graph-surface')
    for (const trigger of [
      () => surface.dispatchEvent('wheel', { deltaY: -100, clientX: 300, clientY: 200 }),
      () => page.getByRole('button', { name: '放大视图', exact: true }).click(),
      () => surface.press('-'),
    ]) {
      await page.evaluate(() => { window.graphSoundEvents = [] })
      await trigger()
      await expect.poll(async () => (await events(page)).length).toBe(1)
      await page.clock.runFor(200)
      expect(await events(page)).toEqual([
        { action: 'play', duration: expect.closeTo(0.1, 4), loop: true, loopEnd: expect.any(Number) },
      ])
      // The padded buffer makes the configured repeat period a valid loop.
      expect((await events(page))[0]!.loopEnd).toBeCloseTo(0.1, 4)
      await page.clock.runFor(1800)
      expect(await events(page)).toEqual([
        { action: 'play', duration: expect.closeTo(0.1, 4), loop: true, loopEnd: expect.any(Number) },
        { action: 'pause', duration: expect.closeTo(0.1, 4), loop: true, loopEnd: expect.any(Number) },
      ])
    }
  })

  test('拖动画布和节点播放移动音效，静止及松手后停止', async ({ page }) => {
    for (const target of ['canvas', 'node']) {
      const node = await page.locator('.node-genus .node-dot').boundingBox()
      const start = target === 'canvas' ? { x: 20, y: 120 } :
        { x: node!.x + node!.width / 2, y: node!.y + node!.height / 2 }
      await page.evaluate(() => { window.graphSoundEvents = [] })
      await page.mouse.move(start.x, start.y)
      await page.mouse.down()
      expect(await events(page)).toEqual([])
      await page.mouse.move(start.x + 20, start.y + 20, { steps: 5 })
      await expect.poll(async () => (await events(page)).length).toBe(1)
      expect(await events(page)).toEqual([
        { action: 'play', duration: expect.closeTo(0.08, 4), loop: true, loopEnd: expect.any(Number) },
      ])
      expect((await events(page))[0]!.loopEnd).toBeCloseTo(0.08, 4)
      await page.clock.runFor(200)
      expect((await events(page)).at(-1)?.action).toBe('pause')
      await page.mouse.move(start.x + 40, start.y + 40)
      await expect.poll(async () => (await events(page)).at(-1)?.action).toBe('play')
      expect((await events(page)).at(-1)?.action).toBe('play')
      await page.mouse.up()
      expect((await events(page)).at(-1)?.action).toBe('pause')
    }
  })

  for (const mode of [
    { name: '标签', selector: '.label-mode-toggle', initiallyPressed: true },
    { name: '日间夜间', selector: '.theme-toggle', initiallyPressed: false },
  ]) {
    test(`${mode.name}模式通过点击、回车和空格切换时各播放一次完整音效`, async ({ page }) => {
      const toggle = page.locator(mode.selector)
      expect(await events(page)).toEqual([])
      for (const [index, trigger] of [
        () => toggle.click(),
        () => toggle.press('Enter'),
        () => toggle.press('Space'),
      ].entries()) {
        await trigger()
        await expect(toggle).toHaveAttribute('aria-pressed', String(index % 2 ? mode.initiallyPressed : !mode.initiallyPressed))
        await expect.poll(async () => (await events(page)).length).toBe(index + 1)
        const sound = (await events(page)).at(-1)!
        expect(sound.action).toBe('play')
        expect(sound.loop).toBe(false)
        expect(sound.duration).toBeGreaterThan(0.1)
        await page.clock.runFor(1000)
        expect((await events(page)).length).toBe(index + 1)
      }
    })
  }

  test('全局搜索打开和取消时分别播放一次菜单音效', async ({ page }) => {
    await page.keyboard.press('Control+k')
    await expect.poll(async () => (await events(page)).length).toBe(1)
    await page.keyboard.press('Escape')
    await expect.poll(async () => (await events(page)).length).toBe(2)
    for (const sound of await events(page)) {
      expect(sound.action).toBe('play')
      expect(sound.loop).toBe(false)
    }
  })

  test('日夜切换音效播放失败时仍能切换主题', async ({ page }) => {
    await page.evaluate(() => {
      AudioContext.prototype.resume = () => Promise.reject(new Error('Audio blocked'))
    })
    const toggle = page.locator('.theme-toggle')
    await toggle.click()
    await expect(page.locator('.graph-page')).toHaveAttribute('data-theme', 'light')
    await toggle.click()
    await expect(page.locator('.graph-page')).toHaveAttribute('data-theme', 'dark')
    expect(await events(page)).toEqual([])
  })

  test('标签切换音效播放失败时仍能切换模式', async ({ page }) => {
    await page.evaluate(() => {
      AudioContext.prototype.resume = () => Promise.reject(new Error('Audio blocked'))
    })
    const toggle = page.locator('.label-mode-toggle')
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(page.locator('.node-label')).toHaveCount(2)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.node-label')).toHaveCount(5)
    expect(await events(page)).toEqual([])
  })

  test('失焦停止音效和缩放动画，播放失败不影响交互', async ({ page }) => {
    const surface = page.locator('.graph-surface')
    const before = await camera(page).getAttribute('transform')
    await surface.dispatchEvent('wheel', { deltaY: -100, clientX: 300, clientY: 200 })
    await expect.poll(async () => (await events(page)).length).toBe(1)
    await page.clock.runFor(64)
    expect(await camera(page).getAttribute('transform')).not.toBe(before)
    await page.evaluate(() => window.dispatchEvent(new Event('blur')))
    expect((await events(page)).at(-1)?.action).toBe('pause')
    const stopped = await camera(page).getAttribute('transform')
    await page.clock.runFor(1000)
    expect(await camera(page).getAttribute('transform')).toBe(stopped)
    await page.evaluate(() => {
      window.graphSoundEvents = []
      const original = AudioContext.prototype.resume
      window.restoreGraphAudio = () => { AudioContext.prototype.resume = original }
      AudioContext.prototype.resume = () => Promise.reject(new Error('Audio blocked'))
    })
    await surface.dispatchEvent('wheel', { deltaY: -100, clientX: 300, clientY: 200 })
    await page.clock.runFor(64)
    expect(await camera(page).getAttribute('transform')).not.toBe(stopped)
    expect(await events(page)).toEqual([])
    await page.evaluate(() => window.restoreGraphAudio?.())
    await surface.dispatchEvent('wheel', { deltaY: -100, clientX: 300, clientY: 200 })
    await expect.poll(async () => (await events(page)).at(-1)?.action).toBe('play')
  })
})

async function waitForCameraIdle(page: Page) {
  await camera(page).evaluate((element) => new Promise<void>((resolve) => {
    let previous = element.getAttribute('transform')
    let stableFrames = 0
    function check() {
      const current = element.getAttribute('transform')
      stableFrames = current === previous ? stableFrames + 1 : 0
      previous = current
      if (stableFrames >= 3) resolve()
      else requestAnimationFrame(check)
    }
    requestAnimationFrame(check)
  }))
}

test('展示标题栏和黑色全屏图谱，默认隐藏关系标签', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('felidae-theme', 'light'))
  await ready(page)
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.graph-page')).toHaveCSS('background-color', 'rgb(8, 8, 8)')
  await expect(page.locator('.node-label')).toHaveCount(5)
  await expect(page.locator('.edge-label')).toHaveCount(0)
  await expect(page.locator('button:not(.graph-control), input, aside, img')).toHaveCount(0)
  const box = await page.locator('.graph-surface').boundingBox()
  expect(box?.width).toBe(1280)
  expect(box?.height).toBe(720)
  const header = page.locator('header')
  await expect(header).toBeVisible()
  await expect(header).toHaveText('FELIDAE')
  await expect(header).not.toHaveClass(/has-content-behind/)
  await expect(header).toHaveCSS('backdrop-filter', 'none')
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
  await expect(page.locator('.titlebar-name')).toHaveCSS('font-weight', '1000')
  await expect(page.locator('.titlebar-logo')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  const headerBox = await header.boundingBox()
  for (const node of await page.locator('.node-dot, .node-label').all()) {
    expect((await node.boundingBox())!.y).toBeGreaterThan(headerBox!.y + headerBox!.height + 24)
  }
  const initialCamera = await camera(page).getAttribute('transform')
  await page.mouse.move(10, 110)
  await expect(header).toBeVisible()
  await page.mouse.click(10, 110)
  await expect(header).toBeVisible()
  await expect(camera(page)).toHaveAttribute('transform', initialCamera!)
  await page.mouse.move(640, 2)
  await expect(header).toBeVisible()
  await page.mouse.move(640, 50)
  await expect(header).toBeVisible()
  await page.mouse.move(10, 110)
  await expect(header).toBeVisible()
  await expect(camera(page)).toHaveAttribute('transform', initialCamera!)

  // Move content behind the header, then reveal it without moving the camera.
  const dot = await page.locator('.node-family .node-dot').boundingBox()
  await page.mouse.move(10, 600)
  await page.mouse.down()
  await page.mouse.move(10, 600 + 40 - dot!.y - dot!.height / 2, { steps: 5 })
  await page.mouse.up()
  await expect(header).toBeHidden()
  await page.mouse.move(640, 2)
  await expect(header).toBeVisible()
  await expect(header).toHaveClass(/has-content-behind/)
  await expect(header).toHaveCSS('backdrop-filter', 'blur(24px) saturate(1.35)')
  await page.mouse.move(640, 50)
  await expect(header).toBeVisible()
  await page.mouse.move(10, 110)
  await expect(header).toBeHidden()

  // Clearing the overlap restores the persistent header without a top-edge hover.
  await page.locator('.graph-surface').focus()
  await page.keyboard.press('0')
  await expect(camera(page)).toHaveAttribute('transform', initialCamera!)
  await expect(header).toBeVisible()
  await page.mouse.move(10, 110)
  await expect(header).toBeVisible()
  await expect(header).not.toHaveClass(/has-content-behind/)
  await expect(header).toHaveCSS('backdrop-filter', 'none')
  await expect(header).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
})

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }, { width: 320, height: 720 }]) {
  test(`标题栏右侧切换日夜主题，保留图谱状态，屏幕 ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await ready(page)
    const graphPage = page.locator('.graph-page')
    const toggle = page.locator('.theme-toggle')
    const icon = toggle.locator('.graph-control-icon')
    const brand = await page.locator('.titlebar-brand').boundingBox()
    const button = await toggle.boundingBox()
    expect(button!.x).toBeGreaterThan(brand!.x + brand!.width)
    const search = await page.getByRole('button', { name: '全局搜索' }).boundingBox()
    expect(search!.x).toBeGreaterThan(button!.x + button!.width)
    expect(viewport.width - search!.x - search!.width).toBe(viewport.width <= 600 ? 16 : 24)
    await expect(graphPage).toHaveAttribute('data-theme', 'dark')
    await expect(toggle).toHaveAccessibleName('切换为日间模式')
    await expect(graphPage).toHaveCSS('background-color', 'rgb(8, 8, 8)')
    const moon = await icon.getAttribute('style')
    const initialCamera = await camera(page).getAttribute('transform')
    const positions = await page.locator('.graph-node').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')))
    await toggle.click()
    await expect(graphPage).toHaveAttribute('data-theme', 'light')
    await expect(toggle).toHaveAccessibleName('切换为夜间模式')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(icon).not.toHaveAttribute('style', moon!)
    await expect(graphPage).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    await expect(graphPage).toHaveCSS('color-scheme', 'light')
    await expect(page.locator('.titlebar-logo')).toHaveCSS('background-color', 'rgb(32, 33, 30)')
    await expect(page.locator('.graph-control').first()).toHaveCSS('color', 'rgb(32, 33, 30)')
    await expect(page.locator('.node-label:not(.label-inside)').first()).toHaveCSS('stroke', 'rgb(255, 255, 255)')
    await expect(camera(page)).toHaveAttribute('transform', initialCamera!)
    expect(await page.locator('.graph-node').evaluateAll(nodes => nodes.map(node => node.getAttribute('transform')))).toEqual(positions)
    await page.mouse.move(5, 110)
    await page.screenshot({ path: test.info().outputPath('day-theme.png') })
    await toggle.press('Enter')
    await expect(graphPage).toHaveAttribute('data-theme', 'dark')
    await expect(icon).toHaveAttribute('style', moon!)
    await expect(graphPage).toHaveCSS('background-color', 'rgb(8, 8, 8)')
    await toggle.press('Space')
    await expect(graphPage).toHaveAttribute('data-theme', 'light')
    await page.reload()
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(graphPage).toHaveAttribute('data-theme', 'dark')
  })
}

test('滚轮缩放以鼠标位置为中心，键盘可以复位', async ({ page }) => {
  await ready(page)
  const original = await camera(page).getAttribute('transform')
  await page.mouse.move(640, 360)
  await page.mouse.wheel(0, -400)
  await expect(camera(page)).not.toHaveAttribute('transform', original!)
  await page.locator('.graph-surface').focus()
  await page.keyboard.press('0')
  await expect(camera(page)).toHaveAttribute('transform', original!)
  await page.keyboard.press('-')
  await expect(camera(page)).not.toHaveAttribute('transform', original!)
})

test('空白处拖动画布，节点拖动不改变相机或打开面板', async ({ page }) => {
  await ready(page)
  const initial = await camera(page).getAttribute('transform')
  await page.mouse.move(30, 130)
  await page.mouse.down()
  await page.mouse.move(100, 180, { steps: 5 })
  await page.mouse.up()
  await expect(camera(page)).not.toHaveAttribute('transform', initial!)
  const node = page.locator('.graph-node.node-genus')
  const original = await node.getAttribute('transform')
  const dot = await node.locator('.node-dot').boundingBox()
  const beforeDrag = await camera(page).getAttribute('transform')
  await page.mouse.move(dot!.x + dot!.width / 2, dot!.y + dot!.height / 2)
  await page.mouse.down()
  await page.mouse.move(dot!.x + dot!.width / 2 + 40, dot!.y + dot!.height / 2 + 30, { steps: 5 })
  await page.mouse.up()
  await expect(node).not.toHaveAttribute('transform', original!)
  await expect(camera(page)).toHaveAttribute('transform', beforeDrag!)
  await expect(page.locator('aside, button:not(.graph-control)')).toHaveCount(0)
  await expect(page.locator('.dragging')).toHaveCount(0)
})

test('悬停与键盘聚焦高亮节点及直接关联，移出恢复', async ({ page }) => {
  await ready(page)
  const node = page.locator('.graph-node.node-genus')
  await node.locator('.node-dot').hover()
  await expect(node).toHaveClass(/node-active/)
  await expect(page.locator('.edge-active')).toHaveCount(3)
  await expect(page.locator('.graph-node.node-muted')).toHaveCount(1)
  await page.mouse.move(10, 10)
  await expect(page.locator('.graph-node.node-muted, .edge-active')).toHaveCount(0)
  await node.focus()
  await expect(node).toHaveClass(/node-active/)
})

test('移动端和窗口变化保持图谱可见且无页面溢出', async ({ page }) => {
  await ready(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(page.locator('.graph-svg')).toHaveAttribute('viewBox', '0 0 390 844')
  for (const node of await page.locator('.node-dot').all()) {
    const box = await node.boundingBox()
    expect(box!.x).toBeGreaterThanOrEqual(0)
    expect(box!.y).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width).toBeLessThanOrEqual(390)
    expect(box!.y + box!.height).toBeLessThanOrEqual(844)
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth === innerWidth)).toBe(true)
})

test('服务暂时失败后自动重试，保持空白画布且不显示多余文本', async ({ page }) => {
  let failures = 1
  await page.route('**/api/v1/taxonomy', (route) => failures-- > 0
    ? route.fulfill({ status: 503, json: {} }) : route.fallback())
  await page.goto('/')
  await expect(page.locator('button:not(.graph-control), p, h1, aside')).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(5, { timeout: 10000 })
})

test('双指捏合缩放后可继续单指平移', async ({ page }) => {
  await ready(page)
  const surface = page.locator('.graph-surface')
  const original = await camera(page).getAttribute('transform')
  const pointer = (type: string, pointerId: number, clientX: number, clientY: number) =>
    surface.dispatchEvent(type, { pointerId, pointerType: 'touch', button: 0, clientX, clientY })
  // Synthetic pointers do not have a browser capture target.
  await page.evaluate(() => { Element.prototype.setPointerCapture = () => {} })
  await pointer('pointerdown', 1, 400, 300)
  await pointer('pointerdown', 2, 600, 300)
  await pointer('pointermove', 2, 700, 300)
  await expect(camera(page)).not.toHaveAttribute('transform', original!)
  await pointer('pointerup', 2, 700, 300)
  const pinched = await camera(page).getAttribute('transform')
  await pointer('pointermove', 1, 430, 330)
  await pointer('pointerup', 1, 430, 330)
  await expect(camera(page)).not.toHaveAttribute('transform', pinched!)
})


test('关系文字仅在悬停、选择或放大时显示，选择不改变布局', async ({ page }) => {
  await ready(page)
  const node = page.locator('.graph-node.node-genus')
  const transforms = await page.locator('.graph-node').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('transform')))
  await node.locator('.node-dot').hover()
  await expect(page.locator('.edge-label')).toHaveCount(3)
  await node.locator('.node-dot').click()
  await page.mouse.move(10, 10)
  await expect(page.locator('.edge-label')).toHaveCount(3)
  await page.mouse.click(10, 110)
  await expect(page.locator('.edge-label')).toHaveCount(0)
  expect(await page.locator('.graph-node').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('transform')))).toEqual(transforms)
  await page.locator('.graph-surface').focus()
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await expect(page.locator('.edge-label')).toHaveCount(4)
  await page.keyboard.press('0')
  await expect(page.locator('.edge-label')).toHaveCount(0)
})

test('刷新布局坐标保持一致，初始画面有四周安全留白', async ({ page }) => {
  await ready(page)
  const coords = () => page.locator('.graph-node').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('transform')))
  const original = await coords()
  for (const node of await page.locator('.node-dot, .node-label').all()) {
    const box = await node.boundingBox()
    expect(box!.x).toBeGreaterThan(1280 * .08)
    expect(box!.y).toBeGreaterThan(720 * .08)
    expect(box!.x + box!.width).toBeLessThan(1280 * .92)
    expect(box!.y + box!.height).toBeLessThan(720 * .92)
  }
  await page.reload()
  await expect(page.locator('.graph-node')).toHaveCount(5)
  expect(await coords()).toEqual(original)
})


test('节点及关系文字的屏幕尺寸不随缩放变化', async ({ page }) => {
  await ready(page)
  await page.locator('.graph-node.node-genus').locator('.node-dot').click()
  await page.mouse.move(10, 10)
  const label = page.locator('.node-label[data-node-id="genus:panthera"]')
  const beforeNode = await label.boundingBox()
  const edge = page.locator('.edge-label').first()
  const beforeEdge = await edge.boundingBox()
  await page.locator('.graph-surface').focus()
  await page.keyboard.press('+')
  const afterNode = await label.boundingBox()
  const afterEdge = await edge.boundingBox()
  expect(afterNode!.width).toBeCloseTo(beforeNode!.width, 1)
  expect(afterNode!.height).toBeCloseTo(beforeNode!.height, 1)
  expect(afterEdge!.width).toBeCloseTo(beforeEdge!.width, 1)
  expect(afterEdge!.height).toBeCloseTo(beforeEdge!.height, 1)
  await page.keyboard.press('-')
  await page.keyboard.press('-')
  const smaller = await label.boundingBox()
  expect(smaller!.width).toBeCloseTo(beforeNode!.width, 1)
  expect(smaller!.height).toBeCloseTo(beforeNode!.height, 1)
})

for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`密集物种群标签不重叠，屏幕 ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    const dense = structuredClone(taxonomy)
    dense.items[0]!.children[0]!.children[0]!.children = Array.from({ length: 24 }, (_, i) => ({
      ...tiger, id: `dense:${i}`, displayName: ['扁头豹猫', '锈斑豹猫', '婆罗洲金猫', '异他豹猫', '渔猫', '豹猫'][i % 6]! + i, children: [],
    }))
    await page.route('**/api/v1/taxonomy', (route) => route.fulfill({ json: { data: dense } }))
    await page.goto('/')
    await expect(page.getByRole('status')).toHaveCount(0)
    await expect(page.locator('.graph-node')).toHaveCount(27)
    const assertNoOverlap = async () => {
      const boxes = await page.locator('.node-label, .edge-label').evaluateAll((els) => els.map((el) => {
        const box = el.getBoundingClientRect()
        return { x: box.x, y: box.y, right: box.right, bottom: box.bottom, text: el.textContent }
      }))
      expect(boxes.length).toBeGreaterThanOrEqual(2)
      for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]!, b = boxes[j]!
        expect(a.x < b.right && a.right > b.x && a.y < b.bottom && a.bottom > b.y, `${a.text} / ${b.text}`).toBe(false)
      }
    }
    await assertNoOverlap()
    await page.locator('.graph-surface').focus()
    await page.keyboard.press('+')
    await page.keyboard.press('+')
    await page.keyboard.press('+')
    await page.keyboard.press('+')
    await waitForCameraIdle(page)
    await assertNoOverlap()
    expect(await page.locator('.node-label[data-node-id^="dense:"]').count()).toBeGreaterThan(0)
    await page.keyboard.press('0')
    const node = page.getByLabel('扁头豹猫0，物种', { exact: true })
    await node.focus()
    await expect(page.locator('.node-label[data-node-id="dense:0"]')).toBeVisible()
    await assertNoOverlap()
  })
}


test('节点名称随缩放逐级显示和隐藏，悬停可查看总览中隐藏的物种名称', async ({ page }) => {
  await ready(page)
  await page.getByRole('button', { name: '隐藏标签', exact: true }).click()
  const genusLabel = page.locator('.node-label[data-node-id="genus:panthera"]')
  const speciesLabel = page.locator('.node-label[data-node-id="mdd:tiger"]')
  await expect(genusLabel).toHaveCount(0)
  await expect(speciesLabel).toHaveCount(0)
  await page.locator('.graph-surface').focus()
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await expect(genusLabel).toBeVisible()
  await expect(speciesLabel).toHaveCount(0)
  await page.keyboard.press('+')
  await page.keyboard.press('+')
  await expect(speciesLabel).toBeVisible()
  await page.keyboard.press('-')
  await expect(speciesLabel).toHaveCount(0)
  await expect(genusLabel).toBeVisible()
  await page.keyboard.press('-')
  await page.keyboard.press('-')
  await expect(genusLabel).toHaveCount(0)
  await page.getByLabel('虎，物种', { exact: true }).locator('.node-dot').hover()
  await expect(speciesLabel).toBeVisible()
  await page.mouse.move(5, 5)
  await expect(speciesLabel).toHaveCount(0)
  await expect(page.locator('.graph-node')).toHaveCount(5)
})


for (const viewport of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`左下角按钮切换标签模式，不影响图谱视角与选择，屏幕 ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await ready(page)
    const toggle = page.locator('.label-mode-toggle')
    const icon = toggle.locator('.graph-control-icon')
    await expect(toggle).toHaveAttribute('aria-label', '隐藏标签')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    const shownIcon = await icon.getAttribute('style')
    expect(shownIcon).toContain('data:image/svg+xml')
    const box = await page.locator('.graph-controls').boundingBox()
    expect(box!.x).toBeLessThan(30)
    expect(viewport.height - box!.y - box!.height).toBeLessThan(30)
    const positions = await page.locator('.graph-node').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('transform')))
    const initialCamera = await camera(page).getAttribute('transform')
    await expect(page.locator('.node-label')).toHaveCount(5)
    await toggle.click()
    await expect(toggle).toHaveAttribute('aria-label', '显示标签')
    await expect(toggle).toHaveAttribute('aria-pressed', 'false')
    await expect(icon).not.toHaveAttribute('style', shownIcon!)
    await expect(page.locator('.node-label')).toHaveCount(2)
    await expect(camera(page)).toHaveAttribute('transform', initialCamera!)
    expect(await page.locator('.graph-node').evaluateAll((nodes) => nodes.map((n) => n.getAttribute('transform')))).toEqual(positions)
    await toggle.press('Enter')
    await expect(icon).toHaveAttribute('style', shownIcon!)
    await expect(page.locator('.node-label')).toHaveCount(5)
    await toggle.press('Space')
    await expect(page.locator('.node-label')).toHaveCount(2)
    await toggle.click()
    await page.getByLabel('虎，物种', { exact: true }).locator('.node-dot').click()
    await page.mouse.move(5, 5)
    await expect(page.getByLabel('虎，物种', { exact: true })).toHaveClass(/node-active/)
    await page.locator('.graph-surface').focus()
    await page.keyboard.press('-')
    await waitForCameraIdle(page)
    const zoomed = await camera(page).getAttribute('transform')
    await toggle.click()
    await expect(camera(page)).toHaveAttribute('transform', zoomed!)
    await expect(page.getByLabel('虎，物种', { exact: true })).toHaveClass(/node-active/)
    await expect(page.locator('.node-label[data-node-id="mdd:tiger"]')).toBeVisible()
    await page.reload()
    await expect(toggle).toHaveAttribute('aria-label', '隐藏标签')
    await expect(toggle).toHaveAttribute('aria-pressed', 'true')
    await expect(page.locator('.node-label')).toHaveCount(5)
  })
}


test('胶囊工具栏按顺序控制缩放、适应屏幕，并提供白色图标与悬停提示', async ({ page }) => {
  await ready(page)
  const toolbar = page.getByRole('group', { name: '知识图谱视图控制' })
  const controls = toolbar.getByRole('button')
  expect(await controls.evaluateAll((els) => els.map((el) => el.getAttribute('aria-label')))).toEqual([
    '放大视图', '缩小视图', '适应屏幕', '隐藏标签',
  ])
  const initialCamera = await camera(page).getAttribute('transform')
  await controls.nth(0).click()
  await expect(camera(page)).not.toHaveAttribute('transform', initialCamera!)
  const enlarged = await camera(page).getAttribute('transform')
  await controls.nth(1).click()
  await expect(camera(page)).not.toHaveAttribute('transform', enlarged!)
  await controls.nth(0).click()
  await controls.nth(2).click()
  await expect(camera(page)).toHaveAttribute('transform', initialCamera!)
  for (let i = 0; i < 4; i++) {
    await controls.nth(i).hover()
    await expect(controls.nth(i).getByRole('tooltip')).toBeVisible()
    await expect(controls.nth(i).locator('.graph-control-icon')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    const mask = await controls.nth(i).locator('.graph-control-icon').evaluate((el) => getComputedStyle(el).maskImage)
    expect(mask).not.toBe('none')
    expect(mask).toContain('svg')
  }
  await page.mouse.move(5, 5)
  await controls.nth(0).blur()
  await expect(toolbar.getByRole('tooltip')).toHaveCount(0)
  await expect(page.locator('.dragging')).toHaveCount(0)
  const glass = await toolbar.evaluate((el) => getComputedStyle(el).backdropFilter)
  expect(glass).toContain('blur(22px)')
})


test('缩放逐帧减速拖尾，连续输入累积且鼠标锚点保持不动', async ({ page }) => {
  await ready(page)
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
  const readCamera = () => camera(page).evaluate((el) => {
    const matrix = (el as SVGGElement).transform.baseVal.consolidate()!.matrix
    return { x: matrix.e, y: matrix.f, scale: matrix.a }
  })
  const original = await readCamera()
  const anchor = { x: 320, y: 240 }
  const world = { x: (anchor.x - original.x) / original.scale, y: (anchor.y - original.y) / original.scale }
  const wheel = () => page.locator('.graph-surface').dispatchEvent('wheel', {
    deltaY: -100, clientX: anchor.x, clientY: anchor.y,
  })
  await wheel()
  expect(await readCamera()).toEqual(original)
  await page.clock.runFor(64)
  const first = await readCamera()
  await page.clock.runFor(64)
  const second = await readCamera()
  await page.clock.runFor(64)
  const third = await readCamera()
  expect(first.scale).toBeGreaterThan(original.scale)
  expect(second.scale).toBeGreaterThan(first.scale)
  expect(third.scale).toBeGreaterThan(second.scale)
  expect(third.scale - second.scale).toBeLessThan(second.scale - first.scale)
  for (const state of [first, second, third]) {
    expect(state.x + world.x * state.scale).toBeCloseTo(anchor.x, 3)
    expect(state.y + world.y * state.scale).toBeCloseTo(anchor.y, 3)
  }
  await wheel()
  await wheel()
  await page.clock.runFor(1200)
  const settled = await readCamera()
  expect(settled.scale).toBeCloseTo(original.scale * Math.exp(0.45), 5)
  await page.clock.runFor(200)
  expect(await readCamera()).toEqual(settled)
})

test('拖动画布接管缩放拖尾，松手后相机不再漂移', async ({ page }) => {
  await ready(page)
  await page.clock.install({ time: new Date('2026-01-01T00:00:00Z') })
  await page.clock.pauseAt(new Date('2026-01-01T00:00:01Z'))
  const surface = page.locator('.graph-surface')
  await surface.dispatchEvent('wheel', { deltaY: -400, clientX: 300, clientY: 200 })
  await page.clock.runFor(64)
  const before = await camera(page).getAttribute('transform')
  await page.mouse.move(20, 120)
  await page.mouse.down()
  await page.mouse.move(70, 150)
  await page.mouse.up()
  const dragged = await camera(page).getAttribute('transform')
  expect(dragged).not.toBe(before)
  await page.clock.runFor(1200)
  expect(await camera(page).getAttribute('transform')).toBe(dragged)
})

test('透视推进产生不同的尺寸变化，旋转后可复位，双击定位对准目标', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ready(page)
  const nodes = page.locator('.graph-node')
  const snapshot = () => nodes.evaluateAll(elements => elements.map(element => ({
    depth: Number(element.getAttribute('data-depth')),
    width: element.querySelector('.node-dot')!.getBoundingClientRect().width,
    id: element.getAttribute('aria-label'),
  })))
  const initial = await snapshot()
  await page.getByRole('button', { name: '放大视图', exact: true }).click()
  const closer = await snapshot()
  const ratios = closer.map((point, index) => point.width / initial[index]!.width)
  expect(Math.min(...ratios)).toBeGreaterThan(1)
  expect(Math.max(...ratios) - Math.min(...ratios)).toBeGreaterThan(.005)
  await page.mouse.move(90, 200)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(270, 260)
  await page.mouse.up({ button: 'right' })
  expect(await snapshot()).not.toEqual(closer)
  await page.getByRole('button', { name: '适应屏幕', exact: true }).click()
  expect(await snapshot()).toEqual(initial)
  const genus = page.locator('.graph-node.node-genus')
  await genus.locator('.node-dot').dblclick()
  await page.locator('.label-mode-toggle').hover()
  await expect(genus).toHaveClass(/node-active/)
  const box = await genus.boundingBox()
  expect(box!.x + box!.width / 2).toBeCloseTo(640, 1)
  expect(box!.y + box!.height / 2).toBeCloseTo(412, 1)
})

test('WebGL 在切换主题时正确读取生产构建压缩的三位色值', async ({ page }) => {
  await ready(page)
  await expect(page.locator('.graph-svg')).toHaveClass(/accelerated/)
  await page.addStyleTag({ content: `
    .graph-page[data-theme="dark"] .graph-webgl { --halo: #fff; --halo-border: #b8b8b8; }
    .graph-page[data-theme="light"] .graph-webgl { --halo: #333; --halo-border: #123; }
  ` })
  const palette = () => page.locator('canvas.graph-webgl').evaluate((canvas: HTMLCanvasElement) => {
    const gl = canvas.getContext('webgl2')!
    const program = gl.getParameter(gl.CURRENT_PROGRAM)
    return ['halo', 'ring'].map(name => {
      const rgb: Float32Array = gl.getUniform(program, gl.getUniformLocation(program, name)!)
      return Array.from(rgb, value => Math.round(value * 255))
    })
  })
  await page.locator('.theme-toggle').click()
  expect(await palette()).toEqual([[51, 51, 51], [17, 34, 51]])
  await page.locator('.theme-toggle').click()
  expect(await palette()).toEqual([[255, 255, 255], [184, 184, 184]])
})

async function disableWebGL(page: Page) {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext
    HTMLCanvasElement.prototype.getContext = new Proxy(original, {
      apply(target, canvas, args) {
        return args[0] === 'webgl2' ? null : Reflect.apply(target, canvas, args)
      },
    })
  })
}

test('日夜模式下分类节点逐级变淡，悬停时恢复高亮', async ({ page }) => {
  await disableWebGL(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ready(page)
  const node = (rank: string) => page.locator(`.graph-node.node-${rank}`).first()
  const checkRanks = async (fill: string) => {
    await expect(node('family').locator('.node-dot')).toHaveCSS('fill', fill)
    await expect(node('family')).toHaveCSS('opacity', '1')
    await expect(node('subfamily')).toHaveCSS('opacity', '0.82')
    await expect(node('genus')).toHaveCSS('opacity', '0.6')
    await expect(node('species')).toHaveCSS('opacity', '0.4')
  }
  await checkRanks('rgb(255, 255, 255)')
  await page.locator('.theme-toggle').click()
  await checkRanks('rgb(0, 0, 0)')
  await node('genus').locator('.node-dot').hover()
  await expect(node('genus')).toHaveCSS('opacity', '1')
  await expect(node('species')).toHaveCSS('opacity', '0.4')
  await page.mouse.move(10, 110)
  await expect(node('genus')).toHaveCSS('opacity', '0.6')
})

test('左键选中后仅当前节点高亮，直接邻居和其他节点均变暗，悬停不转移选择', async ({ page }) => {
  await disableWebGL(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ready(page)
  const genus = page.locator('.graph-node.node-genus')
  const family = page.locator('.graph-node.node-family')
  const species = page.locator('.graph-node.node-species').first()
  await genus.locator('.node-dot').click()
  await expect(page.locator('.graph-node.node-muted')).toHaveCount(4)
  await expect(page.locator('.graph-labels .node-muted')).toHaveCount(4)
  await expect(page.locator('.edge-active')).toHaveCount(3)
  await expect(genus).toHaveCSS('opacity', '1')
  await expect(species).toHaveCSS('opacity', '0.24')
  await expect(family).toHaveCSS('opacity', '0.6')
  await family.locator('.node-dot').hover()
  await expect(genus).toHaveClass(/node-active/)
  await expect(family).toHaveCSS('opacity', '0.6')
  await family.locator('.node-dot').click()
  await expect(family).toHaveCSS('opacity', '1')
  await expect(genus).toHaveCSS('opacity', '0.36')
  await page.mouse.click(10, 110)
  await expect(page.locator('.graph-node.node-muted')).toHaveCount(0)
  await expect(genus).toHaveCSS('opacity', '0.6')
  await expect(species).toHaveCSS('opacity', '0.4')
})

test('WebGL 不可用时保留三维投影和节点交互', async ({ page }) => {
  await disableWebGL(page)
  await ready(page)
  await expect(page.locator('.graph-svg')).not.toHaveClass(/accelerated/)
  await expect(page.locator('.graph-edge path').first()).toHaveAttribute('d', /^M/)
  const node = page.locator('.graph-node.node-genus')
  await node.locator('.node-dot').click()
  await page.mouse.move(10, 110)
  await expect(node).toHaveClass(/node-active/)
})

test('前景节点悬停时保留失焦，选择后镜头对焦到它的深度', async ({ page }) => {
  await disableWebGL(page)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await ready(page)
  await page.mouse.move(110, 220)
  await page.mouse.down({ button: 'right' })
  await page.mouse.move(350, 240)
  await page.mouse.up({ button: 'right' })
  const family = page.locator('.graph-node.node-family')
  const filter = () => family.evaluate(node => getComputedStyle(node).filter)
  const before = await filter()
  expect(before).not.toBe('blur(0px)')
  await family.locator('.node-dot').hover()
  await expect(family).toHaveClass(/node-active/)
  expect(await filter()).toBe(before)
  await family.locator('.node-dot').click()
  await expect.poll(filter).toBe('blur(0px)')
})

test.describe('全局搜索', () => {
  const china = { id: 'country:CN', kind: 'country', displayName: '中国', nameEn: 'China', iso2: 'CN' }
  const asia = { id: 'continent:AS', kind: 'continent', displayName: '亚洲', nameEn: 'Asia', iso2: null }
  const list = (items: unknown[]) => ({ data: { items, page: { number: 1, size: 100, total: items.length } } })
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/v1/**', route => {
      const url = new URL(route.request().url())
      const path = decodeURIComponent(url.pathname)
      const q = url.searchParams.get('q')
      if (path.endsWith('/taxonomy')) return route.fallback()
      if (path.endsWith('/regions')) {
        const items = [china, asia].filter(region => q && region.displayName.includes(q))
        return route.fulfill({ json: list(items) })
      }
      if (path.includes('/regions/') && path.endsWith('/species')) {
        return route.fulfill({ json: list([url.searchParams.get('presence') === 'reported' ? leopard : tiger]) })
      }
      if (path.endsWith('/species')) {
        return route.fulfill({ json: list(q === 'Ounce' || q === '豹' ? [leopard] : []) })
      }
      return route.fulfill({ status: 503 })
    })
    await ready(page)
  })

  test('匹配中英文名、学名及别名，键盘跨组导航并定位，最近记录可复用和清空', async ({ page }) => {
    const input = page.getByRole('combobox')
    const options = page.getByRole('option')
    await page.getByRole('button', { name: '全局搜索' }).click()
    await expect(input).toBeFocused()
    for (const [query, label] of [['FELIDAE', '猫科'], ['Pantherinae', '豹亚科'], ['snow LEOPARD', '雪豹'], ['Ounce', '雪豹']] as const) {
      await input.fill(query)
      await expect(options.first()).toContainText(label)
    }
    await input.fill('豹')
    await expect(page.getByRole('group', { name: '分类', exact: true }).getByRole('option')).toHaveCount(2)
    await expect(page.getByRole('group', { name: '物种', exact: true }).getByRole('option')).toHaveCount(1)
    await input.fill('Panthera')
    await expect(options.first()).toContainText('豹属')
    await input.press('ArrowUp')
    await expect(page.getByRole('option', { selected: true })).toContainText('雪豹')
    await input.press('ArrowDown')
    await expect(page.getByRole('option', { selected: true })).toContainText('豹属')
    await input.press('ArrowDown')
    const before = await camera(page).getAttribute('transform')
    await input.press('Enter')
    await expect(input).toHaveCount(0)
    await expect(page.locator('.species-sidebar h1')).toHaveText('虎')
    await expect(camera(page)).not.toHaveAttribute('transform', before!)
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('option')).toContainText('虎')
    await input.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(page.locator('.species-sidebar h1')).toHaveText('虎')
    await page.reload()
    await expect(page.locator('.graph-page')).not.toHaveAttribute('inert')
    await page.keyboard.press('Meta+k')
    await expect(options).toHaveCount(1)
    await options.click()
    await expect(page.locator('.species-sidebar h1')).toHaveText('虎')
    await page.keyboard.press('Control+k')
    await expect(options).toHaveCount(1)
    await page.getByRole('button', { name: '清空记录' }).click()
    await expect(options).toHaveCount(0)
    await expect(input).toBeFocused()
  })

  test('地区定位保留两类分布关系，切换地区和取消选择时清理临时节点', async ({ page }) => {
    const input = page.getByRole('combobox')
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const [label, selector, type] of [['中国', '.node-country', '国家或地区'], ['亚洲', '.node-continent', '大洲']] as const) {
      await page.keyboard.press('Control+k')
      await input.fill(label)
      const option = page.getByRole('option', { name: new RegExp(label) })
      await expect(option.locator('.item-type')).toHaveText(type)
      await option.click()
      await expect(page.locator('.graph-node' + selector + '.node-active')).toHaveCount(1)
      await expect(page.locator('.graph-node.node-country, .graph-node.node-continent')).toHaveCount(1)
      await expect(page.locator('.edge-active')).toHaveCount(2)
      await expect(page.locator('.edge-active .edge-uncertain')).toHaveCount(1)
      await expect(page.locator('aside')).toHaveCount(0)
    }
    await page.keyboard.press('Escape')
    await expect(page.locator('.graph-node.node-country, .graph-node.node-continent')).toHaveCount(0)
    await expect(page.locator('.graph-edge')).toHaveCount(4)
  })

  test('悬停结果临时移动镜头，移出及取消恢复原视角，点击后保留定位', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const surface = page.locator('.graph-surface')
    await surface.press('+')
    await surface.press('ArrowRight')
    await page.mouse.move(100, 200)
    await page.mouse.down({ button: 'right' })
    await page.mouse.move(230, 240)
    await page.mouse.up({ button: 'right' })
    await page.mouse.move(8, 8)
    await page.keyboard.press('Control+k')
    const original = await camera(page).getAttribute('transform')
    const input = page.getByRole('combobox')
    await input.fill('Panthera')
    const genus = page.getByRole('option').filter({ hasText: '豹属' })
    const tiger = page.getByRole('option').filter({ hasText: '虎' })
    await genus.hover()
    await expect(page.locator('.graph-node.node-genus')).toHaveClass(/node-active/)
    await expect(camera(page)).not.toHaveAttribute('transform', original!)
    await expect(page.locator('aside')).toHaveCount(0)
    await input.hover()
    await expect(camera(page)).toHaveAttribute('transform', original!)
    await tiger.hover()
    await expect(page.getByLabel('虎，物种', { exact: true })).toHaveClass(/node-active/)
    await input.press('Escape')
    await expect(input).toHaveCount(0)
    await expect(camera(page)).toHaveAttribute('transform', original!)
    await page.keyboard.press('Control+k')
    await input.fill('Panthera')
    await tiger.hover()
    const preview = await camera(page).getAttribute('transform')
    await tiger.click()
    await expect(input).toHaveCount(0)
    await expect(page.locator('.species-sidebar h1')).toHaveText('虎')
    await expect(camera(page)).toHaveAttribute('transform', preview!)
    await page.mouse.move(8, 8)
    await expect(camera(page)).toHaveAttribute('transform', preview!)
  })

  test('地区悬停移出后清理预览，延迟响应不会改变恢复后的视角', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox')
    const original = await camera(page).getAttribute('transform')
    await input.fill('中国')
    const result = page.getByRole('option', { name: /中国/ })
    await result.hover()
    await expect(page.locator('.graph-node.node-country.node-active')).toHaveCount(1)
    await expect(page.locator('.edge-active')).toHaveCount(2)
    await input.hover()
    await expect(page.locator('.graph-node.node-country')).toHaveCount(0)
    await expect(camera(page)).toHaveAttribute('transform', original!)
    await page.route('**/api/v1/regions/*/species?*', async route => {
      await new Promise(resolve => setTimeout(resolve, 500))
      await route.fulfill({ json: list([leopard]) }).catch(() => {})
    })
    await input.fill('亚洲')
    await page.getByRole('option', { name: /亚洲/ }).hover()
    await input.hover()
    await page.waitForTimeout(650)
    await expect(page.locator('.graph-node.node-continent')).toHaveCount(0)
    await expect(camera(page)).toHaveAttribute('transform', original!)
    await input.press('Escape')
  })

  test('取消和选择结果均播放关闭逆动画，最近搜索使用圆角矩形标签', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await page.keyboard.press('Control+k')
    const input = page.getByRole('combobox')
    const dialog = page.getByRole('dialog', { name: '全局搜索', exact: true })
    const checkExit = async (trigger: () => Promise<unknown>) => {
      // Exercise closing after the entrance animation has already finished.
      await dialog.evaluate(async element => {
        await Promise.all(element.getAnimations().map(animation => animation.finished))
      })
      const samples = dialog.evaluate(async element => {
        const frames: { opacity: number; y: number }[] = []
        const started = performance.now()
        while (element.isConnected && performance.now() - started < 1500) {
          await new Promise(requestAnimationFrame)
          if (!element.isConnected || !element.classList.contains('is-closing')) continue
          const style = getComputedStyle(element)
          frames.push({ opacity: Number(style.opacity), y: new DOMMatrix(style.transform).m42 })
        }
        return frames
      })
      await trigger()
      const frames = await samples
      expect(frames.some(frame => frame.opacity > .2 && frame.opacity < .8 && frame.y < 0)).toBe(true)
      expect(frames.at(-1)!.opacity).toBeLessThan(.2)
      await expect(dialog).toHaveCount(0)
    }
    await input.fill('Panthera')
    await checkExit(() => input.press('Escape'))
    await page.keyboard.press('Control+k')
    await input.fill('Panthera')
    await checkExit(() => input.press('Enter'))
    await page.keyboard.press('Control+k')
    await checkExit(() => page.mouse.click(8, 8))
    await page.keyboard.press('Control+k')
    await expect(page.getByRole('option')).toHaveText('豹属')
    await expect(page.getByRole('option')).toHaveCSS('border-radius', '8px')
    await input.press('Escape')
  })

  test('远端查询失败时仍可按学名定位分类，支持点击遮罩关闭', async ({ page }) => {
    await page.route('**/api/v1/species?*', route => route.fulfill({ status: 503 }))
    await page.locator('.label-mode-toggle').press('Control+k')
    const input = page.getByRole('combobox')
    await input.fill('Panthera')
    await expect(page.getByRole('status')).toContainText('部分结果加载失败')
    await input.press('Enter')
    await expect(page.locator('.graph-node.node-genus.node-active')).toHaveCount(1)
    await expect(page.locator('.species-sidebar h1')).toHaveText('豹属')
    await page.keyboard.press('Control+k')
    await expect(input).toBeFocused()
    await page.mouse.click(8, 8)
    await expect(input).toHaveCount(0)
    await expect(page.locator('.species-sidebar h1')).toHaveText('豹属')
  })
})
