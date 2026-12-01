// SPDX-License-Identifier: AGPL-3.0-only
// A fake site behind a browser check, on loopback, for the solver's tests and the image's
// end-to-end run (scripts/e2e). It answers as Cloudflare's challenge pages do, in the parts the
// solver reads: `cf-mitigated: challenge`, the title "Just a moment...", the challenge platform's
// script, and a clearance cookie set once the challenge is passed. It passes nothing real: the
// "challenge" is a redirect to `/__pass`, by a refresh (managed) or by a click on its frame.
import type { IncomingMessage, ServerResponse } from 'node:http'

/** The user agent the fake browser sends. */
export const FAKE_BROWSER_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36'

/**
 * - `managed`: the challenge passes by itself after a moment (a refresh to `/__pass`).
 * - `click`: it passes when its frame is clicked.
 * - `strict`: as `managed`, but the clearance works only in the browser (the second way).
 * - `loop`: it never passes.
 * - `captcha`: an hCaptcha that waits for a person.
 * - `block`: Cloudflare's error 1020, a refusal.
 */
/** The clearance cookie's value: a test looks for it where it must never be (the log, the database). */
export const FAKE_CLEARANCE = 'fake-clearance-7f3a'

export type SiteMode = 'managed' | 'click' | 'strict' | 'loop' | 'captcha' | 'block'

export type SiteHits = { search: number; passes: number; challenged: number }

const page = (title: string, body: string) =>
  `<!DOCTYPE html><html><head><title>${title}</title></head><body>${body}</body></html>`

const RESULTS = page(
  'Results',
  '<table class="results"><tr><td class="name">Sintel 2010 1080p</td></tr></table>',
)

function cookieOf(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=')
    if (k === name) return v.join('=')
  }
  return null
}

/** What the site serves once a request is cleared; by default a page of results. */
export type SiteContent = (url: URL) => { type: string; body: string }

/**
 * The fake site's handler: everything behind the check, `/__pass` the check's way through.
 * `content` is what a cleared request gets (the end-to-end run serves its indexer's JSON).
 */
export function challengeSite(mode: () => SiteMode, content?: SiteContent) {
  const hits: SiteHits = { search: 0, passes: 0, challenged: 0 }
  // the clearance is bound to the user agent that earned it, as X0 found on 1337x
  let passedBy: string | null = null
  const handle = (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://site.invalid')
    if (url.pathname === '/__pass') {
      hits.passes++
      passedBy = req.headers['user-agent'] ?? null
      const next = url.searchParams.get('next') ?? '/'
      res.writeHead(302, {
        location: next,
        'set-cookie': `cf_clearance=${FAKE_CLEARANCE}; Path=/; HttpOnly`,
      })
      res.end()
      return
    }
    hits.search++
    const m = mode()
    if (m === 'block') {
      res.writeHead(403, { 'content-type': 'text/html' })
      res.end(page('Access denied | site.test used Cloudflare to restrict access', 'Error 1020'))
      return
    }
    if (m === 'captcha') {
      res.writeHead(403, { 'content-type': 'text/html' })
      res.end(
        page(
          'Verify',
          '<script src="https://js.hcaptcha.com/1/api.js"></script><div class="h-captcha"></div>',
        ),
      )
      return
    }
    const cleared =
      cookieOf(req, 'cf_clearance') === FAKE_CLEARANCE &&
      passedBy !== null &&
      req.headers['user-agent'] === passedBy &&
      // the strict site checks something only the browser sends: its own accept-encoding
      (m !== 'strict' || String(req.headers['accept-encoding'] ?? '').includes('fake'))
    if (cleared && m !== 'loop') {
      const served = content?.(url) ?? { type: 'text/html', body: RESULTS }
      res.writeHead(200, { 'content-type': served.type })
      res.end(served.body)
      return
    }
    hits.challenged++
    const next = encodeURIComponent(`${url.pathname}${url.search}`)
    const way =
      m === 'click'
        ? `<iframe src="/__pass?via=challenges.cloudflare.com&amp;next=${next}"></iframe>`
        : m === 'loop'
          ? '<div id="challenge-stage"></div>'
          : `<meta http-equiv="refresh" content="1;url=/__pass?next=${next}">`
    res.writeHead(403, { 'content-type': 'text/html', 'cf-mitigated': 'challenge' })
    res.end(
      page(
        'Just a moment...',
        `<div id="challenge-running"></div>${way}<script src="/cdn-cgi/challenge-platform/h/b/orchestrate/chl_page/v1"></script>`,
      ),
    )
  }
  return { handle, hits }
}
