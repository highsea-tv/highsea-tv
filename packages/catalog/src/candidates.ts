// SPDX-License-Identifier: AGPL-3.0-only
// The candidates file (docs/plans/indexer-catalog-upkeep.md, part B, "The candidates file"): every
// site considered for the catalog, in it or not, with its status and why.
//
//   catalog/indexers/candidates.yml   one entry per site, kept by hand
//
// It's a record for the maintainer, never part of a bundle: the build reads only `definitions/`,
// `beta/`, `logos/`, `CHANGES.md`, `releases.json`, `verified.json` and `stages.json`. A test
// holds it to the definitions: each has an entry on its own channel, and each such entry has one.
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { readYaml } from './load.ts'

/** Where a site stands: `in-catalog` is `definitions/` (both channels), `beta` is `beta/` only. */
export const CANDIDATE_STATUSES = [
  'candidate',
  'in-catalog',
  'beta',
  'held',
  'rejected',
  'gone',
] as const
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number]

/** The plan's bar for adding a definition: a documented API, an RSS feed, HTML pages, or none. */
export const RUNGS = ['api', 'rss', 'html', 'none'] as const
export const FOCUSES = ['films', 'tv', 'anime', 'music', 'general'] as const
/** What sits in front of the site, whether or not it challenges highsea. */
export const PROTECTIONS = [
  'none',
  'cloudflare',
  'ddos-guard',
  'challenge',
  'proof-of-work',
] as const

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date like 2026-11-19.')
const url = z.url({ protocol: /^https?$/ })

/**
 * One site. Only `id`, `name` and `status` are always there: a field the records don't give is
 * left out rather than guessed.
 */
export const candidateSchema = z
  .strictObject({
    /** The definition's id when there is one; otherwise a short name for the site. */
    id: z.string().regex(/^[a-z0-9][a-z0-9-]*$/, 'Use lower case letters, digits and dashes.'),
    name: z.string().min(1).max(100),
    /** Where the site answered, newest first. */
    links: z.array(url).min(1).max(10).optional(),
    status: z.enum(CANDIDATE_STATUSES),
    rung: z.enum(RUNGS).optional(),
    documentation: url.optional(),
    focus: z.enum(FOCUSES).optional(),
    protection: z.enum(PROTECTIONS).optional(),
    /** What the site asks of clients, in its own words or close to them. */
    terms: z.string().min(1).optional(),
    /** When this entry was last looked at. */
    checked: date.optional(),
    /** Why it's held, rejected or gone (for gone, that day's result). */
    reason: z.string().min(1).optional(),
    /** For a held one: whose word, or which part, it waits on. */
    waitsOn: z.string().min(1).optional(),
    notes: z.string().min(1).optional(),
  })
  .superRefine((c, ctx) => {
    if ((c.status === 'held' || c.status === 'rejected' || c.status === 'gone') && !c.reason)
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `A ${c.status} site needs a reason.`,
      })
    if (c.status === 'held' && !c.waitsOn)
      ctx.addIssue({
        code: 'custom',
        path: ['waitsOn'],
        message: 'A held site says whose word it waits on.',
      })
    if (c.waitsOn && c.status !== 'held')
      ctx.addIssue({
        code: 'custom',
        path: ['waitsOn'],
        message: 'Only a held site waits on someone.',
      })
  })
export type Candidate = z.infer<typeof candidateSchema>

export const candidatesFileSchema = z.array(candidateSchema)

/** Reads and checks the file: YAML's core schema, plain data only, as the definitions are read. */
export function readCandidates(file: string): Candidate[] {
  return candidatesFileSchema.parse(readYaml(readFileSync(file, 'utf8')))
}

/** A definition as the catalog holds it: `stable` from `definitions/`, `beta` from `beta/` only. */
export type CatalogDefinitionRef = {
  id: string
  from: 'stable' | 'beta'
  links?: readonly string[]
}

/**
 * What doesn't agree between the candidates and the catalog, one line each: a repeated id, a
 * definition without an entry on its own channel, an entry marked `in-catalog` or `beta` without
 * a definition there, and an entry whose first address isn't its definition's.
 */
export function candidateProblems(
  candidates: readonly Candidate[],
  definitions: readonly CatalogDefinitionRef[],
): string[] {
  const problems: string[] = []
  const byId = new Map<string, Candidate>()
  for (const c of candidates) {
    if (byId.has(c.id)) problems.push(`${c.id}: listed more than once.`)
    else byId.set(c.id, c)
  }
  const defs = new Map<string, CatalogDefinitionRef>()
  // a file in beta/ replaces the stable one on Beta, but the definition is still in the catalog
  for (const d of definitions) if (!defs.has(d.id) || d.from === 'stable') defs.set(d.id, d)
  const statusFor = (d: CatalogDefinitionRef): CandidateStatus =>
    d.from === 'stable' ? 'in-catalog' : 'beta'
  for (const d of defs.values()) {
    const c = byId.get(d.id)
    if (!c) problems.push(`${d.id}: a definition with no entry.`)
    else if (c.status !== statusFor(d))
      problems.push(`${d.id}: marked ${c.status}, but its definition is ${statusFor(d)}.`)
    else if (d.links?.[0] && c.links?.[0] !== d.links[0])
      problems.push(`${d.id}: its first address isn’t its definition’s (${d.links[0]}).`)
    // a generic definition has no address of its own (the owner gives one), so neither has its entry
    else if (!d.links?.length && c.links?.length)
      problems.push(`${d.id}: its definition has no address, so its entry gives none.`)
  }
  for (const c of byId.values())
    if ((c.status === 'in-catalog' || c.status === 'beta') && !defs.has(c.id))
      problems.push(`${c.id}: marked ${c.status}, but there’s no definition with that id.`)
  return problems
}
