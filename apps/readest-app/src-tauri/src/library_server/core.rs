// The "this device is the server" half of sync: a small WebDAV server that
// the app's own WebDAV client (and only that) needs. See
// selfhosted/design/SYNC_SETUP.md.
//
// Kept free of Tauri so it can be built and tested on its own.
//
// What the client relies on, and this must keep doing:
// - A book folder's first file that is not `config.json` or `cover.png` is the
//   book, so unfinished uploads are staged outside the served folder.
// - `download_file` switches to parallel ranges when it sees `Accept-Ranges`,
//   so it is never sent and `Range` is ignored.
// - An unchanged ETag on `library.json` makes a run skip reading it, so every
//   write changes the ETag, even a same-size one within one clock tick.
// - 401 and 403 abort a whole sync run, so 403 is never used and 401 only means
//   a wrong password.

use bytes::Bytes;
use futures_util::StreamExt;
use http_body_util::combinators::BoxBody;
use http_body_util::{BodyExt, Empty, Full, StreamBody};
use hyper::body::{Body, Frame, Incoming};
use hyper::header::{
    AUTHORIZATION, CONTENT_LENGTH, CONTENT_TYPE, ETAG, HOST, IF_MATCH, LAST_MODIFIED,
};
use hyper::server::conn::http1;
use hyper::service::service_fn;
use hyper::{Method, Request, Response, StatusCode};
use hyper_util::rt::{TokioIo, TokioTimer};
use std::collections::HashMap;
use std::convert::Infallible;
use std::io;
use std::net::{IpAddr, Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio::sync::{watch, Mutex as AsyncMutex, Semaphore};

type ServerBody = BoxBody<Bytes, io::Error>;

pub const USERNAME: &str = "bookcubby";
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024 * 1024;
const MAX_CONNECTIONS: usize = 64;
// One other device may not take them all, with or without a password.
const MAX_CONNECTIONS_PER_PEER: usize = 16;
const HEADER_TIMEOUT: Duration = Duration::from_secs(20);
// A sleeping or vanished peer must not hold an upload open for ever.
const BODY_IDLE_TIMEOUT: Duration = Duration::from_secs(60);
// After this many wrong passwords in a row an address is turned away for a while.
const MAX_WRONG_PASSWORDS: u32 = 10;
const LOCKOUT: Duration = Duration::from_secs(60);

/// Wrong passwords per peer address: how many in a row, and when the last was.
#[derive(Default)]
struct Guesses(HashMap<IpAddr, (u32, Instant)>);

impl Guesses {
    fn locked(&self, peer: IpAddr, now: Instant) -> bool {
        self.0.get(&peer).is_some_and(|(count, last)| {
            *count >= MAX_WRONG_PASSWORDS && now.duration_since(*last) < LOCKOUT
        })
    }

    fn wrong(&mut self, peer: IpAddr, now: Instant) {
        self.0
            .retain(|_, (_, last)| now.duration_since(*last) < LOCKOUT);
        let entry = self.0.entry(peer).or_insert((0, now));
        *entry = (entry.0.saturating_add(1), now);
    }

    fn right(&mut self, peer: IpAddr) {
        self.0.remove(&peer);
    }
}

/// Connections open per peer address. A `Seat` is given back when dropped.
#[derive(Default)]
struct Seats(Mutex<HashMap<IpAddr, usize>>);

struct Seat(Arc<Seats>, IpAddr);

impl Seats {
    /// `None` when this peer already has its share. The app's own requests
    /// arrive over loopback and are not limited.
    fn take(self: &Arc<Self>, peer: IpAddr) -> Option<Seat> {
        let mut open = self.0.lock().unwrap_or_else(|e| e.into_inner());
        let count = open.entry(peer).or_insert(0);
        if *count >= MAX_CONNECTIONS_PER_PEER && network_of(peer) != Network::Loopback {
            return None;
        }
        *count += 1;
        Some(Seat(self.clone(), peer))
    }
}

impl Drop for Seat {
    fn drop(&mut self) {
        let mut open = self.0 .0.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(count) = open.get_mut(&self.1) {
            *count -= 1;
            if *count == 0 {
                open.remove(&self.1);
            }
        }
    }
}

pub struct Config {
    /// The served folder. Created if missing.
    pub root: PathBuf,
    /// Where unfinished uploads are staged: same volume, outside `root`.
    pub staging: PathBuf,
    pub password: String,
    /// Also serve ordinary private networks, not just this device and a VPN.
    pub allow_lan: bool,
}

struct Shared {
    config: Config,
    /// Writes per path since this server started; part of each ETag.
    generations: Mutex<HashMap<PathBuf, u64>>,
    started: u64,
    next_upload: AtomicU64,
    /// Held while a finished upload is checked against `If-Match` and moved into
    /// place, so two writers of one file cannot both pass the check.
    commit: AsyncMutex<()>,
    guesses: Mutex<Guesses>,
}

/// A running server. Dropping it stops it.
pub struct Handle {
    pub addr: SocketAddr,
    stop: watch::Sender<bool>,
}

impl Handle {
    pub fn stop(&self) {
        let _ = self.stop.send(true);
    }
}

impl Drop for Handle {
    fn drop(&mut self) {
        self.stop();
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Network {
    Loopback,
    /// 100.64.0.0/10, which Tailscale uses (and some mobile carriers).
    Vpn,
    Lan,
    Public,
}

pub fn network_of(ip: IpAddr) -> Network {
    match ip {
        IpAddr::V4(v4) => network_of_v4(v4),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => network_of_v4(v4),
            None if v6.is_loopback() => Network::Loopback,
            // Tailscale's own IPv6 range.
            None if v6.segments()[..3] == [0xfd7a, 0x115c, 0xa1e0] => Network::Vpn,
            None => Network::Public,
        },
    }
}

fn network_of_v4(ip: Ipv4Addr) -> Network {
    let [a, b, ..] = ip.octets();
    if ip.is_loopback() {
        Network::Loopback
    } else if a == 100 && (64..128).contains(&b) {
        Network::Vpn
    } else if ip.is_private() || ip.is_link_local() {
        Network::Lan
    } else {
        Network::Public
    }
}

/// Whether to serve a connection. Both ends count: the address it arrived on
/// says which of this device's networks it came through.
pub fn allows(local: IpAddr, peer: IpAddr, allow_lan: bool) -> bool {
    match (network_of(local), network_of(peer)) {
        (Network::Loopback, Network::Loopback) => true,
        (Network::Vpn, Network::Vpn) => true,
        (Network::Lan, Network::Lan) => allow_lan,
        _ => false,
    }
}

/// Mobile-data and virtual-machine interfaces. Carriers use the same address
/// ranges as home networks and VPNs, so the address alone cannot tell.
pub fn is_unusable_interface(name: &str) -> bool {
    const PREFIXES: [&str; 13] = [
        "rmnet", "ccmni", "ccinet", "seth", "v4-", "wwan", "pdp", "docker", "veth", "br-", "virbr",
        // Windows names its mobile-data links like this.
        "Cellular", "Mobile",
    ];
    PREFIXES.iter().any(|p| name.starts_with(p))
}

/// Whether a connection that arrived on `interface` may be served. A VPN
/// address must sit on a tunnel; Windows names interfaces freely, so there only
/// the known unusable ones are refused.
pub fn interface_allows(interface: &str, network: Network, windows: bool) -> bool {
    const TUNNELS: [&str; 4] = ["tailscale", "utun", "tun", "wg"];
    !is_unusable_interface(interface)
        && (windows || network != Network::Vpn || TUNNELS.iter().any(|p| interface.starts_with(p)))
}

fn arrived_somewhere_usable(local: IpAddr) -> bool {
    let network = network_of(local);
    if network == Network::Loopback {
        return true;
    }
    // Unknown means refused.
    if_addrs::get_if_addrs().is_ok_and(|interfaces| {
        interfaces
            .iter()
            .any(|i| i.ip() == local && interface_allows(&i.name, network, cfg!(windows)))
    })
}

pub async fn start(config: Config, port: u16) -> io::Result<Handle> {
    // The port first: if another instance holds it, its uploads in progress
    // must not be cleared away below.
    let listener = TcpListener::bind((Ipv4Addr::UNSPECIFIED, port)).await?;
    let addr = listener.local_addr()?;
    std::fs::create_dir_all(&config.root)?;
    // Anything left from an upload that was cut off.
    let _ = std::fs::remove_dir_all(&config.staging);
    std::fs::create_dir_all(&config.staging)?;

    let shared = Arc::new(Shared {
        config,
        generations: Mutex::new(HashMap::new()),
        started: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0),
        next_upload: AtomicU64::new(0),
        commit: AsyncMutex::new(()),
        guesses: Mutex::new(Guesses::default()),
    });
    let (stop, stopped) = watch::channel(false);
    let slots = Arc::new(Semaphore::new(MAX_CONNECTIONS));
    let seats = Arc::new(Seats::default());

    tokio::spawn(async move {
        let mut stopping = stopped.clone();
        loop {
            // Excess connections wait in the backlog rather than being refused.
            let slot = tokio::select! {
                slot = slots.clone().acquire_owned() => slot,
                _ = stopping.changed() => break,
            };
            let accepted = tokio::select! {
                accepted = listener.accept() => accepted,
                _ = stopping.changed() => break,
            };
            let (stream, peer) = match accepted {
                Ok(pair) => pair,
                Err(_) => {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                    continue;
                }
            };
            let permitted = stream.local_addr().is_ok_and(|local| {
                allows(local.ip(), peer.ip(), shared.config.allow_lan)
                    && arrived_somewhere_usable(local.ip())
            });
            if !permitted {
                continue;
            }
            let Some(seat) = seats.take(peer.ip()) else {
                continue;
            };
            let shared = shared.clone();
            let mut stopping = stopped.clone();
            tokio::spawn(async move {
                let _slot = slot;
                let _seat = seat;
                let service = service_fn(move |request| {
                    let shared = shared.clone();
                    async move { Ok::<_, Infallible>(handle(&shared, peer.ip(), request).await) }
                });
                let connection = http1::Builder::new()
                    .timer(TokioTimer::new())
                    .header_read_timeout(HEADER_TIMEOUT)
                    .serve_connection(TokioIo::new(stream), service);
                // Stopping the server also cuts open connections, so a revoked
                // password cannot keep working on one.
                tokio::select! {
                    _ = connection => {}
                    _ = stopping.changed() => {}
                }
            });
        }
    });

    Ok(Handle { addr, stop })
}

fn empty() -> ServerBody {
    Empty::new().map_err(|never| match never {}).boxed()
}

fn full(bytes: impl Into<Bytes>) -> ServerBody {
    Full::new(bytes.into())
        .map_err(|never| match never {})
        .boxed()
}

fn status(code: StatusCode) -> Response<ServerBody> {
    let mut response = Response::new(empty());
    *response.status_mut() = code;
    response
}

fn io_status(error: &io::Error) -> StatusCode {
    match error.kind() {
        io::ErrorKind::NotFound => StatusCode::NOT_FOUND,
        io::ErrorKind::StorageFull => StatusCode::INSUFFICIENT_STORAGE,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

fn same_secret(a: &[u8], b: &[u8]) -> bool {
    // Length is not secret: the password has a fixed, public format.
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |d, (x, y)| d | (x ^ y)) == 0
}

fn authorized(request: &Request<Incoming>, password: &str) -> bool {
    use base64::Engine as _;
    let expected = format!(
        "Basic {}",
        base64::engine::general_purpose::STANDARD.encode(format!("{USERNAME}:{password}"))
    );
    request
        .headers()
        .get(AUTHORIZATION)
        .is_some_and(|value| same_secret(value.as_bytes(), expected.as_bytes()))
}

/// Guards against DNS rebinding: a web page can point its own host name at this
/// device, but cannot make the browser send one of these.
pub fn host_allowed(host: &str) -> bool {
    let name = if let Some(rest) = host.strip_prefix('[') {
        rest.split(']').next().unwrap_or("")
    } else {
        host.split(':').next().unwrap_or("")
    };
    let name = name.trim_end_matches('.').to_ascii_lowercase();
    name == "localhost"
        || name.parse::<IpAddr>().is_ok()
        || name.ends_with(".local")
        || name.ends_with(".ts.net")
}

/// Turn a request path into segments below the root, or `None` if any of it
/// could name something else on disk.
pub fn path_segments(raw: &str) -> Option<Vec<String>> {
    let trimmed = raw.strip_prefix('/')?;
    let trimmed = trimmed.strip_suffix('/').unwrap_or(trimmed);
    if trimmed.is_empty() {
        return Some(Vec::new());
    }
    trimmed
        .split('/')
        .map(|encoded| {
            let segment = percent_encoding::percent_decode_str(encoded)
                .decode_utf8()
                .ok()?
                .into_owned();
            valid_segment(&segment, cfg!(windows)).then_some(segment)
        })
        .collect()
}

pub fn valid_segment(segment: &str, windows: bool) -> bool {
    if segment.is_empty() || segment.len() > 255 || segment == "." || segment == ".." {
        return false;
    }
    if segment.chars().any(|c| {
        c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
    }) {
        return false;
    }
    !windows || valid_windows_name(segment)
}

// Windows drops trailing dots and spaces, and opens a device for its name alone
// or with one extension. Elsewhere these are ordinary names, and book titles
// such as "Con. Air" produce them.
fn valid_windows_name(segment: &str) -> bool {
    if segment.ends_with('.') || segment.ends_with(' ') {
        return false;
    }
    if segment.matches('.').count() > 1 {
        return true;
    }
    let stem = segment.split('.').next().unwrap_or("").to_ascii_uppercase();
    let numbered_device = stem.len() == 4
        && (stem.starts_with("COM") || stem.starts_with("LPT"))
        && stem.ends_with(|c: char| c.is_ascii_digit());
    !numbered_device && !matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
}

/// The file system path for `segments`, refusing to pass through a symlink.
fn resolve(root: &Path, segments: &[String]) -> Option<PathBuf> {
    let mut path = root.to_path_buf();
    for segment in segments {
        path.push(segment);
        if std::fs::symlink_metadata(&path).is_ok_and(|m| m.file_type().is_symlink()) {
            return None;
        }
    }
    Some(path)
}

/// A refusal that also ends the connection, so that someone without the
/// password cannot keep one open by asking again and again.
fn refuse(code: StatusCode) -> Response<ServerBody> {
    let mut response = status(code);
    response.headers_mut().insert(
        hyper::header::CONNECTION,
        hyper::header::HeaderValue::from_static("close"),
    );
    response
}

async fn handle(shared: &Shared, peer: IpAddr, request: Request<Incoming>) -> Response<ServerBody> {
    let host_ok = request
        .headers()
        .get(HOST)
        .and_then(|h| h.to_str().ok())
        .is_some_and(host_allowed);
    if !host_ok {
        return refuse(StatusCode::BAD_REQUEST);
    }
    // No `WWW-Authenticate`: it would only make a browser prompt for, and then
    // remember, the password.
    {
        let mut guesses = shared.guesses.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        // Checked first, so that a right guess made while locked out tells nothing.
        if guesses.locked(peer, now) {
            return refuse(StatusCode::TOO_MANY_REQUESTS);
        }
        if !authorized(&request, &shared.config.password) {
            if request.headers().contains_key(AUTHORIZATION) {
                guesses.wrong(peer, now);
            }
            return refuse(StatusCode::UNAUTHORIZED);
        }
        guesses.right(peer);
    }
    let Some(segments) = path_segments(request.uri().path()) else {
        return status(StatusCode::BAD_REQUEST);
    };
    let Some(path) = resolve(&shared.config.root, &segments) else {
        return status(StatusCode::BAD_REQUEST);
    };

    let method = request.method().clone();
    match method.as_str() {
        "OPTIONS" => {
            let mut response = status(StatusCode::OK);
            response
                .headers_mut()
                .insert("DAV", hyper::header::HeaderValue::from_static("1"));
            response
        }
        "GET" | "HEAD" => read(shared, &path, method == Method::HEAD).await,
        "PUT" => put(shared, &path, &segments, request).await,
        "MKCOL" => make_collection(&path, &segments).await,
        "DELETE" => delete(&path, &segments).await,
        "PROPFIND" => {
            let depth = request
                .headers()
                .get("Depth")
                .and_then(|d| d.to_str().ok())
                .map(str::to_owned);
            match depth.as_deref() {
                Some("0") => propfind(&path, &segments, false).await,
                Some("1") => propfind(&path, &segments, true).await,
                _ => status(StatusCode::BAD_REQUEST),
            }
        }
        _ => status(StatusCode::METHOD_NOT_ALLOWED),
    }
}

/// Whether an `If-Match` header allows replacing the file whose current ETag is
/// `current` (`None` when there is no file). `*` means "any existing file".
pub fn if_match_allows(header: &str, current: Option<&str>) -> bool {
    let Some(current) = current else {
        return false;
    };
    header
        .split(',')
        .map(str::trim)
        .any(|wanted| wanted == "*" || wanted == current)
}

fn etag(shared: &Shared, path: &Path, metadata: &std::fs::Metadata) -> String {
    let generation = shared
        .generations
        .lock()
        .map(|g| g.get(path).copied().unwrap_or(0))
        .unwrap_or(0);
    let modified = metadata
        .modified()
        .ok()
        .and_then(|m| m.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    format!(
        "\"{:x}-{generation:x}-{:x}-{modified:x}\"",
        shared.started,
        metadata.len()
    )
}

async fn read(shared: &Shared, path: &Path, head: bool) -> Response<ServerBody> {
    let file = match tokio::fs::File::open(path).await {
        Ok(file) => file,
        Err(error) => return status(io_status(&error)),
    };
    let metadata = match file.metadata().await {
        Ok(metadata) if metadata.is_file() => metadata,
        Ok(_) if head => return status(StatusCode::OK),
        Ok(_) => return status(StatusCode::METHOD_NOT_ALLOWED),
        Err(error) => return status(io_status(&error)),
    };
    let length = metadata.len();
    let body = if head {
        empty()
    } else {
        let chunks = futures_util::stream::unfold(Some((file, length)), |state| async {
            let (mut file, remaining) = state?;
            if remaining == 0 {
                return None;
            }
            let mut buffer = vec![0u8; remaining.min(64 * 1024) as usize];
            match file.read(&mut buffer).await {
                Ok(0) => Some((Err(io::ErrorKind::UnexpectedEof.into()), None)),
                Ok(read) => {
                    buffer.truncate(read);
                    Some((
                        Ok(Bytes::from(buffer)),
                        Some((file, remaining - read as u64)),
                    ))
                }
                Err(error) => Some((Err(error), None)),
            }
        })
        .map(|chunk: io::Result<Bytes>| chunk.map(Frame::data));
        BodyExt::boxed(StreamBody::new(SyncStream(Mutex::new(Box::pin(chunks)))))
    };
    let mut response = Response::new(body);
    let headers = response.headers_mut();
    headers.insert(CONTENT_LENGTH, length.into());
    headers.insert(
        CONTENT_TYPE,
        hyper::header::HeaderValue::from_static("application/octet-stream"),
    );
    if let Ok(value) = etag(shared, path, &metadata).parse() {
        headers.insert(ETAG, value);
    }
    if let Ok(modified) = metadata.modified() {
        if let Ok(value) = http_date(modified).parse() {
            headers.insert(LAST_MODIFIED, value);
        }
    }
    response
}

/// `BoxBody` needs `Sync`, which a stream holding a future is not by itself.
struct SyncStream<S>(Mutex<std::pin::Pin<Box<S>>>);

impl<S: futures_util::Stream> futures_util::Stream for SyncStream<S> {
    type Item = S::Item;
    fn poll_next(
        self: std::pin::Pin<&mut Self>,
        context: &mut std::task::Context<'_>,
    ) -> std::task::Poll<Option<S::Item>> {
        match self.0.lock() {
            Ok(mut stream) => stream.as_mut().poll_next(context),
            Err(_) => std::task::Poll::Ready(None),
        }
    }
}

async fn put(
    shared: &Shared,
    path: &Path,
    segments: &[String],
    request: Request<Incoming>,
) -> Response<ServerBody> {
    if segments.is_empty() {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    if request.body().size_hint().lower() > MAX_FILE_BYTES {
        return status(StatusCode::PAYLOAD_TOO_LARGE);
    }
    if !path.parent().is_some_and(Path::is_dir) {
        return status(StatusCode::CONFLICT);
    }
    if path.is_dir() {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    let if_match = request
        .headers()
        .get(IF_MATCH)
        .and_then(|v| v.to_str().ok())
        .map(str::to_owned);
    let upload = shared.config.staging.join(format!(
        "upload-{}",
        shared.next_upload.fetch_add(1, Ordering::Relaxed)
    ));
    let code = match receive(&upload, request.into_body()).await {
        Ok(()) => {
            let _commit = shared.commit.lock().await;
            if let Some(wanted) = &if_match {
                let current = std::fs::metadata(path).ok().map(|m| etag(shared, path, &m));
                if !if_match_allows(wanted, current.as_deref()) {
                    let _ = tokio::fs::remove_file(&upload).await;
                    return status(StatusCode::PRECONDITION_FAILED);
                }
            }
            let existed = path.exists();
            match tokio::fs::rename(&upload, path).await {
                Ok(()) => {
                    if let Ok(mut generations) = shared.generations.lock() {
                        *generations.entry(path.to_path_buf()).or_insert(0) += 1;
                    }
                    if existed {
                        StatusCode::NO_CONTENT
                    } else {
                        StatusCode::CREATED
                    }
                }
                // The folder was removed while the upload was arriving.
                Err(error) if error.kind() == io::ErrorKind::NotFound => StatusCode::CONFLICT,
                Err(error) => io_status(&error),
            }
        }
        Err(code) => code,
    };
    // Already gone after a successful rename.
    let _ = tokio::fs::remove_file(&upload).await;
    status(code)
}

async fn receive(upload: &Path, mut body: Incoming) -> Result<(), StatusCode> {
    let mut file = tokio::fs::File::create(upload)
        .await
        .map_err(|e| io_status(&e))?;
    let mut received = 0u64;
    loop {
        let frame = tokio::time::timeout(BODY_IDLE_TIMEOUT, body.frame())
            .await
            .map_err(|_| StatusCode::REQUEST_TIMEOUT)?;
        let Some(frame) = frame else { break };
        // A body shorter than announced, or cut off, ends up here.
        let frame = frame.map_err(|_| StatusCode::BAD_REQUEST)?;
        if let Ok(data) = frame.into_data() {
            received += data.len() as u64;
            if received > MAX_FILE_BYTES {
                return Err(StatusCode::PAYLOAD_TOO_LARGE);
            }
            file.write_all(&data).await.map_err(|e| io_status(&e))?;
        }
    }
    file.flush().await.map_err(|e| io_status(&e))?;
    file.sync_all().await.map_err(|e| io_status(&e))
}

async fn make_collection(path: &Path, segments: &[String]) -> Response<ServerBody> {
    if segments.is_empty() || path.exists() {
        return status(StatusCode::METHOD_NOT_ALLOWED);
    }
    match tokio::fs::create_dir(path).await {
        Ok(()) => status(StatusCode::CREATED),
        Err(error) if error.kind() == io::ErrorKind::AlreadyExists => {
            status(StatusCode::METHOD_NOT_ALLOWED)
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => status(StatusCode::CONFLICT),
        Err(error) => status(io_status(&error)),
    }
}

async fn delete(path: &Path, segments: &[String]) -> Response<ServerBody> {
    if segments.is_empty() {
        return status(StatusCode::BAD_REQUEST);
    }
    let result = match tokio::fs::metadata(path).await {
        Ok(metadata) if metadata.is_dir() => tokio::fs::remove_dir_all(path).await,
        Ok(_) => tokio::fs::remove_file(path).await,
        Err(error) => Err(error),
    };
    match result {
        Ok(()) => status(StatusCode::NO_CONTENT),
        Err(error) => status(io_status(&error)),
    }
}

async fn propfind(path: &Path, segments: &[String], children: bool) -> Response<ServerBody> {
    let metadata = match tokio::fs::metadata(path).await {
        Ok(metadata) => metadata,
        Err(error) => return status(io_status(&error)),
    };
    let mut xml = String::from(
        "<?xml version=\"1.0\" encoding=\"utf-8\"?>\n<D:multistatus xmlns:D=\"DAV:\">\n",
    );
    // The folder asked about comes first.
    xml.push_str(&entry_xml(segments, &metadata));
    if children && metadata.is_dir() {
        let mut entries = match tokio::fs::read_dir(path).await {
            Ok(entries) => entries,
            Err(error) => return status(io_status(&error)),
        };
        loop {
            let entry = match entries.next_entry().await {
                Ok(Some(entry)) => entry,
                Ok(None) => break,
                // A partial listing would look like missing books.
                Err(error) => return status(io_status(&error)),
            };
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            if !valid_segment(&name, cfg!(windows))
                || matches!(name.as_str(), ".DS_Store" | "Thumbs.db")
            {
                continue;
            }
            let Ok(child) = entry.metadata().await else {
                continue;
            };
            if child.file_type().is_symlink() {
                continue;
            }
            let mut child_segments = segments.to_vec();
            child_segments.push(name);
            xml.push_str(&entry_xml(&child_segments, &child));
        }
    }
    xml.push_str("</D:multistatus>\n");
    let mut response = Response::new(full(xml));
    *response.status_mut() = StatusCode::MULTI_STATUS;
    response.headers_mut().insert(
        CONTENT_TYPE,
        hyper::header::HeaderValue::from_static("application/xml; charset=utf-8"),
    );
    response
}

const HREF_SAFE: &percent_encoding::AsciiSet = &percent_encoding::NON_ALPHANUMERIC
    .remove(b'-')
    .remove(b'_')
    .remove(b'.')
    .remove(b'~');

// The client reads this with simple patterns: percent-encoded hrefs (so no XML
// escaping is ever needed), paired tags, and no CDATA.
fn entry_xml(segments: &[String], metadata: &std::fs::Metadata) -> String {
    let mut href = String::new();
    for segment in segments {
        href.push('/');
        href.extend(percent_encoding::utf8_percent_encode(segment, HREF_SAFE));
    }
    if metadata.is_dir() {
        href.push('/');
    }
    let properties = if metadata.is_dir() {
        "<D:resourcetype><D:collection/></D:resourcetype>".to_string()
    } else {
        format!(
            "<D:resourcetype></D:resourcetype><D:getcontentlength>{}</D:getcontentlength>",
            metadata.len()
        )
    };
    let modified = metadata.modified().map(http_date).unwrap_or_default();
    format!(
        "<D:response><D:href>{href}</D:href><D:propstat><D:prop>{properties}\
         <D:getlastmodified>{modified}</D:getlastmodified></D:prop>\
         <D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>\n"
    )
}

/// RFC 7231 date, e.g. `Thu, 01 Jan 1970 00:00:00 GMT`.
pub fn http_date(time: SystemTime) -> String {
    const DAYS: [&str; 7] = ["Thu", "Fri", "Sat", "Sun", "Mon", "Tue", "Wed"];
    const MONTHS: [&str; 12] = [
        "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
    ];
    let seconds = time
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let days = seconds / 86_400;
    // Civil-from-days (Howard Hinnant's algorithm), for dates since 1970.
    let z = days + 719_468;
    let era = z / 146_097;
    let day_of_era = z % 146_097;
    let year_of_era =
        (day_of_era - day_of_era / 1460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let shifted_month = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * shifted_month + 2) / 5 + 1;
    let month = if shifted_month < 10 {
        shifted_month + 3
    } else {
        shifted_month - 9
    };
    let year = year_of_era + era * 400 + u64::from(month <= 2);
    format!(
        "{}, {day:02} {} {year} {:02}:{:02}:{:02} GMT",
        DAYS[(days % 7) as usize],
        MONTHS[(month - 1) as usize],
        seconds / 3600 % 24,
        seconds / 60 % 60,
        seconds % 60,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ip(text: &str) -> IpAddr {
        text.parse().unwrap()
    }

    #[test]
    fn serves_only_the_networks_it_was_told_to() {
        let vpn = (ip("100.64.0.2"), ip("100.64.0.3"));
        let lan = (ip("192.168.1.5"), ip("192.168.1.9"));
        assert!(allows(ip("127.0.0.1"), ip("127.0.0.1"), false));
        assert!(allows(vpn.0, vpn.1, false));
        assert!(!allows(lan.0, lan.1, false));
        assert!(allows(lan.0, lan.1, true));
        // A public caller, or one reaching the VPN address from elsewhere.
        assert!(!allows(ip("192.168.1.5"), ip("203.0.113.7"), true));
        assert!(!allows(vpn.0, lan.1, true));
        assert!(!allows(ip("203.0.113.7"), ip("198.51.100.2"), true));
        assert_eq!(network_of(ip("::ffff:8.8.8.8")), Network::Public);
        assert_eq!(network_of(ip("fd7a:115c:a1e0::1")), Network::Vpn);
        assert_eq!(network_of(ip("fd00::1")), Network::Public);
        assert_eq!(network_of(ip("100.128.0.1")), Network::Public);
    }

    #[test]
    fn locks_out_an_address_that_keeps_guessing() {
        let (mut guesses, start) = (Guesses::default(), Instant::now());
        let (bad, other) = (ip("192.168.1.9"), ip("192.168.1.10"));
        for _ in 1..MAX_WRONG_PASSWORDS {
            guesses.wrong(bad, start);
        }
        assert!(!guesses.locked(bad, start));
        guesses.wrong(bad, start);
        assert!(guesses.locked(bad, start));
        assert!(!guesses.locked(other, start));
        assert!(!guesses.locked(bad, start + LOCKOUT));
        // An old run of mistakes is forgotten, and so is one ended by success.
        guesses.wrong(bad, start + LOCKOUT);
        assert!(!guesses.locked(bad, start + LOCKOUT));
        guesses.right(bad);
        assert!(guesses.0.is_empty());
    }

    #[test]
    fn refuses_foreign_host_names() {
        for ok in [
            "127.0.0.1:47321",
            "[::1]:47321",
            "localhost",
            "laptop.local:47321",
            "laptop.tail1234.ts.net:47321",
        ] {
            assert!(host_allowed(ok), "{ok}");
        }
        for bad in [
            "evil.example",
            "127.0.0.1.evil.example",
            "ts.net.evil.com",
            "",
        ] {
            assert!(!host_allowed(bad), "{bad}");
        }
    }

    #[test]
    fn refuses_paths_that_could_leave_the_root() {
        assert_eq!(path_segments("/"), Some(vec![]));
        assert_eq!(
            path_segments("/Readest/books/ab/A%20Book.epub"),
            Some(vec![
                "Readest".into(),
                "books".into(),
                "ab".into(),
                "A Book.epub".into()
            ])
        );
        for bad in [
            "relative",
            "/..",
            "/a/../b",
            "/a/%2e%2e/b",
            "/a/%2E%2E%2Fb",
            "/a%2Fb",
            "/a%5Cb",
            "/a%00",
            "//a",
            "/C%3A",
        ] {
            assert_eq!(path_segments(bad), None, "{bad}");
        }
        // Decoded once only: this is a file literally named "%2e%2e".
        assert_eq!(path_segments("/%252e%252e"), Some(vec!["%2e%2e".into()]));
    }

    #[test]
    fn windows_device_names_matter_only_on_windows() {
        for device in ["NUL", "com1.txt", "Con.epub", "trailing.", "trailing "] {
            assert!(!valid_segment(device, true), "{device}");
            assert!(valid_segment(device, false), "{device}");
        }
        for title in ["Con. Air.epub", "Aux. Notes.pdf", "Console.epub"] {
            assert!(valid_segment(title, true), "{title}");
            assert!(valid_segment(title, false), "{title}");
        }
    }

    #[test]
    fn mobile_data_never_counts_as_a_vpn_or_a_home_network() {
        for name in ["rmnet_data0", "ccmni1", "wwan0", "pdp_ip0", "docker0"] {
            assert!(!interface_allows(name, Network::Vpn, false), "{name}");
            assert!(!interface_allows(name, Network::Lan, false), "{name}");
        }
        for name in ["tailscale0", "tun0", "utun4", "wg0"] {
            assert!(interface_allows(name, Network::Vpn, false), "{name}");
        }
        // A carrier-range address on an ordinary link is not a VPN.
        assert!(!interface_allows("eth0", Network::Vpn, false));
        assert!(interface_allows("wlan0", Network::Lan, false));
        assert!(interface_allows("Tailscale", Network::Vpn, true));
    }

    #[test]
    fn if_match_only_replaces_the_version_that_was_read() {
        assert!(if_match_allows("\"a\"", Some("\"a\"")));
        assert!(if_match_allows("\"x\", \"a\"", Some("\"a\"")));
        assert!(if_match_allows("*", Some("\"a\"")));
        assert!(!if_match_allows("\"b\"", Some("\"a\"")));
        // A file that was there when read but is gone now, and `*` with no file.
        assert!(!if_match_allows("\"a\"", None));
        assert!(!if_match_allows("*", None));
    }

    #[test]
    fn formats_http_dates() {
        let at = |s| http_date(UNIX_EPOCH + Duration::from_secs(s));
        assert_eq!(at(0), "Thu, 01 Jan 1970 00:00:00 GMT");
        assert_eq!(at(951_827_696), "Tue, 29 Feb 2000 12:34:56 GMT");
        assert_eq!(at(1_796_083_200), "Tue, 01 Dec 2026 00:00:00 GMT");
    }
}
