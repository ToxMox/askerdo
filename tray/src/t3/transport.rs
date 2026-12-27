//! The controller pins each HTTP connection and the WebSocket upgrade
//! to the original T3 process. The verified worker selects one projection
//! inside that channel. T3 enforces the issued read scope.
use crate::desktop::{Peer, worker_peer};
use crate::job;
use crate::system::{self, Moment, Owner};
use serde_json::{Value, json};
use std::io::{self, Read, Write};
use std::net::{Ipv4Addr, Shutdown, SocketAddr, TcpListener, TcpStream};
use std::process::Child;
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

const PROOF: &str = "askerdo-internal";
const DESCRIPTOR: &str = "/.well-known/t3/environment";
const SESSION: &str = "/api/auth/session";
const PROJECTION: &str = "/ws?orchestrationProtocol=2";
const MAX_HEAD: usize = 16_384;
const MAX_CONNECTIONS: usize = 12;
// reader.mjs takes up to 32 MB: every agent a long thread ever sent, each with its report.
const MAX_ANSWER: u64 = 33 * 1024 * 1024;
const HOLD: Duration = Duration::from_secs(5);
const MOVED: &str = "The local T3 server changed, so this connection ended. Open the original thread in T3 before connecting again.";

pub struct Secret(Vec<u8>);
impl Drop for Secret {
    fn drop(&mut self) {
        self.0.fill(0);
    }
}

pub fn split_grant(bytes: &[u8]) -> Result<(Secret, Vec<u8>), ()> {
    let mut grant: Value = serde_json::from_slice(bytes).map_err(|_| ())?;
    if grant["method"] != "bearer-access-token"
        || grant["scopes"] != json!(["orchestration:read"])
        || !grant["expiresAt"]
            .as_str()
            .is_some_and(|s| s.len() == 24 && s.is_ascii())
    {
        return Err(());
    }
    let Value::String(token) = grant["token"].take() else {
        return Err(());
    };
    let bearer = Secret(token.into_bytes());
    if !(1..=8192).contains(&bearer.0.len()) || !bearer.0.iter().all(u8::is_ascii_graphic) {
        return Err(());
    }
    // Only this process keeps the original secret. The worker still checks
    // scope, exact expiry, maximum duration and live T3 session permissions.
    let frame = serde_json::to_vec(&json!({
        "method": grant["method"], "scopes": grant["scopes"],
        "expiresAt": grant["expiresAt"], "token": PROOF,
    }))
    .map_err(|_| ())?;
    Ok((bearer, frame))
}

struct Request<'a> {
    path: &'static str,
    key: Option<&'a str>,
}

// Accept only the three requests made by reader.mjs. Construct fresh
// headers rather than forwarding arbitrary client bytes or credentials.
fn parse<'a>(raw: &'a [u8], local: SocketAddr) -> Result<Request<'a>, ()> {
    if raw.len() > MAX_HEAD || !raw.is_ascii() {
        return Err(());
    }
    let head = std::str::from_utf8(raw)
        .map_err(|_| ())?
        .strip_suffix("\r\n\r\n")
        .ok_or(())?;
    let mut lines = head.split("\r\n");
    let line = lines.next().ok_or(())?;
    let path = [DESCRIPTOR, SESSION, PROJECTION]
        .into_iter()
        .find(|p| line == format!("GET {p} HTTP/1.1"))
        .ok_or(())?;
    let mut host = None;
    let mut auth = None;
    let mut key = None;
    let mut version = None;
    let mut upgrade = None;
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(())?;
        if name.is_empty()
            || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || value.bytes().any(|b| b.is_ascii_control())
        {
            return Err(());
        }
        let slot = match name.to_ascii_lowercase().as_str() {
            "host" => &mut host,
            "authorization" => &mut auth,
            "sec-websocket-key" => &mut key,
            "sec-websocket-version" => &mut version,
            "upgrade" => &mut upgrade,
            "content-length" | "transfer-encoding" | "proxy-authorization" => return Err(()),
            _ => continue,
        };
        if slot.replace(value.trim()).is_some() {
            return Err(());
        }
    }
    if host != Some(local.to_string().as_str())
        || auth != (path != DESCRIPTOR).then_some("Bearer askerdo-internal")
    {
        return Err(());
    }
    if path == PROJECTION {
        let challenge = key.ok_or(())?;
        if version != Some("13")
            || !upgrade.is_some_and(|s| s.eq_ignore_ascii_case("websocket"))
            || challenge.len() != 24
            || !challenge.ends_with("==")
            || !challenge.as_bytes()[..22]
                .iter()
                .all(|b| b.is_ascii_alphanumeric() || b"+/".contains(b))
        {
            return Err(());
        }
    } else if key.is_some() || version.is_some() || upgrade.is_some() {
        return Err(());
    }
    Ok(Request { path, key })
}

fn header(request: &Request, target: SocketAddr, bearer: &Secret) -> Secret {
    let mut bytes = Secret(Vec::with_capacity(512 + bearer.0.len()));
    bytes.0.extend_from_slice(
        format!("GET {} HTTP/1.1\r\nHost: {target}\r\n", request.path).as_bytes(),
    );
    if request.path != DESCRIPTOR {
        bytes.0.extend_from_slice(b"Authorization: Bearer ");
        bytes.0.extend_from_slice(&bearer.0);
        bytes.0.extend_from_slice(b"\r\n");
    }
    if let Some(key) = request.key {
        bytes.0.extend_from_slice(format!("Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {key}\r\n\r\n").as_bytes());
    } else {
        bytes.0.extend_from_slice(b"Connection: close\r\n\r\n");
    }
    bytes
}

fn head(input: &mut TcpStream) -> Result<Vec<u8>, ()> {
    let mut bytes = Vec::new();
    let mut buffer = [0; 2048];
    let deadline = Instant::now() + Duration::from_secs(3);
    while bytes.len() < MAX_HEAD {
        let remaining = deadline.checked_duration_since(Instant::now()).ok_or(())?;
        if remaining.is_zero() {
            return Err(());
        }
        input.set_read_timeout(Some(remaining)).map_err(|_| ())?;
        let n = input.read(&mut buffer).map_err(|_| ())?;
        if n == 0 {
            break;
        }
        bytes.extend_from_slice(&buffer[..n]);
        if bytes.ends_with(b"\r\n\r\n") {
            return Ok(bytes);
        }
    }
    Err(())
}

fn limits(stream: &TcpStream) -> Result<(), ()> {
    let timeout = Some(Duration::from_secs(10));
    stream.set_nonblocking(false).map_err(|_| ())?;
    stream.set_read_timeout(timeout).map_err(|_| ())?;
    stream.set_write_timeout(timeout).map_err(|_| ())
}

struct Live {
    owner: Peer,
    process: Owner,
    worker_pid: u32,
    local: SocketAddr,
    secret: Secret,
    deadline: Moment,
    stopped: AtomicBool,
    refused: Mutex<Option<Instant>>,
}

// A refused connect under a different record is only a suspicion. The pairing
// ends when the record still differs after the hold, so resets never end it.
fn replaced(refused: &Mutex<Option<Instant>>, now: Instant, moved: impl Fn() -> bool) -> bool {
    let mut since = refused.lock().unwrap_or_else(|e| e.into_inner());
    if !since.is_some_and(|at| now.duration_since(at) >= HOLD) {
        return false;
    }
    *since = None;
    moved()
}

impl Live {
    fn running(&self) -> bool {
        !self.stopped.load(Ordering::Acquire) && !job::cancelled()
            && Moment::now() < self.deadline
            && self.process.child_alive()
    }

    fn serve(&self, mut child: TcpStream) -> Result<(), ()> {
        if !self.running() {
            return Err(());
        }
        limits(&child)?;
        worker_peer(&child, self.worker_pid)?;
        let raw = head(&mut child)?;
        let request = parse(&raw, self.local)?;
        limits(&child)?;
        let mut server = self.owner.connect().inspect_err(|_| {
            if self.owner.moved() {
                let mut since = self.refused.lock().unwrap_or_else(|e| e.into_inner());
                since.get_or_insert_with(Instant::now);
            }
        })?;
        limits(&server)?;
        let authenticated = header(&request, self.owner.address(), &self.secret);
        if !self.running() || !self.owner.alive() {
            return Err(());
        }
        server.write_all(&authenticated.0).map_err(|_| ())?;
        drop(authenticated);
        if request.key.is_none() {
            io::copy(&mut server.take(96 * 1024), &mut child).map_err(|_| ())?;
        } else {
            // Limit the bidirectional exchange. The trusted child selects
            // the projection method, fields and thread in reader.mjs.
            let mut upstream = server.try_clone().map_err(|_| ())?;
            let downstream = child.try_clone().map_err(|_| ())?;
            thread::scope(|s| {
                s.spawn(move || {
                    let _ = io::copy(&mut downstream.take(64 * 1024), &mut upstream);
                    let _ = upstream.shutdown(Shutdown::Both);
                });
                let _ = io::copy(&mut server.take(MAX_ANSWER), &mut child);
                let _ = child.shutdown(Shutdown::Both);
            });
        }
        Ok(())
    }
}

fn transient(kind: io::ErrorKind) -> bool {
    matches!(
        kind,
        io::ErrorKind::Interrupted
            | io::ErrorKind::ConnectionReset
            | io::ErrorKind::ConnectionAborted
            | io::ErrorKind::WouldBlock
    )
}

pub struct Channel {
    listener: TcpListener,
    local: SocketAddr,
    peer: Peer,
}

pub struct Lifetime(Arc<Live>);
impl Drop for Lifetime {
    fn drop(&mut self) {
        self.0.stopped.store(true, Ordering::Release);
    }
}

impl Channel {
    pub fn bind(peer: Peer) -> Result<Self, ()> {
        peer.check()?;
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).map_err(|_| ())?;
        listener.set_nonblocking(true).map_err(|_| ())?;
        let local = listener.local_addr().map_err(|_| ())?;
        Ok(Self {
            listener,
            local,
            peer,
        })
    }

    pub fn origin(&self) -> String {
        format!("http://{}", self.local)
    }

    pub fn arm(
        self,
        child: &Child,
        grant: &[u8],
        deadline: Moment,
    ) -> Result<(Lifetime, Vec<u8>), ()> {
        let (secret, frame) = split_grant(grant)?;
        let process = Owner::of_child(child)?;
        self.peer.check()?;
        let live = Arc::new(Live {
            owner: self.peer,
            worker_pid: child.id(),
            local: self.local,
            process,
            secret,
            deadline,
            stopped: AtomicBool::new(false),
            refused: Mutex::new(None),
        });
        if !live.running() {
            return Err(());
        }
        let guard = Lifetime(live.clone());
        thread::Builder::new()
            .spawn(move || {
                while live.running() {
                    if !live.owner.alive() {
                        job::connection_lost();
                        break;
                    }
                    if replaced(&live.refused, Instant::now(), || live.owner.moved()) {
                        job::say(MOVED);
                        job::connection_lost();
                        break;
                    }
                    let accepted = system::readable(&self.listener).and_then(|ready| {
                        if ready {
                            self.listener.accept().map(Some)
                        } else {
                            Ok(None)
                        }
                    });
                    match accepted {
                        Ok(None) => continue,
                        Ok(Some((socket, _))) => {
                            // One owner in the parent and one in this loop.
                            if Arc::strong_count(&live) >= MAX_CONNECTIONS + 2 {
                                continue;
                            }
                            let current = live.clone();
                            let _ = thread::Builder::new().spawn(move || {
                                let _ = current.serve(socket);
                            });
                        }
                        Err(e) if transient(e.kind()) => continue,
                        Err(_) => {
                            job::connection_lost();
                            break;
                        }
                    }
                }
            })
            .map_err(|_| ())?;
        Ok((guard, frame))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn local() -> SocketAddr {
        SocketAddr::from((Ipv4Addr::LOCALHOST, 45001))
    }
    fn wire(path: &str, extra: &str) -> Vec<u8> {
        format!("GET {path} HTTP/1.1\r\nHost: {}\r\n{extra}\r\n", local()).into_bytes()
    }

    #[test]
    fn accept_survives_abandoned_requests_but_reports_lost_listeners() {
        use io::ErrorKind::*;
        for kind in [ConnectionAborted, ConnectionReset, Interrupted, WouldBlock] {
            assert!(transient(kind));
        }
        for kind in [PermissionDenied, NotConnected, InvalidInput, Other] {
            assert!(!transient(kind));
        }
        let server = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        assert!(!system::readable(&server).unwrap());
        let _client = TcpStream::connect(server.local_addr().unwrap()).unwrap();
        assert!(system::readable(&server).unwrap());
    }

    #[test]
    fn only_a_record_still_changed_after_the_hold_ends_the_pairing() {
        let refused = Mutex::new(None);
        let start = Instant::now();
        assert!(!replaced(&refused, start + HOLD, || true));
        *refused.lock().unwrap() = Some(start);
        assert!(!replaced(&refused, start + HOLD / 2, || true));
        assert!(!replaced(&refused, start + HOLD, || false));
        assert!(refused.lock().unwrap().is_none());
        *refused.lock().unwrap() = Some(start);
        assert!(replaced(&refused, start + HOLD, || true));
    }

    #[test]
    fn only_the_controller_keeps_the_credential() {
        let grant = json!({"method":"bearer-access-token","scopes":["orchestration:read"],
            "token":"private-test-grant","expiresAt":"2026-01-02T03:04:05.123Z","extra":"not needed"});
        let (secret, frame) = split_grant(grant.to_string().as_bytes()).unwrap();
        assert_eq!(secret.0, b"private-test-grant");
        let public: Value = serde_json::from_slice(&frame).unwrap();
        assert_eq!(public["token"], PROOF);
        assert!(public.get("extra").is_none());
        assert!(!public.to_string().contains("private-test-grant"));
        for (field, bad) in [
            ("token", json!("bad\r\nX: x")),
            ("method", json!("cookie")),
            ("scopes", json!(["orchestration:read", "terminal:read"])),
            ("expiresAt", Value::Null),
        ] {
            let mut changed = grant.clone();
            changed[field] = bad;
            assert!(split_grant(changed.to_string().as_bytes()).is_err());
        }
    }

    #[test]
    fn only_the_supported_read_routes_accept_the_internal_marker() {
        let secret = Secret(b"private-test-grant".to_vec());
        let target = SocketAddr::from((Ipv4Addr::LOCALHOST, 45002));
        let marker = "authorization: Bearer askerdo-internal\r\n";
        let upgrade = "origin: http://127.0.0.1:45001\r\nsec-websocket-extensions: permessage-deflate; client_max_window_bits\r\nsec-websocket-key: MDEyMzQ1Njc4OUFCQ0RFRg==\r\nupgrade: websocket\r\nsec-websocket-version: 13\r\n";
        for path in [DESCRIPTOR, SESSION, PROJECTION] {
            let auth = if path == DESCRIPTOR { "" } else { marker };
            let ws = if path == PROJECTION { upgrade } else { "" };
            let bytes = wire(path, &format!("{auth}{ws}Cookie: ignored\r\n"));
            let route = parse(&bytes, local()).unwrap();
            let rewritten = header(&route, target, &secret);
            let text = std::str::from_utf8(&rewritten.0).unwrap();
            assert!(text.contains("Host: 127.0.0.1:45002\r\n"));
            assert_eq!(text.contains("private-test-grant"), path != DESCRIPTOR);
            assert!(!text.contains(PROOF) && !text.contains("Cookie"));
            assert!(!text.contains("origin:") && !text.contains("permessage-deflate"));
            assert_eq!(text.contains("Upgrade: websocket"), path == PROJECTION);
            assert!(parse(&bytes, target).is_err());
        }
        for bytes in [
            wire("/other", marker),
            wire(SESSION, ""),
            wire(DESCRIPTOR, marker),
            wire(PROJECTION, marker),
            wire(SESSION, &marker.repeat(2)),
            wire(SESSION, &format!("{marker}Content-Length: 0\r\n")),
            wire(SESSION, &format!("{marker}Host: 127.0.0.1:45001\r\n")),
            wire(SESSION, "Authorization: Bearer actual\r\n"),
            wire(SESSION, &format!("{marker}X: a\0b\r\n")),
            wire(PROJECTION, &format!("{marker}{upgrade}{upgrade}")),
        ] {
            assert!(parse(&bytes, local()).is_err());
        }
    }
}
