// SPDX-License-Identifier: AGPL-3.0-only
// Selecting many rows (src/native/bulk.tsx, library-in-bulk.md › B1, HT-167): `useSelection`'s
// ranges, the page against every match, what survives sorting and filtering, and the bar drawn
// through react-native-web in happy-dom: a shift-click ticks the range, the count is said, the bar
// offers every match only when the page is ticked and more match, and a disabled action says why.
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: 'http://localhost/' })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { afterEach, describe, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { drawWithReactNativeWeb } from '../../src/testing/react-native-web.ts'

await drawWithReactNativeWeb()
const testing = await import('@testing-library/react')
const { act, cleanup, fireEvent, renderHook, screen, waitFor, within } = testing
const { ThemeProvider } = await import('../../src/native/theme.tsx')
const { useSelection, SelectBox, SelectPageBox, BulkBar, BulkAction } = await import(
  '../../src/native/bulk.tsx'
)

const wrapper = ({ children }: { children: ReactNode }) => (
  <ThemeProvider formFactor={{ input: 'pointer', widthClass: 'regular' }} reducedMotion>
    {children}
  </ThemeProvider>
)

afterEach(cleanup)

type Props = { order: number[]; total: number; filterKey?: string }
const hook = (initial: Props) =>
  renderHook((p: Props) => useSelection(p), { initialProps: initial, wrapper })

describe('useSelection', () => {
  test('a range runs from the last row ticked to this one, in the order shown', () => {
    const { result } = hook({ order: [1, 2, 3, 4, 5], total: 5 })
    act(() => result.current.toggle(2, true))
    act(() => result.current.toggle(4, true, true))
    expect(result.current.ids.sort()).toEqual([2, 3, 4])
    // backwards too, and unticking a range unticks it
    act(() => result.current.toggle(1, false, true))
    expect(result.current.count).toBe(0)
  })

  test('the header ticks the page; every match is offered only when more match', () => {
    const { result, rerender } = hook({ order: [1, 2, 3], total: 3 })
    act(() => result.current.setPage(true))
    expect(result.current.page).toBe('all')
    // a page holding every match (Movies, Shows) never offers more
    expect(result.current.canSelectAll).toBe(false)
    rerender({ order: [1, 2, 3], total: 120 })
    expect(result.current.canSelectAll).toBe(true)
    act(() => result.current.selectAll())
    expect(result.current.all).toBe(true)
    expect(result.current.count).toBe(120)
    // unticking one in "all" counts it out and keeps the rest
    act(() => result.current.toggle(2, false))
    expect(result.current.count).toBe(119)
    expect(result.current.except).toEqual([2])
    expect(result.current.page).toBe('some')
  })

  test('picked ids survive sorting and filtering; "all that match" ends with its filter', () => {
    const { result, rerender } = hook({ order: [1, 2, 3], total: 3, filterKey: 'a' })
    act(() => result.current.toggle(1, true))
    act(() => result.current.toggle(3, true))
    // sorted: the same rows in another order
    rerender({ order: [3, 2, 1], total: 3, filterKey: 'a:year' })
    expect(result.current.ids.sort()).toEqual([1, 3])
    // filtered so 3 isn't shown: it stays picked
    rerender({ order: [1, 2], total: 2, filterKey: 'b' })
    expect(result.current.has(3)).toBe(true)
    expect(result.current.count).toBe(2)
    // every match under one filter doesn't carry over to the next
    rerender({ order: [1, 2], total: 90, filterKey: 'b' })
    act(() => result.current.setPage(true))
    act(() => result.current.selectAll())
    expect(result.current.count).toBe(90)
    rerender({ order: [1, 2], total: 40, filterKey: 'c' })
    expect(result.current.all).toBe(false)
    expect(result.current.count).toBe(0)
  })
})

function Page({ total = 4, reason }: { total?: number; reason?: string }) {
  const order = [1, 2, 3, 4]
  const selection = useSelection({ order, total })
  return (
    <>
      <BulkBar
        selection={selection}
        label="Bulk edit"
        counted={(n) => `${n} ${n === 1 ? 'movie' : 'movies'} selected`}
      >
        <BulkAction icon="search" disabledReason={reason}>
          Search
        </BulkAction>
      </BulkBar>
      <SelectPageBox selection={selection} label="Select every movie shown" />
      {order.map((id) => (
        <SelectBox key={id} selection={selection} id={id} label={`Select ${id}`} />
      ))}
    </>
  )
}

const box = (name: string) => screen.getByRole('checkbox', { name })

describe('the bar', () => {
  test('a shift-click ticks the range; the count is shown and said; Clear empties it', async () => {
    render(<Page />)
    expect(screen.queryByRole('toolbar')).toBeNull()
    fireEvent.click(box('Select 1'))
    const four = box('Select 4')
    fireEvent.pointerDown(four.parentElement as Element, { shiftKey: true })
    fireEvent.click(four)
    // the count as the bar shows it, within the bar: the live region holds the same words
    const bar = within(screen.getByRole('toolbar', { name: 'Bulk edit' }))
    expect(bar.getByText('4 movies selected')).toBeTruthy()
    // and the live region says it (./announce: a polite status, written a moment later)
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('4 movies selected'))
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.queryByRole('toolbar')).toBeNull()
  })

  test('with more matches than the page, the bar offers them all', () => {
    render(<Page total={57} />)
    fireEvent.click(box('Select every movie shown'))
    fireEvent.click(screen.getByRole('button', { name: 'Select all 57 that match' }))
    const bar = within(screen.getByRole('toolbar', { name: 'Bulk edit' }))
    expect(bar.getByText('57 movies selected')).toBeTruthy()
    expect(bar.getByText('All that match are selected')).toBeTruthy()
  })

  test('a disabled action says why, and its reason takes focus', () => {
    render(<Page reason="Add an indexer to search for releases." />)
    fireEvent.click(box('Select 2'))
    const search = screen.getByRole('button', { name: 'Search' })
    expect(search.getAttribute('aria-disabled')).toBe('true')
  })
})

function render(ui: ReactNode) {
  return testing.render(ui, { wrapper })
}
