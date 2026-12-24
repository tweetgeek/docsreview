//! The operations of the UI. They translate calls and errors of the core and
//! contain no rules. Commands are asynchronous, so that the disk does not
//! freeze the window.

use docsreview_core::{App, Error, ProjectState};
use tauri::State;

use crate::DirectoryPicker;

#[tauri::command]
pub async fn list_projects(app: State<'_, App>) -> Result<ProjectState, Error> {
    app.list_projects().map_err(Error::into_public)
}

/// Takes no arguments: the directory comes only from the picker. `None` when it is cancelled.
#[tauri::command]
pub async fn add_project(
    app: State<'_, App>,
    picker: State<'_, DirectoryPicker>,
) -> Result<Option<ProjectState>, Error> {
    let Some(dir) = picker.pick() else {
        return Ok(None);
    };
    app.add_project(&dir).map(Some).map_err(Error::into_public)
}

#[tauri::command]
pub async fn open_project(app: State<'_, App>, id: u64) -> Result<ProjectState, Error> {
    app.open_project(id).map_err(Error::into_public)
}
