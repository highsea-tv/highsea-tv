// SPDX-License-Identifier: AGPL-3.0-only
// The player's Quality menu (src/player/quality.ts; player.md › The Quality menu; streaming-quality.md
// › Part 1b), against the mock answering the contract as the toolbar puts the stream: at home every
// choice, Automatic playing the original; away only those at or under the 8 Mbit/s ceiling, with
// the line saying so; on mobile data Automatic at 720p; a choice is a new session at the same place,
// carried in the play request, and shows marked; with every transcode in use the failed state
// offers Play original quality; with a pointer its own panel; and on the TV its own dialog, focused
// on its first choice, a choice keeping the focus where it is, and Back closing it before anything
// else.
import { SEED } from '@highsea-tv/mock/films'
import { act, cleanup, fireEvent, screen, within } from '@testing-library/react-native'
import { router } from 'expo-router'
import { BackHandler, Dimensions } from 'react-native'
import type { FakeVideo } from './mock.ts'
import { flush, fresh, sent, server, signedIn, tvSignedIn } from './mock.ts'

type Toolbar = { quality?: string }
const toolbar = globalThis as { __formFactor?: string; __toolbar?: Toolbar }

jest.mock('../src/form-factor', () => ({
  formFactorOverride: () => (globalThis as { __formFactor?: string }).__formFactor ?? 'touch',
}))
jest.mock('../src/frame-channel.ts', () => ({
  ...jest.requireActual('../src/frame-channel.ts'),
  useFrameState: () => (globalThis as { __toolbar?: object }).__toolbar ?? {},
}))
jest.mock('../src/transport.ts', () => {
  const { MOCK_CLIP } = require('@highsea-tv/mock/play')
  return require('./mock.ts').transportModule({
    media: {
      clip: `/web/${MOCK_CLIP.clip}`,
      subtitles: `/web/${MOCK_CLIP.subtitles}`,
      hls: `/web/${MOCK_CLIP.hls}`,
      duration: MOCK_CLIP.duration,
    },
  })
})
// where the TV's screen sends focus
const focused: unknown[] = []
jest.mock('@highsea-tv/ui/tv', () => {
  const actual = jest.requireActual('@highsea-tv/ui/tv')
  return {
    ...actual,
    focusOn: (h: unknown) => {
      focused.push(h)
      actual.focusOn(h)
    },
  }
})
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
jest.mock('react-native-gesture-handler/ReanimatedSwipeable', () =>
  require('./mock.ts').swipeable(),
)
require('react-native-gesture-handler/jestSetup')

const video = () => require('expo-video') as FakeVideo
const player = () => {
  const p = video().players.at(-1)
  if (!p) throw new Error('no player made')
  return p as unknown as { at: (s: number) => void; currentTime: number }
}

beforeEach(() => {
  fresh()
  video().players.length = 0
  focused.length = 0
  jest.spyOn(BackHandler, 'addEventListener')
})
afterEach(async () => {
  await cleanup()
  delete toolbar.__formFactor
  delete toolbar.__toolbar
  jest.restoreAllMocks()
})

const FILM = SEED.film.id
/** Sprite Fright: a 4K version and a 1080p one. */
const TWO = 10222

/** Signs in, puts the stream where the toolbar's Quality says, and opens the player. */
async function playing(t: Toolbar = {}, film: number = FILM) {
  toolbar.__toolbar = t
  if (toolbar.__formFactor === 'tv') await tvSignedIn()
  else await signedIn()
  server().setState({ quality: t.quality ?? 'home' } as never)
  await act(() => router.navigate(`/play/${film}` as never))
  await flush(2000)
}

/** The labels of the radios in a scope, in order. */
const radios = (scope: Pick<typeof screen, 'getAllByRole'> = screen) =>
  scope.getAllByRole('radio').map((r) => r.props.accessibilityLabel as string)

const openQuality = async () => {
  // the phone's controls hide while playing: a tap brings them back
  const show = screen.queryByRole('button', { name: 'Show controls' })
  if (show) {
    await fireEvent.press(show)
    await flush()
  }
  await fireEvent.press(screen.getByRole('button', { name: 'Quality' }))
  await flush()
}

describe('the Quality menu on the phone', () => {
  test('at home: every choice, Automatic marked, playing the original', async () => {
    await playing()
    await openQuality()
    expect(radios()).toEqual([
      'Automatic',
      'Original',
      '20 Mbit/s · 1080p',
      '8 Mbit/s · 1080p',
      '4 Mbit/s · 720p',
      '2 Mbit/s · 480p',
    ])
    expect(screen.getByRole('radio', { name: 'Automatic' }).props.accessibilityState).toEqual({
      checked: true,
    })
    expect(screen.getByText('Playing the original, 4K.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Playback settings' })).toBeTruthy()
    expect(screen.queryByText(/sends up to/)).toBeNull()
  })

  test('a choice is a new session at the same place, then shows marked with what it plays', async () => {
    await playing()
    await act(async () => player().at(12))
    await flush()
    const sessions = () =>
      sent('/play').filter((q) => q.method === 'POST' && q.url.endsWith('/play'))
    const before = sessions().length
    await openQuality()
    await fireEvent.press(screen.getByRole('radio', { name: '4 Mbit/s · 720p' }))
    await flush(2000)
    expect(sessions().length).toBe(before + 1)
    // the choice goes in the play request; the first start named none (Automatic)
    const body = (q: { body?: unknown }) => JSON.parse(String(q.body ?? '{}'))
    expect(body(sessions()[0] ?? {}).quality).toBeUndefined()
    expect(body(sessions().at(-1) ?? {}).quality).toBe('4')
    // and it starts where the stream was
    expect(Math.round(body(sessions().at(-1) ?? {}).start)).toBe(12)
    expect(screen.getByRole('radio', { name: '4 Mbit/s · 720p' }).props.accessibilityState).toEqual(
      { checked: true },
    )
    expect(screen.getByText('Playing 720p at 4 Mbit/s.')).toBeTruthy()
    // the new session began where the old one was
    expect(Math.round(player().currentTime)).toBe(12)
  })

  test('two choices in quick succession: the first one’s session is stopped, the second plays', async () => {
    await playing()
    const posts = () => sent('/play').filter((q) => q.method === 'POST' && q.url.endsWith('/play'))
    const stops = () =>
      sent('/playback/sessions/')
        .filter((q) => q.method === 'DELETE')
        .map((q) => q.url)
    const before = { posts: posts().length, stops: stops().length }
    await openQuality()
    await fireEvent.press(screen.getByRole('radio', { name: '4 Mbit/s · 720p' }))
    await fireEvent.press(screen.getByRole('radio', { name: '2 Mbit/s · 480p' }))
    await flush(4000)
    expect(posts().length).toBe(before.posts + 2)
    // the first session, and the one the first choice was answered with, are both stopped
    expect(stops().length).toBe(before.stops + 2)
    expect(new Set(stops()).size).toBe(stops().length)
    expect(screen.getByRole('radio', { name: '2 Mbit/s · 480p' }).props.accessibilityState).toEqual(
      { checked: true },
    )
    expect(screen.getByText('Playing 480p at 2 Mbit/s.')).toBeTruthy()
  })

  test('a version picked in Version is named as the person’s own, so it’s never called lighter', async () => {
    await playing({ quality: 'away' }, TWO)
    const posts = () => sent('/play').filter((q) => q.method === 'POST' && q.url.endsWith('/play'))
    const body = (q: { body?: unknown }) => JSON.parse(String(q.body ?? '{}'))
    // the first start names nothing: the server sends its lighter version
    expect(body(posts().at(-1) ?? {}).versionPicked).toBeUndefined()
    const show = screen.queryByRole('button', { name: 'Show controls' })
    if (show) await fireEvent.press(show)
    await fireEvent.press(screen.getByRole('button', { name: 'Audio and subtitles' }))
    await flush()
    const other = screen
      .getAllByRole('radio')
      .find((r) => /4K/.test(String(r.props.accessibilityLabel)))
    if (!other) throw new Error('no 4K version')
    await fireEvent.press(other)
    await flush(3000)
    expect(body(posts().at(-1) ?? {})).toMatchObject({ versionPicked: true })
    expect(screen.queryByText(/lighter version/)).toBeNull()
  })

  test('away: only the choices at or under the ceiling, and it says why', async () => {
    await playing({ quality: 'away' })
    await openQuality()
    expect(radios()).toEqual([
      'Automatic',
      '8 Mbit/s · 1080p',
      '4 Mbit/s · 720p',
      '2 Mbit/s · 480p',
    ])
    expect(
      screen.getByText(
        'Playing 1080p at 8 Mbit/s. That’s the most this server sends away from home.',
      ),
    ).toBeTruthy()
    expect(screen.getByText('Away from home, this server sends up to 8 Mbit/s.')).toBeTruthy()
  })

  test('the play request names a phone; at home a film’s 1080p version plays, and it fits (HT-162)', async () => {
    await playing({}, TWO)
    const posts = () => sent('/play').filter((q) => q.method === 'POST' && q.url.endsWith('/play'))
    const body = (q: { body?: unknown }) => JSON.parse(String(q.body ?? '{}'))
    expect(body(posts()[0] ?? {})).toMatchObject({ device: 'phone' })
    await openQuality()
    expect(screen.getByText('Playing the original, 1080p. Fits this device.')).toBeTruthy()
    // Original by hand isn't held by the device: the person's own version, the 4K, in one play
    // request: the version the server sent back isn't started again
    const before = posts().length
    await fireEvent.press(screen.getByRole('radio', { name: 'Original' }))
    await flush(3000)
    expect(posts().length).toBe(before + 1)
    expect(body(posts().at(-1) ?? {})).toMatchObject({ device: 'phone', quality: 'original' })
    expect(screen.getByText('Playing the original, 4K.')).toBeTruthy()
    // and back to Automatic: the 1080p again, one request
    await fireEvent.press(screen.getByRole('radio', { name: 'Automatic' }))
    await flush(3000)
    expect(posts().length).toBe(before + 2)
    expect(screen.getByText('Playing the original, 1080p. Fits this device.')).toBeTruthy()
    // a bitrate by hand: a transcode of the person's own version, one request; the kind of
    // device was read as the title started, so a window grown mid-play (Split View let go) keeps it
    const grown = jest
      .spyOn(Dimensions, 'get')
      .mockReturnValue({ width: 1024, height: 1366, scale: 2, fontScale: 1 })
    await fireEvent.press(screen.getByRole('radio', { name: '4 Mbit/s · 720p' }))
    await flush(3000)
    grown.mockRestore()
    expect(posts().length).toBe(before + 3)
    expect(body(posts().at(-1) ?? {})).toMatchObject({ device: 'phone', quality: '4' })
  })

  test('away with two versions, Automatic says it plays a lighter one', async () => {
    await playing({ quality: 'away' }, TWO)
    await openQuality()
    expect(screen.getByText(/made from a lighter version of this film/)).toBeTruthy()
  })

  test('on mobile data, Automatic plays 720p, and a choice may go up to the ceiling', async () => {
    await playing({ quality: 'mobile' })
    await openQuality()
    expect(screen.getByText(/^Playing 720p at 4 Mbit\/s\. Lower on mobile data/)).toBeTruthy()
    expect(radios()).toContain('8 Mbit/s · 1080p')
  })

  test('every transcode in use: the failed state offers the original, which plays', async () => {
    await playing({ quality: 'busy' })
    expect(screen.getByText('This film didn’t start')).toBeTruthy()
    expect(
      screen.getByText(
        'The server is already converting as many films as it’s set to. The original plays as it is, but it may pause on a slow connection.',
      ),
    ).toBeTruthy()
    await fireEvent.press(screen.getByRole('button', { name: 'Play original quality' }))
    await flush(2000)
    expect(screen.queryByText('This film didn’t start')).toBeNull()
    await openQuality()
    // the original, outside the ceiling's choices, shows marked
    expect(screen.getByRole('radio', { name: 'Original' }).props.accessibilityState).toEqual({
      checked: true,
    })
  })

  test('Play original quality starts where the film was, not from the beginning', async () => {
    await playing({ quality: 'busy' })
    const posts = () => sent('/play').filter((q) => q.method === 'POST' && q.url.endsWith('/play'))
    await fireEvent.press(screen.getByRole('button', { name: 'Play original quality' }))
    await flush(2000)
    const body = JSON.parse(String(posts().at(-1)?.body ?? '{}'))
    expect(body.quality).toBe('original')
    // the refused start never played, so its place is the resume's, as the first start's was
    expect(body.start).toBeUndefined()
  })

  test('Original sent as a transcode, a slot having come free, marks Automatic', async () => {
    await playing({ quality: 'busy' })
    // a slot frees before the original is asked for: it's laid under the ceiling away
    server().setState({ quality: 'away' } as never)
    await fireEvent.press(screen.getByRole('button', { name: 'Play original quality' }))
    await flush(3000)
    await openQuality()
    expect(screen.getByRole('radio', { name: 'Automatic' }).props.accessibilityState).toEqual({
      checked: true,
    })
    expect(screen.queryByRole('radio', { name: 'Original' })).toBeNull()
    expect(screen.getByText(/^Playing 1080p at 8 Mbit\/s\./)).toBeTruthy()
  })

  test('a plain failure offers no original', async () => {
    await playing({})
    server().setState({ stream: 'failed' } as never)
    await act(() => router.navigate(`/play/${FILM}/start` as never))
    await flush(2000)
    expect(screen.getByText('This film didn’t start')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Play original quality' })).toBeNull()
  })
})

describe('the Quality menu with a pointer', () => {
  beforeEach(() => {
    toolbar.__formFactor = 'regular-pointer'
  })

  test('its own panel at the right, closed by Close', async () => {
    await playing()
    await openQuality()
    const panel = screen
      .getAllByLabelText('Quality')
      .find((n) => n.props.accessibilityRole === 'complementary')
    if (!panel) throw new Error('no panel')
    expect(within(panel).getByText('For this play')).toBeTruthy()
    expect(radios(within(panel))).toHaveLength(6)
    await fireEvent.press(within(panel).getByRole('button', { name: 'Close' }))
    await flush()
    expect(screen.queryByRole('radio', { name: 'Automatic' })).toBeNull()
  })

  test('Audio and subtitles has no Quality group: the menu has its own button', async () => {
    await playing()
    await fireEvent.press(screen.getByRole('button', { name: 'Audio and subtitles' }))
    await flush()
    expect(screen.queryByRole('radio', { name: '4 Mbit/s · 720p' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Quality' })).toBeTruthy()
  })

  test('Playback settings opens Settings › Playback', async () => {
    await playing()
    await openQuality()
    const push = jest.spyOn(router, 'push')
    await fireEvent.press(screen.getByRole('button', { name: 'Playback settings' }))
    expect(push).toHaveBeenCalledWith('/settings?section=playback')
  })
})

describe('the Quality menu on the TV', () => {
  beforeEach(() => {
    toolbar.__formFactor = 'tv'
  })

  const focus = async (el: unknown) => {
    await fireEvent(el as never, 'focus')
    await flush()
  }

  const back = async () => {
    const listener = jest.mocked(BackHandler.addEventListener).mock.calls.at(-1)?.[1] as
      | (() => boolean | null | undefined)
      | undefined
    await act(() => void listener?.())
    await flush()
  }

  /** The label (or role) of the element the screen last sent the focus to. */
  /**
   * The label of the element the screen last sent the focus to: focusOn is handed the focus
   * stop's own instance (ui/tv's Pressable), which carries its accessibility props.
   */
  const focusedOn = () => {
    const h = focused.at(-1) as { props?: { accessibilityLabel?: string } } | undefined
    return h?.props?.accessibilityLabel ?? null
  }

  test('the play request names the TV, which has no cap (HT-162)', async () => {
    await playing({}, TWO)
    const posts = sent('/play').filter((q) => q.method === 'POST' && q.url.endsWith('/play'))
    expect(JSON.parse(String(posts[0]?.body ?? '{}'))).toMatchObject({ device: 'tv' })
    await openQuality()
    expect(screen.getByText('Playing the original, 4K.')).toBeTruthy()
  })

  test('its own dialog: focus on its first choice, kept on a choice, and Back closes it', async () => {
    await playing({ quality: 'away' })
    expect(focusedOn()).toBe('Position')
    await openQuality()
    await flush(100)
    expect(focusedOn()).toBe('Automatic')
    expect(radios()).toEqual([
      'Automatic',
      '8 Mbit/s · 1080p',
      '4 Mbit/s · 720p',
      '2 Mbit/s · 480p',
    ])
    // a choice is pressed where the focus is, as the remote's OK presses it
    await focus(screen.getByRole('radio', { name: '2 Mbit/s · 480p' }))
    const asked = focused.length
    await fireEvent.press(screen.getByRole('radio', { name: '2 Mbit/s · 480p' }))
    await flush(2000)
    // the dialog stays, its choice marked, and the screen sent the focus nowhere else
    expect(screen.getByRole('radio', { name: '2 Mbit/s · 480p' }).props.accessibilityState).toEqual(
      { checked: true },
    )
    expect(focused.length).toBe(asked)
    // Back closes it, and the scrubber takes the focus again, as after Audio and subtitles
    await back()
    expect(screen.queryByRole('radio', { name: 'Automatic' })).toBeNull()
    expect(focusedOn()).toBe('Position')
  })

  test('a failure closes the open dialog, and its message takes the focus', async () => {
    await playing({ quality: 'away' })
    await openQuality()
    await flush(100)
    expect(focusedOn()).toBe('Automatic')
    // every transcode taken: the next session, a choice's, is refused
    server().setState({ quality: 'busy' } as never)
    await fireEvent.press(screen.getByRole('radio', { name: '4 Mbit/s · 720p' }))
    await flush(3000)
    expect(screen.getByText('This film didn’t start')).toBeTruthy()
    expect(screen.queryByRole('radio', { name: 'Automatic' })).toBeNull()
    expect(focusedOn()).toBe('Play original quality')
  })

  test('after the original plays from the failed state, the scrubber has the focus', async () => {
    await playing({ quality: 'away' })
    await openQuality()
    await flush(100)
    server().setState({ quality: 'busy' } as never)
    await fireEvent.press(screen.getByRole('radio', { name: '4 Mbit/s · 720p' }))
    await flush(3000)
    expect(focusedOn()).toBe('Play original quality')
    await fireEvent.press(screen.getByRole('button', { name: 'Play original quality' }))
    await flush(3000)
    expect(screen.queryByText('This film didn’t start')).toBeNull()
    expect(focusedOn()).toBe('Position')
    // the original, past the ceiling, shows marked
    await openQuality()
    await flush(100)
    expect(screen.getByRole('radio', { name: 'Original' }).props.accessibilityState).toEqual({
      checked: true,
    })
  })

  test('the failed state’s Play original quality comes first', async () => {
    await playing({ quality: 'busy' })
    const buttons = screen
      .getAllByRole('button')
      .map((b) => b.props.accessibilityLabel ?? '')
      .filter((l: string) => ['Play original quality', 'Try again', 'Back'].includes(l))
    expect(buttons).toEqual(['Play original quality', 'Try again', 'Back'])
  })
})
