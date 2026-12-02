// SPDX-License-Identifier: AGPL-3.0-only
// Filters for a grid of titles (HT-150, built for Discover in HT-153): the panel that holds them,
// beside the grid in a wide window and in a sheet in a narrow one; its sections, each folding; a
// range of two numbers (years); a picker of people found by a search (and, with no photos, of a
// network); and the filters in force as a row of chips that each remove one. Drawn from the
// library's own parts (Disclosure, Chip, Input, SearchField, Button) and tokens, so nothing here
// sets a new look.
import { line } from '@highsea-tv/tokens'
import type { ReactNode } from 'react'
import { View } from 'react-native'
import { Badge } from './badge.tsx'
import { Button } from './button.tsx'
import { Chip } from './chip.tsx'
import { ControlPress } from './control.tsx'
import { Disclosure } from './disclosure.tsx'
import { Field, Input, SearchField } from './field.tsx'
import { Image } from './image.tsx'
import { Text } from './text.tsx'
import { tokens, useTheme } from './theme.tsx'

const s = tokens.space

/**
 * The filters' panel: its title with the count in force and Clear all, then its sections between
 * lines. A region named by its title, so a screen reader can go to it.
 */
export function FilterPanel({
  title,
  count,
  countLabel,
  clearLabel,
  onClear,
  hideHeader = false,
  children,
}: {
  title: string
  /** How many filters are in force. */
  count: number
  /** The count in words, for assistive tech ("3 filters on"). */
  countLabel: string
  clearLabel: string
  onClear: () => void
  /** The title is a sheet's already: only Clear all shows above the sections. */
  hideHeader?: boolean
  children: ReactNode
}) {
  const { colors } = useTheme()
  return (
    <View role="region" aria-label={title} style={{ gap: s['2'] }}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: s['2'],
          minHeight: s['10'],
        }}
      >
        {hideHeader ? (
          <View style={{ flex: 1 }} />
        ) : (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: s['2'] }}>
            <Text variant="title" role="heading" aria-level={2}>
              {title}
            </Text>
            {count > 0 ? (
              <View accessibilityLabel={countLabel} accessible>
                <Badge tone="accent" dot={false}>
                  {String(count)}
                </Badge>
              </View>
            ) : null}
          </View>
        )}
        <Button variant="ghost" size="sm" disabled={count === 0} onPress={onClear}>
          {clearLabel}
        </Button>
      </View>
      <View style={{ borderTopWidth: line.thin, borderColor: colors.line }}>{children}</View>
    </View>
  )
}

/** A section of the panel: a row that folds what's under it, with what's chosen beside its title. */
export function FilterSection({
  title,
  detail,
  defaultOpen = true,
  children,
}: {
  title: string
  /** What's chosen, in a few words ("2", "1990–1999"), shown beside the title. */
  detail?: string
  defaultOpen?: boolean
  children: ReactNode
}) {
  const { colors } = useTheme()
  return (
    <View
      style={{ paddingVertical: s['2'], borderBottomWidth: line.thin, borderColor: colors.line }}
    >
      <Disclosure title={title} detail={detail} defaultOpen={defaultOpen}>
        <View style={{ gap: s['3'], paddingBottom: s['2'] }}>{children}</View>
      </Disclosure>
    </View>
  )
}

/** A group of choices in a section: an optional small heading over chips or checkboxes that wrap. */
export function FilterGroup({
  label,
  children,
  row = true,
}: {
  label?: string
  children: ReactNode
  /** Chips side by side, wrapping; false stacks them (checkboxes). */
  row?: boolean
}) {
  return (
    <View role="group" aria-label={label} style={{ gap: s['2'] }}>
      {label ? (
        <Text variant="caption" color="text-3">
          {label}
        </Text>
      ) : null}
      <View style={row ? { flexDirection: 'row', flexWrap: 'wrap', gap: s['2'] } : { gap: s['1'] }}>
        {children}
      </View>
    </View>
  )
}

/**
 * A range of two whole numbers, from and to, each a field of its own: either can be empty, and a
 * number outside `min` to `max` is kept as typed but read as nothing.
 */
export function RangeField({
  fromLabel,
  toLabel,
  from,
  to,
  onChange,
  fromPlaceholder,
  toPlaceholder,
}: {
  fromLabel: string
  toLabel: string
  /** As typed: '' when empty. */
  from: string
  to: string
  onChange: (from: string, to: string) => void
  fromPlaceholder?: string
  toPlaceholder?: string
}) {
  const digits = (v: string) => v.replace(/\D/g, '').slice(0, 4)
  return (
    <View style={{ flexDirection: 'row', gap: s['3'] }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Field label={fromLabel}>
          <Input
            value={from}
            inputMode="numeric"
            placeholder={fromPlaceholder}
            onChangeText={(v) => onChange(digits(v), to)}
          />
        </Field>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Field label={toLabel}>
          <Input
            value={to}
            inputMode="numeric"
            placeholder={toPlaceholder}
            onChangeText={(v) => onChange(from, digits(v))}
          />
        </Field>
      </View>
    </View>
  )
}

export type PickedPerson = {
  id: string
  name: string
  photo: string | null
  /** What they're known for ("Directing", "Acting"). */
  detail: string
}

/**
 * People found by a search and picked from the list: the field, then the matches as rows to pick,
 * then the people picked as chips that each remove one. The list shows while something's typed.
 * Without photos it picks anything found by name the same way (a network, HT-153): whether a pick
 * replaces the one before is the caller's, in `onPick`.
 */
export function PeoplePicker({
  label,
  placeholder,
  query,
  onQueryChange,
  matches,
  picked,
  onPick,
  onRemove,
  matchesLabel,
  noMatches,
  removeLabel,
  pickLabel,
  photos = true,
  answered = true,
}: {
  label: string
  placeholder?: string
  query: string
  onQueryChange: (q: string) => void
  /** Those that match the query, the picked left out. */
  matches: readonly PickedPerson[]
  picked: readonly PickedPerson[]
  onPick: (p: PickedPerson) => void
  onRemove: (p: PickedPerson) => void
  /** The list's name ("People matching …"). */
  matchesLabel: string
  /** No one matches. */
  noMatches: string
  /** A picked chip's name ("Remove Buster Keaton"). */
  removeLabel: (p: PickedPerson) => string
  /** A match's name ("Pick Buster Keaton, Acting"). */
  pickLabel: (p: PickedPerson) => string
  /** A round photo beside each match; false for what has none (a network). */
  photos?: boolean
  /**
   * The matches answer what's typed. Until then (a search waiting for a pause, or on its way) the
   * list says nothing, so "no one" is said only once the search has said it.
   */
  answered?: boolean
}) {
  const { colors } = useTheme()
  return (
    <View style={{ gap: s['2'] }}>
      <SearchField
        label={label}
        value={query}
        onChangeText={onQueryChange}
        placeholder={placeholder}
        spellCheck={false}
        autoCorrect={false}
      />
      {query.trim() && answered ? (
        <View
          role="list"
          aria-label={matchesLabel}
          style={{
            borderWidth: line.thin,
            borderColor: colors.line,
            borderRadius: tokens.radius.md,
            paddingVertical: s['1'],
          }}
        >
          {matches.length === 0 ? (
            <View style={{ paddingHorizontal: s['3'], paddingVertical: s['2'] }}>
              <Text variant="caption" color="text-3">
                {noMatches}
              </Text>
            </View>
          ) : (
            matches.map((p) => (
              <View role="listitem" key={p.id}>
                <ControlPress
                  onPress={() => onPick(p)}
                  accessibilityLabel={pickLabel(p)}
                  radius={tokens.radius.sm}
                  lift="row"
                  haptic={false}
                  style={{ paddingHorizontal: s['3'], paddingVertical: s['1.5'] }}
                >
                  <PersonLine person={p} photo={photos} />
                </ControlPress>
              </View>
            ))
          )}
        </View>
      ) : null}
      {picked.length > 0 ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: s['2'] }}>
          {picked.map((p) => (
            <Chip
              key={p.id}
              selected
              removable
              accessibilityLabel={removeLabel(p)}
              onPress={() => onRemove(p)}
            >
              {p.name}
            </Chip>
          ))}
        </View>
      ) : null}
    </View>
  )
}

/** A match's row: a round photo, the name, and what they're known for (when there's a word for it). */
function PersonLine({ person: p, photo }: { person: PickedPerson; photo: boolean }) {
  const { colors } = useTheme()
  const size = s['8']
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['3'], flex: 1 }}>
      {!photo ? null : p.photo ? (
        <Image
          source={{ uri: p.photo }}
          aria-hidden
          contentFit="cover"
          style={{ width: size, height: size, borderRadius: tokens.radius.pill }}
        />
      ) : (
        <View
          style={{
            width: size,
            height: size,
            borderRadius: tokens.radius.pill,
            backgroundColor: colors.s2,
          }}
        />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text variant="body" numberOfLines={1}>
          {p.name}
        </Text>
        {p.detail ? (
          <Text variant="caption" color="text-3" numberOfLines={1}>
            {p.detail}
          </Text>
        ) : null}
      </View>
    </View>
  )
}

/**
 * The filters in force, over the grid: each a chip that removes it, then Clear all. Named, so it
 * says why the grid shows what it shows.
 */
export function ActiveFilters({
  label,
  items,
  clearLabel,
  onClear,
}: {
  label: string
  items: readonly { key: string; text: string; removeLabel: string; onRemove: () => void }[]
  clearLabel: string
  onClear: () => void
}) {
  if (items.length === 0) return null
  return (
    <View
      role="group"
      aria-label={label}
      style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: s['2'] }}
    >
      {items.map((x) => (
        <Chip
          key={x.key}
          size="sm"
          removable
          accessibilityRole="button"
          accessibilityLabel={x.removeLabel}
          onPress={x.onRemove}
        >
          {x.text}
        </Chip>
      ))}
      <Button variant="ghost" size="sm" onPress={onClear}>
        {clearLabel}
      </Button>
    </View>
  )
}
