// SPDX-License-Identifier: AGPL-3.0-only
// The kind of device each client names in its play request (HT-162), from the form factor's input
// and the window's shorter side against the layout's one width rule (768).
import { describe, expect, test } from 'bun:test'
import { deviceClass } from '../src/device-class.ts'

const at = (width: number, height: number) => ({ width, height })

describe('the kind of device a play names', () => {
  test('the app: a phone either way round, a tablet, the Apple TV', () => {
    // iPhone 15 upright and on its side, as the player turns it
    expect(deviceClass({ input: 'touch', app: 'native', window: at(393, 852) })).toBe('phone')
    expect(deviceClass({ input: 'touch', app: 'native', window: at(852, 393) })).toBe('phone')
    // iPad Air 11" upright and on its side; an iPad mini is 744 wide upright, so a phone, as
    // its portrait layout is
    expect(deviceClass({ input: 'touch', app: 'native', window: at(820, 1180) })).toBe('tablet')
    expect(deviceClass({ input: 'touch', app: 'native', window: at(1180, 820) })).toBe('tablet')
    expect(deviceClass({ input: 'touch', app: 'native', window: at(744, 1133) })).toBe('phone')
    // the Apple TV, at its 1080p reference
    expect(deviceClass({ input: 'tv', app: 'native', window: at(1920, 1080) })).toBe('tv')
  })

  test('the desktop app, whatever its window', () => {
    expect(deviceClass({ input: 'pointer', app: 'desktop', window: at(1440, 900) })).toBe('desktop')
    expect(deviceClass({ input: 'pointer', app: 'desktop', window: at(500, 400) })).toBe('desktop')
  })

  test('the web: a phone’s browser is small, a laptop’s and a tablet’s large', () => {
    expect(deviceClass({ input: 'touch', app: 'web', window: at(390, 664) })).toBe('web-small')
    expect(deviceClass({ input: 'touch', app: 'web', window: at(844, 340) })).toBe('web-small')
    // a laptop at 150%: as short in CSS pixels, but its pointer is fine
    expect(deviceClass({ input: 'pointer', app: 'web', window: at(1280, 650) })).toBe('web-large')
    expect(deviceClass({ input: 'pointer', app: 'web', window: at(600, 500) })).toBe('web-large')
    // an iPad's browser
    expect(deviceClass({ input: 'touch', app: 'web', window: at(1024, 1300) })).toBe('web-large')
  })

  test('a window not measured yet (0 by 0): no kind in the app, so no cap; the web is the larger', () => {
    expect(deviceClass({ input: 'touch', app: 'web', window: at(0, 0) })).toBe('web-large')
    expect(deviceClass({ input: 'touch', app: 'native', window: at(0, 0) })).toBeUndefined()
  })

  test('Safari on an iPad is the larger web, unlike the iPad app (a known difference)', () => {
    expect(deviceClass({ input: 'touch', app: 'web', window: at(820, 1180) })).toBe('web-large')
    expect(deviceClass({ input: 'touch', app: 'native', window: at(820, 1180) })).toBe('tablet')
  })
})
