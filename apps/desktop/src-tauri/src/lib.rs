// SPDX-License-Identifier: AGPL-3.0-only
// highsea's desktop app (ADR 0058): the client's desktop export (apps/client, ADR 0061) in a Tauri
// 2 window, with what only an app can do on the Rust side. The page calls these commands through
// apps/client's `src/desktop/tauri.ts`.
mod crashes;
mod discovery;
#[cfg(any(target_os = "macos", all(test, unix)))]
mod handover;
mod keychain;
mod oidc;
mod proxy;
mod servers;
mod updates;

use std::sync::{Arc, Mutex};
use std::time::Duration;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::proxy::{ApiRequest, ApiResponse, StreamHead, Streams};
use crate::servers::{Current, KnownServer, ServerView, Servers};

/// How long C1 looks on the network each time.
const LOOK_FOR: Duration = Duration::from_secs(4);

/// The app's tokens, each server's read from the keychain once a run (keychain.rs).
type Tokens = Arc<keychain::Remembered<keychain::Keychain>>;

/// A sign-in through the browser waiting to come back: the server and its PKCE verifier.
#[derive(Default)]
struct Pending(Mutex<Option<(String, String)>>);

/// Seconds since 1970: enough for "last used", which the page words.
fn now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// This computer's name as its owner set it: "Ines's MacBook Pro", not "Ines-MBP.local".
fn computer_name() -> String {
    #[cfg(target_os = "macos")]
    if let Ok(out) = std::process::Command::new("scutil")
        .args(["--get", "ComputerName"])
        .output()
    {
        let name = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        if !name.is_empty() {
            return name;
        }
    }
    let host = tauri_plugin_os::hostname();
    host.trim_end_matches(".local").to_owned()
}

/// What the app signs in as (DeviceInput in the API).
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    name: String,
    client: &'static str,
    app_version: String,
}

fn device(app: &AppHandle) -> Device {
    Device {
        name: computer_name().chars().take(100).collect(),
        client: "desktop",
        app_version: app.package_info().version.to_string(),
    }
}

// Commands that read the keychain, the disk or run a program are `#[tauri::command(async)]`, which
// "runs the command on the async runtime instead of blocking the main thread"
// (https://docs.rs/tauri/2.12.4/tauri/attr.command.html#async): a plain `fn` command runs on the
// main thread, the window's. The page's first call, `servers_list`, read the keychain there
// (5.4 s for a first read in HT-180's timing), and the window drew nothing while it waited.
#[tauri::command(async)]
fn app_device(app: AppHandle) -> Device {
    device(&app)
}

#[tauri::command(async)]
fn servers_list(servers: State<'_, Servers>) -> Vec<ServerView> {
    servers.list()
}

#[tauri::command]
fn server_current(servers: State<'_, Servers>) -> Option<Current> {
    servers.current()
}

/// A typed address: its server's public info, remembered, and connected to.
#[tauri::command]
async fn server_add(servers: State<'_, Servers>, address: String) -> Result<KnownServer, String> {
    let base = servers::normalize(&address)?;
    let info = servers.info_at(&base).await?;
    let server = servers.remember(&info, &base, now());
    servers.connect(&server.id).await.ok_or("unreachable")?;
    Ok(server)
}

/// A server's public info at an address, without remembering it: Choose a server asks it of each
/// server found nearby and each address typed, before anything is kept (one-client-platform-c.md).
#[tauri::command]
async fn server_info(
    servers: State<'_, Servers>,
    address: String,
) -> Result<serde_json::Value, String> {
    let base = servers::normalize(&address)?;
    servers.info_at(&base).await
}

#[tauri::command]
async fn server_use(servers: State<'_, Servers>, id: String) -> Result<Current, String> {
    servers
        .connect(&id)
        .await
        .ok_or_else(|| "unreachable".into())
}

#[tauri::command]
fn server_leave(servers: State<'_, Servers>) {
    servers.set_current(None);
}

/// Servers found nearby, each with its public info: one answering where a known server was takes
/// its address, and a known server left with none is forgotten (servers.rs's `seen`). Answers the
/// ids forgotten.
#[tauri::command(async)]
fn servers_seen(servers: State<'_, Servers>, found: Vec<servers::Seen>) -> Vec<String> {
    servers.seen(&found)
}

#[tauri::command(async)]
fn server_forget(servers: State<'_, Servers>, id: String) {
    servers.forget(&id);
}

#[tauri::command]
async fn api(servers: State<'_, Servers>, request: ApiRequest) -> Result<ApiResponse, ()> {
    Ok(proxy::api(&servers, request).await)
}

#[tauri::command]
async fn stream_open(
    servers: State<'_, Servers>,
    streams: State<'_, Streams>,
    id: u32,
    request: ApiRequest,
    on_chunk: Channel<Vec<u8>>,
) -> Result<StreamHead, ()> {
    Ok(proxy::stream_open(&servers, &streams, id, request, on_chunk).await)
}

#[tauri::command]
fn stream_close(streams: State<'_, Streams>, id: u32) {
    proxy::stream_close(&streams, id);
}

#[tauri::command]
async fn discover(on_found: Channel<discovery::Found>) -> Result<(), ()> {
    discovery::discover(LOOK_FOR, on_found).await;
    Ok(())
}

/// Opens the server's single sign-on in the system browser (oidc.rs).
#[tauri::command]
fn oidc_start(
    app: AppHandle,
    servers: State<'_, Servers>,
    pending: State<'_, Pending>,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let current = servers.current().ok_or("unreachable")?;
    let (verifier, challenge) = oidc::pkce();
    *pending.0.lock().unwrap() = Some((current.id.clone(), verifier));
    let url = format!(
        "{}{}?app=desktop&challenge={challenge}",
        current.base,
        oidc::START
    );
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| e.to_string())
}

/// What the page hears when a browser sign-in comes back.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "status")]
enum OidcDone {
    SignedIn,
    Failed { reason: String },
}

async fn oidc_finish(app: AppHandle, back: oidc::Back) {
    let done = match back {
        oidc::Back::Error(reason) => OidcDone::Failed { reason },
        oidc::Back::Code(code) => exchange(&app, code).await,
    };
    let _ = app.emit("highsea://oidc", done);
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_focus();
    }
}

async fn exchange(app: &AppHandle, code: String) -> OidcDone {
    let servers = app.state::<Servers>();
    let failed = |reason: &str| OidcDone::Failed {
        reason: reason.into(),
    };
    let Some((server, verifier)) = app.state::<Pending>().0.lock().unwrap().take() else {
        return failed("not-started");
    };
    let Some(current) = servers.current().filter(|c| c.id == server) else {
        return failed("unreachable");
    };
    let body = serde_json::json!({ "code": code, "verifier": verifier, "device": device(app) });
    let res = servers
        .http
        .post(format!("{}{}", current.base, oidc::EXCHANGE))
        .json(&body)
        .send()
        .await;
    let Ok(res) = res else {
        return failed("unreachable");
    };
    if !res.status().is_success() {
        return failed("invalid");
    }
    let text = res.text().await.unwrap_or_default();
    match proxy::keep_token(&text).0 {
        Some(token) if servers.tokens.set(&current.id, &token).is_ok() => OidcDone::SignedIn,
        Some(_) => failed("keychain"),
        None => failed("invalid"),
    }
}

/// The app's update as it stands (updates.rs): the page draws it, and hears `highsea://update`.
#[tauri::command]
fn update_state(updates: State<'_, updates::AppUpdates>) -> updates::View {
    updates.view()
}

/// Asks the feed: the page's first check once it's drawn, and Check for updates (`asked`), whose
/// failure is shown. It only finds; nothing is downloaded (updates.rs).
#[tauri::command]
async fn update_check(updates: State<'_, updates::AppUpdates>, asked: bool) -> Result<(), ()> {
    updates.check(updates::now_ms(), asked).await;
    Ok(())
}

/// Update now, and Try again after a failed download or install: downloads, telling how far on
/// `highsea://update`, then installs (on Windows keeps it for Restart to finish).
#[tauri::command]
async fn update_apply(updates: State<'_, updates::AppUpdates>) -> Result<(), ()> {
    updates.apply().await;
    Ok(())
}

/// Restart to finish: the update is in place (macOS, the AppImage), so the app opens again; on
/// Windows the installer runs and opens it again after. Only ever the person's click.
#[tauri::command]
fn update_restart(app: AppHandle, updates: State<'_, updates::AppUpdates>) -> Result<(), String> {
    match updates.restart()? {
        updates::Restart::Nothing => Ok(()),
        updates::Restart::Relaunch => {
            #[cfg(target_os = "macos")]
            leave_tokens(&app);
            app.restart()
        }
    }
}

/// Leaves the sign-ins for the version about to open, which macOS wouldn't let read this one's
/// keychain entries without asking (handover.rs). Failing only means that it asks.
#[cfg(target_os = "macos")]
fn leave_tokens(app: &AppHandle) {
    let left = app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())
        .and_then(|d| handover::leave(&d.join(handover::FILE), &app.state::<Tokens>().held()));
    if let Err(e) = left {
        updates::logger(app)(&format!("couldn't hand the sign-ins over: {e}"));
    }
}

/// Takes the sign-ins the version before left. They're known at once, before the page asks; saving
/// them to the keychain is off the window's thread, as every other keychain call is, and the file
/// goes once that's done.
#[cfg(target_os = "macos")]
fn take_tokens(app: &AppHandle, tokens: &Tokens, file: std::path::PathBuf) {
    let left = handover::find(&file);
    if left.is_empty() {
        handover::clear(&file);
        return;
    }
    tokens.take(&left);
    let (tokens, log) = (tokens.clone(), updates::logger(app));
    std::thread::spawn(move || {
        let failed = tokens.keep(&left);
        handover::clear(&file);
        log(&format!(
            "{} of {} sign-ins handed over by the last version",
            left.len() - failed.len(),
            left.len()
        ));
        for e in failed {
            log(&format!("couldn't keep a sign-in: {e}"));
        }
    });
}

/// This start's What's new, once: the notes of the version the app installed, on its first start.
#[tauri::command]
fn update_whats_new(updates: State<'_, updates::AppUpdates>) -> Option<updates::Notes> {
    updates.take_whats_new()
}

/// Settings › About's Show what's new after an update, kept in updates.json.
#[tauri::command]
fn update_set_whats_new(updates: State<'_, updates::AppUpdates>, on: bool) {
    updates.set_whats_new(on);
}

/// `highsea://` links: `oidc` finishes a browser sign-in; `connect?server=…` opens C1 with it.
fn open_links(app: &AppHandle, urls: Vec<String>) {
    for url in urls {
        if let Some(back) = oidc::read_back(&url) {
            let app = app.clone();
            tauri::async_runtime::spawn(oidc_finish(app, back));
        } else if let Ok(u) = reqwest::Url::parse(&url)
            && u.scheme() == "highsea"
            && u.host_str() == Some("connect")
            && let Some((_, server)) = u.query_pairs().find(|(k, _)| k == "server")
        {
            let _ = app.emit("highsea://connect", server.into_owned());
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // first, so a second launch only hands its links to this one (https://v2.tauri.app/plugin/single-instance/)
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_os::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("server", |ctx, request, responder| {
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move {
                let servers = app.state::<Servers>();
                let response = proxy::media(&servers, request).await;
                // Answered on the main thread, where WebKit stops a request the page has dropped
                // (webView:stopURLSchemeTask:). From a worker, the stop can land between wry's
                // check that the request is still wanted and its didFinish, which then raises
                // (Apple's WKURLSchemeTask didFinish docs); on the main thread the check and the
                // answer can't be split (wry issue #1822, HT-163). If the app is closing, there's
                // no page left to answer.
                let _ = app.run_on_main_thread(move || responder.respond(response));
            });
        })
        .setup(|app| {
            // a panic leaves a line in crashes.log, beside updates.log (crashes.rs)
            if let Ok(dir) = app.path().app_log_dir() {
                crashes::install(dir.join("crashes.log"));
            }
            let file = app.path().app_data_dir()?.join("servers.json");
            // the tokens under the app's identifier, as its data folder is (keychain.rs)
            // each server's token read from the keychain once a run (keychain.rs's Remembered)
            let tokens: Tokens = Arc::new(keychain::Remembered::new(keychain::Keychain::new(
                &app.config().identifier,
            )));
            #[cfg(target_os = "macos")]
            take_tokens(app.handle(), &tokens, file.with_file_name(handover::FILE));
            app.manage(tokens.clone());
            app.manage(Servers::new(file, tokens));
            app.manage(Streams::default());
            app.manage(Pending::default());
            // the update is checked here, and downloaded only at the person's Update now (updates.rs)
            updates::start(app.handle());

            use tauri_plugin_deep_link::DeepLinkExt;
            // Linux, and Windows in development, register the scheme when the app runs
            // (https://v2.tauri.app/plugin/deep-linking/#registering-desktop-deep-links-at-runtime)
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            app.deep_link().register_all()?;
            let handle = app.handle().clone();
            app.deep_link().on_open_url(move |event| {
                open_links(
                    &handle,
                    event.urls().iter().map(|u| u.to_string()).collect(),
                );
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_device,
            servers_list,
            servers_seen,
            server_current,
            server_add,
            server_info,
            server_use,
            server_leave,
            server_forget,
            api,
            stream_open,
            stream_close,
            discover,
            oidc_start,
            update_state,
            update_check,
            update_apply,
            update_restart,
            update_whats_new,
            update_set_whats_new,
        ])
        .build(tauri::generate_context!())
        .expect("highsea's window")
        .run(|app, event| {
            // Windows' update, chosen with Update now and downloaded, is installed as the app quits (updates.rs)
            if let tauri::RunEvent::Exit = event
                && let Some(updates) = app.try_state::<updates::AppUpdates>()
            {
                updates.at_quit();
            }
        });
}
