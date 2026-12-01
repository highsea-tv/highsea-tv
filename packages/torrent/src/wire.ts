// SPDX-License-Identifier: AGPL-3.0-only
// The wire every peer connection uses: bittorrent-protocol's, held to BEP 10's negotiation so that
// nothing a peer sends, or leaves out of its handshake, can throw out of a socket or a timer.
import Wire from 'bittorrent-protocol'

/** An extension message from a peer that its handler couldn't take: that peer is dropped. */
export class ExtensionMessageError extends Error {
  readonly extension: number
  constructor(extension: number, cause: unknown) {
    super('A peer’s extension message couldn’t be read.', { cause })
    this.extension = extension
  }
}

/**
 * BEP 10 (https://www.bittorrent.org/beps/bep_0010.html): a peer's handshake `m` gives the id to
 * send each extension's messages on, "setting an extension number to zero means that the extension
 * is not supported/disabled", and a later handshake may change it. bittorrent-protocol 5.0.9's
 * `extended()` throws `Unrecognized extension` for a name the peer's `m` doesn't give (index.js),
 * and its extensions call it from a timer (ut_pex 5.0.2's 65-second PEX message) or while reading
 * the peer's bytes (ut_metadata 5.0.1 answering a request), where a throw reaches the process's
 * `uncaughtException` (HT-143; ut_pex issue #8 has the same stack). Here a message for an extension
 * the peer didn't offer isn't sent, which is what BEP 10 asks.
 *
 * Reading: ut_metadata 5.0.1 writes a piece into metadata it hasn't sized yet, or past its end,
 * when a peer sends one out of turn (index.js, _onData), and throws. One extension message is
 * handled at a time, so a throw while handling it is that peer's: the wire is destroyed with an
 * `ExtensionMessageError`, as for any other fault on it. Our listeners on the wire's 'extended'
 * event run inside it too, so they stay small. Core messages (choke, have, piece and the
 * rest) aren't wrapped: an error there is ours, not the peer's, and still surfaces.
 */
export class PeerWire extends Wire {
  override extended(ext: number | string, obj: unknown) {
    if (typeof ext === 'string' && !this.peerExtendedMapping[ext]) return
    super.extended(ext, obj)
  }

  override _onExtended(ext: number, buf: Uint8Array) {
    try {
      super._onExtended(ext, buf)
    } catch (e) {
      this.destroy(new ExtensionMessageError(ext, e))
    }
  }
}
