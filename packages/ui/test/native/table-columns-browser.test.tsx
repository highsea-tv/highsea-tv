// SPDX-License-Identifier: AGPL-3.0-only
// A table of live data keeps its columns and rows still (HT-161, src/native/table.tsx's `columns`):
// laid out in a real browser, since happy-dom measures nothing. The table is drawn through
// react-native-web to HTML as the admin's server draws it, then its HTML and react-native-web's style
// sheet (StyleSheet.getSheet, https://necolas.github.io/react-native-web/docs/styling/) are laid
// out in Playwright's Chromium at a set width. The queue is drawn again with the values an update
// brings, each longer than before (a faster speed, more time left, a longer state and a longer
// reason), and every header cell's width and every row's height must be what they were. The same
// table without `columns` must move, so the check can tell. Without Chromium (CI's test job
// installs none: `bunx playwright-core install chromium`) it skips and says so.
import { GlobalRegistrator } from '@happy-dom/global-registrator'

if (!GlobalRegistrator.isRegistered) GlobalRegistrator.register({ url: 'http://localhost/' })
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { afterAll, describe, expect, test } from 'bun:test'
import type { Browser } from 'playwright-core'
import { drawWithReactNativeWeb } from '../../src/testing/react-native-web.ts'

await drawWithReactNativeWeb()
const { renderToString } = await import('react-dom/server')
const { StyleSheet, Text, View } = await import('react-native')
const { ThemeProvider } = await import('../../src/native/theme.tsx')
const {
  Badge,
  Table,
  TableBody,
  TableCell,
  TableFrame,
  TableHead,
  TableHeader,
  TableRow,
  hiddenColumns,
} = await import('../../src/native/index.ts')
type TableColumn = import('../../src/native/table.tsx').TableColumn

type Row = {
  title: string
  release: string
  rate: string
  eta: string
  state: string
  why?: string
}

const before: Row[] = [
  { title: 'Sintel', release: 'Sintel.2010.2160p', rate: '1 MB/s', eta: '1m', state: 'Queued' },
  { title: 'Spring', release: 'Spring.2019.1080p', rate: '—', eta: '—', state: 'Seeding' },
]
// what an update brings: every value longer, and a stall's reason under its state
const after: Row[] = [
  {
    title: 'Sintel',
    release: 'Sintel.2010.2160p.WEB-DL.HDR.DDP5.1.Atmos.x265-GROUP',
    rate: '1023.9 KB/s',
    eta: '23h 59m',
    state: 'Import blocked',
    why: 'The release holds an executable file, so it was not imported. Find another to replace it.',
  },
  {
    title: 'Spring',
    release: 'Spring.2019.1080p',
    rate: '12.4 MB/s',
    eta: '2h 1m',
    state: 'Stalled',
  },
]

const COLUMNS: readonly TableColumn[] = ['fill', 104, { width: 88, hide: 1 }, 208]
const WIDTH = 900

function Queue({ rows, columns }: { rows: Row[]; columns?: readonly TableColumn[] }) {
  return (
    <ThemeProvider formFactor={{ input: 'pointer', widthClass: 'regular' }} reducedMotion>
      <TableFrame>
        <Table label="Queue" columns={columns}>
          <TableHeader>
            <TableRow>
              <TableHead>Movie</TableHead>
              <TableHead numeric>Down</TableHead>
              <TableHead numeric>ETA</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.title}>
                <TableCell tall truncate>
                  <View style={{ minWidth: 0 }}>
                    <Text numberOfLines={1}>{r.title}</Text>
                    <Text numberOfLines={1}>{r.release}</Text>
                  </View>
                </TableCell>
                <TableCell numeric>{r.rate}</TableCell>
                <TableCell numeric>{r.eta}</TableCell>
                <TableCell>
                  <View style={{ minWidth: 0 }}>
                    <View style={{ flexDirection: 'row' }}>
                      <Badge>{r.state}</Badge>
                    </View>
                    {r.why ? <Text numberOfLines={1}>{r.why}</Text> : null}
                  </View>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </TableFrame>
    </ThemeProvider>
  )
}

/**
 * The table as a page: drawn to HTML as the admin's server draws it (react-dom/server, whose
 * inline styles keep CSS's table values, which happy-dom's style object drops), with
 * react-native-web's rules.
 */
function page(rows: Row[], columns?: readonly TableColumn[]): string {
  const html = renderToString(<Queue rows={rows} columns={columns} />)
  const css = (StyleSheet as unknown as { getSheet(): { textContent: string } }).getSheet()
    .textContent
  return `<!doctype html><style>${css} body{margin:0}</style><div style="width:${WIDTH}px">${html}</div>`
}

// Chromium, launched before the tests are declared, so they skip, and say so, without it
let browser: Browser | null = null
try {
  const { chromium } = await import('playwright-core')
  browser = await chromium.launch(
    process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {},
  )
} catch (e) {
  const why = (e as Error).message.split('\n')[0] ?? 'no Chromium'
  console.warn(`table-columns-browser: skipped, no Chromium (${why})`)
}
const inChromium = test.skipIf(browser === null)
afterAll(() => browser?.close())

/** Each header cell's width and each body row's height, in CSS px. */
async function measure(html: string) {
  if (!browser) throw new Error('no browser')
  const tab = await browser.newPage({ viewport: { width: WIDTH, height: 600 } })
  await tab.setContent(html)
  // the page's own DOM, which this package's types (React Native's) don't name
  type Box = { getBoundingClientRect(): { width: number; height: number } }
  type Doc = { querySelectorAll(q: string): Iterable<Box>; querySelector(q: string): Box | null }
  const m = await tab.evaluate(() => {
    const doc = (globalThis as unknown as { document: Doc }).document
    return {
      columns: [...doc.querySelectorAll('[role=columnheader]')].map(
        (h) => h.getBoundingClientRect().width,
      ),
      rows: [...doc.querySelectorAll('[role=rowgroup]:last-child > [role=row]')].map(
        (r) => r.getBoundingClientRect().height,
      ),
      table: doc.querySelector('[role=table]')?.getBoundingClientRect().width ?? 0,
    }
  })
  await tab.close()
  return m
}

describe('a table with fixed columns, in Chromium', () => {
  inChromium('an update with longer values moves no column and no row', async () => {
    const a = await measure(page(before, COLUMNS))
    const b = await measure(page(after, COLUMNS))
    expect(a.columns.length).toBe(4)
    // the columns are the definition's, the title taking the rest of the frame
    expect(a.columns.slice(1)).toEqual([104, 88, 208])
    expect(a.columns[0]).toBeCloseTo(a.table - 104 - 88 - 208, 0)
    expect(b.columns).toEqual(a.columns)
    // one height for every row, a reason under the state included
    expect(new Set([...a.rows, ...b.rows]).size).toBe(1)
    expect(b.rows).toEqual(a.rows)
  })

  inChromium('without them the same update moves the columns, so the check can tell', async () => {
    const a = await measure(page(before))
    const b = await measure(page(after))
    expect(b.columns).not.toEqual(a.columns)
  })
})

describe('hiddenColumns', () => {
  const columns: readonly TableColumn[] = [
    'fill',
    { width: 100, hide: 2 },
    { width: 100, hide: 1 },
    100,
  ]
  test('hides nothing before the frame is measured, or while everything fits', () => {
    expect([...hiddenColumns(columns, 0)]).toEqual([])
    expect([...hiddenColumns(columns, 460)]).toEqual([])
  })
  test('hides the lowest first, only as many as it must', () => {
    expect([...hiddenColumns(columns, 400)]).toEqual([2])
    expect([...hiddenColumns(columns, 300)]).toEqual([2, 1])
    // a column that never hides stays, and the table scrolls past that
    expect([...hiddenColumns(columns, 100)]).toEqual([2, 1])
  })
  test('keeps the room a filling column asks for, hiding others first', () => {
    const roomy: readonly TableColumn[] = [{ width: 'fill', min: 250 }, ...columns.slice(1)]
    expect([...hiddenColumns(roomy, 550)]).toEqual([])
    expect([...hiddenColumns(roomy, 460)]).toEqual([2])
  })
})
