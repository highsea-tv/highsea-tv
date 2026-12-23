// SPDX-License-Identifier: AGPL-3.0-only
// Reading every show without holding the server. A show's facts come from TMDB's answers for it and
// each of its seasons, parsed, so the owner's 252 shows in one go stopped every other request for 2
// to 4 seconds on a NAS (2026-12-23). Node's guide gives the remedy, partitioning: a bounded piece
// of work, then a turn for whatever else is waiting
// (https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop#partitioning).

/** How many shows are read before the next turn. */
export const SHOWS_A_TURN = 4

/** Lets the requests, sockets and timers that are waiting run. */
export const nextTurn = () => new Promise<void>((r) => setImmediate(r))
