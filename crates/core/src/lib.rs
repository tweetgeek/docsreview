//! Projects and their files. The application and the test server only translate
//! calls and errors; every rule is here.

mod store;

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

use serde::{Deserialize, Serialize};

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

impl Error {
    pub fn new(kind: ErrorKind, message: impl Into<String>) -> Self {
        Self {
            kind,
            message: message.into(),
        }
    }

    /// What may be shown in the UI: the details of an internal error are only logged.
    pub fn into_public(self) -> Self {
        if self.kind != ErrorKind::Internal {
            return self;
        }
        eprintln!("DocsReview: {}", self.message);
        Self::new(self.kind, "DocsReview could not complete the request.")
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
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
    data_dir: PathBuf,
    /// Held while the stored list is used, so that changes run one at a time.
    /// It keeps the warning about a corrupt list for as long as the app runs.
    warning: Mutex<Option<String>>,
}

impl App {
    pub fn new(data_dir: impl Into<PathBuf>) -> Self {
        Self {
            data_dir: data_dir.into(),
            warning: Mutex::new(None),
        }
    }

    pub fn list_projects(&self) -> Result<ProjectState, Error> {
        let mut warning = self.lock();
        let stored = store::load(&self.data_dir, &mut warning)?;
        Ok(state(stored, warning.clone()))
    }

    /// Adds the directory as a project, or finds the project it already is, and opens it.
    pub fn add_project(&self, dir: &Path) -> Result<ProjectState, Error> {
        let root = canonical_directory(dir)?;
        let mut warning = self.lock();
        let mut stored = store::load(&self.data_dir, &mut warning)?;
        let known = stored.projects.iter().find(|p| Path::new(&p.root) == root);
        let id = match known {
            Some(project) => project.id,
            None => {
                let id = stored.next_id;
                stored.next_id += 1;
                stored.projects.push(project(id, &root)?);
                id
            }
        };
        stored.last_opened_id = Some(id);
        store::save(&self.data_dir, &stored)?;
        Ok(state(stored, warning.clone()))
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

    fn lock(&self) -> MutexGuard<'_, Option<String>> {
        self.warning.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

fn state(stored: store::Stored, warning: Option<String>) -> ProjectState {
    ProjectState {
        projects: stored.projects,
        last_opened_id: stored.last_opened_id,
        warning,
    }
}

/// The real path of a directory that can be listed.
fn canonical_directory(dir: &Path) -> Result<PathBuf, Error> {
    fs::canonicalize(dir)
        .and_then(|root| fs::read_dir(&root).map(|_| root))
        .map_err(|error| {
            Error::new(
                ErrorKind::Invalid,
                format!("Cannot read the directory {}: {error}", dir.display()),
            )
        })
}

fn project(id: u64, root: &Path) -> Result<Project, Error> {
    let text = root.to_str().ok_or_else(|| {
        Error::new(
            ErrorKind::Invalid,
            format!("The path {} is not valid Unicode.", root.display()),
        )
    })?;
    let name = root.file_name().and_then(|name| name.to_str());
    Ok(Project {
        id,
        name: name.unwrap_or(text).to_string(),
        root: text.to_string(),
        show_ignored: false,
    })
}
