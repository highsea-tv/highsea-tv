// SPDX-License-Identifier: AGPL-3.0-only
// A panic leaves a trace a person can read: `crashes.log` in the app's log folder, beside
// `updates.log` (on a Mac ~/Library/Logs/tv.highsea.desktop; Tauri's `app_log_dir` elsewhere).
// The hook runs when a thread panics, before the panic runtime unwinds or aborts
// (https://doc.rust-lang.org/std/panic/fn.set_hook.html), and then hands over to the hook it
// replaced (https://doc.rust-lang.org/std/panic/fn.take_hook.html), which prints to stderr as
// before. Only the message, where it happened and the thread's name are kept: an address loses
// its query, and a bearer token its value.
use std::io::Write;
use std::panic::PanicHookInfo;
use std::path::{Path, PathBuf};

/// The log starts again past this size, as `updates.log` does.
const MOST: u64 = 256 * 1024;

/// The longest message kept.
const LONGEST: usize = 2000;

/// Replaces the panic hook with one that writes to `file`, then calls the one it replaced.
pub fn install(file: PathBuf) {
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let line = entry(now(), thread.name().unwrap_or("unnamed"), info);
        append(&file, &line);
        before(info);
    }));
}

fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// What a panic carries: a `&str` or a `String` (`panic!` with or without arguments).
fn message<'a>(info: &'a PanicHookInfo<'_>) -> &'a str {
    info.payload_as_str().unwrap_or("(no message)")
}

fn entry(now: u64, thread: &str, info: &PanicHookInfo<'_>) -> String {
    let at = info
        .location()
        .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
        .unwrap_or_else(|| "unknown".into());
    format!(
        "{now} highsea {}: panicked on thread '{thread}' at {at}: {}",
        env!("CARGO_PKG_VERSION"),
        redact(message(info))
    )
}

/// The message without what mustn't be kept: an address's query and fragment, a bearer token's
/// value; one line, at most LONGEST characters.
fn redact(message: &str) -> String {
    let mut out = Vec::new();
    let mut bearer = false;
    for word in message.split_whitespace() {
        if bearer {
            out.push("[token]".to_owned());
            bearer = false;
            continue;
        }
        bearer = word.eq_ignore_ascii_case("bearer");
        let word = if word.contains("://") {
            word.split(['?', '#']).next().unwrap_or_default()
        } else {
            word
        };
        out.push(word.to_owned());
    }
    out.join(" ").chars().take(LONGEST).collect()
}

fn append(file: &Path, line: &str) {
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let big = std::fs::metadata(file).is_ok_and(|m| m.len() > MOST);
    let opened = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!big)
        .truncate(big)
        .open(file);
    if let Ok(mut f) = opened {
        let _ = writeln!(f, "{line}");
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[test]
    fn keeps_no_query_or_token() {
        assert_eq!(
            redact("failed http://192.168.1.2:3000/stream/files/x?token=abc#t=3 now"),
            "failed http://192.168.1.2:3000/stream/files/x now"
        );
        assert_eq!(
            redact("header was Bearer abc.def and more"),
            "header was Bearer [token] and more"
        );
        assert_eq!(redact("two\nlines"), "two lines");
        assert_eq!(redact(&"x".repeat(5000)).len(), LONGEST);
    }

    #[test]
    fn writes_the_message_and_where_then_starts_again_when_big() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("logs").join("crashes.log");
        // the hook is the process's: caught here, then put back
        let seen = Arc::new(Mutex::new(None));
        let (f, s) = (file.clone(), seen.clone());
        let before = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            // another test's panic, at the same time, isn't this one's
            if !message(info).contains("nas.local") {
                return;
            }
            let line = entry(42, "worker", info);
            append(&f, &line);
            *s.lock().unwrap() = Some(line);
        }));
        let caught = std::panic::catch_unwind(|| {
            panic!("no answer from http://nas.local/api/v1/x?token=secret");
        });
        std::panic::set_hook(before);
        assert!(caught.is_err());
        let line = seen.lock().unwrap().take().unwrap();
        assert!(line.starts_with("42 highsea "));
        // the location's path as the compiler wrote it: `src\crashes.rs` on Windows
        assert!(line.contains(&format!("on thread 'worker' at {}:", file!())));
        assert!(line.ends_with("no answer from http://nas.local/api/v1/x"));
        assert!(!line.contains("secret"));
        let written = std::fs::read_to_string(&file).unwrap();
        assert_eq!(written, format!("{line}\n"));

        std::fs::write(&file, vec![b'.'; MOST as usize + 1]).unwrap();
        append(&file, "fresh");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "fresh\n");
    }
}
