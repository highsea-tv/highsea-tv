// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { validateChallengeMarkers } from '@highsea-tv/schemas/challenges'
import {
  CHROME_NAVIGATION_ORDER,
  challengeOf,
  cookieFor,
  cookieHeader,
  isPassed,
  replayHeaders,
} from '../../src/challenge/detect.ts'

// the markers exactly as the catalog ships them
const raw = Bun.YAML.parse(
  readFileSync(
    join(import.meta.dir, '../../../../catalog/challenges/definitions/cloudflare.yaml'),
    'utf8',
  ),
)
const parsed = validateChallengeMarkers(raw)
if (!parsed.ok) throw new Error('cloudflare.yaml doesn’t validate')
const cloudflare = parsed.definition
const markers = [cloudflare]
const html = (extra: Record<string, string> = {}) =>
  new Headers({ 'content-type': 'text/html', ...extra })

describe('challengeOf', () => {
  test('a challenge page by its header, whatever it says', () => {
    const found = challengeOf(403, html({ 'cf-mitigated': 'challenge' }), '', markers)
    expect(found?.kind).toBe('page')
    expect(found && 'service' in found ? found.service : null).toBe('Cloudflare')
  })

  test('by its title only with its own script or element: a title alone is not enough', () => {
    const title = '<title>Just a moment...</title>'
    expect(challengeOf(503, html(), title, markers)).toBeNull()
    expect(
      challengeOf(503, html(), `${title}<script src="/cdn-cgi/challenge-platform/x.js">`, markers)
        ?.kind,
    ).toBe('page')
    expect(challengeOf(503, html(), `${title}<div id="challenge-stage">`, markers)?.kind).toBe(
      'page',
    )
  })

  test('a captcha waits for a person, on an error page', () => {
    expect(
      challengeOf(403, html(), '<script src="https://js.hcaptcha.com/1/api.js">', markers),
    ).toEqual({ kind: 'captcha', name: 'an hCaptcha' })
  })

  test('a site’s own page may carry a widget beside its results; verify asks for any page', () => {
    const body =
      '<table></table><script src="https://challenges.cloudflare.com/turnstile/v0/api.js">'
    expect(challengeOf(200, html(), body, markers)).toBeNull()
    expect(challengeOf(200, html(), body, markers, { anyPage: true })).toEqual({
      kind: 'captcha',
      name: 'a Cloudflare Turnstile captcha',
    })
  })

  test('the challenge page’s own widget is the challenge, not a captcha', () => {
    const body = '<script src="https://challenges.cloudflare.com/turnstile/v0/api.js">'
    expect(challengeOf(403, html({ 'cf-mitigated': 'challenge' }), body, markers)?.kind).toBe(
      'page',
    )
  })

  test('error 1020 is a refusal', () => {
    expect(
      challengeOf(
        403,
        html(),
        '<h1>Error 1020</h1> example.com used Cloudflare to restrict access',
        markers,
      ),
    ).toEqual({ kind: 'block', service: 'Cloudflare' })
  })

  test('an answer that isn’t a page is never one', () => {
    expect(
      challengeOf(
        403,
        new Headers({ 'content-type': 'application/json' }),
        '{"t":"hcaptcha.com/1/api.js"}',
        markers,
      ),
    ).toBeNull()
  })
})

describe('a solve', () => {
  const passed = {
    title: 'Results',
    documentStatus: 200,
    documentChallenged: false,
    hasClearance: true,
  }
  test('passes with the clearance set, off the challenge’s page, on an answer that isn’t one', () => {
    expect(isPassed(passed, cloudflare)).toBe(true)
    expect(isPassed({ ...passed, hasClearance: false }, cloudflare)).toBe(false)
    expect(isPassed({ ...passed, title: 'Just a moment...' }, cloudflare)).toBe(false)
    expect(isPassed({ ...passed, documentChallenged: true }, cloudflare)).toBe(false)
    expect(isPassed({ ...passed, documentStatus: 403 }, cloudflare)).toBe(false)
  })
})

describe('the headers sent again', () => {
  test('in Chrome’s order, without what fetch sets or the solve’s form carried', () => {
    const sent = replayHeaders([
      ['accept-language', 'en-US'],
      ['Cookie', 'x=1'],
      ['user-agent', 'UA'],
      [':authority', 'site'],
      ['sec-ch-ua-platform', '"Linux"'],
      ['sec-ch-ua-arch', '"x86"'],
      ['content-type', 'application/x-www-form-urlencoded'],
      ['origin', 'https://site'],
      ['referer', 'https://site/challenge'],
      ['sec-ch-ua', '"Chromium"'],
      ['accept', 'text/html'],
      ['accept-encoding', 'gzip'],
    ])
    expect(sent.map(([k]) => k)).toEqual([
      'sec-ch-ua',
      'sec-ch-ua-platform',
      'sec-ch-ua-arch',
      'user-agent',
      'accept',
      'accept-language',
    ])
    expect(CHROME_NAVIGATION_ORDER[0]).toBe('sec-ch-ua')
  })

  test('cookies join the request’s own, the solve’s winning', () => {
    expect(cookieHeader([{ name: 'cf_clearance', value: 'new' }], 'a=1; cf_clearance=old')).toBe(
      'a=1; cf_clearance=new',
    )
    expect(cookieFor({ domain: '.example.com' }, 'www.example.com')).toBe(true)
    expect(cookieFor({ domain: 'example.com' }, 'badexample.com')).toBe(false)
  })
})
