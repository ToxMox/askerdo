//! What the connector asks of macOS. windows.rs answers the same questions.
//!
//! Weaker here than on Windows, because macOS has no such thing:
//! - A file cannot be held against change. `Held` only sees that it was
//!   changed, so `verify_again` repeats every check before each grant.
//! - No job ends the children when this program is killed by force. The reader
//!   ends when its pipe closes, and a read grant lapses within 15 minutes.
//! - Another user's sockets are not listed. A connection still counts only when
//!   its server end belongs to the T3 process that was checked.
use crate::desktop::{Endpoint, State};
use crate::package::Locks;
use crate::runtime::{ALTERED, Build, DIFFERENT, MISSING, NIGHTLY, Runtime, checked, setting};
use objc2_core_foundation::{CFDictionary, CFNumber, CFRetained, CFString, CFType, CFURL};
use objc2_security::{
    SecCSFlags, SecCode, SecRequirement, SecStaticCode, kSecCSCheckAllArchitectures,
    kSecCSCheckNestedCode, kSecCSSigningInformation, kSecCSStrictValidate, kSecCodeInfoPList,
    kSecGuestAttributePid,
};
use std::ffi::{CStr, OsString, c_int, c_void};
use std::fs::{File, Metadata, OpenOptions};
use std::io;
use std::mem::{MaybeUninit, size_of};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpListener};
use std::os::fd::AsRawFd;
use std::os::unix::ffi::OsStringExt;
use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
use std::os::unix::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::ptr::{NonNull, null_mut};
use std::sync::atomic::Ordering;
use std::time::Duration;

pub const PROGRAM: &str = "AskerDoT3";
/// macOS lists a connection under its server only once the server accepts it.
pub const ACCEPTS_LATE: bool = true;
/// Names a throwaway profile keeps from this system.
pub const FIXED: [&str; 3] = ["PATH", "USER", "LOGNAME"];

const PROFILE: &str = "The AskerDo connector was started without this Mac user's own home folder.";
const NODE: &str =
    "Cannot verify the Node.js 26 that AskerDo installed. Run the AskerDo in T3 setup again.";
const TWICE: &str = "T3 Code (Nightly) is installed twice, in Applications and in your own Applications folder. Remove one, then reconnect.";
pub const BLOCKED: [&str; 3] = [PROFILE, NODE, TWICE];

static NIGHTLY_APP: Build = Build {
    app: "T3 Code (Nightly)",
    reviewed: NIGHTLY,
    fixed: None,
};

// Apple's own form for a Developer ID signature (Technical Note TN3127), with
// the identifier and the team in T3's and Node.js's published programs.
macro_rules! developer_id {
    ($identifier:literal, $team:literal) => {
        concat!(
            "anchor apple generic and identifier \"",
            $identifier,
            "\" and certificate 1[field.1.2.840.113635.100.6.2.6] exists",
            " and certificate leaf[field.1.2.840.113635.100.6.1.13] exists",
            " and certificate leaf[subject.OU] = \"",
            $team,
            "\""
        )
    };
}
const T3: &str = developer_id!("com.t3tools.t3code", "ARK85ZXQ4Z");
const NODEJS: &str = developer_id!("node", "HX7739G8FX");

/// Time that goes on while the Mac sleeps, as a grant's own expiry does. The
/// standard library's Instant stops then.
#[derive(Clone, Copy, PartialEq, PartialOrd)]
pub struct Moment(Duration);

impl Moment {
    pub fn now() -> Self {
        let mut time = libc::timespec {
            tv_sec: 0,
            tv_nsec: 0,
        };
        // SAFETY: the output lives through the call. This clock always exists.
        unsafe { libc::clock_gettime(libc::CLOCK_MONOTONIC, &mut time) };
        Self(Duration::new(time.tv_sec as u64, time.tv_nsec as u32))
    }

    pub fn elapsed(self) -> Duration {
        Self::now().0.saturating_sub(self.0)
    }
}

impl std::ops::Add<Duration> for Moment {
    type Output = Self;
    fn add(self, length: Duration) -> Self {
        Self(self.0 + length)
    }
}

/// A plain absolute name. Security warns that an embedded // or /../ can make
/// it misread a bundle.
pub fn local(path: &Path) -> Result<&str, ()> {
    let name = path.to_str().ok_or(())?;
    let inside = name.strip_prefix('/').ok_or(())?;
    if name.chars().any(char::is_control)
        || inside
            .trim_end_matches('/')
            .split('/')
            .any(|part| part == "." || part == ".." || (part.is_empty() && inside.len() > 1))
    {
        return Err(());
    }
    Ok(name)
}

pub fn checked_path(path: &Path) -> Result<(), ()> {
    let name = local(path)?;
    (name.len() == 1 || !name.ends_with('/'))
        .then_some(())
        .ok_or(())
}

/// Whether two paths name one place, whatever the case of their letters, as
/// the Mac's own disk takes them.
pub fn same_path(one: &Path, other: &Path) -> bool {
    match (local(one), local(other)) {
        (Ok(one), Ok(other)) => one.trim_end_matches('/').eq_ignore_ascii_case(other),
        _ => false,
    }
}

/// Only the name here. `hold` asks each opened file for its volume.
pub fn on_local_drive(path: &Path) -> Result<(), ()> {
    local(path).map(|_| ())
}

fn identity(info: &Metadata) -> [i64; 7] {
    [
        info.dev() as i64,
        info.ino() as i64,
        info.size() as i64,
        info.mtime(),
        info.mtime_nsec(),
        info.ctime(),
        info.ctime_nsec(),
    ]
}

/// A file or folder as it was when it was opened. It can still be changed, and
/// a change of its bytes always moves the time this compares.
pub struct Held {
    file: File,
    path: PathBuf,
    directory: bool,
    was: [i64; 7],
}

impl Held {
    pub fn file(&self) -> &File {
        &self.file
    }

    pub fn unchanged(&self) -> bool {
        self.path.symlink_metadata().is_ok_and(|info| {
            // What a folder holds may change. It has to stay the same folder.
            let parts = if self.directory { 2 } else { 7 };
            identity(&info)[..parts] == self.was[..parts]
        })
    }
}

pub fn hold(path: &Path, directory: bool) -> Result<Held, ()> {
    let kind = if directory { libc::O_DIRECTORY } else { 0 };
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK | kind)
        .open(path)
        .map_err(|_| ())?;
    let info = file.metadata().map_err(|_| ())?;
    if info.is_dir() != directory || (!directory && (!info.is_file() || info.nlink() != 1)) {
        return Err(());
    }
    let mut name = [0u8; libc::PATH_MAX as usize];
    let mut volume = MaybeUninit::<libc::statfs>::zeroed();
    // SAFETY: file owns the descriptor through both queries. F_GETPATH fills
    // at most PATH_MAX bytes with a terminated name. All zeros is a valid statfs.
    let volume = unsafe {
        if libc::fcntl(file.as_raw_fd(), libc::F_GETPATH, name.as_mut_ptr()) == -1
            || libc::fstatfs(file.as_raw_fd(), volume.as_mut_ptr()) == -1
        {
            return Err(());
        }
        volume.assume_init()
    };
    let name = CStr::from_bytes_until_nul(&name).map_err(|_| ())?;
    // A linked folder on the way, or a network drive, is refused.
    if !name
        .to_bytes()
        .eq_ignore_ascii_case(local(path)?.as_bytes())
        || volume.f_flags & libc::MNT_LOCAL as u32 == 0
    {
        return Err(());
    }
    Ok(Held {
        path: path.to_owned(),
        directory,
        was: identity(&info),
        file,
    })
}

// CommonCrypto/CommonDigest.h, part of the system library.
unsafe extern "C" {
    fn CC_SHA256(data: *const c_void, length: u32, digest: *mut u8) -> *mut u8;
}

pub fn sha256_digest(bytes: &[u8]) -> Result<[u8; 32], ()> {
    let length = u32::try_from(bytes.len()).map_err(|_| ())?;
    let mut digest = [0u8; 32];
    // SAFETY: both slices live for the call and their byte counts are exact.
    let done = unsafe { CC_SHA256(bytes.as_ptr().cast(), length, digest.as_mut_ptr()) };
    (!done.is_null()).then_some(digest).ok_or(())
}

/// One process, told from a later one with the same number by its start time.
pub struct Owner {
    pid: c_int,
    started: u64,
}

/// When a running process started, in microseconds. None for one that ended.
fn started(pid: c_int) -> Option<u64> {
    let size = size_of::<libc::proc_bsdinfo>() as c_int;
    let mut info = MaybeUninit::<libc::proc_bsdinfo>::zeroed();
    // SAFETY: the buffer has the size passed. The structure holds only
    // integers, so every bit pattern is valid. Zero asks for no zombies.
    let info = unsafe {
        let buffer = info.as_mut_ptr().cast();
        if libc::proc_pidinfo(pid, libc::PROC_PIDTBSDINFO, 0, buffer, size) != size {
            return None;
        }
        info.assume_init()
    };
    (info.pbi_status != libc::SZOMB && info.pbi_start_tvsec != 0)
        .then_some(info.pbi_start_tvsec * 1_000_000 + info.pbi_start_tvusec)
}

impl Owner {
    pub fn open(pid: u32) -> Result<Self, ()> {
        let pid = c_int::try_from(pid).map_err(|_| ())?;
        let started = started(pid).ok_or(())?;
        Ok(Self { pid, started })
    }

    pub fn of_child(child: &Child) -> Result<Self, ()> {
        Self::open(child.id())
    }

    pub fn alive(&self) -> Result<(), ()> {
        (started(self.pid) == Some(self.started))
            .then_some(())
            .ok_or(())
    }

    pub fn child_alive(&self) -> bool {
        self.alive().is_ok()
    }

    fn image(&self) -> Result<PathBuf, ()> {
        let mut name = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        // SAFETY: the buffer has the size passed and the result is its length.
        let length =
            unsafe { libc::proc_pidpath(self.pid, name.as_mut_ptr().cast(), name.len() as u32) };
        name.truncate(usize::try_from(length).map_err(|_| ())?);
        (!name.is_empty())
            .then(|| OsString::from_vec(name).into())
            .ok_or(())
    }

    /// Known to run some other program. False when that cannot be read.
    pub fn is_other(&self, app: &Path) -> bool {
        self.image().is_ok_and(|image| !same_path(&image, app)) && self.alive().is_ok()
    }

    /// When the process started, once it is known to run this program with
    /// T3's own signature. The start time is read again after both.
    pub fn runs(&self, app: &Path) -> Result<u64, ()> {
        if !same_path(&self.image()?, app) {
            return Err(());
        }
        signed_process(self.pid, T3)?;
        self.alive()?;
        Ok(self.started)
    }
}

// sys/proc_info.h: struct socket_fdinfo and what is in it, which the libc
// crate leaves out. Only the named fields are read.
#[repr(C)]
#[derive(Clone, Copy)]
struct SocketFd {
    file_and_stat: [u64; 20],
    socket: u64,
    _pcb: u64,
    _kind: c_int,
    _protocol: c_int,
    _family: c_int,
    _state: [u16; 8],
    _mark: u32,
    _buffers: [u32; 12],
    proto: c_int,
    _reserved: u32,
    foreign_port: c_int,
    local_port: c_int,
    _generation: u64,
    _flags: [u32; 2],
    version: u8,
    _ttl: u8,
    _reserved_2: u32,
    foreign: [u8; 16],
    local: [u8; 16],
    _hops: [u32; 4],
    state: c_int,
    _rest: [u32; 111],
}
const SOCKET_SIZE: usize = 792;
const _: () = assert!(size_of::<SocketFd>() == SOCKET_SIZE);
const _: () = assert!(std::mem::offset_of!(SocketFd, proto) == 256);
const _: () = assert!(std::mem::offset_of!(SocketFd, version) == 288);
const _: () = assert!(std::mem::offset_of!(SocketFd, state) == 344);
const PROC_PIDFDSOCKETINFO: c_int = 3;
const SOCKINFO_TCP: c_int = 2;
const INI_IPV6: u8 = 2;
const TSI_S_LISTEN: c_int = 1;
const TSI_S_ESTABLISHED: c_int = 4;

impl SocketFd {
    fn endpoint(&self, pid: u32) -> Endpoint {
        let at = |bytes: [u8; 16], port: c_int| {
            let ip: IpAddr = if self.version & INI_IPV6 != 0 {
                Ipv6Addr::from(bytes).into()
            } else {
                Ipv4Addr::new(bytes[12], bytes[13], bytes[14], bytes[15]).into()
            };
            SocketAddr::new(ip, u16::from_be(port as u16))
        };
        Endpoint {
            state: match self.state {
                TSI_S_LISTEN => State::Listening,
                TSI_S_ESTABLISHED => State::Connected,
                _ => State::Other,
            },
            pid,
            local: at(self.local, self.local_port),
            remote: at(self.foreign, self.foreign_port),
        }
    }
}

/// One of the listing calls: its size first, then its items with room for new ones.
fn listed<T: Copy + Default>(call: impl Fn(*mut c_void, c_int) -> usize) -> Option<Vec<T>> {
    let room = call(null_mut(), 0) / size_of::<T>() + 64;
    if room > 1 << 20 {
        return None;
    }
    let mut items = vec![T::default(); room];
    let bytes = call(items.as_mut_ptr().cast(), (room * size_of::<T>()) as c_int);
    items.truncate(bytes / size_of::<T>());
    Some(items)
}

/// Every TCP socket of this user's processes. Each socket counts once in a
/// process, however many descriptors that has for it.
pub fn rows() -> Result<Vec<Endpoint>, ()> {
    // SAFETY: each call writes at most the bytes passed, into integers.
    let pids: Vec<c_int> = listed(|buffer, bytes| unsafe {
        libc::proc_listallpids(buffer, bytes).max(0) as usize * size_of::<c_int>()
    })
    .ok_or(())?;
    let mut found = Vec::new();
    for pid in pids.into_iter().filter(|pid| *pid > 0) {
        // The pair is proc_fdinfo's number and type. A process that ended or
        // belongs to another user lists nothing.
        let files: Vec<[u32; 2]> = listed(|buffer, bytes| unsafe {
            libc::proc_pidinfo(pid, libc::PROC_PIDLISTFDS, 0, buffer, bytes).max(0) as usize
        })
        .ok_or(())?;
        let mut seen = Vec::new();
        for [fd, kind] in files {
            if kind != libc::PROX_FDTYPE_SOCKET as u32 {
                continue;
            }
            let mut info = MaybeUninit::<SocketFd>::zeroed();
            // SAFETY: the buffer has the size passed and holds only integers.
            let info = unsafe {
                let got = libc::proc_pidfdinfo(
                    pid,
                    fd as c_int,
                    PROC_PIDFDSOCKETINFO,
                    info.as_mut_ptr().cast(),
                    SOCKET_SIZE as c_int,
                );
                match got {
                    // The descriptor was closed meanwhile.
                    ..=0 => continue,
                    n if n as usize == SOCKET_SIZE => info.assume_init(),
                    _ => return Err(()),
                }
            };
            if info.proto == SOCKINFO_TCP && !seen.contains(&info.socket) {
                seen.push(info.socket);
                found.push(info.endpoint(pid as u32));
            }
        }
    }
    Ok(found)
}

extern "C" fn stop(_: c_int) {
    crate::job::STOP.store(true, Ordering::Release);
}

/// Each child leads its own process group, so it ends with whatever it started
/// and a Ctrl+C in a terminal reaches this program alone.
pub struct Job(());

impl Job {
    pub fn create() -> Result<Self, ()> {
        for signal in [libc::SIGINT, libc::SIGTERM, libc::SIGHUP] {
            // SAFETY: the action is complete, and its handler only stores a flag.
            unsafe {
                let mut action: libc::sigaction = std::mem::zeroed();
                action.sa_sigaction = stop as extern "C" fn(c_int) as usize;
                action.sa_flags = libc::SA_RESTART;
                if libc::sigemptyset(&mut action.sa_mask) != 0
                    || libc::sigaction(signal, &action, null_mut()) != 0
                {
                    return Err(());
                }
            }
        }
        Ok(Self(()))
    }

    /// A start that could not make the group has failed already. A child that
    /// ended by now has no group to read.
    pub fn holds(&self, child: &Child) -> bool {
        let pid = child.id() as c_int;
        // SAFETY: a plain query.
        match unsafe { libc::getpgid(pid) } {
            -1 => io::Error::last_os_error().raw_os_error() == Some(libc::ESRCH),
            group => group == pid,
        }
    }
}

pub fn apart(command: &mut Command) {
    command.process_group(0);
}

/// The child has not been waited for, so its number is still its own.
pub fn end(child: &mut Child) {
    // SAFETY: a plain signal to the group that child leads.
    unsafe { libc::killpg(child.id() as c_int, libc::SIGKILL) };
    let _ = child.kill();
}

/// Wait for activity instead of waking every few milliseconds in a long
/// review. The timeout bounds the time until the next process liveness check.
pub fn readable(listener: &TcpListener) -> io::Result<bool> {
    let mut fd = libc::pollfd {
        fd: listener.as_raw_fd(),
        events: libc::POLLIN,
        revents: 0,
    };
    // SAFETY: exactly one live, borrowed listening socket and one valid entry.
    match unsafe { libc::poll(&mut fd, 1, 200) } {
        0 => Ok(false),
        1 if fd.revents & libc::POLLIN != 0 => Ok(true),
        -1 => Err(io::Error::last_os_error()),
        _ => Err(io::Error::other("T3 connection listener is unavailable")),
    }
}

fn requirement(text: &str) -> Result<CFRetained<SecRequirement>, ()> {
    let mut found = null_mut();
    // SAFETY: the output lives through the call. On success it holds a new
    // reference, which the returned value owns.
    unsafe {
        let status = SecRequirement::create_with_string(
            &CFString::from_str(text),
            SecCSFlags::DefaultFlags,
            NonNull::from(&mut found),
        );
        NonNull::new(found)
            .filter(|_| status == 0)
            .map(|p| CFRetained::from_raw(p))
            .ok_or(())
    }
}

/// The running process itself, not only the file it was started from.
fn signed_process(pid: c_int, signer: &str) -> Result<(), ()> {
    let rule = requirement(signer)?;
    let number = CFNumber::new_i32(pid);
    let mut found = null_mut();
    // SAFETY: the pid attribute takes a number. Outputs as above.
    unsafe {
        let which = CFDictionary::from_slices(&[kSecGuestAttributePid], &[&*number]);
        let status = SecCode::copy_guest_with_attributes(
            None,
            Some(which.as_opaque()),
            SecCSFlags::DefaultFlags,
            NonNull::from(&mut found),
        );
        let code = NonNull::new(found)
            .filter(|_| status == 0)
            .map(|p| CFRetained::from_raw(p))
            .ok_or(())?;
        (code.check_validity(SecCSFlags::NoNetworkAccess, Some(&rule)) == 0)
            .then_some(())
            .ok_or(())
    }
}

/// macOS verifies the signature of a program or app and every file it covers,
/// without UI or network. Code inside an app is only read whole when asked.
fn signature(path: &Path, signer: &str) -> Result<CFRetained<SecStaticCode>, &'static str> {
    let rule = requirement(signer).map_err(|_| MISSING)?;
    let url = CFURL::from_file_path(path).ok_or(MISSING)?;
    let flags =
        SecCSFlags(kSecCSCheckAllArchitectures | kSecCSCheckNestedCode | kSecCSStrictValidate)
            | SecCSFlags::NoNetworkAccess;
    let mut found: *const SecStaticCode = std::ptr::null();
    // SAFETY: as in requirement.
    let (code, status) = unsafe {
        let status = SecStaticCode::create_with_path(
            &url,
            SecCSFlags::DefaultFlags,
            NonNull::from(&mut found),
        );
        let code = NonNull::new(found.cast_mut())
            .filter(|_| status == 0)
            .map(|p| CFRetained::from_raw(p))
            .ok_or(MISSING)?;
        let status = code.check_validity(flags, Some(&rule));
        (code, status)
    };
    match status {
        0 => Ok(code),
        // macOS could not finish the check, which says nothing about the file:
        // not found, not readable, an internal error, a call that failed.
        -67068 | -67060 | -67048 | 100_000..=100_255 => Err(MISSING),
        _ => Err(ALTERED),
    }
}

/// The version in the Info.plist the signature covers.
fn version(code: &SecStaticCode) -> Option<String> {
    let mut found: *const CFDictionary = std::ptr::null();
    // SAFETY: as in requirement. Security documents text keys here, and the
    // values are only used once their own type is known.
    unsafe {
        let flags = SecCSFlags(kSecCSSigningInformation);
        let status = SecCode::copy_signing_information(code, flags, NonNull::from(&mut found));
        let all = CFRetained::from_raw(NonNull::new(found.cast_mut()).filter(|_| status == 0)?);
        let all = all.cast_unchecked::<CFString, CFType>();
        let plist = all.get(kSecCodeInfoPList)?;
        let plist = plist
            .downcast_ref::<CFDictionary>()?
            .cast_unchecked::<CFString, CFType>();
        let text = plist.get(&CFString::from_static_str("CFBundleShortVersionString"))?;
        Some(text.downcast_ref::<CFString>()?.to_string())
    }
}

/// Every program of the package and its folders is kept open.
fn more_files() {
    let mut limit = libc::rlimit {
        rlim_cur: 0,
        rlim_max: 0,
    };
    // SAFETY: one live structure for both calls. A refusal leaves the limit.
    unsafe {
        if libc::getrlimit(libc::RLIMIT_NOFILE, &mut limit) == 0 && limit.rlim_cur < 1024 {
            limit.rlim_cur = limit.rlim_max.min(1024);
            libc::setrlimit(libc::RLIMIT_NOFILE, &limit);
        }
    }
}

/// This user's private folder for temporary files, asked of the system.
fn temporary() -> Result<PathBuf, ()> {
    let mut name = vec![0u8; libc::PATH_MAX as usize];
    // SAFETY: the buffer has the size passed. The result counts its final zero.
    let length = unsafe {
        libc::confstr(
            libc::_CS_DARWIN_USER_TEMP_DIR,
            name.as_mut_ptr().cast(),
            name.len(),
        )
    };
    if length < 2 || length > name.len() {
        return Err(());
    }
    name.truncate(length - 1);
    Ok(OsString::from_vec(name).into())
}

pub fn find() -> Result<Runtime, &'static str> {
    more_files();
    let setting = |name: &str| setting(name).map_err(|_| PROFILE);
    let home = PathBuf::from(setting("HOME")?.ok_or(PROFILE)?);
    checked_path(&home).map_err(|_| PROFILE)?;
    // SAFETY: a plain query that cannot fail.
    let user = unsafe { libc::getuid() };
    if !home
        .symlink_metadata()
        .is_ok_and(|info| info.is_dir() && info.uid() == user)
    {
        return Err(PROFILE);
    }
    let base = home.join(".t3");
    checked("T3CODE_HOME", &base, false).map_err(|_| PROFILE)?;
    // The names lib/places.mjs gives.
    let local = home.join(".askerdo");
    let temp = temporary().map_err(|_| PROFILE)?;
    let build = &NIGHTLY_APP;
    let bundle = |folder: &Path| folder.join(format!("{}.app", build.app));
    let mut apps = [
        bundle(Path::new("/Applications")),
        bundle(&home.join("Applications")),
    ]
    .into_iter()
    .filter(|path| path.symlink_metadata().is_ok());
    let contents = match (apps.next(), apps.next()) {
        (Some(app), None) => app.join("Contents"),
        (Some(_), Some(_)) => return Err(TWICE),
        _ => return Err(MISSING),
    };
    let mut child = vec![
        ("HOME", home.into()),
        ("TMPDIR", temp.clone().into()),
        ("PATH", "/usr/bin:/bin:/usr/sbin:/sbin".into()),
    ];
    for name in ["USER", "LOGNAME"] {
        if let Some(value) = setting(name)? {
            child.push((name, value.into()));
        }
    }
    Ok(Runtime {
        node: local.join("AskerDo-T3/node/node"),
        // Any Node on a Mac can be replaced by its user.
        own_node: true,
        local,
        temp,
        base,
        child,
        host: setting("T3CODE_HOST")?,
        port: setting("T3CODE_PORT")?,
        build,
        app: contents.join("MacOS").join(build.app),
        bin: contents.join("Resources/app.asar/apps/server/dist/bin.mjs"),
    })
}

/// One signature covers the app's program, its server archive, the files beside
/// that and its version, so nothing of the archive is read here.
fn signatures(runtime: &Runtime) -> Result<String, &'static str> {
    if runtime.own_node {
        signature(&runtime.node, NODEJS).map_err(|_| NODE)?;
    }
    let bundle = runtime.app.ancestors().nth(3).ok_or(MISSING)?;
    version(&*signature(bundle, T3)?).ok_or(DIFFERENT)
}

/// Remember the installed files, verify them and return the desktop's version.
pub fn verify(runtime: &Runtime, locks: &mut Locks) -> Result<String, &'static str> {
    let archive = runtime.bin.ancestors().nth(4).ok_or(MISSING)?;
    let plist = runtime.app.ancestors().nth(2).ok_or(MISSING)?;
    for path in [&runtime.app, archive, &plist.join("Info.plist")] {
        locks.file(path).map_err(|_| MISSING)?;
    }
    locks.file(&runtime.node).map_err(|_| NODE)?;
    let version = signatures(runtime)?;
    // Node names its version nowhere in its signature. It is Node by now.
    let node = Command::new(&runtime.node)
        .arg("--version")
        .env_clear()
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|_| NODE)?;
    if !node.stdout.starts_with(b"v26.") {
        return Err(NODE);
    }
    runtime.build.accepts([0; 4], &version)?;
    locks.unchanged().then_some(version).ok_or(MISSING)
}

/// Before each grant, since nothing kept the files from changing.
pub fn verify_again(runtime: &Runtime, locks: &Locks, version: &str) -> Result<(), ()> {
    let same = locks.unchanged()
        && signatures(runtime).is_ok_and(|found| found == version)
        && locks.unchanged();
    same.then_some(()).ok_or(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::tests::installed;

    #[test]
    fn rejects_paths_that_are_not_plain() {
        for name in [
            "file", "", "//a", "/a//b", "/a/./b", "/a/../b", "/a/", "/a\0b",
        ] {
            assert!(checked_path(Path::new(name)).is_err(), "{name:?}");
        }
        for name in ["/", "/Applications/T3 Code (Nightly).app/Contents"] {
            assert!(checked_path(Path::new(name)).is_ok(), "{name:?}");
        }
        assert!(same_path(
            Path::new("/users/A/.t3/"),
            Path::new("/Users/a/.t3")
        ));
    }

    #[test]
    fn only_the_named_signer_passes() {
        // The system's own shell has Apple's signature and no Developer ID.
        assert_eq!(signature(Path::new("/bin/sh"), T3).err(), Some(ALTERED));
        assert!(signature(Path::new("/bin/sh"), "anchor apple").is_ok());
        assert!(requirement(T3).is_ok() && requirement(NODEJS).is_ok());
        let own = std::process::id();
        assert!(signed_process(own as c_int, T3).is_err());
    }

    #[test]
    #[ignore = "requires T3 Code (Nightly) and the AskerDo package installed"]
    fn installed_nightly_is_verified_and_a_change_is_seen() {
        let runtime = installed();
        let mut locks = Locks::new();
        let begun = Moment::now();
        let version = runtime.lock(&mut locks).expect("a genuine installation");
        println!("Verified {version} in {} ms", begun.elapsed().as_millis());
        let begun = Moment::now();
        assert!(runtime.still(&locks, &version).is_ok());
        println!("Verified again in {} ms", begun.elapsed().as_millis());
        // Node carries a valid signature from another publisher.
        assert_eq!(signature(&runtime.node, T3).err(), Some(ALTERED));
    }
}
