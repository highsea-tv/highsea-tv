<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# The desktop app's keys

Tauri's updater installs an update only when its signature verifies against the public key in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`). It can't be turned off (https://v2.tauri.app/plugin/updater/#signing-updates).

`development.key` is the **development key**: a throwaway minisign key, with no password, that signs the installers CI builds in a dry run. It's in the repo on purpose, as the catalog's `development.pem` is: it protects nothing, and anyone can sign with it.

The **release key** signs what a release publishes. It was made on 2026-10-29, on the owner's word, on the owner's Mac: the private key is `~/.tauri/highsea-release.key`, its password beside it in `highsea-release.key.password`, both readable only by the owner and never in the repo. Its public half (key ID `104A54152D2B47D3`) is in `tauri.conf.json`, so steps 1 and 2 below are done; the owner added step 3's secrets to the `release` environment on 2026-10-29. `bun scripts/release.ts check` fails whenever the config has the development key.

## Before the first release with the desktop app

The owner does each of these. Nothing goes in the repo except the public key.

1. **Make the key.** On your own machine, run `bunx tauri signer generate -w ~/.tauri/highsea-release.key` in `apps/desktop`, with a password. Keep the private key and its password offline as well, for example in a password manager. A lost key means installed apps can't take updates any more, only a fresh install.
2. **List the public key.** Put the contents of `highsea-release.key.pub` in `plugins.updater.pubkey` in `src-tauri/tauri.conf.json`, and commit that.
3. **Add the secrets** to the repository's `release` environment:

   | Secret | What |
   | --- | --- |
   | `TAURI_SIGNING_PRIVATE_KEY` | the private key from step 1 |
   | `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | its password |

   And, once the owner has the Apple Developer membership (answer 7), for the Mac app's signing and notarization (ADR 0058). Until then, the Mac app is signed with the owner's self-signed certificate, below. All six are needed; with only some, the release stops and names the rest:

   | Secret | What |
   | --- | --- |
   | `APPLE_CERTIFICATE` | the Developer ID Application certificate, exported as .p12 and base64-encoded |
   | `APPLE_CERTIFICATE_PASSWORD` | the .p12's password |
   | `APPLE_SIGNING_IDENTITY` | `Developer ID Application: <name> (<team id>)` |
   | `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_P8` | an App Store Connect API key for notarization |

   The Windows installer stays unsigned until 1.0 (the owner's answer of 2026-10-29).
4. **Check.** Run `bun scripts/release.ts check <version>`, then the Release workflow as a dry run from `main`.

## The Mac app's signing certificate (self-signed, until the Apple membership)

Signed ad hoc, the Mac app is a different app to macOS after every update: its designated requirement is its own code hash, so the keychain asks again before it gives back the sign-in, and so may the Local Network permission (ADR 0058's 2026-12-03 section). Signed with a certificate, every version has the same designated requirement. That isn't enough for the keychain, which also ties an entry to the build that made it until the app has an Apple Team ID, so the app hands its sign-ins to the next version itself (`src-tauri/src/handover.rs`, ADR 0058's 2026-12-24 section). Until there's an Apple Developer ID, the certificate is one the owner makes and signs themselves. The release's `desktop` job signs with it when its two secrets are in the `release` environment, says so in the run's summary, and fails if the app came out ad hoc anyway.

The owner does each of these, on their own Mac. **Nothing here goes in the repository**: not the `.p12`, not the private key, not the password, not their base64. Only the certificate's SHA-1 is public (every signed app shows it).

1. **Make the certificate and its `.p12`**, valid for ten years, with macOS's own `openssl` (its `.p12` is the kind `security import` reads):

   ```sh
   mkdir -m 700 ~/highsea-signing && cd ~/highsea-signing
   printf '[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=ext\n[dn]\nCN=highsea Mac app\n[ext]\nbasicConstraints=critical,CA:false\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=critical,codeSigning\n' > cert.cnf
   /usr/bin/openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -config cert.cnf -keyout key.pem -out cert.pem
   /usr/bin/openssl pkcs12 -export -inkey key.pem -in cert.pem -out highsea-mac.p12   # asks for a password
   /usr/bin/openssl x509 -in cert.pem -noout -enddate -fingerprint -sha1
   ```

   Keychain Access's **Certificate Assistant › Create a Certificate** (Identity Type *Self Signed Root*, Certificate Type *Code Signing*, *Let me override defaults* for the validity period) makes the same thing, then **Export** of its private key gives the `.p12`. Either way, the extended key usage must be Code Signing.
2. **Keep it**: `highsea-mac.p12` and its password in your password manager, as with the updater's key. Then `rm -r ~/highsea-signing`.
3. **Add the secrets** to the repository's `release` environment (Settings › Environments › release), or with `gh`:

   | Secret | What |
   | --- | --- |
   | `MACOS_SELF_SIGNED_CERTIFICATE` | the `.p12`, base64-encoded: `openssl base64 -A -in highsea-mac.p12` |
   | `MACOS_SELF_SIGNED_CERTIFICATE_PASSWORD` | its password |

   ```sh
   openssl base64 -A -in highsea-mac.p12 | gh secret set MACOS_SELF_SIGNED_CERTIFICATE --env release
   gh secret set MACOS_SELF_SIGNED_CERTIFICATE_PASSWORD --env release   # asks for it
   ```
4. **Check** the next release that builds the desktop app: its summary says *signed with the owner's self-signed certificate (SHA-1 …)*, the fingerprint from step 1 without its colons.

**What to expect.** Up to 0.4.28 every update asks for the keychain: choose **Always Allow**. So does the update to the first version with the handover, since the version before it leaves nothing. From then on **Restart to finish** shouldn't ask. An update finished by quitting and opening highsea again still does, as nothing is left in a file for that long. If the Local Network question comes, choose **Allow**. Apple doesn't document that Local Network keeps its answer for an app that isn't signed by an Apple certificate (TN3179 asks for one), so the next two updates show whether it does. The first install of a download still needs approving in System Settings › Privacy & Security, as now: Gatekeeper accepts only Apple-issued certificates.

**Renewing.** An app already signed stays valid when the certificate expires, but `codesign` won't sign with an expired one, so the release would fail. A new certificate is a new designated requirement, so renewing costs one more round of prompts: make it before the old one runs out, by steps 1 to 3 again.

**On the day of the Apple membership.** Add the Developer ID secrets in the table above. Developer ID wins when both sets are there, so the workflow needs no edit. The identity changes once more, but **Restart to finish** hands the sign-ins over as for any update. The Local Network question may come one last time. From then on Gatekeeper opens a first install without the trip to Privacy & Security. After that release, remove the two `MACOS_SELF_SIGNED_*` secrets and delete the `.p12` from the password manager.
