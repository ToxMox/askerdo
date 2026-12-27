//! Supervise a configured-board connection. Each renewal gets its own
//! pinned channel. The worker sees only its own grant metadata.
use crate::{
    desktop::Desktop,
    job::{self, Job, Process},
    runtime::{Runtime, Trusted},
    selection::{Saved, Selection},
    system::Moment,
    transport::{Channel, split_grant},
};
use serde_json::{Value, json};
use std::{
    ffi::OsString,
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    sync::mpsc::{RecvTimeoutError, sync_channel},
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

struct Output(Vec<u8>);
impl Drop for Output {
    fn drop(&mut self) {
        self.0.fill(0);
    }
}

/// What the connection left behind: whether read access was requested, and why
/// a supervised worker said it ended.
#[derive(Default)]
struct Outcome {
    issued: bool,
    ended: Option<&'static str>,
}

/// The worker's pairing line, rebuilt so nothing but the four named ids passes.
fn pairing(text: &str) -> Option<String> {
    let value: Value = serde_json::from_str(text).ok()?;
    let id = |key: &str| {
        value[key].as_str().filter(|s| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_:-".contains(&b))
        })
    };
    let native = &value["native"];
    if value.as_object()?.len() != 4
        || !id("session")?.starts_with("t3-")
        || !(native.is_null() || id("native").is_some())
    {
        return None;
    }
    Some(
        json!({"session":id("session")?,"native":native,
        "environmentId":id("environmentId")?,"threadId":id("threadId")?})
        .to_string(),
    )
}

struct Sessions<'a> {
    job: &'a Job,
    runtime: &'a Runtime,
    label: String,
    /// None on a throwaway profile, where stopping at once leaves nothing to revoke.
    trusted: Option<&'a Trusted<'a>>,
}

impl Sessions<'_> {
    fn command(&self, action: &str, args: &[&str]) -> Result<Output, ()> {
        let issue = action == "issue";
        let cleanup = !issue && self.trusted.is_some();
        let mut argv: Vec<OsString> = vec![
            self.runtime.bin.clone().into(),
            "auth".into(),
            "session".into(),
            action.into(),
            "--base-dir".into(),
            self.runtime.base.clone().into(),
        ];
        argv.extend(args.iter().map(OsString::from));
        let cmd = self.runtime.child(true, &argv);
        let mut process = if cleanup {
            self.job.cleanup(cmd)?
        } else {
            self.job.start(cmd, false)?
        };
        let stdout = process.0.stdout.take().ok_or(())?;
        let (tx, rx) = sync_channel(1);
        thread::spawn(move || {
            let mut output = Output(Vec::new());
            let cap = if issue { 65536 } else { 4 * 1024 * 1024 };
            if stdout.take(cap + 1).read_to_end(&mut output.0).is_ok()
                && output.0.len() <= cap as usize
            {
                let _ = tx.send(output);
            }
        });
        process.wait_until(Instant::now() + Duration::from_secs(20), cleanup)?;
        rx.recv_timeout(Duration::from_secs(2)).map_err(|_| ())
    }

    fn issue(&self) -> Result<Output, ()> {
        self.command(
            "issue",
            &[
                "--ttl",
                "15m",
                "--scope",
                "orchestration:read",
                "--label",
                &self.label,
                "--json",
            ],
        )
    }

    fn list(&self) -> Result<Vec<Value>, ()> {
        let output = self.command("list", &["--json"])?;
        let rows: Vec<Value> = serde_json::from_slice(&output.0).map_err(|_| ())?;
        rows.into_iter()
            .filter(|row| {
                row["client"]["label"] == self.label && row["method"] == "bearer-access-token"
            })
            .map(|row| {
                let id = row["sessionId"].as_str().ok_or(())?;
                if id.is_empty()
                    || id.len() > 1024
                    || id.starts_with('-')
                    || !id
                        .bytes()
                        .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_' | b':'))
                {
                    return Err(());
                }
                Ok(
                    json!({"sessionId":id,"method":row["method"],"client":{"label":self.label},
                "scopes":row["scopes"],"expiresAt":row["expiresAt"]}),
                )
            })
            .collect()
    }

    fn revoke(&self, id: &str) -> Result<(), ()> {
        self.command("revoke", &[id]).map(|_| ())
    }

    fn clear(&self) -> Result<(), ()> {
        let rows = self.list()?;
        if rows.is_empty() {
            return Ok(());
        }
        for row in rows {
            let _ = self.revoke(row["sessionId"].as_str().ok_or(())?);
        }
        self.list()?.is_empty().then_some(()).ok_or(())
    }

    fn serve(
        &self,
        worker: &mut Process,
        desktop: &Desktop,
        outcome: &mut Outcome,
    ) -> Result<(), ()> {
        let out = worker.0.stdout.take().ok_or(())?;
        let (tx, rx) = sync_channel(1);
        thread::spawn(move || {
            let mut lines = BufReader::new(out);
            loop {
                let mut line = String::new();
                if lines.by_ref().take(1025).read_line(&mut line).is_err()
                    || line.len() > 1024
                    || !line.ends_with('\n')
                {
                    break;
                }
                line.pop();
                if tx.send(line).is_err() {
                    break;
                }
            }
        });
        let mut channel = None;
        let mut known = Vec::new();
        let mut last: Option<Moment> = None;
        while !job::cancelled() {
            let line = match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(line) => line,
                Err(RecvTimeoutError::Timeout) => continue,
                Err(_) => break,
            };
            let reply = match line.as_str() {
                "list" => {
                    known = self.list()?;
                    json!(known)
                }
                "issue" => {
                    if last.is_some_and(|start| start.elapsed() < Duration::from_secs(12 * 60))
                        || known.len() > 1
                    {
                        return Err(());
                    }
                    let trusted = self.trusted.ok_or(())?;
                    trusted.runtime.still(trusted.locks, trusted.version)?;
                    let peer = desktop
                        .pin(&self.runtime.base, &self.runtime.app)
                        .inspect_err(|_| outcome.ended = Some("offline"))?;
                    let socket = Channel::bind(peer)?;
                    let port = socket
                        .origin()
                        .rsplit_once(':')
                        .ok_or(())?
                        .1
                        .parse::<u16>()
                        .map_err(|_| ())?;
                    let start = Moment::now();
                    last = Some(start);
                    outcome.issued = true;
                    let raw = self.issue()?;
                    if !trusted.locks.unchanged() {
                        return Err(());
                    }
                    let (live, frame) =
                        socket.arm(&worker.0, &raw.0, start + Duration::from_secs(15 * 60))?;
                    let mut grant: Value = serde_json::from_slice(&frame).map_err(|_| ())?;
                    let original: Value = serde_json::from_slice(&raw.0).map_err(|_| ())?;
                    grant["sessionId"] = original["sessionId"].clone();
                    channel = Some(live);
                    json!({"port":port,"grant":grant})
                }
                "closed" => return worker.wait(Instant::now() + Duration::from_secs(5)),
                _ if line.starts_with("revoke ") => {
                    let id = &line[7..];
                    if !known.iter().any(|r| r["sessionId"] == id) {
                        return Err(());
                    }
                    self.revoke(id)?;
                    json!(true)
                }
                _ if line.starts_with("status ") && !line.chars().any(char::is_control) => {
                    job::say(&line[7..]);
                    continue;
                }
                _ if job::background() && line.starts_with("paired ") => {
                    let ids = pairing(&line[7..]).ok_or(())?;
                    job::line(&format!("paired {ids}"));
                    continue;
                }
                "ended refused" | "ended blocked" | "ended offline" | "ended failed"
                    if job::background() => {
                    outcome.ended = ["refused", "blocked", "offline", "failed"]
                        .into_iter()
                        .find(|reason| line.ends_with(reason));
                    return worker.wait(Instant::now() + Duration::from_secs(5));
                }
                _ => return Err(()),
            };
            writeln!(worker.0.stdin.as_mut().ok_or(())?, "{reply}").map_err(|_| ())?;
        }
        drop(channel);
        Err(())
    }
}

fn label() -> Result<String, ()> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_err(|_| ())?
        .as_nanos();
    Ok(format!(
        "AskerDo board {:032x}",
        (stamp << 32) | u128::from(std::process::id())
    ))
}

/// Milliseconds since 1970 for the one UTC form T3 writes.
fn utc(text: &str) -> Option<u64> {
    let shape = b"####-##-##T##:##:##.###Z";
    let digit = |b: u8, p: u8| if p == b'#' { b.is_ascii_digit() } else { b == p };
    if text.len() != shape.len() || !text.bytes().zip(shape).all(|(b, &p)| digit(b, p)) {
        return None;
    }
    let part = |from: usize, to: usize| text[from..to].parse::<u64>().ok();
    let (year, month, day) = (part(0, 4)?, part(5, 7)?, part(8, 10)?);
    if year < 1971 || !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    // Count years from March, so a leap day falls last.
    let (y, m) = if month > 2 { (year, month - 3) } else { (year - 1, month + 9) };
    let days = y * 365 + y / 4 - y / 100 + y / 400 + (m * 153 + 2) / 5 + day - 1 - 719_468;
    let seconds = days * 86400 + part(11, 13)? * 3600 + part(14, 16)? * 60 + part(17, 19)?;
    Some(seconds * 1000 + part(20, 23)?)
}

fn now() -> Result<u64, ()> {
    let since = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| ())?;
    Ok(since.as_millis() as u64)
}

/// The issued grant and its only list row must agree on one read session
/// that ends within fifteen minutes.
fn expected(raw: &[u8], rows: &[Value], asked: u64, now: u64) -> Result<String, ()> {
    split_grant(raw)?;
    let grant: Value = serde_json::from_slice(raw).map_err(|_| ())?;
    let ends = grant["expiresAt"].as_str().and_then(utc).ok_or(())?;
    let [row] = rows else { return Err(()) };
    if ends <= asked
        || ends > now + 15 * 60_000
        || ["sessionId", "method", "scopes", "expiresAt"]
            .iter()
            .any(|key| row[key].is_null() || row[key] != grant[key])
    {
        return Err(());
    }
    Ok(row["sessionId"].as_str().ok_or(())?.to_owned())
}

struct Home(PathBuf);
impl Drop for Home {
    fn drop(&mut self) {
        // A scanner can briefly hold a file the finished commands wrote.
        for _ in 0..5 {
            if fs::remove_dir_all(&self.0).is_ok() {
                return;
            }
            thread::sleep(Duration::from_millis(100));
        }
    }
}

/// Try T3's own session commands on an empty throwaway profile with no
/// server. Nothing is issued, listed or revoked on the user's profile.
pub fn rehearse(job: &Job, runtime: &Runtime) -> Result<(), ()> {
    let label = label()?;
    let folder = runtime.temp.join(label.replace(' ', "-"));
    fs::create_dir(&folder).map_err(|_| ())?;
    let home = Home(folder);
    let trial = runtime.private(&home.0);
    fs::create_dir(&trial.base).map_err(|_| ())?;
    let sessions = Sessions {
        job,
        runtime: &trial,
        label,
        trusted: None,
    };
    let asked = now()?;
    let raw = sessions.issue()?;
    let id = expected(&raw.0, &sessions.list()?, asked, now()?)?;
    sessions.revoke(&id)?;
    sessions.list()?.is_empty().then_some(()).ok_or(())
}

pub fn run(
    job: &Job,
    trusted: &Trusted,
    selection: &Selection,
    board: &Saved,
    entry: &Path,
    desktop: &Desktop,
) -> (Result<(), bool>, Option<&'static str>) {
    let mut outcome = Outcome::default();
    let result = connect(job, trusted, selection, board, entry, desktop, &mut outcome);
    (result, outcome.ended)
}

fn connect(
    job: &Job,
    trusted: &Trusted,
    selection: &Selection,
    board: &Saved,
    entry: &Path,
    desktop: &Desktop,
    outcome: &mut Outcome,
) -> Result<(), bool> {
    let label = label().map_err(|_| false)?;
    let runtime = trusted.runtime;
    let sessions = Sessions {
        job,
        runtime,
        label,
        trusted: Some(trusted),
    };
    let mut args = vec![entry.as_os_str().to_owned()];
    args.extend(
        [
            &selection.link,
            &selection.scope,
            &board.track,
            &board.mode,
            &board.breadth,
            &sessions.label,
        ]
        .map(OsString::from),
    );
    if job::background() {
        args.push("--background".into());
    }
    if !trusted.locks.unchanged() {
        return Err(false);
    }
    let mut worker = job
        .start(runtime.child(false, &args), true)
        .map_err(|_| false)?;
    let result = sessions.serve(&mut worker, desktop, outcome);
    drop(worker);
    if outcome.issued {
        if sessions.clear().is_err() {
            job::complain(
                "Read access could not be confirmed closed. Check T3 sessions or allow up to 15 minutes for expiry.",
            );
            return Err(true);
        }
        // A supervisor shows the last line as the reason, which the worker gave.
        if !job::background() {
            job::say("T3 read access released.");
        }
    }
    // An error is true when this already said what became of read access.
    if job::cancelled() && !job::disconnected() {
        Ok(())
    } else {
        result.map_err(|_| outcome.issued)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rehearsed_grant_must_be_one_short_read_session_listed_as_issued() {
        assert_eq!(utc("2024-02-29T23:59:59.999Z"), Some(1_709_251_199_999));
        assert_eq!(utc("2024-03-01T00:00:00.000Z"), Some(1_709_251_200_000));
        for bad in [
            "2026-12-21T16:19:01Z",
            "2026-13-21T16:19:01.000Z",
            "+026-12-21T16:19:01.000Z",
        ] {
            assert_eq!(utc(bad), None, "{bad}");
        }
        let grant = json!({"sessionId":"id-1","token":"secret","method":"bearer-access-token",
            "scopes":["orchestration:read"],"expiresAt":"2024-03-01T00:00:00.000Z"});
        let ends = 1_709_251_200_000;
        let asked = ends - 15 * 60_000;
        let mut row = grant.clone();
        row.as_object_mut().unwrap().remove("token");
        let check = |grant: &Value, rows: &[&Value], at| {
            let rows: Vec<_> = rows.iter().map(|&r| r.clone()).collect();
            expected(grant.to_string().as_bytes(), &rows, at, at)
        };
        assert_eq!(check(&grant, &[&row], asked), Ok("id-1".into()));
        // One millisecond too long, already over, unlisted and listed twice.
        assert!(check(&grant, &[&row], asked - 1).is_err());
        assert!(check(&grant, &[&row], ends).is_err());
        assert!(check(&grant, &[], asked).is_err());
        assert!(check(&grant, &[&row, &row], asked).is_err());
        for (key, value, always) in [
            ("sessionId", json!("id-2"), false),
            ("expiresAt", json!("2024-02-29T23:59:00.000Z"), false),
            ("method", json!("browser-session"), true),
            ("scopes", json!(["orchestration:read", "orchestration:operate"]), true),
        ] {
            let (mut wide, mut listed) = (grant.clone(), row.clone());
            listed[key] = value.clone();
            wide[key] = value;
            assert!(check(&grant, &[&listed], asked).is_err(), "{key}");
            // Agreement cannot excuse a wider scope or another method.
            assert_eq!(check(&wide, &[&listed], asked).is_err(), always, "{key}");
        }
    }

    #[test]
    fn a_pairing_line_carries_only_the_named_ids() {
        let line = json!({"session":"t3-ab","native":"id-1","environmentId":"env","threadId":"thread:1"});
        let read = |line: &Value| pairing(&line.to_string());
        let seen = |line: &Value| serde_json::from_str::<Value>(&read(line).unwrap()).unwrap();
        assert_eq!(seen(&line), line);
        let mut unnamed = line.clone();
        unnamed["native"] = Value::Null;
        assert_eq!(seen(&unnamed), unnamed);
        for (key, bad) in [
            ("token", json!("secret")),
            ("session", json!("someone-else")),
            ("native", json!("two words")),
            ("threadId", Value::Null),
        ] {
            let mut changed = line.clone();
            changed[key] = bad;
            assert!(read(&changed).is_none(), "{key}");
        }
    }

    // The controller's own code against the installed CLI. No running server
    // is contacted and the user's T3 profile is not read.
    #[test]
    #[ignore = "requires T3 Code (Nightly) and Node.js 26 installed"]
    fn installed_session_commands_pass_on_an_empty_profile() {
        let runtime = crate::runtime::tests::installed();
        let temp = &runtime.temp;
        let left = || {
            fs::read_dir(temp)
                .unwrap()
                .flatten()
                .filter(|e| e.file_name().to_string_lossy().starts_with("AskerDo-board-"))
                .count()
        };
        let before = left();
        let job = Job::unattended().unwrap();
        let started = Instant::now();
        rehearse(&job, &runtime).expect("the session commands AskerDo uses");
        println!("Session commands passed in {} ms", started.elapsed().as_millis());
        assert_eq!(left(), before);
        // Commands that fail outright are refused as well.
        let mut broken = runtime.clone();
        broken.bin = runtime.bin.with_file_name("missing.mjs");
        assert!(rehearse(&job, &broken).is_err());
        assert_eq!(left(), before);
    }
}
