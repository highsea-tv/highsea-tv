// SPDX-License-Identifier: AGPL-3.0-only
// The sign-ins handed from one version of the Mac app to the next, so an update doesn't ask for
// the keychain (ADR 0058 § 2026-12-24).
//
// Until the app has an Apple Team ID, macOS ties a keychain entry to the exact build that made it
// (its code hash, in the entry's partition list), whatever certificate signed it, so the next
// version may not read the entry without asking. It may replace it, though. So at Restart to
// finish the old version leaves what it holds in memory in `handover.json` in the app's data
// folder, and the new one saves each token as an entry of its own (keychain.rs's `replace`), then
// removes the file.
//
// The file is the one place a token is outside the keychain, so it's kept short and narrow:
// - only at Restart to finish, which opens the app again straight away: quitting instead leaves
//   nothing, and the next start asks as before;
// - made anew, readable by this account only (0600), never through a link;
// - taken only while it's fresh, and removed at the next start whatever it holds.
use std::collections::HashMap;
use std::io::Write;
use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
use std::path::Path;
use std::time::Duration;

pub const FILE: &str = "handover.json";

/// How long the file is good for: a restart takes seconds, and a slow Mac gets some room.
const FRESH: Duration = Duration::from_secs(5 * 60);

/// Leaves the tokens, by server id, for the version about to open. Nothing to hand over leaves no
/// file; a write that fails leaves none either.
pub fn leave(file: &Path, tokens: &HashMap<String, String>) -> Result<(), String> {
    clear(file);
    if tokens.is_empty() {
        return Ok(());
    }
    let json = serde_json::to_vec(tokens).map_err(|e| e.to_string())?;
    // `create_new` never opens a file or a link already there, and the mode is set as it's made
    // (https://doc.rust-lang.org/std/os/unix/fs/trait.OpenOptionsExt.html#tymethod.mode)
    let written = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(file)
        .and_then(|mut f| f.write_all(&json));
    written.map_err(|e| {
        clear(file);
        e.to_string()
    })
}

/// What the version before left, if it's fresh and only this account could have read it. The file
/// stays until `clear`, once the tokens are in the keychain.
pub fn find(file: &Path) -> HashMap<String, String> {
    let ours = std::fs::symlink_metadata(file).is_ok_and(|m| {
        m.is_file()
            && m.permissions().mode() & 0o077 == 0
            && m.modified()
                .ok()
                .and_then(|at| at.elapsed().ok())
                .is_some_and(|age| age <= FRESH)
    });
    if !ours {
        return HashMap::new();
    }
    std::fs::read(file)
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

pub fn clear(file: &Path) {
    let _ = std::fs::remove_file(file);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tokens() -> HashMap<String, String> {
        HashMap::from([
            ("srv_a".into(), "one".into()),
            ("srv_b".into(), "two".into()),
        ])
    }

    #[test]
    fn hands_over_what_was_left_in_a_file_only_this_account_reads() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        leave(&file, &tokens()).unwrap();
        let mode = std::fs::metadata(&file).unwrap().permissions().mode();
        assert_eq!(mode & 0o777, 0o600);
        assert_eq!(find(&file), tokens());
        clear(&file);
        assert!(!file.exists());
        assert!(find(&file).is_empty());
    }

    #[test]
    fn nothing_signed_in_leaves_no_file_and_takes_an_old_one_away() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        leave(&file, &tokens()).unwrap();
        leave(&file, &HashMap::new()).unwrap();
        assert!(!file.exists());
    }

    #[test]
    fn an_old_open_or_broken_file_is_not_taken() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join(FILE);
        // left by a version whose successor never opened
        leave(&file, &tokens()).unwrap();
        let old = std::time::SystemTime::now() - FRESH - Duration::from_secs(1);
        let f = std::fs::File::options().write(true).open(&file).unwrap();
        f.set_modified(old).unwrap();
        assert!(find(&file).is_empty());
        // readable by others, so not one the app made
        leave(&file, &tokens()).unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert!(find(&file).is_empty());
        // half a file
        leave(&file, &tokens()).unwrap();
        std::fs::write(&file, b"{\"srv_a\":").unwrap();
        assert!(find(&file).is_empty());
    }

    #[test]
    fn a_link_is_replaced_never_written_through_or_read() {
        let dir = tempfile::tempdir().unwrap();
        let (file, other) = (dir.path().join(FILE), dir.path().join("other"));
        leave(&other, &tokens()).unwrap();
        std::os::unix::fs::symlink(&other, &file).unwrap();
        assert!(find(&file).is_empty());
        leave(&file, &HashMap::from([("srv_c".into(), "three".into())])).unwrap();
        assert_eq!(find(&other), tokens());
        assert_eq!(find(&file).len(), 1);
    }
}
