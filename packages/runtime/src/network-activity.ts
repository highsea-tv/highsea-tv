// SPDX-License-Identifier: AGPL-3.0-only
// The network's whole activity for the dashboard's Network widget (HT-60): the torrent client's
// rates both ways, which the downloads service already samples a second at a time, and what the
// server sends to players, which nothing measured before. `/stream` counts the bytes it hands to
// each response (direct play, direct stream and transcodes alike) into `sent`, and a sample a
// second turns the count into a rate. An hour of samples stays in memory (the widget's longest
// setting); nothing is written to the database, so a restart starts the graph again.
//
// A read averages the samples over steps that sit at fixed times on the clock, and gives a step
// only once it's over. So a point never changes after it's drawn: the graph moves left a step at a
// time. Averaging back from the moment of the read put each second in a different group every time,
// and every point on the graph moved at every refresh.
import { type Clock, iso } from '@highsea-tv/core'
import { unref } from '@highsea-tv/core/timers'

/** One sample a second. */
const STEP_MS = 1000
/** The most steps a read is cut into: one every five seconds over ten minutes. */
const STEPS = 120
/**
 * An hour of samples, the Network widget's longest window, and two of its 30-second steps more: the
 * step still filling, and the one at the window's far end, whole until it leaves.
 */
const KEEP = 3660
/** The seconds the current figures are averaged over: a stream's bytes go out in bursts. */
const NOW_SAMPLES = 5

type Sample = { at: number; down: number; up: number; streams: number }

export type NetworkActivityDeps = {
  clock: Clock
  /** The torrent client's rates now, bytes a second. */
  torrents(): { down: number; up: number }
  /** How many torrents download and seed now. */
  counts(): { downloads: number; seeding: number }
  /** How many streams play now, by where the player is. */
  streams(): { local: number; remote: number }
}

export function createNetworkActivity(deps: NetworkActivityDeps) {
  const samples: Sample[] = []
  let sent = 0
  let last = deps.clock.now()

  type Rates = Omit<Sample, 'at'>
  const mean = (group: Sample[]): Rates => {
    const of = (k: keyof Rates) =>
      group.length ? Math.round(group.reduce((n, s) => n + s[k], 0) / group.length) : 0
    return { down: of('down'), up: of('up'), streams: of('streams') }
  }

  function sample() {
    const now = deps.clock.now()
    const seconds = Math.max(STEP_MS, now - last) / 1000
    const t = deps.torrents()
    samples.push({ at: now, down: t.down, up: t.up, streams: sent / seconds })
    if (samples.length > KEEP) samples.shift()
    sent = 0
    last = now
  }

  return {
    /** Bytes `/stream` just handed to a player. */
    sent(bytes: number) {
      sent += bytes
    },

    /** Samples a second until the returned function is called. */
    start() {
      last = deps.clock.now()
      const timer = setInterval(sample, STEP_MS)
      unref(timer)
      return () => clearInterval(timer)
    },

    /** Takes a sample now: for tests, which don't wait a second. */
    sample,

    /** The last `minutes` in at most 120 steps (so 121 points), and what's running now. */
    read(minutes = 10) {
      const step = Math.max(1, Math.ceil((minutes * 60) / STEPS)) * STEP_MS
      // a sample measures the second before it, so one taken as a step ends belongs to that step
      const groups = new Map<number, Sample[]>()
      for (const s of samples) {
        const key = Math.ceil(s.at / step)
        const group = groups.get(key)
        if (group) group.push(s)
        else groups.set(key, [s])
      }
      // the last step that's over, by the samples themselves: a late one can't change it any more
      const end = Math.floor((samples.at(-1)?.at ?? 0) / step)
      const out: (Rates & { at: string })[] = []
      for (let key = end - Math.floor((minutes * 60_000) / step); key <= end; key++) {
        const group = groups.get(key)
        // none while the server was held up: the graph draws across the gap
        if (group) out.push({ at: iso(key * step), ...mean(group) })
      }
      return {
        minutes,
        samples: out,
        now: mean(samples.slice(-NOW_SAMPLES)),
        ...deps.counts(),
        streams: deps.streams(),
      }
    },
  }
}

export type NetworkActivityService = ReturnType<typeof createNetworkActivity>
