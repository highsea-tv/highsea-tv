'use client'
// SPDX-License-Identifier: AGPL-3.0-only
// A1, the admin shell (admin.md), ported from the prototype: the sidebar (in a regular window, and
// a menu sheet in a compact one, by the form-factor rule: one-client-platform-d.md › D1), the ⌘K
// palette, toasts and the status bar. The sidebar, the page's top row and the status bar are the
// library's native parts, drawn through react-native-web, and since D3 the palette (the library's
// CommandPalette) and the compact menu's sheet are too, so the shell draws nothing of the web
// renderer's. Pages render inside through `AdminPage`. Announcement banners sit above the page (checkpoint 8c). What
// later checkpoints bring is left out until then: the queue's sidebar count, the palette's
// download actions and import toasts.

import type { LibraryMatch } from '@highsea-tv/api-contract'
import { bytes } from '@highsea-tv/core/format'
import { useT } from '@highsea-tv/i18n/react'
import { useAction, useQuery, useQueryCache } from '@highsea-tv/sdk/react'
import { admin } from '@highsea-tv/tokens'
import {
  alpha,
  Button,
  type CommandGroup,
  type CommandItem,
  CommandPalette,
  Lockup,
  NavGroups,
  NavItem,
  PageHeader,
  ScrollSourceProvider,
  SearchTrigger,
  Sheet,
  Sidebar,
  SidebarAccount,
  STATUS_BAR_HEIGHT,
  StatusBar,
  StatusItem,
  TitleBackdrop,
  Toaster,
  toast,
  tokens,
  useCommandPaletteShortcut,
  useFormFactor,
  useRegularWindow,
  useScrollSource,
  useTheme,
} from '@highsea-tv/ui/native'
import {
  type ComponentRef,
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native'
import { AccountSheet } from './account.tsx'
import { useLinksAhead } from './ahead.ts'
import { AnnouncementBanners } from './announcement-banners.tsx'
import { downloads as downloadsMessages } from './downloads-messages.ts'
import { HeroArt } from './hero-art.ts'
import { moviePath } from './media-links.ts'
import { shell as messages } from './messages.ts'
import { albumPath, artistPath } from './music-data.ts'
import { type Page, pageAt, type Role } from './nav.ts'
import { usePathname, useRouter } from './navigation.tsx'
import { usePageGroups } from './serves.tsx'
import { areaGroupsFor } from './settings-areas.ts'
import { settings as settingsMessages } from './settings-messages.ts'
import { showPath } from './show-data.ts'
import { system as systemMessages } from './system-messages.ts'
import { useRelative } from './time.ts'
import { useVpnStatus, VPN_SETTINGS, vpnLine } from './vpn-line.ts'

type Shell = {
  role: Role
  openPalette: () => void
  openMenu: () => void
  openAccount: () => void
  /** Customize mode on the dashboard; the palette can start it from anywhere. */
  customizing: boolean
  setCustomizing: (on: boolean) => void
}

const ShellContext = createContext<Shell | null>(null)

export function useShell(): Shell {
  const shell = useContext(ShellContext)
  if (!shell) throw new Error('useShell needs an AdminShell')
  return shell
}

/** Signs out, then goes to the sign-in page with a fresh load, so nothing of the session stays. */
export function useSignOut() {
  const t = useT(messages)
  const signOut = useAction((c) => c.auth.signOut())
  const cache = useQueryCache()
  return () =>
    signOut.run().then(
      () => {
        // nothing of this person's stays, even before the fresh load lands
        cache?.clear()
        window.location.assign('/login')
      },
      () => toast.error(t('signOut.failed')),
    )
}

// ---------------------------------------------------------------- page frame

export type AdminPageProps = {
  title: string
  description?: ReactNode
  actions?: ReactNode
  children?: ReactNode
  /**
   * A media page's hero (HT-105, the clients' treatment): its words, laid low over `backdrop`, which
   * runs full bleed behind the page's top row and fades into the page. Without a backdrop the words
   * sit on the page as they are.
   */
  hero?: ReactNode
  backdrop?: string | null
}

/** The main area's padding: the page's own, which a hero's art runs out across. */
export function useMainPadding() {
  return useRegularWindow() ? tokens.density.mainPadding : tokens.space['4']
}

/**
 * A page's top row (title, search, actions) with the compact menu button, then its content; a
 * media page's hero around the top row and its words.
 */
export function AdminPage({
  title,
  description,
  actions,
  children,
  hero,
  backdrop,
}: AdminPageProps) {
  const shell = useShell()
  const t = useT(messages)
  const compact = useFormFactor().widthClass === 'compact'
  const header = (
    <PageHeader
      title={title}
      description={description}
      start={
        compact ? (
          <Button
            variant="ghost"
            iconOnly
            icon="menu"
            accessibilityLabel={t('menu')}
            onPress={shell.openMenu}
          />
        ) : null
      }
      search={<SearchTrigger onPress={shell.openPalette} />}
      actions={actions}
    />
  )
  if (hero !== undefined)
    return (
      <>
        <HeroFrame backdrop={backdrop ?? null} header={header}>
          {hero}
        </HeroFrame>
        {children}
      </>
    )
  return (
    <>
      <PageHeader
        title={title}
        description={description}
        start={
          compact ? (
            <Button
              variant="ghost"
              iconOnly
              icon="menu"
              accessibilityLabel={t('menu')}
              onPress={shell.openMenu}
            />
          ) : null
        }
        search={<SearchTrigger onPress={shell.openPalette} />}
        actions={actions}
      />
      {children}
    </>
  )
}

/**
 * A media page's hero (HT-105): the library's TitleBackdrop, the clients' art and fades, from the
 * main area's top edge to edge, behind the top row and the words, which sit low on the left over
 * its faded side. A scrim at the top keeps the row's title and buttons readable over bright art;
 * the art's foot fades into the page, so the tabs below sit on `bg`. The words' block is at least
 * the first screen's share the clients' hero takes, never taller than its 16:9 frame.
 */
function HeroFrame({
  backdrop,
  header,
  children,
}: {
  backdrop: string | null
  header: ReactNode
  children: ReactNode
}) {
  const pad = useMainPadding()
  const regular = useRegularWindow()
  const window = useWindowDimensions()
  const { colors } = useTheme()
  const s = tokens.space
  const minHeight = backdrop
    ? regular
      ? Math.max(HERO.min, Math.min(window.height * HERO.share, (window.width * 9) / 16))
      : HERO.compact
    : undefined
  return (
    <View style={{ minHeight, justifyContent: 'space-between', gap: s['5'] }}>
      {backdrop ? (
        <View
          aria-hidden
          pointerEvents="none"
          style={{ position: 'absolute', top: -pad, left: -pad, right: -pad, bottom: 0 }}
        >
          <TitleBackdrop source={{ uri: backdrop }} />
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundImage: regular
                  ? `linear-gradient(180deg, ${alpha(colors.bg, 0.75)} 0%, ${alpha(colors.bg, 0)} 30%)`
                  : // a narrow window has no faded side for the words: the art shows round the top
                    // row, then darkens under them
                    `linear-gradient(180deg, ${alpha(colors.bg, 0.6)} 0%, ${alpha(colors.bg, 0.3)} 20%, ${alpha(colors.bg, 0.85)} 50%, ${colors.bg} 100%)`,
              },
            ]}
          />
        </View>
      ) : null}
      {header}
      <View style={{ gap: s['3'], paddingBottom: backdrop ? s['2'] : 0 }}>
        <HeroArt.Provider value={!!backdrop}>{children}</HeroArt.Provider>
      </View>
    </View>
  )
}

/**
 * The hero's least height: from a regular window the clients' share of the first screen (their
 * pointer hero's 82%, here 60% as the admin's top row and tabs share it) with 24rem the least;
 * 16rem in a compact window, where the words take most of it.
 */
const HERO = {
  min: tokens.space['16'] * 6,
  share: 0.6,
  compact: tokens.space['16'] * 4,
}

// ---------------------------------------------------------------- navigation

function Navigation({ inSheet, onNavigate }: { inSheet?: boolean; onNavigate?: () => void }) {
  const t = useT(messages)
  const shell = useShell()
  const path = usePathname()
  const current = pageAt(path)
  // Shows only when the server serves them (serves.tsx, D3's answer 5)
  const pageGroups = usePageGroups()
  // the library's size, not its movies: one row is enough for the total
  const movies = useQuery('movies-count', (c) => c.movies.list({ query: { limit: 1 } }), [
    'movies.updated',
  ])
  const playing = useQuery('sessions', (c) => c.sessions.list(), ['sessions.updated'], {
    live: true,
  })
  const counts: Partial<Record<Page['id'], number>> = {
    movies: movies.data?.total || undefined,
    'now-playing': playing.data?.sessions.filter((s) => !s.stopped).length || undefined,
  }

  const session = useQuery('session', (c) => c.auth.session(), ['users.updated'])
  const name = session.data?.user.displayName
  const role = t(`account.${shell.role}`)

  return (
    <Sidebar
      inSheet={inSheet}
      label={t('nav.label')}
      header={<Lockup />}
      account={
        <SidebarAccount
          name={name}
          detail={role}
          label={name ? t('account.card', { name, role }) : t('nav.account')}
          onPress={() => {
            onNavigate?.()
            shell.openAccount()
          }}
        />
      }
      // the web client, for watching (checkpoint 4.2a)
      footer={<NavItem icon="tv" label={t('nav.watch')} href={WEB_APP} leaves />}
    >
      <NavGroups
        groups={pageGroups.map((group) => ({
          heading: group.heading && t(group.heading),
          items: group.pages.map((p) => (
            <NavItem
              key={p.id}
              icon={p.icon}
              label={t(p.label)}
              href={p.path}
              count={counts[p.id]}
              active={current?.id === p.id}
              onPress={onNavigate}
            />
          )),
        }))}
      />
    </Sidebar>
  )
}

// ---------------------------------------------------------------- palette

/** Movie titles are looked up as you type: a library can be far too big to list up front. */
const PALETTE_MOVIES = 8
/** TMDB's results for the same words, the films not in the library yet (prototype-gaps.md, stage 5). */
const PALETTE_TMDB = 8

/** Accents dropped, so "amelie" finds Amélie as the server's title filter does. */
const plain = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '')

function usePaletteGroups(shell: Shell, search: string): CommandGroup[] {
  const t = useT(messages)
  const router = useRouter()
  const signOut = useSignOut()
  const pageGroups = usePageGroups()
  const query = useDeferredValue(search.trim())
  const found = useQuery(
    `palette-movies:${query}`,
    (c) =>
      query
        ? c.movies.list({ query: { title: query, limit: PALETTE_MOVIES } })
        : Promise.resolve(null),
    ['movies.updated'],
  )
  const titles = found.data?.items
  // shows and music in one read, whatever the server serves
  const matches = useQuery(
    `palette-library:${query}`,
    (c) => (query ? c.library.find({ query: { query } }) : Promise.resolve(null)),
    ['shows.updated', 'music.updated'],
  )
  const others = matches.data
  const tmdb = useQuery(
    `palette-tmdb:${query}`,
    (c) => (query ? c.movies.discover({ query: { query, page: 1 } }) : Promise.resolve(null)),
    ['movies.updated'],
  )
  const elsewhere = tmdb.data?.items
  const ts = useT(settingsMessages)
  return useMemo(() => {
    const go: CommandGroup = {
      heading: t('palette.goTo'),
      items: pageGroups
        .flatMap((g) => g.pages)
        .map((p) => ({
          id: `go-${p.id}`,
          label: t(p.label),
          icon: p.icon,
          keywords: t(p.keywords)
            .split(',')
            .map((k) => k.trim()),
          onSelect: () => router.push(p.path),
        })),
    }
    const actions: CommandGroup = {
      heading: t('palette.actions'),
      items: [
        {
          id: 'add-movie',
          label: t('palette.addMovie'),
          icon: 'add',
          keywords: t('keywords.addMovie')
            .split(',')
            .map((k) => k.trim()),
          onSelect: () => router.push('/discover'),
        },
        {
          id: 'customize',
          label: t('palette.customize'),
          icon: 'edit',
          keywords: t('keywords.customize')
            .split(',')
            .map((k) => k.trim()),
          onSelect: () => {
            router.push('/')
            shell.setCustomizing(true)
          },
        },
        {
          id: 'account',
          label: t('nav.account'),
          icon: 'user',
          keywords: t('keywords.account')
            .split(',')
            .map((k) => k.trim()),
          onSelect: shell.openAccount,
        },
        {
          id: 'watch',
          label: t('nav.watch'),
          icon: 'tv',
          keywords: t('keywords.watch')
            .split(',')
            .map((k) => k.trim()),
          onSelect: () => window.location.assign(WEB_APP),
        },
        { id: 'sign-out', label: t('palette.signOut'), icon: 'sign-out', onSelect: signOut },
      ],
    }
    const movies: CommandGroup = {
      heading: t('nav.movies'),
      items: (titles ?? []).map((m) => ({
        id: `movie-${m.id}`,
        label: m.year ? t('palette.movie', { title: m.title, year: m.year }) : m.title,
        icon: 'movie',
        art: m.art.poster,
        keywords: [plain(m.title), m.originalTitle, plain(m.originalTitle), ...m.genres],
        onSelect: () => router.push(moviePath(m.id)),
      })),
    }
    const named = (m: { title: string; year: number | null }) =>
      m.year ? t('palette.movie', { title: m.title, year: m.year }) : m.title
    /** One kind of the library's matches as a group, in the server's order. */
    const matched = (
      kind: LibraryMatch['kind'],
      heading: string,
      row: (m: LibraryMatch) => Pick<CommandItem, 'label' | 'icon' | 'artShape'> & { path: string },
    ): CommandGroup => ({
      heading,
      items: (others ?? [])
        .filter((m) => m.kind === kind)
        .map((m) => {
          const { path, ...item } = row(m)
          return {
            id: `${kind}-${m.id}`,
            ...item,
            art: m.art,
            // the words typed, so a match on an original name stays
            keywords: [query, plain(m.title)],
            onSelect: () => router.push(path),
          }
        }),
    })
    const library = [
      matched('show', t('nav.shows'), (m) => ({
        label: named(m),
        icon: 'tv',
        path: showPath(m.id),
      })),
      matched('artist', t('palette.artists'), (m) => ({
        label: m.title,
        icon: 'music',
        artShape: 'square',
        path: artistPath(m.id),
      })),
      matched('album', t('palette.albums'), (m) => ({
        label: m.artist ? t('palette.album', { title: m.title, artist: m.artist }) : m.title,
        icon: 'music',
        artShape: 'square',
        path: albumPath(m.id),
      })),
    ]
    const onTmdb: CommandGroup = {
      heading: t('palette.tmdb'),
      // what's in the library comes before what could be added to it
      below: [movies, ...library].map((g) => g.heading),
      items: (elsewhere ?? [])
        .filter((m) => !m.inLibrary)
        .slice(0, PALETTE_TMDB)
        .map((m) => ({
          id: `tmdb-${m.id}`,
          label: m.year ? t('palette.movie', { title: m.title, year: m.year }) : m.title,
          icon: 'discover',
          art: m.art.poster,
          // the words typed, so cmdk keeps what TMDB matched another way (an original title)
          keywords: [query, plain(m.title)],
          onSelect: () => router.push(moviePath(m.id)),
        })),
    }
    const settings: CommandGroup = {
      heading: t('palette.settings'),
      items: areaGroupsFor(shell.role)
        .flatMap((g) => g.areas)
        .map((a) => ({
          id: `settings-${a.id}`,
          label: ts(`area.${a.id}`),
          icon: a.icon,
          keywords: [t('palette.settings')],
          onSelect: () => router.push(a.href ?? `/settings/${a.id}`),
        })),
    }
    return [go, actions, movies, ...library, onTmdb, settings].filter((g) => g.items.length)
  }, [router, shell, signOut, t, ts, titles, others, elsewhere, query, pageGroups])
}

// ---------------------------------------------------------------- status bar

/** CPU and memory have no event: the status bar asks again every few seconds. */
const STATUS_INTERVAL = 5000

/**
 * The VPN torrents go through (the one Downloads page's round): a shield, in green while the tunnel
 * is up, on every page and in every window. Its tooltip has the exit address; an owner's leads to
 * Settings › VPN, which nobody else can open.
 */
function VpnItem() {
  const t = useT(messages)
  const td = useT(downloadsMessages)
  const { role } = useShell()
  const v = useVpnStatus().data
  if (!v) return null
  const [icon, color, title, detail] = vpnLine(v, td)
  return (
    <StatusItem
      icon={{ name: icon, color }}
      href={role === 'owner' ? VPN_SETTINGS : undefined}
      tip={`${title}. ${detail}`}
    >
      {t(`vpn.${v.state}`)}
    </StatusItem>
  )
}

function AdminStatusBar() {
  const t = useT(messages)
  const ts = useT(systemMessages)
  const { relative } = useRelative()
  const server = useQuery('server', (c) => c.system.server(), ['server.updated'])
  const health = useQuery('health', (c) => c.system.healthChecks(), ['server.updated'])
  const status = useQuery('status', (c) => c.system.status(), [], { interval: STATUS_INTERVAL })
  const jobs = useQuery('jobs', (c) => c.system.jobs(), ['jobs.updated'], {
    interval: STATUS_INTERVAL,
  })

  if (server.status === 'error')
    return (
      <StatusBar>
        <StatusItem dot="danger">{t('server.notConnected')}</StatusItem>
        <StatusItem end>{t('server.retrying')}</StatusItem>
      </StatusBar>
    )
  if (server.status === 'loading' || status.status === 'loading' || !jobs.data)
    return (
      <StatusBar>
        <StatusItem dot="neutral">{t('server.connecting')}</StatusItem>
      </StatusBar>
    )

  // only an error turns the dot: a warning belongs to System › Health
  const degraded = health.data?.some((h) => h.level === 'error')
  const s = status.data
  const running = jobs.data.filter((j) => j.state === 'running')
  const nextJob = jobs.data
    .filter((j) => j.state === 'idle' && j.nextRun)
    .sort((a, b) => Date.parse(a.nextRun ?? '') - Date.parse(b.nextRun ?? ''))[0]
  const running_ = t('status.jobs', { count: running.length })
  return (
    <StatusBar>
      <StatusItem
        dot={degraded ? 'warning' : 'success'}
        status={t(degraded ? 'server.degraded' : 'server.online')}
      >
        {server.data.name}
      </StatusItem>
      <VpnItem />
      <StatusItem hideCompact>{t('server.version', { version: server.data.version })}</StatusItem>
      <StatusItem hideCompact>
        {t('status.clients', { clients: server.data.clientsConnected })}
      </StatusItem>
      {s && (
        <>
          <StatusItem hideCompact>{t('status.cpu', { value: s.cpu })}</StatusItem>
          <StatusItem hideCompact>{t('status.ram', { value: bytes(s.memory.used) })}</StatusItem>
          <StatusItem hideCompact>
            {t('status.free', { value: bytes(s.disks.reduce((sum, d) => sum + d.free, 0)) })}
          </StatusItem>
        </>
      )}
      <StatusItem end>
        {nextJob?.nextRun
          ? t('status.next', {
              jobs: running_,
              // the task's name from System › Tasks; a type without one shows as it is
              name:
                `task.${nextJob.name}` in systemMessages
                  ? ts(`task.${nextJob.name}` as keyof typeof systemMessages & `task.${string}`)
                  : nextJob.name,
              when: relative(nextJob.nextRun),
            })
          : running_}
      </StatusItem>
    </StatusBar>
  )
}

// ---------------------------------------------------------------- the shell

/** How long a page gone back to may take to grow tall enough for its place, in frames. */
const PLACE_FRAMES = 60

/**
 * Each page's scroll place in this tab, by its address, so a page gone back to (the browser's Back
 * or Forward, a `popstate`: https://html.spec.whatwg.org/multipage/nav-history-apis.html#event-popstate)
 * opens where it was left, and one gone to by a link opens at the top. The shell scrolls its own
 * view rather than the document, so the browser's own restoration doesn't reach it
 * (https://developer.mozilla.org/en-US/docs/Web/API/History/scrollRestoration). With the page's
 * answers in the cache (HT-119) it draws at once; the place is set again each frame until the page
 * is tall enough to hold it, for at most a second.
 */
function usePagePlaces(scroller: RefObject<ComponentRef<typeof ScrollView> | null>) {
  const places = useRef(new Map<string, number>())
  const here = useRef<string | null>(null)
  const popped = useRef(false)
  const settling = useRef(0)
  useEffect(() => {
    const onPop = () => {
      popped.current = true
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])
  return useMemo(() => {
    const address = () => window.location.pathname + window.location.search
    const node = () =>
      (
        scroller.current as unknown as { getScrollableNode?: () => HTMLElement } | null
      )?.getScrollableNode?.() ?? null
    return {
      onScroll: (e: NativeSyntheticEvent<NativeScrollEvent>) => {
        const at = address()
        if (here.current === null || settling.current !== 0) return
        if (at !== here.current) {
          // the next page's address before it arrives: the old page's clamped scroll isn't its place
          if (at.split('?')[0] !== here.current.split('?')[0]) return
          // a page's own change of search (its filters, written with replaceState) is the same page
          here.current = at
        }
        places.current.set(at, e.nativeEvent.contentOffset.y)
      },
      arrive: () => {
        const to = address()
        here.current = to
        const back = popped.current
        popped.current = false
        cancelAnimationFrame(settling.current)
        settling.current = 0
        const y = back ? (places.current.get(to) ?? 0) : 0
        scroller.current?.scrollTo({ y, animated: false })
        if (y === 0) return
        let frames = 0
        const settle = () => {
          const n = node()
          if (!n || here.current !== to) return
          if (Math.abs(n.scrollTop - y) < 1 || ++frames > PLACE_FRAMES) {
            settling.current = 0
            return
          }
          n.scrollTop = y
          settling.current = requestAnimationFrame(settle)
        }
        settling.current = requestAnimationFrame(settle)
      },
    }
  }, [scroller])
}

/** The web client (apps/client's web export), where everyone watches; Users are sent there (ADR 0032). */
const WEB_APP = '/web/'

// react-native-web draws the browser's focus ring on a focusable View; main is focused only by the skip link
const NO_OUTLINE = { outlineStyle: 'none' } as object

/**
 * Same-origin links go through Next's router, so the shell and its data stay put between pages.
 * The design system's links are plain anchors; one listener on the document covers them all. It
 * listens in the capture phase (https://dom.spec.whatwg.org/#dom-eventtarget-addeventlistener):
 * a link drawn by Press is react-native-web's Pressable, whose click handler stops the event's
 * propagation whenever it isn't disabled (0.21.4's PressResponder, `onClick`), so a handler on the
 * way back up never heard it and the browser loaded each page afresh, with every answer the admin
 * had (HT-119). A View can't take `onClickCapture`: react-native-web forwards `onClick` only.
 */
export function useClientLinks() {
  const router = useRouter()
  const onClick = useCallback(
    (e: MouseEvent) => {
      const a = (e.target as Element).closest('a')
      if (!a || e.defaultPrevented || e.button !== 0) return
      if (
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.altKey ||
        a.target ||
        a.hasAttribute('download')
      )
        return
      if (a.origin !== window.location.origin) return
      // the web client is its own app (apps/client's web export), not one of Next's routes
      if (a.pathname === '/web' || a.pathname.startsWith('/web/')) return
      e.preventDefault()
      router.push(a.pathname + a.search + a.hash)
    },
    [router],
  )
  useEffect(() => {
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [onClick])
}

/** The shell, in the library's theme (its host's ThemeProvider: the admin's providers, or the prototype's frame). */
export function AdminShell({ role: initialRole, children }: { role: Role; children: ReactNode }) {
  // the server knew the role at first paint; the session query keeps it current
  const session = useQuery('session', (c) => c.auth.session(), ['users.updated'])
  const live = session.data?.user.role
  const role = live === 'owner' || live === 'admin' ? live : initialRole
  const [palette, setPalette] = useState(false)
  const [search, setSearch] = useState('')
  const [menu, setMenu] = useState(false)
  const [account, setAccount] = useState(false)
  const [customizing, setCustomizing] = useState(false)
  const path = usePathname()
  const main = useRef<ComponentRef<typeof View>>(null)
  const scroller = useRef<ComponentRef<typeof ScrollView>>(null)
  const place = usePagePlaces(scroller)
  // the page's scroller is a scroll source, so a long table virtualizes in it (the library's
  // Virtual); it keeps the browser's own scrollbar
  const page = useScrollSource(false, { ref: scroller, onScroll: place.onScroll })
  const [skipFocused, setSkipFocused] = useState(false)
  const { colors } = useTheme()
  const regular = useRegularWindow()
  const togglePalette = useCallback(() => setPalette((o) => !o), [])
  useCommandPaletteShortcut(togglePalette)
  useClientLinks()
  // a film's, show's, artist's or album's link hovered or focused fetches its page ahead (HT-119)
  useLinksAhead()
  const t = useT(messages)
  const compact = useFormFactor().widthClass === 'compact'

  // signed out elsewhere (this device revoked, or removed): back to the sign-in page
  useEffect(() => {
    if (session.status === 'error' && (session.error as { status?: number }).status === 401)
      window.location.assign(`/login?next=${encodeURIComponent(path)}`)
  }, [session.status, session.error, path])

  // no longer staff: a fresh load sends them to the web app (ADR 0032)
  useEffect(() => {
    if (live === 'user') window.location.reload()
  }, [live])

  // leaving the dashboard ends customize mode, and each page starts at the top, or, gone back to,
  // where it was left (HT-119)
  useEffect(() => {
    if (path !== '/') setCustomizing(false)
    place.arrive()
  }, [path, place])

  const shell = useMemo<Shell>(
    () => ({
      role,
      openPalette: () => setPalette(true),
      openMenu: () => setMenu(true),
      openAccount: () => setAccount(true),
      customizing,
      setCustomizing,
    }),
    [role, customizing],
  )
  const groups = usePaletteGroups(shell, palette ? search : '')

  return (
    <ShellContext.Provider value={shell}>
      <View
        style={{
          flexDirection: 'row',
          height: '100vh' as unknown as number,
          backgroundColor: colors.bg,
        }}
      >
        {/* above the screen until focused: in the row, even hidden, it pushed the sidebar along */}
        <View
          style={{
            position: 'absolute',
            top: tokens.space['3'],
            start: tokens.space['3'],
            zIndex: 50,
            transform: [{ translateY: skipFocused ? 0 : -admin.shell.skipLinkOffset }],
          }}
        >
          <Button
            onPress={() => main.current?.focus()}
            onFocus={() => setSkipFocused(true)}
            onBlur={() => setSkipFocused(false)}
          >
            {t('skip')}
          </Button>
        </View>
        {compact ? null : <Navigation />}
        <View style={{ flex: 1, minWidth: 0 }}>
          <ScrollView {...page.props} style={{ flex: 1, minHeight: 0 }}>
            <ScrollSourceProvider value={page.source}>
              {/* a wide table scrolls inside its frame, not the page */}
              <View
                ref={main}
                role="main"
                tabIndex={-1}
                style={[
                  NO_OUTLINE,
                  {
                    gap: tokens.space['5'],
                    paddingHorizontal: regular ? tokens.density.mainPadding : tokens.space['4'],
                    paddingVertical: regular ? tokens.density.mainPadding : tokens.space['4'],
                  },
                ]}
              >
                <AnnouncementBanners />
                {children}
              </View>
            </ScrollSourceProvider>
          </ScrollView>
          <AdminStatusBar />
        </View>
        <Sheet
          open={menu}
          onClose={() => setMenu(false)}
          side="left"
          title={t('menu')}
          hideTitle
          padding={tokens.space['4']}
        >
          <Navigation inSheet onNavigate={() => setMenu(false)} />
        </Sheet>
        <CommandPalette
          open={palette}
          onOpenChange={(o) => {
            setPalette(o)
            if (!o) setSearch('')
          }}
          groups={groups}
          onSearchChange={setSearch}
          placeholder={t('palette.placeholder')}
        />
        <AccountSheet open={account} onOpenChange={setAccount} />
        {/* the admin's toasts: the one stack every screen raises them in */}
        <Toaster label={t('notifications')} bottomInset={STATUS_BAR_HEIGHT} />
      </View>
    </ShellContext.Provider>
  )
}
