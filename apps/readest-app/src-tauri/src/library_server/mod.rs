//! "Use this device as the server": the app commands around [`core`].
//! See selfhosted/design/SYNC_SETUP.md.

mod core;

use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime};
use tokio::sync::Mutex;

static SERVER: Mutex<Option<core::Handle>> = Mutex::const_new(None);

#[derive(Serialize)]
pub struct Address {
    ip: String,
    /// "vpn" (Tailscale) or "lan".
    kind: &'static str,
}

#[derive(Serialize)]
pub struct Status {
    running: bool,
    port: Option<u16>,
    /// Where other devices might reach this one.
    addresses: Vec<Address>,
}

// Mobile-data and virtual machine interfaces: no other device of the user's is
// on the far side of them.
const SKIP_INTERFACES: [&str; 8] = [
    "rmnet", "ccmni", "wwan", "pdp", "docker", "veth", "br-", "virbr",
];

fn addresses() -> Vec<Address> {
    let mut found: Vec<Address> = if_addrs::get_if_addrs()
        .unwrap_or_default()
        .into_iter()
        .filter(|i| !SKIP_INTERFACES.iter().any(|p| i.name.starts_with(p)))
        .filter_map(|i| {
            let ip = i.ip();
            let kind = match core::network_of(ip) {
                core::Network::Vpn => "vpn",
                core::Network::Lan => "lan",
                _ => return None,
            };
            // The server listens on IPv4; link-local addresses are no use.
            match ip {
                std::net::IpAddr::V4(v4) if !v4.is_link_local() => Some(Address {
                    ip: v4.to_string(),
                    kind,
                }),
                _ => None,
            }
        })
        .collect();
    // The VPN address works from anywhere, so it goes first.
    found.sort_by_key(|a| a.kind != "vpn");
    found
}

fn status_of(handle: Option<&core::Handle>) -> Status {
    Status {
        running: handle.is_some(),
        port: handle.map(|h| h.addr.port()),
        addresses: addresses(),
    }
}

/// A new pairing password: 104 random bits from the system generator.
#[tauri::command]
pub fn library_server_new_password() -> String {
    const ALPHABET: &[u8; 32] = b"abcdefghijkmnpqrstuvwxyz23456789";
    let uuid = uuid::Uuid::new_v4();
    // Bytes 6 and 8 of a v4 UUID carry fixed version bits.
    let bytes = uuid.as_bytes();
    let random = bytes[..6].iter().chain(&bytes[9..]);
    let (mut bits, mut count, mut password) = (0u32, 0u32, String::new());
    for byte in random {
        bits = (bits << 8) | u32::from(*byte);
        count += 8;
        while count >= 5 {
            count -= 5;
            password.push(char::from(ALPHABET[((bits >> count) & 31) as usize]));
        }
    }
    password
}

#[tauri::command]
pub async fn library_server_start<R: Runtime>(
    app: AppHandle<R>,
    password: String,
    port: u16,
    allow_lan: bool,
) -> Result<Status, String> {
    if cfg!(target_os = "ios") {
        return Err("This device cannot host a library".into());
    }
    if password.len() < 16 {
        return Err("The password is too short".into());
    }
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut server = SERVER.lock().await;
    // Restarting also closes open connections, so an old password stops working.
    if let Some(old) = server.take() {
        old.stop();
        // Give the old listener a moment to release the port.
        tokio::time::sleep(std::time::Duration::from_millis(100)).await;
    }
    let handle = core::start(
        core::Config {
            root: data.join("hosted-library"),
            staging: data.join("hosted-library.partial"),
            password,
            allow_lan,
        },
        port,
    )
    .await
    .map_err(|e| match e.kind() {
        std::io::ErrorKind::AddrInUse => format!("Port {port} is already in use"),
        _ => e.to_string(),
    })?;
    let status = status_of(Some(&handle));
    *server = Some(handle);
    Ok(status)
}

#[tauri::command]
pub async fn library_server_stop() -> Status {
    if let Some(handle) = SERVER.lock().await.take() {
        handle.stop();
    }
    status_of(None)
}

#[tauri::command]
pub async fn library_server_status() -> Status {
    status_of(SERVER.lock().await.as_ref())
}
