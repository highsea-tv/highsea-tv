// SPDX-License-Identifier: AGPL-3.0-only
// Selecting many rows and acting on them (library-in-bulk.md › Part B, B1): one selection and one
// bar for every admin table that lists things to act on, so Movies, Shows, Wanted, Activity and
// Downloads select the same way. Before this part each page wrote its own.
//
// - `useSelection` keeps the picked ids, or "all that match" the page's filter with the ids unticked
//   since. A shift-click (or Shift+Space on the focused box) ticks the range from the last ticked
//   row to this one, in the order shown. The header's box ticks the rows on the page; the bar then
//   offers every row that matches, when there are more. The ids survive sorting and filtering;
//   "all that match" ends when the filter changes, since it meant that filter.
// - `SelectBox` is a row's box, and `SelectPageBox` the header's. A box is a Checkbox; the row's
//   own `selected` gives it `aria-selected` (TableRow).
// - `BulkBar` is the tinted line under the toolbar while anything is picked: the count, the line
//   that selects every match, the page's actions, then Clear. The count is said through the
//   library's live region (./announce), which stays in the page, so each change is read.
// - `BulkAction` is one of the bar's buttons; disabled, it says why in a tooltip that takes focus,
//   so the reason is reachable by keyboard (WAI-ARIA APG, "Focusability of disabled controls").
//
// The shift key is read from the pointer or key event that comes before the box's press: a
// Checkbox's change carries no event, and react-native-web forwards a View's pointer and key events
// (react-native-web's modules/forwardedProps), which bubble as React's do.

import { useT } from '@highsea-tv/i18n/react'
import { admin, line } from '@highsea-tv/tokens'
import {
  type ComponentRef,
  type ReactNode,
  type Ref,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { Platform, View } from 'react-native'
import { announce } from './announce'
import { Button } from './button.tsx'
import type { IconName } from './icon.tsx'
import { uiMessages } from './messages.ts'
import { Text } from './text.tsx'
import { tokens, useTheme } from './theme.tsx'
import { Checkbox } from './toggle.tsx'
import { Tooltip } from './tooltip.tsx'

export type SelectionOptions<Id> = {
  /** The rows on the page, in the order shown: a range runs along it, the header's box ticks it. */
  order: readonly Id[]
  /** How many rows match the filter in all, drawn or not (a server-paged list's total). */
  total: number
  /**
   * What the filter is: "all that match" ends when it changes. Ids picked one by one stay, as
   * Movies' did before (HT-57).
   */
  filterKey?: string
  /** Ranges with shift. Off, a shift-click ticks one row, as before this part. */
  ranges?: boolean
}

export type Selection<Id> = {
  /** How many are picked: with all that match, the total less those unticked since. */
  count: number
  /** Every match is picked, the ones in `except` aside: the route takes the filter, not ids. */
  all: boolean
  /** The ids picked; with `all`, the page's picked rows (the route is told `all` instead). */
  ids: Id[]
  /** With `all`, the rows unticked since. */
  except: Id[]
  has: (id: Id) => boolean
  /** Ticks or unticks a row; with `range`, every row from the last one ticked to this one. */
  toggle: (id: Id, on: boolean, range?: boolean) => void
  /** The header's box: none, some or every row on the page. */
  page: 'none' | 'some' | 'all'
  setPage: (on: boolean) => void
  /** The bar's line: every row that matches is picked. */
  selectAll: () => void
  /** Whether the bar offers every match: the page is ticked and more rows match than it holds. */
  canSelectAll: boolean
  /** Every row that matches the filter, drawn or not. */
  total: number
  clear: () => void
}

/** A picked set of ids, or all that match less some. */
type State<Id> = { all: boolean; ids: Set<Id>; anchor: Id | null }

export function useSelection<Id extends string | number>({
  order,
  total,
  filterKey = '',
  ranges = true,
}: SelectionOptions<Id>): Selection<Id> {
  const [state, setState] = useState<State<Id>>(() => ({
    all: false,
    ids: new Set(),
    anchor: null,
  }))
  // "all that match" meant the filter it was chosen under
  const [key, setKey] = useState(filterKey)
  if (key !== filterKey) {
    setKey(filterKey)
    if (state.all) setState({ all: false, ids: new Set(), anchor: null })
  }
  return useMemo(() => {
    // with `all`, `ids` holds the rows unticked since
    const has = (id: Id) => (state.all ? !state.ids.has(id) : state.ids.has(id))
    const onPage = order.filter(has).length
    const page = order.length > 0 && onPage === order.length ? 'all' : onPage ? 'some' : 'none'
    const set = (ids: Iterable<Id>, on: boolean, s: State<Id>) => {
      const next = new Set(s.ids)
      // in `all`, ticking a row takes it out of the unticked
      const add = s.all ? !on : on
      for (const id of ids) {
        if (add) next.add(id)
        else next.delete(id)
      }
      return next
    }
    const toggle = (id: Id, on: boolean, range = false) =>
      setState((s) => {
        const from = s.anchor === null ? -1 : order.indexOf(s.anchor)
        const to = order.indexOf(id)
        const run =
          ranges && range && from >= 0 && to >= 0
            ? order.slice(Math.min(from, to), Math.max(from, to) + 1)
            : [id]
        return { ...s, ids: set(run, on, s), anchor: id }
      })
    const selectAll = () => setState({ all: true, ids: new Set(), anchor: null })
    // a page holding every match (Movies and Shows read the whole library) ticks them all here,
    // so the bar never offers more
    const setPage = (on: boolean) =>
      setState((s) => ({ ...s, ids: set(order, on, s), anchor: null }))
    const count = state.all ? Math.max(0, total - state.ids.size) : state.ids.size
    return {
      count,
      all: state.all,
      ids: state.all ? order.filter(has) : [...state.ids],
      except: state.all ? [...state.ids] : [],
      has,
      toggle,
      page,
      setPage,
      selectAll,
      canSelectAll: !state.all && page === 'all' && total > order.length,
      total,
      clear: () => setState(empty()),
    }
  }, [state, order, total, ranges])
}

const empty = <Id,>(): State<Id> => ({ all: false, ids: new Set(), anchor: null })

/** Whether the last pointer or key press before a box's change held Shift (the web's events). */
function useShift() {
  const shift = useRef(false)
  const read = (e: { nativeEvent?: { shiftKey?: boolean }; shiftKey?: boolean }) => {
    shift.current = Boolean(e.nativeEvent?.shiftKey ?? e.shiftKey)
  }
  // a shift-press's default is to extend the page's text selection over the rows between: the
  // range is the rows', not the text's (https://developer.mozilla.org/docs/Web/API/Element/mousedown_event)
  const keepText = (e: { shiftKey?: boolean; preventDefault?: () => void }) => {
    if (e.shiftKey) e.preventDefault?.()
  }
  const events =
    Platform.OS === 'web'
      ? ({ onPointerDown: read, onMouseDown: keepText, onKeyDown: read } as object)
      : ({} as object)
  /** Reads and forgets it, so the next change starts fresh. */
  const take = () => {
    const was = shift.current
    shift.current = false
    return was
  }
  return { events, take }
}

export type SelectBoxProps<Id extends string | number> = {
  selection: Selection<Id>
  id: Id
  /** The row's name, read as the box's: "Select Sintel". */
  label: string
  disabled?: boolean
}

/** A row's box: a click ticks it, a shift-click (or Shift+Space) the range to it. */
export function SelectBox<Id extends string | number>({
  selection,
  id,
  label,
  disabled,
}: SelectBoxProps<Id>) {
  const shift = useShift()
  return (
    <View {...shift.events}>
      <Checkbox
        label={label}
        hideLabel
        disabled={disabled}
        checked={selection.has(id)}
        onCheckedChange={(on) => selection.toggle(id, on, shift.take())}
      />
    </View>
  )
}

/** The header's box: ticks the rows on the page, or unticks them. */
export function SelectPageBox<Id extends string | number>({
  selection,
  label,
}: {
  selection: Selection<Id>
  label: string
}) {
  return (
    <Checkbox
      label={label}
      hideLabel
      checked={selection.page === 'all'}
      onCheckedChange={(on) => selection.setPage(on)}
    />
  )
}

export type BulkActionProps = {
  children: string
  icon?: IconName
  onPress?: () => void
  variant?: 'secondary' | 'danger' | 'ghost'
  loading?: boolean
  /** Why it can't be done now; the button is then disabled and says so in a tooltip. */
  disabledReason?: string
  /** It opens the page's Edit menu. */
  menu?: { open: boolean }
  ref?: Ref<ComponentRef<typeof View>>
}

/** One of the bar's buttons, disabled with its reason when it can't be done. */
export function BulkAction({
  children,
  icon,
  onPress,
  variant,
  loading,
  disabledReason,
  menu,
  ref,
}: BulkActionProps) {
  const button = (
    <Button
      ref={ref as never}
      size="sm"
      variant={variant}
      icon={icon}
      iconEnd={menu ? 'chevron-down' : undefined}
      hasPopup={menu ? 'menu' : undefined}
      accessibilityState={menu ? { expanded: menu.open } : undefined}
      loading={loading}
      disabled={Boolean(disabledReason)}
      onPress={onPress}
    >
      {children}
    </Button>
  )
  return disabledReason ? (
    <Tooltip content={disabledReason} focusable>
      {button}
    </Tooltip>
  ) : (
    button
  )
}

export type BulkBarProps<Id extends string | number> = {
  selection: Selection<Id>
  /** The toolbar's name: "Bulk edit". */
  label: string
  /** The count in the page's words, shown and said: "3 movies selected". */
  counted: (count: number) => string
  /** The page's actions, BulkAction's, in the order the page gives them. */
  children?: ReactNode
  /** A line under the count: Quality profile's "first version only", a job's progress. */
  note?: ReactNode
}

/** The tinted line of a page's bulk actions, drawn while something is picked. */
export function BulkBar<Id extends string | number>({
  selection,
  label,
  counted,
  children,
  note,
}: BulkBarProps<Id>) {
  const t = useT(uiMessages)
  const { colors } = useTheme()
  const { count, all } = selection
  const said = count ? counted(count) : ''
  // the count through the page's one live region, each time it changes (not on first draw of none)
  const last = useRef(0)
  useEffect(() => {
    if (count === last.current) return
    last.current = count
    announce(count ? counted(count) : t('bulk.cleared'))
  }, [count, counted, t])
  if (!count) return null
  const ui = tokens.adminText.ui
  return (
    <View
      role="toolbar"
      aria-label={label}
      style={{
        borderBottomWidth: line.thin,
        borderBottomColor: colors.line,
        backgroundColor: colors['accent-soft'],
        paddingHorizontal: admin.table.cellX,
        paddingVertical: tokens.space['2'],
        gap: tokens.space['1'],
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: tokens.space['2'],
        }}
      >
        <View
          style={{
            marginEnd: 'auto',
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: tokens.space['2'],
          }}
        >
          <Text numeric size={ui.size} leading={ui.leading} weight={500}>
            {said}
          </Text>
          {all ? (
            <Text numeric size={ui.size} leading={ui.leading} color="text-2">
              {t('bulk.allMatch')}
            </Text>
          ) : selection.canSelectAll ? (
            <Button size="sm" variant="ghost" onPress={selection.selectAll}>
              {t('bulk.selectAll', { count: selection.total })}
            </Button>
          ) : null}
        </View>
        {children}
        <Button size="sm" variant="ghost" onPress={selection.clear}>
          {t('bulk.clear')}
        </Button>
      </View>
      {note ? (
        typeof note === 'string' ? (
          <Text variant="caption" color="text-2">
            {note}
          </Text>
        ) : (
          note
        )
      ) : null}
    </View>
  )
}
