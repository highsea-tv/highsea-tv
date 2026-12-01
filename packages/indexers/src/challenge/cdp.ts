// SPDX-License-Identifier: AGPL-3.0-only
// A few commands of the Chrome DevTools Protocol over a pipe, with no dependency (answer 3).
// `--remote-debugging-pipe` makes the browser read commands from its fd 3 and write answers and
// events to its fd 4 (content_switches.cc, kRemoteDebuggingPipe:
// https://chromium.googlesource.com/chromium/src/+/HEAD/content/public/common/content_switches.cc).
// Each message is one JSON object ended by a NUL byte, as Puppeteer's PipeTransport frames them
// (https://github.com/puppeteer/puppeteer/blob/main/packages/puppeteer-core/src/node/PipeTransport.ts).
// Commands and events are the protocol's own (https://chromedevtools.github.io/devtools-protocol/);
// a command for a page carries the `sessionId` that Target.attachToTarget with `flatten: true`
// returned. No Runtime or Console domain is ever enabled, and no script is run in the page: both
// are how pages tell an automated browser (Patchright's notes; Byparr: "running page scripts resets
// the challenge"). Written in X0 (scripts/challenge-proof, now removed) and kept as it proved.

import type { Readable, Writable } from 'node:stream'

export type CdpEvent = { method: string; params: Record<string, unknown>; sessionId?: string }

type Pending = { resolve: (v: Record<string, unknown>) => void; reject: (e: Error) => void }

/** Splits a stream of NUL-ended messages; whatever follows the last NUL waits for the next chunk. */
export class Framer {
  private rest = ''
  push(chunk: string): string[] {
    const parts = (this.rest + chunk).split('\0')
    this.rest = parts.pop() ?? ''
    return parts.filter((p) => p !== '')
  }
}

export class Cdp {
  private nextId = 1
  private readonly pending = new Map<number, Pending>()
  private readonly listeners = new Set<(e: CdpEvent) => void>()
  private readonly framer = new Framer()
  private closed: Error | null = null
  private readonly toBrowser: Writable

  constructor(toBrowser: Writable, fromBrowser: Readable) {
    this.toBrowser = toBrowser
    fromBrowser.setEncoding('utf8')
    fromBrowser.on('data', (chunk: string) => {
      for (const raw of this.framer.push(chunk)) this.receive(raw)
    })
    fromBrowser.on('close', () => this.fail(new Error('The browser closed its pipe.')))
    toBrowser.on('error', (e) => this.fail(e))
  }

  private receive(raw: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(raw)
    } catch {
      return
    }
    const msg = parsed as {
      id?: number
      result?: Record<string, unknown>
      error?: { message: string }
      method?: string
      params?: Record<string, unknown>
      sessionId?: string
    }
    if (typeof msg.id === 'number') {
      const p = this.pending.get(msg.id)
      if (!p) return
      this.pending.delete(msg.id)
      if (msg.error) p.reject(new Error(msg.error.message))
      else p.resolve(msg.result ?? {})
      return
    }
    if (msg.method) {
      const event: CdpEvent = { method: msg.method, params: msg.params ?? {} }
      if (msg.sessionId) event.sessionId = msg.sessionId
      for (const l of this.listeners) l(event)
    }
  }

  private fail(e: Error): void {
    if (this.closed) return
    this.closed = e
    for (const p of this.pending.values()) p.reject(e)
    this.pending.clear()
  }

  /** Whether the pipe is gone: the browser closed or was killed. */
  get isClosed(): boolean {
    return this.closed !== null
  }

  send<T = Record<string, unknown>>(
    method: string,
    params: Record<string, unknown> = {},
    sessionId?: string,
  ): Promise<T> {
    if (this.closed) return Promise.reject(this.closed)
    const id = this.nextId++
    const message = sessionId ? { id, method, params, sessionId } : { id, method, params }
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (v: Record<string, unknown>) => void, reject })
      this.toBrowser.write(`${JSON.stringify(message)}\0`)
    })
  }

  on(listener: (e: CdpEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
}
