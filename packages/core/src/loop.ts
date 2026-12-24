// SPDX-License-Identifier: AGPL-3.0-only
// Seeing a blocked event loop without a profiler (HT-187). The server runs every request, timer and
// job on one thread, and Node's guide says what happens when one piece of work takes long: "the
// Event Loop is blocked, and no other client can be served" ("Don't block the event loop",
// https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop). On the owner's NAS a
// turn of 10 s went unseen for weeks, because whatever ran it didn't log.
//
// Two cheap parts:
// - `labelled(name, fn)` runs a timer's work and adds up how long it held the thread, so a long turn
//   can be named, even one made of many short calls (185 torrents' timers firing together): a
//   `performance.now()` either side and a map's entry;
// - `createLoopWatch` notices a long turn after the fact: an unref'd timer every `everyMs` that
//   finds it fired late by more than `thresholdMs`, as `perf_hooks.monitorEventLoopDelay` measures
//   delay (https://nodejs.org/api/perf_hooks.html#perf_hooksmonitoreventloopdelayoptions), and
//   says so in one line, with the longest labelled work since its last look, the requests being
//   answered (`answering(name, fn)`) and what else was running if the caller can say.
import type { Logger } from './logger.ts'
import { unref } from './timers.ts'

/** Each label's time on the thread since the watch last looked: many short calls add up. */
const spent = new Map<string, number>()

/** Runs `fn`, adding the time it held the thread to `name`'s. Returns what `fn` returns. */
export function labelled<T>(name: string, fn: () => T): T {
  const started = performance.now()
  try {
    return fn()
  } finally {
    spent.set(name, (spent.get(name) ?? 0) + performance.now() - started)
  }
}

/** The label that held the thread longest since the last call, and forgets them all. */
export function takeLongest(): { name: string; ms: number } | null {
  let longest: { name: string; ms: number } | null = null
  for (const [name, ms] of spent) if (!longest || ms > longest.ms) longest = { name, ms }
  spent.clear()
  return longest
}

/** The work in hand that waits as well as runs, a request being answered: its name and start. */
const inHand = new Map<symbol, { name: string; started: number }>()
/** The same, finished since the watch last looked: each name's longest. */
const finished = new Map<string, number>()

/**
 * Runs `fn`, a request's whole answer, under `name` until it settles. A turn may end with the
 * request answered or still in hand, so a long turn says both; how much of it each one held can't
 * be told from outside, which is why they are named beside the turn and not as its `work`. `name`
 * goes in the log: a route's pattern, never an address with ids or tokens in it.
 */
export async function answering<T>(name: string, fn: () => Promise<T>): Promise<T> {
  const key = Symbol(name)
  const started = performance.now()
  inHand.set(key, { name, started })
  try {
    return await fn()
  } finally {
    inHand.delete(key)
    finished.set(name, Math.max(finished.get(name) ?? 0, performance.now() - started))
  }
}

/** Up to five names answered since the last call or still in hand, the longest first. */
export function takeAnswering(): string[] {
  const all = new Map(finished)
  finished.clear()
  const at = performance.now()
  for (const { name, started } of inHand.values())
    all.set(name, Math.max(all.get(name) ?? 0, at - started))
  return [...all]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name]) => name)
}

export type LoopWatchOptions = {
  logger: Logger
  /** A turn held longer than this is logged. */
  thresholdMs?: number
  /** How often the watch looks; its own timer is the probe. */
  everyMs?: number
  /** What else was at work, said beside a long turn: the job queue's running jobs. */
  context?: () => Record<string, unknown>
  /** The thread's processor time so far, in ms: a long turn's line says how much of it was work. */
  cpuMs?: () => number
  now?: () => number
}

export type HeldTurn = { ms: number; work: string | null; workMs: number | null }

/** Logs each turn of the event loop held past `thresholdMs`. Returns the stop function. */
export function createLoopWatch(options: LoopWatchOptions) {
  const thresholdMs = options.thresholdMs ?? 1_000
  const everyMs = options.everyMs ?? 500
  const now = options.now ?? (() => performance.now())
  const log = options.logger
  const held: HeldTurn[] = []
  let last = now()
  let cpu = options.cpuMs?.() ?? 0
  let timer: ReturnType<typeof setInterval> | null = null

  /** One look: how late the probe is, and whether that's a turn worth a line. */
  function look() {
    const at = now()
    const late = at - last - everyMs
    last = at
    const cpuNow = options.cpuMs?.() ?? 0
    const cpuSpent = cpuNow - cpu
    cpu = cpuNow
    const work = takeLongest()
    const requests = takeAnswering()
    if (late < thresholdMs) return null
    const turn: HeldTurn = {
      ms: Math.round(late),
      // the labelled work is named only when it accounts for most of the wait
      work: work && work.ms >= late / 2 ? work.name : null,
      workMs: work && work.ms >= late / 2 ? Math.round(work.ms) : null,
    }
    held.push(turn)
    if (held.length > 20) held.shift()
    let context: Record<string, unknown> = {}
    try {
      context = options.context?.() ?? {}
    } catch {
      // what else ran is a courtesy: the line goes out without it
    }
    log.warn('the server was busy and answered nothing', {
      heldMs: turn.ms,
      ...(options.cpuMs ? { cpuMs: Math.round(cpuSpent) } : {}),
      ...(turn.work ? { work: turn.work, workMs: turn.workMs } : {}),
      ...(requests.length ? { requests } : {}),
      ...context,
    })
    return turn
  }

  return {
    start() {
      last = now()
      cpu = options.cpuMs?.() ?? 0
      takeLongest()
      takeAnswering()
      timer ??= setInterval(look, everyMs)
      unref(timer)
    },
    stop() {
      if (timer) clearInterval(timer)
      timer = null
    },
    /** One look now, for tests, which don't wait for the timer. */
    look,
    /** The last long turns, newest last. */
    held: (): readonly HeldTurn[] => held,
  }
}

export type LoopWatch = ReturnType<typeof createLoopWatch>
