#![allow(dead_code)]

use std::path::Path;

use docsreview_core::{App, ErrorKind, FileEntry};

/// Adds the directory and returns the id of its project.
pub fn add(app: &App, dir: &Path) -> u64 {
    let state = app.add_project(dir).unwrap();
    state.last_opened_id.expect("the added project is active")
}

/// The listed paths, in the order of the list.
pub fn paths(app: &App, id: u64) -> Vec<String> {
    app.list_files(id)
        .unwrap()
        .into_iter()
        .map(|file| file.path)
        .collect()
}

pub fn entry(path: &str, ignored: bool) -> FileEntry {
    FileEntry {
        path: path.to_string(),
        ignored,
    }
}

pub fn kind_of<T: std::fmt::Debug>(result: Result<T, docsreview_core::Error>) -> ErrorKind {
    result.expect_err("the request is refused").kind
}
