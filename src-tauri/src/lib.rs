mod commands;

use std::{path::PathBuf, sync::Mutex};

use docsreview_core::{App, Watch};
use tauri::{AppHandle, Builder, Manager, Runtime};
use tauri_plugin_dialog::DialogExt;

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

/// The watch of the project that the window shows.
#[derive(Default)]
pub(crate) struct CurrentWatch(Mutex<Option<Watch>>);

/// Registers the commands and plugins shared by the application and its tests.
pub fn configure<R: Runtime>(builder: Builder<R>) -> Builder<R> {
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(CurrentWatch::default())
        .invoke_handler(tauri::generate_handler![
            commands::list_projects,
            commands::add_project,
            commands::open_project,
            commands::set_show_ignored,
            commands::list_files,
            commands::read_file,
            commands::watch_project
        ])
}

/// The picker of the operating system. It must not be called on the main thread.
fn pick_directory<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.dialog().file().blocking_pick_folder()?.into_path().ok()
}

pub fn run() {
    configure(Builder::default())
        .setup(|app| {
            app.manage(App::new(app.path().app_data_dir()?));
            let handle = app.handle().clone();
            app.manage(DirectoryPicker::new(move || pick_directory(&handle)));
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("DocsReview cannot start");
}
