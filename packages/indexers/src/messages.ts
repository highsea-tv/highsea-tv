// SPDX-License-Identifier: AGPL-3.0-only
// What the indexers' service says in its own words, in @highsea-tv/i18n's form (CLAUDE.md: strings
// go in @highsea-tv/i18n), written to docs/brand/brief.md § 6: plain, calm, specific. The engine's
// older failure lines (http.ts) and the solver's (challenge/copy.ts) are still inline.
import { createT, defineMessages } from '@highsea-tv/i18n'

export const indexerMessages = defineMessages({
  /**
   * A search, or an add's test, ran out of time while highsea's browser was still passing its
   * site's check (HT-142). The solve goes on and keeps what it earns.
   */
  'challenge.tooLong':
    'The site’s browser check took longer than highsea waits for one, {seconds, plural, one {# second} other {# seconds}}. If highsea’s browser still gets through, it keeps the pass, so the next try should work.',
  /**
   * Every address a definition lists was tried and none could be reached at all (ADR 0033,
   * 2026-12-02): `tried` is each one's host and code, as `yts.mx (ENOTFOUND), yts.pw (ECONNREFUSED)`.
   */
  'addresses.noneReached':
    '{count, plural, one {The indexer’s address couldn’t be reached} other {None of the indexer’s # addresses could be reached}}: {tried}. The site may be down, or it may have moved.',
})

export const indexerT = createT(indexerMessages)
