// SPDX-License-Identifier: AGPL-3.0-only
// Discover's drafted facets (HT-150, the prototype of Discover's filters): what each result's
// filters read beyond what the lists carry, which only the mock serves (api-contract's
// DISCOVER_FACETS). Films take theirs from the metadata source's real credits and languages; their
// age ratings and the shows' languages and votes are made up, as the shows are.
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

/**
 * The shows' languages and votes, by title: made up, as the shows are. Shows have no people: TMDB's
 * Discover for shows can't ask for them (the owner's answer of 2026-12-01).
 */
const shows: Record<string, { language?: string; votes: number }> = {
  'The Glass Orchard': {
    votes: 412,
  },
  'Deep Field': {
    votes: 1890,
  },
  'Kitchen Porters': {
    votes: 2604,
  },
  'Low Country': {
    votes: 986,
  },
  'The Lantern Keepers': {
    votes: 744,
  },
  Saltmarsh: {
    votes: 5120,
  },
  Orbital: { votes: 3301 },
  'Paper Kingdoms': { votes: 1544 },
  'Night Shift at Hollow Creek': {
    votes: 655,
  },
  Wildwater: { language: 'nl', votes: 2203 },
  'The Cartographers': {
    language: 'ja',
    votes: 1288,
  },
  'Iron & Ivy': { votes: 921 },
  'Ghost Signal': {
    votes: 1730,
  },
  Fathom: { votes: 2410 },
  'Small Town Radio': {
    votes: 803,
  },
  'A Season of Bees': {
    language: 'fr',
    votes: 377,
  },
  Nordlys: {
    language: 'no',
    votes: 268,
  },
  'The Long Weekend': { votes: 1402 },
  Undertow: {
    votes: 3015,
  },
  'Hollow Pines': {
    votes: 0,
  },
  'Night Ferry': {
    language: 'ja',
    votes: 0,
  },
}

/** A show's facets, by its title. */
export function showFacets(show: { title: string; endYear: number | null }) {
  const s = shows[show.title]
  return {
    originalLanguage: s?.language ?? 'en',
    voteCount: s?.votes ?? 0,
    status: show.endYear === null ? ('returning' as const) : ('ended' as const),
  }
}
