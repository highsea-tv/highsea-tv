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
  /**
   * The same, when every address failed this server's own way: its resolver couldn't be asked or
   * gave up, or it has no route. The site may be fine, so the words don't say it moved.
   */
  'addresses.noneReachedHere':
    '{count, plural, one {The indexer’s address couldn’t be reached} other {None of the indexer’s # addresses could be reached}}: {tried}. This server couldn’t look the site up or has no route to it, so check its network, DNS or VPN; the site itself may be fine.',
  /**
   * A grab or search stopped trying the indexer's other addresses because its time ran out
   * (`overAddresses`' bound), after these.
   */
  'addresses.outOfTime':
    'The indexer couldn’t be reached at {tried}, and highsea stopped trying its other addresses after {seconds, plural, one {# second} other {# seconds}}.',
  /**
   * The one address the owner chose in Edit couldn't be reached at all (ADR 0033, 2026-12-03; the
   * owner's answer 4 of 2026-12-03): the fallback is off for it, so the words say so, without
   * naming the dialog. `others` is how many of the definition's addresses weren't tried.
   */
  'addresses.chosenUnreached':
    '{host} couldn’t be reached ({code}). It’s set to use only this address, so highsea doesn’t try {others, plural, one {its other address} other {its other # addresses}}. The site may be down, or it may have moved.',
  /** The same, when the failure was this server's own: its resolver, or no route. */
  'addresses.chosenUnreachedHere':
    '{host} couldn’t be reached ({code}). It’s set to use only this address, so highsea doesn’t try {others, plural, one {its other address} other {its other # addresses}}. This server couldn’t look the site up or has no route to it, so check its network, DNS or VPN; the site itself may be fine.',
})

export const indexerT = createT(indexerMessages)
