//! Pin the foreground package and its ancestors until the child job closes.
//! How far a system lets a file be held is told by its own `Held`.

use crate::system::{self, Held};
use std::collections::{BTreeMap, BTreeSet};
use std::fmt::Write;
use std::fs::{self, File};
use std::io::Read;
use std::path::{MAIN_SEPARATOR_STR, Path, PathBuf};

pub const BOARD: &str = "integration/t3/native-board.mjs";
pub const FINISH: &str = "integration/t3/provider/review-host.mjs";
const HOST_LIMIT: usize = 2 * 1024 * 1024;
const EXE_LIMIT: usize = 8 * 1024 * 1024;

// Win32 resolves device names even with an extension, and strips trailing
// spaces and periods. Reject ambiguous input before Path normalizes it. One
// manifest rule on every system, so a package never fits only one of them.
pub fn segment(name: &str) -> bool {
    let stem = name
        .split('.')
        .next()
        .unwrap_or("")
        .trim_end()
        .to_ascii_uppercase();
    let port = stem
        .strip_prefix("COM")
        .or_else(|| stem.strip_prefix("LPT"));
    !name.is_empty()
        && !name.ends_with([' ', '.'])
        && !name.contains(['/', '\\', ':', '*', '?', '"', '<', '>', '|'])
        && !name.chars().any(char::is_control)
        && !matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        )
        && !port.is_some_and(|n| {
            matches!(n.as_bytes(), [b'1'..=b'9']) || matches!(n, "\u{b9}" | "\u{b2}" | "\u{b3}")
        })
}

/// A file of the package under its host folder, named as this system does.
pub fn hosted(root: &Path, name: &str) -> PathBuf {
    root.join("host").join(name.replace('/', MAIN_SEPARATOR_STR))
}

#[derive(Default)]
pub struct Locks {
    directories: BTreeMap<PathBuf, Held>,
    files: Vec<Held>,
}

impl Locks {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn directory(&mut self, path: &Path) -> Result<(), ()> {
        system::checked_path(path)?;
        self.hold_directories(path)
    }

    fn hold_directories(&mut self, path: &Path) -> Result<(), ()> {
        // Open from the root down. Never traverse an unchecked ancestor.
        let missing: Vec<_> = path
            .ancestors()
            .take_while(|p| !self.directories.contains_key(*p))
            .collect();
        for parent in missing.into_iter().rev() {
            self.directories
                .insert(parent.to_owned(), system::hold(parent, true)?);
        }
        Ok(())
    }

    /// Whether every held file and folder is still the one that was checked.
    pub fn unchanged(&self) -> bool {
        self.directories.values().chain(&self.files).all(Held::unchanged)
    }

    /// Hold a file and return it for reading.
    pub fn file(&mut self, path: &Path) -> Result<&File, ()> {
        system::checked_path(path)?;
        self.hold_directories(path.parent().ok_or(())?)?;
        self.files.push(system::hold(path, false)?);
        self.files.last().map(Held::file).ok_or(())
    }

    fn read(&mut self, path: &Path, limit: usize) -> Result<Vec<u8>, ()> {
        let mut file = self.file(path)?;
        let size = file.metadata().map_err(|_| ())?.len();
        if size == 0 || size > limit as u64 {
            return Err(());
        }
        let mut bytes = vec![0; size as usize];
        file.read_exact(&mut bytes).map_err(|_| ())?;
        Ok(bytes)
    }
}

pub fn sha256(bytes: &[u8]) -> Result<String, ()> {
    let digest = system::sha256_digest(bytes)?;
    let mut hex = String::with_capacity(64);
    for byte in digest {
        write!(hex, "{byte:02x}").map_err(|_| ())?;
    }
    Ok(hex)
}

fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn host_name(operation: &str, name: &str) -> bool {
    (name.starts_with("integration/t3/")
        || (operation == "board" && (name.starts_with("lib/") || name.starts_with("server/"))))
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'/' | b'_' | b'.' | b'-'))
        && name.split('/').all(segment)
        && matches!(
            Path::new(name).extension().and_then(|s| s.to_str()),
            Some("mjs" | "js" | "ts")
        )
}

struct Manifest<'a> {
    operation: &'a str,
    pin: &'a str,
    files: Vec<(&'a str, &'a str)>,
}

fn parse(manifest: &str) -> Result<Manifest<'_>, ()> {
    // Borrow strings directly from the embedded JSON. Escaped representations
    // cannot be borrowed, so there is only one spelling of each file name.
    let (schema, operation, pin, files): (u64, &str, &str, Vec<(&str, &str)>) =
        serde_json::from_str(manifest).map_err(|_| ())?;
    let (entry, forbidden) = match operation {
        "board" => (BOARD, FINISH),
        "finish" => (FINISH, BOARD),
        _ => return Err(()),
    };
    if schema != 2 || !digest(pin) || files.len() > 256 || !files.iter().any(|&(p, _)| p == entry) {
        return Err(());
    }
    let mut previous = "";
    let mut seen = BTreeSet::new();
    for &(name, hash) in &files {
        if name <= previous
            || !host_name(operation, name)
            || !digest(hash)
            || name.eq_ignore_ascii_case(forbidden)
            || !seen.insert(name.to_ascii_lowercase())
        {
            return Err(());
        }
        previous = name;
    }
    Ok(Manifest {
        operation,
        pin,
        files,
    })
}

pub fn identity(manifest: &str) -> Result<(&str, &str), ()> {
    let metadata = parse(manifest)?;
    Ok((metadata.operation, metadata.pin))
}

pub fn verify(
    locks: &mut Locks,
    local: &Path,
    actual_exe: &Path,
    manifest: &str,
) -> Result<(), ()> {
    let Manifest {
        operation,
        pin,
        files,
    } = parse(manifest)?;
    let root = local.join("AskerDo-T3-Development").join("native").join(pin);
    let exe = root.join(system::PROGRAM);
    let receipt = root.join("installed.json");
    let host = root.join("host");
    if actual_exe.as_os_str() != exe.as_os_str() {
        return Err(());
    }
    locks.directory(local)?;
    let hash = sha256(&locks.read(&exe, EXE_LIMIT)?)?;
    let stamp = format!(
        "{{\"schema\":2,\"operation\":\"{operation}\",\"digest\":\"{pin}\",\"sha256\":\"{hash}\"}}\n"
    );
    if locks.read(&receipt, stamp.len())? != stamp.as_bytes() {
        return Err(());
    }

    let mut entries = BTreeSet::from([exe, receipt, host.clone()]);
    let mut directories = BTreeSet::from([root.clone(), host.clone()]);
    for (name, hash) in files {
        let path = hosted(&root, name);
        if sha256(&locks.read(&path, HOST_LIMIT)?)? != hash {
            return Err(());
        }
        for dir in path.ancestors().skip(1).take_while(|p| *p != host) {
            if !directories.insert(dir.to_owned()) {
                break;
            }
            entries.insert(dir.to_owned());
        }
        entries.insert(path);
    }
    // All declared files and implied directories are now held. Enumerate
    // last to catch additions during hashing and require exact on-disk case.
    for dir in directories {
        for item in fs::read_dir(dir).map_err(|_| ())? {
            if !entries.remove(&item.map_err(|_| ())?.path()) {
                return Err(());
            }
        }
    }
    entries.is_empty().then_some(()).ok_or(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs::OpenOptions;
    use std::sync::atomic::{AtomicUsize, Ordering};

    const PIN: &str = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    fn manifest(operation: &str, names: &[&str]) -> String {
        let files: Vec<_> = names.iter().map(|name| (name, ABC)).collect();
        serde_json::to_string(&(2, operation, PIN, files)).unwrap()
    }

    struct Fixture {
        local: PathBuf,
        root: PathBuf,
        exe: PathBuf,
        entry: PathBuf,
        receipt: PathBuf,
        manifest: String,
    }

    impl Fixture {
        fn new(operation: &str) -> Self {
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let temp = std::env::temp_dir();
            // A Mac's temporary folder is named through a link.
            let temp = if cfg!(windows) { temp } else { temp.canonicalize().unwrap() };
            let local = temp.join(format!(
                "askerdo-pkg-test-{}-{}",
                std::process::id(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir(&local).unwrap();
            let root = local.join("AskerDo-T3-Development").join("native").join(PIN);
            let exe = root.join(system::PROGRAM);
            let receipt = root.join("installed.json");
            let name = if operation == "board" { BOARD } else { FINISH };
            let entry = hosted(&root, name);
            let package = Self {
                local,
                root,
                exe,
                entry,
                receipt,
                manifest: manifest(operation, &[name]),
            };
            fs::create_dir_all(package.entry.parent().unwrap()).unwrap();
            fs::write(&package.exe, b"abc").unwrap();
            fs::write(&package.entry, b"abc").unwrap();
            fs::write(&package.receipt, format!(
                "{{\"schema\":2,\"operation\":\"{operation}\",\"digest\":\"{PIN}\",\"sha256\":\"{ABC}\"}}\n"
            )).unwrap();
            package
        }

        fn check(&self) -> Result<(), ()> {
            verify(&mut Locks::new(), &self.local, &self.exe, &self.manifest)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.local).unwrap();
        }
    }

    #[test]
    fn both_operations_hold_the_complete_package_until_drop() {
        for operation in ["board", "finish"] {
            let f = Fixture::new(operation);
            let mut locks = Locks::new();
            verify(&mut locks, &f.local, &f.exe, &f.manifest).unwrap();
            assert!(locks.unchanged());
            if cfg!(not(windows)) {
                // Nothing is held here, so the change has to be seen.
                fs::write(&f.entry, b"abd").unwrap();
                assert!(!locks.unchanged());
                continue;
            }
            for path in [&f.exe, &f.receipt, &f.entry] {
                assert!(OpenOptions::new().write(true).open(path).is_err());
                assert!(fs::remove_file(path).is_err());
            }
            let parent = f.local.join("AskerDo-T3-Development");
            let moved = f.local.join("moved");
            assert!(fs::rename(&parent, &moved).is_err());
            drop(locks);
            fs::write(&f.entry, b"changed").unwrap();
            fs::remove_file(&f.exe).unwrap();
            fs::rename(parent, moved).unwrap();
        }
    }

    #[test]
    fn binds_the_running_path_receipt_and_hashes() {
        let f = Fixture::new("board");
        assert!(verify(&mut Locks::new(), &f.local, &f.entry, &f.manifest).is_err());
        let stamp = fs::read_to_string(&f.receipt).unwrap();
        for invalid in [
            stamp.replace('\n', "\r\n"),
            stamp.trim_end().to_owned(),
            stamp.replace("board", "finish"),
            stamp.replace(PIN, ABC),
            stamp.replace(ABC, PIN),
            stamp.replace("{", "{ "),
            stamp.replace("\"schema\":2", "\"schema\":1"),
        ] {
            fs::write(&f.receipt, invalid).unwrap();
            assert!(f.check().is_err());
        }
        fs::write(&f.receipt, stamp).unwrap();
        for file in [&f.entry, &f.exe] {
            fs::write(file, b"abd").unwrap();
            assert!(f.check().is_err());
            fs::write(file, b"abc").unwrap();
        }
        f.check().unwrap();
    }

    #[test]
    fn inventory_rejects_missing_extra_and_misspelled_entries() {
        let mut f = Fixture::new("finish");
        let extra = hosted(&f.root, "integration/t3/data-2.0/_view.js");
        fs::create_dir_all(extra.parent().unwrap()).unwrap();
        assert!(f.check().is_err());
        fs::write(&extra, b"abc").unwrap();
        assert!(f.check().is_err());
        f.manifest = manifest("finish", &["integration/t3/data-2.0/_view.js", FINISH]);
        f.check().unwrap();
        for dir in [&f.root, f.entry.parent().unwrap()] {
            let unexpected = dir.join("package.json");
            fs::write(&unexpected, b"{}").unwrap();
            assert!(f.check().is_err());
            fs::remove_file(unexpected).unwrap();
        }
        let renamed = extra.with_file_name("_View.js");
        fs::rename(&extra, &renamed).unwrap();
        assert!(f.check().is_err());
        fs::remove_file(renamed).unwrap();
        assert!(f.check().is_err());
    }

    #[test]
    fn rejects_links_wrong_types_and_conflicting_writers() {
        let f = Fixture::new("finish");
        assert!(Locks::new().file(&f.root).is_err());
        assert!(Locks::new().directory(&f.entry).is_err());
        let writer = OpenOptions::new().write(true).open(&f.entry).unwrap();
        // Only Windows can refuse a file that is open for writing.
        assert_eq!(f.check().is_err(), cfg!(windows));
        drop(writer);
        let alias = f.local.join("alias");
        fs::hard_link(&f.entry, &alias).unwrap();
        assert!(f.check().is_err());
        fs::remove_file(&alias).unwrap();
        f.check().unwrap();
        #[cfg(windows)]
        let made = std::os::windows::fs::symlink_dir(&f.root, &alias);
        #[cfg(not(windows))]
        let made = std::os::unix::fs::symlink(&f.root, &alias);
        // Creating symlinks can require a privilege on Windows.
        match made {
            Ok(()) => {
                assert!(Locks::new().file(&alias.join("installed.json")).is_err());
                let _ = fs::remove_dir(&alias).or_else(|_| fs::remove_file(&alias));
            }
            Err(e) => assert_eq!(e.raw_os_error(), Some(1314)),
        }
    }

    #[test]
    fn bounds_reads_before_allocation() {
        let f = Fixture::new("board");
        for (path, limit) in [(&f.entry, HOST_LIMIT), (&f.exe, EXE_LIMIT)] {
            for size in [0, limit, limit + 1] {
                File::create(path).unwrap().set_len(size as u64).unwrap();
                assert_eq!(Locks::new().read(path, limit).is_ok(), size == limit);
            }
        }
    }

    #[test]
    fn rejects_noncanonical_manifests() {
        let good = manifest("board", &[BOARD]);
        assert!(
            parse(&manifest(
                "board",
                &[BOARD, "lib/builder.js", "server/verbs/a.mjs"]
            ))
            .is_ok()
        );
        for bad in [
            manifest("board", &[BOARD, "scripts/extra.mjs"]),
            manifest("finish", &[FINISH, "lib/builder.js"]),
            manifest("other", &[BOARD]),
            manifest("board", &[FINISH]),
            manifest("finish", &[BOARD]),
            manifest("finish", &[FINISH, BOARD]),
            manifest("board", &[FINISH, BOARD]),
            manifest("board", &[BOARD, BOARD]),
            manifest("board", &["integration/t3/Native-board.mjs", BOARD]),
            manifest("board", &[BOARD, "integration/t3/a.ts"]),
            good.replace("[2,", "[1,"),
            good.replace(PIN, &PIN.to_uppercase()),
            good.replace(ABC, &ABC[..63]),
            good.replace('/', r"\u002f"),
            good.replace("/", r"\\/"),
            format!("{good}[]"),
        ] {
            assert!(parse(&bad).is_err(), "{bad}");
        }
        for bad in [
            "../a.js",
            "./a.js",
            "/a.js",
            "a//b.js",
            "a./b.js",
            "a\\b.js",
            "a.js.",
            "a.js:evil.js",
            "nul.js",
            "a\u{1f}.js",
            "a%2fb.js",
            "a.ps1",
            "a.sql",
            "a.JS",
            "a b.js",
        ] {
            assert!(
                !host_name("board", &format!("integration/t3/{bad}")),
                "{bad:?}"
            );
        }
        for ext in ["mjs", "js", "ts"] {
            assert!(host_name(
                "board",
                &format!("integration/t3/data_v2/example-1.{ext}")
            ));
        }
        let files: Vec<_> = (0..256)
            .map(|i| format!("integration/t3/{i:03}.ts"))
            .collect();
        let mut names: Vec<_> = files.iter().map(String::as_str).collect();
        names.push(BOARD);
        assert!(parse(&manifest("board", &names)).is_err());
        parse(&manifest("board", &names[1..])).unwrap();
    }
}
