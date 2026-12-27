//! What the connector asks of Windows. mac.rs answers the same questions.
use crate::desktop::{Endpoint, State};
use crate::package::{Locks, segment, sha256};
use crate::runtime::{ALTERED, Build, DIFFERENT, MISSING, NIGHTLY, Runtime, checked, setting};
use serde_json::Value;
use std::ffi::{CStr, OsStr, OsString};
use std::fs::{File, OpenOptions};
use std::io;
use std::net::{SocketAddrV6, TcpListener};
use std::os::windows::ffi::{OsStrExt, OsStringExt};
use std::os::windows::fs::{FileExt, OpenOptionsExt};
use std::os::windows::io::{
    AsHandle, AsRawHandle, AsRawSocket, FromRawHandle, IntoRawHandle, OwnedHandle, RawHandle,
};
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::{Child, Command};
use std::ptr::{null, null_mut, read_unaligned};
use std::sync::atomic::Ordering;
use std::thread::sleep;
use std::time::Duration;
use windows_sys::Win32::Foundation::{
    CERT_E_REVOCATION_FAILURE, CRYPT_E_FILE_ERROR, CRYPT_E_REVOCATION_OFFLINE,
    ERROR_INSUFFICIENT_BUFFER, FILETIME, FreeLibrary, STILL_ACTIVE, TRUST_E_ACTION_UNKNOWN,
    TRUST_E_PROVIDER_UNKNOWN, TRUST_E_SYSTEM_ERROR, WAIT_TIMEOUT,
};
use windows_sys::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCP_STATE_ESTAB, MIB_TCP_STATE_LISTEN, MIB_TCP6ROW_OWNER_PID,
    MIB_TCPROW_OWNER_PID, TCP_TABLE_OWNER_PID_ALL,
};
use windows_sys::Win32::Networking::WinSock::{AF_INET, AF_INET6, POLLRDNORM, WSAPOLLFD, WSAPoll};
use windows_sys::Win32::Security::Cryptography::{
    BCRYPT_SHA256_ALG_HANDLE, BCryptHash, CERT_FIND_EXT_ONLY_ENHKEY_USAGE_FLAG, CTL_USAGE,
    CertGetEnhancedKeyUsage,
};
use windows_sys::Win32::Security::WinTrust::{
    CRYPT_PROVIDER_DATA, WINTRUST_ACTION_GENERIC_VERIFY_V2, WINTRUST_DATA, WINTRUST_FILE_INFO,
    WTD_CACHE_ONLY_URL_RETRIEVAL, WTD_CHOICE_FILE, WTD_DISABLE_MD2_MD4,
    WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT, WTD_REVOKE_WHOLECHAIN, WTD_STATEACTION_CLOSE,
    WTD_STATEACTION_VERIFY, WTD_UI_NONE, WTHelperGetProvCertFromChain,
    WTHelperGetProvSignerFromChain, WTHelperProvDataFromStateData, WinVerifyTrust,
};
use windows_sys::Win32::Storage::FileSystem::{
    BY_HANDLE_FILE_INFORMATION, FILE_ATTRIBUTE_DIRECTORY, FILE_ATTRIBUTE_REPARSE_POINT,
    FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT, FILE_LIST_DIRECTORY,
    FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, FILE_TYPE_DISK, GetDriveTypeW,
    GetFileInformationByHandle, GetFileType, GetFileVersionInfoSizeW, GetFileVersionInfoW,
    GetFinalPathNameByHandleW, VS_FIXEDFILEINFO, VerQueryValueW,
};
use windows_sys::Win32::System::Com::CoTaskMemFree;
use windows_sys::Win32::System::Console::{
    CTRL_BREAK_EVENT, CTRL_C_EVENT, CTRL_CLOSE_EVENT, SetConsoleCtrlHandler,
};
use windows_sys::Win32::System::JobObjects::{
    AssignProcessToJobObject, CreateJobObjectW, IsProcessInJob, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JobObjectExtendedLimitInformation,
    SetInformationJobObject,
};
use windows_sys::Win32::System::LibraryLoader::{
    FindResourceW, LOAD_LIBRARY_AS_DATAFILE, LOAD_LIBRARY_AS_IMAGE_RESOURCE, LoadLibraryExW,
    LoadResource, LockResource, SizeofResource,
};
use windows_sys::Win32::System::Threading::{
    CREATE_NO_WINDOW, GetCurrentProcess, GetExitCodeProcess, GetProcessTimes, OpenProcess,
    PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    WaitForSingleObject,
};
use windows_sys::Win32::UI::Shell::{
    FOLDERID_LocalAppData, FOLDERID_Profile, FOLDERID_ProgramFilesX64, FOLDERID_RoamingAppData,
    FOLDERID_Windows, KF_FLAG_DONT_VERIFY, SHGetKnownFolderPath,
};
use windows_sys::core::GUID;

pub const PROGRAM: &str = "AskerDoT3.exe";
/// Windows lists a connection under its server before the server accepts it.
pub const ACCEPTS_LATE: bool = false;
/// Names a throwaway profile keeps from this system.
pub const FIXED: [&str; 2] = ["SystemRoot", "WINDIR"];
/// Counts sleep, as a grant's own expiry does.
pub type Moment = std::time::Instant;

const PROFILE: &str = "This terminal's profile does not match the local Windows user folders.";
const NODE: &str = "Cannot verify Node.js 26 in Program Files or the copy AskerDo installed. Install Node.js 26, or run the AskerDo in T3 setup again.";
pub const BLOCKED: [&str; 2] = [PROFILE, NODE];

static BUILDS: [Build; 2] = [
    Build {
        app: "T3 Code (Beta).exe",
        reviewed: "0.1.16",
        fixed: Some([0, 1, 16, 0]),
    },
    Build {
        app: "T3 Code (Nightly).exe",
        reviewed: NIGHTLY,
        fixed: None,
    },
];

fn known(id: &GUID) -> Result<PathBuf, ()> {
    let mut path = null_mut();
    // SAFETY: the returned path is a CoTaskMem-allocated wide C string.
    // Copy it before releasing the allocation, even when lookup fails.
    unsafe {
        let code = SHGetKnownFolderPath(id, KF_FLAG_DONT_VERIFY as u32, null_mut(), &mut path);
        if path.is_null() {
            return Err(());
        }
        let result = if code == 0 {
            let n = (0..32768).take_while(|&n| *path.add(n) != 0).count();
            (n > 0 && n < 32768)
                .then(|| PathBuf::from(OsString::from_wide(std::slice::from_raw_parts(path, n))))
                .ok_or(())
        } else {
            Err(())
        };
        CoTaskMemFree(path.cast());
        result
    }
}

// Allow the verbatim disk prefix returned by Windows canonicalization.
pub fn local(path: &Path) -> Result<&str, ()> {
    let name = path.to_str().ok_or(())?;
    let name = name.strip_prefix(r"\\?\").unwrap_or(name);
    if !matches!(name.as_bytes(), [drive, b':', b'\\', ..] if drive.is_ascii_alphabetic())
        || name[3..].contains([':', '/'])
        || name[3..].split('\\').any(|part| part.ends_with([' ', '.']))
    {
        return Err(());
    }
    Ok(name)
}

pub fn checked_path(path: &Path) -> Result<(), ()> {
    let name = path.to_str().ok_or(())?;
    let [b'a'..=b'z' | b'A'..=b'Z', b':', b'\\', ..] = name.as_bytes() else {
        return Err(());
    };
    if name.len() > 3 && !name[3..].split('\\').all(segment) {
        return Err(());
    }
    on_local_drive(path)
}

/// Whether two paths name one place, whatever the case of their letters.
pub fn same_path(one: &Path, other: &Path) -> bool {
    match (local(one), local(other)) {
        (Ok(one), Ok(other)) => one.trim_end_matches('\\').eq_ignore_ascii_case(other),
        _ => false,
    }
}

pub fn on_local_drive(path: &Path) -> Result<(), ()> {
    let root = [
        local(path)?.as_bytes()[0] as u16,
        b':' as u16,
        b'\\' as u16,
        0,
    ];
    // SAFETY: root is a terminated drive root. Allow local volumes only
    // (removable, fixed, optical or RAM disk), never mapped network drives.
    match unsafe { GetDriveTypeW(root.as_ptr()) } {
        2 | 3 | 5 | 6 => Ok(()),
        _ => Err(()),
    }
}

/// A file or folder open without write or delete sharing, so what was checked
/// stays as it is until this is dropped.
pub struct Held(File);

impl Held {
    pub fn file(&self) -> &File {
        &self.0
    }

    pub fn unchanged(&self) -> bool {
        true
    }
}

pub fn hold(path: &Path, directory: bool) -> Result<Held, ()> {
    let mut options = OpenOptions::new();
    if directory {
        options
            .access_mode(FILE_LIST_DIRECTORY | FILE_READ_ATTRIBUTES)
            .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT | FILE_FLAG_BACKUP_SEMANTICS);
    } else {
        options
            .read(true)
            .share_mode(FILE_SHARE_READ)
            .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT);
    }
    let file = options.open(path).map_err(|_| ())?;
    let handle = file.as_raw_handle();
    let mut info = BY_HANDLE_FILE_INFORMATION::default();
    let expected = format!(r"\\?\{}", local(path)?);
    let mut name = vec![0u16; expected.encode_utf16().count() + 1];
    // SAFETY: file owns the handle through both queries. The output buffers
    // are live, writable and sized in the units required by Win32.
    let length = unsafe {
        if GetFileType(handle) != FILE_TYPE_DISK
            || GetFileInformationByHandle(handle, &mut info) == 0
            || info.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT != 0
            || (info.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY != 0) != directory
            || (!directory && info.nNumberOfLinks != 1)
        {
            return Err(());
        }
        GetFinalPathNameByHandleW(handle, name.as_mut_ptr(), name.len() as u32, 0) as usize
    };
    if length == 0
        || length >= name.len()
        || !OsString::from_wide(&name[..length]).eq_ignore_ascii_case(expected.as_str())
    {
        return Err(());
    }
    Ok(Held(file))
}

pub fn sha256_digest(bytes: &[u8]) -> Result<[u8; 32], ()> {
    let length = u32::try_from(bytes.len()).map_err(|_| ())?;
    let mut digest = [0u8; 32];
    // SAFETY: the SHA-256 pseudo-handle requires no key or cleanup. Both
    // slices live for the synchronous call and their byte counts are exact.
    let status = unsafe {
        BCryptHash(
            BCRYPT_SHA256_ALG_HANDLE,
            null(),
            0,
            bytes.as_ptr(),
            length,
            digest.as_mut_ptr(),
            digest.len() as u32,
        )
    };
    (status == 0).then_some(digest).ok_or(())
}

/// A process, held open so that its number names no other one meanwhile.
pub struct Owner(OwnedHandle);

impl Owner {
    pub fn open(pid: u32) -> Result<Self, ()> {
        let raw = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if raw.is_null() {
            return Err(());
        }
        // SAFETY: OpenProcess returned a new, non-null handle. Its sole owner
        // keeps the process object alive through the entire HTTP exchange.
        Ok(Self(unsafe { OwnedHandle::from_raw_handle(raw) }))
    }

    pub fn of_child(child: &Child) -> Result<Self, ()> {
        let handle = child.as_handle().try_clone_to_owned().map_err(|_| ())?;
        Ok(Self(handle))
    }

    pub fn alive(&self) -> Result<(), ()> {
        let mut code = 0;
        // SAFETY: the owned handle and output word remain valid for this call.
        if unsafe { GetExitCodeProcess(self.0.as_raw_handle(), &mut code) } == 0
            || code != STILL_ACTIVE as u32
        {
            return Err(());
        }
        Ok(())
    }

    /// The same for this program's own child, whose handle can be waited on.
    pub fn child_alive(&self) -> bool {
        // SAFETY: our own duplicate of the exact child process handle
        // is valid for the lifetime of this operation. Never wait here.
        unsafe { WaitForSingleObject(self.0.as_raw_handle(), 0) == WAIT_TIMEOUT }
    }

    fn image(&self) -> Result<Vec<u16>, ()> {
        let mut image = vec![0u16; 32768];
        let mut length = image.len() as u32;
        // SAFETY: the buffer length counts UTF-16 units.
        if unsafe {
            QueryFullProcessImageNameW(
                self.0.as_raw_handle(),
                PROCESS_NAME_WIN32,
                image.as_mut_ptr(),
                &mut length,
            )
        } == 0
            || length as usize > image.len()
        {
            return Err(());
        }
        image.truncate(length as usize);
        Ok(image)
    }

    /// Known to run some other program. False when that cannot be read.
    pub fn is_other(&self, app: &Path) -> bool {
        self.image()
            .and_then(|image| String::from_utf16(&image).map_err(|_| ()))
            .is_ok_and(|image| !same_path(Path::new(&image), app))
    }

    /// When the process started, once it is known to run this program.
    pub fn runs(&self, app: &Path) -> Result<u64, ()> {
        let raw = self.0.as_raw_handle();
        let [mut start, mut exit, mut kernel, mut user] = [FILETIME::default(); 4];
        // SAFETY: the four FILETIME outputs are separate, writable objects.
        if unsafe { GetProcessTimes(raw, &mut start, &mut exit, &mut kernel, &mut user) } == 0 {
            return Err(());
        }
        identity(app, &self.image()?, start)
    }
}

fn identity(app: &Path, image: &[u16], start: FILETIME) -> Result<u64, ()> {
    let image = String::from_utf16(image).map_err(|_| ())?;
    let created = (u64::from(start.dwHighDateTime) << 32) | u64::from(start.dwLowDateTime);
    if created == 0 || !same_path(Path::new(&image), app) {
        return Err(());
    }
    Ok(created)
}

// GetExtendedTcpTable returns a DWORD count followed by DWORD-aligned
// owner rows. Bound both the allocation and retries on a changing table.
fn table(family: u16) -> Result<Vec<u32>, ()> {
    let mut bytes = 64 * 1024u32;
    for _ in 0..4 {
        if !(4..=16 * 1024 * 1024).contains(&bytes) {
            return Err(());
        }
        let mut words = vec![0u32; bytes.div_ceil(4) as usize];
        // SAFETY: the DWORD-aligned buffer holds at least the byte count
        // passed to the system, including on a retry with a larger table.
        let status = unsafe {
            GetExtendedTcpTable(
                words.as_mut_ptr().cast(),
                &mut bytes,
                0,
                family.into(),
                TCP_TABLE_OWNER_PID_ALL,
                0,
            )
        };
        match status {
            0 => return Ok(words),
            ERROR_INSUFFICIENT_BUFFER => continue,
            _ => return Err(()),
        }
    }
    Err(())
}

fn state(raw: u32) -> State {
    match raw as i32 {
        MIB_TCP_STATE_LISTEN => State::Listening,
        MIB_TCP_STATE_ESTAB => State::Connected,
        _ => State::Other,
    }
}

fn port(raw: u32) -> u16 {
    u16::from_be(raw as u16)
}

impl From<&MIB_TCPROW_OWNER_PID> for Endpoint {
    fn from(r: &MIB_TCPROW_OWNER_PID) -> Self {
        Self {
            state: state(r.dwState),
            pid: r.dwOwningPid,
            local: (r.dwLocalAddr.to_ne_bytes(), port(r.dwLocalPort)).into(),
            remote: (r.dwRemoteAddr.to_ne_bytes(), port(r.dwRemotePort)).into(),
        }
    }
}

impl From<&MIB_TCP6ROW_OWNER_PID> for Endpoint {
    fn from(r: &MIB_TCP6ROW_OWNER_PID) -> Self {
        Self {
            state: state(r.dwState),
            pid: r.dwOwningPid,
            local: SocketAddrV6::new(
                r.ucLocalAddr.into(),
                port(r.dwLocalPort),
                0,
                r.dwLocalScopeId,
            )
            .into(),
            remote: SocketAddrV6::new(
                r.ucRemoteAddr.into(),
                port(r.dwRemotePort),
                0,
                r.dwRemoteScopeId,
            )
            .into(),
        }
    }
}

/// Every TCP socket on this PC, of every user, with its process.
pub fn rows() -> Result<Vec<Endpoint>, ()> {
    let v4 = table(AF_INET)?;
    let v6 = table(AF_INET6)?;
    // Both repr(C) rows contain only u32 and byte arrays. All bit patterns
    // are valid, and a u32 buffer after one word is aligned for either row.
    let (_, rows4, _) = unsafe { v4[1..].align_to::<MIB_TCPROW_OWNER_PID>() };
    let (_, rows6, _) = unsafe { v6[1..].align_to::<MIB_TCP6ROW_OWNER_PID>() };
    let rows4 = rows4.get(..v4[0] as usize).ok_or(())?;
    let rows6 = rows6.get(..v6[0] as usize).ok_or(())?;
    Ok(rows4
        .iter()
        .map(Endpoint::from)
        .chain(rows6.iter().map(Endpoint::from))
        .collect())
}

unsafe extern "system" fn control(event: u32) -> i32 {
    // The console dispatches this on a new thread. Avoid all locks and I/O.
    if matches!(event, CTRL_C_EVENT | CTRL_BREAK_EVENT | CTRL_CLOSE_EVENT) {
        crate::job::STOP.store(true, Ordering::Release);
        if event == CTRL_CLOSE_EVENT {
            // Windows ends the process when the close handler returns.
            // Let the main loop close its pipe and let the child retire.
            sleep(Duration::from_millis(1600));
        }
        return 1;
    }
    0
}

pub struct Job(RawHandle);

impl Job {
    /// Holds this process and every child it starts. Windows closes the job,
    /// and with it all of them, however this process ends.
    pub fn create() -> Result<Self, ()> {
        // SAFETY: an unnamed job with default security has no inheritable
        // handle. The controller owns the only handle throughout its life.
        unsafe {
            let raw = CreateJobObjectW(null(), null());
            if raw.is_null() {
                return Err(());
            }
            let job = OwnedHandle::from_raw_handle(raw);
            let mut limits = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                raw,
                JobObjectExtendedLimitInformation,
                (&limits as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of_val(&limits) as u32,
            ) == 0
                || SetConsoleCtrlHandler(Some(control), 1) == 0
                || AssignProcessToJobObject(raw, GetCurrentProcess()) == 0
            {
                return Err(());
            }
            // Closing the handle explicitly would terminate this process
            // before its exit code is returned. The OS closes it on exit,
            // including abrupt termination or loss of the T3 terminal.
            Ok(Self(job.into_raw_handle()))
        }
    }

    pub fn holds(&self, child: &Child) -> bool {
        let mut member = 0;
        // SAFETY: both handles are live.
        unsafe { IsProcessInJob(child.as_raw_handle(), self.0, &mut member) != 0 && member != 0 }
    }
}

/// Before a start: no console window of its own.
pub fn apart(command: &mut Command) {
    command.creation_flags(CREATE_NO_WINDOW);
}

pub fn end(child: &mut Child) {
    let _ = child.kill();
}

// Wait for activity instead of waking every few milliseconds in a long
// review. The timeout bounds the time until the next process liveness check.
pub fn readable(listener: &TcpListener) -> io::Result<bool> {
    let mut fd = WSAPOLLFD {
        fd: listener.as_raw_socket() as usize,
        events: POLLRDNORM,
        revents: 0,
    };
    // SAFETY: exactly one live, borrowed listening socket and one valid entry.
    match unsafe { WSAPoll(&mut fd, 1, 200) } {
        0 => Ok(false),
        1 if fd.revents & POLLRDNORM != 0 => Ok(true),
        _ => Err(io::Error::other("T3 connection listener is unavailable")),
    }
}

/// The fixed file version and the first translation's FileVersion string.
fn version(path: &Path) -> Result<([u16; 4], String), ()> {
    let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: the executable stays locked, both calls receive the same
    // terminated name and the resource buffer includes every reported byte.
    // Each queried pointer lies inside that buffer with its reported length.
    unsafe {
        let size = GetFileVersionInfoSizeW(name.as_ptr(), null_mut());
        if !(1..=1_048_576).contains(&size) {
            return Err(());
        }
        let mut buffer = vec![0u32; size.div_ceil(4) as usize];
        let block = buffer.as_mut_ptr().cast();
        let (mut root, mut count) = (null_mut(), 0);
        if GetFileVersionInfoW(name.as_ptr(), 0, size, block) == 0
            || VerQueryValueW(block, [b'\\' as u16, 0].as_ptr(), &mut root, &mut count) == 0
            || root.is_null()
            || count as usize != size_of::<VS_FIXEDFILEINFO>()
        {
            return Err(());
        }
        let info = read_unaligned(root.cast::<VS_FIXEDFILEINFO>());
        if info.dwSignature != 0xfeef04bd {
            return Err(());
        }
        let (hi, lo) = (info.dwFileVersionMS, info.dwFileVersionLS);
        let fixed = [(hi >> 16) as u16, hi as u16, (lo >> 16) as u16, lo as u16];
        let query = |key: &str, out: &mut *mut core::ffi::c_void, n: &mut u32| {
            let key: Vec<u16> = key.encode_utf16().chain([0]).collect();
            VerQueryValueW(block, key.as_ptr(), out, n) != 0 && !out.is_null()
        };
        let (mut pair, mut bytes) = (null_mut(), 0);
        if !query(r"\VarFileInfo\Translation", &mut pair, &mut bytes) || bytes < 4 {
            return Err(());
        }
        let [language, page] = read_unaligned(pair.cast::<[u16; 2]>());
        let (mut text, mut units) = (null_mut(), 0);
        let key = format!(r"\StringFileInfo\{language:04x}{page:04x}\FileVersion");
        if !query(&key, &mut text, &mut units) || !(1..=256).contains(&units) {
            return Err(());
        }
        let wide = std::slice::from_raw_parts(text.cast::<u16>(), units as usize);
        let wide = wide.split(|&c| c == 0).next().unwrap_or_default();
        Ok((fixed, String::from_utf16(wide).map_err(|_| ())?))
    }
}

// Microsoft's identity for T3 Tools Inc in every certificate T3 signs with.
// The certificates themselves last three days and change issuer.
const PUBLISHER: &CStr = c"1.3.6.1.4.1.311.97.849799012.157006516.202799654.730961711";

// The same kind of identity for the OpenJS Foundation, which signs Node.js.
const OPENJS: &CStr = c"1.3.6.1.4.1.311.97.368317130.201670760.425010060.754072028";

/// Node 26 in Program Files, else the copy the AskerDo package installs for this
/// user. Only that copy can be replaced without an administrator.
fn node(programs: &Path, local: &Path) -> (PathBuf, bool) {
    let shared = programs.join(r"nodejs\node.exe");
    let own = local.join(r"AskerDo-T3\node\node.exe");
    let current = |path: &Path| version(path).is_ok_and(|v| v.0[0] == 26);
    if !current(&shared) && current(&own) {
        (own, true)
    } else {
        (shared, false)
    }
}

/// Whether the certificate that signed the verified file names the publisher.
///
/// # Safety
/// `state` comes from a successful WinVerifyTrust call that is still open.
unsafe fn signed_by(state: *mut CRYPT_PROVIDER_DATA, publisher: &CStr) -> bool {
    unsafe {
        if state.is_null() {
            return false;
        }
        let signer = WTHelperGetProvSignerFromChain(state, 0, 0, 0);
        if signer.is_null() {
            return false;
        }
        let entry = WTHelperGetProvCertFromChain(signer, 0);
        if entry.is_null() || (*entry).pCert.is_null() {
            return false;
        }
        let (cert, only) = ((*entry).pCert, CERT_FIND_EXT_ONLY_ENHKEY_USAGE_FLAG);
        let mut bytes = 0;
        if CertGetEnhancedKeyUsage(cert, only, null_mut(), &mut bytes) == 0
            || !(size_of::<CTL_USAGE>()..=65536).contains(&(bytes as usize))
        {
            return false;
        }
        // The usage list, its pointers and strings share one aligned buffer.
        let mut buffer = vec![0u64; (bytes as usize).div_ceil(8)];
        let usage = buffer.as_mut_ptr().cast::<CTL_USAGE>();
        if CertGetEnhancedKeyUsage(cert, only, usage, &mut bytes) == 0 {
            return false;
        }
        let CTL_USAGE {
            cUsageIdentifier: count,
            rgpszUsageIdentifier: names,
        } = *usage;
        (0..count as usize).any(|i| CStr::from_ptr((*names.add(i)).cast()) == publisher)
    }
}

/// Windows verifies the embedded signature of the held file, without UI or
/// network, before its signer is compared.
fn signature(path: &Path, held: &File, publisher: &CStr) -> Result<(), &'static str> {
    let name: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    let mut file = WINTRUST_FILE_INFO {
        cbStruct: size_of::<WINTRUST_FILE_INFO>() as u32,
        pcwszFilePath: name.as_ptr(),
        hFile: held.as_raw_handle(),
        ..Default::default()
    };
    let mut data = WINTRUST_DATA {
        cbStruct: size_of::<WINTRUST_DATA>() as u32,
        dwUIChoice: WTD_UI_NONE,
        fdwRevocationChecks: WTD_REVOKE_WHOLECHAIN,
        dwUnionChoice: WTD_CHOICE_FILE,
        dwStateAction: WTD_STATEACTION_VERIFY,
        dwProvFlags: WTD_CACHE_ONLY_URL_RETRIEVAL
            | WTD_REVOCATION_CHECK_CHAIN_EXCLUDE_ROOT
            | WTD_DISABLE_MD2_MD4,
        ..Default::default()
    };
    data.Anonymous.pFile = &mut file;
    let mut action = WINTRUST_ACTION_GENERIC_VERIFY_V2;
    // SAFETY: every structure outlives both calls. INVALID_HANDLE_VALUE means
    // no window. The state is read only while open and is always closed.
    let (status, known) = unsafe {
        let none = -1isize as *mut core::ffi::c_void;
        let status = WinVerifyTrust(none, &mut action, (&raw mut data).cast());
        let known =
            status == 0 && signed_by(WTHelperProvDataFromStateData(data.hWVTStateData), publisher);
        data.dwStateAction = WTD_STATEACTION_CLOSE;
        WinVerifyTrust(none, &mut action, (&raw mut data).cast());
        (status, known)
    };
    match status {
        0 if known => Ok(()),
        // Windows could not finish the check, which says nothing about the file.
        TRUST_E_PROVIDER_UNKNOWN
        | TRUST_E_ACTION_UNKNOWN
        | TRUST_E_SYSTEM_ERROR
        | CRYPT_E_FILE_ERROR
        | CRYPT_E_REVOCATION_OFFLINE
        | CERT_E_REVOCATION_FAILURE => Err(MISSING),
        _ => Err(ALTERED),
    }
}

/// The archive hashes Electron's packager put in the signed executable.
fn embedded(app: &Path) -> Option<Value> {
    let wide = |s: &OsStr| s.encode_wide().chain([0]).collect::<Vec<_>>();
    let path = wide(app.as_os_str());
    let name = wide(OsStr::new("ELECTRONASAR"));
    let kind = wide(OsStr::new("INTEGRITY"));
    // SAFETY: the held file is mapped as data only and never executed. The
    // resource bytes are copied out by the parser before the unmap.
    unsafe {
        let module = LoadLibraryExW(
            path.as_ptr(),
            null_mut(),
            LOAD_LIBRARY_AS_DATAFILE | LOAD_LIBRARY_AS_IMAGE_RESOURCE,
        );
        if module.is_null() {
            return None;
        }
        let mut value = None;
        let found = FindResourceW(module, name.as_ptr(), kind.as_ptr());
        if !found.is_null() {
            let size = SizeofResource(module, found) as usize;
            let loaded = LoadResource(module, found);
            if !loaded.is_null() && (1..=65536).contains(&size) {
                let bytes = LockResource(loaded).cast::<u8>();
                if !bytes.is_null() {
                    value = serde_json::from_slice(std::slice::from_raw_parts(bytes, size)).ok();
                }
            }
        }
        FreeLibrary(module);
        value
    }
}

fn vouched(rows: &Value) -> Option<&str> {
    let mut found = rows
        .as_array()?
        .iter()
        .filter(|row| row["file"] == r"resources\server.asar");
    match (found.next(), found.next()) {
        (Some(row), None) if row["alg"] == "SHA256" => row["value"].as_str(),
        _ => None,
    }
}

fn read_at(file: &File, offset: u64, length: usize) -> Option<Vec<u8>> {
    let mut bytes = vec![0; length];
    let mut done = 0;
    while done < length {
        match file.seek_read(&mut bytes[done..], offset + done as u64) {
            Ok(n) if n > 0 => done += n,
            _ => return None,
        }
    }
    Some(bytes)
}

const INDEX_LIMIT: usize = 16 * 1024 * 1024;
const ENTRY: &str = "apps/server/dist/bin.mjs";

struct Contents {
    version: String,
    /// Files beside the archive, each with its index entry. T3 signs native
    /// libraries after packing, so those stand on their own signatures.
    loose: Vec<(String, Value)>,
}

/// Match each block of one file, from `start`, to its index entry.
fn indexed(file: &File, start: u64, item: &Value, mut each: impl FnMut(Vec<u8>)) -> Option<()> {
    // A link has no hash of its own, so it is refused here.
    let hashes = &item["integrity"];
    let (size, step) = (item["size"].as_u64()?, hashes["blockSize"].as_u64()?);
    let blocks = hashes["blocks"].as_array()?;
    if hashes["algorithm"] != "SHA256"
        || !(1..=INDEX_LIMIT as u64).contains(&step)
        || (blocks.len() as u64) < size.div_ceil(step)
    {
        return None;
    }
    for (i, hash) in blocks.iter().enumerate() {
        let at = i as u64 * step;
        let left = size.saturating_sub(at).min(step) as usize;
        let part = read_at(file, start.checked_add(at)?, left)?;
        if *hash != sha256(&part).ok()? {
            return None;
        }
        each(part);
    }
    Some(())
}

/// Whether a file beside the archive is still the one that was packed.
fn as_packed(file: &File, item: &Value) -> bool {
    file.metadata()
        .is_ok_and(|m| Some(m.len()) == item["size"].as_u64())
        && indexed(file, 0, item, |_| ()).is_some()
}

/// Match the archive's index to the hash the executable vouches for, then
/// every packed file to that index.
fn contents(archive: &File, expected: &str) -> Option<Contents> {
    let head = read_at(archive, 0, 16)?;
    let word = |i: usize| u32::from_le_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
    let (outer, length) = (word(4) as usize, word(12) as usize);
    if word(0) != 4 || word(8) as usize + 4 != outer || length > INDEX_LIMIT || length + 8 > outer {
        return None;
    }
    let raw = read_at(archive, 16, length)?;
    if sha256(&raw).ok()? != expected {
        return None;
    }
    let index: Value = serde_json::from_slice(&raw).ok()?;
    let body = 8 + outer as u64;
    let (mut loose, mut version, mut entry) = (Vec::new(), None, false);
    let mut pending = vec![(String::new(), &index)];
    while let Some((folder, node)) = pending.pop() {
        for (name, item) in node["files"].as_object()? {
            let path = match folder.as_str() {
                "" => name.clone(),
                _ => format!("{folder}/{name}"),
            };
            if item.get("files").is_some() {
                pending.push((path, item));
                continue;
            }
            if item["unpacked"] == true {
                loose.push((path, item.clone()));
                continue;
            }
            let start = body.checked_add(item["offset"].as_str()?.parse().ok()?)?;
            let mut package = Vec::new();
            indexed(archive, start, item, |part| {
                if path == "package.json" {
                    package.extend(part);
                }
            })?;
            entry |= path == ENTRY;
            if path == "package.json" {
                let package: Value = serde_json::from_slice(&package).ok()?;
                version = package["version"].as_str().map(str::to_owned);
            }
        }
    }
    entry.then_some(Contents {
        version: version?,
        loose,
    })
}

fn paths() -> Result<[PathBuf; 6], ()> {
    let local = known(&FOLDERID_LocalAppData)?;
    let installation = local.join(r"Programs\t3code");
    Ok([
        known(&FOLDERID_Profile)?,
        local,
        known(&FOLDERID_RoamingAppData)?,
        installation,
        known(&FOLDERID_ProgramFilesX64)?,
        known(&FOLDERID_Windows)?,
    ])
}

/// Exactly one known executable may be present; two are ambiguous.
fn select(present: impl Fn(&str) -> bool) -> Result<&'static Build, ()> {
    let mut found = BUILDS.iter().filter(|b| present(b.app));
    match (found.next(), found.next()) {
        (Some(build), None) => Ok(build),
        _ => Err(()),
    }
}

pub fn find() -> Result<Runtime, &'static str> {
    let checked = |name: &str, value: &Path, required: bool| {
        checked(name, value, required).map_err(|_| PROFILE)
    };
    let setting = |name: &str| setting(name).map_err(|_| PROFILE);
    let [profile, local, roaming, installation, programs, system] = paths().map_err(|_| PROFILE)?;
    let base = profile.join(".t3");
    checked("USERPROFILE", &profile, true)?;
    checked("LOCALAPPDATA", &local, true)?;
    for (name, value) in [
        ("HOME", &profile),
        ("APPDATA", &roaming),
        ("T3CODE_HOME", &base),
        ("ProgramFiles", &programs),
        ("WINDIR", &system),
        ("SystemRoot", &system),
    ] {
        checked(name, value, false)?;
    }
    let build =
        select(|app| installation.join(app).symlink_metadata().is_ok()).map_err(|_| MISSING)?;
    let temp = local.join("Temp");
    let (node, own_node) = node(&programs, &local);
    let child = vec![
        ("HOME", profile.clone().into()),
        ("USERPROFILE", profile.into()),
        ("APPDATA", roaming.into()),
        ("LOCALAPPDATA", local.clone().into()),
        ("TEMP", temp.clone().into()),
        ("TMP", temp.clone().into()),
        ("SystemRoot", system.clone().into()),
        ("WINDIR", system.into()),
    ];
    Ok(Runtime {
        local,
        temp,
        base,
        child,
        host: setting("T3CODE_HOST")?,
        port: setting("T3CODE_PORT")?,
        build,
        app: installation.join(build.app),
        bin: installation.join(r"resources\server.asar\apps\server\dist\bin.mjs"),
        node,
        own_node,
    })
}

/// Hold the installed files for this process's lifetime, verify them and
/// return the desktop's version.
pub fn verify(runtime: &Runtime, locks: &mut Locks) -> Result<String, &'static str> {
    let held = |locks: &mut Locks, path: &Path, reason: &'static str| {
        locks
            .file(path)
            .and_then(|f| f.try_clone().map_err(|_| ()))
            .map_err(|_| reason)
    };
    let archive = runtime.bin.ancestors().nth(4).ok_or(MISSING)?;
    let app = held(locks, &runtime.app, MISSING)?;
    let node = held(locks, &runtime.node, NODE)?;
    // The user's own copy can be replaced without an administrator.
    if runtime.own_node {
        signature(&runtime.node, &node, OPENJS).map_err(|_| NODE)?;
    }
    let server = held(locks, archive, MISSING)?;
    if version(&runtime.node).map_err(|_| NODE)?.0[0] != 26 {
        return Err(NODE);
    }
    let (fixed, text) = version(&runtime.app).map_err(|_| ALTERED)?;
    runtime.build.accepts(fixed, &text)?;
    if runtime.build.fixed.is_some() {
        return Ok(text);
    }
    signature(&runtime.app, &app, PUBLISHER)?;
    let rows = embedded(&runtime.app).ok_or(DIFFERENT)?;
    let packed = contents(&server, vouched(&rows).ok_or(DIFFERENT)?).ok_or(ALTERED)?;
    if packed.version != text {
        return Err(ALTERED);
    }
    let mut folder = archive.as_os_str().to_owned();
    folder.push(".unpacked");
    for (name, item) in &packed.loose {
        let path = Path::new(&folder).join(name.replace('/', "\\"));
        let file = held(locks, &path, ALTERED)?;
        if !as_packed(&file, item) {
            signature(&path, &file, PUBLISHER)?;
        }
    }
    Ok(text)
}

/// Nothing to repeat before a grant: every verified file is still held.
pub fn verify_again(_: &Runtime, _: &Locks, _: &str) -> Result<(), ()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::runtime::tests::installed;
    use serde_json::json;
    use std::fs;

    #[test]
    fn exactly_one_known_desktop_selects_its_build() {
        let only = |name: &'static str| move |app: &str| app == name;
        for build in &BUILDS {
            let found = select(only(build.app)).map(|b| b.reviewed);
            assert_eq!(found, Ok(build.reviewed));
        }
        assert!(select(|_| false).is_err());
        assert!(select(|_| true).is_err());
        assert!(select(only("T3 Code.exe")).is_err());
    }

    struct Folder(PathBuf);
    impl Folder {
        fn new(name: &str) -> Self {
            let path = std::env::temp_dir().join(format!("askerdo-{name}-{}", std::process::id()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Folder {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    fn pack(index: &Value, body: &[u8]) -> (Vec<u8>, String) {
        let raw = index.to_string().into_bytes();
        let padded = raw.len().next_multiple_of(4);
        let mut bytes = Vec::new();
        for n in [4, padded + 8, padded + 4, raw.len()] {
            bytes.extend((n as u32).to_le_bytes());
        }
        bytes.extend(&raw);
        bytes.resize(16 + padded, 0);
        bytes.extend(body);
        (bytes, sha256(&raw).unwrap())
    }

    #[test]
    fn only_an_archive_the_executable_vouches_for_is_read() {
        let folder = Folder::new("archive");
        let read = |bytes: &[u8], pin: &str| {
            let path = folder.0.join("server.asar");
            fs::write(&path, bytes).unwrap();
            contents(&File::open(path).unwrap(), pin)
        };
        let package = br#"{"version":"1.2.3"}"#;
        let body = [&package[..], b"abcdef"].concat();
        let hash = |bytes: &[u8]| sha256(bytes).unwrap();
        let index = json!({"files": {
            "package.json": {"size": package.len(), "offset": "0", "integrity":
                {"algorithm": "SHA256", "blockSize": 4096, "blocks": [hash(package)]}},
            "native.node": {"size": 9, "unpacked": true},
            "apps": {"files": {"server": {"files": {"dist": {"files": {"bin.mjs":
                {"size": 6, "offset": package.len().to_string(), "integrity":
                    {"algorithm": "SHA256", "blockSize": 4, "blocks": [hash(b"abcd"), hash(b"ef")]}}}}}}}},
        }});
        let (good, pin) = pack(&index, &body);
        let found = read(&good, &pin).unwrap();
        assert_eq!(found.version, "1.2.3");
        assert_eq!(found.loose[0].0, "native.node");
        // A file beside the archive counts as packed only with the index's exact bytes.
        let beside = |bytes: &[u8], item: &Value| {
            let path = folder.0.join("font.zst");
            fs::write(&path, bytes).unwrap();
            as_packed(&File::open(path).unwrap(), item)
        };
        let font = json!({"size": 6, "unpacked": true, "integrity":
            {"algorithm": "SHA256", "blockSize": 4, "blocks": [hash(b"abcd"), hash(b"ef")]}});
        assert!(beside(b"abcdef", &font));
        assert!(!beside(b"abcdeX", &font) && !beside(b"abcdefg", &font));
        assert!(!beside(b"ninebytes", &found.loose[0].1));
        assert!(read(&good, &hash(b"other")).is_none());
        // A changed second block, first block and index, then a short file.
        for at in [good.len() - 1, good.len() - 5, 40] {
            let mut bad = good.clone();
            bad[at] ^= 1;
            assert!(read(&bad, &pin).is_none(), "{at}");
        }
        assert!(read(&good[..good.len() - 1], &pin).is_none());
        // Entries that even a matching index cannot leave unhashed or absent.
        let bin = "/files/apps/files/server/files/dist/files/bin.mjs";
        let loose = json!({"size": 6, "unpacked": true});
        for (at, value) in [
            (&*format!("{bin}/integrity/blocks"), json!([hash(b"abcd")])),
            (&*format!("{bin}/integrity/algorithm"), json!("MD5")),
            (bin, json!({"link": "package.json"})),
            (bin, loose.clone()),
            ("/files/package.json", loose),
        ] {
            let mut bad = index.clone();
            *bad.pointer_mut(at).unwrap() = value;
            let (bytes, pin) = pack(&bad, &body);
            assert!(read(&bytes, &pin).is_none(), "{at}");
        }
    }

    #[test]
    fn the_executable_must_name_the_server_archive_exactly_once() {
        let row = |file: &str, alg: &str| json!({"file": file, "alg": alg, "value": "x"});
        let server = || row(r"resources\server.asar", "SHA256");
        let other = || row(r"resources\app.asar", "SHA256");
        assert_eq!(vouched(&json!([other(), server()])), Some("x"));
        for bad in [
            json!([]),
            json!([other()]),
            json!([server(), server()]),
            json!([row(r"resources\server.asar", "SHA1")]),
            json!({}),
        ] {
            assert_eq!(vouched(&bad), None, "{bad}");
        }
    }

    #[test]
    fn a_pc_without_node_uses_the_copy_from_the_package() {
        let folder = Folder::new("node");
        let programs = folder.0.join("programs");
        let own = folder.0.join(r"AskerDo-T3\node\node.exe");
        assert!(!node(&programs, &folder.0).1);
        // A system library stands in for a Node of another major version.
        fs::create_dir_all(own.parent().unwrap()).unwrap();
        fs::copy(r"C:\Windows\System32\version.dll", &own).unwrap();
        assert!(!node(&programs, &folder.0).1);
        let shared = known(&FOLDERID_ProgramFilesX64)
            .unwrap()
            .join(r"nodejs\node.exe");
        if version(&shared).is_ok_and(|v| v.0[0] == 26) {
            fs::copy(&shared, &own).unwrap();
            assert_eq!(node(&programs, &folder.0), (own, true));
        }
    }

    #[test]
    fn windows_refuses_an_unsigned_file() {
        let own = std::env::current_exe().unwrap();
        let found = signature(&own, &File::open(&own).unwrap(), PUBLISHER);
        assert_eq!(found, Err(ALTERED));
    }

    #[test]
    #[ignore = "requires T3 Code (Nightly) and Node.js 26 installed"]
    fn installed_nightly_is_verified_and_held_and_altered_copies_are_refused() {
        let runtime = installed();
        let mut locks = Locks::new();
        let started = std::time::Instant::now();
        let version = runtime.lock(&mut locks).expect("a genuine installation");
        println!("Verified {version} in {} ms", started.elapsed().as_millis());
        let write = |path: &Path| fs::OpenOptions::new().write(true).open(path);
        assert!(write(&runtime.app).is_err());

        // Node carries a valid signature from another publisher.
        let node = File::open(&runtime.node).unwrap();
        assert_eq!(signature(&runtime.node, &node, PUBLISHER), Err(ALTERED));
        assert_eq!(signature(&runtime.node, &node, OPENJS), Ok(()));
        assert_eq!(embedded(&runtime.node), None);

        // A private copy of one small signed library, then one changed byte.
        let folder = Folder::new("signed");
        let archive = runtime.bin.ancestors().nth(4).unwrap();
        let library =
            r"server.asar.unpacked\node_modules\@transcribe-cpp\win32-x64-cpu-vulkan\ggml.dll";
        let mut bytes = fs::read(archive.with_file_name(library)).unwrap();
        let copy = folder.0.join("ggml.dll");
        let mut check = |change: u8| {
            let middle = bytes.len() / 2;
            bytes[middle] ^= change;
            fs::write(&copy, &bytes).unwrap();
            signature(&copy, &File::open(&copy).unwrap(), PUBLISHER)
        };
        assert_eq!(check(0), Ok(()));
        assert_eq!(check(1), Err(ALTERED));

        // The genuine executable does not vouch for another genuine archive.
        let rows = embedded(&runtime.app).unwrap();
        let other = File::open(archive.with_file_name("app.asar")).unwrap();
        assert!(contents(&other, vouched(&rows).unwrap()).is_none());
    }

    #[test]
    fn process_image_and_full_creation_time_are_required() {
        let app = Path::new(r"\\?\C:\Fixture\T3 Code (Beta).exe");
        let image = |path: &str| path.encode_utf16().collect::<Vec<_>>();
        let start = FILETIME {
            dwHighDateTime: 1,
            dwLowDateTime: 42,
        };
        let expected = image(r"C:\Fixture\T3 Code (Beta).exe");
        assert_eq!(identity(app, &expected, start), Ok((1u64 << 32) + 42));
        assert!(identity(app, &expected, FILETIME::default()).is_err());
        assert!(identity(app, &image(r"C:\Other\T3 Code (Beta).exe"), start).is_err());
        assert!(identity(app, &image(r"C:\Fixture\Other.exe"), start).is_err());
        assert!(identity(app, &[0xd800], start).is_err());
        for path in [
            r"\\server\share",
            r"relative",
            r"C:\..\other",
            r"C:\dir:stream",
        ] {
            assert!(local(Path::new(path)).is_err());
        }
    }

    #[test]
    fn socket_rows_keep_their_addresses_ports_and_state() {
        let mut row = MIB_TCPROW_OWNER_PID {
            dwLocalAddr: u32::from_ne_bytes([127, 0, 0, 1]),
            dwLocalPort: 3210u16.to_be().into(),
            dwState: MIB_TCP_STATE_LISTEN as u32,
            dwOwningPid: 42,
            ..Default::default()
        };
        let read = Endpoint::from(&row);
        assert_eq!(
            (read.local.to_string().as_str(), read.pid),
            ("127.0.0.1:3210", 42)
        );
        assert!(read.state == State::Listening);
        row.dwState = MIB_TCP_STATE_ESTAB as u32;
        assert!(Endpoint::from(&row).state == State::Connected);
        row.dwState += 1;
        assert!(Endpoint::from(&row).state == State::Other);
        let other = MIB_TCP6ROW_OWNER_PID {
            ucLocalAddr: std::net::Ipv6Addr::LOCALHOST.octets(),
            dwLocalPort: row.dwLocalPort,
            ..Default::default()
        };
        assert_eq!(Endpoint::from(&other).local.to_string(), "[::1]:3210");
    }

    #[test]
    fn rejects_noncanonical_paths_before_opening_them() {
        for name in [
            r"file",
            r"C:file",
            r"\\server\share",
            r"\\?\C:\file",
            r"C:\a\.\b",
            r"C:\a\..\b",
            r"C:\a\\b",
            r"C:\a/b",
            r"C:\a\",
            r"C:\file:stream",
            r"C:\aux.js",
            r"C:\Lpt1.txt",
            r"C:\folder.\bin",
            r"C:\folder \bin",
            "C:\\a\0b",
        ] {
            assert!(checked_path(Path::new(name)).is_err(), "{name:?}");
        }
    }
}
