//! The operations of the UI. They translate calls and errors of the core and
//! contain no rules. Commands are asynchronous, so that the disk does not
//! freeze the window.

use docsreview_core::{App, Error, ProjectState};
use tauri::State;

#[tauri::command]
pub async fn list_projects(app: State<'_, App>) -> Result<ProjectState, Error> {
    app.list_projects().map_err(Error::into_public)
}
