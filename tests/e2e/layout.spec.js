// Card layout in a real browser: what jsdom can't measure.
import { test, expect, seed, openEvening, routine, primary, current } from './helpers.js'

const longSteps = Array.from({ length: 25 }, (_, i) => `Step ${i + 1}: a deliberately long instruction that wraps over two or three lines on a phone`)
const longCard = routine({ exercises: [
  { id: 1, section: 'Floor', title: 'Supported reclined bound angle with a bolster under the spine and blocks under the knees',
    subtitle: 'Fully passive', timing: '3 min', duration: 180, steps: longSteps, note: 'Breathe into the belly the whole time.' },
  { id: 2, section: 'Standing', title: 'Next', timing: '1 min', duration: 60, steps: ['x'] },
] })
const longSection = routine({ exercises: [
  { id: 1, section: 'Floor and mat work — the slow section', title: 'Lizard', timing: '90 sec per side', duration: 180, bilateral: true, steps: ['a', 'b'] },
  { id: 2, section: 'Standing', title: 'Next', timing: '1 min', duration: 60, steps: ['x'] },
] })
longSection.sections = [{ name: 'Floor and mat work — the slow section', color: '#b8785a' }, { name: 'Standing', color: '#c4956a' }]

const steps = (page) => current(page).locator('[data-steps]')
const box = (locator) => locator.evaluate(el => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right } })
const controlsTop = async (page) => (await primary(page).boundingBox()).y

for (const [name, viewport] of [['phone', { width: 390, height: 700 }], ['desktop', { width: 1100, height: 760 }]]) {
  test.describe(`a long card on ${name}`, () => {
    test.use({ viewport, ...(name === 'phone' ? { isMobile: true, hasTouch: true } : {}) })

    test('keeps the card on screen, clear of the controls', async ({ page }) => {
      await seed(page, longCard)
      await openEvening(page)
      const card = await box(current(page))
      expect(card.top).toBeGreaterThanOrEqual(0)
      expect(card.bottom).toBeLessThanOrEqual(await controlsTop(page))
    })

    test('scrolls its steps to the last one and the note', async ({ page }) => {
      await seed(page, longCard)
      await openEvening(page)
      const list = steps(page)
      const fits = await list.evaluate(el => el.scrollHeight <= el.clientHeight)
      expect(fits).toBe(false)
      await list.evaluate(el => { el.scrollTop = el.scrollHeight })
      const listBox = await box(list)
      const last = await box(current(page).getByText('Step 25:', { exact: false }))
      const note = await box(current(page).locator('[data-note]'))
      expect(last.bottom).toBeLessThanOrEqual(listBox.bottom + 1)
      expect(note.bottom).toBeLessThanOrEqual(listBox.bottom + 1)
      expect(note.top).toBeGreaterThanOrEqual(listBox.top)
    })

    test('fades at the bottom while there is more, and at the top once scrolled', async ({ page }) => {
      await seed(page, longCard)
      await openEvening(page)
      await expect(current(page).locator('[data-fade="bottom"]')).toHaveCount(1)
      await expect(current(page).locator('[data-fade="top"]')).toHaveCount(0)
      await steps(page).evaluate(el => { el.scrollTop = el.scrollHeight; el.dispatchEvent(new Event('scroll')) })
      await expect(current(page).locator('[data-fade="top"]')).toHaveCount(1)
      await expect(current(page).locator('[data-fade="bottom"]')).toHaveCount(0)
    })

    test('keeps the title in place while the steps scroll', async ({ page }) => {
      await seed(page, longCard)
      await openEvening(page)
      const title = current(page).getByText('Supported reclined', { exact: false })
      const before = await box(title)
      await steps(page).evaluate(el => { el.scrollTop = 400 })
      expect((await box(title)).top).toBe(before.top)
    })

    // Headless Chromium hides every scrollbar itself, so the gutter can't be
    // measured; the style that hides it on a real device is what's checked.
    test('hides the scrollbar', async ({ page }) => {
      await seed(page, longCard)
      await openEvening(page)
      expect(await steps(page).evaluate(el => getComputedStyle(el).scrollbarWidth)).toBe('none')
    })
  })
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 700 }, isMobile: true, hasTouch: true })

  test('the card starts below the mode switcher', async ({ page }) => {
    await seed(page, longCard)
    await openEvening(page)
    const switcher = await page.getByRole('button', { name: 'EVENINGFLOW', exact: true }).boundingBox()
    const card = await box(current(page))
    expect(card.top).toBeGreaterThanOrEqual(switcher.y + switcher.height)
  })

  test('a long section name wraps without cutting off the counter', async ({ page }) => {
    await seed(page, longSection)
    await openEvening(page)
    const counter = current(page).getByText('01 / 02')
    await expect(counter).toBeVisible()
    const c = await box(counter)
    const card = await box(current(page))
    expect(c.right).toBeLessThanOrEqual(card.right)
    // On one line: squeezed, "01 / 02" breaks in two inside its own box,
    // which shows as its height doubling (flex makes it a single block, so
    // counting line boxes doesn't see it).
    expect(await counter.evaluate(el => el.getBoundingClientRect().height < parseFloat(getComputedStyle(el).fontSize) * 2)).toBe(true)
  })

  // Turned sideways the card is shorter (wider lines, less height to fill),
  // and is placed from its height — so a height measured upright would put
  // it in the wrong place. Mirrors EveningMode's centring: a 700px-wide
  // window counts as desktop there (68px top inset, 15% upward shift).
  test('the card re-measures after the phone is turned', async ({ page }) => {
    await seed(page, longCard)
    await openEvening(page)
    await page.setViewportSize({ width: 700, height: 390 })
    await page.waitForTimeout(600)
    const { top, height } = await current(page).evaluate(el => ({ top: el.getBoundingClientRect().top, height: el.offsetHeight }))
    const expected = Math.max(68, (390 - height) / 2 - height * 0.15)
    expect(Math.abs(top - expected)).toBeLessThan(2)
  })

  test('the next card fades out before the controls', async ({ page }) => {
    await seed(page, longCard)
    await openEvening(page)
    const next = page.locator('div[style*="mask-image"]').filter({ hasText: 'Next' })
    await expect(next).toHaveCount(1)
    expect(await next.evaluate(el => getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage)).toContain('linear-gradient')
  })
})

test.describe('the mode switcher with the task timer on', () => {
  const work = { id: 'w1', name: 'W', durations: { work: 25, micro: 2, short: 5, long: 15 }, taskTimerEnabled: true, taskDuration: 50 }
  for (const width of [320, 360, 390]) {
    test(`fits a ${width}px screen`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 })
      await page.addInitScript((w) => localStorage.setItem('alignedflow-work-presets', w), JSON.stringify({ presets: [work], activeId: 'w1' }))
      await page.goto('/')
      const pill = page.getByRole('button', { name: 'WORKFLOW', exact: true }).locator('xpath=ancestor::div[contains(@style, "fixed")][1]')
      await expect(pill).toContainText('TASK')
      const b = await pill.boundingBox()
      expect(b.x).toBeGreaterThanOrEqual(0)
      expect(b.x + b.width).toBeLessThanOrEqual(width)
    })
  }
})
