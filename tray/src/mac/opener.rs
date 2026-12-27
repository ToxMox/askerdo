/* An open frame on a Mac. The board's server opens files there itself (lib/open-in.mjs)
 * and sends none, so a link is all this app opens. */
use std::sync::Arc;

use super::open_link;
use crate::App;
use crate::opener::Frame;

pub fn run(app: Arc<App>, frame: Frame) {
    let line = match &frame {
        Frame::Url { kind, url } => {
            let took = if open_link(url) { "ok" } else { "refused" };
            format!("open {kind} {took}")
        }
        other => format!("open {} refused: the board's server opens files on a Mac", other.kind()),
    };
    app.journal.line(&line);
}
