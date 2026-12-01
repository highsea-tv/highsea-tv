// SPDX-License-Identifier: AGPL-3.0-only
// The proxy every connection of the solver's browser goes through (ADR 0071; docs/plans/
// indexer-challenges.md › Its network). Chromium is started with `--proxy-server` pointing here and
// `<-loopback>` in its bypass list, because otherwise it sends `localhost`, `127.0.0.1/8`,
// `169.254/16` and `[::1]` around any proxy (https://chromium.googlesource.com/chromium/src/+/HEAD/net/docs/proxy.md,
// "Implicit bypass rules").
//
// It allows only the hosts it's told (the indexer's own and the hosts the challenge loads from), on
// ports 443 and 80. It resolves each name itself and refuses any address that's loopback, private
// (RFC 1918), link-local, CGNAT (RFC 6598), unique-local (RFC 4193), multicast, reserved or one of
// the server's own, so a page can't reach the owner's router, NAS or other devices, and a name that
// resolves to a LAN address is refused too. It connects to the address it checked, never looking the
// name up again, so a second answer can't swap a local address in. It leaves the way the engine's
// searches leave: from the tunnel's address when indexers go through the VPN (ADR 0042), refusing
// while the VPN is down. Everything refused is logged by host, never by path.
import dns from 'node:dns/promises'
import http from 'node:http'
import net from 'node:net'
import { networkInterfaces } from 'node:os'
import type { Logger } from '@highsea-tv/core'

/** Which way out the browser takes, as the engine's own searches do. */
export type Egress = {
  /** `direct`, or `vpn:{address}`: a clearance is kept per site and egress. */
  id: string
  /** The tunnel's address, when indexers go through the VPN. */
  localAddress?: string
  /** Looks a name up the way the engine's searches do (the tunnel's resolvers, through it). */
  resolve?: (host: string) => Promise<string[]>
}

export type ProxyOptions = {
  /** The hosts the browser may reach right now. */
  allowed(): ReadonlySet<string>
  /** The way out, or null while it's down (the VPN is meant but not up): every request is refused. */
  egress(): Egress | null
  logger: Logger
  /**
   * Whether an address and port may be reached. By default, a public address (`isPublicAddress`)
   * on port 80 or 443. Only the tests and the end-to-end run pass another, to reach a fake site.
   */
  permit?: (address: string, port: number) => boolean
}

const PORTS = new Set([80, 443])

const blocked = new net.BlockList()
for (const [address, prefix] of [
  ['0.0.0.0', 8], // "this network" (RFC 791)
  ['10.0.0.0', 8], // private (RFC 1918)
  ['100.64.0.0', 10], // shared address space, CGNAT (RFC 6598)
  ['127.0.0.0', 8], // loopback (RFC 1122)
  ['169.254.0.0', 16], // link-local (RFC 3927)
  ['172.16.0.0', 12], // private (RFC 1918)
  ['192.0.0.0', 24], // IETF protocol assignments (RFC 6890)
  ['192.0.2.0', 24], // documentation (RFC 5737)
  ['192.88.99.0', 24], // 6to4 relay anycast, deprecated (RFC 7526)
  ['192.168.0.0', 16], // private (RFC 1918)
  ['198.18.0.0', 15], // benchmarking (RFC 2544)
  ['198.51.100.0', 24], // documentation (RFC 5737)
  ['203.0.113.0', 24], // documentation (RFC 5737)
  ['224.0.0.0', 4], // multicast (RFC 5771)
  ['240.0.0.0', 4], // reserved, and the broadcast address (RFC 1112)
] as const)
  blocked.addSubnet(address, prefix, 'ipv4')
for (const [address, prefix] of [
  ['::', 128], // unspecified (RFC 4291)
  ['::1', 128], // loopback (RFC 4291)
  ['64:ff9b:1::', 48], // local-use NAT64 (RFC 8215)
  ['100::', 64], // discard-only (RFC 6666)
  ['2001:db8::', 32], // documentation (RFC 3849)
  ['fc00::', 7], // unique-local (RFC 4193)
  ['fe80::', 10], // link-local (RFC 4291)
  ['fec0::', 10], // site-local, deprecated (RFC 3879)
  ['ff00::', 8], // multicast (RFC 4291)
] as const)
  blocked.addSubnet(address, prefix, 'ipv6')

/** An IPv4 address carried in IPv6: mapped (`::ffff:a.b.c.d`), compatible, or NAT64's well-known prefix. */
function embeddedV4(address: string): string | null {
  const m = /^(?:::ffff:|::|64:ff9b::)(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address)
  if (m?.[1]) return m[1]
  const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i.exec(address)
  if (!hex?.[1] || !hex[2]) return null
  const a = Number.parseInt(hex[1], 16)
  const b = Number.parseInt(hex[2], 16)
  return `${a >> 8}.${a & 255}.${b >> 8}.${b & 255}`
}

/** The server's own addresses, read when asked: an interface may come and go (the VPN's). */
function ownAddresses(): Set<string> {
  const out = new Set<string>()
  for (const list of Object.values(networkInterfaces()))
    for (const i of list ?? []) out.add(i.address.toLowerCase())
  return out
}

/** Whether an address is a public one the browser may reach: none of the ranges above, not ours. */
export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address)
  if (family === 0) return false
  const v4 = family === 6 ? embeddedV4(address) : address
  if (v4 && net.isIPv4(v4)) {
    if (blocked.check(v4, 'ipv4')) return false
  } else if (blocked.check(address, 'ipv6')) return false
  return !ownAddresses().has(address.toLowerCase()) && !(v4 && ownAddresses().has(v4))
}

/** Whether `host` is one of `allowed` or below one of them (`www.example.com` under `example.com`). */
export function hostAllowed(host: string, allowed: ReadonlySet<string>): boolean {
  const h = host.toLowerCase().replace(/\.$/, '')
  for (const a of allowed) if (h === a || h.endsWith(`.${a}`)) return true
  return false
}

/** `host:port` from a CONNECT line, or a URL's, with IPv6 brackets taken off. */
function splitHostPort(value: string): { host: string; port: number } | null {
  const m = /^\[?([^\]]+?)\]?:(\d{1,5})$/.exec(value)
  if (!m?.[1] || !m[2]) return null
  return { host: m[1], port: Number(m[2]) }
}

export type BrowserProxy = {
  port: number
  /** Hosts refused since the proxy started, for the solve's log. */
  refused(): string[]
  close(): Promise<void>
}

export async function startProxy(options: ProxyOptions): Promise<BrowserProxy> {
  const log = options.logger.child('browser-proxy')
  const permit =
    options.permit ??
    ((address: string, port: number) => PORTS.has(port) && isPublicAddress(address))
  const refusedHosts = new Set<string>()
  const refuse = (host: string, why: string) => {
    if (!refusedHosts.has(host)) log.info('refused a connection from the browser', { host, why })
    refusedHosts.add(host)
  }

  /** The address to connect to, checked, or why not. */
  async function vet(
    host: string,
    port: number,
  ): Promise<{ address: string; egress: Egress } | { why: string }> {
    if (!options.permit && !PORTS.has(port)) return { why: `port ${port}` }
    if (!hostAllowed(host, options.allowed())) return { why: 'not the indexer’s' }
    const egress = options.egress()
    if (!egress) return { why: 'the way out is down' }
    let addresses: string[]
    try {
      addresses = net.isIP(host)
        ? [host]
        : egress.resolve
          ? await egress.resolve(host)
          : (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address)
    } catch {
      return { why: 'no address' }
    }
    if (!addresses.length) return { why: 'no address' }
    // every address the name has must be public: one local answer refuses the name
    if (!addresses.every((a) => permit(a, port))) return { why: 'a local address' }
    const family = egress.localAddress ? net.isIP(egress.localAddress) : 0
    const address = family ? addresses.find((a) => net.isIP(a) === family) : addresses[0]
    if (!address) return { why: 'no address the tunnel carries' }
    return { address, egress }
  }

  const server = http.createServer(async (req, res) => {
    // a plain-HTTP request through a proxy names its whole address (RFC 9112 § 3.2.2, absolute-form)
    let url: URL
    try {
      url = new URL(req.url ?? '')
    } catch {
      res.writeHead(400).end()
      return
    }
    if (url.protocol !== 'http:') {
      res.writeHead(400).end()
      return
    }
    const port = url.port ? Number(url.port) : 80
    const host = url.hostname.replace(/^\[|\]$/g, '')
    const checked = await vet(host, port)
    if ('why' in checked) {
      refuse(host, checked.why)
      res.writeHead(403).end()
      return
    }
    const headers = { ...req.headers }
    delete headers['proxy-connection']
    delete headers['proxy-authorization']
    const out = http.request(
      {
        host: checked.address,
        port,
        method: req.method,
        path: `${url.pathname}${url.search}`,
        headers: { ...headers, host: url.host },
        ...(checked.egress.localAddress ? { localAddress: checked.egress.localAddress } : {}),
      },
      (upstream) => {
        res.writeHead(upstream.statusCode ?? 502, upstream.rawHeaders)
        upstream.pipe(res)
      },
    )
    out.on('error', () => {
      if (!res.headersSent) res.writeHead(502)
      res.end()
    })
    req.pipe(out)
  })

  /**
   * Every tunnel's sockets, both sides, until they close: `close()` destroys them. Node's
   * `server.closeAllConnections()` "does not destroy sockets upgraded to a different protocol"
   * (https://nodejs.org/api/http.html#servercloseallconnections), and a CONNECT tunnel's socket is
   * handed to the 'connect' listener as one (https://nodejs.org/api/http.html#event-connect), while
   * `server.close()` waits for every connection to end (https://nodejs.org/api/net.html#serverclosecallback).
   * On the owner's NAS three tunnels held the idle stop 16 minutes (HT-142).
   */
  const tunnels = new Set<net.Socket>()
  const track = (socket: net.Socket) => {
    tunnels.add(socket)
    socket.once('close', () => tunnels.delete(socket))
  }

  /**
   * Joins a tunnel's two sides so neither outlives the other. An HTTP server's sockets allow half-
   * open connections (`allowHalfOpen`, https://nodejs.org/api/net.html#netcreateserveroptions-connectionlistener;
   * http.Server sets it), so when the browser ends its side, `pipe` ends the upstream and the
   * browser's side waits, half-closed, for the upstream's end, which a dead upstream never sends
   * (the NAS's client sockets in CLOSE_WAIT, its upstreams in FIN_WAIT1). So one side's `end` ends
   * the other and destroys it once its data is written (`socket.destroySoon()`,
   * https://nodejs.org/api/net.html#socketdestroysoon), and one side's error or close destroys the
   * other at once, which closes the side that ended too.
   */
  function join(a: net.Socket, b: net.Socket): void {
    for (const [one, other] of [
      [a, b],
      [b, a],
    ] as const) {
      one.once('end', () => other.destroySoon())
      one.once('error', () => other.destroy())
      one.once('close', () => other.destroy())
    }
  }

  // HTTPS: a tunnel to the checked address (RFC 9110 § 9.3.6, CONNECT)
  server.on('connect', async (req: http.IncomingMessage, client: net.Socket, head: Buffer) => {
    track(client)
    client.on('error', () => client.destroy())
    const target = splitHostPort(req.url ?? '')
    if (!target) {
      client.end('HTTP/1.1 400 Bad Request\r\n\r\n')
      client.destroySoon()
      return
    }
    const checked = await vet(target.host, target.port)
    if ('why' in checked) {
      refuse(target.host, checked.why)
      client.end('HTTP/1.1 403 Forbidden\r\n\r\n')
      client.destroySoon()
      return
    }
    if (client.destroyed) return
    const upstream = net.connect({
      host: checked.address,
      port: target.port,
      ...(checked.egress.localAddress ? { localAddress: checked.egress.localAddress } : {}),
    })
    track(upstream)
    upstream.on('connect', () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) upstream.write(head)
      upstream.pipe(client)
      client.pipe(upstream)
      join(client, upstream)
    })
    upstream.on('error', () => {
      if (!client.destroyed) client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n')
      client.destroySoon()
      upstream.destroy()
    })
    client.on('close', () => upstream.destroy())
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    // loopback only, on a port the system picks: only this container's processes can reach it
    server.listen(0, '127.0.0.1', () => resolve())
  })
  const port = (server.address() as net.AddressInfo).port
  return {
    port,
    refused: () => [...refusedHosts],
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        // every tunnel's sockets first: closeAllConnections leaves them (see `tunnels` above)
        for (const socket of tunnels) socket.destroy()
        tunnels.clear()
        server.closeAllConnections()
      }),
  }
}
