// SPDX-License-Identifier: AGPL-3.0-only
// The event loop's watch (HT-187): a turn held past the threshold is one line in the log, naming
// the labelled work that held it, many short calls added up, or the jobs running when none did.
import { describe, expect, test } from 'bun:test'
import { answering, createLoopWatch, labelled, takeLongest } from '../src/loop.ts'

function capture() {
  const lines: { message: string; fields?: Record<string, unknown> }[] = []
  const logger = {
    debug: () => {},
    info: () => {},
    warn: (message: string, fields?: Record<string, unknown>) => lines.push({ message, fields }),
    error: () => {},
    child: () => logger,
  }
  return { lines, logger: logger as never }
}

/** Holds the thread for `ms`, as a long synchronous piece of work does. */
const hold = (ms: number) => {
  const until = performance.now() + ms
  while (performance.now() < until) {}
}

describe('the event loop’s watch', () => {
  test('a turn past the threshold is a line naming the labelled work', () => {
    const { lines, logger } = capture()
    let t = 0
    const watch = createLoopWatch({ logger, thresholdMs: 100, everyMs: 50, now: () => t })
    watch.start()
    t = 60
    expect(watch.look()).toBeNull()
    labelled('health check', () => hold(30))
    t = 400
    const turn = watch.look()
    expect(turn).toMatchObject({ ms: 290, work: null })
    // the work counts only when it held most of the wait: 30 ms of 290 didn't
    expect(lines).toEqual([
      { message: 'the server was busy and answered nothing', fields: { heldMs: 290 } },
    ])
    watch.stop()
  })

  test('a line says how much of the wait was work, so the rest was the disk’s or another’s', () => {
    const { lines, logger } = capture()
    let t = 0
    let cpu = 5_000
    const watch = createLoopWatch({
      logger,
      thresholdMs: 100,
      everyMs: 50,
      now: () => t,
      cpuMs: () => cpu,
    })
    watch.start()
    t = 1_050
    cpu += 40
    watch.look()
    expect(lines.map((l) => l.fields)).toEqual([{ heldMs: 1_000, cpuMs: 40 }])
    watch.stop()
  })

  test('many short calls of one label add up to the name', () => {
    const { lines, logger } = capture()
    let t = 0
    const watch = createLoopWatch({ logger, thresholdMs: 20, everyMs: 10, now: () => t })
    watch.start()
    for (let i = 0; i < 20; i++) labelled('torrent connections', () => hold(2))
    labelled('playback sweep', () => hold(1))
    t = 10 + 45
    expect(watch.look()?.work).toBe('torrent connections')
    expect(lines[0]?.fields).toMatchObject({ heldMs: 45, work: 'torrent connections' })
    watch.stop()
  })

  test('what else was running goes beside the line, and labels are forgotten after each look', () => {
    const { lines, logger } = capture()
    let t = 0
    const watch = createLoopWatch({
      logger,
      thresholdMs: 100,
      everyMs: 50,
      now: () => t,
      context: () => ({ jobs: ['shows.scan'] }),
    })
    watch.start()
    t = 1_250
    watch.look()
    expect(lines[0]?.fields).toEqual({ heldMs: 1_200, jobs: ['shows.scan'] })
    expect(takeLongest()).toBeNull()
    expect(labelled('x', () => 7)).toBe(7)
    expect(takeLongest()?.name).toBe('x')
    watch.stop()
  })

  test('on a real timer, a blocked second is seen', async () => {
    const { lines, logger } = capture()
    const watch = createLoopWatch({ logger, thresholdMs: 150, everyMs: 20 })
    watch.start()
    await new Promise((r) => setTimeout(r, 50))
    labelled('shows backfill', () => hold(300))
    await new Promise((r) => setTimeout(r, 60))
    watch.stop()
    expect(lines).toHaveLength(1)
    expect(lines[0]?.fields?.work).toBe('shows backfill')
    expect(Number(lines[0]?.fields?.heldMs)).toBeGreaterThanOrEqual(150)
  })

  test('the requests answered during the turn, or still in hand, are named, then forgotten', async () => {
    const { lines, logger } = capture()
    let t = 0
    const watch = createLoopWatch({ logger, thresholdMs: 100, everyMs: 50, now: () => t })
    watch.start()
    let finish = () => {}
    const waiting = answering('GET /api/v1/waiting', () => new Promise<void>((r) => (finish = r)))
    await answering('GET /api/v1/shows', async () => hold(5))
    await expect(
      answering('GET /api/v1/failed', async () => {
        throw new Error('no')
      }),
    ).rejects.toThrow('no')
    t = 1_050
    watch.look()
    const named = (lines[0]?.fields?.requests ?? []) as string[]
    expect([...named].sort()).toEqual([
      'GET /api/v1/failed',
      'GET /api/v1/shows',
      'GET /api/v1/waiting',
    ])
    finish()
    await waiting
    t = 1_100
    expect(watch.look()).toBeNull()
    t = 2_150
    watch.look()
    // nothing was being answered in this one
    expect(lines[1]?.fields).toEqual({ heldMs: 1_000 })
    watch.stop()
  })
})
