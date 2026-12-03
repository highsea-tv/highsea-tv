// SPDX-License-Identifier: AGPL-3.0-only
// The words the native renderer's parts say themselves (ADR 0021): a control's name where it has
// no words of its own to show, and what a part is read as. Everything else a part says, the app
// passes in.
import { defineMessages } from '@highsea-tv/i18n'

export const uiMessages = defineMessages({
  /** Banner's button that puts an announcement away. */
  dismiss: 'Dismiss',
  /** A sheet's or a dialog's close button. */
  close: 'Close',
  /** The command palette, read as its dialog's name. */
  commandPalette: 'Command palette',
  /** The command palette when nothing matches what's typed. */
  nothingMatches: 'Nothing matches that.',
  /** Said when the selection is cleared. */
  'bulk.cleared': 'Selection cleared',
  /** The bar's line once the page is ticked and more rows match. */
  'bulk.selectAll': 'Select all {count, number} that match',
  /** The bar's line once every match is picked. */
  'bulk.allMatch': 'All that match are selected',
  /** The bar's button that unticks everything. */
  'bulk.clear': 'Clear',
  /** Rating, read out. */
  rated: 'Rated {value} out of {max}',
})
