// SPDX-License-Identifier: AGPL-3.0-only
// VPN connections' shapes (docs/product/vpn.md), as the Settings › VPN prototype drew them
// (packages/mock/src/vpn.ts): the settings the admin reads and writes, and the status
// worked out from them and the tunnel.

export type VpnMode = 'builtin' | 'container' | 'interface' | 'off'

/** The store whose compose file or template installed highsea (`HIGHSEA_INSTALL`). */
export type VpnInstall = 'synology' | 'truenas' | 'umbrel' | 'casaos' | 'unraid'

/** The settings as the API returns them: secrets are only ever said to be set. */
export type VpnSettings = {
  mode: VpnMode
  /** A provider's id from `vpnProviders`. */
  provider: string
  /** The uploaded WireGuard configuration's file name; its keys stay on the server. */
  configName: string | null
  piaUsername: string
  piaPasswordSet: boolean
  piaRegion: string
  /** An access token is stored (`connect: token`, HT-87); the token itself never leaves the server. */
  tokenSet: boolean
  /** The country to connect in, by name; empty leaves the server to the provider. */
  tokenCountry: string
  /** A port the provider reserved for the owner, typed in (AirVPN, and others that offer one). */
  staticPort: number | null
  containerUrl: string
  containerKeySet: boolean
  interface: string
  useForwardedPort: boolean
  indexersThroughVpn: boolean
  /** The IP echo service the exit check asks (judgement call 16). */
  echoUrl: string
}

/**
 * What the admin sends. The secrets are write-only: sent once, never read back, and an absent or
 * empty one keeps what's stored.
 */
export type VpnSettingsInput = Partial<
  Omit<VpnSettings, 'piaPasswordSet' | 'containerKeySet' | 'tokenSet'>
> & {
  /** A new WireGuard configuration's text. */
  config?: string
  piaPassword?: string
  /** A new access token. */
  token?: string
  containerKey?: string
}

export type VpnProvider = {
  id: string
  name: string
  /** A file, PIA's username and password, or an access token (with a file as the fallback). */
  connect: 'config' | 'account' | 'token'
  /** Where to find what highsea needs in the provider's account, in order. */
  steps: string[]
  portForwarding: 'natpmp' | 'pia' | 'static' | 'none'
  /** Whether the provider's tunnels carry IPv6. */
  ipv6: boolean
  /** PIA's regions, or the countries a token provider can connect in. */
  regions?: string[]
}

export type VpnState = 'off' | 'connecting' | 'connected' | 'down' | 'failed'

export type VpnCheck = {
  id: 'tunnel' | 'exit' | 'names' | 'killSwitch' | 'portForwarding' | 'ipv6'
  label: string
  result: 'pass' | 'warn' | 'fail' | 'info' | 'pending'
  /** The headline before the dot, then what it means. */
  title: string
  detail?: string
}

/** Settings › VPN's Test: a line for the tunnel, the exit, names and port forwarding. */
export type VpnTestResult = {
  /** No line failed. A warning (no forwarded port, an echo service that didn't answer) passes. */
  ok: boolean
  checks: VpnCheck[]
}

export type VpnStatus = {
  mode: VpnMode
  provider: string | null
  state: VpnState
  /** The failing step's copy, when `state` is failed. */
  message: string | null
  /** Failed for want of NET_ADMIN: the page shows the compose lines to add. */
  needsCapability: boolean
  /**
   * highsea's container shares the host's network (ADR 0042's 2026-11-07 section). The built-in
   * VPN won't start there, since the tunnel's interface and routes would land in the host's
   * network; the other modes don't mind. False outside a container and on a bridge.
   */
  hostNetwork: boolean
  /** The store that installed highsea, or null for a compose file the owner wrote. */
  install: VpnInstall | null
  exitIp: string | null
  country: string | null
  forwardedPort: number | null
  checks: VpnCheck[]
  checkedAt: string | null
}

/**
 * Where torrent traffic leaves from, the same shape as `@highsea-tv/torrent`'s `Binding`: an address
 * to bind every socket to (null for any), and DNS servers (empty for the system's). `null` in its
 * place means the tunnel is down and nothing may leave.
 */
/**
 * The way indexer searches leave, for the solver's browser (the indexers' `Egress`, ADR 0071):
 * an id a clearance is kept under, and the tunnel's address and resolvers when they go through it.
 */
export type IndexerEgress = {
  id: string
  localAddress?: string
  resolve?: (host: string) => Promise<string[]>
}

export type VpnBinding = {
  address: string | null
  dns: string[]
  /**
   * The tunnel's IPv6 address beside `address`, or null when it has none: IPv6 is used only then
   * (6b). Absent with no VPN: the torrent engine uses IPv6 when the host has a global address.
   */
  address6?: string | null
}

/** An interface the owner can pick in the interface mode. */
export type VpnInterface = { name: string; ipv4: string | null; ipv6: string | null }
