// SPDX-License-Identifier: AGPL-3.0-only
// The strings of the widgets' review page (widgets-next.tsx): HT-165's new and redrawn widgets,
// one widget at every size, and every widget at one size.
import { defineMessages } from '@highsea-tv/i18n'

export const widgetsNext = defineMessages({
  title: 'Widgets for review',
  description:
    'New widgets, redrawn ones beside the current, and every widget at any size, on mock data.',

  'view.label': 'Show',
  'view.new': 'New',
  'view.redrawn': 'Redrawn',
  'view.every': 'One at every size',
  'view.all': 'All widgets',

  'data.label': 'Data',
  'data.live': 'Mock',
  'data.loading': 'Loading',
  'data.empty': 'Empty',
  'data.error': 'Error',

  'note.new':
    'Five widgets the dashboard doesn’t have. Each keeps to its own range of sizes and lays out by its own room.',
  'note.redrawn':
    'Each redraw beside the widget it would replace, on the same figures and at the same size. The current ones stay the default.',
  'note.every': 'The chosen widget at every size it allows, smallest first.',
  'note.all':
    'Every dashboard widget at one size. Each widget stays within its own range of sizes.',

  'every.label': 'Widget',
  'every.redrawn': '{widget}, redrawn',

  'redrawn.current': 'Current',
  'redrawn.new': 'Redrawn',
  'redrawn.beside': '{widget}: the current on the left, the redraw on the right',
  'redrawn.stacked': '{widget}: the current first, the redraw under it',
  'redrawn.storage': 'Storage',
  'redrawn.system-health': 'System health',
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
