import { test, expect, seed, openEvening, routine, primary, current } from './helpers.js'

// 4s right, the 4s switch, 2s left.
const uneven = routine({ exercises: [
  { id: 1, section: 'Floor', title: 'Foam roller', timing: 'Right 4 · Left 2', duration: 6, bilateral: true,
    sides: [4, 2], sideNames: ['Right', 'Left'], steps: ['roll'] },
  { id: 2, section: 'Standing', title: 'Next', timing: '3s', duration: 3, steps: ['x'] },
] })

test('an uneven, named card runs Right, switches to Left, then Left for its shorter time', async ({ page }) => {
  await seed(page, uneven)
  await openEvening(page)
  await primary(page).click()
  await expect(current(page).getByText('Right', { exact: true })).toBeVisible({ timeout: 8000 })
  const rightStarted = Date.now()
  await expect(current(page)).toContainText('Switch to Left', { timeout: 8000 })
  // Right ran its 4s, not the 5s an even split of 6+4 would give it.
  expect(Date.now() - rightStarted).toBeLessThan(4800)
  await expect(current(page).getByText('Left', { exact: true })).toBeVisible({ timeout: 8000 })
  const leftStarted = Date.now()
  await expect(current(page)).toContainText('Next', { timeout: 8000 })
  expect(Date.now() - leftStarted).toBeLessThan(2900)
})
