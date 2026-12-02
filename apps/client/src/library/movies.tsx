// SPDX-License-Identifier: AGPL-3.0-only
// C3 Movies (client-library.md): every film on this server as a poster grid, with Show (all or
// unwatched), a genre and a sort, from @highsea-tv/client/library. Sorted by title, the A–Z index
// stands beside the grid (@highsea-tv/ui's LetterIndex, a form per form factor). One composition
// per form factor, as the prototypes lay each out differently:
// - touch (the prototype's mobile/library.tsx and letter-index.tsx), the body of the phone's
//   Library under its title and its Movies and Collections (./library.tsx), which reads the
//   library and hands it here: the count, one Sort and filter button opening a sheet (Show, Sort
//   by, Genre, Reset), three posters a row, and the index in a 24-wide column at the screen's
//   edge, from the grid's top, staying 16 under the top as the page scrolls;
// - a pointer (web/library.tsx): the title and count with Show, Genre and Sort as selects, and the
//   index in a column of its own at the left, which stays under the top bar as the page scrolls,
//   opening and closing with spring.quick; at a compact width there's no index;
// - the TV (tv/library.tsx): the title with the sorts, Unwatched and the genre as chips on its
//   right, six posters a row (seven before HT-115), and the rail at the safe area's left. Focus starts on the first
//   title; after that, picking a sort or a view keeps focus on the choice (the owner, 2026-10-31).
// An empty library says so; choices that match nothing say why, and with a pointer and on the TV
// offer Show everything. The grids draw only the rows near the screen (./parts.tsx), so a letter
// jumps to its first title's row, not to a measured place.
//
// Shows is laid out as Movies is (the prototype's web/shows.tsx: "so the two read as one
// library"), so each composition takes a GridKind: what it lists, how it's arranged and lettered,
// its words and its poster. MOVIES is here; ./shows.tsx has SHOWS_GRID.
import type { ClientItem } from '@highsea-tv/api-contract'
import { useLibrary } from '@highsea-tv/client/data'
import {
  ALL,
  arrange,
  createLibraryText,
  genresOf,
  LETTERS,
  letterOf,
  type Show,
  type Sort,
} from '@highsea-tv/client/library'
import { useLocale, useT } from '@highsea-tv/i18n/react'
import { useFormat } from '@highsea-tv/native/format'
import type { Query } from '@highsea-tv/sdk/react'
import { springs, springToCss } from '@highsea-tv/tokens'
import {
  Button,
  Chip,
  EmptyState,
  LetterIndex,
  Menu,
  type MenuOption,
  RAIL_WIDTH,
  Select,
  Sheet,
  Skeleton,
  Text,
  tokens,
  useControl,
  useFormFactor,
  useMotionReduced,
  usePageGutter,
  usePageMeasure,
  useTheme,
} from '@highsea-tv/ui'
import {
  alpha,
  focusOn,
  Kept,
  TV_GRID_COLUMNS,
  TV_HEAD_HEIGHT,
  TvGrid,
  TvMessage,
  TvPage,
  type ViewHandle,
} from '@highsea-tv/ui/tv'
import {
  type ReactElement,
  type ReactNode,
  type Ref,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Animated,
  Modal,
  type RefreshControlProps,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useBack } from '../back.tsx'
import { ROW_KEEP } from '../keep.ts'
import { HeadGoal, SectionLabel, useChromeOverlay, useHeadDown } from '../kit.tsx'
import { libraryScreenMessages as messages } from './messages.ts'
import {
  type GridHandle,
  LibraryGridList,
  LibraryLoading,
  LibraryPoster,
  LibraryTitle,
  LibraryTvWords,
  useSpringTo,
} from './parts.tsx'
import { TV_LIBRARY } from './sizes.ts'

const { space } = tokens
const tv = tokens.tv

/** The library as useLibrary answers it, read once by the page and handed to its parts. */
export type LibraryQuery = ReturnType<typeof useLibrary>

/** The sorts and Show in this locale, as every app words them. */
function useLibraryText() {
  const locale = useLocale()
  return useMemo(() => createLibraryText(locale), [locale])
}

/** What a grid's parts hand its poster: its width on the TV, focus, and the letter's first. */
export type PosterSlot = {
  width?: number
  ref?: Ref<ViewHandle>
  preferred?: boolean
  onFocus?: () => void
}

/** The words a kind's grid says that Movies' and Shows' word differently: its keys in the messages. */
type KindWords = {
  failed: 'failed' | 'showsFailed'
  shown: 'shown' | 'showsShown'
  showCount: 'showCount' | 'showsShowCount'
  emptyTitle: 'emptyTitle' | 'showsEmptyTitle'
  emptyBody: 'emptyBody' | 'showsEmptyBody'
  noMatchTitle: 'noMatchTitle' | 'showsNoMatchTitle'
  noMatchUnwatched: 'noMatchUnwatched' | 'showsNoMatchUnwatched'
  noUnwatched: 'noUnwatched' | 'showsNoUnwatched'
  watchedAllIn: 'watchedAllIn' | 'showsWatchedAllIn'
}

/**
 * One kind of library grid. Its hooks are called where the composition calls them, so a kind is
 * a module's constant, never made while rendering.
 */
export type GridKind<T extends { id: number }> = {
  /** Its name in the screen's messages: the page's title and the grid's label. */
  name: 'movies' | 'shows'
  /** The library's icon when it's empty. */
  icon: 'library' | 'series'
  useItems: () => Query<T[]>
  arrange: (items: T[], genre: string, sort: Sort, unwatched: boolean) => T[]
  genresOf: (items: T[]) => string[]
  /** The title its A–Z letter comes from. */
  titleOf: (item: T) => string
  /** Show's choices, the sorts and the count, in this locale. */
  useWords: () => {
    shows: { value: Show; label: string }[]
    sorts: { value: Sort; label: string }[]
    count: (n: number) => string
  }
  /** Its words in libraryScreenMessages, where they differ from Movies'. */
  words: KindWords
  poster: (item: T, slot: PosterSlot) => ReactElement
}

const MOVIE_WORDS = {
  failed: 'failed',
  shown: 'shown',
  showCount: 'showCount',
  emptyTitle: 'emptyTitle',
  emptyBody: 'emptyBody',
  noMatchTitle: 'noMatchTitle',
  noMatchUnwatched: 'noMatchUnwatched',
  noUnwatched: 'noUnwatched',
  watchedAllIn: 'watchedAllIn',
} as const satisfies KindWords

/** Movies: every film on this server. */
export const MOVIES: GridKind<ClientItem> = {
  name: 'movies',
  icon: 'library',
  useItems: useLibrary,
  arrange,
  genresOf,
  titleOf: (m) => m.title,
  useWords: () => {
    const text = useLibraryText()
    const f = useFormat()
    return { shows: text.shows, sorts: text.sorts, count: f.movies }
  },
  words: MOVIE_WORDS,
  poster: (item, slot) => <LibraryPoster item={item} {...slot} />,
}

/** The choices in force and what they leave, the same at every form factor. */
function useChoices<T extends { id: number }>(kind: GridKind<T>, library: Query<T[]>) {
  const [genre, setGenre] = useState(ALL)
  const [sort, setSort] = useState<Sort>('title')
  const [show, setShow] = useState<Show>('all')
  const all = library.data ?? []
  const shown = useMemo(
    () => kind.arrange(library.data ?? [], genre, sort, show === 'unwatched'),
    [kind, library.data, genre, sort, show],
  )
  const titled = sort === 'title' && library.status === 'success' && shown.length > 0
  // each letter's first title in a list sorted by title, by its place
  const firsts = useMemo(() => {
    const out = new Map<string, number>()
    if (sort === 'title')
      shown.forEach((m, i) => {
        const l = letterOf(kind.titleOf(m))
        if (!out.has(l)) out.set(l, i)
      })
    return out
  }, [kind, shown, sort])
  const present = useMemo(() => new Set(firsts.keys()), [firsts])
  return {
    kind,
    library,
    all,
    shown,
    titled,
    present,
    firsts,
    genre,
    setGenre,
    sort,
    setSort,
    show,
    setShow,
    everything: () => {
      setGenre(ALL)
      setShow('all')
    },
  }
}

type Choices<T extends { id: number }> = ReturnType<typeof useChoices<T>>

/** Why the choices match nothing: the phone's and a pointer's words. */
const noMatchOf = (words: KindWords, show: Show) =>
  show === 'unwatched' ? words.noMatchUnwatched : 'noMatch'

/** The grid's place when there's nothing to draw in it: loading, an error, none, or no match. */
function GridState<T extends { id: number }>({
  c,
  everything,
}: {
  c: Choices<T>
  everything?: boolean
}) {
  const t = useT(messages)
  const { library, kind } = c
  const w = kind.words
  if (library.status === 'loading') return <LibraryLoading />
  if (library.status === 'error')
    return (
      <EmptyState
        tone="error"
        icon="alert"
        title={t(w.failed)}
        action={<Button onPress={library.refetch}>{t('tryAgain')}</Button>}
      >
        {library.error.message}
      </EmptyState>
    )
  if (c.all.length === 0)
    return (
      <EmptyState icon={kind.icon} title={t(w.emptyTitle)}>
        {t(w.emptyBody)}
      </EmptyState>
    )
  return everything ? (
    <EmptyState
      icon="filter"
      title={t('nothingTitle')}
      action={<Button onPress={c.everything}>{t('showEverything')}</Button>}
    >
      {t(noMatchOf(w, c.show))}
    </EmptyState>
  ) : (
    <EmptyState icon="filter" title={t(w.noMatchTitle)}>
      {t(noMatchOf(w, c.show))}
    </EmptyState>
  )
}

/** The scroller's offset as an animated value, so what follows it never re-renders the page. */
export function useScrolled() {
  const [y] = useState(() => new Animated.Value(0))
  const onScroll = useMemo(
    () => Animated.event([{ nativeEvent: { contentOffset: { y } } }], { useNativeDriver: false }),
    [y],
  )
  return { y, onScroll }
}

/** Where a column that starts at `from` in the scroller stands, staying at `stuck` once there. */
export const stickyTop = (y: Animated.Value, from: number, stuck: number) =>
  from > stuck
    ? y.interpolate({
        inputRange: [0, from - stuck],
        outputRange: [from, stuck],
        extrapolate: 'clamp',
      })
    : stuck

// ---------------------------------------------------------------- touch

export function TouchMovies(props: {
  library: LibraryQuery
  header: ReactElement
  refreshControl: ReactElement<RefreshControlProps>
}) {
  return <TouchGrid kind={MOVIES} {...props} />
}

/** A kind's grid as the phone's Library view draws it, under the Library's title and views. */
export function TouchGrid<T extends { id: number }>({
  kind,
  library,
  header,
  refreshControl,
}: {
  kind: GridKind<T>
  library: Query<T[]>
  /** The Library's title and its views, above the count. */
  header: ReactElement
  refreshControl: ReactElement<RefreshControlProps>
}) {
  const t = useT(messages)
  const text = kind.useWords()
  const gutter = usePageGutter()
  const insets = useSafeAreaInsets()
  const c = useChoices(kind, library)
  const { all, shown } = c
  const [open, setOpen] = useState(false)
  const filtered = c.genre !== ALL || c.sort !== 'title' || c.show !== 'all'
  const grid = useRef<GridHandle>(null)
  const scrolled = useScrolled()
  // where the grid starts in the scroller, once its header is laid out
  const [gridTop, setGridTop] = useState(0)
  // the letters stay 16 under the top as the page scrolls (`sticky top-4`), and a letter's first
  // title lands on the same line (`scroll-mt-4`)
  const stuck = insets.top + space['4']

  return (
    <View style={{ flex: 1 }}>
      <LibraryGridList
        ref={grid}
        items={c.library.status === 'success' ? shown : []}
        keyOf={(m) => String(m.id)}
        label={t(kind.name)}
        widthClass="compact"
        inset={gutter}
        insetEnd={c.titled ? space['2'] : 0}
        bottom={space['8']}
        refreshControl={refreshControl}
        onScroll={scrolled.onScroll}
        onGridTop={setGridTop}
        header={
          <View style={{ gap: space['4'], paddingBottom: space['4'] }}>
            {header}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space['2'] }}>
              <View style={{ flex: 1 }}>
                {library.status === 'success' ? (
                  <Text numeric variant="caption" color="text-3">
                    {t(kind.words.shown, { shown: shown.length, total: all.length })}
                  </Text>
                ) : library.status === 'loading' ? (
                  <Skeleton height={space['3']} width={space['16'] + space['8']} />
                ) : null}
              </View>
              <Button size="sm" icon="filter" hasPopup="dialog" onPress={() => setOpen(true)}>
                {filtered ? t('sorted') : t('sortFilter')}
              </Button>
            </View>
          </View>
        }
        empty={<GridState c={c} />}
        render={(m) => kind.poster(m, {})}
      />
      {c.titled ? (
        <Animated.View
          style={{
            position: 'absolute',
            // the column's end at the screen's edge: the gutter's 16 less the prototype's -end-4
            end: Math.max(0, gutter - space['4']),
            width: space['6'],
            alignItems: 'center',
            top: stickyTop(scrolled.y, gridTop, stuck),
            // drawn once it knows where the grid starts
            opacity: gridTop ? 1 : 0,
          }}
        >
          <LetterIndex
            letters={LETTERS}
            present={c.present}
            label={t('letters')}
            onLetter={(l) =>
              grid.current?.toItem(c.firsts.get(l) ?? 0, { animated: false, offset: stuck })
            }
          />
        </Animated.View>
      ) : null}
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title={t('sortFilter')}
        // Reset and Show pinned under the choices (mobile/library.tsx's sheet footer)
        footer={
          <>
            <Button
              variant="ghost"
              onPress={() => {
                c.everything()
                c.setSort('title')
              }}
            >
              {t('reset')}
            </Button>
            <Button variant="primary" onPress={() => setOpen(false)}>
              {t(kind.words.showCount, { count: shown.length })}
            </Button>
          </>
        }
      >
        <View style={{ gap: space['5'] }}>
          <ChipGroup label={t('show')}>
            {text.shows.map((x) => (
              <Chip key={x.value} selected={c.show === x.value} onPress={() => c.setShow(x.value)}>
                {x.label}
              </Chip>
            ))}
          </ChipGroup>
          <ChipGroup label={t('sortBy')}>
            {text.sorts.map((s) => (
              <Chip key={s.value} selected={c.sort === s.value} onPress={() => c.setSort(s.value)}>
                {s.label}
              </Chip>
            ))}
          </ChipGroup>
          <ChipGroup label={t('genre')}>
            {[ALL, ...kind.genresOf(all)].map((g) => (
              <Chip key={g} selected={c.genre === g} onPress={() => c.setGenre(g)}>
                {g === ALL ? t('all') : g}
              </Chip>
            ))}
          </ChipGroup>
        </View>
      </Sheet>
    </View>
  )
}

/** One of the sheet's choices: its name, then its chips, as a labelled group. */
function ChipGroup({ label, children }: { label: string; children: ReactNode }) {
  const m = useControl()
  return (
    <View role="group" accessibilityLabel={label} style={{ gap: space['2'] }}>
      <SectionLabel>{label}</SectionLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: m.gap }}>{children}</View>
    </View>
  )
}

// ---------------------------------------------------------------- a pointer

export const PointerMovies = () => <PointerGrid kind={MOVIES} />

/** A kind's library page with a pointer: the web's and the desktop app's. */
export function PointerGrid<T extends { id: number }>({ kind }: { kind: GridKind<T> }) {
  const measure = usePageMeasure()
  const t = useT(messages)
  const text = kind.useWords()
  const theme = useTheme()
  const gutter = usePageGutter()
  const reduced = useMotionReduced()
  const { widthClass } = useFormFactor()
  const c = useChoices(kind, kind.useItems())
  const { library, all, shown } = c
  const grid = useRef<GridHandle>(null)
  const scrolled = useScrolled()
  // the page's width and its top on the screen, where the grid starts in the scroller, and the
  // index's width
  const [frame, setFrame] = useState({ width: 0, top: 0 })
  const box = useRef<ViewHandle>(null)
  const [gridTop, setGridTop] = useState(0)
  const [indexWidth, setIndexWidth] = useState(0)
  // each letter's first poster, which a jump focuses, and the letter a jump is still waiting on:
  // a far letter's row is drawn only once the jump has scrolled to it, so its poster is focused as
  // it mounts
  const firsts = useRef(new Map<string, ViewHandle | null>())
  const pending = useRef<string | null>(null)
  // the content is centred at the web's greatest width; the index sits on its gutter, beside the
  // grid until the page scrolls it up to the line under the top bar, where it stays. While the
  // library loads it's there with every letter dimmed; a compact width has none (the prototype's
  // `medium:block`)
  const inset = Math.max(0, (frame.width - (measure ?? frame.width)) / 2) + gutter
  const stuck = space['6']
  const indexed =
    widthClass !== 'compact' && c.sort === 'title' && (library.status === 'loading' || c.titled)
  const lead = useSpringTo(indexed ? indexWidth + space['4'] : 0)
  const shownIndex = useSpringTo(indexed ? 1 : 0)
  const jump = (l: string) => {
    const there = firsts.current.get(l)
    pending.current = there ? null : l
    // focus first, so the browser's own scroll to it doesn't cut the jump's short
    there?.focus?.()
    grid.current?.toItem(c.firsts.get(l) ?? 0, { animated: !reduced, offset: stuck })
  }
  const firstOf = (l: string) => (node: ViewHandle | null) => {
    firsts.current.set(l, node)
    if (node && pending.current === l) {
      pending.current = null
      node.focus?.()
    }
  }

  return (
    <View
      ref={box}
      style={{ flex: 1, backgroundColor: theme.colors.bg }}
      onLayout={(e) => {
        const width = e.nativeEvent.layout.width
        box.current?.measureInWindow((_x, top) => setFrame({ width, top }))
      }}
    >
      <LibraryGridList
        ref={grid}
        items={library.status === 'success' ? shown : []}
        keyOf={(m) => String(m.id)}
        label={t(kind.name)}
        inset={inset}
        lead={{ room: indexed ? indexWidth + space['4'] : 0, width: lead }}
        bottom={space['16']}
        onScroll={scrolled.onScroll}
        onGridTop={setGridTop}
        header={
          <View
            style={{
              flexDirection: 'row',
              flexWrap: 'wrap',
              alignItems: 'flex-end',
              gap: space['3'],
              paddingTop: space['6'],
              paddingBottom: space['6'],
            }}
          >
            <View style={{ gap: space['1'] }}>
              <Text variant="heading" accessibilityRole="header" aria-level={1}>
                {t(kind.name)}
              </Text>
              {library.status === 'success' ? (
                <Text numeric variant="caption" color="text-3">
                  {text.count(all.length)}
                </Text>
              ) : null}
            </View>
            <View
              testID="movie-filters"
              style={{
                marginStart: 'auto',
                flexDirection: 'row',
                flexWrap: 'wrap',
                gap: space['2'],
                // react-native-web's View doesn't shrink (its View's own flexShrink 0, where CSS's
                // flex items do), so on a line of its own the row kept its one-line width and ran
                // past the edge: shrunk to the line, its selects wrap, as the prototype's
                // `ms-auto flex flex-wrap` does
                flexShrink: 1,
              }}
            >
              <View style={{ width: space['16'] * 2 + space['8'] }}>
                <Select
                  aria-label={t('show')}
                  value={c.show}
                  onValueChange={c.setShow}
                  options={text.shows}
                />
              </View>
              <View style={{ width: space['16'] * 2 + space['12'] }}>
                <Select
                  aria-label={t('genre')}
                  value={c.genre}
                  onValueChange={c.setGenre}
                  options={[
                    { value: ALL, label: t('allGenres') },
                    ...kind.genresOf(all).map((g) => ({ value: g, label: g })),
                  ]}
                />
              </View>
              <View style={{ width: space['16'] * 2 + space['12'] }}>
                <Select
                  aria-label={t('sort')}
                  value={c.sort}
                  onValueChange={c.setSort}
                  options={text.sorts}
                />
              </View>
            </View>
          </View>
        }
        empty={<GridState c={c} everything />}
        render={(m, i) => {
          const l = letterOf(kind.titleOf(m))
          return kind.poster(m, {
            ref: c.titled && c.firsts.get(l) === i ? firstOf(l) : undefined,
          })
        }}
      />
      {indexed ? (
        <Animated.View
          onLayout={(e) => setIndexWidth(e.nativeEvent.layout.width)}
          style={{
            position: 'absolute',
            start: inset,
            top: stickyTop(scrolled.y, gridTop, stuck),
            opacity: gridTop ? shownIndex : 0,
          }}
        >
          <LetterIndex
            letters={LETTERS}
            present={library.status === 'success' ? c.present : new Set<string>()}
            label={t('letters')}
            top={frame.top + stuck}
            onLetter={jump}
          />
        </Animated.View>
      ) : null}
    </View>
  )
}

// ---------------------------------------------------------------- the TV

/** The TV's sorts: the prototype's three, without the phone's and the web's Highest rated. */
const TV_SORTS = ['title', 'added', 'year'] as const satisfies Sort[]

/** How long the page's lift takes to settle, after which the first row is where it'll stay. */
const LIFT_MS = springToCss(springs.base).duration

export const TvMovies = () => <TvLibraryGrid kind={MOVIES} />

/** A kind's library page on the TV. */
export function TvLibraryGrid<T extends { id: number }>({ kind }: { kind: GridKind<T> }) {
  const t = useT(messages)
  const theme = useTheme()
  const u = theme.u
  const m = useControl()
  const { width } = useWindowDimensions()
  const c = useChoices(kind, kind.useItems())
  const w = kind.words
  const { library, all, shown } = c
  const goal = useContext(HeadGoal)
  // focus starts on the grid once; Show everything starts it there again
  const [arrived, setArrived] = useState(false)
  const firsts = useRef(new Map<string, ViewHandle | null>())
  const [at, setAt] = useState('')
  const [railTop, setRailTop] = useState(0)
  const gridBox = useRef<ViewHandle>(null)
  const none = library.status === 'success' && all.length === 0
  const room = c.titled ? RAIL_WIDTH + tv.poster.gap : 0
  const lead = useSpringTo(room * u)
  // a page with no stops of its own focuses the head (kit's HeadGoal)
  useEffect(() => {
    if (none) focusOn(goal)
  }, [none, goal])
  // the rail starts level with the first row where focus in it leaves it: arriving lifts the grid
  // (TvPage's keep), so it's measured on the screen again once the lift has settled
  const measure = () =>
    gridBox.current?.measureInWindow((_x, y) => setRailTop((was) => (was === y ? was : y)))
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => clearTimeout(settle.current ?? undefined), [])
  // the head lies over the page and scrolls away with it, as the prototype's; Down from it lands
  // on the sorts (the prototype's down="sort")
  const chrome = useChromeOverlay()
  const [down, setDown] = useState<ViewHandle | null>(null)
  const downRef = useCallback((v: ViewHandle | null) => setDown(v), [])
  useHeadDown(down)

  if (library.status === 'error')
    return (
      <TvMessage
        title={t(w.failed)}
        actions={
          <Button variant="primary" hasTVPreferredFocus onPress={library.refetch}>
            {t('tryAgain')}
          </Button>
        }
      >
        {library.error.message}
      </TvMessage>
    )
  const span = width / u - 2 * tv.safe.x - room

  return (
    <View style={{ flex: 1, backgroundColor: theme.colors.bg }}>
      <TvPage
        keep={ROW_KEEP}
        onScroll={chrome.onScroll}
        scrollEventThrottle={chrome.scrollEventThrottle}
      >
        <View
          style={{
            paddingHorizontal: tv.safe.x * u,
            // clear of the head laid over the page
            paddingTop: (TV_HEAD_HEIGHT + TV_LIBRARY.pageGap) * u,
            paddingBottom: tv.safe.y * u,
            gap: TV_LIBRARY.pageGap * u,
          }}
        >
          <Kept
            style={{ flexDirection: 'row', alignItems: 'flex-end', gap: TV_LIBRARY.headGap * u }}
          >
            <LibraryTitle>{t(kind.name)}</LibraryTitle>
            {/* nothing to sort or filter in an empty library */}
            {none ? null : (
              <View
                style={{
                  marginStart: 'auto',
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: m.gap,
                }}
              >
                {TV_SORTS.map((s, i) => (
                  <Chip
                    key={s}
                    ref={i === 0 ? downRef : undefined}
                    selected={c.sort === s}
                    onPress={() => c.setSort(s)}
                  >
                    {t(`tvSort.${s}`)}
                  </Chip>
                ))}
                <View
                  style={{
                    width: StyleSheet.hairlineWidth,
                    alignSelf: 'stretch',
                    marginHorizontal: m.inset,
                    backgroundColor: alpha(theme.colors.text, 0.2),
                  }}
                />
                <Chip
                  selected={c.show === 'unwatched'}
                  onPress={() => c.setShow((x) => (x === 'unwatched' ? 'all' : 'unwatched'))}
                >
                  {t('unwatched')}
                </Chip>
                <GenreChoice genres={kind.genresOf(all)} value={c.genre} onPick={c.setGenre} />
              </View>
            )}
          </Kept>
          {library.status === 'loading' ? (
            <LibraryLoading tv={2 * TV_COLUMNS} />
          ) : none ? (
            <LibraryTvWords title={t(w.emptyTitle)}>{t(w.emptyBody)}</LibraryTvWords>
          ) : shown.length === 0 ? (
            <LibraryTvWords
              title={t('nothingTitle')}
              action={
                <Button
                  variant="overlay"
                  onPress={() => {
                    c.everything()
                    setArrived(false)
                  }}
                >
                  {t('showEverything')}
                </Button>
              }
            >
              {c.genre === ALL
                ? t(w.noUnwatched)
                : c.show === 'unwatched'
                  ? t(w.watchedAllIn, { genre: c.genre })
                  : t('nothingIn', { genre: c.genre })}
            </LibraryTvWords>
          ) : (
            <Animated.View
              // the rail is drawn over the screen, so the grid's top is measured on the screen,
              // not in its parent (onLayout's y); the room for it opens and closes with
              // spring.quick as A–Z is picked and left
              ref={gridBox}
              onLayout={measure}
              style={{ paddingStart: lead }}
            >
              <TvGrid
                items={shown}
                columns={TV_COLUMNS}
                span={span}
                keyOf={(x) => x.id}
                render={(x, place) => {
                  const l = letterOf(kind.titleOf(x))
                  const first = c.titled && c.firsts.get(l) === place.index
                  return kind.poster(x, {
                    width: place.width,
                    ref: first
                      ? (node) => {
                          firsts.current.set(l, node)
                        }
                      : undefined,
                    preferred: !arrived && place.index === 0,
                    onFocus: () => {
                      setArrived(true)
                      setAt(l)
                      if (place.index < TV_COLUMNS) {
                        clearTimeout(settle.current ?? undefined)
                        settle.current = setTimeout(measure, LIFT_MS)
                      }
                    },
                  })
                }}
              />
            </Animated.View>
          )}
        </View>
      </TvPage>
      {c.titled && railTop ? (
        <LetterIndex
          letters={LETTERS}
          present={c.present}
          at={at}
          top={railTop}
          label={t('letters')}
          onLetter={(l) => focusOn(firsts.current.get(l))}
        />
      ) : null}
    </View>
  )
}

/** TvGrid's posters a row, so the first row's are known by their place. */
const TV_COLUMNS = TV_GRID_COLUMNS

/**
 * The genre, the last of the choices, as the web and phone have it: OK opens the genres over the
 * page in three columns, the one in force focused; choosing one closes them and focus stays on this
 * choice, as it does on the sorts (the owner, 2026-10-31).
 */
function GenreChoice({
  genres,
  value,
  onPick,
}: {
  genres: string[]
  value: string
  onPick: (genre: string) => void
}) {
  const t = useT(messages)
  const [open, setOpen] = useState(false)
  const chip = useRef<ViewHandle>(null)
  const label = value === ALL ? t('allGenres') : value
  // focus goes back to the chip once the genres have gone
  const back = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => clearTimeout(back.current ?? undefined), [])
  const close = () => {
    setOpen(false)
    clearTimeout(back.current ?? undefined)
    back.current = setTimeout(() => focusOn(chip.current), 0)
  }
  return (
    <>
      <Chip
        ref={chip}
        selected={value !== ALL}
        iconEnd="chevron-down"
        hasPopup="menu"
        accessibilityLabel={t('genreIs', { genre: label })}
        onPress={() => setOpen(true)}
      >
        {label}
      </Chip>
      {/* over the whole screen, not inside the row of choices it opens from; Back closes it, as
          a Modal's onRequestClose answers tvOS's Menu key and Android TV's Back
          (https://reactnative.dev/docs/modal#onrequestclose) */}
      <Modal transparent visible={open} animationType="none" onRequestClose={close}>
        {open ? (
          <GenreMenu
            close={close}
            items={[ALL, ...genres].map((g) => ({
              label: g === ALL ? t('allGenres') : g,
              current: g === value,
              onSelect: () => onPick(g),
            }))}
          />
        ) : null}
      </Modal>
    </>
  )
}

/**
 * The genres while they're open: the remote's Back closes them rather than leaving Movies, as the
 * shell's Back would (kit's TvAsk registers its Cancel the same way).
 */
function GenreMenu({ close, items }: { close: () => void; items: MenuOption[] }) {
  const t = useT(messages)
  useBack(() => {
    close()
    return true
  })
  // the library's Menu, which on the TV is TvMenu over the page; choosing an item closes it
  return <Menu open title={t('genre')} columns={3} items={items} onClose={close} />
}
