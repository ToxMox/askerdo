use std::collections::BTreeSet;
use std::ffi::OsString;
use std::path::Path;

pub struct Selection {
    pub link: String,
    pub environment: String,
    pub scope: String,
    pub finish: Option<Finish>,
    pub saved: Option<Saved>,
}

pub struct Saved {
    pub track: String,
    pub mode: String,
    pub breadth: String,
}

pub struct Finish {
    pub run: String,
    pub message: String,
    pub request: String,
    pub minutes: u16,
}

fn digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn board_id(value: &str) -> bool {
    (1..=1024).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b':' | b'-'))
}

fn review_id(value: &str) -> bool {
    board_id(value) && !value.starts_with(['-', ':'])
}

fn valid_run(run: &str, thread: &str) -> bool {
    if !run.starts_with("run:thread:") {
        return review_id(run);
    }
    // Colon is the only character in a validated thread ID escaped by encodeURIComponent.
    let prefix = format!("run:thread:{}:ordinal:", thread.replace(':', "%3A"));
    run.len() <= 1024
        && run.strip_prefix(&prefix).is_some_and(|ordinal| {
            !ordinal.is_empty()
                && !ordinal.starts_with('0')
                && ordinal.bytes().all(|b| b.is_ascii_digit())
        })
}

fn runtime_setting(upper: &str) -> bool {
    matches!(
        upper,
        "VITE_DEV_SERVER_URL"
            | "NODE_OPTIONS"
            | "NODE_PATH"
            | "ELECTRON_RUN_AS_NODE"
            | "PSEXECUTIONPOLICYPREFERENCE"
    ) || ["COR_", "CORECLR_", "COMPLUS_", "DOTNET_", "DYLD_"]
        .iter()
        .any(|prefix| upper.starts_with(prefix))
}

// Check the original pairs before any case-insensitive lookup can hide duplicates.
// Only the exact UI spellings are accepted. Never copy unrelated values into the selection.
fn fields<'a, const N: usize>(
    vars: &'a [(OsString, OsString)],
    required: [&str; N],
) -> Result<[&'a str; N], ()> {
    let mut seen = BTreeSet::new();
    let mut values = [""; N];
    for (name, value) in vars {
        let name = name.to_str().ok_or(())?;
        let value = value.to_str().ok_or(())?;
        // Windows can include a hidden current-directory variable such as =C:.
        let drive = matches!(name.as_bytes(), [b'=', b'A'..=b'Z' | b'a'..=b'z', b':']);
        if name.is_empty()
            || name.trim() != name
            || name.chars().any(char::is_control)
            || (name.contains('=') && !drive)
            || value.contains('\0')
        {
            return Err(());
        }
        let upper = name.to_uppercase();
        if runtime_setting(&upper) {
            return Err(());
        }
        if upper.starts_with("ASKERDO_") {
            let index = required.iter().position(|&key| key == name).ok_or(())?;
            values[index] = value;
        }
        if !seen.insert(upper) {
            return Err(());
        }
    }
    if values.contains(&"") {
        return Err(());
    }
    Ok(values)
}

fn split_link(link: &str, valid: fn(&str) -> bool) -> Result<(&str, &str), ()> {
    let (environment, thread) = link
        .strip_prefix("t3-thread://v2/")
        .and_then(|s| s.split_once('/'))
        .ok_or(())?;
    if !valid(environment) || !valid(thread) {
        return Err(());
    }
    Ok((environment, thread))
}

/// `background` is the supervised form of a saved board and of nothing else.
/// Only there may the worker read the scope itself.
pub fn parse(
    kind: &str,
    pin: &str,
    vars: &[(OsString, OsString)],
    background: bool,
) -> Result<Selection, ()> {
    if !digest(pin) {
        return Err(());
    }
    let mut saved = None;
    let (link, environment, scope, finish) = match kind {
        "board" => {
            let [link, scope, package, track, mode, breadth] = fields(
                vars,
                [
                    "ASKERDO_BOARD_LINK",
                    "ASKERDO_BOARD_SCOPE",
                    "ASKERDO_BOARD_PACKAGE",
                    "ASKERDO_BOARD_TRACK",
                    "ASKERDO_BOARD_MODE",
                    "ASKERDO_BOARD_BREADTH",
                ],
            )?;
            // The local server starts it for a thread, and the reader finds the thread's own track.
            if package != pin
                || !background
                || mode != "project"
                || track != "none"
                || !matches!(breadth, "track" | "workstream")
            {
                return Err(());
            }
            let (environment, _) = split_link(link, board_id)?;
            saved = Some(Saved {
                track: track.into(),
                mode: mode.into(),
                breadth: breadth.into(),
            });
            (link, environment, scope, None)
        }
        "finish" => {
            let [link, scope, run, message, request, minutes] = fields(
                vars,
                [
                    "ASKERDO_FINISH_LINK",
                    "ASKERDO_FINISH_SCOPE",
                    "ASKERDO_FINISH_RUN",
                    "ASKERDO_FINISH_MESSAGE",
                    "ASKERDO_FINISH_REQUEST",
                    "ASKERDO_FINISH_MINUTES",
                ],
            )?;
            let (environment, thread) = split_link(link, review_id)?;
            if !valid_run(run, thread) || !review_id(message) || !digest(request) {
                return Err(());
            }
            let minutes = match minutes {
                "15" => 15,
                "60" => 60,
                "240" => 240,
                "480" => 480,
                _ => return Err(()),
            };
            let finish = Finish {
                run: run.into(),
                message: message.into(),
                request: request.into(),
                minutes,
            };
            (link, environment, scope, Some(finish))
        }
        _ => return Err(()),
    };
    let read_there = background && scope == "host";
    if (background && saved.is_none()) || !(digest(scope) || read_there) {
        return Err(());
    }
    Ok(Selection {
        link: link.into(),
        environment: environment.into(),
        scope: scope.into(),
        finish,
        saved,
    })
}

impl Finish {
    pub fn issuer_args(&self, bin: &Path, base: &Path) -> Vec<OsString> {
        vec![
            bin.into(),
            "auth".into(),
            "session".into(),
            "issue".into(),
            "--base-dir".into(),
            base.into(),
            "--scope".into(),
            "orchestration:read".into(),
            "--ttl".into(),
            format!("{}m", self.minutes).into(),
            "--label".into(),
            "AskerDo turn review".into(),
            "--json".into(),
        ]
    }

    pub fn worker_args(
        &self,
        selection: &Selection,
        entry: &Path,
        origin: &str,
        check: bool,
    ) -> Vec<OsString> {
        let mut args = vec![entry.into()];
        args.extend(
            [
                "--url",
                origin,
                "--thread",
                &selection.link,
                "--scope",
                &selection.scope,
                "--run",
                &self.run,
                "--message",
                &self.message,
                "--request",
                &self.request,
                "--minutes",
                &self.minutes.to_string(),
            ]
            .map(OsString::from),
        );
        if check {
            args.push("--check".into());
        }
        args
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const PIN: &str = "a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0a0";
    const SCOPE: &str = "1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b1b";
    const REQUEST: &str = "cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd";
    const LINK: &str = "t3-thread://v2/local_1/thread:a-b";
    const RUN: &str = "run:thread:thread%3Aa-b:ordinal:12";
    const ORIGIN: &str = "http://[::1]:4567";
    const ENTRY: &str = r"C:\Test Folder\entry.mjs";
    const BIN: &str = r"C:\T3 Code\bin.mjs";
    const BASE: &str = r"C:\Test User\.t3";

    type Vars = Vec<(OsString, OsString)>;

    fn board() -> Vars {
        [
            ("ASKERDO_BOARD_LINK", LINK),
            ("ASKERDO_BOARD_SCOPE", SCOPE),
            ("ASKERDO_BOARD_PACKAGE", PIN),
            ("ASKERDO_BOARD_TRACK", "none"),
            ("ASKERDO_BOARD_MODE", "project"),
            ("ASKERDO_BOARD_BREADTH", "track"),
        ]
        .map(|(k, v)| (k.into(), v.into()))
        .into()
    }

    fn finish() -> Vars {
        vec![
            ("ASKERDO_FINISH_LINK".into(), LINK.into()),
            ("ASKERDO_FINISH_SCOPE".into(), SCOPE.into()),
            ("ASKERDO_FINISH_RUN".into(), RUN.into()),
            ("ASKERDO_FINISH_MESSAGE".into(), "_msg:1".into()),
            ("ASKERDO_FINISH_REQUEST".into(), REQUEST.into()),
            ("ASKERDO_FINISH_MINUTES".into(), "60".into()),
        ]
    }

    #[test]
    fn configured_board_requires_one_complete_selection() {
        let mut vars = board();
        vars.push(("T3CODE_TERMINAL_SHELL".into(), "ignored".into()));
        let selection = parse("board", PIN, &vars, true).unwrap();
        assert!(selection.saved.is_some() && selection.finish.is_none());
        assert_eq!(selection.environment, "local_1");
        assert!(parse("board", PIN, &vars, false).is_err());
        for (index, bad) in [(2, SCOPE), (3, "TR-1"), (4, "pickup"), (5, "all")] {
            let mut altered = vars.clone();
            altered[index].1 = bad.into();
            assert!(parse("board", PIN, &altered, true).is_err());
        }
        // A supervisor may leave the scope to the worker.
        vars[1].1 = "host".into();
        assert!(parse("board", PIN, &vars, true).is_ok());
        assert!(parse("finish", PIN, &finish(), true).is_err());
    }

    #[test]
    fn review_preflight_and_worker_share_exact_selection_and_duration() {
        for minutes in [15, 60, 240, 480] {
            let limit = minutes.to_string();
            let mut vars = finish();
            vars[5].1 = limit.clone().into();
            let selection = parse("finish", PIN, &vars, false).unwrap();
            assert_eq!(selection.environment, "local_1");
            let finish = selection.finish.as_ref().unwrap();
            assert_eq!(
                finish.issuer_args(Path::new(BIN), Path::new(BASE)),
                [
                    BIN,
                    "auth",
                    "session",
                    "issue",
                    "--base-dir",
                    BASE,
                    "--scope",
                    "orchestration:read",
                    "--ttl",
                    &format!("{limit}m"),
                    "--label",
                    "AskerDo turn review",
                    "--json",
                ]
            );
            let args = |check| finish.worker_args(&selection, Path::new(ENTRY), ORIGIN, check);
            let mut expected = vec![
                ENTRY,
                "--url",
                ORIGIN,
                "--thread",
                LINK,
                "--scope",
                SCOPE,
                "--run",
                RUN,
                "--message",
                "_msg:1",
                "--request",
                REQUEST,
                "--minutes",
                &limit,
            ];
            assert_eq!(args(false), expected);
            expected.push("--check");
            assert_eq!(args(true), expected);
        }
    }

    #[test]
    fn exact_kind_fields_and_digest_required() {
        for (kind, vars) in [("board", board()), ("finish", finish())] {
            assert!(parse(&kind.to_uppercase(), PIN, &vars, kind == "board").is_err());
            assert!(parse(kind, &PIN.to_uppercase(), &vars, kind == "board").is_err());
            assert!(parse(kind, &PIN[..63], &vars, kind == "board").is_err());
            for index in 0..vars.len() {
                let mut changed = vars.clone();
                changed.remove(index);
                assert!(parse(kind, PIN, &changed, kind == "board").is_err());
                changed.push(vars[index].clone());
                changed.push(vars[index].clone());
                assert!(parse(kind, PIN, &changed, kind == "board").is_err());
                let mut changed = vars.clone();
                changed[index].0.make_ascii_lowercase();
                assert!(parse(kind, PIN, &changed, kind == "board").is_err());
            }
            let mut changed = vars.clone();
            changed[1].1 = SCOPE.to_uppercase().into();
            assert!(parse(kind, PIN, &changed, kind == "board").is_err());
        }
        let mut both = board();
        both.extend(finish());
        assert!(parse("board", PIN, &both, true).is_err());
        assert!(parse("finish", PIN, &both, false).is_err());
    }

    #[test]
    fn rejects_runtime_overrides_unknown_fields_and_malformed_environment() {
        for (kind, mut vars) in [("board", board()), ("finish", finish())] {
            vars.push(("Path".into(), "ignored".into()));
            for name in [
                "PATH",
                "askerDo_EXTRA",
                "Vite_Dev_Server_Url",
                "node_OPTIONS",
                "Node_Path",
                "electron_run_as_node",
                "PSExecutionPolicyPreference",
                "cor_enable_profiling",
                "CORECLR_",
                "COMPlus_Flag",
                "dotnet_STARTUP_HOOKS",
                "DYLD_INSERT_LIBRARIES",
                "",
                "A=B",
                "A\0B",
                "A\nB",
            ] {
                vars.push((name.into(), OsString::new()));
                assert!(parse(kind, PIN, &vars, kind == "board").is_err());
                vars.pop();
            }
            vars.push(("Other".into(), "bad\0value".into()));
            assert!(parse(kind, PIN, &vars, kind == "board").is_err());
        }
    }

    #[cfg(windows)]
    #[test]
    fn rejects_unpaired_surrogates_even_in_unrelated_variables() {
        use std::os::windows::ffi::OsStringExt;
        let invalid = OsString::from_wide(&[0xd800]);
        for pair in [(invalid.clone(), "value".into()), ("Other".into(), invalid)] {
            let mut vars = board();
            vars.push(pair);
            assert!(parse("board", PIN, &vars, true).is_err());
        }
    }

    #[test]
    fn link_grammar_depends_on_operation() {
        let mut board_vars = board();
        let mut review_vars = finish();
        // A thread-bound run would independently reject a changed thread.
        review_vars[2].1 = "plain-run".into();
        for link in [
            "t3-thread://v1/env/id",
            "t3-thread://v2//id",
            "t3-thread://v2/env/",
            "t3-thread://v2/env/id/other",
            "t3-thread://v2/env/id\n",
            "t3-thread://v2/a/b%3Ac",
            &format!("t3-thread://v2/env/{}", "x".repeat(1025)),
        ] {
            for (kind, vars) in [("board", &mut board_vars), ("finish", &mut review_vars)] {
                vars[0].1 = link.into();
                assert!(parse(kind, PIN, vars, kind == "board").is_err());
            }
        }
        for link in ["t3-thread://v2/:env/thread", "t3-thread://v2/env/-thread"] {
            board_vars[0].1 = link.into();
            review_vars[0].1 = link.into();
            assert!(parse("board", PIN, &board_vars, true).is_ok());
            assert!(parse("finish", PIN, &review_vars, false).is_err());
        }
    }

    #[test]
    fn review_run_is_literal_or_bound_to_canonical_encoded_thread() {
        let mut vars = finish();
        for run in ["run:1", &"a".repeat(1024)] {
            vars[2].1 = run.into();
            assert!(parse("finish", PIN, &vars, false).is_ok());
        }
        for run in [
            "run:thread:other:ordinal:1",
            "run:thread:thread:a-b:ordinal:1",
            "run:thread:thread%3aa-b:ordinal:1",
            "run:thread:thread%3Aa-b:ordinal:",
            "run:thread:thread%3Aa-b:ordinal:0",
            "run:thread:thread%3Aa-b:ordinal:01",
            "run:thread:thread%3Aa-b:ordinal:1x",
            "run:thread:mismatch",
            "raw%3Aid",
            "--check",
            &"a".repeat(1025),
            &format!("{RUN}{}", "0".repeat(1025 - RUN.len())),
        ] {
            vars[2].1 = run.into();
            assert!(parse("finish", PIN, &vars, false).is_err());
        }
    }

    #[test]
    fn review_rejects_hostile_message_digest_and_duration() {
        for (index, value) in [
            (3, "-id"),
            (3, ":id"),
            (3, "id --check"),
            (3, "id%20"),
            (3, &"a".repeat(1025)),
            (4, &REQUEST.to_uppercase()),
            (4, &REQUEST[..63]),
            (5, "+15"),
            (5, "060"),
            (5, "30"),
            (5, "480\n"),
            (5, "481"),
        ] {
            let mut vars = finish();
            vars[index].1 = value.into();
            assert!(parse("finish", PIN, &vars, false).is_err());
        }
    }
}
