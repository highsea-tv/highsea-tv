// SPDX-License-Identifier: AGPL-3.0-only
// Discover's Sort and Filters (HT-150's prototype, built in HT-153): the Sort choice, the Filters
// panel's sections and choices, the filters in force, their empty state and Keep looking.
import { defineMessages } from '@highsea-tv/i18n'

export const discoverFilters = defineMessages({
  sort: 'Sort',
  sortBy: 'Sort by',
  'sort.trending': 'Trending',
  'sort.popular': 'Popular',
  'sort.rating': 'Top rated',
  'sort.newest': 'Newest',
  'sort.oldest': 'Oldest',
  'sort.title': 'Title',
  /** Under the chips, while a filter is on and Trending is the choice (the owner's answer of 2026-12-01). */
  trendingFiltered:
    'Sorted by Popular while filters are on, since Trending can’t be filtered. Clear the filters to see Trending again.',

  filters: 'Filters',
  /** The Filters button on a narrow window, with the count in force. */
  filtersCount: 'Filters · {count}',
  /** Read with the count on the panel's heading. */
  filtersOn: '{count, plural, one {# filter on} other {# filters on}}',
  showFilters: 'Show filters',
  hideFilters: 'Hide filters',
  clearAll: 'Clear all',
  inForce: 'Filters in force',
  remove: 'Remove {name}',
  /** The narrow window's sheet's button: closes it on the results. */
  showResults: '{count, plural, =0 {No titles to show} one {Show # title} other {Show # titles}}',
  /** While a search is typed, the filters wait (the owner's answer of 2026-12-01). */
  searching: 'Sort and filters wait while you search. Clear the search to use them again.',
  searchingKept:
    '{count, plural, one {# filter is kept for then.} other {# filters are kept for then.}}',

  availability: 'Availability',
  library: 'In your library',
  'library.not-added': 'Not added',
  'library.missing': 'Missing',
  'library.downloading': 'Downloading',
  'library.in-library': 'In library',
  release: 'Release',
  /** Films' release window is one choice (the owner's answer 2 of 2026-12-02). */
  'release.any': 'Any time',
  'release.cinemas': 'In cinemas',
  'release.upcoming': 'Coming soon',
  'release.home': 'At home',
  'release.aired': 'Aired',
  'release.unaired': 'Not aired yet',

  year: 'Release year',
  yearFrom: 'From',
  yearTo: 'To',
  'year.this': 'This year',
  'year.decade': '{decade}s',
  'year.before': 'Before {year}',
  yearRange: '{from}–{to}',
  yearFromOnly: '{from} and later',
  yearToOnly: 'Up to {to}',

  rating: 'Rating',
  'rating.any': 'Any',
  'rating.min': '{stars}+',
  'rating.minLabel': 'At least {stars} out of 5',
  'rating.chip': 'Rated {stars}+',

  genre: 'Genre',

  people: 'Cast and crew',
  peopleSearch: 'Search for a person',
  peoplePlaceholder: 'Name',
  peopleMatches: 'People matching “{query}”',
  peopleNone: 'No one by that name on TMDB.',
  /** A chip's name while the person or network it names is looked up. */
  nameLoading: 'Loading name',
  /** A person the address names whom TMDB can't name. */
  personUnknown: 'Someone on TMDB',
  peoplePick: 'Pick {name}, {detail}',
  /** A person's department and up to three titles they're known for. */
  peopleDetail: '{department} · {titles}',
  /** Several people: the titles with all of them. */
  peopleAll: 'Titles with everyone picked.',

  more: 'More',
  runtime: 'Runtime',
  'runtime.any': 'Any',
  'runtime.short': 'Under 40 min',
  'runtime.feature': '40 min to 2 hours',
  'runtime.long': 'Over 2 hours',
  language: 'Original language',
  'language.any': 'Any language',
  status: 'Status',
  'status.returning': 'Returning',
  'status.ended': 'Ended',
  network: 'Network',
  networkSearch: 'Search for a network',
  networkPlaceholder: 'Name',
  networkMatches: 'Networks matching “{query}”',
  networkNone: 'No network by that name.',
  /** A network the address names that the server can't name. */
  networkUnknown: 'A network',
  networkPick: 'Pick {name}',
  /** Before the server's first download of TMDB's network list (the owner's answer 13). */
  networksLater: 'More networks appear once highsea has fetched TMDB’s list.',

  'empty.title': 'No titles match these filters',
  'empty.body': 'Remove a filter above, or clear them all.',
  'empty.clear': 'Clear all filters',
  /**
   * The library's state narrowed every answer read so far to nothing, with more to read: how many
   * of TMDB's titles were looked through (docs/plans/discover-filters.md › The library's state).
   */
  looked:
    '{count, plural, one {Looked through # title, none matched yet} other {Looked through # titles, none matched yet}}',
  lookedBody: 'TMDB has more to look through. Keep looking, or change the filters.',
  keepLooking: 'Keep looking',
  /** The grid's name: what it shows, in what order. */
  gridLabel: '{kind} by {sort}',
  'kind.movies': 'Movies',
  'kind.shows': 'Shows',
})
