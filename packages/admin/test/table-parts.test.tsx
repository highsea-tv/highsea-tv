// SPDX-License-Identifier: AGPL-3.0-only
// The work screens' shared table parts (src/table-parts.tsx) in a fixed table (HT-161): Muted's
// string is one line, cut with an ellipsis, its whole text in the page; anything else is drawn
// as given; and the history columns Downloads and a film share hide the source first.
import './dom.ts'
import { afterEach, expect, test } from 'bun:test'

const { cleanup, render, screen, within } = await import('@testing-library/react')
const { ThemeProvider, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } =
  await import('@highsea-tv/ui/native')
const { HISTORY_COLUMNS, Muted } = await import('../src/table-parts.tsx')

afterEach(cleanup)

const draw = (cell: React.ReactNode) =>
  render(
    <ThemeProvider formFactor={{ input: 'pointer', widthClass: 'regular' }} reducedMotion>
      <Table columns={HISTORY_COLUMNS}>
        <TableHeader>
          <TableRow>
            <TableHead>Event</TableHead>
            <TableHead>Release</TableHead>
            <TableHead>Source</TableHead>
            <TableHead numeric>When</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRow testID="row">
            <TableCell>Grabbed</TableCell>
            <TableCell>Sintel.2010.2160p</TableCell>
            <TableCell>{cell}</TableCell>
            <TableCell numeric>4m ago</TableCell>
          </TableRow>
        </TableBody>
      </Table>
    </ThemeProvider>,
  )

test('Muted draws a string on one line, cut with an ellipsis', () => {
  draw(<Muted>A very long indexer name that cannot fit in its column</Muted>)
  const text = within(screen.getByTestId('row')).getByText(
    'A very long indexer name that cannot fit in its column',
  )
  // react-native-web's one line (its Text's textOneLine): nowrap, hidden, an ellipsis
  expect(text.className).toMatch(/textOverflow/)
  expect(text.className).toMatch(/whiteSpace/)
})

test('Muted draws anything but a string as given', () => {
  draw(
    <Muted>
      {'Lighthouse'}
      {' · 2'}
    </Muted>,
  )
  expect(within(screen.getByTestId('row')).getByText('Lighthouse · 2')).toBeTruthy()
})

test('the shared history columns: the release fills, the source hides first', () => {
  expect(HISTORY_COLUMNS).toHaveLength(4)
  expect(HISTORY_COLUMNS[1]).toBe('fill')
  expect(HISTORY_COLUMNS[2]).toMatchObject({ hide: 1 })
})
