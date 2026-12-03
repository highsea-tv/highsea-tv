// SPDX-License-Identifier: AGPL-3.0-only
// The desktop app's update as the page draws it (HT-181): the Rust side only checks by itself
// (apps/desktop/src-tauri/src/updates.rs), and the page asks before anything is taken. A version
// found opens the dialog (Later or Update now); Update now asks for `update_apply`, then the
// dialog follows the Rust side's steps (downloading with its percentage, installing, Restart to
// finish, failed with Try again); Restart to finish is the only way to `update_restart`. What's new
// shows the notes `update_whats_new` hands over, and About's switch keeps the choice through
// `update_set_whats_new`. No network: `invoke` and `listen` are the test's own.
import { ThemeProvider } from '@highsea-tv/ui'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native'
import type { AppUpdate, UpdateStep, WhatsNew } from '../src/desktop/host.ts'

const NOTES =
  '### Changed\n\n- HT-164 Prototype: choosing an indexer’s address ([#168](https://github.com/highsea-tv/highsea-tv/pull/168))\n- Skip the desktop builds on a release when the app didn’t change (HT-171) ([#175](https://github.com/highsea-tv/highsea-tv/pull/175))\n\n### Fixed\n\n- Cutoff unmet counts **quickly**'

const base: AppUpdate = {
  current: '0.4.22',
  checks: true,
  checking: false,
  checkedAt: 1_000,
  step: { step: 'upToDate' },
  notes: null,
  whatsNew: true,
}

const rust = {
  state: base,
  whatsNew: null as WhatsNew | null,
  calls: [] as [string, unknown][],
  heard: null as ((e: { payload: AppUpdate }) => void) | null,
}

jest.mock('@tauri-apps/api/core', () => ({
  Channel: class {},
  invoke: async (cmd: string, args?: unknown) => {
    rust.calls.push([cmd, args])
    if (cmd === 'update_state') return rust.state
    if (cmd === 'update_whats_new') return rust.whatsNew
    return null
  },
}))
jest.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, f: (e: { payload: AppUpdate }) => void) => {
    if (name === 'highsea://update') rust.heard = f
    return () => {}
  },
}))
jest.mock(
  require('node:path').resolve(__dirname, '../../../packages/native/src/discovery.ts'),
  () => ({ browse: () => () => {} }),
)
jest.mock(
  require('node:path').resolve(__dirname, '../../../packages/native/src/server-store.ts'),
  () => require('./mock.ts').serverStore(),
)
jest.mock(
  require.resolve('expo-crypto', {
    paths: [require('node:path').resolve(__dirname, '../../../packages/native')],
  }),
  () => require('./mock.ts').cryptoModule(),
)
jest.mock('expo-crypto', () => require('./mock.ts').cryptoModule())
jest.mock('@tauri-apps/api/window', () => ({ getCurrentWindow: () => ({}) }))
jest.mock('@tauri-apps/plugin-opener', () => ({ openUrl: async () => {} }))
jest.mock('expo-router', () => ({ router: { navigate: () => {} }, usePathname: () => '/library' }))

// the webview's address and storage, which React Native's test environment lacks
const kept = new Map<string, string>()
Object.assign(globalThis, {
  localStorage: {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  },
})
Object.assign(window, { location: { pathname: '/library', search: '?view=grid' } })

const { desktopHost, startUpdates } =
  require('../src/desktop/tauri.tsx') as typeof import('../src/desktop/tauri.tsx')
const { DesktopHostProvider } =
  require('../src/desktop/host.ts') as typeof import('../src/desktop/host.ts')
const { SaidProvider } = require('../src/kit.tsx') as typeof import('../src/kit.tsx')
const {
  AboutUpdate,
  UpdateDialog,
  UpdateDot,
  WhatsNewDialog,
  firstChange,
  readNotes,
  resetUpdatePrompt,
  useUpdateMenuOption,
} = require('../src/desktop/update.tsx') as typeof import('../src/desktop/update.tsx')

const { Text } = require('react-native') as typeof import('react-native')

function MenuBits() {
  const option = useUpdateMenuOption()
  return (
    <>
      <Text testID="option">{option ? `${option.label} | ${option.detail}` : 'no option'}</Text>
      <UpdateDot />
      {option ? (
        <Text accessibilityRole="button" onPress={option.onSelect}>
          Choose it
        </Text>
      ) : null}
    </>
  )
}

const flush = () =>
  act(async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0))
  })

/** The Rust side says where the update stands. */
const say = (patch: Partial<AppUpdate>) =>
  act(async () => {
    rust.state = { ...rust.state, ...patch }
    rust.heard?.({ payload: rust.state })
  })

const step = (s: UpdateStep, notes: string | null = NOTES) => say({ step: s, notes })

const called = (cmd: string) => rust.calls.filter(([c]) => c === cmd)

async function draw(withAbout = false) {
  startUpdates(0)
  await render(
    <ThemeProvider>
      <SaidProvider>
        <DesktopHostProvider value={desktopHost}>
          <MenuBits />
          {withAbout ? <AboutUpdate /> : null}
          <UpdateDialog />
          <WhatsNewDialog />
        </DesktopHostProvider>
      </SaidProvider>
    </ThemeProvider>,
  )
  await flush()
}

afterEach(async () => {
  cleanup()
  resetUpdatePrompt()
  rust.state = base
  rust.whatsNew = null
  rust.calls = []
  await step({ step: 'upToDate' }, null)
})

describe('the notes', () => {
  it('reads the feed’s markdown as headings and plain lines', () => {
    expect(readNotes(NOTES)).toEqual([
      {
        heading: 'Changed',
        items: [
          'Prototype: choosing an indexer’s address',
          'Skip the desktop builds on a release when the app didn’t change',
        ],
      },
      { heading: 'Fixed', items: ['Cutoff unmet counts quickly'] },
    ])
    expect(firstChange(NOTES)).toBe('Prototype: choosing an indexer’s address')
    expect(firstChange(null)).toBeNull()
    expect(readNotes('Just a line')).toEqual([{ heading: null, items: ['Just a line'] }])
  })
})

describe('asking before an update', () => {
  it('asks the feed once the page is up, and only reads until then', async () => {
    await draw()
    expect(called('update_state')).toHaveLength(1)
    expect(called('update_check')).toEqual([['update_check', { asked: false }]])
    expect(screen.getByTestId('option').props.children).toBe('no option')
    expect(screen.queryByText(/is available/)).toBeNull()
  })

  it('shows a version found with Later and Update now, and takes nothing without a yes', async () => {
    await draw()
    await step({ step: 'available', version: '0.4.23' })
    expect(screen.getByText('highsea 0.4.23 is available')).toBeTruthy()
    expect(screen.getByText(/^You have 0\.4\.22\. Nothing is downloaded until/)).toBeTruthy()
    expect(
      screen.getByText('Among the changes: Prototype: choosing an indexer’s address'),
    ).toBeTruthy()
    expect(screen.getByTestId('option').props.children).toBe(
      'Update to highsea 0.4.23 | You have 0.4.22.',
    )
    expect(called('update_apply')).toHaveLength(0)
    expect(called('update_restart')).toHaveLength(0)
  })

  it('Later closes it for this run: a later check doesn’t ask again, the menu still offers it', async () => {
    await draw()
    await step({ step: 'available', version: '0.4.23' })
    await fireEvent.press(screen.getByRole('button', { name: 'Later' }))
    await flush()
    expect(screen.queryByText('highsea 0.4.23 is available')).toBeNull()
    // the 6-hourly check finds it again: still closed
    await step({ step: 'upToDate' }, null)
    await step({ step: 'available', version: '0.4.24' })
    expect(screen.queryByText('highsea 0.4.24 is available')).toBeNull()
    expect(called('update_apply')).toHaveLength(0)
    // the profile menu opens it again
    await fireEvent.press(screen.getByRole('button', { name: 'Choose it' }))
    await flush()
    expect(screen.getByText('highsea 0.4.24 is available')).toBeTruthy()
  })

  it('Update now downloads with its percentage, installs, then waits for Restart to finish', async () => {
    await draw()
    await step({ step: 'available', version: '0.4.23' })
    await fireEvent.press(screen.getByRole('button', { name: 'Update now' }))
    await flush()
    expect(called('update_apply')).toHaveLength(1)

    await step({ step: 'downloading', version: '0.4.23', done: 4_200, total: 10_000 })
    expect(screen.getByText('Updating to highsea 0.4.23')).toBeTruthy()
    // React Native's progressbar role is a host View, which getByRole leaves out: found by its label
    const bar = screen.getByLabelText('Downloaded')
    expect(bar.props.accessibilityRole).toBe('progressbar')
    expect(bar.props['aria-valuenow']).toBe(42)
    // the figure beside it, which the bar's own value already tells a screen reader
    expect(screen.getByText('42%', { includeHiddenElements: true })).toBeTruthy()
    // the live words move a tenth at a time
    expect(screen.getByText('Downloading, 40%').props.accessibilityLiveRegion).toBe('polite')
    expect(screen.getByTestId('option').props.children).toBe('Updating to highsea 0.4.23 | 42%')

    await step({ step: 'installing', version: '0.4.23' })
    expect(screen.getByText('Installing. This takes a moment.')).toBeTruthy()
    expect(called('update_restart')).toHaveLength(0)

    await step({ step: 'ready', version: '0.4.23' })
    expect(screen.getByText('highsea 0.4.23 is installed')).toBeTruthy()
    expect(
      screen.getByText('Restart highsea to finish. It opens again where you are.'),
    ).toBeTruthy()
    // nothing restarts until the button
    expect(called('update_restart')).toHaveLength(0)
    await fireEvent.press(screen.getAllByRole('button', { name: 'Restart to finish' })[0] as never)
    await flush()
    expect(called('update_restart')).toHaveLength(1)
    expect(kept.get('highsea:after-update')).toBe('/library?view=grid')
  })

  it('Hide leaves the download going, and the menu shows how far it is', async () => {
    await draw()
    await step({ step: 'available', version: '0.4.23' })
    await fireEvent.press(screen.getByRole('button', { name: 'Update now' }))
    await step({ step: 'downloading', version: '0.4.23', done: 1, total: 4 })
    await fireEvent.press(screen.getByRole('button', { name: 'Hide' }))
    await flush()
    expect(screen.queryByText('Updating to highsea 0.4.23')).toBeNull()
    expect(screen.getByTestId('option').props.children).toBe('Updating to highsea 0.4.23 | 25%')
  })

  it('a failure says what happened, and Try again repeats the step', async () => {
    await draw()
    await step({ step: 'available', version: '0.4.23' })
    await fireEvent.press(screen.getByRole('button', { name: 'Update now' }))
    await step({
      step: 'failed',
      version: '0.4.23',
      during: 'download',
      message: 'The connection was reset.',
    })
    expect(screen.getByText('Couldn’t update to highsea 0.4.23')).toBeTruthy()
    expect(screen.getByText('The download stopped: The connection was reset.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Try again' }))
    await flush()
    expect(called('update_apply')).toHaveLength(2)
    expect(called('update_restart')).toHaveLength(0)
  })

  it('on Windows, ready means downloaded, installed at Restart to finish', async () => {
    const os = desktopHost.os
    Object.assign(desktopHost, { os: 'windows' })
    try {
      await draw()
      await step({ step: 'available', version: '0.4.23' })
      await step({ step: 'ready', version: '0.4.23' })
      expect(screen.getByText('highsea 0.4.23 is downloaded')).toBeTruthy()
      expect(
        screen.getByText('Restart highsea to install it. It opens again where you are.'),
      ).toBeTruthy()
    } finally {
      Object.assign(desktopHost, { os })
    }
  })
})

describe('Settings › About', () => {
  it('checks when asked, and says when it can’t', async () => {
    await draw(true)
    expect(screen.getByText(/^Up to date\. Last checked /)).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Check for updates' }))
    await flush()
    expect(called('update_check').at(-1)).toEqual(['update_check', { asked: true }])
    await say({ checking: true })
    expect(screen.getAllByText('Checking for updates').length).toBeGreaterThan(0)
    await say({
      checking: false,
      step: { step: 'failed', version: null, during: 'check', message: 'offline' },
    })
    expect(screen.getByText('Couldn’t check for updates: offline')).toBeTruthy()
    // a failed check isn't the dialog's, nor the dot's
    expect(screen.queryByText(/Couldn’t update/)).toBeNull()
    expect(screen.getByTestId('option').props.children).toBe('no option')
  })

  it('offers Update now and Restart to finish beside the update', async () => {
    await draw(true)
    await step({ step: 'available', version: '0.4.23' })
    await fireEvent.press(screen.getByRole('button', { name: 'Later' }))
    expect(screen.getByText('highsea 0.4.23 is available.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Update now' }))
    await flush()
    expect(called('update_apply')).toHaveLength(1)
    await step({ step: 'ready', version: '0.4.23' })
    expect(screen.getByText('highsea 0.4.23 is installed. Restart to finish.')).toBeTruthy()
  })

  it('turns What’s new off and on', async () => {
    await draw(true)
    const toggle = screen.getByRole('switch', { name: /Show what’s new after an update/ })
    expect(toggle.props['aria-checked'] ?? toggle.props.accessibilityState?.checked).toBe(true)
    await fireEvent.press(toggle)
    await flush()
    expect(called('update_set_whats_new')).toEqual([['update_set_whats_new', { on: false }]])
    await say({ whatsNew: false })
    const off = screen.getByRole('switch', { name: /Show what’s new after an update/ })
    expect(off.props['aria-checked'] ?? off.props.accessibilityState?.checked).toBe(false)
  })

  it('says a .deb or .rpm isn’t checked by the app', async () => {
    await draw(true)
    await say({ checks: false })
    expect(screen.getByText('This copy of highsea doesn’t check for updates itself.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Check for updates' })).toBeNull()
  })
})

describe('What’s new', () => {
  it('shows the notes the Rust side hands over, as plain lines', async () => {
    rust.whatsNew = { version: '0.4.22', notes: NOTES }
    await draw()
    expect(called('update_whats_new')).toHaveLength(1)
    expect(screen.getByText('What’s new in highsea 0.4.22')).toBeTruthy()
    expect(screen.getByText('Changed')).toBeTruthy()
    expect(screen.getByText('Prototype: choosing an indexer’s address')).toBeTruthy()
    expect(screen.getByText('Cutoff unmet counts quickly')).toBeTruthy()
    expect(screen.getByText('You can turn this off in Settings, under About.')).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }))
    await flush()
    expect(screen.queryByText('What’s new in highsea 0.4.22')).toBeNull()
  })

  it('shows nothing when there’s nothing (a first install, or turned off)', async () => {
    rust.whatsNew = null
    await draw()
    expect(called('update_whats_new')).toHaveLength(1)
    expect(screen.queryByText(/What’s new in/)).toBeNull()
  })
})
