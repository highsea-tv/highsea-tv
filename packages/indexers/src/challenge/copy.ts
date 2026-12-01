// SPDX-License-Identifier: AGPL-3.0-only
// The solver's words, as an indexer's health line shows them (A9) and the log keeps them, written
// to docs/brand/brief.md § 6: plain, calm, specific. Like the engine's other failure lines
// (http.ts) and the VPN's (packages/vpn/src/copy.ts), they're the server's own; X2 adds A9's badge
// and the switch's words in @highsea-tv/i18n.

export const challengeCopy = {
  /** The solver can't run on this server; `why` is one of the launcher's reasons. */
  unavailable: (service: string, why: string) =>
    `The site showed a ${service} challenge page, which highsea can’t pass here: ${why}.`,
  /** A solve ran out of time, or the site challenged again straight after one. */
  failed: (service: string) =>
    `The site’s browser check (${service}) didn’t let highsea through. It will try again later.`,
  /** The browser didn't start or stopped answering. */
  browserFailed: (service: string) =>
    `highsea’s browser couldn’t pass the site’s browser check (${service}): it didn’t start or stopped answering.`,
  /** A solve of that site ran less than 10 minutes ago. */
  tooSoon: (service: string) =>
    `The site showed a ${service} challenge page again. highsea passes a site’s check at most once every 10 minutes, so it will try again later.`,
  /** Settings' "Pass browser checks" is off (the plan's What the admin shows). */
  off: (service: string) =>
    `The site showed a ${service} challenge page, which highsea can’t pass with browser checks turned off in Settings › General.`,
  captcha: (name: string) => `The site asks a person to solve ${name}, which highsea can’t do.`,
  block: (service: string) => `The site refuses highsea’s requests (${service}’s Access denied).`,
  /** The VPN is meant to carry indexers and is down: the browser waits as the engine does. */
  noWayOut: 'Indexers go through the VPN, which isn’t connected, so highsea’s browser waits too.',
}
