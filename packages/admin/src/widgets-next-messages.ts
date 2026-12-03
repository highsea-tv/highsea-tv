// SPDX-License-Identifier: AGPL-3.0-only
// The strings of the widgets' review page (widgets-next.tsx): HT-173's new widgets, Indexers and
// Subtitles in both their looks, one widget at every size, and every widget at one size.
import { defineMessages } from '@highsea-tv/i18n'

export const widgetsNext = defineMessages({
  title: 'Widgets for review',
  description:
    'The new widgets, the two with a chart look beside their list, and every widget at any size, on mock data.',

  'view.label': 'Show',
  'view.new': 'New',
  'view.redrawn': 'Two looks',
  'view.every': 'One at every size',
  'view.all': 'All widgets',

  'data.label': 'Data',
  'data.live': 'Mock',
  'data.loading': 'Loading',
  'data.empty': 'Empty',
  'data.error': 'Error',

  'note.new':
    'The five widgets added in HT-173. Each keeps to its own range of sizes and lays out by its own room.',
  'note.redrawn':
    'Indexers and Subtitles in each look their settings offer, on the same figures and at the same size. The list stays the default.',
  'note.every': 'The chosen widget at every size it allows, smallest first.',
  'note.all':
    'Every dashboard widget at one size. Each widget stays within its own range of sizes.',

  'every.label': 'Widget',
  'every.redrawn': '{widget}, as a chart',

  'redrawn.current': 'List',
  'redrawn.new': 'Chart',
  'redrawn.beside': '{widget}: the list on the left, the chart on the right',
  'redrawn.stacked': '{widget}: the list first, the chart under it',
  'redrawn.indexers': 'Indexers',
  'redrawn.subtitles': 'Subtitles',

  'sizes.width': 'Columns',
  'sizes.height': 'Rows',
  'sizes.mode': 'Mode',
  'sizes.viewing': 'Viewing',
  'sizes.customizing': 'Customizing',

  'variant.label': 'Recently added',
  'variant.posters': 'Posters',
  'variant.featured': 'Featured',
  'variant.list': 'List',

  'place.label': 'Weather',
  'place.set': 'A place',
  'place.none': 'No place',
})
