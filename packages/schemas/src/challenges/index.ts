// SPDX-License-Identifier: AGPL-3.0-only
// @highsea-tv/schemas/challenges: the catalog's `challenges` kind (docs/plans/indexer-challenges.md
// › The challenge's markers as catalog data, ADR 0071). What the solver looks for and clicks on a
// browser check (the titles, the challenge script's path, the elements, the widget's frame and
// where to click in it, the hosts a challenge page loads from, the captchas that wait for a person
// and the pages that refuse) changes when the service changes it, a few times a year. Those facts
// are data here, signed and published like the indexers (ADR 0034), so a fix is a catalog-only
// publish (ADR 0069); the mechanism (the browser, the protocol, the proxy, the clicks) is code.
//
// Every pattern is a plain substring, matched without regard to case: no regular expression comes
// from the catalog, so no entry can make the engine's matching slow. Pure: no I/O.
import { z } from 'zod'
import { compareVersions, engineSupports, isSemver } from '../indexers/version.ts'

/**
 * The markers' format version. An entry names the oldest it needs (`minEngineVersion`); a server
 * skips an entry it can't use, as it does indexer definitions (ADR 0007).
 */
export const CHALLENGE_ENGINE_VERSION = '1.0.0'

export { compareVersions as compareChallengeVersions }

export function challengeEngineSupports(
  required: string,
  engine: string = CHALLENGE_ENGINE_VERSION,
): boolean {
  return engineSupports(required, engine)
}

const semver = z.string().refine(isSemver, 'Use a version like 1.0.0.')
const https = z
  .string()
  .max(300)
  .regex(/^https:\/\/[^\s]+$/, 'Use an https:// address.')
const pattern = z.string().min(3).max(120)
const host = z
  .string()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/,
    'A host name, like example.com.',
  )

export const challengeMarkersSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'Lowercase letters, digits and hyphens.'),
    version: semver,
    minEngineVersion: semver,
    name: z.string().min(1).max(60),
    /** What makes an answer, or the page the browser shows, this service's challenge. */
    detect: z
      .object({
        /** A response header and the value that marks a challenge, in any letter case. */
        headers: z
          .array(z.object({ name: z.string().regex(/^[a-z0-9-]{1,60}$/), value: pattern }))
          .max(5)
          .default([]),
        /** The page's whole title while the challenge waits. */
        titles: z.array(z.string().min(1).max(120)).max(20).default([]),
        /** A part of a script's or frame's address that only the challenge loads. */
        scripts: z.array(pattern).max(10).default([]),
        /** Ids of elements only the challenge page has. */
        elementIds: z
          .array(z.string().regex(/^[A-Za-z][\w-]{0,60}$/))
          .max(20)
          .default([]),
      })
      .strict(),
    /** The widget a managed challenge may wait on, and where a click on it goes. */
    click: z
      .object({
        /** A part of the widget frame's address. */
        frame: pattern,
        /** How far in from the frame's left edge, in CSS pixels; vertically it's centred. */
        offsetX: z.number().int().min(1).max(300),
        /** How long the page is left alone before the first click, and between clicks. */
        afterMs: z.number().int().min(1000).max(30_000),
        everyMs: z.number().int().min(1000).max(30_000),
      })
      .strict()
      .optional(),
    /** The cookies passing sets; the clearance is held only when the first of them is there. */
    clearance: z
      .object({
        cookies: z
          .array(z.string().regex(/^[\w.-]{1,60}$/))
          .min(1)
          .max(5),
      })
      .strict(),
    /** Hosts the challenge page loads from, which the browser's proxy allows beside the site's. */
    hosts: z.array(host).max(10).default([]),
    /** Checks that wait for a person (hCaptcha, reCAPTCHA, a site's own Turnstile): named, never tried. */
    captchas: z
      .array(z.object({ name: z.string().min(1).max(60), pattern }).strict())
      .max(10)
      .default([]),
    /** Pages that refuse rather than challenge, such as Cloudflare's error 1020. */
    blocks: z
      .object({
        titles: z.array(z.string().min(1).max(120)).max(10).default([]),
        texts: z.array(pattern).max(10).default([]),
      })
      .strict()
      .default({ titles: [], texts: [] }),
    /** The documentation and projects each fact comes from. */
    sources: z.array(https).min(1).max(10),
  })
  .strict()

export type ChallengeMarkers = z.infer<typeof challengeMarkersSchema>

export type MarkersIssue = { path: string; message: string }
export type MarkersValidation =
  | { ok: true; definition: ChallengeMarkers }
  | { ok: false; errors: MarkersIssue[] }

/** The shape, plus what a shape can't say: an entry must be able to tell a challenge at all. */
export function validateChallengeMarkers(input: unknown): MarkersValidation {
  const parsed = challengeMarkersSchema.safeParse(input)
  if (!parsed.success)
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    }
  const d = parsed.data
  const errors: MarkersIssue[] = []
  if (!d.detect.headers.length && !d.detect.titles.length && !d.detect.scripts.length)
    errors.push({
      path: 'detect',
      message: 'An entry needs a header, a title or a script to tell its challenge by.',
    })
  return errors.length ? { ok: false, errors } : { ok: true, definition: d }
}

/** One line per problem, for logs and the pipeline's output. */
export function formatMarkersIssues(issues: readonly MarkersIssue[]): string {
  return issues.map((i) => `${i.path || '(root)'}: ${i.message}`).join('\n')
}
