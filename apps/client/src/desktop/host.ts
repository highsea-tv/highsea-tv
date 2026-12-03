// SPDX-License-Identifier: AGPL-3.0-only
// The one seam between the client and the desktop app around it (ADR 0058, desktop-app.md):
// the window's buttons, the app's own updates and the folder Kept in names. Nothing here imports
// @tauri-apps, so the client's other builds carry none of it and the mock answers in the
// prototypes' frames. The desktop export (EXPO_PUBLIC_HIGHSEA_APP=desktop) provides the real host
// with DesktopHostProvider at the root, in ./tauri.tsx:
// - `window`: getCurrentWindow()'s minimize, toggleMaximize and close
//   (https://v2.tauri.app/reference/javascript/api/namespacewindow/);
// - `updates`: the Rust side's (apps/desktop/src-tauri/src/updates.rs): it checks, and downloads,
//   installs and opens the app again only at the person's Update now and Restart to finish
//   (https://v2.tauri.app/plugin/updater/), then hands the version's notes to What's new;
// - `keptIn`: the dialog plugin's folder picker (https://v2.tauri.app/plugin/dialog/) and a Rust
//   command that moves the downloads (4.6).
// The client asks useDesktopHost(): the provided host, or in mock mode the toolbar's (`?app=desktop`,
// with `os` and `update`), or null outside the desktop app.
import { appVersion } from '@highsea-tv/native/device'
import { createContext, createElement, type ReactNode, useContext, useMemo } from 'react'
import { useFrameState } from '../frame-channel.ts'
import { mock } from '../transport.ts'

export type DesktopOs = 'mac' | 'windows' | 'linux'

/** Where the app's own update stands (desktop-app.md › Updates; updates.rs's `Step`). */
export type UpdateStep =
  | { step: 'upToDate' }
  /** A newer version found: the app asks before taking it. */
  | { step: 'available'; version: string }
  /** Update now: bytes so far, of the whole when known. */
  | { step: 'downloading'; version: string; done: number; total: number | null }
  | { step: 'installing'; version: string }
  /** In place (on Windows downloaded): Restart to finish. */
  | { step: 'ready'; version: string }
  | {
      step: 'failed'
      version: string | null
      during: 'check' | 'download' | 'install' | 'restart'
      message: string
    }

/** The app's own update (desktop-app.md › Updates). */
export type AppUpdate = {
  /** This app's version. */
  current: string
  /** Whether this app checks at all: not a development build, nor a .deb or .rpm. */
  checks: boolean
  /** A check is running. */
  checking: boolean
  /** When the app last heard from the feed, in ms since 1970; null before it has. */
  checkedAt: number | null
  step: UpdateStep
  /** The version found's notes, as the feed has them (markdown). */
  notes: string | null
  /** Whether the first start on a new version shows What's new. */
  whatsNew: boolean
}

/** A version's notes, for What's new. */
export type WhatsNew = { version: string; notes: string }

export type DesktopHost = {
  os: DesktopOs
  /**
   * The page draws macOS's three window buttons itself: only in the prototypes' frames, where no
   * system draws them. In the app, macOS draws its own over the top bar (`titleBarStyle: "Overlay"`).
   */
  drawsSystemButtons: boolean
  /** The window's own buttons, which Windows' and Linux's title bar draws (`decorations: false`). */
  window: { minimize(): void; toggleMaximize(): void; close(): void }
  updates: {
    get(): AppUpdate
    subscribe(listener: () => void): () => void
    /** Asks the feed; `asked` is the person's Check for updates, whose failure is shown. */
    check(asked: boolean): Promise<void>
    /** Update now, or Try again: downloads and installs the version found. */
    apply(): Promise<void>
    /** Restart to finish: opens the app again on the update, where it was (on Windows, its installer runs first). */
    restart(): Promise<void>
    /** This start's What's new, once: the notes of the version just installed, or null. */
    whatsNew(): Promise<WhatsNew | null>
    setWhatsNew(on: boolean): Promise<void>
  }
  keptIn: {
    /** The folder downloads are kept in now. */
    folder(): Promise<string>
    /** The system's folder picker: the folder chosen, or null if the person cancelled. */
    choose(): Promise<string | null>
    /** Moves what's downloaded to `to`, telling how far it's got (0 to 1); `to` is then the folder. */
    move(to: string, progress: (done: number) => void): Promise<void>
  }
}

const Host = createContext<DesktopHost | null>(null)

/** Part C's: the desktop app's page holds the client inside it, with Tauri's host. */
export function DesktopHostProvider({
  value,
  children,
}: {
  value: DesktopHost
  children: ReactNode
}) {
  return createElement(Host.Provider, { value }, children)
}

// ---------------------------------------------------------------- the mock's

/** Each OS's videos folder, where downloads go until the person chooses another (the prototype's). */
export const MOCK_FOLDERS: Record<DesktopOs, { first: string; picked: string }> = {
  mac: { first: '~/Movies/highsea', picked: '/Volumes/Films/highsea' },
  windows: { first: 'C:\\Users\\Ines\\Videos\\highsea', picked: 'D:\\Films\\highsea' },
  linux: { first: '~/Videos/highsea', picked: '/media/ines/Films/highsea' },
}

/** How long the mock takes to move everything, as the prototype's. */
export const MOCK_MOVE_MS = 6000

// the folder outlives the page, as the app's setting would
const chosen: Partial<Record<DesktopOs, string>> = {}

/** The next version, as the prototype's app-version.ts has one: the patch after this one. */
export const nextVersion = (v: string) => {
  const parts = v.split('.')
  const last = Number(parts[parts.length - 1])
  return Number.isFinite(last) ? [...parts.slice(0, -1), String(last + 1)].join('.') : `${v}.1`
}

/** The notes the mock's feed carries, in the release workflow's shape (its changelog section). */
export const MOCK_NOTES = `### Changed

- The desktop app asks before it updates, shows how the download is going, and says what’s new (HT-181)
- Indexers: choose an indexer’s address in its Edit dialog
- Dashboard: five new widgets, and the others redrawn

### Fixed

- Cutoff unmet counts quickly on a large library`

/** The prototypes' toolbar's Update: each step the app can be at, and What's new after a restart. */
export type MockUpdate =
  | 'none'
  | 'available'
  | 'downloading'
  | 'installing'
  | 'ready'
  | 'failed'
  | 'whats-new'

/** How long the mock's Update now takes to download, then to install. */
export const MOCK_DOWNLOAD_MS = 4000
export const MOCK_INSTALL_MS = 1500
const MOCK_SIZE = 11_042_299

/** The mock's update as the toolbar sets it, then as Update now moves it on. */
function mockUpdates(start: MockUpdate, checkedAt: number): DesktopHost['updates'] {
  const current = appVersion
  const version = nextVersion(appVersion)
  const steps: Record<Exclude<MockUpdate, 'whats-new'>, UpdateStep> = {
    none: { step: 'upToDate' },
    available: { step: 'available', version },
    // a still for the frame: Update now from Available moves on by itself
    downloading: {
      step: 'downloading',
      version,
      done: Math.round(MOCK_SIZE * 0.42),
      total: MOCK_SIZE,
    },
    installing: { step: 'installing', version },
    ready: { step: 'ready', version },
    failed: {
      step: 'failed',
      version,
      during: 'download',
      message: 'The connection was reset.',
    },
  }
  let update: AppUpdate = {
    current,
    checks: true,
    checking: false,
    checkedAt,
    step: steps[start === 'whats-new' ? 'none' : start],
    notes: start === 'none' || start === 'whats-new' ? null : MOCK_NOTES,
    whatsNew: true,
  }
  let whatsNew: WhatsNew | null =
    start === 'whats-new' ? { version: current, notes: MOCK_NOTES } : null
  const listeners = new Set<() => void>()
  const set = (patch: Partial<AppUpdate>) => {
    update = { ...update, ...patch }
    for (const l of listeners) l()
  }
  return {
    get: () => update,
    subscribe(l) {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    // the mock's feed has the next version once the toolbar says one is out
    async check() {
      set({ checkedAt: Date.now() })
    },
    apply: () =>
      new Promise((done) => {
        const started = Date.now()
        set({ step: { step: 'downloading', version, done: 0, total: MOCK_SIZE } })
        const timer = setInterval(() => {
          const part = Math.min(1, (Date.now() - started) / MOCK_DOWNLOAD_MS)
          set({
            step: {
              step: 'downloading',
              version,
              done: Math.round(MOCK_SIZE * part),
              total: MOCK_SIZE,
            },
          })
          if (part < 1) return
          clearInterval(timer)
          set({ step: { step: 'installing', version } })
          setTimeout(() => {
            set({ step: { step: 'ready', version } })
            done()
          }, MOCK_INSTALL_MS)
        }, 200)
      }),
    // the frame can't restart: it stays on Restart to finish
    restart: async () => {},
    async whatsNew() {
      const once = whatsNew
      whatsNew = null
      return once
    },
    async setWhatsNew(on) {
      set({ whatsNew: on })
    },
  }
}

/** What the prototypes' toolbar stands in for: its OS, and where its update stands. */
export function mockDesktopHost(
  os: DesktopOs,
  update: MockUpdate,
  checkedAt = Date.now(),
): DesktopHost {
  const folder = () => chosen[os] ?? MOCK_FOLDERS[os].first
  return {
    os,
    drawsSystemButtons: os === 'mac',
    // the frame has no window to move or close
    window: { minimize() {}, toggleMaximize() {}, close() {} },
    updates: mockUpdates(update, checkedAt),
    keptIn: {
      folder: async () => folder(),
      // the prototype can't open a system dialog, so Change picks the folder on another drive
      choose: async () =>
        folder() === MOCK_FOLDERS[os].picked ? MOCK_FOLDERS[os].first : MOCK_FOLDERS[os].picked,
      move: (to, progress) =>
        new Promise((done) => {
          const started = Date.now()
          const timer = setInterval(() => {
            const part = Math.min(1, (Date.now() - started) / MOCK_MOVE_MS)
            progress(part)
            if (part < 1) return
            clearInterval(timer)
            chosen[os] = to
            done()
          }, 250)
        }),
    },
  }
}

const mocks = new Map<string, DesktopHost>()

/** The toolbar's host for this OS and update, the same for every part of the page. */
function sharedMock(os: DesktopOs, update: MockUpdate): DesktopHost {
  const key = `${os}:${update}`
  let host = mocks.get(key)
  if (!host) {
    host = mockDesktopHost(os, update)
    mocks.set(key, host)
  }
  return host
}

/** For the tests: the mock's folders back to each OS's first. */
export function resetMockFolders() {
  for (const k of Object.keys(chosen) as DesktopOs[]) delete chosen[k]
  mocks.clear()
}

/**
 * The desktop app's host, or null outside it. In a real build, the one part C provides; in mock
 * mode, the toolbar's Desktop app, OS and Update.
 */
export function useDesktopHost(): DesktopHost | null {
  const provided = useContext(Host)
  const toolbar = useFrameState()
  const os = toolbar.os ?? 'mac'
  const update = toolbar.update ?? 'none'
  const inMock = !!mock && toolbar.app === 'desktop'
  // one per OS and update for every part that asks, so Update now in the dialog moves the menu
  // and About too
  const fake = useMemo(() => (inMock ? sharedMock(os, update) : null), [inMock, os, update])
  return provided ?? fake
}
