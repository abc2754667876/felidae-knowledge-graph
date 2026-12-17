import { expect, test as base, type CDPSession } from '@playwright/test'
import { prepareAudioGraph } from './helpers/graphAudio'

// Enforce autoplay restrictions instead of mocking resume() as successful.
const test = base.extend({
  browser: async ({ playwright, browserName }, use) => {
    const browser = await playwright[browserName].launch({
      ...(browserName === 'chromium' ? { args: ['--autoplay-policy=document-user-activation-required'] } : {}),
    })
    await use(browser)
    await browser.close()
  },
})
// Trace snapshot scripts also grant activation while inspecting the document.
test.use({ trace: 'off' })

// Playwright's normal evaluate/locator helpers can grant user activation. CDP
// with userGesture:false lets us inspect a genuinely untouched document.
async function snapshot(cdp: CDPSession) {
  const result = await cdp.send('Runtime.evaluate', {
    expression: `JSON.stringify({
      ready: !document.querySelector('[role="status"]') && !!document.querySelector('.graph-node'),
      activated: navigator.userActivation.hasBeenActive,
      state: window.graphAudioDiagnostics?.context.state,
      peak: window.graphAudioDiagnostics?.peak,
      starts: window.graphAudioDiagnostics?.starts,
      volume: window.graphAudioDiagnostics?.volume,
      prompt: !!document.querySelector('.sound-unlock'),
    })`,
    returnByValue: true,
    userGesture: false,
  })
  return JSON.parse(result.result.value) as {
    ready: boolean; activated: boolean; state: string; peak: number
    starts: number; volume: number; prompt: boolean
  }
}

test.beforeEach(async ({ page }) => { await prepareAudioGraph(page) })

test('首次滚轮被拦截时不显示提示，点击后无需拖动即可播放缩放音效', async ({ page }) => {
  const cdp = await page.context().newCDPSession(page)
  await page.goto('/')
  await expect.poll(async () => (await snapshot(cdp)).ready).toBe(true)
  expect((await snapshot(cdp)).activated).toBe(false)
  await page.mouse.move(640, 360)
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await snapshot(cdp)).state).toBe('suspended')
  expect((await snapshot(cdp)).prompt).toBe(false)
  // A click anywhere unlocks audio; no drag and no zoom action is necessary.
  await page.mouse.click(300, 500)
  await expect.poll(async () => (await snapshot(cdp)).state).toBe('running')
  await expect.poll(async () => (await snapshot(cdp)).prompt).toBe(false)
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => (await snapshot(cdp)).peak).toBeGreaterThan(0.005)
  expect((await snapshot(cdp)).volume).toBeCloseTo(0.16)
})

for (const input of ['button', 'keyboard'] as const) {
  test(`首次通过${input}缩放即可发声，随后移动音效也可播放`, async ({ page }) => {
    const cdp = await page.context().newCDPSession(page)
    await page.goto('/')
    await expect.poll(async () => (await snapshot(cdp)).ready).toBe(true)
    expect((await snapshot(cdp)).activated).toBe(false)
    if (input === 'button') {
      // Locate the button without granting activation before the real click.
      const { result } = await cdp.send('Runtime.evaluate', {
        expression: `document.querySelector('.graph-controls [aria-label="放大视图"]').getBoundingClientRect().toJSON()`,
        returnByValue: true,
        userGesture: false,
      })
      const { x, y, width, height } = result.value
      await page.mouse.click(x + width / 2, y + height / 2)
    } else {
      await page.keyboard.press('Tab')
      await page.keyboard.press('+')
    }
    await expect.poll(async () => (await snapshot(cdp)).peak).toBeGreaterThan(0.005)
    const starts = (await snapshot(cdp)).starts
    await page.mouse.move(300, 500)
    await page.mouse.down()
    await cdp.send('Runtime.evaluate', {
      expression: 'window.graphAudioDiagnostics.peak = 0', userGesture: false,
    })
    await page.mouse.move(350, 530, { steps: 5 })
    await expect.poll(async () => (await snapshot(cdp)).starts).toBeGreaterThan(starts)
    await expect.poll(async () => (await snapshot(cdp)).peak).toBeGreaterThan(0.005)
    await page.mouse.up()
  })
}

test('侧栏打开和关闭分别播放一次音效，切换物种不重复播放', async ({ page }) => {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [{
    id: 'family:felidae', rank: 'family', displayName: '猫科', children: [
      { id: 'species:tiger', rank: 'species', displayName: '虎', children: [] },
      { id: 'species:leopard', rank: 'species', displayName: '豹', children: [] },
    ],
  }] } } }))
  await page.route('**/api/v1/species/**', route => route.fulfill({ status: 503 }))
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  const starts = () => page.evaluate(() => window.graphAudioDiagnostics?.starts ?? 0)
  expect(await starts()).toBe(0)
  const tiger = page.getByLabel('虎，物种', { exact: true })
  await tiger.press('Enter')
  await expect(page.getByRole('complementary')).toBeVisible()
  await expect.poll(starts).toBe(1)
  await expect.poll(() => page.evaluate(() => window.graphAudioDiagnostics.peak)).toBeGreaterThan(0.005)
  await page.getByLabel('豹，物种', { exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: '豹', exact: true })).toBeVisible()
  expect(await starts()).toBe(1)
  await page.getByRole('button', { name: '关闭物种详情' }).click()
  await expect.poll(starts).toBe(2)
  await expect(page.getByRole('complementary')).toHaveCount(0)
  await tiger.press('Enter')
  await expect.poll(starts).toBe(3)
  await tiger.press('Escape')
  await expect.poll(starts).toBe(4)
  await expect(page.getByRole('complementary')).toHaveCount(0)
})

test('侧栏打开、切换到雪豹及关闭雪豹时播放专属音效，切走时不播放', async ({ page }) => {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [{
    id: 'family:felidae', rank: 'family', displayName: '猫科', children: [
      { id: 'mdd:1006024', rank: 'species', displayName: '雪豹', children: [] },
      { id: 'species:tiger', rank: 'species', displayName: '虎', children: [] },
    ],
  }] } } }))
  await page.route('**/api/v1/species/**', route => route.fulfill({ status: 503 }))
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  const starts = () => page.evaluate(() => window.graphAudioDiagnostics?.starts ?? 0)
  const snowLeopard = page.getByLabel('雪豹，物种', { exact: true })
  // A pointer click starts both the existing sidebar sound and the new sound.
  await snowLeopard.click({ force: true })
  await expect(page.getByRole('heading', { name: '雪豹', exact: true })).toBeVisible()
  await expect.poll(starts).toBe(2)
  await page.getByLabel('虎，物种', { exact: true }).press('Enter')
  await expect(page.getByRole('heading', { name: '虎', exact: true })).toBeVisible()
  expect(await starts()).toBe(2)
  // Keyboard selection also plays the special sound with the sidebar already open.
  await snowLeopard.press('Enter')
  await expect.poll(starts).toBe(3)
  await snowLeopard.press('Enter')
  await expect(page.getByRole('complementary')).toHaveCount(0)
  expect(await starts()).toBe(5)
})

test('从分类名录进入雪豹详情和关闭侧栏时均叠加专属音效', async ({ page }) => {
  await page.route('**/api/v1/taxa/**', route => route.fulfill({ status: 503 }))
  await page.route('**/api/v1/taxa/*/species?*', route => route.fulfill({ json: { data: {
    items: [{ id: 'mdd:1006024', displayName: '雪豹' }], page: { number: 1, total: 1 },
  } } }))
  await page.route('**/api/v1/species/**', route => route.fulfill({ status: 503 }))
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  const starts = () => page.evaluate(() => window.graphAudioDiagnostics?.starts ?? 0)
  await page.getByLabel('猫科，科', { exact: true }).press('Enter')
  await page.getByRole('button', { name: '物种名录' }).click()
  await expect.poll(starts).toBe(2)
  await page.getByRole('button', { name: '查看雪豹的物种详情' }).click()
  await expect(page.getByRole('heading', { name: '雪豹', exact: true })).toBeVisible()
  await expect.poll(starts).toBe(4)
  await page.getByRole('button', { name: '关闭物种详情' }).click()
  await expect(page.getByRole('complementary')).toHaveCount(0)
  expect(await starts()).toBe(6)
})

test('节点悬停音效不重复触发，点击科节点播放侧栏音效', async ({ page }) => {
  await page.route('**/api/v1/taxa/**', route => route.fulfill({ status: 503 }))
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  const node = page.getByLabel('猫科，科', { exact: true })
  await node.hover({ force: true })
  // Hover cannot unlock autoplay and must not queue sound until the next click.
  expect(await page.evaluate(() => window.graphAudioDiagnostics)).toBeUndefined()
  await page.mouse.move(10, 650)
  await page.keyboard.press('Shift')
  const starts = () => page.evaluate(() => window.graphAudioDiagnostics?.starts ?? 0)
  expect(await starts()).toBe(0)
  await node.hover({ force: true })
  await expect.poll(starts).toBe(1)
  await node.click({ force: true })
  await expect.poll(starts).toBe(2)
  await page.mouse.move(10, 650)
  await node.hover({ force: true })
  await expect.poll(starts).toBe(2)
  await page.mouse.move(10, 650)
  await page.keyboard.press('Escape')
  await node.hover({ force: true })
  await expect.poll(starts).toBe(4)
})

test('侧栏图片切换和来源展开收起均播放点击音效，箭头及内容有动画', async ({ page }) => {
  await page.route('**/api/v1/taxonomy', route => route.fulfill({ json: { data: { items: [{
    id: 'family:felidae', rank: 'family', displayName: '猫科', children: [
      { id: 'mdd:1006019', rank: 'species', displayName: '豹', children: [] },
    ],
  }] } } }))
  await page.route('**/api/v1/species/**', route => route.fulfill({ status: 503 }))
  await page.route('https://felidae.oss-cn-beijing.aliyuncs.com/**', route => route.fulfill({
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1" height="1"/>', contentType: 'image/svg+xml',
    headers: { 'Access-Control-Allow-Origin': '*' },
  }))
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveCount(0)
  await page.getByLabel('豹，物种', { exact: true }).press('Enter')
  const starts = () => page.evaluate(() => window.graphAudioDiagnostics?.starts ?? 0)
  await expect.poll(starts).toBe(1)
  const gallery = page.getByRole('figure', { name: '物种照片' })
  await expect(gallery).toContainText('1 / 2')
  await page.getByRole('button', { name: '下一张照片' }).click()
  await expect(gallery).toContainText('2 / 2')
  await expect.poll(starts).toBe(2)
  await page.getByRole('button', { name: '上一张照片' }).click()
  await expect(gallery).toContainText('1 / 2')
  await expect.poll(starts).toBe(3)
  const toggle = page.getByRole('button', { name: '查看来源与事实证据' })
  const arrow = toggle.locator('.sources-chevron')
  const panel = page.locator('#species-evidence')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toHaveAttribute('inert', '')
  expect((await panel.boundingBox())!.height).toBe(0)
  await expect(arrow).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await toggle.click()
  await expect.poll(starts).toBe(4)
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await expect(arrow).toHaveCSS('transform', 'matrix(-1, 0, 0, -1, 0, 0)')
  await expect(panel).toHaveCSS('opacity', '1')
  await expect.poll(async () => (await panel.boundingBox())!.height).toBeGreaterThan(0)
  await expect(panel).toHaveCSS('transition-property', 'height, opacity')
  await toggle.click()
  await expect.poll(starts).toBe(5)
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(panel).toHaveAttribute('inert', '')
  await expect(arrow).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 0, 0)')
  await expect.poll(async () => (await panel.boundingBox())!.height).toBe(0)
  await page.getByRole('button', { name: '查看大图' }).click()
  await expect.poll(starts).toBe(6)
  const viewer = page.getByRole('dialog')
  await viewer.getByRole('button', { name: '下一张照片' }).click()
  await expect.poll(starts).toBe(7)
  await viewer.getByRole('button', { name: '上一张照片' }).click()
  await expect.poll(starts).toBe(8)
  await viewer.getByRole('button', { name: '关闭大图' }).click()
  await expect.poll(starts).toBe(9)
  await expect(viewer).not.toBeVisible()
})
