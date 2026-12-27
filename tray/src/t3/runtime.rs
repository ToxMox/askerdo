//! Establish the trusted paths without consulting PATH or a project directory.
use crate::package::Locks;
use crate::system;
use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::process::Command;

pub const MISSING: &str = "Cannot verify a supported T3 Code desktop. It may still be updating. Reconnect when T3 Code has finished.";
pub const OLDER: &str = "Cannot verify a supported T3 Code desktop. This version is older than AskerDo supports. Update T3 Code, then reconnect.";
pub const ALTERED: &str = "Cannot verify a supported T3 Code desktop. Its signature or files do not match what T3 published. Reinstall T3 Code, then reconnect.";
pub const DIFFERENT: &str = "Cannot verify a supported T3 Code desktop. This version works differently from the ones AskerDo supports. Update AskerDo, then reconnect.";
/// T3 may still be updating, so a later try can succeed.
pub const AWAY: [&str; 1] = [MISSING];
pub const BLOCKED: [&str; 2] = [OLDER, DIFFERENT];

/// A desktop AskerDo knows by its executable's name. `fixed` pins one exact
/// release. Without it, `reviewed` is the oldest nightly accepted and the
/// publisher and server files are verified instead.
pub struct Build {
    pub app: &'static str,
    pub reviewed: &'static str,
    pub fixed: Option<[u16; 4]>,
}

/// The oldest nightly AskerDo reads, on either system.
pub const NIGHTLY: &str = "0.1.18-nightly.20261221.6574";

/// A nightly's release, date and run in the order T3 publishes them.
fn nightly(version: &str) -> Option<[u32; 5]> {
    let (release, run) = version.split_once("-nightly.")?;
    let parts: Vec<_> = release.split('.').chain(run.split('.')).collect();
    let exact = parts.len() == 5
        && release.split('.').count() == 3
        && parts[3].len() == 8
        && parts.iter().all(|p| {
            (1..=9).contains(&p.len())
                && p.bytes().all(|b| b.is_ascii_digit())
                && (*p == "0" || !p.starts_with('0'))
        });
    let numbers: Vec<u32> = parts.iter().filter_map(|p| p.parse().ok()).collect();
    exact.then(|| numbers.try_into().ok()).flatten()
}

impl Build {
    pub fn accepts(&self, fixed: [u16; 4], version: &str) -> Result<(), &'static str> {
        if let Some(pin) = self.fixed {
            return (fixed == pin && version == self.reviewed)
                .then_some(())
                .ok_or(DIFFERENT);
        }
        let found = nightly(version).ok_or(DIFFERENT)?;
        (Some(found) >= nightly(self.reviewed))
            .then_some(())
            .ok_or(OLDER)
    }
}

#[derive(Clone)]
pub struct Runtime {
    /// Where AskerDo keeps its program files.
    pub local: PathBuf,
    /// For a throwaway profile.
    pub temp: PathBuf,
    pub base: PathBuf,
    pub app: PathBuf,
    pub node: PathBuf,
    /// The user's own copy of Node, so its publisher is checked too.
    pub own_node: bool,
    pub bin: PathBuf,
    pub host: Option<String>,
    pub port: Option<String>,
    pub build: &'static Build,
    pub child: Vec<(&'static str, OsString)>,
}

pub fn checked(name: &str, expected: &Path, required: bool) -> Result<(), ()> {
    match std::env::var_os(name) {
        None if !required => Ok(()),
        Some(value) if value.eq_ignore_ascii_case(expected.as_os_str()) => Ok(()),
        _ => Err(()),
    }
}

pub fn setting(name: &str) -> Result<Option<String>, ()> {
    std::env::var_os(name)
        .map(|s| s.into_string().map_err(|_| ()))
        .transpose()
}

impl Runtime {
    pub fn load() -> Result<Self, &'static str> {
        system::find()
    }

    /// Hold the installed files for this process's lifetime, verify them and
    /// return the desktop's version. The running server must report the same.
    pub fn lock(&self, locks: &mut Locks) -> Result<String, &'static str> {
        locks
            .directory(&self.base)
            .map_err(|_| "Cannot lock the local T3 profile folder.")?;
        system::verify(self, locks)
    }

    /// The same files once more before a grant, where a system cannot hold them.
    pub fn still(&self, locks: &Locks, version: &str) -> Result<(), ()> {
        system::verify_again(self, locks, version)
    }

    /// Nobody has reviewed this exact version, so its commands are tried first.
    pub fn unreviewed(&self, version: &str) -> bool {
        version != self.build.reviewed
    }

    /// The same installation on an empty throwaway profile.
    pub fn private(&self, home: &Path) -> Self {
        let mut other = self.clone();
        other.base = home.join(".t3");
        for (name, value) in &mut other.child {
            if !system::FIXED.contains(name) {
                *value = home.into();
            }
        }
        other.child.push(("T3CODE_TELEMETRY_ENABLED", "false".into()));
        other.child.push(("OTEL_SDK_DISABLED", "true".into()));
        other
    }

    pub fn child(&self, issuer: bool, args: &[OsString]) -> Command {
        let mut command = Command::new(if issuer { &self.app } else { &self.node });
        command
            .env_clear()
            .envs(self.child.iter().map(|(k, v)| (OsStr::new(k), v)));
        if issuer {
            command
                .env("ELECTRON_RUN_AS_NODE", "1")
                .env("T3CODE_HOME", &self.base);
        }
        command.args(args).current_dir(&self.base);
        command
    }
}

/// The verified installation and what keeps or shows it unchanged.
pub struct Trusted<'a> {
    pub runtime: &'a Runtime,
    pub locks: &'a Locks,
    pub version: &'a str,
}

#[cfg(test)]
pub mod tests {
    use super::*;

    #[test]
    fn nightlies_need_the_exact_shape_and_never_go_back() {
        let build = Build { app: "nightly", reviewed: NIGHTLY, fixed: None };
        let beta = Build { app: "beta", reviewed: "0.1.16", fixed: Some([0, 1, 16, 0]) };
        let any = [0, 1, 0, 65535];
        for good in [
            "0.1.18-nightly.20261221.6574",
            "0.1.18-nightly.20261221.6575",
            "0.1.18-nightly.20270102.10001",
            "0.1.19-nightly.20261222.6601",
            "0.2.0-nightly.20270301.9",
        ] {
            assert_eq!(build.accepts(any, good), Ok(()), "{good}");
        }
        for old in [
            "0.1.18-nightly.20261221.6573",
            "0.1.18-nightly.20261220.9999",
            "0.1.17-nightly.20270101.9999",
        ] {
            assert_eq!(build.accepts(any, old), Err(OLDER), "{old}");
        }
        for other in [
            "",
            "0.1.19",
            "0.1.19-beta.20270101.9999",
            "0.1.19-NIGHTLY.20270101.9999",
            "0.1.19-nightly.2027011.9999",
            "0.1.19-nightly.20270101",
            "0.1.19-nightly.20270101.9999.1",
            "0.1.19-nightly.20270101.09999",
            "0.1.19-nightly.20270101.+9999",
            "0.1-nightly.19.20270101.9999",
            "0.1.19-nightly.20270101.9999 ",
        ] {
            assert_eq!(build.accepts(any, other), Err(DIFFERENT), "{other}");
        }
        assert_eq!(beta.accepts([0, 1, 16, 0], "0.1.16"), Ok(()));
        assert!(beta.accepts([0, 1, 17, 0], "0.1.17").is_err());
        assert!(beta.accepts([0, 1, 16, 0], build.reviewed).is_err());
    }

    /// The real installation, for opt-in tests that only read its files.
    pub fn installed() -> Runtime {
        let runtime = Runtime::load().expect("a supported T3 desktop on this profile");
        assert!(runtime.build.fixed.is_none(), "T3 Code (Nightly)");
        runtime
    }
}
