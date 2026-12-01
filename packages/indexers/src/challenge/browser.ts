// SPDX-License-Identifier: AGPL-3.0-only
// Starting and stopping the solver's browser (ADR 0071; docs/plans/indexer-challenges.md › Security):
// Debian's Chromium (answer 1), headed on Xvfb's virtual display, since X0 found headless failed
// 1337x's check every time and headed passed every time (answer 2), driven over
// `--remote-debugging-pipe`, never a port (answer 3).
//
// Both run as the browser's own user, `highsea-browser`, which can't read `/config` (answer 6).
// The server switches to it with the image's helper, a copy of setpriv(1) holding CAP_SETUID and
// CAP_SETGID (the Dockerfile says why): it works where the entrypoint drops to the PUID user and
// where the Synology package starts the container as its own user, since Docker's default
// capabilities include both
// (https://docs.docker.com/engine/containers/run/#runtime-privilege-and-linux-capabilities). It
// clears every supplementary group and the inheritable and ambient sets, so nothing the server
// holds (CAP_NET_ADMIN for the VPN) reaches the browser, and the browser's execve keeps no
// capability (capabilities(7), "Transformation of capabilities during execve()"). Where the switch
// is refused, the browser doesn't start: it never falls back to the server's own user.
//
// The server's user can't signal another user's processes (kill(2), EPERM), so the browser is
// stopped through the same helper: `kill -KILL -1` as `highsea-browser` ends every process of that
// user (kill(2): "If pid equals -1, then sig is sent to every process for which the calling process
// has permission to send signals"), the browser, its renderers and Xvfb, and tini reaps them. Its
// profile, a fresh folder in /tmp, is removed the same way.
import { type ChildProcess, execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { Readable, Writable } from 'node:stream'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** A browser started: its protocol's two pipes and how to end it. */
export type Started = {
  toBrowser: Writable
  fromBrowser: Readable
  /** The browser's own process, to notice it ending. */
  process: ChildProcess
  /** Its stderr's last lines, for the log when it doesn't answer. */
  stderr(): string
  /** Kills it and everything it started, and removes its profile. Safe to call twice. */
  stop(): Promise<void>
}

export type LaunchOptions = {
  /** The browser's proxy, `127.0.0.1:{port}`. */
  proxyPort: number
  /** Whether to keep Chromium's own sandbox (where the host allows it). */
  sandbox: boolean
}

/** What starts a browser. The image's Chromium in production; tests pass a fake browser process. */
export type Launcher = {
  /** Why this server can't start the browser at all, or null. Checked once, at the first challenge. */
  unavailable(): Promise<string | null>
  launch(options: LaunchOptions): Promise<Started>
}

/** Where Debian's packages put them, and the image's helper (Dockerfile). */
export const CHROMIUM = '/usr/lib/chromium/chromium'
export const XVFB = '/usr/bin/Xvfb'
export const HELPER = '/usr/local/lib/highsea/setpriv-browser'
export const BROWSER_USER = 'highsea-browser'

/** The language the browser speaks, so the challenge's titles are English ones (the markers'). */
export const BROWSER_LANG = 'en-US'

/** The viewport, a common laptop size (FlareSolverr's 1920×1080 is rarer on laptops). */
const SCREEN = { width: 1366, height: 768 }

/**
 * Chromium's switches. Each is in Chromium's own list
 * (https://chromium.googlesource.com/chromium/src/+/HEAD/content/public/common/content_switches.cc,
 * chrome/common/chrome_switches.cc, and Debian's /etc/chromium.d):
 * - `--remote-debugging-pipe`: the protocol over fds 3 and 4, never a port;
 * - `--user-data-dir`: a fresh profile; `--no-first-run`, `--no-default-browser-check`,
 *   `--disable-sync`, `--disable-background-networking`, `--disable-component-update`,
 *   `--disable-default-apps`, `--disable-extensions`, `--disable-pings`: nothing of Google's
 *   services, no extensions, no first-run pages;
 * - `--disable-blink-features=AutomationControlled`: over the pipe Blink sets navigator.webdriver,
 *   which X0 read as true without it and false with it (FlareSolverr's undetected-chromedriver
 *   passes the same);
 * - `--proxy-server` and `--proxy-bypass-list=<-loopback>`: every connection through the proxy,
 *   loopback included (net/docs/proxy.md);
 * - `--force-webrtc-ip-handling-policy=disable_non_proxied_udp` and `--disable-quic`: no UDP around
 *   the proxy (X0 saw the challenge try STUN);
 * - `--disable-dev-shm-usage`: Docker's /dev/shm is 64 MB, and Debian's own wrapper adds it below
 *   3.8 GB (/etc/chromium.d/dev-shm);
 * - `--no-sandbox` only where the sandbox can't start: under Docker's default seccomp profile, which
 *   denies the namespaces it needs (https://docs.docker.com/engine/security/seccomp/; X0).
 */
export function chromiumArgs(profile: string, options: LaunchOptions): string[] {
  return [
    '--remote-debugging-pipe',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-sync',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-default-apps',
    '--disable-extensions',
    '--disable-pings',
    '--password-store=basic',
    `--lang=${BROWSER_LANG}`,
    `--window-size=${SCREEN.width},${SCREEN.height}`,
    '--disable-blink-features=AutomationControlled',
    `--proxy-server=http://127.0.0.1:${options.proxyPort}`,
    '--proxy-bypass-list=<-loopback>',
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-quic',
    '--disable-dev-shm-usage',
    ...(options.sandbox ? [] : ['--no-sandbox']),
    'about:blank',
  ]
}

/** The helper's switch to the browser's user: no groups, no capabilities carried over. */
const asBrowserUser = (user: string) => [
  `--reuid=${user}`,
  `--regid=${user}`,
  '--clear-groups',
  '--inh-caps=-all',
  '--ambient-caps=-all',
  '--',
]

const tail = (lines: string[]) => lines.join('').slice(-1200)

/** The image's Chromium on Xvfb, as `highsea-browser`, through the helper. */
export function chromiumLauncher(
  paths: { chromium?: string; xvfb?: string; helper?: string; user?: string } = {},
): Launcher {
  const chromium = paths.chromium ?? CHROMIUM
  const xvfb = paths.xvfb ?? XVFB
  const helper = paths.helper ?? HELPER
  const user = paths.user ?? BROWSER_USER
  const as = (program: string, args: string[]) =>
    [helper, [...asBrowserUser(user), program, ...args]] as const

  /** Ends every process of the browser's user, and removes a profile. */
  async function sweep(profile: string | null): Promise<void> {
    try {
      await run(...as('/bin/kill', ['-KILL', '-1']), { timeout: 5000 })
    } catch {
      // nothing left to kill answers with an error too
    }
    if (profile)
      try {
        await run(...as('/bin/rm', ['-rf', '--', profile]), { timeout: 10_000 })
      } catch {}
  }

  return {
    async unavailable() {
      if (process.platform !== 'linux') return 'its browser runs only in highsea’s Linux image'
      if (!existsSync(chromium) || !existsSync(xvfb)) return 'its browser isn’t installed here'
      if (!existsSync(helper)) return 'its browser’s own user can’t be switched to here'
      try {
        // the switch itself, once: a host that drops CAP_SETUID or CAP_SETGID refuses it
        await run(...as('/bin/true', []), { timeout: 5000 })
      } catch {
        return 'this container doesn’t let it start its browser as the browser’s own user'
      }
      return null
    },

    async launch(options) {
      // a profile of its own each start, made by the browser itself in /tmp
      const profile = `/tmp/highsea-browser-${randomBytes(8).toString('hex')}`
      // Xvfb picks a free display and writes its number to fd 3 (Xserver(1), -displayfd)
      const [h, args] = as(xvfb, [
        '-displayfd',
        '3',
        '-screen',
        '0',
        `${SCREEN.width}x${SCREEN.height}x24`,
        '-nolisten',
        'tcp',
        '-nolisten',
        'unix',
      ])
      // -nolisten unix keeps the abstract socket only (Xserver(1)); Linux's abstract sockets need no file
      const x = spawn(h, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe'], detached: true })
      const display = await new Promise<string>((resolve, reject) => {
        let got = ''
        const timer = setTimeout(() => reject(new Error('Xvfb didn’t start.')), 10_000)
        ;(x.stdio[3] as Readable).on('data', (d: Buffer) => {
          got += d.toString()
          if (got.includes('\n')) {
            clearTimeout(timer)
            resolve(`:${got.trim()}`)
          }
        })
        x.on('exit', () => {
          clearTimeout(timer)
          reject(new Error('Xvfb didn’t start.'))
        })
      }).catch(async (e) => {
        await sweep(null)
        throw e
      })
      // only what the browser needs: nothing of the server's own environment reaches it
      const env = {
        PATH: '/usr/bin:/bin',
        HOME: profile,
        LANG: 'en_US.UTF-8',
        DISPLAY: display,
      } as Record<string, string> as unknown as NodeJS.ProcessEnv
      const [hc, cargs] = as(chromium, chromiumArgs(profile, options))
      const proc = spawn(hc, cargs, {
        env,
        detached: true,
        stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
      })
      const stderr: string[] = []
      proc.stderr?.setEncoding('utf8')
      proc.stderr?.on('data', (d: string) => {
        stderr.push(d)
        if (stderr.length > 100) stderr.shift()
      })
      let stopped: Promise<void> | null = null
      return {
        toBrowser: proc.stdio[3] as Writable,
        fromBrowser: proc.stdio[4] as Readable,
        process: proc,
        stderr: () => tail(stderr),
        stop() {
          stopped ??= sweep(profile)
          return stopped
        },
      }
    },
  }
}
