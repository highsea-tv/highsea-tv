// SPDX-License-Identifier: AGPL-3.0-only
// The app's own updates, on the Rust side (desktop-app.md › Updates, ADR 0058 § 2026-12-03). The
// app checks by itself, but downloads and installs nothing until the person says Update now, and
// opens again only at their Restart to finish (the owner's ask of 2026-12-03, HT-181; up to 0.4.21
// it installed by itself with nothing on screen, § 2026-11-30).
//
// - **Checking**, through the updater plugin's Rust API ("Checking for updates", Rust, in
//   https://v2.tauri.app/plugin/updater/#checking-for-updates, for tauri-plugin-updater 2.14.0):
//   once the page is up (it asks with `update_check`), every 6 hours after, and at the person's
//   Check for updates. A version found is only shown: `Available`, with the feed's notes
//   (`Update::body`, the static JSON's `notes`, https://v2.tauri.app/plugin/updater/#static-json-file).
// - **Update now** (`apply`): `Update::download` with its chunk callback, sent to the page as
//   `Downloading` at each whole percent, then `Update::install`
//   (https://docs.rs/tauri-plugin-updater/2.14.0/tauri_plugin_updater/struct.Update.html#method.install):
//   - macOS and the AppImage replace the app on disk ("You need to relaunch the app to run the
//     newly install version"), so `Installing`, then `Ready`. When the app's folder isn't writable
//     the plugin asks for an administrator's password there, after the person's own click.
//   - Windows' NSIS installer needs the app closed ("This function exits the app after launching
//     the updater installer"), so the package waits, `Ready`, and Restart to finish installs it
//     with `restart_after_install`, the installer opening the app again
//     (https://v2.tauri.app/plugin/updater/#windows-before-exit-hook). Quitting instead installs it
//     then, in the plugin's passive mode, since the person already said Update now.
// - **Restart to finish** (`restart`): the caller opens the app again (`AppHandle::restart`), on a
//   Mac first leaving the sign-ins for the new version (handover.rs).
// - **What's new**: the notes of the version installed are kept in `updates.json` in the app's data
//   folder, beside servers.json, with the version that last ran and whether to show them. The first
//   start on that version hands them to the page once (`take_whats_new`); a first install has
//   nothing kept, so it shows nothing. No other request is made for them.
//
// A failed step says what happened (`Failed`, with Try again in the page) and is logged in
// `updates.log`; nothing here holds the app back from opening.
use std::future::Future;
use std::path::PathBuf;
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

/// Where an update stands, as the page draws it (apps/client/src/desktop/host.ts's UpdateStep).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(
    tag = "step",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Step {
    /// Nothing newer found (or not asked yet).
    UpToDate,
    /// A newer version, not downloaded: the page asks.
    Available { version: String },
    /// Update now: bytes so far, of the whole when the server says.
    Downloading {
        version: String,
        done: u64,
        total: Option<u64>,
    },
    /// Downloaded and being put in place (macOS and the AppImage).
    Installing { version: String },
    /// Installed (on Windows downloaded): Restart to finish.
    Ready { version: String },
    /// A step failed: Try again repeats it.
    Failed {
        version: Option<String>,
        during: During,
        message: String,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum During {
    Check,
    Download,
    Install,
    Restart,
}

/// The page's AppUpdate (apps/client/src/desktop/host.ts).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// This app's version.
    pub current: String,
    /// Whether this build checks at all: not a development build, nor a .deb or .rpm, which their
    /// package manager updates.
    pub checks: bool,
    /// A check is running.
    pub checking: bool,
    /// When the app last heard from the feed, in ms since 1970; None before it has.
    pub checked_at: Option<u64>,
    pub step: Step,
    /// The version found's notes, as the feed has them (markdown).
    pub notes: Option<String>,
    /// Whether the first start on a new version shows What's new.
    pub whats_new: bool,
}

/// A version's notes, kept for its first start.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Notes {
    pub version: String,
    pub notes: String,
}

/// `updates.json`: what outlives a start.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    /// The version that ran last.
    #[serde(default)]
    last_run: Option<String>,
    #[serde(default = "yes")]
    whats_new: bool,
    /// The notes of the version installed, until its first start.
    #[serde(default)]
    pending: Option<Notes>,
}

const fn yes() -> bool {
    true
}

impl Default for Saved {
    fn default() -> Self {
        Self {
            last_run: None,
            whats_new: true,
            pending: None,
        }
    }
}

fn read(file: &Option<PathBuf>) -> Saved {
    file.as_ref()
        .and_then(|f| std::fs::read(f).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

fn write(file: &Option<PathBuf>, saved: &Saved) -> Result<(), String> {
    let Some(file) = file else { return Ok(()) };
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_vec_pretty(saved).map_err(|e| e.to_string())?;
    // written beside and renamed over, so a crash never leaves half a file
    let part = file.with_extension("json.part");
    std::fs::write(&part, json).map_err(|e| e.to_string())?;
    std::fs::rename(&part, file).map_err(|e| e.to_string())
}

/// How an update is put in place once downloaded.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum When {
    /// Straight after the download: the bundle is replaced on disk (macOS and the AppImage).
    Now,
    /// At Restart to finish, or when the app quits: Windows' installer needs the app closed.
    AtQuit,
}

/// The updater, behind a seam so the steps can be tested without the network.
pub trait Source: Send + Sync + 'static {
    type Found: Clone + Send + Sync + 'static;
    type Package: Send + Sync + 'static;
    /// Asks the feed: a newer version, or None.
    fn check(&self) -> impl Future<Output = Result<Option<Self::Found>, String>> + Send;
    fn version(found: &Self::Found) -> String;
    fn notes(found: &Self::Found) -> Option<String>;
    /// Downloads the package and checks its signature, telling the bytes so far and the whole.
    fn download(
        &self,
        found: &Self::Found,
        progress: &mut (dyn FnMut(u64, Option<u64>) + Send),
    ) -> impl Future<Output = Result<Self::Package, String>> + Send;
    fn when(&self) -> When;
    /// Installs it. On Windows this quits the app, opening it again after when `restart` is set.
    fn install(
        &self,
        found: &Self::Found,
        package: &Self::Package,
        restart: bool,
    ) -> Result<(), String>;
}

struct Inner<F, P> {
    view: View,
    /// A check or an Update now is running.
    busy: bool,
    /// The version found, for Update now and Try again.
    found: Option<F>,
    /// Downloaded and waiting for Restart to finish (When::AtQuit).
    package: Option<P>,
    saved: Saved,
    /// The notes for this start's What's new, until the page takes them.
    whats_new: Option<Notes>,
}

/// What Restart to finish leaves the caller to do.
#[derive(Debug, PartialEq, Eq)]
pub enum Restart {
    /// Nothing is ready.
    Nothing,
    /// The update is in place: open the app again (`AppHandle::restart`).
    Relaunch,
}

pub struct Updates<S: Source> {
    source: S,
    file: Option<PathBuf>,
    inner: Mutex<Inner<S::Found, S::Package>>,
    changed: Box<dyn Fn(&View) + Send + Sync>,
    log: Box<dyn Fn(&str) + Send + Sync>,
}

impl<S: Source> Updates<S> {
    /// Reads `file` (updates.json): when this is the first start on a version the app installed
    /// itself, its notes are kept for What's new (if it's on), and the file then says this version
    /// has run, so they show once.
    pub fn new(
        source: S,
        current: String,
        checks: bool,
        file: Option<PathBuf>,
        changed: impl Fn(&View) + Send + Sync + 'static,
        log: impl Fn(&str) + Send + Sync + 'static,
    ) -> Self {
        let mut saved = read(&file);
        let first_start = saved.last_run.as_deref() != Some(current.as_str());
        let mut whats_new = None;
        if saved.pending.as_ref().is_some_and(|p| p.version == current) {
            let pending = saved.pending.take();
            if first_start && saved.whats_new {
                whats_new = pending;
            }
        }
        saved.last_run = Some(current.clone());
        let written = write(&file, &saved);
        let updates = Self {
            source,
            file,
            inner: Mutex::new(Inner {
                view: View {
                    current,
                    checks,
                    checking: false,
                    checked_at: None,
                    step: Step::UpToDate,
                    notes: None,
                    whats_new: saved.whats_new,
                },
                busy: false,
                found: None,
                package: None,
                saved,
                whats_new,
            }),
            changed: Box::new(changed),
            log: Box::new(log),
        };
        if let Err(e) = written {
            (updates.log)(&format!("couldn't write updates.json: {e}"));
        }
        updates
    }

    pub fn view(&self) -> View {
        self.inner.lock().unwrap().view.clone()
    }

    fn set(&self, f: impl FnOnce(&mut View)) {
        let view = {
            let mut inner = self.inner.lock().unwrap();
            f(&mut inner.view);
            inner.view.clone()
        };
        (self.changed)(&view);
    }

    fn save(&self, f: impl FnOnce(&mut Saved)) {
        let result = {
            let mut inner = self.inner.lock().unwrap();
            f(&mut inner.saved);
            write(&self.file, &inner.saved)
        };
        if let Err(e) = result {
            (self.log)(&format!("couldn't write updates.json: {e}"));
        }
    }

    /// Claims the one run at a time; false while a check or an Update now runs.
    fn claim(&self) -> bool {
        let mut inner = self.inner.lock().unwrap();
        if inner.busy {
            return false;
        }
        inner.busy = true;
        true
    }

    fn release(&self) {
        self.inner.lock().unwrap().busy = false;
    }

    /// One check. It only finds: nothing is downloaded. It leaves alone an update the person has
    /// started or that waits for Restart to finish. `asked` is the person's Check for updates or
    /// Try again: a failure is then shown; the app's own checks only log it.
    pub async fn check(&self, now_ms: u64, asked: bool) {
        {
            let view = self.view();
            if !view.checks
                || matches!(
                    view.step,
                    Step::Downloading { .. } | Step::Installing { .. } | Step::Ready { .. }
                )
            {
                return;
            }
        }
        if !self.claim() {
            return;
        }
        self.set(|v| v.checking = true);
        let current = self.view().current;
        (self.log)(&format!("{current} asks for a newer version"));
        match self.source.check().await {
            Err(e) => {
                (self.log)(&format!("check failed: {e}"));
                self.set(|v| {
                    v.checking = false;
                    if asked {
                        v.step = Step::Failed {
                            version: None,
                            during: During::Check,
                            message: e,
                        };
                    }
                });
            }
            Ok(None) => {
                (self.log)(&format!("{current} is up to date"));
                self.inner.lock().unwrap().found = None;
                self.set(|v| {
                    v.checking = false;
                    v.checked_at = Some(now_ms);
                    v.step = Step::UpToDate;
                    v.notes = None;
                });
            }
            Ok(Some(found)) => {
                let version = S::version(&found);
                let notes = S::notes(&found);
                (self.log)(&format!("{version} found, waiting for Update now"));
                self.inner.lock().unwrap().found = Some(found);
                self.set(|v| {
                    v.checking = false;
                    v.checked_at = Some(now_ms);
                    v.step = Step::Available { version };
                    v.notes = notes;
                });
            }
        }
        self.release();
    }

    /// Update now, or Try again after a failed download or install: downloads the version found,
    /// telling how far at each whole percent, then installs it, or on Windows keeps it for Restart
    /// to finish. Does nothing without a version found, or while another run is going.
    pub async fn apply(&self) {
        let Some(found) = self.inner.lock().unwrap().found.clone() else {
            return;
        };
        if matches!(self.view().step, Step::Ready { .. }) || !self.claim() {
            return;
        }
        let version = S::version(&found);
        (self.log)(&format!("{version}: Update now, downloading"));
        self.set(|v| {
            v.step = Step::Downloading {
                version: version.clone(),
                done: 0,
                total: None,
            }
        });
        // a whole percent at a time (or each MiB when the size isn't known), not every chunk
        let mut told: Option<u64> = None;
        let mut progress = |done: u64, total: Option<u64>| {
            let mark = match total {
                Some(t) if t > 0 => done.saturating_mul(100) / t,
                _ => done >> 20,
            };
            if told == Some(mark) {
                return;
            }
            told = Some(mark);
            let version = version.clone();
            self.set(|v| {
                v.step = Step::Downloading {
                    version,
                    done,
                    total,
                }
            });
        };
        let package = match self.source.download(&found, &mut progress).await {
            Ok(package) => package,
            Err(e) => {
                (self.log)(&format!("{version}: download failed: {e}"));
                self.fail(&version, During::Download, e);
                return;
            }
        };
        match self.source.when() {
            When::AtQuit => {
                (self.log)(&format!(
                    "{version} downloaded, installed at Restart to finish or when the app quits"
                ));
                self.inner.lock().unwrap().package = Some(package);
            }
            When::Now => {
                self.set(|v| {
                    v.step = Step::Installing {
                        version: version.clone(),
                    }
                });
                if let Err(e) = self.source.install(&found, &package, false) {
                    (self.log)(&format!("{version}: install failed: {e}"));
                    self.fail(&version, During::Install, e);
                    return;
                }
                (self.log)(&format!(
                    "{version} installed, waiting for Restart to finish"
                ));
            }
        }
        let notes = S::notes(&found).unwrap_or_default();
        self.save(|s| {
            s.pending = Some(Notes {
                version: version.clone(),
                notes,
            })
        });
        self.set(|v| v.step = Step::Ready { version });
        self.release();
    }

    fn fail(&self, version: &str, during: During, message: String) {
        self.set(|v| {
            v.step = Step::Failed {
                version: Some(version.to_owned()),
                during,
                message,
            }
        });
        self.release();
    }

    /// The app is quitting: on Windows, an update the person chose and downloaded is installed now
    /// (the installer runs and the app has gone). Nothing else is installed at quit.
    pub fn at_quit(&self) {
        let (found, package) = {
            let mut inner = self.inner.lock().unwrap();
            (inner.found.clone(), inner.package.take())
        };
        if let (Some(found), Some(package)) = (found, package) {
            let version = S::version(&found);
            if let Err(e) = self.source.install(&found, &package, false) {
                (self.log)(&format!("{version}: install at quit failed: {e}"));
            }
        }
    }

    /// Restart to finish (and its Try again). On Windows it installs, the installer opening the app
    /// again; elsewhere the update is in place and the caller relaunches.
    pub fn restart(&self) -> Result<Restart, String> {
        let (found, package, step) = {
            let mut inner = self.inner.lock().unwrap();
            (
                inner.found.clone(),
                inner.package.take(),
                inner.view.step.clone(),
            )
        };
        let retrying = matches!(
            step,
            Step::Failed {
                during: During::Restart,
                ..
            }
        );
        if !matches!(step, Step::Ready { .. }) && !retrying {
            return Ok(Restart::Nothing);
        }
        let (Some(found), Some(package)) = (found, package) else {
            return Ok(Restart::Relaunch);
        };
        let version = S::version(&found);
        match self.source.install(&found, &package, true) {
            Ok(()) => Ok(Restart::Relaunch),
            Err(e) => {
                (self.log)(&format!(
                    "{version}: install at Restart to finish failed: {e}"
                ));
                // kept, for another try or the quit
                self.inner.lock().unwrap().package = Some(package);
                self.set(|v| {
                    v.step = Step::Failed {
                        version: Some(version),
                        during: During::Restart,
                        message: e.clone(),
                    }
                });
                Err(e)
            }
        }
    }

    /// Turns What's new on or off, kept in updates.json.
    pub fn set_whats_new(&self, on: bool) {
        self.save(|s| s.whats_new = on);
        self.set(|v| v.whats_new = on);
    }

    /// This start's What's new, once: the version's notes on its first start after the app
    /// installed it, while What's new is on.
    pub fn take_whats_new(&self) -> Option<Notes> {
        self.inner.lock().unwrap().whats_new.take()
    }
}

// ---------------------------------------------------------------- the plugin behind the seam

use std::io::Write;
use std::sync::Arc;
use std::time::Duration;

use tauri::utils::config::BundleType;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

/// Every 6 hours after the page's first check, as before.
const EVERY: Duration = Duration::from_secs(6 * 60 * 60);

/// tauri-plugin-updater's own check, download and install.
pub struct Plugin {
    app: AppHandle,
}

impl Source for Plugin {
    type Found = tauri_plugin_updater::Update;
    type Package = Vec<u8>;

    async fn check(&self) -> Result<Option<Self::Found>, String> {
        let updater = self.app.updater().map_err(|e| e.to_string())?;
        updater.check().await.map_err(|e| e.to_string())
    }

    fn version(found: &Self::Found) -> String {
        found.version.clone()
    }

    fn notes(found: &Self::Found) -> Option<String> {
        // the static JSON's `notes` (https://v2.tauri.app/plugin/updater/#static-json-file)
        found.body.clone().filter(|n| !n.trim().is_empty())
    }

    async fn download(
        &self,
        found: &Self::Found,
        progress: &mut (dyn FnMut(u64, Option<u64>) + Send),
    ) -> Result<Vec<u8>, String> {
        // `on_chunk` has each chunk's length and the response's Content-Length; `download` checks
        // the signature against tauri.conf.json's key before answering
        let mut done = 0u64;
        found
            .download(
                |chunk, total| {
                    done += chunk as u64;
                    progress(done, total);
                },
                || {},
            )
            .await
            .map_err(|e| e.to_string())
    }

    fn when(&self) -> When {
        if cfg!(windows) {
            When::AtQuit
        } else {
            When::Now
        }
    }

    fn install(&self, found: &Self::Found, package: &Vec<u8>, restart: bool) -> Result<(), String> {
        found
            .clone()
            .restart_after_install(restart)
            .install(package)
            .map_err(|e| e.to_string())
    }
}

/// The app's updates, kept in Tauri's state.
pub type AppUpdates = Arc<Updates<Plugin>>;

/// Logs to stderr and to `updates.log` in the app's log folder (on a Mac
/// ~/Library/Logs/tv.highsea.desktop), which stays small: it starts again past 256 KB.
pub fn logger(app: &AppHandle) -> impl Fn(&str) + Send + Sync + 'static {
    let file = app.path().app_log_dir().ok().map(|d| d.join("updates.log"));
    move |message: &str| {
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0);
        let line = format!("{now} highsea updates: {message}");
        eprintln!("{line}");
        let Some(file) = &file else { return };
        if let Some(dir) = file.parent() {
            let _ = std::fs::create_dir_all(dir);
        }
        let big = std::fs::metadata(file).is_ok_and(|m| m.len() > 256 * 1024);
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
}

pub fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// Sets the updates up. A release build checks once the page asks (`update_check`, after it's
/// drawn) and every 6 hours from start; a .deb or .rpm is left to its package manager, and
/// development builds don't check.
pub fn start(app: &AppHandle) {
    let handle = app.clone();
    let packaged = tauri::utils::platform::bundle_type();
    let checks =
        !cfg!(debug_assertions) && !matches!(packaged, Some(BundleType::Deb | BundleType::Rpm));
    let file = app
        .path()
        .app_data_dir()
        .ok()
        .map(|d| d.join("updates.json"));
    let updates: AppUpdates = Arc::new(Updates::new(
        Plugin { app: app.clone() },
        app.package_info().version.to_string(),
        checks,
        file,
        move |view| {
            let _ = handle.emit("highsea://update", view);
        },
        logger(app),
    ));
    app.manage(updates.clone());
    if !checks {
        return;
    }
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(EVERY).await;
            updates.check(now_ms(), false).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    /// What the fake feed answers next, and what was downloaded and installed.
    #[derive(Default)]
    struct Script {
        checks: Vec<Result<Option<String>, String>>,
        downloads: Vec<Result<(), String>>,
        installs: Vec<Result<(), String>>,
        downloaded: Vec<String>,
        installed: Vec<(String, bool)>,
        when: Option<When>,
    }

    #[derive(Clone, Default)]
    struct Fake(Arc<Mutex<Script>>);

    impl Source for Fake {
        type Found = String;
        type Package = String;
        async fn check(&self) -> Result<Option<String>, String> {
            let mut s = self.0.lock().unwrap();
            if s.checks.is_empty() {
                Ok(None)
            } else {
                s.checks.remove(0)
            }
        }
        fn version(found: &String) -> String {
            found.clone()
        }
        fn notes(found: &String) -> Option<String> {
            Some(format!("### Changed\n\n- What {found} brings"))
        }
        async fn download(
            &self,
            found: &String,
            progress: &mut (dyn FnMut(u64, Option<u64>) + Send),
        ) -> Result<String, String> {
            // 200 bytes in 4-byte chunks: 50 calls, every other a new percent
            for i in 1..=50 {
                progress(i * 4, Some(200));
            }
            let mut s = self.0.lock().unwrap();
            let next = if s.downloads.is_empty() {
                Ok(())
            } else {
                s.downloads.remove(0)
            };
            if next.is_ok() {
                s.downloaded.push(found.clone());
            }
            next.map(|()| format!("package {found}"))
        }
        fn when(&self) -> When {
            self.0.lock().unwrap().when.unwrap_or(When::Now)
        }
        fn install(&self, found: &String, _package: &String, restart: bool) -> Result<(), String> {
            let mut s = self.0.lock().unwrap();
            let next = if s.installs.is_empty() {
                Ok(())
            } else {
                s.installs.remove(0)
            };
            if next.is_ok() {
                s.installed.push((found.clone(), restart));
            }
            next
        }
    }

    type Seen = Arc<Mutex<Vec<View>>>;

    fn at(fake: &Fake, version: &str, file: Option<PathBuf>) -> (Updates<Fake>, Seen) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let s = seen.clone();
        let u = Updates::new(
            fake.clone(),
            version.into(),
            true,
            file,
            move |v| s.lock().unwrap().push(v.clone()),
            |_| {},
        );
        (u, seen)
    }

    fn updates(fake: &Fake) -> (Updates<Fake>, Seen) {
        at(fake, "0.4.22", None)
    }

    fn block<F: Future>(f: F) -> F::Output {
        tauri::async_runtime::block_on(f)
    }

    fn found(fake: &Fake, version: &str) {
        fake.0.lock().unwrap().checks = vec![Ok(Some(version.into()))];
    }

    #[test]
    fn up_to_date_notes_when_it_asked() {
        let fake = Fake::default();
        let (u, seen) = updates(&fake);
        block(u.check(1_000, false));
        let v = u.view();
        assert_eq!(v.step, Step::UpToDate);
        assert_eq!(v.checked_at, Some(1_000));
        assert!(!v.checking);
        // checking, then its answer
        let seen = seen.lock().unwrap();
        assert!(seen[0].checking);
        assert_eq!(seen.len(), 2);
    }

    #[test]
    fn a_version_found_is_only_shown_never_downloaded() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        let (u, _) = updates(&fake);
        block(u.check(1_000, false));
        let v = u.view();
        assert_eq!(
            v.step,
            Step::Available {
                version: "0.4.23".into()
            }
        );
        assert_eq!(
            v.notes.as_deref(),
            Some("### Changed\n\n- What 0.4.23 brings")
        );
        // no yes, nothing taken: later checks only find again
        found(&fake, "0.4.23");
        block(u.check(2_000, false));
        let s = fake.0.lock().unwrap();
        assert!(s.downloaded.is_empty());
        assert!(s.installed.is_empty());
        // and quitting installs nothing
        drop(s);
        u.at_quit();
        assert!(fake.0.lock().unwrap().installed.is_empty());
        assert_eq!(u.restart(), Ok(Restart::Nothing));
    }

    #[test]
    fn update_now_downloads_with_progress_installs_then_waits_for_restart() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        let (u, seen) = updates(&fake);
        block(u.check(1_000, false));
        seen.lock().unwrap().clear();
        block(u.apply());
        let seen = seen.lock().unwrap();
        let steps: Vec<&Step> = seen.iter().map(|v| &v.step).collect();
        // downloading from nothing, a step at each whole percent (2, 4, … 100), then installing
        assert_eq!(
            steps[0],
            &Step::Downloading {
                version: "0.4.23".into(),
                done: 0,
                total: None
            }
        );
        let downloading = steps
            .iter()
            .filter(|s| matches!(s, Step::Downloading { .. }))
            .count();
        assert_eq!(downloading, 51);
        assert!(steps.contains(&&Step::Downloading {
            version: "0.4.23".into(),
            done: 200,
            total: Some(200)
        }));
        assert_eq!(
            steps[steps.len() - 2],
            &Step::Installing {
                version: "0.4.23".into()
            }
        );
        assert_eq!(
            steps[steps.len() - 1],
            &Step::Ready {
                version: "0.4.23".into()
            }
        );
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.23".into(), false)]
        );
        drop(seen);
        // waiting: checks leave it alone, and nothing restarts until the button
        found(&fake, "0.4.24");
        block(u.check(2_000, false));
        assert!(matches!(u.view().step, Step::Ready { .. }));
        assert_eq!(u.restart(), Ok(Restart::Relaunch));
        assert_eq!(fake.0.lock().unwrap().installed.len(), 1);
    }

    #[test]
    fn a_failed_download_says_so_and_try_again_repeats_it() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        fake.0.lock().unwrap().downloads = vec![Err("signature".into())];
        let (u, _) = updates(&fake);
        block(u.check(1_000, false));
        block(u.apply());
        assert_eq!(
            u.view().step,
            Step::Failed {
                version: Some("0.4.23".into()),
                during: During::Download,
                message: "signature".into()
            }
        );
        assert!(fake.0.lock().unwrap().installed.is_empty());
        block(u.apply());
        assert!(matches!(u.view().step, Step::Ready { .. }));
    }

    #[test]
    fn a_failed_install_says_so_and_try_again_repeats_it() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        fake.0.lock().unwrap().installs = vec![Err("disk full".into())];
        let (u, _) = updates(&fake);
        block(u.check(1_000, false));
        block(u.apply());
        assert!(matches!(
            u.view().step,
            Step::Failed {
                during: During::Install,
                ..
            }
        ));
        block(u.apply());
        assert_eq!(
            u.view().step,
            Step::Ready {
                version: "0.4.23".into()
            }
        );
    }

    #[test]
    fn a_failed_check_is_shown_only_when_asked() {
        let fake = Fake::default();
        fake.0.lock().unwrap().checks = vec![Err("offline".into()), Err("offline".into())];
        let (u, _) = updates(&fake);
        // the app's own check: logged, nothing shown
        block(u.check(1_000, false));
        assert_eq!(u.view().step, Step::UpToDate);
        assert_eq!(u.view().checked_at, None);
        // Check for updates: says so
        block(u.check(2_000, true));
        assert_eq!(
            u.view().step,
            Step::Failed {
                version: None,
                during: During::Check,
                message: "offline".into()
            }
        );
        // Try again
        found(&fake, "0.4.23");
        block(u.check(3_000, true));
        assert!(matches!(u.view().step, Step::Available { .. }));
    }

    #[test]
    fn windows_downloads_then_installs_at_restart_to_finish() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        {
            let mut s = fake.0.lock().unwrap();
            s.when = Some(When::AtQuit);
            s.installs = vec![Err("cancelled".into())];
        }
        let (u, _) = updates(&fake);
        block(u.check(1_000, false));
        block(u.apply());
        // downloaded and waiting, not installed: the installer needs the app closed
        assert!(matches!(u.view().step, Step::Ready { .. }));
        assert!(fake.0.lock().unwrap().installed.is_empty());
        // a failed install says so and keeps the package for Try again
        assert_eq!(u.restart(), Err("cancelled".into()));
        assert!(matches!(
            u.view().step,
            Step::Failed {
                during: During::Restart,
                ..
            }
        ));
        assert_eq!(u.restart(), Ok(Restart::Relaunch));
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.23".into(), true)]
        );
        u.at_quit();
        assert_eq!(fake.0.lock().unwrap().installed.len(), 1);
    }

    #[test]
    fn windows_quitting_after_update_now_installs_what_was_chosen() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        fake.0.lock().unwrap().when = Some(When::AtQuit);
        let (u, _) = updates(&fake);
        block(u.check(1_000, false));
        block(u.apply());
        u.at_quit();
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.23".into(), false)]
        );
    }

    #[test]
    fn checks_off_never_asks() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        let u = Updates::new(fake.clone(), "0.4.22".into(), false, None, |_| {}, |_| {});
        block(u.check(1_000, true));
        assert_eq!(u.view().step, Step::UpToDate);
        assert_eq!(fake.0.lock().unwrap().checks.len(), 1);
    }

    // ------------------------------------------------------------ What's new

    /// Installs `to` from `from`, then starts `to`, as the app would across a restart.
    fn update_across_a_restart(file: &std::path::Path, from: &str, to: &str) -> Updates<Fake> {
        let fake = Fake::default();
        found(&fake, to);
        let (u, _) = at(&fake, from, Some(file.to_owned()));
        block(u.check(1_000, false));
        block(u.apply());
        assert_eq!(u.restart(), Ok(Restart::Relaunch));
        at(&fake, to, Some(file.to_owned())).0
    }

    #[test]
    fn whats_new_shows_once_on_the_first_start_of_the_version_installed() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("updates.json");
        at(&Fake::default(), "0.4.22", Some(file.clone()));
        let u = update_across_a_restart(&file, "0.4.22", "0.4.23");
        assert_eq!(
            u.take_whats_new(),
            Some(Notes {
                version: "0.4.23".into(),
                notes: "### Changed\n\n- What 0.4.23 brings".into()
            })
        );
        // once a start…
        assert_eq!(u.take_whats_new(), None);
        // …and once a version
        let (again, _) = at(&Fake::default(), "0.4.23", Some(file.clone()));
        assert_eq!(again.take_whats_new(), None);
    }

    #[test]
    fn a_first_install_shows_no_whats_new() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("updates.json");
        let (u, _) = at(&Fake::default(), "0.4.23", Some(file.clone()));
        assert_eq!(u.take_whats_new(), None);
        assert!(u.view().whats_new);
        // nor does a version put in by hand: the app kept no notes for it
        let (u, _) = at(&Fake::default(), "0.4.24", Some(file));
        assert_eq!(u.take_whats_new(), None);
    }

    #[test]
    fn whats_new_off_shows_nothing_and_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("updates.json");
        let (u, seen) = at(&Fake::default(), "0.4.22", Some(file.clone()));
        u.set_whats_new(false);
        assert!(!seen.lock().unwrap().last().unwrap().whats_new);
        let u = update_across_a_restart(&file, "0.4.22", "0.4.23");
        assert!(!u.view().whats_new);
        assert_eq!(u.take_whats_new(), None);
        // turned on again, the next update shows it
        u.set_whats_new(true);
        let u = update_across_a_restart(&file, "0.4.23", "0.4.24");
        assert_eq!(u.take_whats_new().map(|n| n.version), Some("0.4.24".into()));
    }

    #[test]
    fn an_unreadable_file_is_a_first_start() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("updates.json");
        std::fs::write(&file, "not json").unwrap();
        let (u, _) = at(&Fake::default(), "0.4.23", Some(file.clone()));
        assert_eq!(u.take_whats_new(), None);
        assert!(u.view().whats_new);
        let saved: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&file).unwrap()).unwrap();
        assert_eq!(saved["lastRun"], "0.4.23");
    }

    #[test]
    fn the_view_is_what_the_page_reads() {
        let fake = Fake::default();
        found(&fake, "0.4.23");
        let (u, _) = updates(&fake);
        block(u.check(1_000, false));
        let json = serde_json::to_value(u.view()).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "current": "0.4.22",
                "checks": true,
                "checking": false,
                "checkedAt": 1000,
                "step": { "step": "available", "version": "0.4.23" },
                "notes": "### Changed\n\n- What 0.4.23 brings",
                "whatsNew": true
            })
        );
        let failed = Step::Failed {
            version: None,
            during: During::Check,
            message: "offline".into(),
        };
        assert_eq!(
            serde_json::to_value(failed).unwrap(),
            serde_json::json!({ "step": "failed", "version": null, "during": "check", "message": "offline" })
        );
    }
}
