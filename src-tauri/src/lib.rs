use std::path::PathBuf;

use tauri::{Builder, Runtime};

/// The only way a directory enters the application. Managed as Tauri state,
/// next to `docsreview_core::App`.
pub struct DirectoryPicker(Box<dyn Fn() -> Option<PathBuf> + Send + Sync>);

impl DirectoryPicker {
    pub fn new(pick: impl Fn() -> Option<PathBuf> + Send + Sync + 'static) -> Self {
        Self(Box::new(pick))
    }

    pub fn pick(&self) -> Option<PathBuf> {
        (self.0)()
    }
}

/// Registers the commands and plugins shared by the application and its tests.
pub fn configure<R: Runtime>(_builder: Builder<R>) -> Builder<R> {
    todo!()
}

pub fn run() {
    todo!()
}
