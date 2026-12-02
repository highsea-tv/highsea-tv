// SPDX-License-Identifier: AGPL-3.0-only
// A fixed table's columns in the DOM (HT-161, src/native/table.tsx's `columns`), drawn through
// react-native-web in happy-dom: once the frame is measured narrower than the columns need, the
// header and every row drop the same cells, a row's conditional `false` and `null` and a
// fragment's cells keeping their places; a cut string or figure keeps its whole text; a virtual
// body's rows find their columns too; and a row whose cells don't match the columns says so in
// development. happy-dom lays nothing out, so the frame's width is reported to react-native-web's
// layout handler, as its ResizeObserver would (react-native-web's useElementLayout). The widths
// themselves are measured in Chromium (table-columns-browser.test.tsx).
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: 'http://localhost/' })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { Fragment, type ReactNode } from 'react'
import { drawWithReactNativeWeb } from '../../src/testing/react-native-web.ts'

await drawWithReactNativeWeb()
const testing = await import('@testing-library/react')
const { act, cleanup, screen, within } = testing
const { ThemeProvider } = await import('../../src/native/theme.tsx')
const { ScrollSourceProvider, useScrollSource } = await import('../../src/native/virtual.tsx')
const { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, VIRTUAL_FROM } =
  await import('../../src/native/table.tsx')
type TableColumn = import('../../src/native/table.tsx').TableColumn

const render = (ui: ReactNode) =>
  testing.render(ui, {
    wrapper: ({ children }) => (
      <ThemeProvider formFactor={{ input: 'pointer', widthClass: 'regular' }} reducedMotion>
        {children}
      </ThemeProvider>
    ),
  })

afterEach(cleanup)

/** Reports the frame's width, as react-native-web's ResizeObserver does once it's laid out. */
function frameIs(width: number) {
  const scroller = (screen.getByRole('table') as unknown as { parentElement: unknown })
    .parentElement as {
    __reactLayoutHandler?: (e: object) => void
  }
  act(() => scroller.__reactLayoutHandler?.({ nativeEvent: { layout: { width, height: 100 } } }))
}

// the name takes the rest; the size hides first, then the rate
const COLUMNS: readonly TableColumn[] = [
  'fill',
  { width: 100, hide: 1 },
  { width: 100, hide: 2 },
  120,
]

function Queue({ away = false }: { away?: boolean }) {
  return (
    <Table label="Queue" columns={COLUMNS}>
      <TableHeader>
        <TableRow>
          <TableHead>Name</TableHead>
          <TableHead numeric>Size</TableHead>
          <TableHead numeric>Rate</TableHead>
          <TableHead>State</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow testID="plain">
          <TableCell>Sintel</TableCell>
          <TableCell numeric>3.0 GB</TableCell>
          <TableCell numeric>13.1 MB/s</TableCell>
          <TableCell>Downloading</TableCell>
        </TableRow>
        <TableRow testID="conditional">
          {/* a conditional cell's false and null take no place */}
          {away && <TableCell>never</TableCell>}
          <TableCell>Spring</TableCell>
          {null}
          <Fragment key="figures">
            <TableCell numeric>1.7 GB</TableCell>
            <TableCell numeric>—</TableCell>
          </Fragment>
          <TableCell>Seeding</TableCell>
        </TableRow>
      </TableBody>
    </Table>
  )
}

/** An element's text, which this package's types (React Native's, no DOM) don't name. */
const text = (el: unknown) => (el as { textContent: string | null } | undefined)?.textContent

const cellsOf = (row: HTMLElement) => within(row).queryAllByRole('cell').map(text)

describe('a fixed table in a narrow frame', () => {
  test('shows every column until its frame is measured, and while they fit', () => {
    render(<Queue />)
    expect(screen.getAllByRole('columnheader')).toHaveLength(4)
    frameIs(600)
    expect(screen.getAllByRole('columnheader')).toHaveLength(4)
    expect(cellsOf(screen.getByTestId('plain'))).toEqual([
      'Sintel',
      '3.0 GB',
      '13.1 MB/s',
      'Downloading',
    ])
  })

  test('the header and every row drop the same cells, lowest first', () => {
    render(<Queue />)
    // 160 + 100 + 100 + 120 = 480: at 400 the size goes
    frameIs(400)
    expect(screen.getAllByRole('columnheader').map(text)).toEqual(['Name', 'Rate', 'State'])
    expect(cellsOf(screen.getByTestId('plain'))).toEqual(['Sintel', '13.1 MB/s', 'Downloading'])
    // the fragment's cells and the ones after a null keep their places
    expect(cellsOf(screen.getByTestId('conditional'))).toEqual(['Spring', '—', 'Seeding'])
    // at 300 the rate goes too; State never hides, so past that the table scrolls
    frameIs(300)
    expect(screen.getAllByRole('columnheader').map(text)).toEqual(['Name', 'State'])
    expect(cellsOf(screen.getByTestId('conditional'))).toEqual(['Spring', 'Seeding'])
    expect(
      (screen.getByRole('table') as unknown as { style: { minWidth: string } }).style.minWidth,
    ).toBe('280px')
  })

  test('a share counts towards what the table needs, so the fill keeps its least', () => {
    render(
      <Table columns={['fill', { width: '50%', hide: 1 }, 100]}>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Movie</TableHead>
            <TableHead numeric>When</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow>
            <TableCell>a</TableCell>
            <TableCell>b</TableCell>
            <TableCell numeric>c</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    )
    // (160 + 100) / (1 - 0.5) = 520: at 500 the share hides, though 500 is more than 260
    frameIs(520)
    expect(screen.getAllByRole('columnheader')).toHaveLength(3)
    frameIs(500)
    expect(screen.getAllByRole('columnheader')).toHaveLength(2)
  })
})

/** A body long enough to be virtual. */
const ITEMS = Array.from({ length: VIRTUAL_FROM + 5 }, (_, i) => i)

describe('cells in a fixed column', () => {
  test('a plain string and a figure are drawn whole, on one line', () => {
    render(<Queue />)
    const [name, size] = within(screen.getByTestId('plain')).getAllByRole('cell')
    expect(text(name)).toBe('Sintel')
    expect(text(size)).toBe('3.0 GB')
    // react-native-web's one line: nowrap and an ellipsis (its Text's textOneLine)
    for (const line of [
      within(name as HTMLElement).getByText('Sintel'),
      within(size as HTMLElement).getByText('3.0 GB'),
    ])
      expect((line as unknown as { className: string }).className).toMatch(/textOverflow/)
  })

  test('a virtual body’s rows find their columns', () => {
    function Long() {
      const own = useScrollSource(false)
      own.source.viewport = 2000
      return (
        <ScrollSourceProvider value={own.source}>
          <Table columns={['fill', { width: 100, hide: 1 }]}>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead numeric>Size</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ITEMS.map((i) => (
                <TableRow key={i} testID={`row-${i}`}>
                  <TableCell>{`Item ${i}`}</TableCell>
                  <TableCell numeric>{`${i} MB`}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ScrollSourceProvider>
      )
    }
    render(<Long />)
    expect(cellsOf(screen.getByTestId('row-0'))).toEqual(['Item 0', '0 MB'])
    frameIs(200)
    expect(cellsOf(screen.getByTestId('row-0'))).toEqual(['Item 0'])
    expect(screen.queryByTestId(`row-${VIRTUAL_FROM + 4}`)).toBeNull()
  })
})

test('a row with more or fewer cells than the columns says so in development', () => {
  const warn = spyOn(console, 'warn').mockImplementation(() => {})
  try {
    render(
      <Table columns={['fill', 100]}>
        <TableBody>
          <TableRow>
            <TableCell>one</TableCell>
          </TableRow>
          <TableRow>
            <TableCell span={2}>a cell spanning the row</TableCell>
          </TableRow>
        </TableBody>
      </Table>,
    )
    const said = warn.mock.calls.map((c) => String(c[0]))
    expect(
      said.filter((w) => w.startsWith('TableRow: 1 cells in a table of 2 columns')),
    ).toHaveLength(1)
  } finally {
    warn.mockRestore()
  }
})
