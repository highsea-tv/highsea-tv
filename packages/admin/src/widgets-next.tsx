'use client'

// SPDX-License-Identifier: AGPL-3.0-only
// The dashboard widgets for review: a page only the prototype routes to (`#/admin/widgets-next`),
// never the server. It began as HT-47's drafts; with HT-60 they became the dashboard's own widgets.
// HT-165 adds its round: five new widgets (widgets-drafts.tsx) and four redrawn ones beside the
// current (widgets-redrawn.tsx), each at one size, or one widget at every size it allows; and the
// Data control, which shows them loading, empty or failed. "All widgets" still draws the registry's
// widgets at any size the grid allows, so one that cuts its content off shows; Recently added's
// look and whether Weather has a place are set there as the settings sheet would. The address can
// open it at a state (`?view=new&span=2&rows=3&data=empty&widget=storage`); the controls then
// hold it.

import { useT } from '@highsea-tv/i18n/react'
import {
  MAX_ROWS,
  RECENT_VARIANTS,
  type WidgetKind,
  type WidgetSpan,
  widgetDefinition,
  widgetDefinitions,
} from '@highsea-tv/personalization/widgets'
import { admin } from '@highsea-tv/tokens'
import { Badge, SegmentedControl, Select, Text, tokens, WidgetGrid } from '@highsea-tv/ui/native'
import { type ReactNode, useState } from 'react'
import { View } from 'react-native'
import { useSearchParams } from './navigation.tsx'
import { AdminPage } from './shell.tsx'
import {
  DATA_STATES,
  type DataState,
  DataStateContext,
  type DraftData,
  DraftDataContext,
} from './widget-review.tsx'
import { widgetRenderers } from './widgets.tsx'
import {
  ATTENTION_SIZE,
  DownloadsThisWeek,
  type DraftProps,
  type DraftSize,
  LIBRARY_SIZE,
  LibraryWidget,
  NeedsYou,
  PICK_SIZE,
  PickForTonight,
  WATCHING_SIZE,
  WatchedLately,
  WEEK_SIZE,
} from './widgets-drafts.tsx'
import { drafts as draftMessages } from './widgets-drafts-messages.ts'
import { widgetsNext as messages } from './widgets-next-messages.ts'
import {
  HealthRedrawn,
  IndexersRedrawn,
  StorageRedrawn,
  SubtitlesRedrawn,
} from './widgets-redrawn.tsx'

export type { DraftData } from './widget-review.tsx'

const s = tokens.space
const SPANS = ['1', '2', '3', '4'] as const
const MIN_ROWS = Math.min(...widgetDefinitions.map((d) => d.height[0]))
const ROWS = Array.from({ length: MAX_ROWS - MIN_ROWS + 1 }, (_, i) => String(MIN_ROWS + i))
const PLACES = ['set', 'none'] as const
const VIEWS = ['new', 'redrawn', 'every', 'all'] as const
type View_ = (typeof VIEWS)[number]
/** The place the review page's Weather shows: the mock's (packages/mock/src/admin/dashboard.ts). */
const PLACE = { name: 'Lisbon', detail: 'Lisbon, Portugal', latitude: 38.72, longitude: -9.14 }

type DraftTitle =
  | 'attention.title'
  | 'week.title'
  | 'watching.title'
  | 'library.title'
  | 'pick.title'
type Draft = {
  id: string
  title: DraftTitle
  size: DraftSize
  Render: (p: DraftProps) => ReactNode
}
type RedrawKind = Extract<WidgetKind, 'storage' | 'system-health' | 'indexers' | 'subtitles'>
type Redraw = { kind: RedrawKind; Render: (p: DraftProps) => ReactNode }

/** HT-165's new widgets, strongest first. */
export const NEW_WIDGETS: Draft[] = [
  { id: 'attention', title: 'attention.title', size: ATTENTION_SIZE, Render: NeedsYou },
  { id: 'week', title: 'week.title', size: WEEK_SIZE, Render: DownloadsThisWeek },
  { id: 'watching', title: 'watching.title', size: WATCHING_SIZE, Render: WatchedLately },
  { id: 'library', title: 'library.title', size: LIBRARY_SIZE, Render: LibraryWidget },
  { id: 'pick', title: 'pick.title', size: PICK_SIZE, Render: PickForTonight },
]
/** HT-165's redraws, each beside the widget it would replace. */
export const REDRAWN_WIDGETS: Redraw[] = [
  { kind: 'storage', Render: StorageRedrawn },
  { kind: 'system-health', Render: HealthRedrawn },
  { kind: 'indexers', Render: IndexersRedrawn },
  { kind: 'subtitles', Render: SubtitlesRedrawn },
]
const sizeOf = (kind: WidgetKind): DraftSize => {
  const d = widgetDefinition(kind)
  return { width: [d.width[0], d.width[1]], height: [d.height[0], d.height[1]] }
}

const clamp = (n: number, [min, max]: readonly [number, number]) => Math.min(max, Math.max(min, n))
const pick = <T extends string>(all: readonly T[], value: string | null): T =>
  all.includes(value as T) ? (value as T) : (all[0] as T)

type Size = { span: number; rows: number; editing: boolean }
const frameOf = ({ span, rows, editing }: Size, size: DraftSize) => ({
  span: clamp(span, size.width) as WidgetSpan,
  rows: clamp(rows, size.height),
  editing,
})

function Control({ label, children }: { label: string; children: ReactNode }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: s['2'] }}>
      <Text variant="caption" color="text-2">
        {label}
      </Text>
      {children}
    </View>
  )
}

/** The current widget and its redraw at one size: side by side, or one under the other when wide. */
function Pair({ redraw, size }: { redraw: Redraw; size: Size }) {
  const t = useT(messages)
  const d = widgetDefinition(redraw.kind)
  const Current = widgetRenderers[redraw.kind]
  const frame = frameOf(size, sizeOf(redraw.kind))
  return (
    <View style={{ gap: s['2'] }}>
      <Text variant="label" color="text-3">
        {t(frame.span > 2 ? 'redrawn.stacked' : 'redrawn.beside', {
          widget: t(`redrawn.${redraw.kind}`),
        })}
      </Text>
      <WidgetGrid rows>
        <Current
          settings={d.settings.parse({})}
          frame={frame}
          actions={<Badge dot={false}>{t('redrawn.current')}</Badge>}
        />
        <redraw.Render
          frame={frame}
          actions={
            <Badge tone="accent" dot={false}>
              {t('redrawn.new')}
            </Badge>
          }
        />
      </WidgetGrid>
    </View>
  )
}

/** Every size one widget allows, smallest first, each marked with its size. */
function EverySize({ id }: { id: string }) {
  const draft = NEW_WIDGETS.find((x) => x.id === id)
  const redraw = REDRAWN_WIDGETS.find((x) => x.kind === id)
  const size = draft?.size ?? (redraw ? sizeOf(redraw.kind) : ATTENTION_SIZE)
  const Render = draft?.Render ?? redraw?.Render ?? NeedsYou
  const sizes: { span: number; rows: number }[] = []
  for (let span = size.width[0]; span <= size.width[1]; span++)
    for (let rows = size.height[0]; rows <= size.height[1]; rows++) sizes.push({ span, rows })
  return (
    <WidgetGrid rows>
      {sizes.map(({ span, rows }) => (
        <Render
          key={`${span}x${rows}`}
          frame={{ span: span as WidgetSpan, rows, editing: false }}
          actions={<Badge dot={false}>{`${span} × ${rows}`}</Badge>}
        />
      ))}
    </WidgetGrid>
  )
}

export function WidgetsNext({ data }: { data: DraftData }) {
  const t = useT(messages)
  const td = useT(draftMessages)
  const query = useSearchParams()
  const [view, setView] = useState<View_>(() => pick(VIEWS, query.get('view')))
  const [span, setSpan] = useState(() => clamp(Number(query.get('span') ?? 2), [1, 4]))
  const [rows, setRows] = useState(() =>
    clamp(Number(query.get('rows') ?? 3), [MIN_ROWS, MAX_ROWS]),
  )
  const [editing, setEditing] = useState(() => query.get('editing') === '1')
  const [state, setState] = useState<DataState>(() => pick(DATA_STATES, query.get('data')))
  const everyOptions = [
    ...NEW_WIDGETS.map((x) => ({ value: x.id, label: td(x.title) })),
    ...REDRAWN_WIDGETS.map((x) => ({
      value: x.kind,
      label: t('every.redrawn', { widget: t(`redrawn.${x.kind}`) }),
    })),
  ]
  const [widget, setWidget] = useState(() =>
    pick(
      everyOptions.map((o) => o.value),
      query.get('widget'),
    ),
  )
  // Featured first: the owner's pick of 2026-11-17
  const [variant, setVariant] = useState(() =>
    pick(RECENT_VARIANTS, query.get('variant') ?? 'featured'),
  )
  const [place, setPlace] = useState(() => pick(PLACES, query.get('place')))
  const settings: Record<string, Record<string, unknown>> = {
    'recently-added': { variant },
    weather: { place: place === 'set' ? PLACE : null },
  }
  const size = { span, rows, editing }
  const row = { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: s['4'] } as const
  const sized = view !== 'every'
  return (
    <AdminPage title={t('title')} description={t('description')}>
      <DraftDataContext.Provider value={data}>
        <DataStateContext.Provider value={view === 'all' ? 'live' : state}>
          <View style={{ gap: s['4'] }}>
            <View style={row}>
              <SegmentedControl
                aria-label={t('view.label')}
                size="sm"
                value={view}
                onValueChange={(v) => setView(pick(VIEWS, v))}
                options={VIEWS.map((v) => ({ value: v, label: t(`view.${v}`) }))}
              />
              {view !== 'all' ? (
                <Control label={t('data.label')}>
                  <SegmentedControl
                    aria-label={t('data.label')}
                    size="sm"
                    value={state}
                    onValueChange={(v) => setState(pick(DATA_STATES, v))}
                    options={DATA_STATES.map((v) => ({ value: v, label: t(`data.${v}`) }))}
                  />
                </Control>
              ) : null}
            </View>
            <View style={row}>
              {sized ? (
                <>
                  <Control label={t('sizes.width')}>
                    <SegmentedControl
                      aria-label={t('sizes.width')}
                      size="sm"
                      value={String(span)}
                      onValueChange={(v) => setSpan(Number(v))}
                      options={SPANS.map((v) => ({ value: v, label: v }))}
                    />
                  </Control>
                  <Control label={t('sizes.height')}>
                    <SegmentedControl
                      aria-label={t('sizes.height')}
                      size="sm"
                      value={String(rows)}
                      onValueChange={(v) => setRows(Number(v))}
                      options={ROWS.map((v) => ({ value: v, label: v }))}
                    />
                  </Control>
                  <SegmentedControl
                    aria-label={t('sizes.mode')}
                    size="sm"
                    value={editing ? '1' : '0'}
                    onValueChange={(v) => setEditing(v === '1')}
                    options={[
                      { value: '0', label: t('sizes.viewing') },
                      { value: '1', label: t('sizes.customizing') },
                    ]}
                  />
                </>
              ) : (
                <Control label={t('every.label')}>
                  <View style={{ minWidth: admin.widgets.metaMax + s['16'] }}>
                    <Select
                      aria-label={t('every.label')}
                      size="sm"
                      value={widget}
                      onValueChange={setWidget}
                      options={everyOptions}
                    />
                  </View>
                </Control>
              )}
              {view === 'all' ? (
                <>
                  <Control label={t('variant.label')}>
                    <SegmentedControl
                      aria-label={t('variant.label')}
                      size="sm"
                      value={variant}
                      onValueChange={(v) => setVariant(pick(RECENT_VARIANTS, v))}
                      options={RECENT_VARIANTS.map((v) => ({ value: v, label: t(`variant.${v}`) }))}
                    />
                  </Control>
                  <Control label={t('place.label')}>
                    <SegmentedControl
                      aria-label={t('place.label')}
                      size="sm"
                      value={place}
                      onValueChange={(v) => setPlace(pick(PLACES, v))}
                      options={PLACES.map((v) => ({ value: v, label: t(`place.${v}`) }))}
                    />
                  </Control>
                </>
              ) : null}
            </View>
            <Text variant="caption" color="text-2">
              {t(`note.${view}`)}
            </Text>
            {view === 'new' ? (
              <WidgetGrid rows>
                {NEW_WIDGETS.map((x) => (
                  <x.Render key={x.id} frame={frameOf(size, x.size)} />
                ))}
              </WidgetGrid>
            ) : view === 'redrawn' ? (
              <View style={{ gap: s['6'] }}>
                {REDRAWN_WIDGETS.map((x) => (
                  <Pair key={x.kind} redraw={x} size={size} />
                ))}
              </View>
            ) : view === 'every' ? (
              <EverySize id={widget} />
            ) : (
              <WidgetGrid rows>
                {widgetDefinitions.map((d) => {
                  const Render = widgetRenderers[d.kind]
                  return (
                    <Render
                      key={d.kind}
                      settings={d.settings.parse(settings[d.kind] ?? {})}
                      frame={frameOf(size, sizeOf(d.kind))}
                    />
                  )
                })}
              </WidgetGrid>
            )}
          </View>
        </DataStateContext.Provider>
      </DraftDataContext.Provider>
    </AdminPage>
  )
}
