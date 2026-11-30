// SPDX-License-Identifier: AGPL-3.0-only
// The desktop app's update as the page draws it (HT-122): the Rust side checks, downloads and
// installs by itself (apps/desktop/src-tauri/src/updates.rs), and the page's dot, the menu's
// Restart to update and About follow what it says: `update_state` at start, then each
// `highsea://update`. Restart to update only asks the Rust side to open the app again, keeping
// where the page was. No network: `invoke` and `listen` are the test's own.
import { ThemeProvider } from '@highsea-tv/ui'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native'
import { Text } from 'react-native'

type View = { current: string; ready: string | null; checkedAt: number | null }

const rust = {
  state: { current: '0.4.12', ready: null, checkedAt: 1_000 } as View,
  calls: [] as string[],
  heard: null as ((e: { payload: View }) => void) | null,
}

jest.mock('@tauri-apps/api/core', () => ({
  Channel: class {},
  invoke: async (cmd: string) => {
    rust.calls.push(cmd)
    return cmd === 'update_state' ? rust.state : null
  },
}))
jest.mock('@tauri-apps/api/event', () => ({
  listen: async (name: string, f: (e: { payload: View }) => void) => {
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
jest.mock('expo-router', () => ({ router: { navigate: () => {} } }))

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
const { UpdateDot, useUpdateMenuOption, useAppUpdate } =
  require('../src/desktop/update.tsx') as typeof import('../src/desktop/update.tsx')

function Bits() {
  const update = useAppUpdate()
  const option = useUpdateMenuOption()
  return (
    <>
      <Text testID="ready">{update?.ready ?? 'none'}</Text>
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

afterEach(cleanup)

test('the dot and Restart to update follow the Rust side', async () => {
  startUpdates()
  await render(
    <ThemeProvider>
      <DesktopHostProvider value={desktopHost}>
        <Bits />
      </DesktopHostProvider>
    </ThemeProvider>,
  )
  await flush()
  // up to date: no dot, no option
  expect(rust.calls).toContain('update_state')
  expect(desktopHost.updates.get()).toEqual(rust.state)
  expect(screen.getByTestId('option').props.children).toBe('no option')

  // the Rust side installed 0.4.13 by itself, and says so
  await act(async () => {
    rust.heard?.({ payload: { current: '0.4.12', ready: '0.4.13', checkedAt: 2_000 } })
  })
  expect(screen.getByTestId('ready').props.children).toBe('0.4.13')
  expect(screen.getByTestId('option').props.children).toBe(
    'Restart to update | highsea 0.4.13 is ready. You have 0.4.12.',
  )

  // Restart to update only asks the Rust side to open the app again, where the page was
  await fireEvent.press(screen.getByRole('button', { name: 'Choose it' }))
  await flush()
  expect(rust.calls).toContain('update_restart')
  expect(kept.get('highsea:after-update')).toBe('/library?view=grid')
})
