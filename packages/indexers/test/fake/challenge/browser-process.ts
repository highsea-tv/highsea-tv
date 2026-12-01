// SPDX-License-Identifier: AGPL-3.0-only
// A fake browser process for the solver's tests: it speaks the few DevTools commands the solver
// sends, as NUL-framed JSON on fds 3 and 4 as `--remote-debugging-pipe` does, and loads pages only
// through the proxy named by `--proxy-server`, as Chromium does. It runs no script: a refresh
// `<meta>` is followed and a click on a frame loads the frame's address, which is all the fake
// challenge site (site.ts) needs. FAKE_BROWSER=silent never answers; FAKE_BROWSER=needs-no-sandbox
// exits at once unless started with `--no-sandbox`, as Chromium does under Docker's seccomp.
// FAKE_BROWSER_SLOW_MS waits that long before it first answers, as a first launch on the owner's
// NAS did (HT-142). FAKE_BROWSER_TUNNEL={port} opens a CONNECT tunnel to that loopback port at its
// first navigation and leaves it open, as a page's connections do, until the process ends.
import { createReadStream, createWriteStream } from 'node:fs'
import http from 'node:http'
import net from 'node:net'
import { FAKE_BROWSER_UA } from './site.ts'

const args = process.argv.slice(2)
const mode = process.env.FAKE_BROWSER ?? ''
if (mode === 'needs-no-sandbox' && !args.includes('--no-sandbox')) process.exit(1)
const proxyArg = args.find((a) => a.startsWith('--proxy-server='))
const proxy = new URL((proxyArg ?? '--proxy-server=http://127.0.0.1:9').slice(15))
let slowMs = Number(process.env.FAKE_BROWSER_SLOW_MS ?? 0)
const tunnelPort = Number(process.env.FAKE_BROWSER_TUNNEL ?? 0)
const tunnels: net.Socket[] = []

function openTunnel(): void {
  const s = net.connect(Number(proxy.port), proxy.hostname, () =>
    s.write(`CONNECT 127.0.0.1:${tunnelPort} HTTP/1.1\r\nHost: 127.0.0.1:${tunnelPort}\r\n\r\n`),
  )
  s.on('error', () => {})
  tunnels.push(s)
}

const input = createReadStream('', { fd: 3 })
const output = createWriteStream('', { fd: 4 })
const write = (msg: object) => output.write(`${JSON.stringify(msg)}\0`)
const SESSION = 'S1'
const emit = (method: string, params: object) => write({ method, params, sessionId: SESSION })

const cookies = new Map<string, { value: string; domain: string }>()
let current = { url: 'about:blank', title: 'about:blank', body: '' }
let requests = 0
let navigation = 0

const decode = (s: string) => s.replace(/&amp;/g, '&')
const titleOf = (html: string) => /<title>([^<]*)<\/title>/i.exec(html)?.[1] ?? ''
const framesOf = (html: string) =>
  [...html.matchAll(/<iframe[^>]*src="([^"]*)"/gi)].map((m) => decode(m[1] as string))

function get(url: URL): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  const headers: Record<string, string> = {
    'sec-ch-ua': '"Chromium";v="156", "Not.A/Brand";v="99"',
    'sec-ch-ua-mobile': '?0',
    'sec-ch-ua-platform': '"Linux"',
    'upgrade-insecure-requests': '1',
    'user-agent': FAKE_BROWSER_UA,
    accept: 'text/html,application/xhtml+xml',
    'sec-fetch-site': 'none',
    'sec-fetch-mode': 'navigate',
    'sec-fetch-dest': 'document',
    'accept-encoding': 'identity, fake',
    'accept-language': 'en-US,en;q=0.9',
    host: url.host,
  }
  const jar = [...cookies]
    .filter(([, c]) => c.domain === url.hostname)
    .map(([k, c]) => `${k}=${c.value}`)
  if (jar.length) headers.cookie = jar.join('; ')
  const requestId = `R${++requests}`
  emit('Network.requestWillBeSentExtraInfo', { requestId, headers })
  return new Promise((resolve, reject) => {
    // a plain-HTTP request through a proxy names its whole address (absolute-form)
    const req = http.request(
      { host: proxy.hostname, port: Number(proxy.port), method: 'GET', path: url.href, headers },
      (res) => {
        let body = ''
        res.setEncoding('utf8')
        res.on('data', (d: string) => {
          body += d
        })
        res.on('end', () => {
          const h: Record<string, string> = {}
          for (const [k, v] of Object.entries(res.headers))
            if (v !== undefined) h[k] = Array.isArray(v) ? v.join('\n') : v
          for (const c of ([] as string[]).concat(res.headers['set-cookie'] ?? [])) {
            const [pair] = c.split(';')
            const [name, ...value] = (pair as string).split('=')
            cookies.set((name as string).trim(), { value: value.join('='), domain: url.hostname })
          }
          const status = res.statusCode ?? 0
          emit('Network.responseReceived', {
            requestId,
            type: 'Document',
            response: { status, headers: h, url: url.href },
          })
          resolve({ status, headers: h, body })
        })
      },
    )
    req.on('error', reject)
    req.end()
  })
}

async function navigate(target: string): Promise<void> {
  const mine = ++navigation
  let url = new URL(target, current.url === 'about:blank' ? undefined : current.url)
  for (let hops = 0; hops < 5; hops++) {
    let answer: Awaited<ReturnType<typeof get>>
    try {
      answer = await get(url)
    } catch {
      return
    }
    if (mine !== navigation) return
    if (answer.status >= 300 && answer.status < 400 && answer.headers.location) {
      url = new URL(answer.headers.location, url)
      continue
    }
    current = { url: url.href, title: titleOf(answer.body), body: answer.body }
    emit('Page.loadEventFired', { timestamp: Date.now() / 1000 })
    const refresh = /<meta http-equiv="refresh" content="(\d+);url=([^"]+)"/i.exec(answer.body)
    if (refresh)
      setTimeout(() => {
        if (mine === navigation) void navigate(decode(refresh[2] as string))
      }, Number(refresh[1]) * 200)
    return
  }
}

type Message = { id: number; method: string; params?: Record<string, unknown>; sessionId?: string }

function answer(msg: Message): unknown {
  const p = msg.params ?? {}
  switch (msg.method) {
    case 'Browser.getVersion':
      return { product: 'Chrome/156.0.0.0', userAgent: FAKE_BROWSER_UA }
    case 'Target.getTargets':
      return { targetInfos: [{ targetId: 'T1', type: 'page' }] }
    case 'Target.attachToTarget':
      return { sessionId: SESSION }
    case 'Page.enable':
    case 'Network.enable':
    case 'Browser.setDownloadBehavior':
      return {}
    case 'Page.navigate':
      if (tunnelPort && !tunnels.length) openTunnel()
      void navigate(p.url as string)
      return { frameId: 'F1' }
    case 'Target.getTargetInfo':
      return {
        targetInfo: { targetId: 'T1', type: 'page', title: current.title, url: current.url },
      }
    case 'Storage.getCookies':
      return {
        cookies: [...cookies].map(([name, c]) => ({ name, ...c, expires: -1 })),
      }
    case 'DOM.getDocument':
      if (p.depth === 0) return { root: { nodeId: 1, backendNodeId: 1, nodeName: '#document' } }
      return {
        root: {
          nodeId: 1,
          backendNodeId: 1,
          nodeName: '#document',
          children: framesOf(current.body).map((src, i) => ({
            backendNodeId: 10 + i,
            nodeName: 'IFRAME',
            attributes: ['src', src],
          })),
        },
      }
    case 'DOM.getBoxModel':
      return { model: { border: [10, 100, 310, 100, 310, 165, 10, 165] } }
    case 'Input.dispatchMouseEvent':
      if (p.type === 'mousePressed') {
        const frame = framesOf(current.body)[0]
        if (frame) void navigate(frame)
      }
      return {}
    case 'DOM.getOuterHTML':
      return { outerHTML: current.body }
    case 'Browser.close':
      setTimeout(() => process.exit(0), 10)
      return {}
    default:
      throw new Error(`'${msg.method}' wasn't found`)
  }
}

let buffer = ''
input.setEncoding('utf8')
input.on('data', async (chunk: string) => {
  if (slowMs) {
    const wait = slowMs
    slowMs = 0
    input.pause()
    await new Promise((r) => setTimeout(r, wait))
    input.resume()
  }
  buffer += chunk
  let end = buffer.indexOf('\0')
  while (end >= 0) {
    const msg = JSON.parse(buffer.slice(0, end)) as Message
    buffer = buffer.slice(end + 1)
    end = buffer.indexOf('\0')
    if (mode === 'silent') continue
    try {
      const result = answer(msg)
      write({ id: msg.id, result, ...(msg.sessionId ? { sessionId: msg.sessionId } : {}) })
    } catch (e) {
      write({ id: msg.id, error: { code: -32601, message: (e as Error).message } })
    }
  }
})
input.on('end', () => process.exit(0))
