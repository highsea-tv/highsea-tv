// SPDX-License-Identifier: AGPL-3.0-only
// Discover's drafted facets (HT-150, the prototype of Discover's filters): what each result's
// filters read beyond what the lists carry, which only the mock serves (api-contract's
// DISCOVER_FACETS). Films take theirs from the metadata source's real credits and languages; their
// age ratings and the shows' people, languages and votes are made up, as the shows are.
import { portraitArt } from '@highsea-tv/fixtures'
import { tmdbNumber } from '../films.ts'
import { movieMetadata, personId } from '../metadata.ts'
import type { ServerState } from '../seed.ts'

type Department = 'Acting' | 'Directing' | 'Writing' | 'Production' | 'Camera' | 'Sound' | 'Editing'

export type FacetPerson = { id: number; name: string; photo: string | null; department: Department }

const person = (name: string, department: Department): FacetPerson => ({
  id: tmdbNumber(personId(name)),
  name,
  photo: portraitArt(name),
  department,
})

/** Each person once, in the order given: the cast, then the crew. */
const once = (people: FacetPerson[]) => {
  const seen = new Set<number>()
  return people.filter((p) => !seen.has(p.id) && seen.add(p.id))
}

/**
 * A film's US age rating, which the metadata source doesn't keep: Blender's shorts are the
 * family's, the films before the ratings (1968) are Not rated, and the later horror is R.
 */
function certificationOf(title: string, year: number | null, genres: string[]): string {
  if (year !== null && year >= 2000) return genres.includes('Horror') ? 'PG-13' : 'PG'
  if (year !== null && year < 1968) return 'NR'
  return genres.some((g) => g.startsWith('Horror')) ? 'R' : title.length % 2 ? 'PG' : 'PG-13'
}

/** A film's facets, by its mock id. */
export function filmFacets(
  state: ServerState,
  film: { id: string; title: string; year: number | null; genres: string[] },
  now: number,
) {
  const meta = movieMetadata(state, film.id, now)
  const people = once([
    ...(meta?.cast ?? []).map((c) => person(c.name, 'Acting')),
    ...(meta?.crew ?? []).map((c) => person(c.name, c.department as Department)),
  ])
  return {
    originalLanguage: meta?.originalLanguage ?? 'en',
    certification: certificationOf(film.title, film.year, film.genres),
    people,
  }
}

/** The shows' people, languages and votes, by title: made up, as the shows are. */
const shows: Record<string, { cast: string[]; crew: string[]; language?: string; votes: number }> =
  {
    'The Glass Orchard': {
      cast: ['Niamh Corrigan', 'Ada Whitlock', 'Rosa Pell'],
      crew: ['Helen Marsh'],
      votes: 412,
    },
    'Deep Field': {
      cast: ['Tomas Brandt', 'Ines Okafor', 'Sam Achterberg'],
      crew: ['Marcus Lowe'],
      votes: 1890,
    },
    'Kitchen Porters': {
      cast: ['Dev Raman', 'Gail Penhallow', 'Rosa Pell'],
      crew: ['Helen Marsh'],
      votes: 2604,
    },
    'Low Country': {
      cast: ['Wade Kimbrough', 'Lena Ferris'],
      crew: ['Marcus Lowe', 'Ray Dunleavy'],
      votes: 986,
    },
    'The Lantern Keepers': {
      cast: ['Ada Whitlock', 'Callum Reid'],
      crew: ['Saoirse Daly'],
      votes: 744,
    },
    Saltmarsh: {
      cast: ['Gail Penhallow', 'Callum Reid', 'Joe Aldous'],
      crew: ['Saoirse Daly', 'Ray Dunleavy'],
      votes: 5120,
    },
    Orbital: { cast: ['Ines Okafor', 'Yuki Sato'], crew: ['Marcus Lowe'], votes: 3301 },
    'Paper Kingdoms': { cast: ['Dev Raman', 'Mira Holt'], crew: ['Ben Ashcroft'], votes: 1544 },
    'Night Shift at Hollow Creek': {
      cast: ['Lena Ferris', 'Joe Aldous'],
      crew: ['Ben Ashcroft'],
      votes: 655,
    },
    Wildwater: { cast: ['Anouk Visser'], crew: ['Anouk Visser'], language: 'nl', votes: 2203 },
    'The Cartographers': {
      cast: ['Yuki Sato', 'Mira Holt'],
      crew: ['Kenji Arai'],
      language: 'ja',
      votes: 1288,
    },
    'Iron & Ivy': { cast: ['Niamh Corrigan', 'Callum Reid'], crew: ['Helen Marsh'], votes: 921 },
    'Ghost Signal': {
      cast: ['Tomas Brandt', 'Ada Whitlock'],
      crew: ['Saoirse Daly'],
      votes: 1730,
    },
    Fathom: { cast: ['Sam Achterberg', 'Lena Ferris'], crew: ['Marcus Lowe'], votes: 2410 },
    'Small Town Radio': {
      cast: ['Wade Kimbrough', 'Mira Holt'],
      crew: ['Ben Ashcroft'],
      votes: 803,
    },
    'A Season of Bees': {
      cast: ['Rosa Pell', 'Joe Aldous'],
      crew: ['Helen Marsh'],
      language: 'fr',
      votes: 377,
    },
    Nordlys: {
      cast: ['Ingrid Solberg', 'Anouk Visser'],
      crew: ['Kenji Arai'],
      language: 'no',
      votes: 268,
    },
    'The Long Weekend': { cast: ['Dev Raman', 'Joe Aldous'], crew: ['Ben Ashcroft'], votes: 1402 },
    Undertow: {
      cast: ['Ines Okafor', 'Wade Kimbrough'],
      crew: ['Ray Dunleavy'],
      votes: 3015,
    },
    'Hollow Pines': {
      cast: ['Callum Reid', 'Niamh Corrigan'],
      crew: ['Saoirse Daly'],
      votes: 0,
    },
    'Night Ferry': {
      cast: ['Yuki Sato', 'Tomas Brandt'],
      crew: ['Kenji Arai'],
      language: 'ja',
      votes: 0,
    },
  }

/** Directors and writers on the shows: the crew's department, the rest are Directing. */
const writers = new Set(['Helen Marsh', 'Ben Ashcroft', 'Saoirse Daly'])

/** A show's facets, by its title. */
export function showFacets(show: { title: string; endYear: number | null }) {
  const s = shows[show.title]
  return {
    originalLanguage: s?.language ?? 'en',
    voteCount: s?.votes ?? 0,
    status: show.endYear === null ? ('returning' as const) : ('ended' as const),
    people: once([
      ...(s?.cast ?? []).map((n) => person(n, 'Acting')),
      ...(s?.crew ?? []).map((n) => person(n, writers.has(n) ? 'Writing' : 'Directing')),
    ]),
  }
}
