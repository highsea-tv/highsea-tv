// SPDX-License-Identifier: AGPL-3.0-only
// The admin's routes (one-client-platform-d.md › D2), one file per area: the dashboard and the
// System widgets' sources; movies, metadata and their settings' reads; collections, Wanted and
// curation; the work (the queue, history, the blocklist, downloads, both imports, Now playing);
// subtitles and indexers. The transport merges them under the routes it answers itself.
import { artworkAnswers } from './artwork.ts'
import { curationAnswers } from './curation.ts'
import { dashboardAnswers } from './dashboard.ts'
import { findAnswers } from './find.ts'
import { flowsAnswers } from './flows.ts'
import { integrationsAnswers } from './integrations.ts'
import { itemWorkKit } from './item-work.ts'
import type { AdminKit, Answers } from './kit.ts'
import { libraryBulkAnswers } from './library-bulk.ts'
import { moviesAnswers } from './movies.ts'
import { musicAnswers } from './music.ts'
import { peopleAnswers } from './people.ts'
import { qualityAnswers } from './quality.ts'
import { settingsGeneralAnswers } from './settings-general.ts'
import { showsAnswers } from './shows.ts'
import { subtitlesAnswers } from './subtitles.ts'
import { systemAnswers } from './system.ts'
import { workAnswers } from './work.ts'

export type { AdminKit } from './kit.ts'

export function adminAnswers(base: AdminKit): Answers {
  const work = itemWorkKit(base)
  const kit: AdminKit = { ...base, work: work.kit }
  const out: Record<string, Record<string, unknown>> = {}
  const shows = showsAnswers(kit)
  const music = musicAnswers(kit)
  for (const area of [
    work.answers,
    dashboardAnswers(kit),
    moviesAnswers(kit),
    artworkAnswers(kit),
    curationAnswers(kit),
    workAnswers(kit),
    subtitlesAnswers(kit),
    qualityAnswers(kit),
    shows,
    music,
    findAnswers({ series: shows.series ?? {}, musicLibrary: music.musicLibrary ?? {} }),
    integrationsAnswers(kit),
    peopleAnswers(kit),
    flowsAnswers(kit),
    settingsGeneralAnswers(kit),
    systemAnswers(kit),
    // managing the library in bulk's prototype round (HT-167): drafted routes only
    libraryBulkAnswers(kit),
  ] as Record<string, Record<string, unknown>>[])
    for (const [group, routes] of Object.entries(area)) out[group] = { ...out[group], ...routes }
  return out as Answers
}
