//! Projects and their files. The application and the test server only translate
//! calls and errors; every rule is here.

mod ignore_rules;
mod paths;
mod scanner;
mod store;
mod watch;

use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError},
};

use serde::{Deserialize, Serialize};

pub use watch::{group_changes, Watch, GROUP_LONGEST, GROUP_QUIET};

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
        self.change(|stored| {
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
            Ok(())
        })
    }

    /// Makes the project the active one. Its directory may be gone: listing the files says so.
    pub fn open_project(&self, id: u64) -> Result<ProjectState, Error> {
        self.change(|stored| {
            find(&mut stored.projects, id)?;
            stored.last_opened_id = Some(id);
            Ok(())
        })
    }

    pub fn set_show_ignored(&self, id: u64, value: bool) -> Result<ProjectState, Error> {
        self.change(|stored| {
            find(&mut stored.projects, id)?.show_ignored = value;
            Ok(())
        })
    }

    pub fn list_files(&self, id: u64) -> Result<Vec<FileEntry>, Error> {
        let (project, root) = self.on_disk(id)?;
        Ok(scanner::scan(
            &root,
            project.show_ignored,
            &self.real_data_dir(),
        ))
    }

    pub fn read_file(&self, id: u64, path: &str) -> Result<OpenFile, Error> {
        let (_, root) = self.on_disk(id)?;
        paths::read(&root, path)
    }

    /// The data directory as the paths inside a project spell it: the scanner and
    /// the watch meet canonical paths only. One that does not exist yet cannot be
    /// met.
    fn real_data_dir(&self) -> PathBuf {
        fs::canonicalize(&self.data_dir).unwrap_or_else(|_| self.data_dir.clone())
    }

    /// The project and the real path of its directory. A missing directory is an
    /// error here, or it would look like an empty project.
    fn on_disk(&self, id: u64) -> Result<(Project, PathBuf), Error> {
        let mut stored = store::load(&self.data_dir, &mut self.lock())?;
        let project = find(&mut stored.projects, id)?.clone();
        let root = canonical_directory(Path::new(&project.root))?;
        Ok((project, root))
    }

    /// Reads the list, changes it and saves it, while no other change can run.
    fn change(
        &self,
        change: impl FnOnce(&mut store::Stored) -> Result<(), Error>,
    ) -> Result<ProjectState, Error> {
        let mut warning = self.lock();
        let mut stored = store::load(&self.data_dir, &mut warning)?;
        change(&mut stored)?;
        store::save(&self.data_dir, &stored)?;
        Ok(state(stored, warning.clone()))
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

fn find(projects: &mut [Project], id: u64) -> Result<&mut Project, Error> {
    projects
        .iter_mut()
        .find(|project| project.id == id)
        .ok_or_else(|| Error::new(ErrorKind::NotFound, "The project does not exist."))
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
