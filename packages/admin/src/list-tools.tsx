'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// What the one Downloads page's three lists share (downloads.tsx, downloads-log.tsx):
// a header that sorts, the tools over a list (state tabs, search, filters and sorting, which a
// compact window folds into one sheet), and the frame of a row stacked for a phone.
import { useT } from '@highsea-tv/i18n/react'
import { admin, density, line } from '@highsea-tv/tokens'
import {
  Button,
  columnFor,
  Icon,
  Press,
  SearchField,
  Select,
  Sheet,
  TableHead,
  TableToolbar,
  Tabs,
  Text,
  tokens,
  useScrollSourceOrNull,
  useTheme,
  useWindowAtLeast,
  VIRTUAL_FROM,
  Virtual,
} from '@highsea-tv/ui/native'
import { Children, isValidElement, type ReactNode, useEffect, useState } from 'react'
import { View } from 'react-native'
import { downloadsList as messages } from './downloads-list-messages.ts'
import { ToolbarFigure } from './table-parts.tsx'

const sp = tokens.space

/** What a list's columns need before a row has no room for its buttons: its box, a title, its bar, its state and its actions. */
const TABLE_MIN =
  admin.table.checkColumn +
  admin.filterWidth +
  columnFor(admin.progressWidth) +
  2 * admin.activity.columns.actions

/**
 * Whether the window has room for the lists as tables, beside the sidebar. Without it (a phone, or
 * a tablet held upright) each row stacks and the filters fold into a sheet. The lists' own
 * threshold, as Settings has (settings.tsx): the page's one width rule is still 768.
 */
export const useTables = () =>
  useWindowAtLeast(density.sidebar + 2 * density.mainPadding + TABLE_MIN)

export const ANY = 'all'
export const same = (v: string) => ({ value: v, label: v })

/** A filter's choice as the server takes it: nothing when it's on any. */
export const unlessAny = (v: string) => (v === ANY ? undefined : v)

/** How long typing pauses before a search is asked for. */
const TYPING = 200

/** What's typed, once the typing pauses: a search asks the server a word at a time. */
export function useSettled(value: string): string {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), value ? TYPING : 0)
    return () => clearTimeout(timer)
  }, [value])
  return settled
}

export type Sorting<S extends string> = { by: S; down: boolean }

/** A header that sorts: the header's own type, and an arrow on the column in use. */
export function SortHead({
  label,
  way,
  numeric,
  onPress,
}: {
  label: string
  way: 'up' | 'down' | null
  numeric?: boolean
  onPress: () => void
}) {
  const type = tokens.adminText['table-header']
  return (
    <TableHead numeric={numeric}>
      <Press role="button" onPress={onPress} style={{ borderRadius: tokens.radius.sm }}>
        {({ hovered }) => (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp['1'] }}>
            <Text
              size={type.size}
              leading={type.leading}
              weight={500}
              color={way || hovered ? 'text' : 'text-3'}
              numberOfLines={1}
            >
              {label}
            </Text>
            {way ? (
              <Icon
                name={way === 'down' ? 'chevron-down' : 'chevron-up'}
                size={tokens.icon.size.sm}
                color="text-2"
              />
            ) : null}
          </View>
        )}
      </Press>
    </TableHead>
  )
}

/** One of a list's filters: what it chooses, and every choice it has. */
export type Pick = {
  label: string
  any: string
  value: string
  set: (v: string) => void
  options: { value: string; label: string }[]
}

/**
 * The tools over a list. A regular window has them in two lines; a compact one keeps the tabs, the
 * search and one Filter button, with the filters and the sorting in its sheet.
 */
export function ListTools<F extends string, S extends string>({
  tabs,
  figure,
  search,
  picks,
  sort,
}: {
  tabs?: {
    label: string
    value: F
    set: (v: F) => void
    options: { value: F; label: string; count?: number }[]
  }
  /** A figure at the tabs' end (the speeds). */
  figure?: string
  search: { label: string; value: string; set: (v: string) => void }
  picks: Pick[]
  sort: {
    value: Sorting<S>
    set: (v: Sorting<S>) => void
    /** The sorts whose useful end is the largest or the latest. */
    downFirst: ReadonlySet<S>
    options: { value: S; label: string }[]
  }
}) {
  const t = useT(messages)
  const wide = useTables()
  const [open, setOpen] = useState(false)
  const active = picks.filter((p) => p.value !== ANY).length
  const clear = () => {
    search.set('')
    for (const p of picks) p.set(ANY)
  }
  const field = (
    <SearchField
      size="sm"
      label={search.label}
      placeholder={search.label}
      value={search.value}
      onChangeText={search.set}
    />
  )
  const choice = (p: Pick) => (
    <Select
      size="sm"
      aria-label={p.label}
      value={p.value}
      onValueChange={p.set}
      options={[{ value: ANY, label: p.any }, ...p.options]}
    />
  )
  const { by, down } = sort.value
  const sorting = (
    <>
      <View style={wide ? { width: admin.selectWidth } : { flex: 1, minWidth: 0 }}>
        <Select
          size="sm"
          aria-label={t('sort')}
          value={by as string}
          onValueChange={(v) => sort.set({ by: v as S, down: sort.downFirst.has(v as S) })}
          options={sort.options}
        />
      </View>
      <Button
        size="sm"
        variant="ghost"
        iconOnly
        icon={down ? 'chevron-down' : 'chevron-up'}
        accessibilityLabel={t(down ? 'descending' : 'ascending')}
        onPress={() => sort.set({ by, down: !down })}
      />
    </>
  )
  const states = tabs ? (
    <Tabs<F>
      size="sm"
      aria-label={tabs.label}
      value={tabs.value}
      onValueChange={tabs.set}
      options={tabs.options}
    />
  ) : null

  if (!wide)
    return (
      <>
        <TableToolbar>
          {states ? <View style={{ width: '100%', minWidth: 0 }}>{states}</View> : null}
          <View style={{ flex: 1, minWidth: 0 }}>{field}</View>
          <Button size="sm" icon="filter" hasPopup="dialog" onPress={() => setOpen(true)}>
            {active ? t('filtersOn', { count: active }) : t('filters')}
          </Button>
        </TableToolbar>
        <Sheet
          open={open}
          onClose={() => setOpen(false)}
          side="right"
          title={t('filters.title')}
          footer={
            <>
              <Button variant="ghost" disabled={!active && !search.value} onPress={clear}>
                {t('clear')}
              </Button>
              <Button variant="primary" onPress={() => setOpen(false)}>
                {t('filters.done')}
              </Button>
            </>
          }
        >
          <View style={{ gap: sp['4'] }}>
            <Named label={t('sort')}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp['1'] }}>
                {sorting}
              </View>
            </Named>
            {picks.map((p) => (
              <Named key={p.label} label={p.label}>
                {choice(p)}
              </Named>
            ))}
          </View>
        </Sheet>
      </>
    )
  return (
    <>
      {states ? (
        <TableToolbar>
          {states}
          {figure ? <ToolbarFigure>{figure}</ToolbarFigure> : null}
        </TableToolbar>
      ) : null}
      <TableToolbar>
        <View style={{ width: admin.filterWidth }}>{field}</View>
        {picks.map((p) => (
          <View key={p.label} style={{ width: admin.selectWidth }}>
            {choice(p)}
          </View>
        ))}
        {active || search.value ? (
          <Button size="sm" variant="ghost" icon="close" onPress={clear}>
            {t('clear')}
          </Button>
        ) : null}
        <View
          style={{
            marginStart: 'auto',
            flexDirection: 'row',
            alignItems: 'center',
            gap: sp['1'],
          }}
        >
          {sorting}
        </View>
      </TableToolbar>
    </>
  )
}

/** A choice in the sheet, under its name. */
function Named({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ gap: sp['1'] + sp['0.5'] }}>
      <Text variant="caption" color="text-2" aria-hidden>
        {label}
      </Text>
      {children}
    </View>
  )
}

/** A stacked row's height until it's measured. */
const STACK_ROW = 112

/** A phone's list: its rows, under a line that ticks them all and says how many there are. */
export function Stack({
  label,
  head,
  figure,
  children,
  onRange,
}: {
  label: string
  head?: ReactNode
  figure: string
  children: ReactNode
  /** The first and last rows drawn, whenever they change (Virtual's `onRange`). */
  onRange?: (first: number, last: number) => void
}) {
  // a long list draws only the rows near the screen, as the table does
  const rows = Children.toArray(children).filter(isValidElement)
  const virtual = useScrollSourceOrNull() !== null && rows.length > VIRTUAL_FROM
  useEffect(() => {
    if (!virtual && rows.length > 0) onRange?.(0, rows.length - 1)
  }, [virtual, rows.length, onRange])
  return (
    <>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: sp['3'],
          paddingHorizontal: sp['3'] + sp['0.5'],
          paddingVertical: sp['2'],
        }}
      >
        {head}
        <ToolbarFigure>{figure}</ToolbarFigure>
      </View>
      <View role="list" aria-label={label}>
        {virtual ? (
          <Virtual
            count={rows.length}
            estimateSize={() => STACK_ROW}
            getKey={(i) => rows[i]?.key ?? i}
            onRange={onRange}
            render={(i, onLayout) => <View onLayout={onLayout}>{rows[i]}</View>}
          />
        ) : (
          rows
        )}
      </View>
    </>
  )
}

/** A row stacked for a phone: its box, then its title with its menu, and its lines under them. */
export function StackRow({
  box,
  title,
  menu,
  selected,
  children,
}: {
  box?: ReactNode
  title: ReactNode
  menu: ReactNode
  selected?: boolean
  children: ReactNode
}) {
  const { colors } = useTheme()
  return (
    <View
      role="listitem"
      style={{
        flexDirection: 'row',
        gap: sp['3'],
        paddingHorizontal: sp['3'] + sp['0.5'],
        paddingVertical: sp['3'],
        borderTopWidth: line.thin,
        borderTopColor: colors.line,
        backgroundColor: selected ? colors['accent-soft'] : undefined,
      }}
    >
      {box ? <View style={{ paddingTop: sp['2'] }}>{box}</View> : null}
      <View style={{ flex: 1, minWidth: 0, gap: sp['2'] }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: sp['2'], minWidth: 0 }}>
          <View style={{ flex: 1, minWidth: 0 }}>{title}</View>
          {menu}
        </View>
        {children}
      </View>
    </View>
  )
}

/** A stacked row's line: what it says at its start, and a figure or a button at its end. */
export function StackLine({ children }: { children: ReactNode }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        justifyContent: 'space-between',
        columnGap: sp['3'],
        rowGap: sp['2'],
        minWidth: 0,
      }}
    >
      {children}
    </View>
  )
}

/** The next rows, under a list that can't ask for them as its end is drawn. */
export function More({ onPress, children }: { onPress: () => void; children: string }) {
  return (
    <View style={{ alignItems: 'center', padding: sp['3'] }}>
      <Button onPress={onPress}>{children}</Button>
    </View>
  )
}
