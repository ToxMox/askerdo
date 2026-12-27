// This operation runs in the terminal that requested it or, with --background,
// under a supervisor that holds its stdin open. There is no tray startup, store
// discovery or shortcut registration.
#![cfg(any(windows, target_os = "macos"))]
mod desktop;
mod job;
mod package;
mod process;
mod runtime;
mod saved;
mod selection;
#[cfg_attr(windows, path = "windows.rs")]
#[cfg_attr(target_os = "macos", path = "mac.rs")]
mod system;
mod transport;

use std::io::{self, BufRead, IsTerminal, Read, Write};
use std::time::{Duration, Instant};

use runtime::Trusted;

const MANIFEST: Option<&str> = option_env!("ASKERDO_T3_PACKAGE");
const SELECTION: &str = "The thread or request changed. Review it again in AskerDo.";
const PACKAGE: &str = "AskerDo could not verify this installation. Check the selected local build.";
const DESKTOP: &str = "The local T3 server changed. Open a new connection in the original desktop.";
const COMMANDS: &str = "The session commands in this T3 Code version did not pass AskerDo's check. Reconnect to try again. If this repeats, update AskerDo.";
const PREFLIGHT: &str = "The finish client could not be verified. No read access was requested.";
const SESSION: &str = "This connection ended. Any T3 read session expires independently. Check the original thread before trying again.";
// After a saved board's own release report, so it adds no claim about read access.
const ENDED: &str = "This connection ended. Check the original thread before trying again.";

fn confirmed(input: impl Read) -> bool {
    let mut answer = Vec::new();
    matches!(
        io::BufReader::new(input.take(10)).read_until(b'\n', &mut answer),
        Ok(7 | 8)
    ) && matches!(answer.as_slice(), b"REVIEW\n" | b"REVIEW\r\n")
}

fn approve(finish: &selection::Finish) -> bool {
    println!(
        "Review the finish of Codex request {} once?",
        &finish.request[..12]
    );
    println!(
        "T3 grants local environment read access for {} minutes even if you close this terminal.",
        finish.minutes
    );
    println!("The check is limited to this request. It cannot renew access or start a new turn.");
    println!(
        "A trusted Stop hook in Codex must already exist. This check cannot verify trust."
    );
    print!("Type REVIEW to allow this, or press Enter to cancel. ");
    if io::stdout().flush().is_err() {
        return false;
    }
    // A Ctrl+C while waiting for input must retire the terminal even
    // when the console driver never completes its pending line read.
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    std::thread::spawn(move || {
        let _ = tx.send(confirmed(io::stdin().lock()));
    });
    while !job::cancelled() {
        match rx.recv_timeout(std::time::Duration::from_millis(75)) {
            Ok(answer) => return answer,
            Err(std::sync::mpsc::RecvTimeoutError::Timeout) => (),
            Err(_) => break,
        }
    }
    false
}

/// Why a supervised run ended, for a message no worker already explained. An update or a repair on
/// this PC cures `blocked`, so it is never `refused`, which makes the supervisor forget the chat.
fn reason(message: &str) -> &'static str {
    if [SELECTION, PACKAGE].contains(&message)
        || runtime::BLOCKED.contains(&message)
        || system::BLOCKED.contains(&message)
        || desktop::BLOCKED.contains(&message)
    {
        "blocked"
    } else if message == DESKTOP
        || runtime::AWAY.contains(&message)
        || desktop::AWAY.contains(&message)
    {
        "offline"
    } else {
        "failed"
    }
}

fn run(ended: &mut Option<&'static str>) -> Result<(), &'static str> {
    let manifest = MANIFEST.ok_or(PACKAGE)?;
    let (kind, pin) = package::identity(manifest).map_err(|_| PACKAGE)?;
    let vars: Vec<_> = std::env::vars_os().collect();
    let selected =
        selection::parse(kind, pin, &vars, job::background()).map_err(|_| SELECTION)?;
    let runtime = runtime::Runtime::load()?;
    if job::background() {
        desktop::running(&runtime.base, &runtime.app)?;
    }
    let exe = std::env::current_exe().map_err(|_| PACKAGE)?;
    let mut locks = package::Locks::new();
    package::verify(&mut locks, &runtime.local, &exe, manifest).map_err(|_| PACKAGE)?;
    let version = runtime.lock(&mut locks)?;
    let root = exe.parent().ok_or(PACKAGE)?;
    let entry = package::hosted(
        root,
        if selected.saved.is_some() {
            package::BOARD
        } else {
            package::FINISH
        },
    );
    let inspect = || {
        desktop::inspect(
            &runtime.base,
            &runtime.app,
            &version,
            &selected.environment,
            runtime.host.as_deref(),
            runtime.port.as_deref(),
        )
    };
    let first = inspect()?;
    let peer = first
        .pin(&runtime.base, &runtime.app)
        .map_err(|_| DESKTOP)?;
    let job = if job::background() {
        job::Job::unattended()
    } else {
        job::Job::own_terminal()
    };
    let job = job
        .map_err(|_| "This terminal cannot supervise the selected operation.")?;
    if runtime.unreviewed(&version) {
        job::say(&format!("Checking T3 Code {version} before connecting."));
        saved::rehearse(&job, &runtime).map_err(|_| COMMANDS)?;
    }
    if let Some(finish) = &selected.finish {
        process::preflight(&job, &runtime, &selected, finish, &entry, &first.origin)
            .map_err(|_| PREFLIGHT)?;
        if !approve(finish) || job::cancelled() {
            println!("Cancelled. No read session requested.");
            return Ok(());
        }
    }
    if first != inspect()? || peer.check().is_err() {
        return Err(DESKTOP);
    }
    if let Some(board) = &selected.saved {
        job::say("Connecting this thread on your configured board.");
        let trusted = Trusted {
            runtime: &runtime,
            locks: &locks,
            version: &version,
        };
        let (result, why) = saved::run(&job, &trusted, &selected, board, &entry, &first);
        *ended = why;
        return result.map_err(|told| if told { ENDED } else { SESSION });
    }
    let finish = selected.finish.as_ref().ok_or(SELECTION)?;
    runtime.still(&locks, &version).map_err(|_| DESKTOP)?;
    process::run(&job, &runtime, &selected, finish, &entry, peer).map_err(|_| SESSION)
}

// T3 closes the terminal with its text when this process exits. Every file
// lock is already released. Ctrl+C or closing the terminal ends this sooner.
fn leave_reason() {
    println!("No read access was requested. Press Ctrl+C to close this terminal.");
    let end = Instant::now() + Duration::from_secs(300);
    while !job::cancelled() && io::stdout().is_terminal() && Instant::now() < end {
        std::thread::sleep(Duration::from_millis(100));
    }
}

// The contract's last line. The grant and every file lock are already released.
fn supervised() -> ! {
    job::supervise();
    let mut ended = None;
    let result = run(&mut ended);
    let why = if job::stopped() {
        "stopped"
    } else if job::disconnected() {
        "offline"
    } else {
        ended.unwrap_or_else(|| result.err().map_or("failed", reason))
    };
    if why != "stopped"
        && ended.is_none()
        && let Err(message) = result
    {
        job::say(message);
    }
    job::line(&format!("ended {why}"));
    std::process::exit(if why == "stopped" { 0 } else { 1 });
}

fn main() {
    let args: Vec<_> = std::env::args_os().skip(1).collect();
    if args == ["--background"] {
        supervised();
    }
    if !io::stdin().is_terminal() || !io::stdout().is_terminal() || !io::stderr().is_terminal() {
        std::process::exit(1);
    }
    let result = if args.is_empty() {
        run(&mut None)
    } else {
        Err(SELECTION)
    };
    if let Err(message) = result {
        if job::cancelled() && !job::disconnected() {
            println!("Stopped. Any issued T3 read session expires independently.");
            return;
        }
        eprintln!("{message}");
        if message != SESSION && message != ENDED {
            leave_reason();
        }
        std::process::exit(if message == SELECTION { 2 } else { 1 });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn approval_is_exact_and_an_incomplete_line_cannot_arm() {
        for input in ["REVIEW\n", "REVIEW\r\n"] {
            assert!(confirmed(input.as_bytes()));
        }
        for input in [
            "",
            "\n",
            "REVIEW",
            "review\n",
            "REVIEW \n",
            "REVIEWx\n",
            " REVIEW\n",
            "REVIEW\r",
            "y\n",
        ] {
            assert!(!confirmed(input.as_bytes()));
        }
    }
}
