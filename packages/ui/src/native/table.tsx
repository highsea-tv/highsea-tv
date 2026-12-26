// SPDX-License-Identifier: AGPL-3.0-only
// The admin's dense data tables (docs/design-language/platforms/admin.md#tables), drawn once in
// the native renderer (one-client-platform-d.md › D2) at the web renderer's sizes
// (web/components/table.tsx): the frame on `s1` with its line, the toolbar, header cells at 11.5
// in `text-3`, rows 40 high that tint to `s2` on hover and focus, numeric cells in mono `text-2`
// at the end, and row actions shown on hover and focus.
// On the web the parts lay out as CSS tables, through react-native-web's style pass-through
// (https://necolas.github.io/react-native-web/docs/styling/), so columns size themselves to
// their content as `<table>` does (https://www.w3.org/TR/CSS22/tables.html#auto-table-layout),
// and carry ARIA's table roles (https://www.w3.org/TR/wai-aria-1.2/#table), which
// react-native-web writes as `role` (https://necolas.github.io/react-native-web/docs/accessibility/).
// Elsewhere (a phone or TV never draws the admin) they fall back to flex rows.
// A body of more than VIRTUAL_FROM rows draws only those near the screen, in the page's own
// scroller (the library's Virtual, TanStack Virtual's core: ./virtual.tsx), with a spacer row
// before and after them; a shorter one draws every row, so the page's find and the server's HTML
// have them all, unless the page asks for it (`virtual`) to scroll to a row by its place.
// A cell centres its content in its row: react-native-web gives every View `align-content:
// flex-start` (its View's base style), and on a table cell a value other than `normal` overrides
// `vertical-align` (https://www.w3.org/TR/css-align-3/#distribution-block), so cells set it to
// `center`. Their content is one block, never bare text: a table cell lays text out in line boxes
// that start with a strut in the cell's own font and line height
// (https://www.w3.org/TR/CSS22/visudet.html#line-height), so a smaller text would sit on the
// strut's baseline, off the middle.
// A path or release name never widens its table (`truncate`): its cell asks for the whole table's
// width, which auto layout gives it after every other column has its content's width
// (https://www.w3.org/TR/css-tables-3/#width-distribution), and its content is size-contained
// in the inline axis, so the path's own width doesn't count towards the column's
// (https://www.w3.org/TR/css-contain-2/#containment-inline-size), only TRUNCATE_MIN does. The
// path is then cut to a line with an ellipsis. A number holds the content to that width instead:
// a box's max-width caps its contributions
// (https://www.w3.org/TR/css-sizing-3/#intrinsic-contribution), where a table cell's own
// max-width is undefined (https://www.w3.org/TR/CSS22/visudet.html#min-max-widths).
// That leaves every other column its content's min-content width, so their content asks for its
// max-content width as its minimum (https://www.w3.org/TR/css-sizing-3/#valdef-width-max-content):
// a badge's words or a one-line text would report less than they draw, and tables never squeeze
// text into wrapping (admin.md › Tables). A cell held to a width (`maxWidth`) is as wide as its
// content up to that width, where it wraps (max-width clamps a max-content width).
// A cell spanning columns (`span`): CSS gives a table cell no span of its own, since rows and
// columns spanned come from the document language's attributes, which a View can't carry
// (https://www.w3.org/TR/CSS22/tables.html#table-display). So the cell sits in its row's first
// column and asks nothing of it, its content size-contained in the inline axis as a cut path's is,
// and its content lays out across the table's own measured width, over the row's empty columns,
// with the row's line under it (a release's reasons under its row, Movie detail). Its height is
// its content's. ARIA's `aria-colspan` says the span (https://www.w3.org/TR/wai-aria-1.2/#aria-colspan).
// A table of live data takes its columns from its definition instead (`columns`, the owner's ask of
// 2026-12-02, HT-161), so an update can't move them: CSS's fixed table layout, where the table's
// own width and the first row's widths set the columns and no cell's content counts
// (https://www.w3.org/TR/CSS22/tables.html#fixed-table-layout). Each column is a width in px, a
// share of the table or the one column that takes the rest (`'fill'`), which the header row, always
// the first, carries. Content is held to its column: every block keeps React Native's min-width 0
// (react-native-web's View), and one-line text ends in an ellipsis (react-native-web's
// `numberOfLines={1}`: nowrap, `text-overflow: ellipsis`, `max-width: 100%`). The table is never
// narrower than its px columns and the fill's TRUNCATE_MIN; where its frame is narrower, the columns
// that say so hide, the lowest `hide` first, and past them it scrolls sideways as before. Rows keep
// their height: cells are the row's height whatever they hold, as long as what they hold is one line
// (or a title cell's two), which a fixed table's callers keep to.

import { line, table } from '@highsea-tv/tokens'
import {
  Children,
  type ComponentRef,
  createContext,
  Fragment,
  isValidElement,
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react'
import { type LayoutChangeEvent, Platform, View, type ViewStyle } from 'react-native'
import { visuallyHidden } from './hidden-heading.tsx'
import { Text } from './text.tsx'
import { tokens, useTheme } from './theme.tsx'
import { Tooltip } from './tooltip.tsx'
import { useScrollSourceOrNull, Virtual, type VirtualList } from './virtual.tsx'

const s = tokens.space
const web = Platform.OS === 'web'
/** CSS table layout, which React Native's style types don't name. */
const css = (display: string, extra?: object) =>
  (web ? { display, ...extra } : {}) as unknown as ViewStyle

/**
 * A row's hover or focus, whether it's the body's last, and its tint, which a cell spanning its
 * columns takes over (`spans`), the row then painting none.
 */
type RowState = { active: boolean; last: boolean; tint: string; spans?: () => void }
const RowContext = createContext<RowState>({ active: false, last: false, tint: 'transparent' })
const LastContext = createContext(false)
/** A virtual body's measure for the row it holds. */
const MeasureContext = createContext<((e: LayoutChangeEvent) => void) | undefined>(undefined)
/** The table's own width, which a cell spanning its columns lays out across. */
const WidthContext = createContext(0)

/**
 * Bodies longer than this draw only the rows near the screen. The admin's tables page on the
 * server, 50 or 60 rows at a time (Wanted, Subtitles, the library, Downloads' history), so a first
 * page draws in full and a body is virtual from its first Show more.
 */
export const VIRTUAL_FROM = 60
/** Rows drawn past each end of the screen. */
const OVERSCAN = 10

/** A cell cut to fit takes the table's room left over, and keeps at least this much for its content. */
export const TRUNCATE_MIN = 160

/** A fixed column's width: px, a share of the table (`'20%'`), or the rest of it (`'fill'`). */
export type ColumnWidth = number | `${number}%` | 'fill'
/**
 * A fixed table's column (`Table`'s `columns`): its width, and where it hides when the table's
 * frame is narrower than the columns need (1 hides first; none never hides). One that takes the
 * rest can say how much it needs (`min`, else TRUNCATE_MIN), so others hide before it's cut short.
 */
export type TableColumn = ColumnWidth | { width: ColumnWidth; hide?: number; min?: number }

type Column = { width: ColumnWidth; hide?: number; min?: number }
const columnOf = (c: TableColumn): Column => (typeof c === 'object' ? c : { width: c })
/** What a column needs at least: its px, or `min` for the one that takes the rest. */
const needOf = (c: Column) =>
  typeof c.width === 'number' ? c.width : c.width === 'fill' ? (c.min ?? TRUNCATE_MIN) : 0
/** A share's part of the table, 0 to 1 (`'20%'` is 0.2). */
const shareOf = (c: Column) =>
  typeof c.width === 'string' && c.width.endsWith('%') ? Number.parseFloat(c.width) / 100 : 0
/**
 * The least width a table of these columns needs: its px and the fill's least, which are
 * what's left once the shares have theirs, so the shares count as their part of the whole.
 */
function needOfAll(columns: readonly Column[]): number {
  const fixed = columns.reduce((n, c) => n + needOf(c), 0)
  const shares = Math.min(
    columns.reduce((n, c) => n + shareOf(c), 0),
    0.9,
  )
  return Math.ceil(fixed / (1 - shares))
}

/** The px a column needs for content `content` wide: the content and the cell's padding. */
export const columnFor = (content: number) => content + s['3'] * 2

/**
 * Which columns hide in a frame `room` wide: the lowest `hide` first, until the rest fit. Nothing
 * hides before the frame is measured (the server's HTML has every column).
 */
export function hiddenColumns(columns: readonly TableColumn[], room: number): Set<number> {
  const all = columns.map(columnOf)
  const hidden = new Set<number>()
  if (room <= 0) return hidden
  const order = all
    .map((c, i) => ({ i, hide: c.hide }))
    .filter((c): c is { i: number; hide: number } => c.hide !== undefined)
    .sort((a, b) => a.hide - b.hide || b.i - a.i)
  const shown = () => all.filter((_, i) => !hidden.has(i))
  for (const { i } of order) {
    if (needOfAll(shown()) <= room) break
    hidden.add(i)
  }
  return hidden
}

/** A fixed table's columns, which its cells find by their place in the row. */
type Fixed = { columns: Column[]; hidden: Set<number> }
const FixedContext = createContext<Fixed | null>(null)
/** A cell's place in its row. */
const ColumnContext = createContext(0)
/** A cell's column in a fixed table, and whether it's hidden; null in a table that sizes itself. */
function useColumn(): { width: ColumnWidth; hidden: boolean } | null {
  const fixed = useContext(FixedContext)
  const i = useContext(ColumnContext)
  if (!fixed) return null
  const c = fixed.columns[i]
  return { width: c?.width ?? 'fill', hidden: fixed.hidden.has(i) }
}

/** The card a table sits in: `s1`, a `line` border, corners `lg`. */
export function TableFrame({ children, label }: { children: ReactNode; label?: string }) {
  const theme = useTheme()
  return (
    <View
      role={label ? 'region' : undefined}
      aria-label={label}
      style={{
        minWidth: 0,
        // on the web `clip`, which cuts to the rounded edge as `hidden` does but makes no scroll
        // container, so a part inside can stick to the page as it scrolls (the admin library's A–Z
        // index, HT-57): https://developer.mozilla.org/en-US/docs/Web/CSS/overflow#clip and
        // https://drafts.csswg.org/css-overflow-3/#valdef-overflow-clip
        overflow: web ? ('clip' as 'hidden') : 'hidden',
        borderRadius: tokens.radius.lg,
        borderWidth: line.thin,
        borderColor: theme.colors.line,
        backgroundColor: theme.colors.s1,
      }}
    >
      {children}
    </View>
  )
}

/** The frame's header row: title, live summary, filter tabs, actions. */
export function TableToolbar({ children }: { children: ReactNode }) {
  const theme = useTheme()
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: s['3'],
        paddingHorizontal: s['3'] + s['0.5'],
        paddingVertical: s['3'],
        borderBottomWidth: line.thin,
        borderBottomColor: theme.colors.line,
      }}
    >
      {children}
    </View>
  )
}

export type TableProps = {
  children: ReactNode
  /** The table's name, which also names its scroller when it scrolls sideways. */
  label?: string
  /** The id of a heading that names it. */
  labelledBy?: string
  /** The table's own minimum width, past which it scrolls sideways. */
  minWidth?: number
  /**
   * Fixed columns, one per header cell in order, for a table whose data changes while it's open:
   * see the file's header. Without them the columns size themselves to their content.
   */
  columns?: readonly TableColumn[]
}

/**
 * When the table is wider than its frame (a phone, or 200% text) it scrolls sideways, and the
 * scroller becomes a tab stop (a region named by the table, when it has a name), so a keyboard
 * can scroll it too (WCAG 2.1.1).
 */
export function Table({ children, label, labelledBy, minWidth, columns }: TableProps) {
  const theme = useTheme()
  const [outer, setOuter] = useState(0)
  const [inner, setInner] = useState(0)
  const scrolls = inner > outer + 1 && outer > 0
  const named = Boolean(label || labelledBy)
  const fixed = useMemo<Fixed | null>(
    () =>
      columns ? { columns: columns.map(columnOf), hidden: hiddenColumns(columns, outer) } : null,
    [columns, outer],
  )
  // the fixed columns' own width, under which the table scrolls rather than squeeze them
  const need = fixed ? needOfAll(fixed.columns.filter((_, i) => !fixed.hidden.has(i))) : 0
  return (
    <View
      onLayout={(e) => setOuter(e.nativeEvent.layout.width)}
      focusable={scrolls || undefined}
      role={scrolls && named ? 'region' : undefined}
      aria-label={scrolls ? label : undefined}
      aria-labelledby={scrolls ? labelledBy : undefined}
      style={[
        { position: 'relative', minWidth: 0 },
        css('block', { overflowX: 'auto', overflowY: 'hidden' }),
        !web ? { overflow: 'hidden' } : null,
      ]}
    >
      <View
        role="table"
        aria-label={label}
        aria-labelledby={labelledBy}
        onLayout={(e) => setInner(e.nativeEvent.layout.width)}
        style={[
          {
            width: '100%',
            minWidth: fixed ? Math.max(minWidth ?? 0, need) : minWidth,
            backgroundColor: 'transparent',
          },
          css('table', { borderCollapse: 'collapse', tableLayout: fixed ? 'fixed' : 'auto' }),
          { borderColor: theme.colors.line },
        ]}
      >
        <FixedContext.Provider value={fixed}>
          <WidthContext.Provider value={inner}>{children}</WidthContext.Provider>
        </FixedContext.Provider>
      </View>
    </View>
  )
}

export function TableHeader({ children }: { children: ReactNode }) {
  return (
    <View role="rowgroup" style={css('table-header-group')}>
      {children}
    </View>
  )
}

/** A virtual body's room before and after its drawn rows: a row with no cells. */
const spacerRow = (size: number, ref?: Ref<ComponentRef<typeof View>>) => (
  <View ref={ref} aria-hidden style={[css('table-row'), { height: size }]} />
)

export type TableBodyProps = {
  children: ReactNode
  /**
   * Draw only the rows near the screen however few there are, so a page can scroll to a row it
   * hasn't drawn through `ref` (the admin's A–Z index, HT-57).
   */
  virtual?: boolean
  /** The virtual list, while the body is one. */
  ref?: Ref<VirtualList>
  /** Its last row is drawn: a table read a page at a time asks for the next (Virtual's `onEnd`). */
  onEnd?: () => void
  /** The first and last rows drawn, whenever they change (Virtual's `onRange`). */
  onRange?: (first: number, last: number) => void
}

/** The rows. The last row has no line under it: the frame's border closes the table. */
export function TableBody({ children, virtual: always, ref, onEnd, onRange }: TableBodyProps) {
  const rows = Children.toArray(children).filter(isValidElement)
  const virtual = useScrollSourceOrNull() !== null && (always || rows.length > VIRTUAL_FROM)
  // every row is drawn when the body isn't virtual, the last with them
  useEffect(() => {
    if (!virtual && rows.length > 0) onEnd?.()
  }, [virtual, rows.length, onEnd])
  useEffect(() => {
    if (!virtual && rows.length > 0) onRange?.(0, rows.length - 1)
  }, [virtual, rows.length, onRange])
  return (
    <View role="rowgroup" style={css('table-row-group')}>
      {virtual ? (
        <Virtual
          ref={ref}
          count={rows.length}
          estimateSize={() => tokens.density.rowSingle}
          getKey={(i) => rows[i]?.key ?? i}
          overscan={OVERSCAN}
          spacer={spacerRow}
          onEnd={onEnd}
          onRange={onRange}
          render={(i, onLayout) => (
            <MeasureContext.Provider value={onLayout}>
              <LastContext.Provider value={i === rows.length - 1}>{rows[i]}</LastContext.Provider>
            </MeasureContext.Provider>
          )}
        />
      ) : (
        rows.map((row, i) => (
          <LastContext.Provider key={row.key ?? i} value={i === rows.length - 1}>
            {row}
          </LastContext.Provider>
        ))
      )}
    </View>
  )
}

export type TableRowProps = {
  children: ReactNode
  /** A picked row, tinted `accent-soft`. */
  selected?: boolean
  /** Its test id. */
  testID?: string
}

/** A row: `s2` on hover and while focus is inside it, `accent-soft` when picked. */
export function TableRow({ children, selected, testID }: TableRowProps) {
  const theme = useTheme()
  const last = useContext(LastContext)
  const measure = useContext(MeasureContext)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)
  const active = hovered || focused
  const tint = selected ? theme.colors['accent-soft'] : active ? theme.colors.s2 : 'transparent'
  const [spanned, setSpanned] = useState(false)
  const spans = useCallback(() => setSpanned(true), [])
  const fixed = useContext(FixedContext)
  const cells = cellsOf(children)
  if (
    fixed &&
    dev() &&
    cells.length !== fixed.columns.length &&
    !cells.some((c) => (c.props as { span?: number }).span)
  )
    // a cell finds its column by its place, so a row with more or fewer goes wrong quietly
    console.warn(
      `TableRow: ${cells.length} cells in a table of ${fixed.columns.length} columns; each row needs one cell a column, in the columns' order`,
    )
  const state = useMemo(() => ({ active, last, tint, spans }), [active, last, tint, spans])
  // react-native-web forwards pointer and focus events, which bubble as React's do
  // (react-native-web's modules/forwardedProps)
  const events = web
    ? {
        onPointerEnter: () => setHovered(true),
        onPointerLeave: () => setHovered(false),
        onFocus: () => setFocused(true),
        onBlur: () => setFocused(false),
      }
    : {}
  return (
    <RowContext.Provider value={state}>
      <View
        role="row"
        testID={testID}
        onLayout={measure}
        aria-selected={selected || undefined}
        {...events}
        style={[
          css('table-row'),
          !web ? { flexDirection: 'row', alignItems: 'center' } : null,
          { backgroundColor: spanned ? 'transparent' : tint },
          web ? ({ transition: 'background-color 120ms' } as unknown as ViewStyle) : null,
        ]}
      >
        {/* each cell's place, which a fixed table's columns go by */}
        {cells.map((cell, i) => (
          <ColumnContext.Provider key={cell.key ?? i} value={i}>
            {cell}
          </ColumnContext.Provider>
        ))}
      </View>
    </RowContext.Provider>
  )
}

/**
 * Whether this is a development build: `__DEV__` where the bundler defines it (Metro, and the
 * admin's and the prototypes' builds, as Metro does), else Node's NODE_ENV (the test runner).
 */
const dev = () =>
  typeof __DEV__ !== 'undefined' ? __DEV__ : globalThis.process?.env.NODE_ENV !== 'production'

/**
 * A row's cells in order: its elements, a fragment's own included (Children.toArray keeps a
 * fragment whole, https://react.dev/reference/react/Children#children-toarray), without the
 * `false` and `null` a conditional cell leaves.
 */
function cellsOf(children: ReactNode): ReactElement[] {
  return Children.toArray(children).flatMap((c) =>
    !isValidElement(c)
      ? []
      : c.type === Fragment
        ? cellsOf((c.props as { children?: ReactNode }).children)
        : [c],
  )
}

type Align = { numeric?: boolean; align?: 'start' | 'end' | 'center' }
const textAlign = ({ numeric, align }: Align) =>
  align === 'center' ? 'center' : align === 'end' || numeric ? 'right' : 'left'
const justify = ({ numeric, align }: Align) =>
  align === 'center' ? 'center' : align === 'end' || numeric ? 'flex-end' : 'flex-start'

export type TableHeadProps = Align & {
  children?: ReactNode
  /** A width for the column, in px or a percentage. */
  width?: number | `${number}%`
  /**
   * A header the table only names for assistive technology (a row's actions): its words are read
   * but not shown, in a visually hidden box (the web renderer's `sr-only`).
   */
  hidden?: boolean
}

/** Header cell: Geist 500 at 11.5 in `text-3`, 36 high, with the line under it. */
export function TableHead({ children, numeric, align, width: own, hidden }: TableHeadProps) {
  const theme = useTheme()
  const t = tokens.adminText['table-header']
  const column = useColumn()
  if (column?.hidden) return null
  // a fixed table's header row sets its columns: the one that takes the rest has no width
  const width = column ? (column.width === 'fill' ? undefined : column.width) : own
  return (
    <View
      role="columnheader"
      style={[
        css('table-cell', {
          verticalAlign: 'middle',
          alignContent: 'center',
          whiteSpace: 'nowrap',
          textAlign: textAlign({ numeric, align }),
          overflow: column ? 'hidden' : undefined,
        }),
        {
          height: table.head,
          width,
          paddingHorizontal: s['3'],
          borderBottomWidth: line.thin,
          borderBottomColor: theme.colors.line,
        },
        !web ? { flex: width ? undefined : 1, justifyContent: 'center' } : null,
      ]}
    >
      {hidden ? (
        typeof children === 'string' ? (
          <View pointerEvents="none" style={visuallyHidden}>
            <Text numberOfLines={1}>{children}</Text>
          </View>
        ) : null
      ) : typeof children === 'string' ? (
        <View>
          <Text
            size={t.size}
            leading={t.leading}
            weight={500}
            color="text-3"
            align={textAlign({ numeric, align })}
            numberOfLines={1}
          >
            {children}
          </Text>
        </View>
      ) : (
        <View style={{ flexDirection: 'row', justifyContent: justify({ numeric, align }) }}>
          {children}
        </View>
      )}
    </View>
  )
}

export type TableCellProps = Align & {
  children?: ReactNode
  /** Two lines high (a title cell's row), not one. */
  tall?: boolean
  /** The cell may wrap and is held to this width, in px. */
  maxWidth?: number
  /**
   * A path or a long name, cut to one line with an ellipsis and whole in a tooltip when it's cut:
   * `true` gives its column the table's room left over (one such column a table), a number holds
   * it to that width in px. Strings are drawn here; a TitleCell or a Release cuts its own lines. The whole text stays in the page, so it's
   * what a screen reader reads (text-overflow only changes what's drawn,
   * https://www.w3.org/TR/css-overflow-3/#text-overflow).
   */
  truncate?: boolean | number
  /**
   * Spans this many columns, the row's whole width: its content wraps across the table, however
   * wide (a release's reasons under its row). Only a row's one cell spans.
   */
  span?: number
}

/**
 * Body cell, 40 high (60 for a title cell's row). `numeric` cells are mono 12 `text-2`,
 * tabular and end-aligned. Strings are drawn at the admin's 13 with the figures (Text's
 * `numeric`: a table's dates, years and counts line up); anything else lays out in a row.
 */
export function TableCell({
  children,
  numeric,
  align,
  tall,
  maxWidth,
  truncate,
  span,
}: TableCellProps) {
  const theme = useTheme()
  const { last, tint, spans } = useContext(RowContext)
  const across = useContext(WidthContext)
  const column = useColumn()
  const spanning = Boolean(span && web)
  useLayoutEffect(() => {
    if (spanning) spans?.()
  }, [spanning, spans])
  const ui = tokens.adminText.ui
  const figure = tokens.adminText.figure
  // a fixed column holds its content itself: a cell's own widths are for a table that sizes itself
  const most = column ? undefined : typeof truncate === 'number' ? truncate : maxWidth
  const fill = !column && truncate === true
  const content =
    // a cut text is whole in a tooltip: one cut to fit, or any word in a fixed column
    typeof children === 'string' && (truncate || (column && !numeric)) ? (
      <Tooltip content={children} whenTruncated>
        <Text
          numeric
          size={ui.size}
          leading={ui.leading}
          align={textAlign({ numeric, align })}
          numberOfLines={1}
        >
          {children}
        </Text>
      </Tooltip>
    ) : typeof children === 'string' || typeof children === 'number' ? (
      numeric ? (
        // a figure a fixed column cuts is whole in a tooltip, as a cut word is
        <Tooltip content={String(children)} whenTruncated disabled={!column}>
          <Text
            size={figure.size}
            leading={figure.leading}
            mono
            color="text-2"
            align={textAlign({ numeric, align })}
            numberOfLines={1}
          >
            {children}
          </Text>
        </Tooltip>
      ) : (
        <Text
          numeric
          size={ui.size}
          leading={ui.leading}
          align={textAlign({ numeric, align })}
          numberOfLines={maxWidth && !column ? undefined : 1}
        >
          {children}
        </Text>
      )
    ) : most !== undefined ? (
      // held to a width: its content fills it and wraps there (a row's items don't shrink)
      children
    ) : column &&
      justify({ numeric, align }) === 'flex-start' &&
      Children.toArray(children).length === 1 ? (
      // in a fixed column, one part at the start is held to the column's width: a flex row's item
      // keeps its own (React Native's flexShrink 0), and so would a column's not stretched, whose
      // fit-content width is never less than its min-content, a whole line of text that doesn't
      // wrap (https://www.w3.org/TR/css-sizing-3/#fit-content-size); stretched, it's the
      // column's (https://www.w3.org/TR/css-flexbox-1/#algo-stretch), and a line in it is cut
      <View style={{ alignItems: 'stretch', minWidth: 0 }}>{children}</View>
    ) : (
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: s['2'],
          justifyContent: justify({ numeric, align }),
          minWidth: 0,
        }}
      >
        {children}
      </View>
    )
  if (spanning)
    // across the table: see the file's header
    return (
      <View
        role="cell"
        {...({ 'aria-colspan': span } as object)}
        style={[css('table-cell', { verticalAlign: 'top', whiteSpace: 'normal' }), { padding: 0 }]}
      >
        <View style={css('block', { contain: 'inline-size' })}>
          <View
            style={{
              width: across > 0 ? across : undefined,
              minHeight: tall ? tokens.density.row : tokens.density.rowSingle,
              justifyContent: 'center',
              paddingHorizontal: s['3'],
              paddingVertical: s['2'],
              borderBottomWidth: last ? 0 : line.thin,
              borderBottomColor: theme.colors.line,
              // a row's background paints behind its cells only, not the slots no cell takes
              // (https://www.w3.org/TR/CSS22/tables.html#table-layers), so the content laid over
              // them carries the row's tint, and the row paints none (a translucent tint twice
              // over the first column would show)
              backgroundColor: tint,
            }}
          >
            {typeof children === 'string' ? (
              <Text size={ui.size} leading={ui.leading} align={textAlign({ numeric, align })}>
                {children}
              </Text>
            ) : (
              children
            )}
          </View>
        </View>
      </View>
    )
  if (column?.hidden) return null
  return (
    <View
      role="cell"
      style={[
        css('table-cell', {
          verticalAlign: 'middle',
          alignContent: 'center',
          whiteSpace: maxWidth && !column ? 'normal' : 'nowrap',
          textAlign: textAlign({ numeric, align }),
        }),
        fill ? css('table-cell', { width: '100%' }) : null,
        {
          height: tall ? tokens.density.row : tokens.density.rowSingle,
          maxWidth: most,
          paddingHorizontal: s['3'],
          paddingVertical: s['2'],
          borderBottomWidth: last ? 0 : line.thin,
          borderBottomColor: theme.colors.line,
        },
        !web
          ? typeof column?.width === 'number'
            ? { width: column.width, justifyContent: 'center' }
            : { flex: span ?? 1, justifyContent: 'center' }
          : null,
      ]}
    >
      {/* one block, held to the cell's most, or in a fixed table to its column: see the file's header */}
      <View
        style={[
          { minWidth: 0, maxWidth: most === undefined ? undefined : most - s['3'] * 2 },
          column
            ? // a figure's tooltip box is only as wide as the figure: it goes to the end, under
              // its header
              numeric && (typeof children === 'string' || typeof children === 'number')
              ? { alignItems: 'flex-end' }
              : null
            : fill
              ? css('flex', { contain: 'inline-size', minWidth: TRUNCATE_MIN })
              : // the rest never squeeze, or only to their width: see the file's header
                most === undefined
                ? css('flex', { minWidth: 'max-content' })
                : css('flex', { width: 'max-content' }),
        ]}
      >
        {content}
      </View>
    </View>
  )
}

const NO_HOVER = '(hover: none)'
/** The DOM's `matchMedia`, which React Native's types leave out: only the web has it. */
type MatchMedia = (query: string) => {
  readonly matches: boolean
  addEventListener(type: 'change', listener: () => void): void
  removeEventListener(type: 'change', listener: () => void): void
}
const media = () => (globalThis as { matchMedia?: MatchMedia }).matchMedia
const subscribeHover = (change: () => void) => {
  const query = media()?.(NO_HOVER)
  if (!query) return () => {}
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}

/**
 * Whether the screen has no hover (Media Queries 4's `hover: none`,
 * https://drafts.csswg.org/mediaqueries-4/#hover). The server takes it as hovering, as the
 * admin is drawn with a pointer, and the browser corrects it after hydrating.
 */
function useNoHover(): boolean {
  return useSyncExternalStore(
    subscribeHover,
    () => (web ? (media()?.(NO_HOVER).matches ?? false) : true),
    () => false,
  )
}

/** Row actions: shown on hover and while focus is inside the row. Always also put them in a row menu. */
export function RowActions({ children }: { children: ReactNode }) {
  const { active } = useContext(RowContext)
  // a touch screen has no hover, so they always show there (the web's `@media (hover: none)`)
  const touch = useNoHover()
  return (
    <View
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'flex-end',
          gap: s['1'],
          opacity: active || touch ? 1 : 0,
        },
        web ? ({ transition: 'opacity 120ms' } as unknown as ViewStyle) : null,
      ]}
    >
      {children}
    </View>
  )
}
