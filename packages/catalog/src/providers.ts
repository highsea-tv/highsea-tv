// SPDX-License-Identifier: AGPL-3.0-only
// The catalog's `vpn-providers` kind (ADR 0042, docs/plans/phase-3-checkpoint-6.md › Providers):
// the providers Settings › VPN › the built-in VPN offers, in `@highsea-tv/schemas/vpn`'s format,
// read whole by the small-kind reader (entries.ts) beside the indexer service.
import {
  formatProviderIssues,
  type VpnProviderDefinition,
  validateVpnProvider,
  vpnEngineSupports,
} from '@highsea-tv/schemas/vpn'
import { createEntryCatalog, type EntryCatalogDeps } from './entries.ts'

export const VPN_PROVIDERS_KIND = 'vpn-providers'
export const VPN_PROVIDERS_CHECK_JOB = 'catalog.check.vpn-providers'

export type VpnProviderCatalogDeps = EntryCatalogDeps

export function createVpnProviderCatalog(deps: VpnProviderCatalogDeps) {
  const catalog = createEntryCatalog<VpnProviderDefinition>(
    {
      kind: VPN_PROVIDERS_KIND,
      checkJob: VPN_PROVIDERS_CHECK_JOB,
      label: 'VPN providers',
      validate(raw) {
        const result = validateVpnProvider(raw)
        return result.ok
          ? { ok: true, value: result.definition }
          : { ok: false, message: formatProviderIssues(result.errors) }
      },
      supports: (v) => vpnEngineSupports(v),
      minEngineVersion: (d) => d.minEngineVersion,
    },
    deps,
  )
  return { ...catalog, providers: catalog.entries }
}

export type VpnProviderCatalog = ReturnType<typeof createVpnProviderCatalog>
