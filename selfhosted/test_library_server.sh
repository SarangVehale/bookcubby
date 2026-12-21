#!/usr/bin/env bash
# Build the built-in library server on its own, run its unit tests, then run the
# app's real WebDAV client and sync engine against it. Needs cargo and pnpm.
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
server=
trap '[ -n "$server" ] && kill "$server" 2>/dev/null; rm -rf "$work"' EXIT
mkdir -p "$work/crate/src" "$work/data"
cat >"$work/crate/Cargo.toml" <<TOML
[package]
name = "library-server-test"
version = "0.0.0"
edition = "2021"
[dependencies]
base64 = "0.22"
bytes = "1"
futures-util = "0.3"
http-body-util = "0.1"
hyper = { version = "1", features = ["http1", "server"] }
hyper-util = { version = "0.1", features = ["tokio"] }
if-addrs = "0.15"
percent-encoding = "2"
tokio = { version = "1", features = ["fs", "net", "sync", "time", "macros", "rt-multi-thread", "io-util", "signal"] }
[workspace]
TOML
cat >"$work/crate/src/main.rs" <<RUST
#[path = "$root/apps/readest-app/src-tauri/src/library_server/core.rs"]
mod core;
#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let dir = std::path::PathBuf::from(args.next().expect("folder"));
    let password = args.next().expect("password");
    let handle = core::start(
        core::Config {
            root: dir.join("hosted-library"),
            staging: dir.join("hosted-library.partial"),
            password,
            allow_lan: args.next().as_deref() == Some("lan"),
        },
        0,
    )
    .await
    .expect("start");
    println!("PORT {}", handle.addr.port());
    tokio::signal::ctrl_c().await.ok();
}
RUST
export CARGO_TARGET_DIR=${CARGO_TARGET_DIR:-$work/target}
(cd "$work/crate" && cargo test -q && cargo build -q)
password=test-$RANDOM$RANDOM
"$CARGO_TARGET_DIR/debug/library-server-test" "$work/data" "$password" >"$work/port" &
server=$!
for _ in $(seq 50); do grep -q PORT "$work/port" && break; sleep 0.1; done
port=$(awk '/PORT/ {print $2}' "$work/port")
cd "$root/apps/readest-app"
LIBRARY_SERVER_URL=http://127.0.0.1:$port LIBRARY_SERVER_PASSWORD=$password \
  pnpm test src/__tests__/services/sync/file/library-server.live.test.ts

# Attack it, once as hosting starts by default and once with Wi-Fi allowed.
python3 -I "$root/selfhosted/pentest_library_server.py" "$port" "$password" "$work/data" no-lan
kill "$server"; wait "$server" 2>/dev/null || true
"$CARGO_TARGET_DIR/debug/library-server-test" "$work/data" "$password" lan >"$work/port" &
server=$!
for _ in $(seq 50); do grep -q PORT "$work/port" && break; sleep 0.1; done
port=$(awk '/PORT/ {print $2}' "$work/port")
python3 -I "$root/selfhosted/pentest_library_server.py" "$port" "$password" "$work/data" lan
kill -0 "$server" || { echo "the server died"; exit 1; }
