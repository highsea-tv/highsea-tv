// SPDX-License-Identifier: AGPL-3.0-only
// How the page reaches the server (ADR 0058). The page is the app's own, not the server's, so
// everything goes through the Rust side, which adds this device's token from the keychain: the
// page never holds it.
//
// - API calls: the `api` command, answered whole; a token in a sign-in's answer is kept in the
//   keychain and taken out of what the page gets.
// - The event stream: `stream_open` sends the body to the page through a channel as it arrives
//   (https://v2.tauri.app/develop/calling-frontend/#channels).
// - Anything the page loads by URL (posters, trickplay, subtitles, the streams): the `server`
//   scheme, `server://localhost/<path>` (`http://server.localhost/<path>` on Windows), forwarded
//   as GET with the token. A scheme's answer is one buffer (Builder::register_asynchronous_uri_scheme_protocol),
//   so an open-ended byte range is answered a part at a time, which media players ask for anyway
//   (RFC 9110 § 14.4: the answer's Content-Range says which part it is).
use std::collections::HashMap;
use std::sync::Mutex;

use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use tauri::http::{Request, Response, StatusCode};
use tauri::ipc::Channel;

use crate::servers::Servers;

/// The most one answer through the scheme carries.
pub const CHUNK: u64 = 8 * 1024 * 1024;

/// How long an API call may take, its answer's body included (HT-180). reqwest's client has no
/// timeout unless one is set, and "the timeout is applied from when the request starts connecting
/// until the response body has finished" (https://docs.rs/reqwest/0.13.5/reqwest/struct.RequestBuilder.html#method.timeout):
/// a server that took the connection and never answered held the call, and the page's first
/// screen behind it, for as long as the socket stayed open.
pub const API_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(30);

#[derive(Deserialize)]
pub struct ApiRequest {
    pub method: String,
    /// The path and query, from `/api/`.
    pub path: String,
    #[serde(default)]
    pub headers: Vec<(String, String)>,
    pub body: Option<String>,
}

#[derive(Serialize)]
pub struct ApiResponse {
    /// 0 when the server couldn't be reached.
    pub status: u16,
    pub headers: Vec<(String, String)>,
    pub body: String,
}

/// Only these go to the server from the page; the token is the Rust side's to add.
fn forwarded(name: &str) -> bool {
    matches!(
        name.to_ascii_lowercase().as_str(),
        "accept" | "content-type" | "last-event-id" | "accept-language" | "if-none-match"
    )
}

/// Paths the page may ask for: the API and the streams, never another host.
fn allowed(path: &str) -> bool {
    (path.starts_with("/api/") || path.starts_with("/stream/")) && !path.contains("..")
}

/// Never sent: the page may connect again and send it (tauri.tsx's `connectionTo`).
fn unreachable() -> ApiResponse {
    ApiResponse {
        status: 0,
        headers: vec![],
        body: String::new(),
    }
}

/**
 * Sent, and no answer in time, or the connection dropped after it went: the server may have acted
 * on it (a sign-in code it has taken works once), so it isn't sent again. The SDK reads the code
 * as the server being unreachable (packages/native's `unreachable`).
 */
fn no_answer() -> ApiResponse {
    ApiResponse {
        status: 504,
        headers: vec![("content-type".into(), "application/json".into())],
        body: r#"{"error":{"code":"unavailable","message":"The server didn’t answer in time."}}"#
            .into(),
    }
}

/// What a failed send answers: only a connection never made is safe to send again
/// (https://docs.rs/reqwest/0.13.5/reqwest/struct.Error.html#method.is_connect).
fn failed(connect: bool) -> ApiResponse {
    if connect { unreachable() } else { no_answer() }
}

/// A sign-in's answer carries the device token once: kept, and taken out of the page's copy.
pub fn keep_token(body: &str) -> (Option<String>, String) {
    let Ok(mut json) = serde_json::from_str::<serde_json::Value>(body) else {
        return (None, body.to_owned());
    };
    let token = json
        .as_object_mut()
        .and_then(|o| o.remove("token"))
        .and_then(|t| t.as_str().map(str::to_owned));
    match token {
        Some(t) => (Some(t), json.to_string()),
        None => (None, body.to_owned()),
    }
}

pub async fn api(servers: &Servers, req: ApiRequest) -> ApiResponse {
    api_within(servers, req, API_TIMEOUT).await
}

async fn api_within(
    servers: &Servers,
    req: ApiRequest,
    within: std::time::Duration,
) -> ApiResponse {
    let Some(current) = servers.current() else {
        return unreachable();
    };
    if !allowed(&req.path) {
        return ApiResponse {
            status: 400,
            headers: vec![],
            body: String::new(),
        };
    }
    let method = reqwest::Method::from_bytes(req.method.as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut r = servers
        .http
        .request(method, format!("{}{}", current.base, req.path));
    for (k, v) in req.headers.iter().filter(|(k, _)| forwarded(k)) {
        r = r.header(k, v);
    }
    if let Some(token) = servers.tokens.get(&current.id) {
        r = r.bearer_auth(token);
    }
    if let Some(body) = req.body {
        r = r.body(body);
    }
    let res = match r.timeout(within).send().await {
        Ok(res) => res,
        Err(e) => return failed(e.is_connect()),
    };
    let status = res.status().as_u16();
    let headers = res
        .headers()
        .iter()
        .filter(|(k, _)| k.as_str() != "set-cookie")
        .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.to_string(), v.to_owned())))
        .collect();
    let body = res.text().await.unwrap_or_default();
    let body = if req.path.starts_with("/api/v1/auth/") && (200..300).contains(&status) {
        let (token, rest) = keep_token(&body);
        if let Some(t) = token
            && servers.tokens.set(&current.id, &t).is_err()
        {
            // without the keychain the app can't stay signed in; the page says so
            return ApiResponse {
                status: 500,
                headers: vec![],
                body: r#"{"code":"keychain","message":"keychain"}"#.into(),
            };
        }
        rest
    } else {
        body
    };
    // signing out ends the token on the server; it's no use kept here
    if req.path == "/api/v1/auth/sign-out" && (200..300).contains(&status) {
        servers.tokens.delete(&current.id);
    }
    if status == 401
        && servers.tokens.get(&current.id).is_some()
        && !req.path.starts_with("/api/v1/auth/")
    {
        // the server ended this device's token (signed out from elsewhere)
        servers.tokens.delete(&current.id);
    }
    ApiResponse {
        status,
        headers,
        body,
    }
}

/// A streamed answer's head; the body follows on the channel, then an empty message at its end.
#[derive(Serialize)]
pub struct StreamHead {
    pub status: u16,
    pub headers: Vec<(String, String)>,
}

#[derive(Default)]
pub struct Streams(pub Mutex<HashMap<u32, tauri::async_runtime::JoinHandle<()>>>);

pub async fn stream_open(
    servers: &Servers,
    streams: &Streams,
    id: u32,
    req: ApiRequest,
    on_chunk: Channel<Vec<u8>>,
) -> StreamHead {
    let Some(current) = servers.current() else {
        return StreamHead {
            status: 0,
            headers: vec![],
        };
    };
    if !allowed(&req.path) {
        return StreamHead {
            status: 400,
            headers: vec![],
        };
    }
    let mut r = servers.http.get(format!("{}{}", current.base, req.path));
    for (k, v) in req.headers.iter().filter(|(k, _)| forwarded(k)) {
        r = r.header(k, v);
    }
    if let Some(token) = servers.tokens.get(&current.id) {
        r = r.bearer_auth(token);
    }
    let Ok(res) = r.send().await else {
        return StreamHead {
            status: 0,
            headers: vec![],
        };
    };
    let head = StreamHead {
        status: res.status().as_u16(),
        headers: res
            .headers()
            .iter()
            .filter_map(|(k, v)| v.to_str().ok().map(|v| (k.to_string(), v.to_owned())))
            .collect(),
    };
    let task = tauri::async_runtime::spawn(async move {
        let mut body = res.bytes_stream();
        while let Some(Ok(bytes)) = body.next().await {
            if bytes.is_empty() {
                continue;
            }
            if on_chunk.send(bytes.to_vec()).is_err() {
                return;
            }
        }
        let _ = on_chunk.send(Vec::new());
    });
    streams.0.lock().unwrap().insert(id, task);
    head
}

pub fn stream_close(streams: &Streams, id: u32) {
    if let Some(task) = streams.0.lock().unwrap().remove(&id) {
        task.abort();
    }
}

/// An open-ended or oversized range, narrowed to at most CHUNK bytes from its start.
pub fn narrow_range(range: Option<&str>) -> Option<String> {
    let r = range?.trim();
    let spec = r.strip_prefix("bytes=")?;
    // several ranges at once aren't narrowed: media players don't ask for them
    if spec.contains(',') {
        return Some(r.to_owned());
    }
    let (start, end) = spec.split_once('-')?;
    let Ok(start) = start.parse::<u64>() else {
        return Some(r.to_owned());
    };
    let last = start + CHUNK - 1;
    let end = match end.parse::<u64>() {
        Ok(e) if e <= last => e,
        _ => last,
    };
    Some(format!("bytes={start}-{end}"))
}

/// Headers passed back to the page from a media answer. Content-Length isn't one: the scheme's
/// answer says its own body's length (wry's url_scheme_handler sets it from the body, and a copied
/// one would replace it), except for HEAD, whose body is empty by definition (RFC 9110 § 9.3.2).
const MEDIA_HEADERS: [&str; 6] = [
    "content-type",
    "content-range",
    "accept-ranges",
    "cache-control",
    "etag",
    "last-modified",
];

fn empty(status: StatusCode) -> Response<Vec<u8>> {
    Response::builder()
        .status(status)
        .header("access-control-allow-origin", "*")
        .body(Vec::new())
        .unwrap()
}

/// The `server` scheme: `/api/…` and `/stream/…` from the current server, with the token.
pub async fn media(servers: &Servers, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let Some(current) = servers.current() else {
        return empty(StatusCode::BAD_GATEWAY);
    };
    let uri = request.uri();
    let path = uri.path_and_query().map(|p| p.as_str()).unwrap_or("/");
    if !allowed(path) {
        return empty(StatusCode::NOT_FOUND);
    }
    let head = request.method() == tauri::http::Method::HEAD;
    let mut r = servers.http.request(
        if head {
            reqwest::Method::HEAD
        } else {
            reqwest::Method::GET
        },
        format!("{}{path}", current.base),
    );
    if let Some(range) = narrow_range(request.headers().get("range").and_then(|v| v.to_str().ok()))
    {
        r = r.header("range", range);
    }
    if let Some(v) = request
        .headers()
        .get("if-none-match")
        .and_then(|v| v.to_str().ok())
    {
        r = r.header("if-none-match", v);
    }
    if let Some(token) = servers.tokens.get(&current.id) {
        r = r.bearer_auth(token);
    }
    let Ok(res) = r.send().await else {
        return empty(StatusCode::BAD_GATEWAY);
    };
    let status = res.status().as_u16();
    let headers = res.headers().clone();
    // a whole file asked for without a range is still answered a part at a time
    let body = if head {
        Some(Vec::new())
    } else {
        res.bytes().await.ok().map(|b| b.to_vec())
    };
    answer(status, &headers, body, head)
}

/// The page's answer from the server's: its status and media headers with the body read whole.
/// A body that couldn't be read whole is no answer at all (502), never the server's headers over
/// an empty or short body: a 206 whose Content-Range promises bytes it doesn't carry.
fn answer(
    status: u16,
    headers: &tauri::http::HeaderMap,
    body: Option<Vec<u8>>,
    head: bool,
) -> Response<Vec<u8>> {
    let Some(body) = body else {
        return empty(StatusCode::BAD_GATEWAY);
    };
    let mut out = Response::builder()
        .status(status)
        .header("access-control-allow-origin", "*")
        .header(
            "access-control-expose-headers",
            "content-range, content-length, accept-ranges",
        );
    let names = MEDIA_HEADERS
        .iter()
        .copied()
        .chain(head.then_some("content-length"));
    for name in names {
        if let Some(v) = headers.get(name).and_then(|v| v.to_str().ok()) {
            out = out.header(name, v);
        }
    }
    if !head {
        out = out.header("content-length", body.len());
    }
    out.body(body)
        .unwrap_or_else(|_| empty(StatusCode::BAD_GATEWAY))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn narrows_open_ranges() {
        assert_eq!(
            narrow_range(Some("bytes=0-")).unwrap(),
            format!("bytes=0-{}", CHUNK - 1)
        );
        assert_eq!(narrow_range(Some("bytes=0-1")).unwrap(), "bytes=0-1");
        assert_eq!(
            narrow_range(Some("bytes=100-999999999")).unwrap(),
            format!("bytes=100-{}", 100 + CHUNK - 1)
        );
        assert_eq!(narrow_range(Some("bytes=-500")).unwrap(), "bytes=-500");
        assert_eq!(narrow_range(None), None);
    }

    fn server_headers(range: &str, length: Option<&str>) -> tauri::http::HeaderMap {
        let mut h = tauri::http::HeaderMap::new();
        h.insert("content-type", "audio/flac".parse().unwrap());
        h.insert("content-range", range.parse().unwrap());
        if let Some(length) = length {
            h.insert("content-length", length.parse().unwrap());
        }
        h.insert("set-cookie", "a=b".parse().unwrap());
        h
    }

    #[test]
    fn a_body_that_couldnt_be_read_is_no_answer() {
        let r = answer(
            206,
            &server_headers("bytes 0-9/100", Some("10")),
            None,
            false,
        );
        assert_eq!(r.status(), 502);
        assert!(r.body().is_empty());
        assert!(r.headers().get("content-range").is_none());
        assert!(r.headers().get("content-length").is_none());
    }

    #[test]
    fn the_length_is_the_bodys_own() {
        // once, whether the server sent one or streamed it without
        for length in [Some("3"), None] {
            let r = answer(
                206,
                &server_headers("bytes 0-2/100", length),
                Some(vec![1, 2, 3]),
                false,
            );
            assert_eq!(r.status(), 206);
            assert_eq!(r.headers().get_all("content-length").iter().count(), 1);
            assert_eq!(r.headers()["content-length"], "3");
            assert_eq!(r.headers()["content-range"], "bytes 0-2/100");
            assert_eq!(r.headers()["content-type"], "audio/flac");
            assert!(r.headers().get("set-cookie").is_none());
            assert_eq!(r.body(), &vec![1, 2, 3]);
        }
        // HEAD has no body, and keeps the length the server gave
        let h = answer(
            200,
            &server_headers("bytes 0-99/100", Some("100")),
            Some(Vec::new()),
            true,
        );
        assert_eq!(h.headers()["content-length"], "100");
        assert_eq!(h.headers().get_all("content-length").iter().count(), 1);
    }

    /// A server that takes the connection and never answers, as the NAS's starved one did: the call
    /// ends in time, as one not to send again.
    #[tokio::test]
    async fn a_server_that_never_answers_doesnt_hold_the_call() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = listener.local_addr().unwrap();
        let held = tokio::spawn(async move {
            let mut open = Vec::new();
            loop {
                let (socket, _) = listener.accept().await.unwrap();
                open.push(socket);
            }
        });
        let dir = tempfile::tempdir().unwrap();
        let servers = Servers::new(
            dir.path().join("servers.json"),
            std::sync::Arc::new(crate::keychain::Memory::default()),
        );
        servers.set_current(Some(crate::servers::Current {
            id: "srv_a".into(),
            name: "Harbor".into(),
            base: format!("http://{at}"),
            kind: "local".into(),
        }));
        let request = ApiRequest {
            method: "POST".into(),
            path: "/api/v1/auth/two-factor".into(),
            headers: vec![],
            body: Some("{}".into()),
        };
        let started = std::time::Instant::now();
        let res = api_within(&servers, request, std::time::Duration::from_millis(300)).await;
        assert_eq!(res.status, 504);
        assert!(started.elapsed() < std::time::Duration::from_secs(3));
        held.abort();
    }

    /// A call that went and wasn't answered isn't sent again: a code the server took works once.
    #[test]
    fn only_a_call_never_sent_may_be_sent_again() {
        assert_eq!(failed(true).status, 0);
        let late = failed(false);
        assert_eq!(late.status, 504);
        let body: serde_json::Value = serde_json::from_str(&late.body).unwrap();
        assert_eq!(body["error"]["code"], "unavailable");
    }

    #[test]
    fn keeps_a_sign_ins_token_from_the_page() {
        let (t, rest) = keep_token(r#"{"status":"signed-in","token":"abc","session":{"id":"s"}}"#);
        assert_eq!(t.as_deref(), Some("abc"));
        assert!(!rest.contains("abc"));
        assert!(rest.contains("\"session\""));
        let (none, same) = keep_token(r#"{"status":"two-factor","challenge":"c"}"#);
        assert_eq!(none, None);
        assert!(same.contains("challenge"));
    }

    #[test]
    fn only_the_api_and_streams_go_through() {
        assert!(allowed("/api/v1/items"));
        assert!(allowed("/stream/files/t"));
        assert!(!allowed("/admin"));
        assert!(!allowed("/api/../admin"));
        assert!(!forwarded("Authorization"));
        assert!(!forwarded("cookie"));
        assert!(forwarded("Content-Type"));
    }
}
