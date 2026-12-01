import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, screen } from '@testing-library/react'
import * as sounds from '../../src/sounds.js'
import {
  hasUnevenSides, sideLengths, sideNames, resolveExercise, migrateEvening, parseImport, presetSchemaText,
} from '../../src/dataStore.js'
import {
  installClock, uninstallClock, tick, makeConfig, renderEvening, primary, currentText, gamma,
} from './helpers/evening.jsx'

vi.mock('../../src/sounds.js', () => ({
  playPulseTone: vi.fn(), playRingTone: vi.fn(), playSide2Chime: vi.fn(), playExerciseCompleteSound: vi.fn(),
  playExerciseStartSound: vi.fn(), playDoneSound: vi.fn(), playEndingTick: vi.fn(), unlockAudio: vi.fn(),
}))
vi.mock('../../src/notifications.js', () => ({ sendNotification: vi.fn() }))

const sections = [{ name: 'Floor', color: '#b8785a' }]
const roller = (extra = {}) => ({
  id: 1, section: 'Floor', title: 'Foam roller', timing: 'Right 90 · Left 45', duration: 135, bilateral: true,
  sides: [90, 45], sideNames: ['Right', 'Left'], steps: ['roll'], ...extra,
})

describe('sideLengths', () => {
  it('splits an even card down the middle, the odd second going first', () => {
    expect(sideLengths({ bilateral: true, duration: 120 })).toEqual([60, 60])
    expect(sideLengths({ bilateral: true, duration: 121 })).toEqual([61, 60])
  })

  it('uses the sides when they are set', () => {
    expect(sideLengths(roller())).toEqual([90, 45])
  })

  it('keeps the proportion when the card runs a different length', () => {
    expect(sideLengths(roller({ duration: 180 }))).toEqual([120, 60])
  })

  it('always adds up to the card length, whatever the rounding', () => {
    const [a, b] = sideLengths(roller({ sides: [70, 30], duration: 61 }))
    expect(a + b).toBe(61)
  })

  it('is nothing for a one-sided card, and ignores sides on it', () => {
    expect(sideLengths({ bilateral: false, duration: 60, sides: [40, 20] })).toBeNull()
    expect(hasUnevenSides({ bilateral: false, sides: [40, 20] })).toBe(false)
  })

  it.each([
    ['one length', [90]],
    ['three lengths', [30, 30, 30]],
    ['a zero', [90, 0]],
    ['text', ['90', '45']],
  ])('treats sides with %s as an even split', (_, sides) => {
    expect(hasUnevenSides({ bilateral: true, sides })).toBe(false)
  })
})

describe('sideNames', () => {
  it('returns two names when both are given', () => {
    expect(sideNames(roller())).toEqual(['Right', 'Left'])
  })

  it.each([[undefined], [['Right']], [['Right', '']], [['Right', 7]]])('is nothing for %j', (names) => {
    expect(sideNames({ sideNames: names })).toBeNull()
  })
})

describe('choice-card options', () => {
  const card = {
    id: 2, section: 'Floor', title: 'Pick', duration: 120, bilateral: true, sides: [80, 40], sideNames: ['Right', 'Left'], steps: [],
    options: [
      { title: 'Own split', duration: 60, steps: [], sides: [20, 40], sideNames: ['Left', 'Right'] },
      { title: 'Inherits', duration: 90, steps: [] },
    ],
  }

  it("take an option's own split and names", () => {
    const r = resolveExercise(card, 0)
    expect(sideLengths(r)).toEqual([20, 40])
    expect(sideNames(r)).toEqual(['Left', 'Right'])
  })

  it("fall back to the card's, scaled to the option's length", () => {
    const r = resolveExercise(card, 1)
    expect(sideLengths(r)).toEqual([60, 30])
    expect(sideNames(r)).toEqual(['Right', 'Left'])
  })
})

describe('import', () => {
  const importOne = (ex) => parseImport('evening', JSON.stringify({ sections, exercises: [ex] }))

  it('accepts sides and names', () => {
    expect(importOne(roller()).ok).toBe(true)
  })

  it('gives a card written with sides but no duration their total', () => {
    const r = importOne(roller({ duration: undefined }))
    expect(r.ok).toBe(true)
    expect(r.presets[0].exercises[0].duration).toBe(135)
  })

  it('does the same for an option', () => {
    const r = importOne({ id: 1, section: 'Floor', title: 'Pick', duration: 60, steps: [], options: [{ title: 'A', bilateral: true, sides: [30, 20], steps: [] }] })
    expect(r.ok).toBe(true)
    expect(r.presets[0].exercises[0].options[0].duration).toBe(50)
  })

  it.each([
    [{ sides: [90] }, '"Foam roller" has sides that are not two lengths in seconds'],
    [{ sides: [90, -1] }, '"Foam roller" has sides that are not two lengths in seconds'],
    [{ sideNames: ['Right'] }, '"Foam roller" has sideNames that are not two names'],
    [{ sideNames: 'Right, Left' }, '"Foam roller" has sideNames that are not two names'],
  ])('refuses %j', (extra, message) => {
    expect(importOne(roller(extra)).error).toBe(message)
  })

  it('refuses bad sides on an option', () => {
    const r = importOne({ id: 1, section: 'Floor', title: 'Pick', duration: 60, steps: [], options: [{ title: 'A', steps: [], sides: [1, 2, 3] }] })
    expect(r.error).toBe('"Pick" option 1 has sides that are not two lengths in seconds')
  })

  it('documents both in the schema, with an example that imports', () => {
    const schema = presetSchemaText('evening')
    expect(schema).toMatch(/sides/)
    expect(schema).toMatch(/sideNames/)
    expect(parseImport('evening', schema.slice(schema.indexOf('{'))).ok).toBe(true)
  })

  it('leaves the duration of a card that already has one', () => {
    const e = migrateEvening({ sections, exercises: [roller({ duration: 200 })] })
    expect(e.exercises[0].duration).toBe(200)
  })
})

describe('on the timer', () => {
  beforeEach(installClock)
  afterEach(uninstallClock)

  // 6s right, 4s switch buffer, 3s left: 13s in all.
  const short = { id: 1, section: 'Floor', title: 'Roller', duration: 9, bilateral: true, sides: [6, 3], sideNames: ['Right', 'Left'], steps: ['roll'] }
  const run = (card) => { renderEvening(makeConfig({ exercises: [card, gamma] })); fireEvent.click(primary()); tick(5) }

  it('runs the first side for its own length, then switches, then the second', () => {
    run(short)
    expect(currentText()).toContain('Right')
    tick(5)
    expect(currentText()).toContain('Right')          // 1s of Right left
    tick(1)
    expect(currentText()).toContain('Switch to Left — 4s')
    tick(3)
    expect(currentText()).toContain('Switch to Left — 1s')
    tick(1)
    expect(currentText()).toContain('Left')
    expect(currentText()).not.toContain('Switch')
    expect(sounds.playSide2Chime).toHaveBeenCalledTimes(1)
    tick(2)
    expect(currentText()).toContain('Roller')          // 1s of Left left
    tick(1)
    expect(currentText()).toContain('Gamma')
  })

  it('says "Switch Sides" and "Side 1/2" when the sides are not named', () => {
    run({ ...short, sideNames: undefined })
    expect(currentText()).toContain('Side 1')
    tick(6)
    expect(currentText()).toContain('Switch Sides — 4s')
    tick(4)
    expect(currentText()).toContain('Side 2')
  })

  it('names the sides of an evenly split card too', () => {
    run({ ...short, sides: undefined, duration: 8 })
    expect(currentText()).toContain('Right')
    tick(4)
    expect(currentText()).toContain('Switch to Left')
  })

  it('keeps an even card switching at exactly the second it always has', () => {
    // 8s + 4s buffer: the old midpoint maths switches with 8s left, back at 4s.
    run({ ...short, sides: undefined, sideNames: undefined, duration: 8 })
    tick(3)
    expect(currentText()).toContain('Side 1')
    tick(1)
    expect(currentText()).toContain('Switch Sides — 4s')
    tick(4)
    expect(currentText()).toContain('Side 2')
  })

  it("keeps a variable card's split as its length changes", () => {
    const card = { id: 1, section: 'Floor', title: 'Roller', duration: 120, bilateral: true, sides: [80, 40], sideNames: ['Right', 'Left'],
      variableLength: true, maxDuration: 180, steps: ['roll'] }
    renderEvening(makeConfig({ exercises: [card, gamma] }))
    expect(currentText()).toContain('2 min · Right 1:20 · Left 0:40')
    fireEvent.click(screen.getByRole('button', { name: 'Longer' }))
    expect(currentText()).toContain('3 min · Right 2:00 · Left 1:00')
  })
})
