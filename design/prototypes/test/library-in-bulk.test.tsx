// SPDX-License-Identifier: AGPL-3.0-only
// Managing the library in bulk, drafted for the owner's review (library-in-bulk.md, HT-167), over
// the mock's round: Movies' bar (a range, every film picked past 50 with the number typed, Keep
// one file's dry run, a result with skipped rows and Details), its Unmonitored and More than one
// file tabs and the Not upgrading chip; a film's files side by side; Wanted's season and show
// reach; Activity's and Downloads' bars; Media management's bin and the merge's dry run with each
// kind of conflict. Each screen is checked with axe.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createMock } from '@highsea-tv/mock/client'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { memoryLocation } from 'wouter/memory-location'
import { defaultState } from '../src/proto/state.ts'
import { violations } from './check.ts'

const { ScreenApp } = await import('../src/screen/screen.tsx')

beforeEach(() => localStorage.setItem('highsea:movies-view', 'table'))
afterEach(() => {
  cleanup()
  localStorage.clear()
})

const page = () => within(document.body)

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0))
  })

async function open(path: string) {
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

const box = (name: string) => page().getByRole('checkbox', { name })
const bar = () => within(page().getByRole('toolbar', { name: 'Bulk edit' }))

async function dialog() {
  await settle()
  shown()
  return within(page().getByRole('dialog'))
}

describe('Movies’ bar (drafted)', () => {
  test('a shift-click ticks the range, and the bar counts it', async () => {
    const user = await open('/admin/movies')
    const rows = page().getAllByRole('checkbox', { name: /^Select (?!every)/ })
    await user.click(rows[0] as HTMLElement)
    // Shift held through the click, as a person's shift-click
    await user.keyboard('{Shift>}')
    await user.click(rows[3] as HTMLElement)
    await user.keyboard('{/Shift}')
    expect(bar().getByText('4 movies selected')).toBeTruthy()
    for (const r of rows.slice(0, 4)) expect(r.closest('[aria-selected="true"]')).not.toBeNull()
    expect(await violations(page().getByRole('toolbar', { name: 'Bulk edit' }))).toEqual([])
  })

  test('every film past 50: Remove asks for the number, says where the files go', async () => {
    const user = await open('/admin/movies')
    await user.click(box('Select every movie shown'))
    const count = Number(
      /^(\d+) movies selected$/.exec(bar().getByText(/movies selected$/).textContent ?? '')?.[1],
    )
    expect(count).toBeGreaterThan(50)
    await user.click(bar().getByRole('button', { name: 'Remove' }))
    const d = await dialog()
    const confirm = d.getByRole('button', { name: `Remove ${count}` })
    expect(confirm.getAttribute('aria-disabled')).toBe('true')
    await user.click(d.getByRole('radio', { name: /Also delete their files/ }))
    expect(d.getByText(/to the recycle bin\. They’re deleted after 7 days\./)).toBeTruthy()
    expect(d.getByText(/in a folder highsea only reads/)).toBeTruthy()
    await user.type(d.getByLabelText('How many to remove'), String(count))
    expect(
      d.getByRole('button', { name: 'Remove and delete files' }).getAttribute('aria-disabled'),
    ).not.toBe('true')
    expect(await violations(page().getByRole('dialog'))).toEqual([])
  })

  test('Keep one file: the dry run, then a result that counts what it skipped', async () => {
    const user = await open('/admin/movies')
    await user.click(page().getByRole('tab', { name: /^More than one file/ }))
    await settle()
    expect(page().getByText(/on purpose, a 4K beside a 1080p/)).toBeTruthy()
    expect(page().getByText('Two 1080p versions')).toBeTruthy()
    expect(page().getByText('Old file kept after an upgrade')).toBeTruthy()
    expect(page().getByText('A file not in the library')).toBeTruthy()
    expect(
      await violations(page().getByRole('table', { name: 'Titles with more than one file' })),
    ).toEqual([])

    await act(async () => cleanup())
    const again = await open('/admin/movies')
    await again.click(box('Select Elephants Dream'))
    await again.click(box('Select Big Buck Bunny'))
    await again.click(bar().getByRole('button', { name: 'Keep one file' }))
    const d = await dialog()
    expect(await d.findByText(/Keeps the file the profile prefers/)).toBeTruthy()
    expect(d.getByText(/Big Buck Bunny \(down to one file already\)/)).toBeTruthy()
    expect(await violations(page().getByRole('dialog'))).toEqual([])
  })

  test('the Unmonitored tab and the Not upgrading chip', async () => {
    const user = await open('/admin/movies')
    await user.click(page().getByRole('tab', { name: /^Unmonitored/ }))
    await settle()
    expect(page().getByText('Dawn of the Dead')).toBeTruthy()
    await user.click(page().getByRole('tab', { name: /^All/ }))
    await user.click(
      page().getByRole('button', { name: 'Show only movies that stopped upgrading' }),
    )
    await settle()
    const table = within(page().getByRole('table', { name: 'Movies' }))
    expect(table.getByText('The Hitch-Hiker')).toBeTruthy()
    expect(table.queryByText('Sintel')).toBeNull()
  })
})

describe('a film’s files side by side (drafted)', () => {
  test('the compare marks the preferred file and names the file each button removes', async () => {
    const user = await open('/admin/movies')
    await user.click(page().getByRole('link', { name: 'Elephants Dream' }))
    await settle()
    await user.click(await page().findByRole('tab', { name: /^Files/ }))
    await settle()
    const table = await page().findByRole('table', { name: /^The files of Elephants Dream/ })
    expect(within(table).getByText('Preferred')).toBeTruthy()
    expect(
      within(table).getAllByRole('button', { name: /^Move .* to the recycle bin$/ }).length,
    ).toBe(2)
    expect(await violations(table)).toEqual([])
  })
})

describe('Wanted (drafted)', () => {
  test('an episode’s menu reaches its season and its show, with how many episodes', async () => {
    const user = await open('/admin/wanted')
    const more = page().getAllByRole('button', { name: /^More for .* S\d\dE\d\d/ })
    await user.click(more[0] as HTMLElement)
    expect(
      await page().findByRole('menuitem', { name: /^Stop monitoring season \d+ · \d+ episodes?$/ }),
    ).toBeTruthy()
    expect(
      page().getByRole('menuitem', { name: /^Stop monitoring the show · \d+ episodes?$/ }),
    ).toBeTruthy()
  })
})

describe('Activity and Downloads (drafted)', () => {
  test('the queue’s bar', async () => {
    const user = await open('/admin/activity')
    const first = page().getAllByRole('checkbox', { name: /^Select (?!every)/ })[0] as HTMLElement
    await user.click(first)
    const b = within(page().getByRole('toolbar', { name: 'Bulk edit' }))
    for (const name of ['Pause', 'Resume', 'Remove from queue'])
      expect(b.getByRole('button', { name })).toBeTruthy()
    expect(await violations(page().getByRole('toolbar', { name: 'Bulk edit' }))).toEqual([])
  })

  test('the torrents’ bar sets a category', async () => {
    const user = await open('/admin/downloads')
    const first = page().getAllByRole('checkbox', { name: /^Select (?!every)/ })[0] as HTMLElement
    await user.click(first)
    expect(page().getByRole('button', { name: 'Set category' })).toBeTruthy()
  })
})

describe('Media management (drafted)', () => {
  test('the bin and the better file', async () => {
    await open('/admin/settings/media')
    expect(await page().findByRole('radio', { name: /Replace the old file/ })).toBeTruthy()
    expect(page().getByRole('switch', { name: /Use a recycle bin/ })).toBeTruthy()
    expect(page().getByRole('button', { name: 'Empty the bin' })).toBeTruthy()
  })

  test('the merge’s dry run: every kind of conflict, a choice, and a read-only source refused', async () => {
    const user = await open('/admin/settings/media')
    await user.click(await page().findByRole('button', { name: 'Merge folders' }))
    const d = await dialog()
    for (const f of [
      '/data/media/movies-highsea',
      '/data/media/movies-archive',
      '/data/media/movies-usb',
    ])
      await user.click(d.getByRole('checkbox', { name: new RegExp(`^${f}`) }))
    await user.click(d.getByRole('button', { name: 'Plan the merge' }))
    await settle()
    const plan = within(page().getByRole('dialog'))
    expect(plan.getByText(/already has a folder in the main one/)).toBeTruthy()
    expect(plan.getByText(/would take the name of/)).toBeTruthy()
    expect(plan.getByText(/is a folder highsea only reads/)).toBeTruthy()
    expect(plan.getByText(/switch it to managed under Root folders/)).toBeTruthy()
    expect(plan.getByText(/is on another volume/)).toBeTruthy()
    expect(plan.getByText(/can’t be read now/)).toBeTruthy()
    expect(await violations(page().getByRole('dialog'))).toEqual([])
  })
})
