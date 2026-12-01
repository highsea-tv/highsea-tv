// SPDX-License-Identifier: AGPL-3.0-only
// X0's proof (docs/plans/indexer-challenges.md): does a clearance that a browser highsea starts
// earn on 1337x.to carry searches from the same address through the engine's own send()? Runs only
// inside the throwaway image beside it (README.md), never in the server; X1 replaces it.
//
//   node scripts/challenge-proof/proof.ts solve   --mode headed|headless|headless-ua [--searches 3]
//   node scripts/challenge-proof/proof.ts sandbox  (offline: chrome://sandbox, as root and not)
//   node scripts/challenge-proof/proof.ts headers  (offline: header orders, navigator.webdriver)
//   node scripts/challenge-proof/proof.ts watch   --hours 6 --every 30  (spaced checks over hours)
//
// Every line it prints is JSON with no cookie value, clearance or address: only names, lengths,
// statuses, times and sizes.

import { type ChildProcess, execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Readable, Writable } from 'node:stream'
import { parseArgs } from 'node:util'
import { checkStatus, type IndexerError, send } from '../../packages/indexers/src/http.ts'
import { Cdp, type CdpEvent } from './cdp.ts'
import {
  cookieHeader,
  isChallengeAnswer,
  isChallengeTitle,
  isPassed,
  pageTitle,
  parse1337xSearch,
  parseBrands,
  replayHeaders,
} from './detect.ts'

const SITE = 'https://1337x.to'
const QUERIES = [
  'sintel',
  'big buck bunny',
  'tears of steel',
  'elephants dream',
  'cosmos laundromat',
]
const searchUrl = (q: string) => `${SITE}/search/${encodeURIComponent(q)}/1/`
/** The plan's limit for one solve (What they converge on, 6). */
const SOLVE_MS = 60_000
const CHROMIUM = '/usr/lib/chromium/chromium'

type Mode = 'headed' | 'headless' | 'headless-ua'

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: {
    mode: { type: 'string', default: 'headed' },
    searches: { type: 'string', default: '3' },
    gap: { type: 'string', default: '8' },
    hours: { type: 'string', default: '6' },
    every: { type: 'string', default: '30' },
    shm: { type: 'string', default: 'tmp' },
    sandbox: { type: 'string', default: 'off' },
    brands: { type: 'string' },
  },
})

const log = (o: Record<string, unknown>) =>
  console.log(JSON.stringify({ at: new Date().toISOString(), ...o }))
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

// --- the processes: Xvfb, Chromium, and their memory ---------------------------------------------

function startXvfb(): ChildProcess {
  // Xvfb(1): a virtual framebuffer X server; -nolisten tcp keeps it to its local socket
  const x = spawn('Xvfb', [':99', '-screen', '0', '1366x768x24', '-nolisten', 'tcp'], {
    stdio: 'ignore',
  })
  return x
}

async function waitFor(path: string, ms: number): Promise<void> {
  const until = Date.now() + ms
  while (!existsSync(path)) {
    if (Date.now() > until) throw new Error(`${path} didn't appear`)
    await sleep(50)
  }
}

function browserUser(): { uid: number; gid: number } {
  const line = readFileSync('/etc/passwd', 'utf8')
    .split('\n')
    .find((l) => l.startsWith('highsea-browser:'))
  const [, , uid, gid] = line?.split(':') ?? []
  return { uid: Number(uid), gid: Number(gid) }
}

type Browser = {
  proc: ChildProcess
  cdp: Cdp
  profile: string
  startMs: number
  stderr: string[]
  close(): Promise<void>
}

async function launch(
  mode: Mode,
  opts: { asRoot?: boolean; sandbox?: boolean; shm?: 'tmp' | 'dev'; automationFlag?: boolean } = {},
): Promise<Browser> {
  const started = Date.now()
  const user = opts.asRoot ? { uid: 0, gid: 0 } : browserUser()
  // a fresh profile each launch, owned by the browser's user, removed when it closes (answer 6)
  const profile = mkdtempSync(join(tmpdir(), 'x0-profile-'))
  execFileSync('chown', [`${user.uid}:${user.gid}`, profile])
  const args = [
    '--remote-debugging-pipe',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-pings',
    '--lang=en-US',
    '--window-size=1366,768',
    // `--remote-debugging-pipe` turns on Blink's AutomationControlled feature, which sets
    // navigator.webdriver (content/child/runtime_features.cc); FlareSolverr's undetected-chromedriver
    // turns it off the same way
    ...(opts.automationFlag === false ? [] : ['--disable-blink-features=AutomationControlled']),
    // no UDP around a proxy, no QUIC (the plan's Its network)
    '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
    '--disable-quic',
  ]
  // Docker's /dev/shm is 64 MB by default; Debian's own wrapper adds this flag below 3.8 GB
  // (/etc/chromium.d/dev-shm)
  if ((opts.shm ?? 'tmp') === 'tmp') args.push('--disable-dev-shm-usage')
  if (!opts.sandbox) args.push('--no-sandbox')
  if (mode !== 'headed') args.push('--headless')
  args.push('about:blank')
  const env: Record<string, string> = {
    PATH: '/usr/bin:/bin',
    HOME: profile,
    LANG: 'en_US.UTF-8',
  }
  if (mode === 'headed') env.DISPLAY = ':99'
  const proc = spawn(CHROMIUM, args, {
    uid: user.uid,
    gid: user.gid,
    env,
    detached: true, // its own process group, killed whole (the plan's Its lifetime)
    stdio: ['ignore', 'ignore', 'pipe', 'pipe', 'pipe'],
  })
  const stderr: string[] = []
  proc.stderr?.setEncoding('utf8')
  proc.stderr?.on('data', (d: string) => {
    stderr.push(d)
    if (stderr.length > 200) stderr.shift()
  })
  const cdp = new Cdp(proc.stdio[3] as Writable, proc.stdio[4] as Readable)
  const answered = await Promise.race([
    cdp.send('Browser.getVersion').then(
      () => true,
      () => false,
    ),
    sleep(15_000).then(() => false),
  ])
  if (!answered) {
    await sleep(500)
    const said = stderr
      .join('')
      .split('\n')
      .filter((l) => !l.includes('dbus'))
      .join('\n')
    throw new Error(`The browser didn't answer: ${said.slice(-600)}`)
  }
  const startMs = Date.now() - started
  return {
    proc,
    cdp,
    profile,
    startMs,
    stderr,
    async close() {
      try {
        await Promise.race([cdp.send('Browser.close'), sleep(3000)])
      } catch {}
      try {
        if (proc.pid) process.kill(-proc.pid, 'SIGKILL')
      } catch {}
      rmSync(profile, { recursive: true, force: true })
    },
  }
}

/** Every process under `root`, read from /proc. */
function descendants(root: number): number[] {
  const parent = new Map<number, number>()
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue
    try {
      const stat = readFileSync(`/proc/${d}/stat`, 'utf8')
      const ppid = Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])
      parent.set(Number(d), ppid)
    } catch {}
  }
  const out = [root]
  for (let i = 0; i < out.length; i++)
    for (const [pid, pp] of parent) if (pp === out[i]) out.push(pid)
  return out
}

/**
 * The browser's memory. Docker drops CAP_SYS_PTRACE, so root in the container can't read another
 * user's smaps (proc(5), "Permission to access this file is governed by a ptrace access mode
 * PTRACE_MODE_READ_FSCREDS check"); statm is world-readable, so the sum of resident sets is read
 * from it (it counts shared pages once per process, so it overstates). The container's own cgroup
 * gives the true total and its peak (cgroup v2's memory.current and memory.peak,
 * https://docs.kernel.org/admin-guide/cgroup-v2.html#memory-interface-files).
 */
function memoryMb(root: number): { rssMb: number; processes: number; cgroupMb: number | null } {
  const page = 4096
  let rss = 0
  const pids = descendants(root)
  for (const pid of pids) {
    try {
      rss += Number(readFileSync(`/proc/${pid}/statm`, 'utf8').split(' ')[1]) * page
    } catch {}
  }
  return { rssMb: Math.round(rss / 2 ** 20), processes: pids.length, cgroupMb: cgroupMb('current') }
}

function cgroupMb(file: 'current' | 'peak'): number | null {
  try {
    return Math.round(Number(readFileSync(`/sys/fs/cgroup/memory.${file}`, 'utf8')) / 2 ** 20)
  } catch {
    return null
  }
}

/** The protocol joins a repeated header's values with a newline, which Headers refuses. */
function protocolHeaders(h: Record<string, string>): { get(name: string): string | null } {
  const lower = new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]))
  return { get: (name) => lower.get(name.toLowerCase()) ?? null }
}

// --- the solve -----------------------------------------------------------------------------------

type Cookie = { name: string; value: string; domain: string; expires: number }

type Clearance = {
  cookies: Cookie[]
  userAgent: string
  headers: [string, string][]
  earnedAt: number
}

type Page = { session: string }

async function openPage(b: Browser): Promise<Page> {
  const { targetInfos } = await b.cdp.send<{ targetInfos: { targetId: string; type: string }[] }>(
    'Target.getTargets',
  )
  const target = targetInfos.find((t) => t.type === 'page')
  if (!target) throw new Error('No page target')
  const { sessionId } = await b.cdp.send<{ sessionId: string }>('Target.attachToTarget', {
    targetId: target.targetId,
    flatten: true,
  })
  await b.cdp.send('Page.enable', {}, sessionId)
  await b.cdp.send('Network.enable', {}, sessionId)
  // no downloads (the plan's Its lifetime)
  await b.cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' })
  return { session: sessionId }
}

async function siteCookies(b: Browser): Promise<Cookie[]> {
  const { cookies } = await b.cdp.send<{ cookies: Cookie[] }>('Storage.getCookies')
  return cookies.filter((c) => c.domain.replace(/^\./, '').endsWith('1337x.to'))
}

async function title(b: Browser, page: Page): Promise<string> {
  const { targetInfo } = await b.cdp.send<{ targetInfo: { title: string } }>(
    'Target.getTargetInfo',
    {},
    page.session,
  )
  return targetInfo.title
}

/** Clicks where FlareSolverr, Byparr and puppeteer-real-browser click a Turnstile: its frame's
 * box, about 30 px from the left, centred. Finds the frame through closed shadow roots with
 * DOM.getDocument's `pierce`, without running a script in the page. */
async function clickTurnstile(b: Browser, page: Page): Promise<boolean> {
  type Node = {
    nodeId: number
    backendNodeId: number
    nodeName: string
    attributes?: string[]
    children?: Node[]
    shadowRoots?: Node[]
    contentDocument?: Node
  }
  const { root } = await b.cdp.send<{ root: Node }>(
    'DOM.getDocument',
    { depth: -1, pierce: true },
    page.session,
  )
  let frame: Node | null = null
  const walk = (n: Node) => {
    if (frame) return
    if (n.nodeName === 'IFRAME' && (n.attributes ?? []).join(' ').includes('challenges.cloudflare'))
      frame = n
    for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) walk(c)
    if (n.contentDocument) walk(n.contentDocument)
  }
  walk(root)
  const found = frame as Node | null
  if (!found) return false
  const { model } = await b.cdp.send<{ model: { border: number[] } }>(
    'DOM.getBoxModel',
    { backendNodeId: found.backendNodeId },
    page.session,
  )
  const [x1 = 0, y1 = 0, , , , y3 = 0] = model.border
  const x = x1 + 30
  const y = (y1 + y3) / 2
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await b.cdp.send(
      'Input.dispatchMouseEvent',
      { type, x, y, button: 'left', clickCount: 1 },
      page.session,
    )
  return true
}

type SolveReport = {
  passed: boolean
  ms: number
  clicks: number
  firstStatus: number | null
  firstChallenged: boolean
  peak: { rssMb: number; processes: number; cgroupMb: number | null }
  cgroupPeakMb: number | null
  clearanceLifetimeMin: number | null
  cookieNames: string[]
}

async function solve(
  b: Browser,
  page: Page,
  url: string,
): Promise<{
  report: SolveReport
  clearance: Clearance | null
}> {
  let docStatus: number | null = null
  let docChallenged = false
  let firstStatus: number | null = null
  let firstChallenged = false
  let docRequestId: string | null = null
  const sent = new Map<string, [string, string][]>()
  const off = b.cdp.on((e: CdpEvent) => {
    if (e.sessionId !== page.session) return
    if (e.method === 'Network.responseReceived' && e.params.type === 'Document') {
      const r = e.params.response as { status: number; headers: Record<string, string> }
      docStatus = r.status
      docChallenged = isChallengeAnswer(protocolHeaders(r.headers))
      docRequestId = e.params.requestId as string
      if (firstStatus === null) {
        firstStatus = r.status
        firstChallenged = docChallenged
      }
    }
    if (e.method === 'Network.requestWillBeSentExtraInfo') {
      const h = e.params.headers as Record<string, string>
      sent.set(e.params.requestId as string, Object.entries(h))
    }
  })
  const started = Date.now()
  let peak: { rssMb: number; processes: number; cgroupMb: number | null } = {
    rssMb: 0,
    processes: 0,
    cgroupMb: null,
  }
  const sample = () => {
    if (!b.proc.pid) return
    const m = memoryMb(b.proc.pid)
    if (m.rssMb > peak.rssMb) peak = m
  }
  await b.cdp.send('Page.navigate', { url }, page.session)
  let clicks = 0
  let lastClick = 0
  let passedTwice = 0
  let passed = false
  while (Date.now() - started < SOLVE_MS) {
    await sleep(500)
    sample()
    const cookies = await siteCookies(b)
    const t = await title(b, page)
    const ok = isPassed({
      title: t,
      documentStatus: docStatus,
      documentChallenged: docChallenged,
      hasClearance: cookies.some((c) => c.name === 'cf_clearance'),
    })
    // done means it stays done over two polls (the plan's What they converge on, 4)
    passedTwice = ok ? passedTwice + 1 : 0
    if (passedTwice >= 2) {
      passed = true
      break
    }
    // a non-interactive challenge passes by itself; a Turnstile waits for a click, tried every
    // 5 s from 6 s in (Byparr and FlareSolverr wait a few seconds between tries)
    if (isChallengeTitle(t) && Date.now() - started > 6000 && Date.now() - lastClick > 5000) {
      lastClick = Date.now()
      try {
        if (await clickTurnstile(b, page)) clicks++
      } catch {}
    }
  }
  off()
  const ms = Date.now() - started
  const cookies = await siteCookies(b)
  const clearanceCookie = cookies.find((c) => c.name === 'cf_clearance')
  const report: SolveReport = {
    passed,
    ms,
    clicks,
    cgroupPeakMb: cgroupMb('peak'),
    firstStatus,
    firstChallenged,
    peak,
    clearanceLifetimeMin:
      clearanceCookie && clearanceCookie.expires > 0
        ? Math.round((clearanceCookie.expires * 1000 - Date.now()) / 60000)
        : null,
    cookieNames: cookies.map((c) => c.name),
  }
  if (!passed) return { report, clearance: null }
  const version = await b.cdp.send<{ userAgent: string }>('Browser.getVersion')
  // set by the listener above, which TypeScript's narrowing doesn't see
  const id = docRequestId as string | null
  const docHeaders = (id ? sent.get(id) : undefined) ?? []
  const ua = docHeaders.find(([k]) => k.toLowerCase() === 'user-agent')?.[1] ?? version.userAgent
  return {
    report,
    clearance: { cookies, userAgent: ua, headers: replayHeaders(docHeaders), earnedAt: Date.now() },
  }
}

/** The second way: the browser fetches the search page itself; the body read over the protocol. */
async function browserSearch(b: Browser, page: Page, q: string, into?: Clearance) {
  const started = Date.now()
  let status: number | null = null
  let challenged = false
  let docRequestId: string | null = null
  const sent = new Map<string, [string, string][]>()
  const off = b.cdp.on((e) => {
    if (e.sessionId !== page.session) return
    if (e.method === 'Network.requestWillBeSentExtraInfo')
      sent.set(e.params.requestId as string, Object.entries(e.params.headers as object))
    if (e.method === 'Network.responseReceived' && e.params.type === 'Document')
      docRequestId = e.params.requestId as string
    if (e.method === 'Network.responseReceived' && e.params.type === 'Document') {
      const r = e.params.response as { status: number; headers: Record<string, string> }
      status = r.status
      challenged = isChallengeAnswer(protocolHeaders(r.headers))
    }
  })
  const loaded = new Promise<void>((resolve) => {
    const stop = b.cdp.on((e) => {
      if (e.sessionId === page.session && e.method === 'Page.loadEventFired') {
        stop()
        resolve()
      }
    })
  })
  await b.cdp.send('Page.navigate', { url: searchUrl(q) }, page.session)
  await Promise.race([loaded, sleep(30_000)])
  off()
  // a GET navigation's headers are the ones the engine sends again (the solve's last was a POST)
  const id = docRequestId as string | null
  const got = id ? sent.get(id) : undefined
  if (into && got) into.headers = replayHeaders(got)
  const { root } = await b.cdp.send<{ root: { nodeId: number } }>(
    'DOM.getDocument',
    { depth: 0 },
    page.session,
  )
  const { outerHTML } = await b.cdp.send<{ outerHTML: string }>(
    'DOM.getOuterHTML',
    { nodeId: root.nodeId },
    page.session,
  )
  const results = parse1337xSearch(outerHTML)
  return {
    title: pageTitle(outerHTML),
    way: 'browser',
    query: q,
    status,
    challenged,
    results: results.length,
    first: results[0]?.name ?? null,
    ms: Date.now() - started,
    bytes: outerHTML.length,
  }
}

/** The first way: the engine's own send(), with the clearance's cookies, user agent and headers. */
async function engineSearch(
  q: string,
  clearance: Clearance | null,
  variant: 'clearance' | 'no-cookie' | 'highsea-ua' | 'cookie-and-ua-only' = 'clearance',
) {
  const headers: Record<string, string> = {}
  if (clearance && variant === 'cookie-and-ua-only') {
    headers['user-agent'] = clearance.userAgent
    headers.cookie = cookieHeader(clearance.cookies)
  } else if (clearance && variant !== 'no-cookie') {
    for (const [k, v] of clearance.headers) headers[k] = v
    headers.cookie = cookieHeader(clearance.cookies)
  }
  if (variant === 'highsea-ua') headers['user-agent'] = 'highsea'
  try {
    const answer = await send(fetch, new URL(searchUrl(q)), {
      headers,
      timeoutMs: 30_000,
      now: Date.now,
    })
    let failure: string | null = null
    try {
      checkStatus(answer, Date.now())
    } catch (e) {
      failure = (e as IndexerError).message
    }
    const results = parse1337xSearch(answer.body)
    return {
      way: 'engine',
      variant,
      query: q,
      status: answer.status,
      challenged: isChallengeAnswer(answer.headers),
      title: pageTitle(answer.body),
      failure,
      results: results.length,
      first: results[0]?.name ?? null,
      ms: answer.ms,
      bytes: answer.body.length,
    }
  } catch (e) {
    return { way: 'engine', variant, query: q, error: (e as Error).message }
  }
}

// --- the commands --------------------------------------------------------------------------------

async function withDisplay<T>(mode: Mode, run: () => Promise<T>): Promise<T> {
  if (mode !== 'headed') return run()
  const x = startXvfb()
  try {
    await waitFor('/tmp/.X11-unix/X99', 10_000)
    return await run()
  } finally {
    x.kill('SIGTERM')
  }
}

async function applyHeadlessUa(b: Browser, page: Page): Promise<void> {
  // New headless names itself HeadlessChrome; the override keeps client hints only when it's given
  // the metadata too (Emulation.setUserAgentOverride's userAgentMetadata; zendriver 0.18's fix).
  // The brands are the headed run's own `sec-ch-ua`, passed with --brands.
  const { userAgent } = await b.cdp.send<{ userAgent: string }>('Browser.getVersion')
  const ua = userAgent.replace('HeadlessChrome', 'Chrome')
  const major = /Chrome\/(\d+)/.exec(ua)?.[1] ?? ''
  const full = /Chrome\/([\d.]+)/.exec(ua)?.[1] ?? ''
  const brands = values.brands
    ? parseBrands(values.brands)
    : [
        { brand: 'Chromium', version: major },
        { brand: 'Not-A.Brand', version: '24' },
      ]
  await b.cdp.send(
    'Emulation.setUserAgentOverride',
    {
      userAgent: ua,
      acceptLanguage: 'en-US,en',
      platform: 'Linux',
      userAgentMetadata: {
        brands,
        fullVersionList: brands.map((x) => (x.brand === 'Chromium' ? { ...x, version: full } : x)),
        platform: 'Linux',
        platformVersion: '',
        architecture: process.arch === 'arm64' ? 'arm' : 'x86',
        bitness: '64',
        model: '',
        mobile: false,
      },
    },
    page.session,
  )
}

async function solveCommand(): Promise<void> {
  const mode = values.mode as Mode
  log({ step: 'before', cgroupMb: cgroupMb('current') })
  const searches = Number(values.searches)
  const gapMs = Number(values.gap) * 1000
  await withDisplay(mode, async () => {
    const b = await launch(mode, { shm: values.shm as 'tmp' | 'dev' })
    await sleep(1000)
    log({
      step: 'launched',
      mode,
      startMs: b.startMs,
      idle: b.proc.pid ? memoryMb(b.proc.pid) : null,
    })
    try {
      const page = await openPage(b)
      if (mode === 'headless-ua') await applyHeadlessUa(b, page)
      const { report, clearance } = await solve(b, page, searchUrl(QUERIES[0] ?? 'sintel'))
      log({ step: 'solve', mode, ...report })
      if (!clearance) {
        log({ step: 'stderr', tail: b.stderr.join('').slice(-800) })
        return
      }
      const sentBySolve = clearance.headers.map(([k]) => k)
      // the second way, while the browser is up
      for (let i = 1; i <= Math.min(searches, 2); i++) {
        await sleep(gapMs)
        log({
          step: 'search',
          ...(await browserSearch(b, page, QUERIES[i] ?? 'sintel', clearance)),
        })
      }
      clearance.cookies = await siteCookies(b)
      log({
        step: 'clearance',
        userAgent: clearance.userAgent,
        cookieNames: clearance.cookies.map((c) => c.name),
        solveRequestHeaders: sentBySolve,
        replayOrder: clearance.headers.map(([k]) => k),
        secChUa: clearance.headers.find(([k]) => k === 'sec-ch-ua')?.[1] ?? null,
      })
      if (b.proc.pid) log({ step: 'memory-after', ...memoryMb(b.proc.pid) })
      await b.close()
      log({ step: 'closed' })
      // the first way, with the browser gone: the clearance alone, through send()
      for (let i = 0; i < searches; i++) {
        await sleep(gapMs)
        log({ step: 'search', ...(await engineSearch(QUERIES[i] ?? 'sintel', clearance)) })
      }
      // controls: the same search without the cookie, and with highsea's own user agent
      await sleep(gapMs)
      log({
        step: 'control',
        ...(await engineSearch(QUERIES[0] ?? 'sintel', clearance, 'no-cookie')),
      })
      await sleep(gapMs)
      log({
        step: 'control',
        ...(await engineSearch(QUERIES[0] ?? 'sintel', clearance, 'highsea-ua')),
      })
      await sleep(gapMs)
      log({
        step: 'control',
        ...(await engineSearch(QUERIES[0] ?? 'sintel', clearance, 'cookie-and-ua-only')),
      })
    } finally {
      await b.close()
    }
  })
}

/**
 * Offline: the order Chromium sends a navigation's headers in, and the order the engine's send()
 * sends them in, both read from a server on loopback inside the container (Node's
 * `req.rawHeaders` keeps the order they arrived in, https://nodejs.org/api/http.html#messagerawheaders).
 * The protocol can't say: its Network.Headers is an object, and Chromium's own is sorted.
 */
async function headersCommand(): Promise<void> {
  const { createServer } = await import('node:http')
  const seen: string[][] = []
  const server = createServer((req, res) => {
    const names: string[] = []
    for (let i = 0; i < req.rawHeaders.length; i += 2) names.push(req.rawHeaders[i] ?? '')
    // the page only: Chromium asks for /favicon.ico too, with other headers
    if (req.url === '/') seen.push(names)
    res.setHeader('content-type', 'text/html')
    res.end('<title>ok</title>')
  })
  await new Promise<void>((r) => server.listen(18080, '127.0.0.1', r))
  await withDisplay('headed', async () => {
    const b = await launch('headed')
    try {
      const page = await openPage(b)
      await b.cdp.send('Page.navigate', { url: 'http://127.0.0.1:18080/' }, page.session)
      await sleep(1500)
    } finally {
      await b.close()
    }
  })
  log({ step: 'headers', who: 'chromium (HTTP/1.1, loopback)', order: seen[0] })
  const chromeLike: Record<string, string> = {}
  for (const name of seen[0] ?? []) {
    const k = name.toLowerCase()
    if (k === 'host' || k === 'connection' || k === 'accept-encoding') continue
    chromeLike[k] = 'x'
  }
  await send(fetch, new URL('http://127.0.0.1:18080/'), {
    headers: chromeLike,
    timeoutMs: 5000,
    now: Date.now,
  })
  log({ step: 'headers', who: 'send() given them in that order', order: seen[1] })
  server.close()
  // navigator.webdriver in a page of our own (a data: URL, no site), with and without the flag
  for (const automationFlag of [true, false]) {
    await withDisplay('headed', async () => {
      const b = await launch('headed', { automationFlag })
      try {
        const page = await openPage(b)
        const html = '<script>document.title = String(navigator.webdriver)</script>'
        await b.cdp.send('Page.navigate', { url: `data:text/html,${html}` }, page.session)
        await sleep(1000)
        log({
          step: 'webdriver',
          disableAutomationControlled: automationFlag,
          navigatorWebdriver: await title(b, page),
        })
      } finally {
        await b.close()
      }
    })
  }
}

async function sandboxCommand(): Promise<void> {
  const unpriv = (p: string) => {
    try {
      return readFileSync(p, 'utf8').trim()
    } catch {
      return 'absent'
    }
  }
  log({
    step: 'kernel',
    unprivileged_userns_clone: unpriv('/proc/sys/kernel/unprivileged_userns_clone'),
    max_user_namespaces: unpriv('/proc/sys/user/max_user_namespaces'),
    seccomp: /^Seccomp:\s+(\d)/m.exec(readFileSync('/proc/self/status', 'utf8'))?.[1],
  })
  for (const asRoot of [false, true]) {
    try {
      const b = await launch('headless', { asRoot, sandbox: true })
      const page = await openPage(b)
      await b.cdp.send('Page.navigate', { url: 'chrome://sandbox' }, page.session)
      await sleep(1500)
      const { root } = await b.cdp.send<{ root: { nodeId: number } }>(
        'DOM.getDocument',
        { depth: 0 },
        page.session,
      )
      const { outerHTML } = await b.cdp.send<{ outerHTML: string }>(
        'DOM.getOuterHTML',
        { nodeId: root.nodeId },
        page.session,
      )
      const text = outerHTML
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
      log({
        step: 'sandbox',
        user: asRoot ? 'root' : 'highsea-browser',
        started: true,
        page: text.slice(0, 600),
      })
      await b.close()
    } catch (e) {
      log({
        step: 'sandbox',
        user: asRoot ? 'root' : 'highsea-browser',
        started: false,
        error: (e as Error).message.slice(-600),
      })
    }
  }
}

/**
 * Spaced checks over hours, as a person would search: one search through send() every `every`
 * minutes with the clearance; a new solve only when the site challenges again, and never sooner
 * than 10 minutes after the last (the plan's How often the browser runs).
 */
async function watchCommand(): Promise<void> {
  const mode = values.mode as Mode
  const until = Date.now() + Number(values.hours) * 3_600_000
  const everyMs = Number(values.every) * 60_000
  let clearance = null as Clearance | null
  let lastSolve = 0
  let solves = 0
  let checks = 0
  let i = 0
  const doSolve = async () => {
    lastSolve = Date.now()
    solves++
    await withDisplay(mode, async () => {
      const b = await launch(mode)
      try {
        const page = await openPage(b)
        if (mode === 'headless-ua') await applyHeadlessUa(b, page)
        const r = await solve(b, page, searchUrl(QUERIES[i % QUERIES.length] ?? 'sintel'))
        log({ step: 'watch-solve', n: solves, startMs: b.startMs, ...r.report })
        clearance = r.clearance
      } finally {
        await b.close()
      }
    })
  }
  await doSolve()
  while (Date.now() < until) {
    await sleep(everyMs)
    i++
    checks++
    const r = await engineSearch(QUERIES[i % QUERIES.length] ?? 'sintel', clearance)
    const age = clearance ? Math.round((Date.now() - clearance.earnedAt) / 60000) : null
    log({ step: 'watch-check', n: checks, clearanceAgeMin: age, ...r })
    const challenged = 'challenged' in r && r.challenged
    if ((challenged || !clearance) && Date.now() - lastSolve >= 10 * 60_000) {
      await doSolve()
      await sleep(8000)
      const again = await engineSearch(QUERIES[i % QUERIES.length] ?? 'sintel', clearance)
      log({ step: 'watch-recheck', n: checks, ...again })
    }
  }
  log({ step: 'watch-done', solves, checks })
}

const command = positionals[0] ?? 'solve'
const run =
  command === 'sandbox'
    ? sandboxCommand
    : command === 'headers'
      ? headersCommand
      : command === 'watch'
        ? watchCommand
        : solveCommand
run()
  .then(() => process.exit(0))
  .catch((e) => {
    log({ step: 'error', error: (e as Error).message })
    process.exit(1)
  })
