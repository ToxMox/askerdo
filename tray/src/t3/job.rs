//! The terminal, or a supervisor's stdin pipe, is our lifetime boundary. Each
//! invocation creates a private job before starting any children. No shared session.
use crate::system;
use std::io::{self, IsTerminal, Read, Write};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread::{self, sleep};
use std::time::{Duration, Instant};

/// Set by the system's own stop signals too.
pub static STOP: AtomicBool = AtomicBool::new(false);
static DISCONNECTED: AtomicBool = AtomicBool::new(false);
static MONITOR: AtomicBool = AtomicBool::new(false);
static BACKGROUND: AtomicBool = AtomicBool::new(false);

/// Run for a supervisor instead of a terminal. The end of stdin stops this
/// process, so none outlives a supervisor that died.
pub fn supervise() {
    BACKGROUND.store(true, Ordering::Release);
    thread::spawn(|| {
        let mut input = io::stdin().lock();
        let mut bytes = [0; 256];
        loop {
            match input.read(&mut bytes) {
                Ok(n) if n > 0 => (),
                Err(e) if e.kind() == io::ErrorKind::Interrupted => (),
                _ => break,
            }
        }
        STOP.store(true, Ordering::Release);
    });
}

/// Ctrl+C, a closed terminal or a supervisor that went away.
pub fn stopped() -> bool {
    STOP.load(Ordering::Acquire)
}

pub fn background() -> bool {
    BACKGROUND.load(Ordering::Acquire)
}

/// One contract line. A closed pipe must never panic before the grant is revoked.
pub fn line(text: &str) {
    let mut out = io::stdout().lock();
    let _ = writeln!(out, "{text}").and_then(|()| out.flush());
}

/// Tell the person at the terminal, or the supervisor's status.
pub fn say(text: &str) {
    if background() {
        line(&format!("status {text}"));
    } else {
        println!("{text}");
    }
}

pub fn complain(text: &str) {
    if background() {
        say(text);
    } else {
        eprintln!("{text}");
    }
}

pub fn disconnected() -> bool {
    DISCONNECTED.load(Ordering::Acquire)
}

pub fn connection_lost() {
    DISCONNECTED.store(true, Ordering::Release);
}

pub fn cancelled() -> bool {
    stopped()
        || disconnected()
        || (MONITOR.load(Ordering::Acquire)
            && (!io::stdin().is_terminal() || !io::stdout().is_terminal()))
}

pub struct Job(system::Job);

impl Job {
    pub fn own_terminal() -> Result<Self, ()> {
        let job = Self(system::Job::create()?);
        MONITOR.store(true, Ordering::Release);
        Ok(job)
    }

    /// The same job for a process with no terminal to watch.
    pub fn unattended() -> Result<Self, ()> {
        system::Job::create().map(Self)
    }

    pub fn start(&self, command: Command, input: bool) -> Result<Process, ()> {
        if cancelled() {
            return Err(());
        }
        self.spawn(command, input)
    }

    // Session cleanup must still run when Ctrl+C has stopped the worker.
    pub fn cleanup(&self, command: Command) -> Result<Process, ()> {
        self.spawn(command, false)
    }

    fn spawn(&self, mut command: Command, input: bool) -> Result<Process, ()> {
        system::apart(&mut command);
        let child = command
            .stdin(if input { Stdio::piped() } else { Stdio::null() })
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|_| ())?;
        let owned = Process(child);
        // The worker cannot receive a credential until its membership has
        // been checked.
        self.0.holds(&owned.0).then_some(owned).ok_or(())
    }
}

pub struct Process(pub Child);

impl Process {
    pub fn wait(&mut self, deadline: Instant) -> Result<(), ()> {
        self.wait_until(deadline, false)
    }

    pub fn wait_until(&mut self, deadline: Instant, cleanup: bool) -> Result<(), ()> {
        while (cleanup || !cancelled()) && Instant::now() < deadline {
            if let Some(status) = self.0.try_wait().map_err(|_| ())? {
                return status.success().then_some(()).ok_or(());
            }
            sleep(Duration::from_millis(40));
        }
        Err(())
    }
}

impl Drop for Process {
    fn drop(&mut self) {
        // Both workers clean up when the private pipe goes away. Allow a
        // bounded grace period. No late response can start another child.
        let grace = self.0.stdin.take().is_some();
        let deadline = Instant::now() + Duration::from_millis(900);
        while matches!(self.0.try_wait(), Ok(None)) {
            if !grace || Instant::now() >= deadline {
                system::end(&mut self.0);
                let _ = self.0.wait();
                break;
            }
            sleep(Duration::from_millis(30));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // The stop flag is global, so the supervised side runs in its own process.
    #[test]
    #[ignore = "started by the test below"]
    fn supervised_child() {
        supervise();
        let end = Instant::now() + Duration::from_secs(20);
        while !cancelled() {
            assert!(Instant::now() < end, "still running without a supervisor");
            sleep(Duration::from_millis(20));
        }
    }

    #[test]
    fn a_background_helper_runs_until_its_stdin_closes() {
        let mut command = Command::new(std::env::current_exe().unwrap());
        system::apart(&mut command);
        let mut child = command
            .args(["job::tests::supervised_child", "--exact", "--ignored"])
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let mut pipe = child.stdin.take().unwrap();
        pipe.write_all(b"ignored\n").unwrap();
        sleep(Duration::from_millis(700));
        assert!(child.try_wait().unwrap().is_none());
        drop(pipe);
        let started = Instant::now();
        assert!(child.wait().unwrap().success());
        assert!(started.elapsed() < Duration::from_secs(5));
    }
}
