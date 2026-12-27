//! Verify the local desktop before either foreground operation. The caller
//! pins the installation files and their versions and compares two inspections.
use crate::system::{self, Owner, same_path};
use serde_json::Value;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::net::{Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::thread::sleep;
use std::time::{Duration, Instant};

const LIMIT: usize = 65_536;

#[derive(PartialEq, Eq)]
pub struct Desktop {
    pub origin: String,
    pid: u32,
    created: u64,
    stamp: Vec<u8>,
    environment: String,
    version: String,
}

struct Target {
    address: SocketAddr,
    pid: u32,
    /// The runtime records network access: T3 also listens on 0.0.0.0.
    exposed: bool,
}

/// A verified desktop server pinned for private requests. Its owner cannot be
/// taken for a later process with the same PID while the peer lives.
pub struct Peer {
    owner: Owner,
    target: Target,
    base: PathBuf,
    stamp: Vec<u8>,
}

impl Desktop {
    /// Reopen the inspected process and runtime file, requiring the same
    /// process creation time and the same raw runtime stamp.
    pub fn pin(&self, base: &Path, app: &Path) -> Result<Peer, ()> {
        let (owner, created) = process(self.pid, app)?;
        let stamp = runtime(base)?;
        let target = resolve(&stamp, &self.version, None, None)?;
        if created != self.created
            || stamp != self.stamp
            || target.pid != self.pid
            || format!("http://{}", target.address) != self.origin
        {
            return Err(());
        }
        let peer = Peer {
            owner,
            target,
            base: base.to_path_buf(),
            stamp,
        };
        peer.check()?;
        Ok(peer)
    }
}

impl Peer {
    pub fn check(&self) -> Result<(), ()> {
        self.owner.alive()?;
        self.unchanged()?;
        endpoints(&self.target)?;
        self.owner.alive()
    }

    pub fn alive(&self) -> bool {
        self.owner.alive().is_ok()
    }

    pub fn address(&self) -> SocketAddr {
        self.target.address
    }

    /// Connect and verify the server side of this exact connection before
    /// the caller writes any request bytes.
    pub fn connect(&self) -> Result<TcpStream, ()> {
        self.unchanged()?;
        open(
            &self.target,
            &self.owner,
            Instant::now() + Duration::from_secs(5),
        )
    }

    /// True only when the runtime file reads cleanly and holds another record.
    pub fn moved(&self) -> bool {
        runtime(&self.base).is_ok_and(|stamp| stamp != self.stamp)
    }

    fn unchanged(&self) -> Result<(), ()> {
        (runtime(&self.base)? == self.stamp).then_some(()).ok_or(())
    }
}

/// Verify a connection this process just accepted from the worker child on
/// a private 127.0.0.1 listener. The caller pins the worker process itself.
pub fn worker_peer(socket: &TcpStream, worker_pid: u32) -> Result<(), ()> {
    let server = socket.local_addr().map_err(|_| ())?;
    let client = socket.peer_addr().map_err(|_| ())?;
    worker(server, client, worker_pid, std::process::id(), system::rows()?)
}

fn worker(
    server: SocketAddr,
    client: SocketAddr,
    worker_pid: u32,
    own: u32,
    rows: impl IntoIterator<Item = Endpoint>,
) -> Result<(), ()> {
    if server.ip() != Ipv4Addr::LOCALHOST
        || client.ip() != server.ip()
        || server.port() == 0
        || client.port() == 0
        || server == client
        || worker_pid == 0
    {
        return Err(());
    }
    let (mut listener, mut inbound, mut outbound) = (0, 0, 0);
    for row in rows {
        if row.state == State::Listening && row.local.port() == server.port() {
            // Any other listener on the port, a wildcard included, is ambiguous.
            if row.local != server || row.pid != own {
                return Err(());
            }
            listener += 1;
        } else if row.state == State::Connected
            && row.local == server
            && row.remote == client
        {
            if row.pid != own {
                return Err(());
            }
            inbound += 1;
        } else if row.state == State::Connected
            && row.local == client
            && row.remote == server
        {
            if row.pid != worker_pid {
                return Err(());
            }
            outbound += 1;
        }
    }
    (listener == 1 && inbound == 1 && outbound == 1)
        .then_some(())
        .ok_or(())
}

const HOME: &str = "This terminal uses a different T3 profile or development server.";
pub const STOPPED: &str = "Cannot read the local T3 runtime file. Is the desktop running?";
const CHANGED: &str =
    "The local T3 server changed during verification. Check the original desktop.";
const OWNER: &str = "Cannot verify that the T3 desktop owns the local server process.";
const LISTENER: &str = "Cannot verify the local T3 listening port.";
const PRIVATE: &str = "The private connection to T3 could not be verified.";
const SETTINGS: &str =
    "The T3 runtime settings do not match this desktop build. Restart T3 Code, then reconnect.";
const SELECTED: &str = "The T3 environment or protocol does not match the selection. Open the original thread in T3 Code on this PC.";
const FORMAT: &str = "The T3 environment or protocol works differently in this T3 Code version. Update AskerDo, then reconnect.";
/// T3 is closed, starting or restarting, so a later try can succeed.
pub const AWAY: [&str; 6] = [STOPPED, CHANGED, OWNER, LISTENER, PRIVATE, SETTINGS];
/// A background service or a server somebody started, not the app's own.
const ELSEWHERE: &str = "T3 runs here, but its server was not started by the installed T3 Code (Nightly) app, so AskerDo cannot read this thread. Its track, questions and saved answers still work. To connect it, stop that T3 server and open the app.";
pub const BLOCKED: [&str; 4] = [HOME, SELECTED, FORMAT, ELSEWHERE];

/// A cheap look before any file is locked. It proves nothing about T3 and only
/// keeps a supervisor's retries off the files T3's own updater replaces.
pub fn running(base: &Path, app: &Path) -> Result<(), &'static str> {
    let stamp = runtime(base).map_err(|_| STOPPED)?;
    if elsewhere(&stamp, app) {
        return Err(ELSEWHERE);
    }
    let pid = recorded(&stamp, "pid").ok_or(STOPPED)?;
    process(pid, app).map(|_| ()).map_err(|_| STOPPED)
}

fn recorded(stamp: &[u8], field: &str) -> Option<u32> {
    json(stamp).ok()?[field].as_u64()?.try_into().ok()
}

/// Whether the recorded process answers on the recorded port, but is another
/// program. A closed T3 whose number was given away has no such port.
fn elsewhere(stamp: &[u8], app: &Path) -> bool {
    let (Some(pid), Some(port)) = (recorded(stamp, "pid"), recorded(stamp, "port")) else {
        return false;
    };
    Owner::open(pid).is_ok_and(|owner| owner.is_other(app))
        && system::rows().is_ok_and(|rows| {
            rows.iter().any(|row| {
                row.state == State::Listening
                    && row.pid == pid
                    && u32::from(row.local.port()) == port
            })
        })
}

/// `version` is the verified installation's exact version.
pub fn inspect(
    base: &Path,
    app: &Path,
    version: &str,
    environment: &str,
    host: Option<&str>,
    port: Option<&str>,
) -> Result<Desktop, &'static str> {
    check_home(
        base,
        std::env::var_os("T3CODE_HOME"),
        std::env::var_os("VITE_DEV_SERVER_URL"),
    )
    .map_err(|_| HOME)?;
    let stamp = runtime(base).map_err(|_| STOPPED)?;
    if elsewhere(&stamp, app) {
        return Err(ELSEWHERE);
    }
    let target = resolve(&stamp, version, host, port)
        .map_err(|_| if other(&stamp, "version", 1) { FORMAT } else { SETTINGS })?;
    let (owner, created) = process(target.pid, app).map_err(|_| OWNER)?;
    endpoints(&target).map_err(|_| LISTENER)?;
    let body = fetch(&target, &owner)
        .map_err(|_| PRIVATE)?;
    descriptor(&body, environment, version)
        .map_err(|_| if other(&body, PROTOCOL, 2) { FORMAT } else { SELECTED })?;
    if runtime(base).map_err(|_| CHANGED)? != stamp {
        return Err(CHANGED);
    }
    endpoints(&target).map_err(|_| LISTENER)?;
    owner.alive().map_err(|_| CHANGED)?;
    Ok(Desktop {
        origin: format!("http://{}", target.address),
        pid: target.pid,
        created,
        stamp,
        environment: environment.to_owned(),
        version: version.to_owned(),
    })
}

fn check_home(base: &Path, home: Option<OsString>, dev: Option<OsString>) -> Result<(), ()> {
    system::local(base)?;
    if dev.is_some_and(|s| !s.is_empty()) {
        return Err(());
    }
    if let Some(home) = home.filter(|s| !s.is_empty())
        && !same_path(Path::new(&home), base)
    {
        return Err(());
    }
    Ok(())
}

fn runtime(base: &Path) -> Result<Vec<u8>, ()> {
    system::on_local_drive(base)?;
    let directory = base.join("userdata");
    // Walk from the root without following a link. Keep the ancestors open
    // until the read finishes.
    let mut guards = Vec::new();
    for path in directory.ancestors().collect::<Vec<_>>().into_iter().rev() {
        guards.push(system::hold(path, true)?);
    }
    let held = system::hold(&directory.join("server-runtime.json"), false)?;
    let size = held.file().metadata().map_err(|_| ())?.len();
    if !(1..=LIMIT as u64).contains(&size) {
        return Err(());
    }
    let mut bytes = Vec::new();
    held.file()
        .take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    (bytes.len() as u64 == size).then_some(bytes).ok_or(())
}

fn json(bytes: &[u8]) -> Result<Value, ()> {
    if bytes.len() > LIMIT {
        return Err(());
    }
    let value: Value = serde_json::from_slice(bytes).map_err(|_| ())?;
    let fields = value.as_object().ok_or(())?;
    // Value silently replaces repeated keys. Count top-level members in
    // the already validated JSON so even escaped aliases are rejected.
    let (mut depth, mut count, mut quoted, mut escape) = (0, 0, false, false);
    for &byte in bytes {
        match byte {
            _ if escape => escape = false,
            b'\\' if quoted => escape = true,
            b'"' => quoted = !quoted,
            _ if quoted => (),
            b'{' | b'[' => {
                depth += 1;
                if depth > 12 {
                    return Err(());
                }
            }
            b'}' | b']' => depth -= 1,
            b':' if depth == 1 => count += 1,
            _ => (),
        }
    }
    (fields.len() == count).then_some(value).ok_or(())
}

fn timestamp(s: &str) -> bool {
    let pattern: &[u8] = match s.len() {
        20 => b"####-##-##T##:##:##Z",
        24 => b"####-##-##T##:##:##.###Z",
        _ => return false,
    };
    if !s.bytes().zip(pattern).all(|(b, &p)| {
        if p == b'#' {
            b.is_ascii_digit()
        } else {
            b == p
        }
    }) {
        return false;
    }
    let year = s[..4].parse::<u16>().unwrap_or_default();
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let days = match &s[5..7] {
        "02" if leap => "29",
        "02" => "28",
        "04" | "06" | "09" | "11" => "30",
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => "31",
        _ => return false,
    };
    year != 0
        && ("01"..=days).contains(&&s[8..10])
        && &s[11..13] < "24"
        && &s[14..16] < "60"
        && &s[17..19] < "60"
}

fn resolve(
    stamp: &[u8],
    version: &str,
    host: Option<&str>,
    port: Option<&str>,
) -> Result<Target, ()> {
    let v = json(stamp)?;
    let pid = v["pid"]
        .as_u64()
        .filter(|p| (1..=i32::MAX as u64).contains(p))
        .ok_or(())? as u32;
    let number = v["port"]
        .as_u64()
        .filter(|p| (1..=65535).contains(p))
        .ok_or(())? as u16;
    let address = [
        SocketAddr::from((Ipv4Addr::LOCALHOST, number)),
        SocketAddr::from((Ipv6Addr::LOCALHOST, number)),
    ]
    .into_iter()
    .find(|a| v["origin"] == format!("http://{a}"))
    .ok_or(())?;
    let ip = address.ip().to_string();
    // T3's network access setting records this host beside a loopback origin.
    // Requests still go to the loopback address only.
    let exposed = address.ip() == Ipv4Addr::LOCALHOST && v["host"] == "0.0.0.0";
    if v.get("devUrl").is_some()
        || v["version"].as_u64() != Some(1)
        || v["serverVersion"] != version
        || !v["startedAt"].as_str().is_some_and(timestamp)
        || v.get("host").is_some_and(|h| !exposed && h != &ip)
        || host.is_some_and(|h| h != ip)
        || port.is_some_and(|p| p != number.to_string())
    {
        return Err(());
    }
    Ok(Target {
        address,
        pid,
        exposed,
    })
}

const PROTOCOL: &str = "orchestrationProtocolVersion";

/// Readable, but announcing another format than the one AskerDo knows.
fn other(bytes: &[u8], field: &str, known: u64) -> bool {
    json(bytes).is_ok_and(|v| v[field].as_u64().is_some_and(|n| n != known))
}

fn descriptor(body: &[u8], environment: &str, version: &str) -> Result<(), ()> {
    let v = json(body)?;
    if !(1..=1024).contains(&environment.len())
        || !environment
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"_:-".contains(&b))
        || v["environmentId"] != environment
        || v["serverVersion"] != version
        || v[PROTOCOL].as_u64() != Some(2)
    {
        return Err(());
    }
    Ok(())
}

fn process(pid: u32, app: &Path) -> Result<(Owner, u64), ()> {
    let owner = Owner::open(pid)?;
    let created = owner.runs(app)?;
    owner.alive()?;
    Ok((owner, created))
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum State {
    Listening,
    Connected,
    Other,
}

#[derive(Clone, Copy)]
pub struct Endpoint {
    pub state: State,
    pub pid: u32,
    pub local: SocketAddr,
    pub remote: SocketAddr,
}

fn endpoints(target: &Target) -> Result<(), ()> {
    match verify(target, None, system::rows()?.into_iter())? {
        true => Ok(()),
        false => Err(()),
    }
}

/// False when all is right but the client's connection is not listed.
fn verify(
    target: &Target,
    client: Option<SocketAddr>,
    rows: impl Iterator<Item = Endpoint>,
) -> Result<bool, ()> {
    listens(target, client, rows, cfg!(windows))
}

/// With network access on, T3 also holds the loopback address of its port on
/// Windows alone (`claims`). A Mac has the one listener for every address.
fn listens(
    target: &Target,
    client: Option<SocketAddr>,
    rows: impl Iterator<Item = Endpoint>,
    claims: bool,
) -> Result<bool, ()> {
    let any = SocketAddr::from((Ipv4Addr::UNSPECIFIED, target.address.port()));
    let mut listener = false;
    let mut wildcard = false;
    let mut connected = false;
    for row in rows.filter(|r| r.local.port() == target.address.port()) {
        if row.state == State::Listening {
            // Reject any listener the runtime does not record, including one
            // from the other address family.
            let seen = if row.local == target.address {
                &mut listener
            } else if target.exposed && row.local == any {
                &mut wildcard
            } else {
                return Err(());
            };
            if *seen || row.pid != target.pid {
                return Err(());
            }
            *seen = true;
        } else if row.state == State::Connected
            && Some(row.remote) == client
            && row.local == target.address
        {
            if connected || row.pid != target.pid {
                return Err(());
            }
            connected = true;
        }
    }
    (listener == (claims || !target.exposed) && wildcard == target.exposed)
        .then_some(client.is_none() || connected)
        .ok_or(())
}

const HEADER_LIMIT: usize = 16 * 1024;
const WIRE_LIMIT: usize = HEADER_LIMIT + LIMIT + 16 * 1024;

fn remaining(deadline: Instant) -> Result<Duration, ()> {
    deadline
        .checked_duration_since(Instant::now())
        .filter(|t| !t.is_zero())
        .ok_or(())
}

// Verify the server side of this exact connection before the first byte.
fn open(target: &Target, owner: &Owner, deadline: Instant) -> Result<TcpStream, ()> {
    let socket =
        TcpStream::connect_timeout(&target.address, remaining(deadline)?).map_err(|_| ())?;
    let client = socket.local_addr().map_err(|_| ())?;
    if socket.peer_addr().map_err(|_| ())? != target.address || client.ip() != target.address.ip() {
        return Err(());
    }
    while !verify(target, Some(client), system::rows()?.into_iter())? {
        // Any other owner is refused at once. Only a server that has not
        // accepted yet is waited for, where the system shows that late.
        if !system::ACCEPTS_LATE {
            return Err(());
        }
        remaining(deadline)?;
        sleep(Duration::from_millis(5));
    }
    owner.alive()?;
    Ok(socket)
}

fn fetch(target: &Target, owner: &Owner) -> Result<Vec<u8>, ()> {
    let deadline = Instant::now() + Duration::from_secs(5);
    let mut socket = open(target, owner, deadline)?;
    let request = format!(
        "GET /.well-known/t3/environment HTTP/1.1\r\nHost: {}\r\nConnection: close\r\n\r\n",
        target.address
    );
    socket
        .set_write_timeout(Some(remaining(deadline)?))
        .map_err(|_| ())?;
    if socket.write(request.as_bytes()).map_err(|_| ())? != request.len() {
        return Err(());
    }

    // Require the requested close. A timeout or a truncated frame cannot
    // turn a valid JSON prefix into a successful response.
    let mut wire = Vec::new();
    let mut buffer = [0u8; 8192];
    loop {
        socket
            .set_read_timeout(Some(remaining(deadline)?))
            .map_err(|_| ())?;
        let n = socket.read(&mut buffer).map_err(|_| ())?;
        if n == 0 {
            break;
        }
        if wire.len() + n > WIRE_LIMIT {
            return Err(());
        }
        wire.extend_from_slice(&buffer[..n]);
    }
    remaining(deadline)?;
    response(&wire)
}

fn response(wire: &[u8]) -> Result<Vec<u8>, ()> {
    let end = wire.windows(4).position(|w| w == b"\r\n\r\n").ok_or(())?;
    if end > HEADER_LIMIT || wire.len() > WIRE_LIMIT {
        return Err(());
    }
    let mut lines = std::str::from_utf8(&wire[..end])
        .map_err(|_| ())?
        .split("\r\n");
    let status = lines.next().ok_or(())?;
    if !status.starts_with("HTTP/1.1 200 ") || status.contains(['\r', '\n']) {
        return Err(());
    }
    let mut length = None;
    let mut chunked = false;
    for line in lines {
        let (name, value) = line.split_once(':').ok_or(())?;
        if name.is_empty()
            || !name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            || value.contains(['\r', '\n', '\0'])
        {
            return Err(());
        }
        let value = value.trim_matches([' ', '\t']);
        if name.eq_ignore_ascii_case("content-length") {
            if length.is_some() || !value.bytes().all(|b| b.is_ascii_digit()) {
                return Err(());
            }
            length = Some(value.parse::<usize>().map_err(|_| ())?);
        } else if name.eq_ignore_ascii_case("transfer-encoding") {
            if chunked || !value.eq_ignore_ascii_case("chunked") {
                return Err(());
            }
            chunked = true;
        }
    }
    let mut data = &wire[end + 4..];
    if !chunked {
        return (length == Some(data.len()) && data.len() <= LIMIT)
            .then(|| data.to_vec())
            .ok_or(());
    }
    if length.is_some() {
        return Err(());
    }
    let mut body = Vec::new();
    loop {
        let end = data.windows(2).position(|w| w == b"\r\n").ok_or(())?;
        let size = std::str::from_utf8(&data[..end]).map_err(|_| ())?;
        if !size.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(());
        }
        let n = usize::from_str_radix(size, 16).map_err(|_| ())?;
        data = &data[end + 2..];
        if n == 0 {
            return (data == b"\r\n").then_some(body).ok_or(());
        }
        if n > LIMIT - body.len() {
            return Err(());
        }
        body.extend_from_slice(data.get(..n).ok_or(())?);
        data = data[n..].strip_prefix(b"\r\n").ok_or(())?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const BETA: &str = "0.1.16";
    const NIGHTLY: &str = "0.1.18-nightly.20261221.6574";

    fn fixture() -> Value {
        json!({
            "version": 1, "serverVersion": "0.1.16", "pid": 42, "port": 3210,
            "startedAt": "2026-01-01T00:00:00Z", "origin": "http://127.0.0.1:3210"
        })
    }

    #[test]
    fn canonical_loopback_and_overrides() {
        let mut v = fixture();
        for (host, authority) in [("127.0.0.1", "127.0.0.1:3210"), ("::1", "[::1]:3210")] {
            v["origin"] = json!(format!("http://{authority}"));
            v["host"] = json!(host);
            let stamp = v.to_string();
            let t = resolve(stamp.as_bytes(), BETA, Some(host), Some("3210")).unwrap();
            assert_eq!(t.pid, 42);
            assert_eq!(t.address.to_string(), authority);
            assert!(resolve(stamp.as_bytes(), BETA, Some("localhost"), None).is_err());
            for port in ["03210", "3211", "3210 ", ""] {
                assert!(resolve(stamp.as_bytes(), BETA, None, Some(port)).is_err());
            }
        }
    }

    #[test]
    fn network_access_is_recorded_only_as_the_ipv4_wildcard_beside_loopback() {
        let read = |origin: &str, host: Value, env: Option<&str>| {
            let mut v = fixture();
            v["origin"] = json!(origin);
            v["host"] = host;
            resolve(v.to_string().as_bytes(), BETA, env, None)
        };
        let v4 = "http://127.0.0.1:3210";
        let t = read(v4, json!("0.0.0.0"), Some("127.0.0.1")).unwrap();
        assert!(t.exposed && t.address.to_string() == "127.0.0.1:3210");
        assert!(!read(v4, json!("127.0.0.1"), None).unwrap().exposed);
        assert!(read(v4, json!("0.0.0.0"), Some("0.0.0.0")).is_err());
        assert!(read("http://[::1]:3210", json!("0.0.0.0"), None).is_err());
        assert!(read("http://0.0.0.0:3210", json!("0.0.0.0"), None).is_err());
        for host in ["::", "[::]", "0.0.0.0 ", "0", "", "10.0.0.1"] {
            assert!(read(v4, json!(host), None).is_err(), "{host}");
        }
    }

    #[test]
    fn rejects_runtime_drift_and_type_coercion() {
        for (field, bad) in [
            ("version", json!(1.0)),
            ("version", json!(2)),
            ("devUrl", Value::Null),
            ("serverVersion", json!("0.1.17")),
            ("pid", json!("42")),
            ("pid", json!(0)),
            ("pid", json!(2147483648u64)),
            ("port", json!(0)),
            ("port", json!(65536)),
            ("port", json!("3210")),
            ("port", json!(3211)),
            ("host", Value::Null),
            ("host", json!("::1")),
            ("startedAt", json!(true)),
            ("startedAt", json!("invalid")),
        ] {
            let mut v = fixture();
            v[field] = bad;
            assert!(
                resolve(v.to_string().as_bytes(), BETA, None, None).is_err(),
                "{field}"
            );
        }
        for origin in [
            "http://0.0.0.0:3210",
            "http://127.0.0.1:3210/other",
            "http://127.0.0.1:3210@other.invalid",
            "http://127.0.0.1:03210",
            "http://localhost:3210",
            "https://127.0.0.1:3210",
            "http://[::ffff:127.0.0.1]:3210",
            "http://127.0.0.1:3210\r\n",
        ] {
            let mut v = fixture();
            v["origin"] = json!(origin);
            assert!(
                resolve(v.to_string().as_bytes(), BETA, None, None).is_err(),
                "{origin}"
            );
        }
    }

    #[test]
    fn each_build_accepts_only_its_own_exact_server_version() {
        let stamp = |version: &str| {
            let mut v = fixture();
            v["serverVersion"] = json!(version);
            v.to_string()
        };
        let body = |version: &str| {
            json!({"environmentId":"lab","serverVersion":version,"orchestrationProtocolVersion":2})
                .to_string()
        };
        for (build, other) in [(BETA, NIGHTLY), (NIGHTLY, BETA)] {
            assert!(resolve(stamp(build).as_bytes(), build, None, None).is_ok());
            assert!(descriptor(body(build).as_bytes(), "lab", build).is_ok());
            for bad in [other, "0.1.17", "0.1.18", "0.1.18-nightly.20261219.6478", "0.1.18-nightly.20261221.6575", "", "0.1.16 "] {
                assert!(resolve(stamp(bad).as_bytes(), build, None, None).is_err(), "{bad}");
                assert!(descriptor(body(bad).as_bytes(), "lab", build).is_err(), "{bad}");
            }
        }
    }

    #[test]
    fn strict_utc_timestamp() {
        assert!(timestamp("2024-02-29T23:59:59.999Z"));
        for bad in [
            "2026-02-29T00:00:00Z",
            "2026-01-01T24:00:00Z",
            "2026-01-01T00:00:00.1Z",
            "2026-01-01T00:00:00+00:00",
            "2026-01-01T00:00:00Z\n",
        ] {
            assert!(!timestamp(bad));
        }
    }

    #[test]
    fn descriptor_requires_matching_environment_version_and_integer_protocol() {
        let good = json!({"environmentId":"local_machine:1","serverVersion":"0.1.16",
            "orchestrationProtocolVersion":2, "other":{"text":"\":{}"}});
        let env = "local_machine:1";
        assert!(descriptor(good.to_string().as_bytes(), env, BETA).is_ok());
        assert!(descriptor(good.to_string().as_bytes(), "Local_machine:1", BETA).is_err());
        for (field, bad) in [
            ("serverVersion", json!("0.1.15")),
            ("environmentId", Value::Null),
            ("orchestrationProtocolVersion", json!("2")),
            ("orchestrationProtocolVersion", json!(2.0)),
        ] {
            let mut v = good.clone();
            v[field] = bad;
            assert!(descriptor(v.to_string().as_bytes(), env, BETA).is_err());
        }
        // Only a readable, different format asks for an AskerDo update.
        assert!(other(br#"{"orchestrationProtocolVersion":3}"#, PROTOCOL, 2));
        for same in [&*good.to_string(), "{}", r#"{"orchestrationProtocolVersion":"3"}"#, "x"] {
            assert!(!other(same.as_bytes(), PROTOCOL, 2), "{same}");
        }
        assert!(json(br#"{"pid":1,"\u0070id":42}"#).is_err());
        assert!(json(br#"{"a":[[[[[[[[[[[[0]]]]]]]]]]]]}"#).is_err());
        assert!(json(&vec![b' '; LIMIT + 1]).is_err());
    }

    #[test]
    fn path_overrides_fail_closed() {
        let [base, same, other] = if cfg!(windows) {
            [r"C:\Fixture\.t3", r"c:\fixture\.t3\", r"C:\Other"]
        } else {
            ["/Fixture/.t3", "/fixture/.t3/", "/Other"]
        };
        let base = Path::new(base);
        assert!(check_home(base, Some(same.into()), None).is_ok());
        assert!(check_home(base, Some(other.into()), None).is_err());
        assert!(check_home(base, None, Some("dev".into())).is_err());
    }

    #[test]
    fn exact_listener_and_server_side_connection_must_share_owner() {
        let at = |s: &str| s.parse::<SocketAddr>().unwrap();
        let target = resolve(fixture().to_string().as_bytes(), BETA, None, None).unwrap();
        let row = |state, pid, local, remote| Endpoint { state, pid, local: at(local), remote: at(remote) };
        let listen = |pid, local| row(State::Listening, pid, local, "0.0.0.0:0");
        let own = listen(42, "127.0.0.1:3210");
        let client = Some(at("127.0.0.1:12345"));
        let peer = |pid| row(State::Connected, pid, "127.0.0.1:3210", "127.0.0.1:12345");
        let check = |client, rows: &[Endpoint]| verify(&target, client, rows.iter().copied());
        assert_eq!(check(None, &[own]), Ok(true));
        assert_eq!(check(client, &[own]), Ok(false));
        assert_eq!(check(client, &[own, peer(42)]), Ok(true));
        assert!(check(client, &[own, peer(43)]).is_err());
        assert!(check(None, &[own, own]).is_err());
        assert!(check(None, &[own, listen(42, "[::1]:3210")]).is_err());
        assert!(check(None, &[listen(43, "127.0.0.1:3210")]).is_err());
        assert!(check(None, &[listen(42, "0.0.0.0:3210")]).is_err());
    }

    #[test]
    fn network_access_needs_exactly_the_listeners_of_its_system() {
        let at = |s: &str| s.parse::<SocketAddr>().unwrap();
        let target = |exposed| Target {
            address: at("127.0.0.1:3210"),
            pid: 42,
            exposed,
        };
        let row = |state, pid, local, remote| Endpoint {
            state,
            pid,
            local: at(local),
            remote: at(remote),
        };
        let listen = |pid, local| row(State::Listening, pid, local, "0.0.0.0:0");
        let (own, any) = (listen(42, "127.0.0.1:3210"), listen(42, "0.0.0.0:3210"));
        let rule = |t: &Target, client, rows: &[Endpoint], claims| {
            listens(t, client, rows.iter().copied(), claims) == Ok(true)
        };
        let ok = |t: &Target, client, rows: &[Endpoint]| rule(t, client, rows, true);
        let on = target(true);
        // T3 on a Mac: the one listener for every address, and nothing on loopback.
        let mac = |t: &Target, client, rows: &[Endpoint]| rule(t, client, rows, false);
        let answered = row(State::Connected, 42, "127.0.0.1:3210", "127.0.0.1:6000");
        assert!(mac(&on, Some(at("127.0.0.1:6000")), &[any, answered]) && mac(&target(false), None, &[own]));
        assert!(!mac(&on, None, &[own, any]) && !mac(&on, None, &[own]) && !mac(&on, None, &[]));
        assert!(!mac(&on, None, &[any, listen(7, "127.0.0.1:3210")]) && !mac(&target(false), None, &[any]));
        assert!(ok(&on, None, &[own, any]) && ok(&on, None, &[any, own]));
        // The runtime record and the listeners must agree in both directions.
        assert!(!ok(&target(false), None, &[own, any]));
        assert!(!ok(&on, None, &[own]) && !ok(&on, None, &[any]));
        assert!(!ok(&on, None, &[listen(7, "127.0.0.1:3210"), any]));
        assert!(!ok(&on, None, &[own, listen(7, "0.0.0.0:3210")]));
        for extra in [
            own,
            any,
            listen(7, "0.0.0.0:3210"),
            listen(42, "10.0.0.1:3210"),
            listen(42, "[::]:3210"),
            listen(42, "[::1]:3210"),
        ] {
            assert!(!ok(&on, None, &[own, any, extra]), "{}", extra.local);
        }
        assert!(!ok(&on, None, &[own, listen(42, "[::]:3210")]));
        // Only a connection answered on loopback by the same process counts.
        let client = Some(at("127.0.0.1:6000"));
        let peer = |pid, local| row(State::Connected, pid, local, "127.0.0.1:6000");
        assert!(ok(&on, client, &[own, any, peer(42, "127.0.0.1:3210")]));
        assert!(!ok(&on, client, &[own, any]));
        assert!(!ok(&on, client, &[own, any, peer(7, "127.0.0.1:3210")]));
        assert!(!ok(&on, client, &[own, any, peer(42, "10.0.0.1:3210")]));
    }

    #[test]
    fn worker_connection_needs_exact_loopback_tuple_and_single_owner() {
        let at = |s: &str| s.parse::<SocketAddr>().unwrap();
        let (server, client) = (at("127.0.0.1:5000"), at("127.0.0.1:6000"));
        let (on, up) = (State::Listening, State::Connected);
        let row = |state, pid, local, remote| Endpoint {
            state,
            pid,
            local,
            remote,
        };
        let listen = row(on, 7, server, at("0.0.0.0:0"));
        let inbound = row(up, 7, server, client);
        let outbound = row(up, 9, client, server);
        let good = [listen, inbound, outbound];
        assert!(worker(server, client, 9, 7, good).is_ok());
        assert!(worker(server, client, 8, 7, good).is_err());
        assert!(worker(server, client, 0, 7, good).is_err());
        assert!(worker(server, client, 9, 7, [listen, inbound]).is_err());
        assert!(worker(server, client, 9, 7, [listen, outbound]).is_err());
        assert!(worker(server, client, 9, 7, [inbound, outbound]).is_err());
        for extra in [
            outbound,
            row(up, 8, client, server),
            row(up, 8, server, client),
            row(on, 7, at("0.0.0.0:5000"), at("0.0.0.0:0")),
            row(on, 8, at("[::]:5000"), at("[::]:0")),
            row(on, 7, server, at("0.0.0.0:0")),
        ] {
            let rows = [listen, inbound, outbound, extra];
            assert!(worker(server, client, 9, 7, rows).is_err());
        }
        let wildcard = row(on, 7, at("0.0.0.0:5000"), at("0.0.0.0:0"));
        assert!(worker(server, client, 9, 7, [wildcard, inbound, outbound]).is_err());
        for (s, c) in [
            ("10.0.0.1:5000", "10.0.0.1:6000"),
            ("0.0.0.0:5000", "127.0.0.1:6000"),
            ("127.0.0.1:5000", "127.0.0.2:6000"),
            ("[::1]:5000", "[::1]:6000"),
            ("127.0.0.1:5000", "127.0.0.1:5000"),
        ] {
            assert!(worker(at(s), at(c), 9, 7, good).is_err(), "{s} {c}");
        }
    }

    #[test]
    fn accepted_loopback_connection_resolves_to_its_owner() {
        let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (accepted, _) = listener.accept().unwrap();
        let own = std::process::id();
        assert!(worker_peer(&accepted, own).is_ok());
        assert!(worker_peer(&accepted, own + 1).is_err());
        // The connecting end has no listener behind its own port.
        assert!(worker_peer(&client, own).is_err());
    }

    #[test]
    fn pinned_peer_connects_only_while_listener_owner_and_stamp_hold() {
        let listener = std::net::TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        // A Mac lists a connection only once its server has accepted it.
        let server = listener.try_clone().unwrap();
        std::thread::spawn(move || server.incoming().flatten().collect::<Vec<_>>());
        let own = std::process::id();
        let base = std::fs::canonicalize(std::env::temp_dir())
            .unwrap()
            .join(format!("askerdo-peer-test-{own}"));
        let _ = std::fs::remove_dir_all(&base);
        std::fs::create_dir_all(base.join("userdata")).unwrap();
        let file = base.join("userdata").join("server-runtime.json");
        std::fs::write(&file, b"{}").unwrap();
        let mut peer = Peer {
            owner: Owner::open(own).unwrap(),
            target: Target {
                address: listener.local_addr().unwrap(),
                pid: own,
                exposed: false,
            },
            base: base.clone(),
            stamp: b"{}".to_vec(),
        };
        assert!(peer.alive());
        // The recorded process answers on that port, so what it runs decides.
        let record = |port: u16| json!({"pid": own, "port": port}).to_string().into_bytes();
        let (port, app) = (peer.address().port(), std::env::current_exe().unwrap());
        assert!(elsewhere(&record(port), &base.join("T3")) && !elsewhere(&record(port), &app));
        // Tests run side by side, so the next port over can be another test's.
        assert!(!elsewhere(&record(1), &base.join("T3")));
        assert!(peer.check().is_ok());
        let stream = peer.connect().unwrap();
        assert_eq!(stream.peer_addr().unwrap(), peer.address());
        peer.target.pid = own + 1;
        assert!(peer.check().is_err() && peer.connect().is_err());
        peer.target.pid = own;
        // A recorded wildcard listener that is absent refuses the peer.
        peer.target.exposed = true;
        assert!(peer.check().is_err() && peer.connect().is_err());
        peer.target.exposed = false;
        assert!(!peer.moved());
        std::fs::write(&file, b"{ }").unwrap();
        assert!(peer.check().is_err() && peer.connect().is_err());
        assert!(peer.moved());
        std::fs::remove_file(&file).unwrap();
        assert!(!peer.moved());
        drop((stream, peer));
        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn accepts_only_complete_bounded_http_responses() {
        let chunk = "Transfer-Encoding: chunked\r\n\r\n1\r\n{\r\n1\r\n}\r\n0\r\n\r\n";
        let read = |tail: &str| response(format!("HTTP/1.1 200 OK\r\n{tail}").as_bytes());
        assert_eq!(read("Content-Length: 2\r\n\r\n{}").unwrap(), b"{}");
        assert_eq!(read(chunk).unwrap(), b"{}");
        assert!(
            response(b"HTTP/1.1 302 Found\r\nLocation: /other\r\nContent-Length: 2\r\n\r\n{}")
                .is_err()
        );
        for bad in [
            "Content-Length: 3\r\n\r\n{}",
            "Content-Length: 1\r\n\r\n{}",
            "Content-Length: 2\r\nContent-Length: 2\r\n\r\n{}",
            "Transfer-Encoding: chunked\r\n\r\n2\r\n{}\r\n",
            "Transfer-Encoding: chunked\r\n\r\nffffffffff\r\n{}",
            "Transfer-Encoding: chunked\r\n\r\n2\r\n{}XX0\r\n\r\n",
        ] {
            assert!(read(bad).is_err());
        }
        assert!(read(&format!("Content-Length: 2\r\n{chunk}")).is_err());
        assert!(
            read(&format!(
                "Content-Length: 65537\r\n\r\n{}",
                "x".repeat(LIMIT + 1)
            ))
            .is_err()
        );
        assert!(
            read(&format!(
                "X: {}\r\nContent-Length: 2\r\n\r\n{{}}",
                "x".repeat(HEADER_LIMIT)
            ))
            .is_err()
        );
    }

    #[test]
    fn comparison_includes_process_identity_raw_stamp_and_environment() {
        let sample = || Desktop {
            origin: "http://127.0.0.1:3210".into(),
            pid: 42,
            created: 1,
            stamp: fixture().to_string().into_bytes(),
            environment: "lab".into(),
            version: BETA.into(),
        };
        assert!(sample() == sample());
        assert!(
            sample()
                != Desktop {
                    pid: 43,
                    ..sample()
                }
        );
        assert!(
            sample()
                != Desktop {
                    created: 2,
                    ..sample()
                }
        );
        assert!(
            sample()
                != Desktop {
                    environment: "other".into(),
                    ..sample()
                }
        );
        let mut changed = sample();
        changed.stamp.push(b' ');
        assert!(sample() != changed);
    }
}
