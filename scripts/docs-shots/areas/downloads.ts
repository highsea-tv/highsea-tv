// SPDX-License-Identifier: AGPL-3.0-only
// The Downloads guide's screenshots (apps/docs/content/downloads/).
import { join } from 'node:path'
import type { Page } from 'playwright-core'
import type { Area } from '../shot.ts'

const main = (p: Page) => p.locator('main')
const dialog = (p: Page) => p.getByRole('dialog')

/** A torrent's details, on the given tab. */
const sheet = (name: RegExp, tab?: string) => async (p: Page) => {
  await p.getByRole('button', { name }).first().click()
  if (tab)
    await p
      .getByRole('dialog')
      .getByRole('tab', { name: new RegExp(`^${tab}`) })
      .click()
}

export default {
  shots: [
    { name: 'overview', path: '/downloads' },
    {
      name: 'row-menu',
      path: '/downloads',
      act: (p) => p.getByRole('button', { name: 'More for Sintel (2010)' }).click(),
      height: 640,
    },
    {
      name: 'several',
      path: '/downloads',
      act: (p) => p.getByRole('checkbox', { name: 'Select every row shown' }).click(),
      crop: main,
    },
    // tall enough for every row, so the status bar isn't across the list
    { name: 'history', path: '/downloads/history', crop: main, height: 1140 },
    { name: 'blocklist', path: '/downloads/blocklist', crop: main },
    {
      name: 'add',
      path: '/downloads',
      act: (p) => p.getByRole('button', { name: 'Add torrent' }).click(),
      crop: dialog,
    },
    {
      name: 'limits',
      path: '/downloads',
      act: (p) => p.getByRole('button', { name: 'Limits', exact: true }).click(),
      crop: dialog,
    },
    // the details sheet is as tall as the window: a short window keeps it to its contents
    {
      name: 'details-general',
      path: '/downloads',
      act: sheet(/Sintel/),
      crop: dialog,
      height: 690,
    },
    {
      name: 'details-files',
      path: '/downloads',
      act: sheet(/Sintel/, 'Files'),
      crop: dialog,
      height: 430,
    },
    {
      name: 'details-trackers',
      path: '/downloads',
      act: sheet(/Sintel/, 'Trackers'),
      crop: dialog,
      height: 450,
    },
    {
      name: 'details-seeding',
      path: '/downloads',
      act: sheet(/Sintel/, 'Seeding'),
      crop: dialog,
      height: 440,
    },
    {
      name: 'import-menu',
      path: '/downloads',
      act: async (p) => {
        await sheet(/Home\.Movies/)(p)
        await p
          .getByRole('dialog')
          .getByRole('button', { name: /^More for Home\.Movies/ })
          .click()
      },
      height: 560,
    },
    {
      name: 'remove',
      path: '/downloads',
      act: async (p) => {
        await p.getByRole('button', { name: 'More for Sintel (2010)' }).click()
        await p.getByRole('menuitem', { name: 'Remove' }).click()
      },
      crop: dialog,
    },
    {
      // the seed's Nosferatu release, already imported, so the row is matched and named
      name: 'manual-import',
      path: (c) =>
        `/activity/import?path=${encodeURIComponent(join(c.server.dataDir, 'downloads', 'Nosferatu.1922.1080p.BluRay.x264-GRP'))}`,
      crop: main,
    },
    {
      // the seeded library's root folder, whose film folders highsea already knows
      name: 'library-import',
      path: (c) =>
        `/activity/import?mode=library&root=${encodeURIComponent(join(c.server.dataDir, 'movies'))}`,
      crop: main,
    },
  ],
} satisfies Area
