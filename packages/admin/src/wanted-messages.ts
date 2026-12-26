// SPDX-License-Identifier: AGPL-3.0-only
// A14 Wanted (ADR 0021): the prototype's copy, with what real data changes: the cutoff list shows
// the profile and the quality it wants, each calendar entry says which date it is, and the feed's
// address is made, replaced and turned off here. Episodes (stage 6, built with HT-109) share each
// table, with a filter for the kind, and the calendar.
import { defineMessages } from '@highsea-tv/i18n'

export const wanted = defineMessages({
  title: 'Wanted',
  description: 'Monitored movies and episodes highsea is still looking for, and what’s coming out.',
  sections: 'Wanted sections',
  'tab.missing': 'Missing',
  'tab.cutoff': 'Cutoff unmet',
  'tab.calendar': 'Calendar',

  'list.what': 'the wanted list',
  'missing.empty': 'Nothing missing',
  'missing.emptyBody': 'Every released movie and aired episode that’s monitored has a file.',
  'missing.hint': 'highsea checks RSS every 15 minutes. Search now to look through every indexer.',
  'cutoff.empty': 'Everything meets its cutoff',
  'cutoff.emptyBody': 'Every movie and episode is at the quality its profile asks for.',
  'cutoff.hint': 'highsea upgrades these when a better release turns up. Search now to look today.',
  searchAll: 'Search all {count}',
  kinds: 'Show',
  'kind.all': 'All',
  'kind.movies': 'Movies · {count}',
  'kind.episodes': 'Episodes · {count}',
  'kind.noMovies': 'No movies are missing.',
  'kind.noEpisodes': 'No episodes are missing.',
  'kind.moviesMet': 'Every movie meets its cutoff.',
  'kind.episodesMet': 'Every episode meets its cutoff.',
  'col.movie': 'Title',
  'col.released': 'Released or aired',
  'col.profile': 'Profile',
  'col.wants': 'Has · wants',
  episode: '{show} · {code}',
  'col.actions': 'Actions',
  search: 'Search',
  searchFor: 'Search for {title}',
  unknown: '—',
  more: 'Show more',
  'searching.one': 'Searching for {title}',
  'searching.all': '{count, plural, one {Searching for # movie} other {Searching for # movies}}',
  'searching.episodes':
    '{count, plural, one {Searching for # episode} other {Searching for # episodes}}',
  'searching.both':
    'Searching for {movies, plural, one {# movie} other {# movies}} and {episodes, plural, one {# episode} other {# episodes}}',
  'searching.body': 'Results land in Downloads.',
  'searching.failed': 'Couldn’t search',

  'calendar.what': 'the calendar',
  'calendar.previous': 'Previous month',
  'calendar.next': 'Next month',
  'calendar.thisMonth': 'This month',
  'calendar.library': 'In the library',
  'calendar.downloading': 'Downloading',
  'calendar.wanted': 'Wanted',
  'calendar.dayWith': '{date}: {titles}',
  'calendar.releases': 'Releases and episodes in {month}',
  'calendar.none': 'Nothing monitored comes out or airs this month.',
  'kind.cinema': 'In cinemas',
  'kind.digital': 'Digital',
  'kind.physical': 'Physical',
  'kind.episode': 'Episode',
  'entry.label': '{title}, {kind}',

  'feed.label': 'Subscribe in your calendar app',
  'feed.hint':
    'An iCal feed of monitored releases and episodes’ air dates. Its address carries a key that opens the feed and nothing else. Turn it off here.',
  'feed.what': 'the calendar feed',
  'feed.none': 'There’s no feed address yet.',
  'feed.make': 'Make a feed address',
  'feed.copy': 'Copy',
  'feed.copied': 'Feed address copied',
  'feed.renew': 'Make a new address',
  'feed.off': 'Turn off',
  'feed.renewTitle': 'Make a new feed address?',
  'feed.renewBody':
    'The current address stops working. Calendar apps subscribed to it need the new one.',
  'feed.renewConfirm': 'Make a new address',
  'feed.offTitle': 'Turn off the calendar feed?',
  'feed.offBody': 'Calendar apps subscribed to it stop getting updates.',
  'feed.offConfirm': 'Turn off',
  'feed.failed': 'Couldn’t change the feed',
  // managing the library in bulk, part A (library-in-bulk.md, HT-172)
  bulk: 'Bulk edit',
  selected: '{count, plural, one {# selected} other {# selected}}',
  'col.selectAll': 'Select every row shown',
  'col.select': 'Select {title}',
  actionsFor: 'More for {title}',
  stopMonitoring: 'Stop monitoring',
  stopUpgrading: 'Stop upgrading',
  'stopMonitoring.season':
    'Stop monitoring season {season} · {count, plural, one {# episode} other {# episodes}}',
  'stopMonitoring.show':
    'Stop monitoring the show · {count, plural, one {# episode} other {# episodes}}',
  'stopUpgrading.season':
    'Stop upgrading season {season} · {count, plural, one {# episode} other {# episodes}}',
  'stopUpgrading.show':
    'Stop upgrading the show · {count, plural, one {# episode} other {# episodes}}',
  'done.stopMonitoring': 'Stopped monitoring {count, plural, one {# title} other {# titles}}',
  'done.stopMonitoringEpisodes':
    'Stopped monitoring {count, plural, one {# episode} other {# episodes}}',
  'done.stopUpgrading': 'Stopped upgrading {count, plural, one {# title} other {# titles}}',
  'done.stopUpgradingEpisodes':
    'Stopped upgrading {count, plural, one {# episode} other {# episodes}}',
  'done.search': 'Searching for {count, plural, one {# title} other {# titles}}',
  'done.undone': 'Put back as it was',
  'stopMonitoring.hint':
    'They leave Wanted and aren’t searched for. Monitor them again from their page.',
  'stopUpgrading.hint': 'They keep the files they have and leave Cutoff unmet.',
  'confirm.stopMonitoring': 'Stop monitoring {count, plural, one {# title} other {# titles}}?',
  'confirm.stopUpgrading': 'Stop upgrading {count, plural, one {# title} other {# titles}}?',
  failed: 'That didn’t work',
  cancel: 'Cancel',
})
