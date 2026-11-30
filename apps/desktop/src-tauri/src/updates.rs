// SPDX-License-Identifier: AGPL-3.0-only
// The app's own updates, on the Rust side (desktop-app.md › Updates, ADR 0058 § 2026-11-30). Up to
// 0.4.12 the page ran them (the updater plugin's JavaScript `check()` and `download()`), and only
// Restart to update installed, so a build whose page was broken (0.4.0 to 0.4.9) could never
// mend itself. Here the check, the download and the install need no page: at start and every 6
// hours, the updater plugin's Rust API ("Checking for updates", Rust, in
// https://v2.tauri.app/plugin/updater/#checking-for-updates, for tauri-plugin-updater 2.14.0).
//
// What each system does with an update found (`Update::install`'s docs,
// https://docs.rs/tauri-plugin-updater/2.14.0/tauri_plugin_updater/struct.Update.html#method.install):
// - macOS: the .app is replaced on disk while the app runs ("You need to relaunch the app to run
//   the newly install version"), so the new version runs from the next start. When the folder the
//   app is in isn't writable the plugin asks for an administrator's password, which would
//   interrupt, so then it waits for Restart to update, where the person chose to be asked.
// - Linux, the AppImage: the same, the AppImage file replaced. A .deb or .rpm belongs to the
//   package manager (the plugin would ask for a password through pkexec) and the feed has no
//   package for them, so they don't check.
// - Windows: the NSIS installer needs the app closed, and `install` quits the app to run it
//   ("Tauri will automatically quit your application before installing updates on Windows",
//   https://v2.tauri.app/plugin/updater/#windows-before-exit-hook). So the update is downloaded in
//   the background and installed when the app quits (passive: a small progress window, no
//   question; https://v2.tauri.app/plugin/updater/#installmode-on-windows), or at Restart to
//   update, which opens the app again after (`restart_after_install`).
//
// A failed check, download or install is logged and tried again at the next check; it never stops
// the app from opening. The page only draws: it reads `update_state`, hears `highsea://update`, and
// Restart to update calls `update_restart`.
use std::future::Future;
use std::sync::Mutex;

use serde::Serialize;

/// The page's AppUpdate (apps/client/src/desktop/host.ts).
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    /// This app's version.
    pub current: String,
    /// A newer version, installed (or, on Windows, downloaded) and waiting for a restart.
    pub ready: Option<String>,
    /// When the app last asked, in ms since 1970; None before it has.
    pub checked_at: Option<u64>,
}

/// When an update found is installed.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum When {
    /// Straight after the download: the bundle is replaced on disk and runs from the next start
    /// (macOS and the AppImage).
    Now,
    /// When the app quits, or at Restart to update (Windows' installer needs the app closed).
    AtQuit,
    /// Only at Restart to update: the install would ask for a password (an app folder that isn't
    /// writable), which only the person's own click may bring up.
    OnRestart,
}

/// The updater, behind a seam so the steps can be tested without the network.
pub trait Source: Send + Sync + 'static {
    type Found: Clone + Send + Sync + 'static;
    type Package: Send + Sync + 'static;
    /// Asks the feed: a newer version, or None.
    fn check(&self) -> impl Future<Output = Result<Option<Self::Found>, String>> + Send;
    fn version(found: &Self::Found) -> String;
    /// Downloads the package and checks its signature.
    fn download(
        &self,
        found: &Self::Found,
    ) -> impl Future<Output = Result<Self::Package, String>> + Send;
    /// How this one is installed: asked once a version is found.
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
    busy: bool,
    /// Downloaded and not yet installed (When::AtQuit and When::OnRestart).
    waiting: Option<(F, P)>,
    /// How the update waiting is installed.
    when: When,
}

/// What Restart to update leaves the caller to do.
#[derive(Debug, PartialEq, Eq)]
pub enum Restart {
    /// Nothing waits.
    Nothing,
    /// The update is on disk: open the app again (`AppHandle::restart`).
    Relaunch,
}

pub struct Updates<S: Source> {
    source: S,
    inner: Mutex<Inner<S::Found, S::Package>>,
    changed: Box<dyn Fn(&View) + Send + Sync>,
    log: Box<dyn Fn(&str) + Send + Sync>,
}

impl<S: Source> Updates<S> {
    pub fn new(
        source: S,
        current: String,
        changed: impl Fn(&View) + Send + Sync + 'static,
        log: impl Fn(&str) + Send + Sync + 'static,
    ) -> Self {
        Self {
            source,
            inner: Mutex::new(Inner {
                view: View {
                    current,
                    ready: None,
                    checked_at: None,
                },
                busy: false,
                waiting: None,
                when: When::Now,
            }),
            changed: Box::new(changed),
            log: Box::new(log),
        }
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

    /// One check: found, downloaded, then installed or kept for the quit. Does nothing while an
    /// update already waits for a restart, or while another check runs. A failure is logged and
    /// left for the next check.
    pub async fn check(&self, now_ms: u64) {
        {
            let mut inner = self.inner.lock().unwrap();
            if inner.busy || inner.view.ready.is_some() {
                return;
            }
            inner.busy = true;
        }
        self.step(now_ms).await;
        self.inner.lock().unwrap().busy = false;
    }

    async fn step(&self, now_ms: u64) {
        let current = self.view().current;
        (self.log)(&format!("{current} asks for a newer version"));
        let found = match self.source.check().await {
            Ok(found) => found,
            Err(e) => {
                (self.log)(&format!("check failed, tried again at the next check: {e}"));
                return;
            }
        };
        self.set(|v| v.checked_at = Some(now_ms));
        let Some(found) = found else {
            (self.log)(&format!("{current} is up to date"));
            return;
        };
        let version = S::version(&found);
        (self.log)(&format!("{version} found, downloading"));
        let package = match self.source.download(&found).await {
            Ok(package) => package,
            Err(e) => {
                (self.log)(&format!(
                    "{version}: download failed, tried again at the next check: {e}"
                ));
                return;
            }
        };
        let when = self.source.when();
        match when {
            When::Now => {
                if let Err(e) = self.source.install(&found, &package, false) {
                    (self.log)(&format!(
                        "{version}: install failed, tried again at the next check: {e}"
                    ));
                    return;
                }
                (self.log)(&format!("{version} installed, used from the next start"));
            }
            When::AtQuit => {
                (self.log)(&format!(
                    "{version} downloaded, installed when the app quits"
                ));
                let mut inner = self.inner.lock().unwrap();
                inner.waiting = Some((found, package));
                inner.when = when;
            }
            When::OnRestart => {
                (self.log)(&format!(
                    "{version} downloaded; installing here needs a password, so it waits for Restart to update"
                ));
                let mut inner = self.inner.lock().unwrap();
                inner.waiting = Some((found, package));
                inner.when = when;
            }
        }
        self.set(|v| v.ready = Some(version));
    }

    /// The app is quitting: Windows' update waiting is installed now (the installer runs and the
    /// app has gone).
    pub fn at_quit(&self) {
        let waiting = {
            let mut inner = self.inner.lock().unwrap();
            if inner.when != When::AtQuit {
                return;
            }
            inner.waiting.take()
        };
        if let Some((found, package)) = waiting {
            let version = S::version(&found);
            if let Err(e) = self.source.install(&found, &package, false) {
                (self.log)(&format!("{version}: install at quit failed: {e}"));
            }
        }
    }

    /// Restart to update. On Windows it installs, the installer opening the app again; when the
    /// update waits for a click it installs, and the caller relaunches; otherwise the update is on
    /// disk already and the caller relaunches.
    pub fn restart(&self) -> Result<Restart, String> {
        let (waiting, when, ready) = {
            let mut inner = self.inner.lock().unwrap();
            (inner.waiting.take(), inner.when, inner.view.ready.is_some())
        };
        if !ready {
            return Ok(Restart::Nothing);
        }
        let Some((found, package)) = waiting else {
            return Ok(Restart::Relaunch);
        };
        let version = S::version(&found);
        let restart = when == When::AtQuit;
        match self.source.install(&found, &package, restart) {
            Ok(()) => Ok(Restart::Relaunch),
            Err(e) => {
                (self.log)(&format!(
                    "{version}: install at Restart to update failed: {e}"
                ));
                // kept, for the quit or another try
                self.inner.lock().unwrap().waiting = Some((found, package));
                Err(e)
            }
        }
    }
}

// ---------------------------------------------------------------- the plugin behind the seam

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tauri::utils::config::BundleType;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::UpdaterExt;

/// At start and every 6 hours, as the page did.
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

    async fn download(&self, found: &Self::Found) -> Result<Vec<u8>, String> {
        // `download` checks the signature against tauri.conf.json's key before answering
        found
            .download(|_, _| {}, || {})
            .await
            .map_err(|e| e.to_string())
    }

    fn when(&self) -> When {
        if cfg!(windows) {
            When::AtQuit
        } else if installed_at().is_some_and(|dir| !writable(&dir)) {
            When::OnRestart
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

/// The folder the plugin replaces the app in: the .app's on macOS, the AppImage's on Linux.
fn installed_at() -> Option<PathBuf> {
    if cfg!(target_os = "linux") {
        return std::env::var_os("APPIMAGE")
            .map(PathBuf::from)
            .and_then(|p| p.parent().map(Path::to_path_buf));
    }
    let exe = std::env::current_exe().ok()?;
    let app = exe
        .ancestors()
        .find(|p| p.extension().is_some_and(|e| e == "app"))?;
    app.parent().map(Path::to_path_buf)
}

/// Whether this user may write there: else the plugin's install asks for a password.
fn writable(dir: &Path) -> bool {
    let probe = dir.join(format!(".highsea-update-{}", std::process::id()));
    let ok = std::fs::File::create(&probe).is_ok();
    let _ = std::fs::remove_file(&probe);
    ok
}

/// The app's updates, kept in Tauri's state.
pub type AppUpdates = Arc<Updates<Plugin>>;

/// Logs to stderr and to `updates.log` in the app's log folder (on a Mac
/// ~/Library/Logs/tv.highsea.desktop), which stays small: it starts again past 256 KB.
fn logger(app: &AppHandle) -> impl Fn(&str) + Send + Sync + 'static {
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

/// Sets the updates up and, in a release build, checks at start and every 6 hours. A .deb or .rpm
/// is left to its package manager, and development builds don't check, as before.
pub fn start(app: &AppHandle) {
    let handle = app.clone();
    let updates: AppUpdates = Arc::new(Updates::new(
        Plugin { app: app.clone() },
        app.package_info().version.to_string(),
        move |view| {
            let _ = handle.emit("highsea://update", view);
        },
        logger(app),
    ));
    app.manage(updates.clone());
    let packaged = tauri::utils::platform::bundle_type();
    if cfg!(debug_assertions) || matches!(packaged, Some(BundleType::Deb | BundleType::Rpm)) {
        return;
    }
    tauri::async_runtime::spawn(async move {
        loop {
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.as_millis() as u64)
                .unwrap_or(0);
            updates.check(now).await;
            tokio::time::sleep(EVERY).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    /// What the fake feed answers next, and what was installed.
    #[derive(Default)]
    struct Script {
        checks: Vec<Result<Option<String>, String>>,
        downloads: Vec<Result<(), String>>,
        installs: Vec<Result<(), String>>,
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
        async fn download(&self, found: &String) -> Result<String, String> {
            let mut s = self.0.lock().unwrap();
            let next = if s.downloads.is_empty() {
                Ok(())
            } else {
                s.downloads.remove(0)
            };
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
    type Logged = Arc<Mutex<Vec<String>>>;

    fn updates(fake: &Fake) -> (Updates<Fake>, Seen, Logged) {
        let seen = Arc::new(Mutex::new(Vec::new()));
        let logged = Arc::new(Mutex::new(Vec::new()));
        let (s, l) = (seen.clone(), logged.clone());
        let u = Updates::new(
            fake.clone(),
            "0.4.12".into(),
            move |v| s.lock().unwrap().push(v.clone()),
            move |m| l.lock().unwrap().push(m.to_owned()),
        );
        (u, seen, logged)
    }

    fn block<F: Future>(f: F) -> F::Output {
        tauri::async_runtime::block_on(f)
    }

    #[test]
    fn up_to_date_notes_when_it_asked() {
        let fake = Fake::default();
        let (u, seen, _) = updates(&fake);
        block(u.check(1_000));
        assert_eq!(
            u.view(),
            View {
                current: "0.4.12".into(),
                ready: None,
                checked_at: Some(1_000)
            }
        );
        assert_eq!(seen.lock().unwrap().len(), 1);
        assert!(fake.0.lock().unwrap().installed.is_empty());
    }

    #[test]
    fn found_downloaded_installed_then_waits_for_a_restart() {
        let fake = Fake::default();
        fake.0.lock().unwrap().checks = vec![Ok(Some("0.4.13".into()))];
        let (u, seen, logged) = updates(&fake);
        block(u.check(1_000));
        // installed straight away, with no click and no page
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.13".into(), false)]
        );
        assert_eq!(u.view().ready.as_deref(), Some("0.4.13"));
        assert_eq!(
            seen.lock().unwrap().last().unwrap().ready.as_deref(),
            Some("0.4.13")
        );
        assert!(
            logged
                .lock()
                .unwrap()
                .iter()
                .any(|m| m.contains("installed"))
        );
        // waiting: later checks don't ask again
        fake.0.lock().unwrap().checks = vec![Ok(Some("0.4.14".into()))];
        block(u.check(2_000));
        assert_eq!(u.view().checked_at, Some(1_000));
        assert_eq!(fake.0.lock().unwrap().installed.len(), 1);
        // Restart to update only opens the app again
        assert_eq!(u.restart(), Ok(Restart::Relaunch));
        assert_eq!(fake.0.lock().unwrap().installed.len(), 1);
        // at quit there's nothing more to install
        u.at_quit();
        assert_eq!(fake.0.lock().unwrap().installed.len(), 1);
    }

    #[test]
    fn a_failed_check_is_logged_and_tried_again() {
        let fake = Fake::default();
        fake.0.lock().unwrap().checks = vec![Err("offline".into()), Ok(Some("0.4.13".into()))];
        let (u, _, logged) = updates(&fake);
        block(u.check(1_000));
        assert_eq!(u.view().checked_at, None);
        assert_eq!(u.view().ready, None);
        assert!(logged.lock().unwrap()[1].contains("offline"));
        block(u.check(2_000));
        assert_eq!(u.view().ready.as_deref(), Some("0.4.13"));
        assert_eq!(u.view().checked_at, Some(2_000));
    }

    #[test]
    fn a_failed_download_or_install_is_tried_again_at_the_next_check() {
        let fake = Fake::default();
        {
            let mut s = fake.0.lock().unwrap();
            s.checks = vec![
                Ok(Some("0.4.13".into())),
                Ok(Some("0.4.13".into())),
                Ok(Some("0.4.13".into())),
            ];
            s.downloads = vec![Err("signature".into())];
            s.installs = vec![Err("disk full".into())];
        }
        let (u, _, logged) = updates(&fake);
        block(u.check(1_000));
        assert_eq!(u.view().ready, None);
        block(u.check(2_000));
        assert_eq!(u.view().ready, None);
        block(u.check(3_000));
        assert_eq!(u.view().ready.as_deref(), Some("0.4.13"));
        let logged = logged.lock().unwrap();
        assert!(
            logged
                .iter()
                .any(|m| m.contains("download failed") && m.contains("signature"))
        );
        assert!(
            logged
                .iter()
                .any(|m| m.contains("install failed") && m.contains("disk full"))
        );
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.13".into(), false)]
        );
    }

    #[test]
    fn windows_downloads_then_installs_at_quit() {
        let fake = Fake::default();
        {
            let mut s = fake.0.lock().unwrap();
            s.checks = vec![Ok(Some("0.4.13".into()))];
            s.when = Some(When::AtQuit);
        }
        let (u, _, _) = updates(&fake);
        block(u.check(1_000));
        // downloaded and waiting, not installed: the installer needs the app closed
        assert_eq!(u.view().ready.as_deref(), Some("0.4.13"));
        assert!(fake.0.lock().unwrap().installed.is_empty());
        u.at_quit();
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.13".into(), false)]
        );
    }

    #[test]
    fn windows_restart_to_update_installs_and_opens_again() {
        let fake = Fake::default();
        {
            let mut s = fake.0.lock().unwrap();
            s.checks = vec![Ok(Some("0.4.13".into()))];
            s.when = Some(When::AtQuit);
            s.installs = vec![Err("cancelled".into())];
        }
        let (u, _, _) = updates(&fake);
        block(u.check(1_000));
        // a failed install keeps the update for another try
        assert_eq!(u.restart(), Err("cancelled".into()));
        assert_eq!(u.restart(), Ok(Restart::Relaunch));
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.13".into(), true)]
        );
        u.at_quit();
        assert_eq!(fake.0.lock().unwrap().installed.len(), 1);
    }

    #[test]
    fn a_folder_that_needs_a_password_waits_for_the_click() {
        let fake = Fake::default();
        {
            let mut s = fake.0.lock().unwrap();
            s.checks = vec![Ok(Some("0.4.13".into()))];
            s.when = Some(When::OnRestart);
        }
        let (u, _, _) = updates(&fake);
        block(u.check(1_000));
        assert_eq!(u.view().ready.as_deref(), Some("0.4.13"));
        // never at quit, which would bring up the password with nobody asking
        u.at_quit();
        assert!(fake.0.lock().unwrap().installed.is_empty());
        assert_eq!(u.restart(), Ok(Restart::Relaunch));
        assert_eq!(
            fake.0.lock().unwrap().installed,
            vec![("0.4.13".into(), false)]
        );
    }

    #[test]
    fn restart_with_nothing_waiting_does_nothing() {
        let fake = Fake::default();
        let (u, _, _) = updates(&fake);
        assert_eq!(u.restart(), Ok(Restart::Nothing));
    }
}
