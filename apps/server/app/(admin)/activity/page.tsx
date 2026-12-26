// SPDX-License-Identifier: AGPL-3.0-only
// Activity is part of Downloads now; its old address goes there.

import { permanentRedirect } from 'next/navigation'

export default function ActivityPage() {
  permanentRedirect('/downloads')
}
