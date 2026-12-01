// Subtitle, note and numbered steps on evening cards, and the WorkFlow /
// EveningFlow names where the data layer shows them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, screen, within } from '@testing-library/react'
import { resolveExercise, parseImport, presetSchemaText, KIND_LABELS } from '../../src/dataStore.js'
import {
  installClock, uninstallClock, tick, makeConfig, renderEvening, primary, currentCard, currentText,
  alpha, gamma,
} from './helpers/evening.jsx'

vi.mock('../../src/sounds.js', () => ({
  playPulseTone: vi.fn(), playRingTone: vi.fn(), playSide2Chime: vi.fn(), playExerciseCompleteSound: vi.fn(),
  playExerciseStartSound: vi.fn(), playDoneSound: vi.fn(), playEndingTick: vi.fn(), unlockAudio: vi.fn(),
}))
vi.mock('../../src/notifications.js', () => ({ sendNotification: vi.fn() }))

const sections = [{ name: 'Floor', color: '#b8785a' }]
const lizard = {
  id: 1, section: 'Floor', title: 'Lizard', subtitle: 'Deep hip opener', timing: '90 sec', duration: 4,
  steps: ['Low lunge', 'Sink the hips', 'Drop to forearms'], note: 'Progression: Reclined Hero.',
}
const pickOne = {
  id: 2, section: 'Floor', title: 'Hip opener', subtitle: 'Pick what feels right', duration: 4, steps: [],
  note: 'Breathe into the hip.',
  options: [
    { title: 'Pigeon', duration: 4, steps: ['Shin across'], subtitle: 'Classic', note: 'Fold forward slowly.' },
    { title: 'Hero', duration: 4, steps: ['Kneel'] },
    { title: 'Frog', duration: 4, steps: ['Knees wide'], note: '' },
  ],
}

describe('resolveExercise — subtitle and note', () => {
  it("takes an option's own subtitle and note", () => {
    expect(resolveExercise(pickOne, 0)).toMatchObject({ subtitle: 'Classic', note: 'Fold forward slowly.' })
  })

  it("falls back to the card's when the option has none", () => {
    expect(resolveExercise(pickOne, 1)).toMatchObject({ subtitle: 'Pick what feels right', note: 'Breathe into the hip.' })
  })

  it("treats an empty option note as unset, so the card's still shows", () => {
    expect(resolveExercise(pickOne, 2).note).toBe('Breathe into the hip.')
  })
})

describe('import — subtitle and note', () => {
  const importOne = (ex) => parseImport('evening', JSON.stringify({ sections, exercises: [ex] }))

  it('accepts them on cards and options', () => {
    expect(importOne(lizard).ok).toBe(true)
    expect(importOne(pickOne).ok).toBe(true)
  })

  it.each(['subtitle', 'note'])('refuses a card %s that is not text', (key) => {
    expect(importOne({ ...lizard, [key]: 42 }).error).toBe(`"Lizard" has a ${key} that is not text`)
  })

  it.each(['subtitle', 'note'])('refuses an option %s that is not text', (key) => {
    const ex = { ...pickOne, options: [{ title: 'A', duration: 4, steps: [], [key]: ['x'] }] }
    expect(importOne(ex).error).toBe(`"Hip opener" option 1 has a ${key} that is not text`)
  })

  it('documents them in the schema, with an example that imports', () => {
    const schema = presetSchemaText('evening')
    expect(schema).toMatch(/subtitle and note/)
    const r = parseImport('evening', schema.slice(schema.indexOf('{')))
    expect(r.ok).toBe(true)
    expect(r.presets[0].exercises.some(e => e.subtitle && e.note)).toBe(true)
  })
})

describe('mode names', () => {
  it('are WorkFlow and EveningFlow on screen', () => {
    expect(KIND_LABELS).toEqual({ work: 'WorkFlow', evening: 'EveningFlow' })
  })

  it('name the right builder when a preset is imported into the wrong one', () => {
    const file = JSON.stringify({ kind: 'evening-preset', preset: { sections, exercises: [lizard] } })
    expect(parseImport('work', file).error).toBe('That preset is for EveningFlow. Import it from the EveningFlow builder.')
  })

  it('do not change the kind tag inside exported files', () => {
    expect(presetSchemaText('evening')).toMatch(/EveningFlow preset/)
    const file = JSON.stringify({ kind: 'evening-preset', preset: { sections, exercises: [lizard] } })
    expect(parseImport('evening', file).ok).toBe(true)
  })
})

describe('on the card', () => {
  beforeEach(installClock)
  afterEach(uninstallClock)

  it('shows the subtitle under the title and the note after the steps', () => {
    renderEvening(makeConfig({ exercises: [lizard, gamma] }))
    const card = within(currentCard())
    expect(card.getByText('Deep hip opener')).toBeTruthy()
    const note = currentCard().querySelector('[data-note]')
    expect(note.textContent).toBe('Progression: Reclined Hero.')
    // After the steps, inside the part that scrolls.
    const steps = currentCard().querySelector('[data-steps]')
    expect(steps.contains(note)).toBe(true)
    expect(steps.textContent.indexOf('Drop to forearms')).toBeLessThan(steps.textContent.indexOf('Progression'))
  })

  it('numbers the steps', () => {
    renderEvening(makeConfig({ exercises: [lizard, gamma] }))
    const steps = currentCard().querySelector('[data-steps]').textContent
    expect(steps).toMatch(/1Low lunge2Sink the hips3Drop to forearms/)
  })

  it('shows neither when a card has none', () => {
    renderEvening(makeConfig({ exercises: [alpha, gamma] }))
    expect(currentCard().querySelector('[data-note]')).toBeNull()
  })

  it("shows a choice card's own subtitle and note while its options are listed", () => {
    renderEvening(makeConfig({ exercises: [pickOne, gamma] }))
    expect(currentText()).toContain('Pick what feels right')
    expect(currentCard().querySelector('[data-note]').textContent).toBe('Breathe into the hip.')
  })

  it("switches to the picked option's subtitle and note once it runs", () => {
    renderEvening(makeConfig({ exercises: [pickOne, gamma] }))
    fireEvent.click(screen.getByRole('button', { name: /Pigeon/ }))
    tick(5)
    expect(currentText()).toContain('Classic')
    expect(currentCard().querySelector('[data-note]').textContent).toBe('Fold forward slowly.')
  })

  it("keeps the card's note for an option without one", () => {
    renderEvening(makeConfig({ exercises: [pickOne, gamma] }))
    fireEvent.click(screen.getByRole('button', { name: /Hero/ }))
    tick(5)
    expect(primary().textContent).toBe('PAUSE')
    expect(currentCard().querySelector('[data-note]').textContent).toBe('Breathe into the hip.')
  })
})
