//! Changes of a project on disk. A signal carries nothing: whoever gets it reads
//! the project again, through the operations that hold the rules of access.

use std::{
    fs,
    path::{Component, Path},
    sync::mpsc::{channel, Receiver, RecvTimeoutError},
    thread,
    time::{Duration, Instant},
};

use notify::{
    event::{ModifyKind, RemoveKind},
    Config, Event, EventKind, EventKindMask, RecommendedWatcher, RecursiveMode, Watcher,
};

use crate::{scanner::is_markdown, App, Error, ErrorKind};

/// A running watch of a project. Dropping it ends it.
pub struct Watch {
    /// Its handler holds the only sender of the grouping, which ends with it.
    _watcher: RecommendedWatcher,
}

impl App {
    /// Calls `on_change` after each group of changes in the project. The watch
    /// runs when this returns.
    pub fn watch(&self, id: u64, on_change: impl Fn() + Send + 'static) -> Result<Watch, Error> {
        let (_, root) = self.on_disk(id)?;
        let data_dir = self.real_data_dir();
        let (changes, events) = channel();
        let watched = root.clone();
        let handler = move |event: notify::Result<Event>| match event {
            Ok(event) => {
                if counts(&event, &watched, &data_dir) {
                    // The grouping has ended only when the watch is ending.
                    let _ = changes.send(());
                }
            }
            Err(error) => eprintln!("DocsReview: watching {}: {error}", watched.display()),
        };
        // Without access events, or on Linux our own reading would be a change.
        // Links are not followed, as the scanner does not follow them.
        let config = Config::default()
            .with_follow_symlinks(false)
            .with_event_kinds(EventKindMask::CORE);
        let watcher = RecommendedWatcher::new(handler, config)
            .and_then(|mut watcher| {
                watcher.watch(&root, RecursiveMode::Recursive)?;
                Ok(watcher)
            })
            .map_err(|error| {
                Error::new(
                    ErrorKind::Internal,
                    format!("Cannot watch {}: {error}", root.display()),
                )
            })?;
        thread::spawn(move || group_changes(events, GROUP_QUIET, GROUP_LONGEST, on_change));
        Ok(Watch { _watcher: watcher })
    }
}

/// Whether an event can change the list of files or the open file of the project.
fn counts(event: &Event, root: &Path, data_dir: &Path) -> bool {
    // The system has lost details, so anything may have changed.
    event.need_rescan()
        || event
            .paths
            .iter()
            .any(|path| concerns(&event.kind, path, root, data_dir))
}

fn concerns(kind: &EventKind, path: &Path, root: &Path, data_dir: &Path) -> bool {
    let Ok(relative) = path.strip_prefix(root) else {
        return false;
    };
    // What the scanner never enters.
    let skipped = path.starts_with(data_dir)
        || relative.components().any(|component| {
            matches!(component, Component::Normal(name) if name == ".git" || name == "node_modules")
        });
    if skipped {
        return false;
    }
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    if name == ".gitignore" || is_markdown(&name) {
        return true;
    }
    match fs::symlink_metadata(path) {
        // A directory can bring or take away files without an event for each.
        Ok(metadata) => metadata.is_dir(),
        // It is gone, and may have been a directory: a rename does not say.
        Err(_) => match kind {
            EventKind::Modify(ModifyKind::Name(_)) => true,
            EventKind::Remove(removed) => *removed != RemoveKind::File,
            _ => false,
        },
    }
}

/// The pause that ends a group of changes.
#[doc(hidden)]
pub const GROUP_QUIET: Duration = Duration::from_millis(100);

/// The longest a change waits for its group to end.
#[doc(hidden)]
pub const GROUP_LONGEST: Duration = Duration::from_secs(1);

/// Calls `on_change` once for events that follow each other within `quiet`, at
/// the latest `longest` after the first of them. Returns when the events end,
/// without a call for the group that is still open.
#[doc(hidden)]
pub fn group_changes(
    events: Receiver<()>,
    quiet: Duration,
    longest: Duration,
    mut on_change: impl FnMut(),
) {
    while events.recv().is_ok() {
        let end = Instant::now() + longest;
        loop {
            let left = end.saturating_duration_since(Instant::now());
            if left.is_zero() {
                break;
            }
            match events.recv_timeout(quiet.min(left)) {
                Ok(()) => {}
                Err(RecvTimeoutError::Timeout) => break,
                Err(RecvTimeoutError::Disconnected) => return,
            }
        }
        on_change();
    }
}
