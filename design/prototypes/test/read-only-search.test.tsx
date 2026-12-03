// SPDX-License-Identifier: AGPL-3.0-only
// A title in a folder highsea only reads (ADR 0063; HT-176, the owner's answer of 2026-12-03):
// its page shows Search and Interactive search (a show's Search and Releases, for the show, each
// season and each episode) off, with why and where to change it, over the mock's populated
// server: Dawn of the Dead in `movies-archive`, A Season of Bees in `tv-archive`. A disabled button
// takes no focus, so its wrapper takes it and carries the reason, the library's pattern (Tooltip's
// `focusable`, as the bulk bar's and No indexers' use it). Each page is checked with axe.
import './dom.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { createMock } from '@highsea-tv/mock/client'
import { act, cleanup, render, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { memoryLocation } from 'wouter/memory-location'
import { defaultState } from '../src/proto/state.ts'
import { violations } from './check.ts'

const { ScreenApp } = await import('../src/screen/screen.tsx')

// the films' table, whose titles are links (library-in-bulk.test.tsx's)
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

const FILM_WHY =
  'highsea only reads this film’s folder, so it doesn’t search for it. To search, switch the folder to managed in Settings › Media management.'
const SHOW_WHY =
  'highsea only reads this show’s folder, so it doesn’t search for it. To search, switch the folder to managed in Settings › Media management.'

/**
 * The button is there and off, and its wrapper takes focus and is described by the reason: with a
 * pointer the Tooltip shows on focus and the wrapper's `aria-describedby` names it (the tooltip
 * pattern, https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/).
 */
function offWithWhy(button: HTMLElement, why: string) {
  expect(button.getAttribute('aria-disabled')).toBe('true')
  const wrapper = button.parentElement?.closest('[tabindex="0"]') as HTMLElement | null
  if (!wrapper) throw new Error('no focusable wrapper')
  act(() => wrapper.focus())
  const tip = document.getElementById(wrapper.getAttribute('aria-describedby') ?? '')
  expect(tip?.getAttribute('role')).toBe('tooltip')
  expect(tip?.textContent).toBe(why)
  act(() => wrapper.blur())
}

describe('a film in a folder highsea only reads', () => {
  test('Search and Interactive search are shown, off, saying why', async () => {
    const user = await open('/admin/movies')
    await user.click(page().getByRole('link', { name: 'Dawn of the Dead' }))
    await settle()
    expect(page().getAllByRole('heading', { name: 'Dawn of the Dead' }).length).toBeGreaterThan(0)
    offWithWhy(page().getByRole('button', { name: 'Search' }), FILM_WHY)
    offWithWhy(page().getByRole('button', { name: 'Interactive search' }), FILM_WHY)
    expect(await violations(page().getByRole('main'))).toEqual([])
  })

  test('a film highsea manages keeps both on', async () => {
    const user = await open('/admin/movies')
    await user.click(page().getByRole('link', { name: 'Big Buck Bunny' }))
    await settle()
    expect(
      page().getByRole('button', { name: 'Interactive search' }).getAttribute('aria-disabled'),
    ).not.toBe('true')
    expect(page().getByRole('button', { name: 'Search' }).getAttribute('aria-disabled')).not.toBe(
      'true',
    )
  })
})

describe('a show in a folder highsea only reads', () => {
  test('the show’s, each season’s and each episode’s Search and Releases are off, saying why', async () => {
    const user = await open('/admin/shows/a-season-of-bees')
    expect(page().getAllByRole('heading', { name: 'A Season of Bees' }).length).toBeGreaterThan(0)
    const main = within(page().getByRole('main'))
    // the show's own Search
    offWithWhy(main.getAllByRole('button', { name: 'Search' })[0] as HTMLElement, SHOW_WHY)
    // the season's: its Monitored stays hidden, as before (HT-109)
    offWithWhy(main.getByRole('button', { name: 'Search Season 1' }), SHOW_WHY)
    offWithWhy(main.getByRole('button', { name: 'Releases for Season 1' }), SHOW_WHY)
    expect(main.queryByRole('switch', { name: 'Monitored' })).toBeNull()
    // the episodes', once the season is open
    const toggle = main.getByRole('button', { name: 'Season 1' })
    if (toggle.getAttribute('aria-expanded') !== 'true') await user.click(toggle)
    await settle()
    const table = within(main.getByRole('table', { name: /Season 1/ }))
    const searches = table.getAllByRole('button', { name: /^Search for S01E\d+/ })
    expect(searches).toHaveLength(8)
    for (const b of searches) offWithWhy(b, SHOW_WHY)
    for (const b of table.getAllByRole('button', { name: /^Releases for S01E\d+/ }))
      offWithWhy(b, SHOW_WHY)
    expect(await violations(page().getByRole('main'))).toEqual([])
  })
})
