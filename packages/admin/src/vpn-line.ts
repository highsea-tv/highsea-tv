// SPDX-License-Identifier: AGPL-3.0-only
// The VPN torrents go through, in words: Downloads' line and the status bar's item say the same.
import type { VpnStatus } from '@highsea-tv/api-contract'
import type { useT } from '@highsea-tv/i18n/react'
import { useQuery } from '@highsea-tv/sdk/react'
import type { ColorRole } from '@highsea-tv/tokens'
import type { IconName } from '@highsea-tv/ui/native'
import type { downloads } from './downloads-messages.ts'

/** Settings › VPN. */
export const VPN_SETTINGS = '/settings/vpn'

/** The tunnel's state, live. */
export const useVpnStatus = () =>
  useQuery('vpn:status', (c) => c.vpn.status(), ['vpn.updated'], { live: true })

export function vpnLine(
  v: VpnStatus,
  t: ReturnType<typeof useT<typeof downloads>>,
): [IconName, ColorRole, string, string] {
  const provider = v.provider ?? ''
  switch (v.state) {
    case 'connected': {
      const exit = !v.exitIp
        ? t('vpn.unknownExit')
        : v.country
          ? t('vpn.exit', { ip: v.exitIp, country: v.country })
          : v.exitIp
      return [
        'shield',
        'success',
        t('vpn.through', { provider }),
        [exit, v.forwardedPort && t('vpn.port', { port: v.forwardedPort })]
          .filter(Boolean)
          .join(' · '),
      ]
    }
    case 'connecting':
      return ['loading', 'text-3', t('vpn.connecting', { provider }), t('vpn.connectingLine')]
    case 'off':
      // the built-in VPN, the default, before it's set up: the same warning, under its own name
      return [
        'warning',
        'warning',
        v.mode === 'builtin' ? t('vpn.notSetUp') : t('vpn.off'),
        t('vpn.offLine'),
      ]
    default:
      return [
        'error',
        'danger',
        v.state === 'down' ? t('vpn.down', { provider }) : t('vpn.failed'),
        t('vpn.stoppedLine'),
      ]
  }
}
