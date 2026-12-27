/* The install app (docs/t3/mac.md, "The install file"): this program in a bundle that holds a
 * package script. Opened with no argument it starts that script in Terminal and is done.
 *
 * It opens a small file of its own instead of the script, because macOS refuses a downloaded
 * script on a double click, also one inside an app that Apple checked. This program is what the
 * person opened, and a file it writes does not count as downloaded.
 */
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::PathBuf;
use std::time::Duration;

use objc2::rc::autoreleasepool;
use objc2_app_kit::NSWorkspace;
use objc2_foundation::{NSBundle, NSString, NSURL};

/* the one script in the app's Resources, or nothing for the bare program */
pub fn script() -> Option<PathBuf> {
    let program = std::env::current_exe().ok()?;
    if !program.parent()?.ends_with("Contents/MacOS") {
        return None;
    }
    let inside = autoreleasepool(|_| NSBundle::mainBundle().resourcePath().map(|p| p.to_string()))?;
    let mut files = std::fs::read_dir(inside).ok()?.flatten().map(|f| f.path());
    files.find(|p| p.extension().is_some_and(|e| e == "command"))
}

/* one word for sh, whatever is in it */
fn quoted(text: &str) -> String {
    format!("'{}'", text.replace('\'', "'\\''"))
}

pub fn start(script: PathBuf) -> i32 {
    let file = std::env::temp_dir().join(format!("AskerDo-setup-{}.command", std::process::id()));
    let _ = std::fs::remove_file(&file);
    let text = format!("#!/bin/sh\n/bin/rm -f \"$0\"\nexec /bin/sh {}\n", quoted(&script.to_string_lossy()));
    let written = std::fs::OpenOptions::new().write(true).create_new(true).mode(0o700).open(&file).and_then(|mut f| f.write_all(text.as_bytes()));
    let opened = written.is_ok()
        && autoreleasepool(|_| NSWorkspace::sharedWorkspace().openURL(&NSURL::fileURLWithPath(&NSString::from_str(&file.to_string_lossy()))));
    if !opened {
        eprintln!("The setup could not be opened in Terminal.");
        return crate::EXIT_TRAY;
    }
    /* macOS can run a downloaded app from a place that lasts only as long as it is in use, so
       this waits until the script is open. The file takes itself away as it starts. */
    for _ in 0..600 {
        if !file.exists() {
            std::thread::sleep(Duration::from_secs(2));
            return crate::EXIT_OK;
        }
        std::thread::sleep(Duration::from_millis(200));
    }
    crate::EXIT_OK
}
