//! The finish check in its terminal. Keep the grant in this process and send
//! only its scope, expiry and a placeholder through the child's lifetime pipe.
use crate::job::{Job, Process, cancelled};
use crate::runtime::Runtime;
use crate::selection::{Finish, Selection};
use crate::system::Moment;
use crate::{desktop::Peer, transport::Channel};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::Path;
use std::sync::mpsc::{Receiver, RecvTimeoutError, sync_channel};
use std::thread;
use std::time::{Duration, Instant};

type Checked<T> = Result<T, ()>;

fn receive<T>(rx: &Receiver<T>, until: Instant) -> Checked<T> {
    loop {
        let left = until.saturating_duration_since(Instant::now());
        if cancelled() || left.is_zero() {
            return Err(());
        }
        match rx.recv_timeout(left.min(Duration::from_millis(100))) {
            Ok(value) => return Ok(value),
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => return Err(()),
        }
    }
}

fn after(seconds: u64) -> Instant {
    Instant::now() + Duration::from_secs(seconds)
}

const LIMIT: usize = 16_384;

struct Grant(Vec<u8>);

impl Drop for Grant {
    fn drop(&mut self) {
        // Release our copy as soon as credential validation finishes.
        self.0.fill(0);
    }
}

fn read_grant(input: impl Read) -> Checked<Grant> {
    let mut bytes = Grant(Vec::with_capacity(LIMIT + 1));
    input
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes.0)
        .map_err(|_| ())?;
    if bytes.0.is_empty()
        || bytes.0.len() > LIMIT
        || bytes.0.contains(&0)
        || std::str::from_utf8(&bytes.0).is_err()
    {
        return Err(());
    }
    // The channel validates the exact read scope. The worker checks
    // the expiry and independently verifies the active conversation.
    Ok(bytes)
}

fn issue(job: &Job, runtime: &Runtime, finish: &Finish) -> Checked<Grant> {
    let args = finish.issuer_args(&runtime.bin, &runtime.base);
    let mut issuer = job.start(runtime.child(true, &args), false)?;
    let output = issuer.0.stdout.take().ok_or(())?;
    let (tx, rx) = sync_channel(1);
    thread::spawn(move || {
        let _ = tx.send(read_grant(output));
    });
    // A late exit, even after apparently valid JSON, cannot authorize work.
    issuer.wait(after(20))?;
    receive(&rx, after(2))?
}

fn transfer(worker: &mut Process, session: Vec<u8>) -> Checked<()> {
    let mut write = worker.0.stdin.take().ok_or(())?;
    let (tx, rx) = sync_channel(1);
    thread::spawn(move || {
        if write.write_all(&session).is_ok()
            && write.write_all(&[0]).is_ok()
            && write.flush().is_ok()
        {
            drop(session);
            let _ = tx.send(write);
        }
    });
    // Keep this end open and silent until cancellation or retirement.
    worker.0.stdin = Some(receive(&rx, after(3))?);
    Ok(())
}

struct Lines(Receiver<Option<String>>);

impl Lines {
    fn open(child: &mut Process) -> Checked<Self> {
        let output = child.0.stdout.take().ok_or(())?;
        let (tx, rx) = sync_channel(2);
        thread::spawn(move || {
            let mut reader = BufReader::new(output);
            // Neither protocol has more than two lines. Bound the bytes too.
            for _ in 0..3 {
                let mut line = String::new();
                match reader.by_ref().take(513).read_line(&mut line) {
                    Ok(0) => {
                        let _ = tx.send(None);
                        return;
                    }
                    Ok(n) if n <= 512 && line.ends_with('\n') => {
                        line.pop();
                        if line.ends_with('\r') {
                            line.pop();
                        }
                        if tx.send(Some(line)).is_err() {
                            return;
                        }
                    }
                    _ => return,
                }
            }
        });
        Ok(Self(rx))
    }

    fn next(&self, until: Instant) -> Checked<String> {
        receive(&self.0, until)?.ok_or(())
    }

    fn end(&self, child: &mut Process) -> Checked<()> {
        let until = after(3);
        child.wait(until)?;
        receive(&self.0, until)?.is_none().then_some(()).ok_or(())
    }
}

pub fn preflight(
    job: &Job,
    runtime: &Runtime,
    selection: &Selection,
    finish: &Finish,
    entry: &Path,
    origin: &str,
) -> Checked<()> {
    let args = finish.worker_args(selection, entry, origin, true);
    let mut probe = job.start(runtime.child(false, &args), false)?;
    let output = Lines::open(&mut probe)?;
    if output.next(after(15))? != "ready" {
        return Err(());
    }
    output.end(&mut probe)
}

fn review(output: Lines, worker: &mut Process, until: Instant) -> Checked<()> {
    if output.next(after(20))? != "armed" {
        return Err(());
    }
    println!("One review is ready. Keep this terminal open. Press Ctrl+C to cancel.");
    let status = output.next(until)?;
    output.end(worker)?;
    let message = match status.as_str() {
        "used" => "One reminder was issued. Delivery and continuation depend on Codex.",
        "spent" => "The review was used. Check the original turn to see whether Codex continued.",
        "cancelled" => "Review cancelled.",
        "expired" => "The review window expired.",
        "unavailable" => "The selected turn is no longer available for review.",
        _ => return Err(()),
    };
    println!("{message}");
    Ok(())
}

pub fn run(
    job: &Job,
    runtime: &Runtime,
    selection: &Selection,
    finish: &Finish,
    entry: &Path,
    peer: Peer,
) -> Checked<()> {
    let channel = Channel::bind(peer)?;
    let args = finish.worker_args(selection, entry, &channel.origin(), false);
    let mut worker = job.start(runtime.child(false, &args), true)?;
    let output = Lines::open(&mut worker)?;
    let session = issue(job, runtime, finish)?;
    // Only a supervision limit. T3 and the worker enforce the grant expiry.
    // Allow the full cleanup margin even if issuance took several seconds.
    let length = Duration::from_secs(u64::from(finish.minutes) * 60 + 20);
    let until = Instant::now() + length;
    if cancelled() || worker.0.try_wait().map_err(|_| ())?.is_some() {
        return Err(());
    }
    let (_lifetime, frame) = channel.arm(&worker.0, &session.0, Moment::now() + length)?;
    drop(session);
    if cancelled() {
        return Err(());
    }
    transfer(&mut worker, frame)?;
    review(output, &mut worker, until)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_credential_has_one_frame_with_a_hard_byte_limit() {
        assert!(read_grant(&b""[..]).is_err());
        assert!(read_grant(&[0xff][..]).is_err());
        assert!(read_grant(&b"a\0b"[..]).is_err());
        assert!(read_grant(&b"a\0"[..]).is_err());
        assert!(read_grant(vec![1; LIMIT + 1].as_slice()).is_err());
        assert_eq!(
            read_grant(vec![1; LIMIT].as_slice()).unwrap().0.len(),
            LIMIT
        );
    }

    #[test]
    fn a_timeout_never_uses_a_late_result() {
        let (tx, rx) = sync_channel(1);
        tx.send(1).unwrap();
        assert!(receive(&rx, Instant::now()).is_err());
        assert_eq!(receive(&rx, after(1)), Ok(1));
        drop(tx);
        assert!(receive(&rx, after(1)).is_err());
    }
}
