// SPDX-License-Identifier: AGPL-3.0-only
// A4 Discover (ADR 0021): the prototype's copy (docs/product/movies.md › Copy); Sort and the
// filters' own are ./discover-filters-messages.ts (HT-153, in place of the tabs).
import { defineMessages } from '@highsea-tv/i18n'

export const discover = defineMessages({
  title: 'Discover',
  description: 'Find a movie and add it. highsea searches your indexers and takes it from there.',
  search: 'Search for a movie',
  placeholder: 'Title, year or genre',
  results: 'Results for “{query}”',
  what: 'results',
  'empty.query': 'Nothing matches “{query}”',
  'empty.queryBody': 'Try the original title, or just the year.',
  'empty.list': 'Nothing here right now',
  'empty.listBody': 'TMDB didn’t return anything. Search for a title instead.',
  add: 'Add',
  'add.label': 'Add {title}',
  noKey: 'Add a TMDB key to find movies.',
  'noKey.link': 'Go to Settings › General',
  /** The next page failed: “Couldn’t load more results”. */
  'more.what': 'more results',
  // managing the library in bulk, drafted (HT-167)
  bulk: 'Add many',
  selected: '{count, plural, one {# film} other {# films}} selected',
  select: 'Select {title}',
  addMany: 'Add {count, number}',
})
