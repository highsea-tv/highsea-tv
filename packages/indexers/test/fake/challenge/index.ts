// SPDX-License-Identifier: AGPL-3.0-only
// The solver's fakes: a site behind a browser check (site.ts) and a launcher that starts the fake
// browser process (browser-process.ts) in place of the image's Chromium.
import { type ChildProcess, spawn } from 'node:child_process'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import type { ChallengeMarkers } from '@highsea-tv/schemas/challenges'
import type { Launcher, LaunchOptions } from '../../../src/challenge/browser.ts'
import { challengeSite, type SiteContent, type SiteMode } from './site.ts'

export { challengeSite, FAKE_BROWSER_UA, FAKE_CLEARANCE, type SiteMode } from './site.ts'

const SCRIPT = join(import.meta.dirname, 'browser-process.ts')

/** The fake site on loopback, its mode changeable while it runs. */
export async function startChallengeSite(initial: SiteMode = 'managed', content?: SiteContent) {
  let mode = initial
  const site = challengeSite(() => mode, content)
  const server = http.createServer(site.handle)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${port}`,
    hits: site.hits,
    setMode(m: SiteMode) {
      mode = m
    },
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections()
        server.close(() => r())
      }),
  }
}

/**
 * An upstream that takes a connection and never ends its side, as the dead upstreams behind the
 * NAS's stuck tunnels did (HT-142): `allowHalfOpen` keeps Node from ending it when the far side
 * does (https://nodejs.org/api/net.html#netcreateserveroptions-connectionlistener).
 */
export async function startStuckUpstream() {
  const sockets = new Set<net.Socket>()
  const server = net.createServer({ allowHalfOpen: true }, (s) => {
    sockets.add(s)
    s.on('error', () => {})
    s.resume()
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()))
  return {
    port: (server.address() as AddressInfo).port,
    connections: () => sockets.size,
    close: () =>
      new Promise<void>((r) => {
        for (const s of sockets) s.destroy()
        server.close(() => r())
      }),
  }
}

/**
 * A launcher whose browser is the fake process; `behaviour` is FAKE_BROWSER, `slowMs`
 * FAKE_BROWSER_SLOW_MS and `tunnelTo` FAKE_BROWSER_TUNNEL (see the script). `noSandbox` is what
 * the launcher says of the kernel, as `Launcher.noSandbox`.
 */
export function fakeLauncher(
  options: {
    behaviour?: 'silent' | 'needs-no-sandbox'
    unavailable?: string | null
    slowMs?: number
    tunnelTo?: number
    noSandbox?: string | null
  } = {},
) {
  const launches: LaunchOptions[] = []
  const running = new Set<ChildProcess>()
  const launcher: Launcher = {
    unavailable: async () => options.unavailable ?? null,
    ...(options.noSandbox !== undefined
      ? { noSandbox: async () => options.noSandbox ?? null }
      : {}),
    async launch(o) {
      launches.push(o)
      const proc = spawn(
        process.execPath,
        [
          SCRIPT,
          `--proxy-server=http://127.0.0.1:${o.proxyPort}`,
          ...(o.sandbox ? [] : ['--no-sandbox']),
        ],
        {
          stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
          env: {
            ...process.env,
            FAKE_BROWSER: options.behaviour ?? '',
            FAKE_BROWSER_SLOW_MS: String(options.slowMs ?? 0),
            FAKE_BROWSER_TUNNEL: String(options.tunnelTo ?? 0),
          },
        },
      )
      running.add(proc)
      proc.on('exit', () => running.delete(proc))
      return {
        toBrowser: proc.stdio[3] as Writable,
        fromBrowser: proc.stdio[4] as Readable,
        process: proc,
        stderr: () => '',
        async stop() {
          if (proc.exitCode === null && proc.signalCode === null) {
            const gone = new Promise((r) => proc.once('exit', r))
            proc.kill('SIGKILL')
            await gone
          }
        },
      }
    },
  }
  return { launcher, launches, running: () => running.size }
}

/** Cloudflare's markers as the catalog ships them, with a quick click for the tests. */
export function testMarkers(overrides: Partial<ChallengeMarkers> = {}): ChallengeMarkers {
  return {
    id: 'cloudflare',
    version: '1.0.0',
    minEngineVersion: '1.0.0',
    name: 'Cloudflare',
    detect: {
      headers: [{ name: 'cf-mitigated', value: 'challenge' }],
      titles: ['Just a moment...', 'Just a moment…'],
      scripts: ['/cdn-cgi/challenge-platform/'],
      elementIds: ['challenge-running', 'challenge-stage'],
    },
    click: { frame: 'challenges.cloudflare.com', offsetX: 30, afterMs: 300, everyMs: 1000 },
    clearance: { cookies: ['cf_clearance'] },
    hosts: ['challenges.cloudflare.com'],
    captchas: [
      { name: 'an hCaptcha', pattern: 'hcaptcha.com/1/api.js' },
      { name: 'an hCaptcha', pattern: 'class="h-captcha"' },
      { name: 'a Cloudflare Turnstile captcha', pattern: 'challenges.cloudflare.com/turnstile' },
    ],
    blocks: { titles: [], texts: ['used Cloudflare to restrict access', 'Error 1020'] },
    sources: ['https://developers.cloudflare.com/'],
    ...overrides,
  } as ChallengeMarkers
}
