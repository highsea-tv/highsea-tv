// SPDX-License-Identifier: AGPL-3.0-only
// Downloads' other tabs, each at its own address (admin-shell.md › Interactions); the first is `/downloads`.

import { Downloads, type DownloadsTab } from '@highsea-tv/admin/downloads.tsx'
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'

// here, not in the client module: a server component gets only a reference to a client module's values
const TABS: DownloadsTab[] = ['history', 'blocklist']

export const metadata: Metadata = { title: 'Downloads' }

export default async function DownloadsTabPage({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params
  if (!TABS.includes(tab as DownloadsTab)) notFound()
  return <Downloads tab={tab as DownloadsTab} />
}
