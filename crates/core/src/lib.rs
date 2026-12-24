use std::path::{Path, PathBuf};

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum ErrorKind {
    Invalid,
    Forbidden,
    NotFound,
    Internal,
}

#[derive(Debug, Clone, Serialize)]
pub struct Error {
    pub kind: ErrorKind,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    pub id: u64,
    pub name: String,
    pub root: String,
    pub show_ignored: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectState {
    pub projects: Vec<Project>,
    pub last_opened_id: Option<u64>,
    pub warning: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct FileEntry {
    pub path: String,
    pub ignored: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenFile {
    pub path: String,
    pub content: String,
    pub too_large: bool,
}

pub struct App {
    _data_dir: PathBuf,
}

impl App {
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self {
            _data_dir: data_dir.into(),
        }
    }

    pub fn list_projects(&self) -> Result<ProjectState, Error> {
        todo!()
    }

    pub fn add_project(&self, _dir: &Path) -> Result<ProjectState, Error> {
        todo!()
    }

    pub fn open_project(&self, _id: u64) -> Result<ProjectState, Error> {
        todo!()
    }

    pub fn set_show_ignored(&self, _id: u64, _value: bool) -> Result<ProjectState, Error> {
        todo!()
    }

    pub fn list_files(&self, _id: u64) -> Result<Vec<FileEntry>, Error> {
        todo!()
    }

    pub fn read_file(&self, _id: u64, _path: &str) -> Result<OpenFile, Error> {
        todo!()
    }
}
