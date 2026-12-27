/* THE OPEN FRAME: the SERVER builds the frame from a
 * record's own refs, so nothing here parses a template, resolves a path, names
 * a program, writes a file or touches the icon. Three shapes and no fourth. */
use std::sync::Arc;

use serde_json::Value;

use crate::{App, sys};

/* The two verbs lib/open-in.mjs puts on a frame, and nothing else reaches
 * the shell. `runas` would raise a UAC prompt. */
pub const VERBS: [&str; 2] = ["open", "openas"];

/* lib/open-in.mjs's OPEN_KINDS verbatim, the two lists kept equal by hand
 * (docs/desktop-capabilities.md says so). */
pub const OPEN_KINDS: [&str; 7] = [
    "open", "openwith", "reveal", "editor", "project", "terminal", "claude",
];

#[derive(Debug, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))] // a Mac runs the url shape alone
pub enum Frame {
    Verb { kind: String, verb: String, path: String },
    Url { kind: String, url: String },
    Exec { kind: String, exe: String, args: Vec<String> },
}

impl Frame {
    pub fn kind(&self) -> &str {
        match self {
            Frame::Verb { kind, .. } | Frame::Url { kind, .. } | Frame::Exec { kind, .. } => kind,
        }
    }
}

fn text(value: &Value, key: &str) -> Option<String> {
    value.get(key).and_then(|v| v.as_str()).map(|s| s.to_string())
}

/* Exactly ONE of the three shapes, checked before anything is called: a frame
 * carrying both a url and an exe is two instructions and this exe follows
 * neither. */
pub fn parse(data: &str) -> Result<Frame, String> {
    let Ok(value) = serde_json::from_str::<Value>(data) else {
        return Err("the frame was not JSON".into());
    };
    let kind = text(&value, "kind").unwrap_or_default();
    if kind.is_empty() {
        return Err("the frame named no kind".into());
    }
    if !OPEN_KINDS.contains(&kind.as_str()) {
        return Err(format!("the frame named a kind this exe does not open: {kind}"));
    }
    let verb = text(&value, "verb");
    let path = text(&value, "path");
    let url = text(&value, "url");
    let exe = text(&value, "exe");
    let shapes = [verb.is_some() || path.is_some(), url.is_some(), exe.is_some()];
    if shapes.iter().filter(|seen| **seen).count() != 1 {
        return Err("the frame is not exactly one of the three shapes".into());
    }
    if let Some(url) = url {
        if url.is_empty() {
            return Err("the frame carried an empty url".into());
        }
        return Ok(Frame::Url { kind, url });
    }
    if let Some(exe) = exe {
        if exe.is_empty() {
            return Err("the frame carried an empty program".into());
        }
        /* an absent args is an empty argv, and a non-string entry is dropped
           rather than stringified: the server sends strings */
        let args = value
            .get("args")
            .and_then(|v| v.as_array())
            .map(|list| {
                list.iter()
                    .filter_map(|v| v.as_str().map(|s| s.to_string()))
                    .collect::<Vec<String>>()
            })
            .unwrap_or_default();
        return Ok(Frame::Exec { kind, exe, args });
    }
    let (Some(verb), Some(path)) = (verb, path) else {
        return Err("the frame carried a verb with no path, or a path with no verb".into());
    };
    if verb.is_empty() || path.is_empty() {
        return Err("the frame carried an empty verb or path".into());
    }
    if !VERBS.contains(&verb.as_str()) {
        return Err(format!("the frame named a verb this exe does not run: {verb}"));
    }
    Ok(Frame::Verb { kind, verb, path })
}

/* Reads the frame and hands it to the system's own half, which writes one journal line
 * per open. */
pub fn apply(app: &Arc<App>, data: &str) {
    match parse(data) {
        Ok(frame) => sys::opener::run(Arc::clone(app), frame),
        Err(why) => app.journal.line(&format!("open refused: {why}")),
    }
}

/* WHAT IS PINNED HERE is the frame reading and the refusals. */
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_three_shapes_parse_and_nothing_else_does() {
        assert_eq!(
            parse(r#"{"kind":"open","verb":"open","path":"C:\\x\\a.md"}"#).unwrap(),
            Frame::Verb {
                kind: "open".into(),
                verb: "open".into(),
                path: "C:\\x\\a.md".into(),
            }
        );
        assert_eq!(
            parse(r#"{"kind":"editor","url":"vscode://file/C:/x/a.md:42:7"}"#).unwrap(),
            Frame::Url {
                kind: "editor".into(),
                url: "vscode://file/C:/x/a.md:42:7".into(),
            }
        );
        assert_eq!(
            parse(r#"{"kind":"terminal","exe":"wt.exe","args":["-d","C:\\x"]}"#).unwrap(),
            Frame::Exec {
                kind: "terminal".into(),
                exe: "wt.exe".into(),
                args: vec!["-d".into(), "C:\\x".into()],
            }
        );
    }

    /* A frame carrying two shapes is two instructions, and this exe follows
       neither: the refusal is one line and no call. */
    #[test]
    fn a_frame_that_is_not_exactly_one_shape_is_refused() {
        assert!(parse(r#"{"kind":"editor","url":"vscode://x","exe":"code"}"#).is_err());
        assert!(parse(r#"{"kind":"open","verb":"open"}"#).is_err());
        assert!(parse(r#"{"kind":"open","path":"C:\\x"}"#).is_err());
        assert!(parse(r#"{"kind":"open"}"#).is_err());
        assert!(parse(r#"{"verb":"open","path":"C:\\x"}"#).is_err());
        assert!(parse(r#"{"kind":"open","verb":"","path":"C:\\x"}"#).is_err());
        assert!(parse(r#"{"kind":"terminal","exe":""}"#).is_err());
        assert!(parse(r#"{"kind":"editor","url":""}"#).is_err());
        assert!(parse("not json at all").is_err());
    }

    /* An empty args is an argv of one, which is what a command template naming a
       program and no arguments builds. */
    #[test]
    fn an_absent_or_empty_args_is_an_empty_argv() {
        assert_eq!(
            parse(r#"{"kind":"editor","exe":"code"}"#).unwrap(),
            Frame::Exec { kind: "editor".into(), exe: "code".into(), args: Vec::new() }
        );
        assert_eq!(
            parse(r#"{"kind":"editor","exe":"code","args":[]}"#).unwrap(),
            Frame::Exec { kind: "editor".into(), exe: "code".into(), args: Vec::new() }
        );
    }

    /* THE ARGUMENT SURVIVES THE ARRAY: a space, a quote and a backslash are
       carried as one element and never re-split, which is the redline both ends
       of the wire keep. */
    #[test]
    fn an_argument_carrying_a_space_a_quote_and_a_backslash_survives_whole() {
        let frame = parse(r#"{"kind":"editor","exe":"code","args":["C:\\a b\\say \"hi\".md"]}"#)
            .unwrap();
        assert_eq!(
            frame,
            Frame::Exec {
                kind: "editor".into(),
                exe: "code".into(),
                args: vec!["C:\\a b\\say \"hi\".md".into()],
            }
        );
    }

    /* A verb the server never sends is refused BEFORE any shell call, and
       the sentence names it. */
    #[test]
    fn a_verb_this_exe_does_not_run_is_refused_by_name() {
        let why = parse(r#"{"kind":"open","verb":"runas","path":"C:\\x\\setup.exe"}"#).unwrap_err();
        assert_eq!(why, "the frame named a verb this exe does not run: runas");
        assert!(parse(r#"{"kind":"open","verb":"print","path":"C:\\x\\a.md"}"#).is_err());
        assert_eq!(VERBS, ["open", "openas"]);
    }

    /* And a kind the server never sends, with the seven pinned by value
       against lib/open-in.mjs's OPEN_KINDS. */
    #[test]
    fn a_kind_this_exe_does_not_open_is_refused_by_name() {
        let why = parse(r#"{"kind":"shell","verb":"open","path":"C:\\x\\a.md"}"#).unwrap_err();
        assert_eq!(why, "the frame named a kind this exe does not open: shell");
        assert_eq!(
            OPEN_KINDS,
            ["open", "openwith", "reveal", "editor", "project", "terminal", "claude"]
        );
    }

    /* The refusal words the exe writes, pinned so a reader of a journal and a
       reader of this file see the same sentences. */
    #[test]
    fn the_refusal_sentences_are_the_ones_the_journal_carries() {
        assert_eq!(parse("{").unwrap_err(), "the frame was not JSON");
        assert_eq!(parse("{}").unwrap_err(), "the frame named no kind");
        assert_eq!(
            parse(r#"{"kind":"editor","url":"vscode://x","exe":"code"}"#).unwrap_err(),
            "the frame is not exactly one of the three shapes"
        );
        assert_eq!(
            parse(r#"{"kind":"editor","url":""}"#).unwrap_err(),
            "the frame carried an empty url"
        );
        assert_eq!(
            parse(r#"{"kind":"terminal","exe":""}"#).unwrap_err(),
            "the frame carried an empty program"
        );
        assert_eq!(
            parse(r#"{"kind":"open","verb":"open"}"#).unwrap_err(),
            "the frame carried a verb with no path, or a path with no verb"
        );
        assert_eq!(
            parse(r#"{"kind":"open","verb":"","path":"C:\\x"}"#).unwrap_err(),
            "the frame carried an empty verb or path"
        );
    }

    /* The kind travels with the frame, because the journal line names it and Windows'
       picker is chosen by it. */
    #[test]
    fn every_frame_carries_its_kind() {
        assert_eq!(
            parse(r#"{"kind":"project","url":"vscode://file/C:/x/"}"#).unwrap().kind(),
            "project"
        );
        assert_eq!(
            parse(r#"{"kind":"terminal","exe":"wt.exe"}"#).unwrap().kind(),
            "terminal"
        );
        assert_eq!(
            parse(r#"{"kind":"openwith","verb":"openas","path":"C:\\x\\a.md"}"#)
                .unwrap()
                .kind(),
            "openwith"
        );
    }
}
