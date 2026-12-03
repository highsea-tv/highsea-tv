// SPDX-License-Identifier: AGPL-3.0-only
// The strings of the dashboard's HT-173 widgets, drawn in HT-165's round: the new ones
// (widgets-new.tsx) and the redrawn ones (widgets-redrawn.tsx). Copy per docs/brand/brief.md § 6.
import { defineMessages } from '@highsea-tv/i18n'

export const newWidgets = defineMessages({
  // ------------------------------------------------------------ needs you
  'attention.title': 'Needs you',
  'attention.meta': '{count, plural, one {# thing} other {# things}}',
  'attention.none': 'Nothing needs you',
  'attention.noneBody':
    'Downloads to import by hand, files that matched nothing and indexers that stop answering show here.',
  'attention.headline': '{count, plural, one {thing needs you} other {things need you}}',
  'attention.split':
    '{broken, plural, =0 {nothing broken} one {# broken} other {# broken}} · {look, plural, =0 {nothing to look at} other {# to look at}}',
  'attention.since': 'for {time}',
  'attention.open': 'Open',
  'attention.danger': 'Broken',
  'attention.warning': 'Worth a look',
  'attention.import-blocked':
    '{count, plural, one {A download needs importing by hand} other {# downloads need importing by hand}}',
  'attention.indexer-failing':
    '{count, plural, one {An indexer stopped answering} other {# indexers stopped answering}}',
  'attention.unmatched':
    '{count, plural, one {A file matched nothing} other {# files matched nothing}}',
  'attention.download-stalled':
    '{count, plural, one {A download is stalled} other {# downloads are stalled}}',
  'attention.subtitles-missing':
    '{count, plural, one {A file is missing subtitles} other {# files are missing subtitles}}',
  'attention.health':
    '{count, plural, one {A health check needs a look} other {# health checks need a look}}',

  // ------------------------------------------------------------ downloads this week
  'week.title': 'Downloads this week',
  'week.meta': '7 days',
  'week.none': 'Nothing imported this week',
  'week.noneBody': 'Films, episodes and albums show here once they’re imported.',
  'week.imported': 'imported',
  'week.caption': '{size} · {failed, plural, =0 {none failed} other {# failed}}',
  'week.films': 'Films',
  'week.episodes': 'Episodes',
  'week.albums': 'Albums',
  'week.failed': '{count, plural, one {# failed} other {# failed}}',
  'week.busiest': 'Busiest {day}, with {count}',
  'week.largest': 'Largest {title} · {size}',
  'week.queued':
    '{count, plural, =0 {Nothing in the queue} one {# more in the queue} other {# more in the queue}}',
  'week.chart': 'Imported each day of the last 7: {days}.',
  'week.day': '{day} {count}',

  // ------------------------------------------------------------ watched lately
  'watching.title': 'Watched lately',
  'watching.meta': '7 days',
  'watching.none': 'Nothing watched lately',
  'watching.noneBody': 'Plays from every app show here, with who watched and how it played.',
  'watching.hours': '{count, plural, one {hour this week} other {hours this week}}',
  'watching.caption':
    '{plays, plural, one {# play} other {# plays}} · {people, plural, one {# person} other {# people}}',
  // an admin who isn't the owner sees the totals (the owner's answer of 2026-12-02)
  'watching.ownerOnly': 'Who watched what is for the owner.',
  'watching.heat': 'Plays each day over the last {days} days, the busiest {busiest} on {day}.',
  'watching.people': 'Who watched',
  'watching.last': '{title}, {time} ago',
  'watching.share': '{name} watched {hours}',
  'watching.how': 'How it played',
  'watching.direct': 'Direct play',
  'watching.stream': 'Direct stream',
  'watching.transcode': 'Transcode',
  'watching.ring': '{direct} direct play, {stream} direct stream, {transcode} transcoded.',

  // ------------------------------------------------------------ library
  'library.title': 'Library',
  'library.none': 'The library is empty',
  'library.noneBody': 'Its make-up and growth show here once films, shows or music are in.',
  'library.titles': 'titles',
  'library.added': '{count, plural, =0 {nothing added this month} other {+# this month}}',
  'library.movies': '{count, plural, one {# film} other {# films}}',
  'library.shows': '{count, plural, one {# show} other {# shows}}',
  'library.music': '{count, plural, one {# album} other {# albums}}',
  'library.growth': 'Titles added each month over the last year: {months}.',
  'library.peak': '{month} brought the most, {count}',
  'library.by': 'Make-up by',
  'library.quality': 'Quality',
  'library.decade': 'Decade',
  'library.genre': 'Genre',
  'library.tier.2160p': '4K',
  'library.tier.1080p': '1080p',
  'library.tier.720p': '720p',
  'library.tier.sd': 'SD',
  'library.qualityChart': 'Films and episodes by quality: {parts}.',
  // the tiers count films and episodes (their best file), not titles: the headline counts titles
  'library.qualityLead': '{share} of films and episodes in {tier}',
  'library.decadeChart': 'Films and shows by decade: {decades}.',
  'library.decadeLead': 'Mostly from the {decade}',
  'library.decadeLabel': '{decade}s',
  'library.genreLead': '{genre} leads, with {count}',

  // ------------------------------------------------------------ pick for tonight
  'pick.title': 'Pick for tonight',
  'pick.none': 'Nothing to pick from yet',
  'pick.noneBody': 'Once films are in the library, one is picked here each day.',
  'pick.another': 'Another',
  'pick.anotherLabel': 'Pick another film',
  'pick.open': 'Open',
  'pick.added': 'In the library since {date}',
  'pick.rating': '{rating} of 5',
  'pick.hours': '{hours}h {minutes}m',
  'pick.minutes': '{minutes}m',

  // ------------------------------------------------------------ storage, redrawn
  'storage.free': '{unit} free of {total}',
  'storage.full': 'Full in about {time}, around {date}',
  'storage.fullSoon': 'Full in about {time}',
  'storage.notFilling': 'Not filling: about the same as 30 days ago',
  'storage.learning': 'The forecast starts after a week of daily samples',
  'storage.pace': '{rate} a day over the last 30 days',
  'storage.movies': 'Movies',
  'storage.shows': 'Shows',
  'storage.music': 'Music',
  'storage.downloads': 'Downloads',
  'storage.other': 'Other',
  'storage.split': 'Of {total}: {parts}, {free} free.',
  'storage.trend':
    'Used over the last {days} days, from {from} to {to}; at this pace it’s full around {date}.',
  'storage.trendSteady': 'Used over the last {days} days, from {from} to {to}.',
  'storage.since': '{days, plural, one {# day ago} other {# days ago}}',
  'storage.today': 'today',
  'storage.until': 'full {date}',
  'storage.months': '{count, plural, one {# month} other {# months}}',
  'storage.weeks': '{count, plural, one {# week} other {# weeks}}',
  'storage.days': '{count, plural, one {# day} other {# days}}',

  // ------------------------------------------------------------ system health, redrawn
  'health.allPass': '{count, plural, one {The check passes} other {All # checks pass}}',
  'health.some':
    '{issues, plural, one {# of {count} checks needs a look} other {# of {count} checks need a look}}',
  'health.meta': '{count, plural, one {# check} other {# checks}}',
  'health.since': 'for {time}',
  'health.passing': 'Passing',
  'health.open': 'Open',

  // ------------------------------------------------------------ indexers, redrawn
  'indexers.answering': '{healthy} of {count} answering',
  'indexers.allAnswering': 'All {count} answering',
  'indexers.allOff': 'Every indexer is switched off',
  'indexers.ring': '{healthy} healthy, {backoff} backing off, {failing} failing, {disabled} off.',
  'indexers.backoff': '{count, plural, one {# backing off} other {# backing off}}',
  'indexers.failing': '{count, plural, one {# failing} other {# failing}}',
  'indexers.fastest': 'Fastest {name}, {ms} ms',
  'indexers.trend': '{name}: {ms} ms on average over 24 hours, from {low} to {high} ms.',
  'indexers.off': '{name}: not asked in the last 24 hours.',
  'indexers.grabs': '{count, plural, one {# grab} other {# grabs}}',
  'indexers.day': 'grabs in 24 hours',

  // ------------------------------------------------------------ subtitles, redrawn
  'subtitles.synced': 'synced today',
  'subtitles.waiting': '{count, plural, =0 {nothing waiting} other {# waiting}}',
  'subtitles.clears': 'clears in about {time}',
  'subtitles.syncedSeries': 'Synced',
  'subtitles.downloaded': 'Downloaded',
  'subtitles.chart': 'Synced and downloaded each day of the last 7: {days}.',
  'subtitles.chartSynced': 'Synced each day of the last 7: {days}.',
  'subtitles.daySynced': '{day} {synced}',
  'subtitles.day': '{day} {synced} synced, {downloaded} downloaded',
  'subtitles.coverage': 'In the library',
  'subtitles.language': '{language}: {have} of {of}',

  // ------------------------------------------------------------ the review page's Data control
  'review.error': 'The server didn’t answer in time.',
})
