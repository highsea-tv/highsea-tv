// SPDX-License-Identifier: AGPL-3.0-only
// The catalog's `challenges` kind (ADR 0071, docs/plans/indexer-challenges.md › The challenge's
// markers as catalog data): what the browser check solver looks for and clicks, in
// `@highsea-tv/schemas/challenges`'s format, read whole by the small-kind reader (entries.ts), so a
// change on Cloudflare's side is fixed with a catalog-only publish (ADR 0069).
import {
  type ChallengeMarkers,
  challengeEngineSupports,
  formatMarkersIssues,
  validateChallengeMarkers,
} from '@highsea-tv/schemas/challenges'
import { createEntryCatalog, type EntryCatalogDeps } from './entries.ts'

export const CHALLENGES_KIND = 'challenges'
export const CHALLENGES_CHECK_JOB = 'catalog.check.challenges'

export function createChallengeCatalog(deps: EntryCatalogDeps) {
  const catalog = createEntryCatalog<ChallengeMarkers>(
    {
      kind: CHALLENGES_KIND,
      checkJob: CHALLENGES_CHECK_JOB,
      label: 'browser check markers',
      validate(raw) {
        const result = validateChallengeMarkers(raw)
        return result.ok
          ? { ok: true, value: result.definition }
          : { ok: false, message: formatMarkersIssues(result.errors) }
      },
      supports: (v) => challengeEngineSupports(v),
      minEngineVersion: (d) => d.minEngineVersion,
    },
    deps,
  )
  return { ...catalog, markers: catalog.entries }
}

export type ChallengeCatalog = ReturnType<typeof createChallengeCatalog>
