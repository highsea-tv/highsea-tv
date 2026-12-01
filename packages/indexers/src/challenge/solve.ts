// SPDX-License-Identifier: AGPL-3.0-only
// One solve in a running browser, and the second way of searching (the browser fetching a page
// itself), over the DevTools protocol (ADR 0071). Written from X0's proof, which passed 1337x's
// managed challenge five times in five, headed, in 8.3 to 8.4 s with one click.
//
// highsea reads; it never runs a script in the page. The title comes from Target.getTargetInfo,
// the cookies from Storage.getCookies, the documents' statuses and headers from the Network
// domain's events, the widget's frame from DOM.getDocument with `pierce` (which goes through closed
// shadow roots and frames), and the click is Input.dispatchMouseEvent at the frame's box. All are
// the protocol's own (https://chromedevtools.github.io/devtools-protocol/).
import type { ChallengeMarkers } from '@highsea-tv/schemas/challenges'
import type { Cdp, CdpEvent } from './cdp.ts'
import {
  type Cookie,
  challengeHeader,
  cookieFor,
  isPassed,
  pageTitle,
  replayHeaders,
} from './detect.ts'

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

/** What a solve leaves the engine: sent with every later request to that site. */
export type Earned = {
  /** The cookies the site set during the solve, the clearance among them. */
  cookies: Cookie[]
  /** The browser's exact user agent: the clearance is tied to it (X0's controls). */
  userAgent: string
  /** The browser's own navigation headers, in Chrome's order, sent again by the engine. */
  headers: [string, string][]
  /** The clearance cookie's own expiry, ms; null when it has none. */
  expiresAt: number | null
}

export type SolveResult =
  | { passed: true; earned: Earned; ms: number; clicks: number }
  | { passed: false; ms: number; clicks: number; why: 'timeout' | 'captcha'; captcha?: string }

export type Page = { session: string }

/** The protocol joins a repeated header's values with a newline; a lookup by any case. */
const bag = (h: Record<string, string>) => {
  const lower = new Map(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]))
  return { get: (name: string) => lower.get(name.toLowerCase()) ?? null }
}

/** The browser's first tab, attached, with what a solve listens to switched on. */
export async function openPage(cdp: Cdp): Promise<Page> {
  const { targetInfos } = await cdp.send<{ targetInfos: { targetId: string; type: string }[] }>(
    'Target.getTargets',
  )
  const target = targetInfos.find((t) => t.type === 'page')
  const targetId =
    target?.targetId ??
    (await cdp.send<{ targetId: string }>('Target.createTarget', { url: 'about:blank' })).targetId
  const { sessionId } = await cdp.send<{ sessionId: string }>('Target.attachToTarget', {
    targetId,
    flatten: true,
  })
  await cdp.send('Page.enable', {}, sessionId)
  await cdp.send('Network.enable', {}, sessionId)
  // no downloads (the plan's Its lifetime and what it's given)
  await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' })
  return { session: sessionId }
}

async function titleOf(cdp: Cdp, page: Page): Promise<string> {
  const { targetInfo } = await cdp.send<{ targetInfo: { title: string } }>(
    'Target.getTargetInfo',
    {},
    page.session,
  )
  return targetInfo.title
}

async function cookiesFor(cdp: Cdp, host: string): Promise<Cookie[]> {
  const { cookies } = await cdp.send<{ cookies: Cookie[] }>('Storage.getCookies')
  return cookies.filter((c) => cookieFor(c, host))
}

type DomNode = {
  backendNodeId: number
  nodeName: string
  attributes?: string[]
  children?: DomNode[]
  shadowRoots?: DomNode[]
  contentDocument?: DomNode
}

/** Every frame's and script's address in the page, through shadow roots and frames. */
async function domOf(cdp: Cdp, page: Page): Promise<DomNode> {
  const { root } = await cdp.send<{ root: DomNode }>(
    'DOM.getDocument',
    { depth: -1, pierce: true },
    page.session,
  )
  return root
}

function find(root: DomNode, test: (n: DomNode) => boolean): DomNode | null {
  const stack = [root]
  while (stack.length) {
    const n = stack.pop() as DomNode
    if (test(n)) return n
    stack.push(...(n.children ?? []), ...(n.shadowRoots ?? []))
    if (n.contentDocument) stack.push(n.contentDocument)
  }
  return null
}

const srcOf = (n: DomNode) => {
  const a = n.attributes ?? []
  const i = a.indexOf('src')
  return i >= 0 ? (a[i + 1] ?? '') : ''
}

/** A captcha that waits for a person, in the page as it stands: its name, or null. */
function captchaIn(root: DomNode, markers: ChallengeMarkers): string | null {
  for (const c of markers.captchas) {
    const pattern = c.pattern.toLowerCase()
    // the challenge's own widget is the challenge, not a captcha
    if (markers.click && pattern.includes(markers.click.frame.toLowerCase())) continue
    const hit = find(root, (n) => {
      if (n.nodeName !== 'IFRAME' && n.nodeName !== 'SCRIPT' && n.nodeName !== 'DIV') return false
      const attrs = (n.attributes ?? []).join(' ').toLowerCase()
      return (
        attrs.includes(pattern) ||
        (pattern.startsWith('class="') && attrs.includes(pattern.slice(7, -1)))
      )
    })
    if (hit) return c.name
  }
  return null
}

/** Clicks the widget's frame where the markers say, without running a script in the page. */
async function clickWidget(cdp: Cdp, page: Page, root: DomNode, markers: ChallengeMarkers) {
  const click = markers.click
  if (!click) return false
  const frame = find(
    root,
    (n) => n.nodeName === 'IFRAME' && srcOf(n).toLowerCase().includes(click.frame.toLowerCase()),
  )
  if (!frame) return false
  const { model } = await cdp.send<{ model: { border: number[] } }>(
    'DOM.getBoxModel',
    { backendNodeId: frame.backendNodeId },
    page.session,
  )
  const [x1 = 0, y1 = 0, , , , y3 = 0] = model.border
  const x = x1 + click.offsetX
  const y = (y1 + y3) / 2
  // a real mouse's events, as a person's click would be: move, press, release
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await cdp.send(
      'Input.dispatchMouseEvent',
      { type, x, y, button: 'left', clickCount: 1 },
      page.session,
    )
  return true
}

/**
 * Opens `url` and waits out the challenge: done when the clearance cookie is set, the title isn't
 * the challenge's and the last document wasn't challenged, over two polls in a row (the plan's What
 * they converge on, 4). A managed challenge that waits for a click gets one at its widget's frame.
 * A captcha that waits for a person ends it at once. Gives up at `limitMs` (60 s, item 6).
 */
export async function solve(
  cdp: Cdp,
  page: Page,
  url: string,
  markers: ChallengeMarkers,
  limitMs: number,
): Promise<SolveResult> {
  const host = new URL(url).hostname
  const clearanceName = markers.clearance.cookies[0] as string
  let docStatus: number | null = null
  let docChallenged = false
  let docRequestId: string | null = null
  const sent = new Map<string, [string, string][]>()
  const off = cdp.on((e: CdpEvent) => {
    if (e.sessionId !== page.session) return
    if (e.method === 'Network.responseReceived' && e.params.type === 'Document') {
      const r = e.params.response as { status: number; headers: Record<string, string> }
      docStatus = r.status
      docChallenged = challengeHeader(bag(r.headers), [markers]) !== null
      docRequestId = e.params.requestId as string
    }
    if (e.method === 'Network.requestWillBeSentExtraInfo')
      sent.set(e.params.requestId as string, Object.entries(e.params.headers as object))
  })
  const started = Date.now()
  let clicks = 0
  let lastClick = 0
  let passedPolls = 0
  try {
    await cdp.send('Page.navigate', { url }, page.session)
    while (Date.now() - started < limitMs) {
      await sleep(500)
      const cookies = await cookiesFor(cdp, host)
      const title = await titleOf(cdp, page)
      const ok = isPassed(
        {
          title,
          documentStatus: docStatus,
          documentChallenged: docChallenged,
          hasClearance: cookies.some((c) => c.name === clearanceName),
        },
        markers,
      )
      passedPolls = ok ? passedPolls + 1 : 0
      if (passedPolls >= 2) {
        const version = await cdp.send<{ userAgent: string }>('Browser.getVersion')
        const id = docRequestId as string | null
        const docHeaders = (id ? sent.get(id) : undefined) ?? []
        const userAgent =
          docHeaders.find(([k]) => k.toLowerCase() === 'user-agent')?.[1] ?? version.userAgent
        const clearance = cookies.find((c) => c.name === clearanceName)
        return {
          passed: true,
          ms: Date.now() - started,
          clicks,
          earned: {
            cookies,
            userAgent,
            headers: replayHeaders(docHeaders),
            expiresAt:
              clearance && clearance.expires > 0 ? Math.round(clearance.expires * 1000) : null,
          },
        }
      }
      if (ok) continue
      const elapsed = Date.now() - started
      const click = markers.click
      if (click && elapsed > click.afterMs && Date.now() - lastClick > click.everyMs) {
        lastClick = Date.now()
        try {
          const root = await domOf(cdp, page)
          const captcha = captchaIn(root, markers)
          if (captcha && !docChallenged)
            return { passed: false, ms: Date.now() - started, clicks, why: 'captcha', captcha }
          if (await clickWidget(cdp, page, root, markers)) clicks++
        } catch {
          // the page moved on while it was read: the next poll looks again
        }
      }
    }
    return { passed: false, ms: Date.now() - started, clicks, why: 'timeout' }
  } finally {
    off()
  }
}

/** A page the browser fetched itself: the second way of searching (answer 10). */
export type Browsed = { status: number; headers: Record<string, string>; body: string; url: string }

/**
 * Opens `url` in the browser and reads the document once it's loaded, for a site that challenges
 * the engine's own fetch again straight after a solve. GET only; the body is the page as the
 * browser holds it (DOM.getOuterHTML), which for a search page is the HTML it was sent.
 */
export async function browse(cdp: Cdp, page: Page, url: string, limitMs: number): Promise<Browsed> {
  let status = 0
  let headers: Record<string, string> = {}
  let finalUrl = url
  const off = cdp.on((e) => {
    if (e.sessionId !== page.session) return
    if (e.method === 'Network.responseReceived' && e.params.type === 'Document') {
      const r = e.params.response as {
        status: number
        headers: Record<string, string>
        url: string
      }
      status = r.status
      headers = r.headers
      finalUrl = r.url
    }
  })
  const loaded = new Promise<void>((resolve) => {
    const stop = cdp.on((e) => {
      if (e.sessionId === page.session && e.method === 'Page.loadEventFired') {
        stop()
        resolve()
      }
    })
  })
  try {
    await cdp.send('Page.navigate', { url }, page.session)
    await Promise.race([loaded, sleep(limitMs)])
    const { root } = await cdp.send<{ root: { nodeId: number } }>(
      'DOM.getDocument',
      { depth: 0 },
      page.session,
    )
    const { outerHTML } = await cdp.send<{ outerHTML: string }>(
      'DOM.getOuterHTML',
      { nodeId: root.nodeId },
      page.session,
    )
    return { status, headers, body: outerHTML, url: finalUrl }
  } finally {
    off()
  }
}

export { pageTitle }
