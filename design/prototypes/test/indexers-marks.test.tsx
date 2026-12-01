// SPDX-License-Identifier: AGPL-3.0-only
// A9's drafted marks for the owner's review (HT-136): what each indexer finds, and the Browser
// check badge with its lines, over the mock's real cases; the review page's other ways to draw
// them. Each screen is checked with axe.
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
const { kindsOf } = await import('@highsea-tv/admin/indexers.tsx')

afterEach(() => cleanup())

const page = () => within(document.body)

const settle = () =>
  act(async () => {
    for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0))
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

const row = (name: RegExp) => within(page().getByRole('row', { name }))

describe('the kinds an indexer finds', () => {
  test('grouped from the standard categories, in one order', () => {
    expect(kindsOf(['TV/Anime'])).toEqual(['anime'])
    expect(kindsOf(['Audio/Lossless', 'TV', 'Movies/UHD', 'Movies'])).toEqual([
      'films',
      'shows',
      'music',
    ])
    expect(kindsOf(['TV', 'TV/Anime'])).toEqual(['shows', 'anime'])
    // Other and a site's own numbers say nothing
    expect(kindsOf(['Other', '100001'])).toEqual([])
  })
})

describe('A9 with the drafted marks (recommended)', () => {
  test('Installed: the kinds in the line under the name, the badge by it, the state in Health', async () => {
    await open('/admin/indexers')
    expect(row(/^Shana Project/).getByText('Public · Anime · priority 25')).toBeTruthy()
    expect(
      row(/^The Pirate Bay/).getByText('Public · Films, Shows, Music · priority 25'),
    ).toBeTruthy()
    expect(row(/^PandaCD/).getByText('Public · Music · priority 25')).toBeTruthy()
    const x = row(/^1337x/)
    expect(x.getByText('Browser check')).toBeTruthy()
    expect(x.getByText('Passed the site’s browser check.')).toBeTruthy()
    expect(row(/^TorrentKitty/).getByText(/^Passing the site’s browser check now\./)).toBeTruthy()
    const uindex = row(/^uindex/)
    expect(uindex.getByText('Backing off')).toBeTruthy()
    expect(uindex.getByText(/^The site’s browser check didn’t let highsea through\./)).toBeTruthy()
    expect(row(/^Kickass Torrents/).getByText(/captcha/)).toBeTruthy()
    const etree = row(/^BT\.etree/)
    expect(etree.getByText('Beta')).toBeTruthy()
    expect(etree.getByText('Browser check')).toBeTruthy()
    expect(etree.getByText(/browser checks turned off in Settings › Indexers/)).toBeTruthy()
    // a site without a check has no badge
    expect(row(/^Lighthouse/).queryByText('Browser check')).toBeNull()
    expect(await violations()).toEqual([])
  })

  test('Catalog: the cards say what each finds, and the check with its line', async () => {
    await open('/admin/indexers/catalog')
    const card = within(
      page().getByRole('heading', { name: '1337x' }).closest('[role="listitem"]') as HTMLElement,
    )
    expect(card.getByText('Browser check')).toBeTruthy()
    expect(
      card.getByText('This site asks browsers to pass a check first. highsea does it for you.'),
    ).toBeTruthy()
    expect(card.getByText(/^Films, Shows, Anime, Music · English/)).toBeTruthy()
    expect(await violations()).toEqual([])
  })

  test('Edit: Beta and Browser check together, with the check’s line', async () => {
    const user = await open('/admin/indexers')
    await user.click(page().getByRole('button', { name: 'More for BT.etree' }))
    await user.click(await page().findByRole('menuitem', { name: 'Edit' }))
    await settle()
    shown()
    const dialog = within(page().getByRole('dialog'))
    expect(dialog.getByText('Beta')).toBeTruthy()
    expect(dialog.getByText('Browser check')).toBeTruthy()
    expect(
      dialog.getByText('This site asks browsers to pass a check first. highsea does it for you.'),
    ).toBeTruthy()
    expect(await violations(page().getByRole('dialog'))).toEqual([])
  })
})

describe('the review page’s other ways', () => {
  test('icons, the badge in Health, and its colour following the state', async () => {
    await open('/admin/indexers-marks?categories=icons&place=health&tone=state')
    const tpb = row(/^The Pirate Bay/)
    expect(tpb.getByText('Films')).toBeTruthy()
    expect(tpb.getByText('Music')).toBeTruthy()
    expect(tpb.getByText('Public · priority 25')).toBeTruthy()
    const uindex = row(/^uindex/)
    const health = uindex.getByText('Backing off').closest('[role="cell"]') as HTMLElement
    expect(within(health).getByText('Browser check')).toBeTruthy()
    expect(await violations()).toEqual([])
  })
})
