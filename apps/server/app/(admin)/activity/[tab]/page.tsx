// SPDX-License-Identifier: AGPL-3.0-only
// Activity's old tabs go to Downloads', where they are now.

import { notFound, permanentRedirect } from 'next/navigation'

const MOVED: Record<string, string> = {
  queue: '/downloads',
  history: '/downloads/history',
  blocklist: '/downloads/blocklist',
}

export default async function ActivityTabPage({ params }: { params: Promise<{ tab: string }> }) {
  const { tab } = await params
  const to = Object.hasOwn(MOVED, tab) ? MOVED[tab] : undefined
  if (!to) notFound()
  permanentRedirect(to)
}
