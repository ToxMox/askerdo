//! AskerDo for T3 Code as one file that can carry a Windows signature. Behind the program lie one line of facts and
//! a zip. It checks the zip, unpacks it with Windows' own tar into the user's AskerDo folder, runs the setup in it
//! and tidies up. It does what the .cmd in files.mjs does, in the same words.
use std::env;
use std::ffi::{OsStr, OsString, c_void};
use std::fs::{self, File};
use std::io::{Read, Seek, SeekFrom, Write};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::ptr::{null, null_mut};
use std::time::Duration;

const NEED: u64 = 1500 << 20;
const AGAIN: &str = "Copy it again from where you got it";
const UNCHANGED: &str = "Nothing was installed or changed.";

#[link(name = "kernel32", kind = "raw-dylib")]
unsafe extern "system" {
    fn GetConsoleProcessList(list: *mut u32, count: u32) -> u32;
    fn SetConsoleTitleW(title: *const u16) -> i32;
    fn SetConsoleCtrlHandler(handler: Option<unsafe extern "system" fn(u32) -> i32>, add: i32) -> i32;
    fn GetDiskFreeSpaceExW(folder: *const u16, free: *mut u64, total: *mut u64, all: *mut u64) -> i32;
    fn GetSystemDirectoryW(buffer: *mut u16, size: u32) -> u32;
}

#[link(name = "bcrypt", kind = "raw-dylib")]
unsafe extern "system" {
    fn BCryptCreateHash(algorithm: *mut c_void, hash: *mut *mut c_void, object: *mut u8, size: u32,
        secret: *const u8, length: u32, flags: u32) -> i32;
    fn BCryptHashData(hash: *mut c_void, data: *const u8, length: u32, flags: u32) -> i32;
    fn BCryptFinishHash(hash: *mut c_void, out: *mut u8, length: u32, flags: u32) -> i32;
}
/// Windows' ready handle for SHA-256 (BCRYPT_SHA256_ALG_HANDLE).
const SHA256: usize = 0x41;

fn say(text: &str) {
    let _ = writeln!(std::io::stdout(), "{text}");
}

fn wide(text: &OsStr) -> Vec<u16> {
    text.encode_wide().chain([0]).collect()
}

/// Where the program ends and the package begins. A signature comes after both.
fn end_of_program(file: &mut File) -> Option<u64> {
    let mut head = [0u8; 4096];
    file.read_exact(&mut head).ok()?;
    let word = |at: usize| Some(u16::from_le_bytes(head.get(at..at + 2)?.try_into().ok()?) as usize);
    let long = |at: usize| Some(u32::from_le_bytes(head.get(at..at + 4)?.try_into().ok()?) as u64);
    let pe = long(60)? as usize;
    let table = pe + 24 + word(pe + 20)?;
    (0..word(pe + 6)?).map(|i| Some(long(table + i * 40 + 16)? + long(table + i * 40 + 20)?)).try_fold(0, |end, one| Some(end.max(one?)))
}

/// The size and checksum of the zip, and where it starts.
fn facts(file: &mut File) -> Option<(u64, String, u64)> {
    let at = end_of_program(file)?;
    file.seek(SeekFrom::Start(at)).ok()?;
    let mut bytes = Vec::new();
    file.take(4096).read_to_end(&mut bytes).ok()?;
    let end = bytes.iter().position(|b| *b == b'\n')?;
    let line = std::str::from_utf8(&bytes[..end]).ok()?.strip_prefix("rem askerdo-package ")?;
    let after = |key: &str| line.split_once(key).map(|(_, rest)| rest);
    let size = after("\"size\":")?.split([',', '}']).next()?.parse().ok()?;
    let sha256 = after("\"sha256\":\"")?.split('"').next()?.to_owned();
    Some((size, sha256, at + end as u64 + 1))
}

/// Copies the zip out of this file and gives its checksum.
fn copy_out(file: &mut File, from: u64, size: u64, to: &Path) -> std::io::Result<String> {
    let mut hash = null_mut();
    let failed = || std::io::Error::other("Windows could not make a checksum.");
    // SAFETY: a null object lets Windows keep the hash itself. The handle is used by this function alone.
    if unsafe { BCryptCreateHash(SHA256 as *mut c_void, &mut hash, null_mut(), 0, null(), 0, 0) } != 0 {
        return Err(failed());
    }
    file.seek(SeekFrom::Start(from))?;
    let (mut left, mut zip, mut buffer) = (size, File::create(to)?, vec![0u8; 1 << 20]);
    while left > 0 {
        let part = left.min(buffer.len() as u64) as usize;
        file.read_exact(&mut buffer[..part])?;
        // SAFETY: the buffer holds the bytes just read.
        if unsafe { BCryptHashData(hash, buffer.as_ptr(), part as u32, 0) } != 0 {
            return Err(failed());
        }
        zip.write_all(&buffer[..part])?;
        left -= part as u64;
    }
    let mut out = [0u8; 32];
    // SAFETY: a SHA-256 is 32 bytes.
    if unsafe { BCryptFinishHash(hash, out.as_mut_ptr(), 32, 0) } != 0 {
        return Err(failed());
    }
    Ok(out.iter().map(|b| format!("{b:02x}")).collect())
}

fn system(name: &str) -> PathBuf {
    let mut buffer = [0u16; 260];
    // SAFETY: the buffer is as long as it says. A result past its end means it was not filled.
    let n = unsafe { GetSystemDirectoryW(buffer.as_mut_ptr(), 260) } as usize;
    PathBuf::from(OsString::from_wide(&buffer[..n.min(260)])).join(name)
}

/// Checks this file and unpacks it into `stage`, or says why it cannot.
fn unpack(me: &Path, stage: &Path) -> Result<(), String> {
    let base = stage.ancestors().find(|p| p.is_dir()).unwrap_or(stage);
    let mut free = 0;
    // SAFETY: a terminated path and one number to fill. An answer Windows does not give stops nothing here.
    if unsafe { GetDiskFreeSpaceExW(wide(base.as_os_str()).as_ptr(), &mut free, null_mut(), null_mut()) } != 0 && free < NEED {
        return Err("This needs 1.5 GB free on the drive of your Windows user while it works. Free some space, then run it again.".into());
    }
    say("Checking the package...");
    let cut = || format!("This package is incomplete. {AGAIN}, then run it again.");
    let mut file = File::open(me).map_err(|e| format!("This file could not be read. {e}"))?;
    let (size, sha256, from) = facts(&mut file).ok_or_else(cut)?;
    if file.metadata().map_or(0, |m| m.len()) < from.saturating_add(size) {
        return Err(cut());
    }
    let place = |e: std::io::Error| format!("The package could not be unpacked to {}. {e}", stage.display());
    let zip = stage.join("payload.zip");
    fs::create_dir_all(stage).map_err(place)?;
    if copy_out(&mut file, from, size, &zip).map_err(place)? != sha256 {
        return Err(format!("This package is damaged or was changed after it was made. {AGAIN}. If it fails again, ask whoever gave it to you for a new one."));
    }
    say("Unpacking...");
    // Run in the folder itself, so no letter of the user's name has to pass through tar.
    let done = Command::new(system("tar.exe")).args(["-xf", "payload.zip"]).current_dir(stage).stdin(Stdio::null()).output().map_err(place)?;
    if !done.status.success() {
        return Err(place(std::io::Error::other(String::from_utf8_lossy(&done.stderr).trim().to_owned())));
    }
    fs::remove_file(&zip).map_err(place)
}

/// Ctrl+C is the setup's to answer. This one stays to tidy up after it.
unsafe extern "system" fn leave_it(event: u32) -> i32 {
    (event < 2) as i32
}

fn run(args: &[OsString]) -> i32 {
    let (Ok(me), Some(local)) = (env::current_exe(), env::var_os("LOCALAPPDATA")) else {
        say("Windows did not say where this file or your user's folder is.");
        say(UNCHANGED);
        return 1;
    };
    let home = Path::new(&local).join("AskerDo-T3");
    let first = args.first().map(|a| a.to_string_lossy().to_lowercase()).unwrap_or_default();
    if !(first.is_empty() || first == "install" || first == "check" || first.starts_with("--")) {
        let installed = home.join("askerdo-t3.cmd");
        if !installed.exists() {
            say("AskerDo for T3 is not installed for this Windows user, so there is nothing to change.");
            say("Run this file on its own to install it.");
            return 1;
        }
        return Command::new(installed).args(args).status().ok().and_then(|s| s.code()).unwrap_or(1);
    }
    let work = home.join("work");
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.subsec_nanos());
    let stage = work.join(format!("{}{now}", std::process::id()));
    let code = match unpack(&me, &stage) {
        Err(why) => {
            say(&format!("\n{why}\n{UNCHANGED}"));
            1
        }
        Ok(()) => {
            // SAFETY: the handler only looks at its argument. Unlike ignoring, it does not pass on to the setup.
            unsafe { SetConsoleCtrlHandler(Some(leave_it), 1) };
            let setup = Command::new(stage.join(r"node\node.exe")).arg(stage.join(r"app\integration\t3\install\setup.mjs"))
                .args(args).arg("--stage").arg(&stage).env("PACKAGE", &me).env_remove("PSModulePath").status();
            match setup {
                Ok(status) => status.code().unwrap_or(1),
                Err(e) => {
                    say(&format!("\nThe setup in this package could not start. {e}\n{UNCHANGED}"));
                    1
                }
            }
        }
    };
    // A scanner can still hold a file it is reading.
    for _ in 0..10 {
        if fs::remove_dir_all(&stage).is_ok() || !stage.exists() {
            break;
        }
        std::thread::sleep(Duration::from_millis(300));
    }
    // Only when nothing else is in them.
    let _ = fs::remove_dir(&work);
    let _ = fs::remove_dir(&home);
    code
}

fn main() {
    let args: Vec<_> = env::args_os().skip(1).collect();
    // SAFETY: one terminated string, and a list with room for the two numbers it is said to have.
    let alone = unsafe {
        SetConsoleTitleW(wide(OsStr::new("AskerDo for T3")).as_ptr());
        GetConsoleProcessList([0; 2].as_mut_ptr(), 2) == 1
    };
    let code = run(&args);
    // Started with a double click, its window would close before anyone read it.
    if alone && args.is_empty() && std::io::IsTerminal::is_terminal(&std::io::stdin()) {
        say("\nPress Enter to close this window.");
        let _ = std::io::stdin().read_line(&mut String::new());
    }
    std::process::exit(code);
}
