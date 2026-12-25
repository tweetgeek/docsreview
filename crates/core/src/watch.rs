//! Changes of a project on disk.

use std::{sync::mpsc::Receiver, time::Duration};

use crate::{App, Error};

/// A running watch of a project. Dropping it ends it.
pub struct Watch(
    // A placeholder that has to be dropped, as the watcher will have to be.
    #[allow(dead_code)] Box<()>,
);

impl App {
    /// Calls `on_change` after each group of changes in the project.
    pub fn watch(&self, _id: u64, _on_change: impl Fn() + Send + 'static) -> Result<Watch, Error> {
        todo!("watch a project")
    }
}

/// The pause that ends a group of changes. A placeholder until the grouping exists.
#[doc(hidden)]
pub const GROUP_QUIET: Duration = Duration::ZERO;

/// The longest a change waits for its group to end. A placeholder, as above.
#[doc(hidden)]
pub const GROUP_LONGEST: Duration = Duration::ZERO;

/// Calls `on_change` once for events that follow each other within `quiet`, at
/// the latest `longest` after the first of them. Returns when the events end.
#[doc(hidden)]
pub fn group_changes(
    _events: Receiver<()>,
    _quiet: Duration,
    _longest: Duration,
    _on_change: impl FnMut(),
) {
    todo!("group changes")
}
