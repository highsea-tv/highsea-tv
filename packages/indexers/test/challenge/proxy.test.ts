// SPDX-License-Identifier: AGPL-3.0-only
// The browser's proxy: only the allowed hosts, on 80 and 443, never a local address, and a name
// that resolves to one is refused too. All on loopback: no network.
import { afterEach, describe, expect, test } from 'bun:test'
import http from 'node:http'
import net from 'node:net'
import { createFakeClock, createLogger, memorySink } from '@highsea-tv/core'
import {
  type BrowserProxy,
  type Egress,
  hostAllowed,
  isPublicAddress,
  startProxy,
} from '../../src/challenge/proxy.ts'
import { startStuckUpstream } from '../fake/challenge/index.ts'

const opened: BrowserProxy[] = []
afterEach(async () => {
  for (const p of opened.splice(0)) await p.close()
})

async function proxy(options: {
  allowed: string[]
  egress?: Egress | null
  permit?: (a: string, port: number) => boolean
}) {
  const logs = memorySink()
  const p = await startProxy({
    allowed: () => new Set(options.allowed),
    egress: () => (options.egress === undefined ? { id: 'direct' } : options.egress),
    logger: createLogger({ sinks: [logs], level: 'debug', clock: createFakeClock(0) }),
    ...(options.permit ? { permit: options.permit } : {}),
  })
  opened.push(p)
  return { p, logs }
}

/** A CONNECT through the proxy: its status line. */
function connect(port: number, target: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () =>
      s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`),
    )
    s.once('data', (d) => {
      resolve(d.toString().split('\r\n')[0] as string)
      s.destroy()
    })
    s.on('error', reject)
  })
}

/** A plain GET through the proxy (absolute-form): its status. */
function viaProxy(port: number, url: string): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: url, headers: { host: new URL(url).host } },
      (res) => {
        res.resume()
        resolve(res.statusCode ?? 0)
      },
    )
    req.on('error', reject)
    req.end()
  })
}

describe('addresses', () => {
  test('loopback, private, link-local, CGNAT, unique-local and mapped ones are local', () => {
    for (const a of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:192.168.1.1',
      '::ffff:c0a8:101',
      '224.0.0.251',
    ])
      expect(isPublicAddress(a)).toBe(false)
    expect(isPublicAddress('104.16.1.1')).toBe(true)
    expect(isPublicAddress('2606:4700::1111')).toBe(true)
    expect(isPublicAddress('not an address')).toBe(false)
  })

  test('a host is allowed, or below one allowed', () => {
    const allowed = new Set(['1337x.to', 'challenges.cloudflare.com'])
    expect(hostAllowed('1337x.to', allowed)).toBe(true)
    expect(hostAllowed('www.1337x.to', allowed)).toBe(true)
    expect(hostAllowed('evil1337x.to', allowed)).toBe(false)
    expect(hostAllowed('example.com', allowed)).toBe(false)
  })
})

describe('the proxy', () => {
  test('refuses a local address, even an allowed one, and logs it by host', async () => {
    const { p, logs } = await proxy({ allowed: ['127.0.0.1', '192.168.1.1'] })
    expect(await connect(p.port, '127.0.0.1:443')).toContain('403')
    expect(await connect(p.port, '192.168.1.1:443')).toContain('403')
    expect(await viaProxy(p.port, 'http://192.168.1.1/admin')).toBe(403)
    expect(p.refused().sort()).toEqual(['127.0.0.1', '192.168.1.1'])
    const lines = logs.entries().filter((e) => e.message.includes('refused'))
    expect(lines.length).toBe(2)
    // by host, never the path
    expect(JSON.stringify(lines)).not.toContain('/admin')
  })

  test('refuses a name that resolves to a LAN address', async () => {
    const { p } = await proxy({
      allowed: ['nas.example.com'],
      egress: { id: 'direct', resolve: async () => ['192.168.1.20'] },
    })
    expect(await connect(p.port, 'nas.example.com:443')).toContain('403')
    expect(p.refused()).toEqual(['nas.example.com'])
  })

  test('one local answer among public ones refuses the name', async () => {
    const { p } = await proxy({
      allowed: ['site.example'],
      egress: { id: 'direct', resolve: async () => ['104.16.1.1', '10.0.0.5'] },
    })
    expect(await connect(p.port, 'site.example:443')).toContain('403')
  })

  test('refuses a host it wasn’t told, a port other than 80 and 443, and everything while the way out is down', async () => {
    const { p } = await proxy({ allowed: ['site.example'] })
    expect(await connect(p.port, 'other.example:443')).toContain('403')
    expect(await connect(p.port, 'site.example:22')).toContain('403')
    const down = await proxy({ allowed: ['site.example'], egress: null })
    expect(await connect(down.p.port, 'site.example:443')).toContain('403')
  })

  test('carries an allowed request to the address it checked', async () => {
    const site = http.createServer((_, res) => res.end('ok'))
    await new Promise<void>((r) => site.listen(0, '127.0.0.1', () => r()))
    const port = (site.address() as net.AddressInfo).port
    try {
      // without a test's permit, loopback and a port other than 80 are refused
      const strict = await proxy({ allowed: ['127.0.0.1'] })
      expect(await viaProxy(strict.p.port, `http://127.0.0.1:${port}/`)).toBe(403)
      // a test lets its own site through; nothing else does
      const { p } = await proxy({ allowed: ['127.0.0.1'], permit: (_, q) => q === port })
      expect(await viaProxy(p.port, `http://127.0.0.1:${port}/`)).toBe(200)
      expect(await connect(p.port, `127.0.0.1:${port}`)).toContain('200')
    } finally {
      site.close()
    }
  })
})

/** A tunnel through the proxy, open once the proxy says so. */
function tunnel(port: number, target: string): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const s = net.connect(port, '127.0.0.1', () =>
      s.write(`CONNECT ${target} HTTP/1.1\r\nHost: ${target}\r\n\r\n`),
    )
    s.once('data', (d) => {
      if (d.toString().startsWith('HTTP/1.1 200')) resolve(s.resume())
      else reject(new Error(d.toString()))
    })
    s.on('error', reject)
  })
}

const within = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), ms))])

describe('its tunnels (HT-142)', () => {
  test('the browser ending its side closes a tunnel whose upstream never ends', async () => {
    const up = await startStuckUpstream()
    try {
      const { p } = await proxy({
        allowed: ['127.0.0.1'],
        permit: (a, port) => a === '127.0.0.1' && port === up.port,
      })
      const s = await tunnel(p.port, `127.0.0.1:${up.port}`)
      const closed = new Promise((r) => s.once('close', r))
      s.end()
      expect(await within(closed, 1000)).toBe(true)
    } finally {
      await up.close()
    }
  })

  test('close() returns at once with tunnels still open, and ends them', async () => {
    const up = await startStuckUpstream()
    try {
      const { p } = await proxy({
        allowed: ['127.0.0.1'],
        permit: (a, port) => a === '127.0.0.1' && port === up.port,
      })
      const open = await tunnel(p.port, `127.0.0.1:${up.port}`)
      const half = await tunnel(p.port, `127.0.0.1:${up.port}`)
      half.end()
      const gone = Promise.all([open, half].map((s) => new Promise((r) => s.once('close', r))))
      const started = Date.now()
      expect(await within(p.close(), 1000)).toBe(true)
      expect(Date.now() - started).toBeLessThan(1000)
      expect(await within(gone, 1000)).toBe(true)
    } finally {
      await up.close()
    }
  })
})
