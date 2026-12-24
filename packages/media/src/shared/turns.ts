// SPDX-License-Identifier: AGPL-3.0-only
// Reading many titles without holding the server. A title's facts come from TMDB's answers for it
// (a show's from each of its seasons too), parsed, so the owner's 252 shows in one go stopped every
// other request for 2 to 4 seconds on a NAS, and Home's rows for 0.8 (2026-12-23). Node's guide
// gives the remedy, partitioning: a bounded piece of work, then a turn for whatever else is waiting
// (https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop#partitioning).

/** How many shows are read before the next turn. */
export const SHOWS_A_TURN = 4

/** How many films: one answer each, where a show has its seasons' as well. */
export const FILMS_A_TURN = 10

export { nextTurn } from '@highsea-tv/core/timers'

/** `read`, the first time it's asked for, and the same answer after that: for one piece of work. */
export function readOnce<T>(read: () => T): () => T {
  let kept: { value: T } | null = null
  return () => {
    kept ??= { value: read() }
    return kept.value
  }
}
