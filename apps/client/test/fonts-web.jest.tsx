// SPDX-License-Identifier: AGPL-3.0-only
// The web's brand faces (src/fonts.web.ts) as the desktop app's WebKit loads them at its start
// (HT-180): the faces useFonts adds load when asked one by one, while the set's own load(), the one
// useFonts waits on, never settles. The client mustn't wait on that promise.
import { act, renderHook } from '@testing-library/react-native'

jest.mock('expo-font', () => ({ useFonts: () => [false, null] }))

type Face = { family: string; status: string; load: () => Promise<Face> }

/** document.fonts with the brand's faces, `unloaded`; those in `never` don't load when asked. */
function fakeFonts(never: string[] = []) {
  const faces: Face[] = [
    'Geist-Regular',
    'Geist-Medium',
    'Geist-SemiBold',
    'GeistMono-Regular',
    'GeistMono-Medium',
  ].map((family) => {
    const face: Face = {
      family: `"${family}"`,
      status: 'unloaded',
      load: () => {
        face.status = 'loading'
        if (never.includes(family)) return new Promise<Face>(() => {})
        return Promise.resolve().then(() => {
          face.status = 'loaded'
          return face
        })
      },
    }
    return face
  })
  ;(globalThis as { document?: unknown }).document = {
    fonts: { [Symbol.iterator]: () => faces[Symbol.iterator](), load: () => new Promise(() => {}) },
  }
  return faces
}

const { useBrandFonts } = require('../src/fonts.web.ts') as typeof import('../src/fonts.web.ts')
/** fonts.web.ts's bound on the wait; it isn't exported, since its native side has no such wait. */
const FACES_WAIT_MS = 3_000

beforeEach(() => jest.useFakeTimers())
afterEach(() => {
  delete (globalThis as { document?: unknown }).document
})

test('the faces are ready once each has loaded, not when the set’s load() settles', async () => {
  const faces = fakeFonts()
  const { result } = await renderHook(() => useBrandFonts())
  expect(result.current).toBe(false)
  await act(async () => {
    await jest.advanceTimersByTimeAsync(200)
  })
  expect(faces.every((f) => f.status === 'loaded')).toBe(true)
  expect(result.current).toBe(true)
})

test('a face that never loads holds the client for FACES_WAIT_MS at most', async () => {
  fakeFonts(['GeistMono-Medium'])
  const { result } = await renderHook(() => useBrandFonts())
  await act(async () => {
    await jest.advanceTimersByTimeAsync(FACES_WAIT_MS - 100)
  })
  expect(result.current).toBe(false)
  await act(async () => {
    await jest.advanceTimersByTimeAsync(200)
  })
  expect(result.current).toBe(true)
})
