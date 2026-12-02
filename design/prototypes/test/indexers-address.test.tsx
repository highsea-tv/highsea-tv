// SPDX-License-Identifier: AGPL-3.0-only
// A9's choice of address, drafted for the owner's review (indexer-catalog-upkeep.md, part D;
// HT-164), over the mock's cases: one address (Lighthouse), three on Automatic answering at the
// first (Anchorage), three on Automatic answering at the second (Driftnet), one address only
// (Fathom), and one address only that can't be reached (Gannet). Each screen is checked with axe.
import './dom.ts'
import { afterEach, describe, expect, test } from 'bun:test'
import { createMock } from '@highsea-tv/mock/client'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { memoryLocation } from 'wouter/memory-location'
import { defaultState } from '../src/proto/state.ts'
import { violations } from './check.ts'

// after dom.ts has set React Native up for the admin's shared screens
const { ScreenApp } = await import('../src/screen/screen.tsx')

afterEach(() => cleanup())

const page = () => within(document.body)

const settle = () =>
  act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0))
  })

async function open(path = '/admin/indexers') {
  const location = memoryLocation({ path, record: true })
  const state = { ...defaultState, data: 'populated' as const, time: 'pause' as const }
  await act(async () => {
    render(<ScreenApp mock={createMock()} state={state} hook={location.hook} latency={0} />)
  })
  await settle()
  return userEvent.setup()
}

/** Ends the native Modal's fade, which happy-dom never runs (packages/admin/test/modal.ts). */
function shown() {
  for (const content of document.querySelectorAll('[aria-modal]'))
    for (let el = content.parentElement; el && el !== document.body; el = el.parentElement) {
      const target = el
      act(() => {
        fireEvent.animationEnd(target)
      })
    }
}

const row = (name: RegExp) => within(page().getByRole('row', { name }))

async function edit(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(page().getByRole('button', { name: `More for ${name}` }))
  await user.click(await page().findByRole('menuitem', { name: 'Edit' }))
  await settle()
  shown()
  return within(page().getByRole('dialog'))
}

const AUTOMATIC_ANCHORAGE =
  'Starts at anchorage.example and moves to the next address when one can’t be reached.'

describe('A9’s choice of address (drafted)', () => {
  test('a definition with one address has no choice', async () => {
    const user = await open()
    const dialog = await edit(user, 'Lighthouse')
    expect(dialog.queryByRole('button', { name: 'Address' })).toBeNull()
    expect(dialog.queryByText('Automatic')).toBeNull()
  })

  test('three addresses on Automatic, answering at the first: the choice and its line', async () => {
    const user = await open()
    // the table says nothing new while it answers at its first
    expect(row(/^Anchorage/).queryByText(/^Answering at/)).toBeNull()
    const dialog = await edit(user, 'Anchorage')
    const choice = dialog.getByRole('button', { name: 'Address' })
    expect(choice.textContent).toContain('Automatic')
    expect(dialog.getByText(AUTOMATIC_ANCHORAGE)).toBeTruthy()
    expect(dialog.queryByText(/^Last answered at/)).toBeNull()
    expect(await violations(page().getByRole('dialog'))).toEqual([])

    await user.click(choice)
    await settle()
    expect(
      page()
        .getAllByRole('menuitemradio')
        .map((o) => o.textContent),
    ).toEqual(['Automatic', 'anchorage.example', 'anchorage-mirror.example', 'anchorage2.example'])
  })

  test('Automatic, answering at its second: Installed and Edit both say where', async () => {
    const user = await open()
    const driftnet = row(/^Driftnet/)
    expect(driftnet.getByText('Healthy')).toBeTruthy()
    expect(driftnet.getByText('Answering at driftnet-new.example.')).toBeTruthy()
    expect(await violations()).toEqual([])
    const dialog = await edit(user, 'Driftnet')
    expect(
      dialog.getByText(
        'Starts at driftnet.example and moves to the next address when one can’t be reached. Last answered at driftnet-new.example.',
      ),
    ).toBeTruthy()
  })

  test('one address only: the choice shows it, and the line says the others aren’t tried', async () => {
    const user = await open()
    expect(row(/^Fathom/).queryByText(/^Answering at/)).toBeNull()
    const dialog = await edit(user, 'Fathom')
    expect(dialog.getByRole('button', { name: 'Address' }).textContent).toContain(
      'fathom-tracker.example',
    )
    expect(
      dialog.getByText(
        'Only fathom-tracker.example is used. When it can’t be reached, highsea doesn’t try the others.',
      ),
    ).toBeTruthy()
    expect(await violations(page().getByRole('dialog'))).toEqual([])
  })

  test('one address only that can’t be reached: Failing, with why; Automatic brings it back', async () => {
    const user = await open()
    const gannet = row(/^Gannet/)
    expect(gannet.getByText('Failing')).toBeTruthy()
    expect(
      gannet.getByText(
        /^gannet\.example couldn’t be reached \(ENOTFOUND\)\. It’s set to use only this address, so highsea doesn’t try its other address\./,
      ),
    ).toBeTruthy()

    const dialog = await edit(user, 'Gannet')
    await user.click(dialog.getByRole('button', { name: 'Address' }))
    await settle()
    await user.click(page().getByRole('menuitemradio', { name: 'Automatic' }))
    await settle()
    expect(
      dialog.getByText(
        'Starts at gannet.example and moves to the next address when one can’t be reached.',
      ),
    ).toBeTruthy()
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await settle()
    expect(page().queryByRole('dialog')).toBeNull()
    const after = row(/^Gannet/)
    expect(after.getByText('Healthy')).toBeTruthy()
    expect(after.getByText('Answering at gannet-mirror.example.')).toBeTruthy()
  })

  test('the choice is kept: an address picked and saved is there when Edit opens again', async () => {
    const user = await open()
    let dialog = await edit(user, 'Anchorage')
    await user.click(dialog.getByRole('button', { name: 'Address' }))
    await settle()
    await user.click(page().getByRole('menuitemradio', { name: 'anchorage-mirror.example' }))
    await settle()
    expect(
      dialog.getByText(
        'Only anchorage-mirror.example is used. When it can’t be reached, highsea doesn’t try the others.',
      ),
    ).toBeTruthy()
    await user.click(dialog.getByRole('button', { name: 'Save' }))
    await settle()
    expect(page().queryByRole('dialog')).toBeNull()

    dialog = await edit(user, 'Anchorage')
    expect(dialog.getByRole('button', { name: 'Address' }).textContent).toContain(
      'anchorage-mirror.example',
    )
  })
})
