//! The stored project list, `projects.json` in the data directory.

use std::{
    fs, io,
    path::Path,
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::{Error, ErrorKind, Project};

const FILE: &str = "projects.json";
const VERSION: u32 = 1;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Stored {
    version: u32,
    pub next_id: u64,
    pub last_opened_id: Option<u64>,
    pub projects: Vec<Project>,
}

impl Default for Stored {
    fn default() -> Self {
        Self {
            version: VERSION,
            next_id: 1,
            last_opened_id: None,
            projects: Vec::new(),
        }
    }
}

/// Reads the list. Only a missing file is an empty list; a list that cannot be
/// understood is set aside and reported in `warning`.
pub(crate) fn load(data_dir: &Path, warning: &mut Option<String>) -> Result<Stored, Error> {
    let file = data_dir.join(FILE);
    let content = match fs::read(&file) {
        Ok(content) => content,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Stored::default()),
        Err(error) => return Err(failure("read", &file, error)),
    };
    match serde_json::from_slice::<Stored>(&content) {
        Ok(stored) if stored.version == VERSION => Ok(stored),
        _ => {
            set_aside(&file, warning)?;
            Ok(Stored::default())
        }
    }
}

/// Replaces the list as a whole, so that an interrupted save leaves the previous one.
pub(crate) fn save(data_dir: &Path, stored: &Stored) -> Result<(), Error> {
    let file = data_dir.join(FILE);
    let temporary = data_dir.join(format!("{FILE}.{}.tmp", std::process::id()));
    let write = || -> io::Result<()> {
        fs::create_dir_all(data_dir)?;
        fs::write(&temporary, serde_json::to_vec_pretty(stored)?)?;
        fs::rename(&temporary, &file)
    };
    write().map_err(|error| {
        // The temporary file may not exist; the save has failed either way.
        let _ = fs::remove_file(&temporary);
        failure("save", &file, error)
    })
}

fn set_aside(file: &Path, warning: &mut Option<String>) -> Result<(), Error> {
    let stamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis();
    let name = format!("{FILE}.broken-{stamp}");
    match fs::rename(file, file.with_file_name(&name)) {
        Err(error) if error.kind() != io::ErrorKind::NotFound => {
            return Err(failure("set aside", file, error))
        }
        _ => {}
    }
    *warning = Some(format!(
        "The project list was corrupted and was set aside as {name}. DocsReview starts with an empty list."
    ));
    Ok(())
}

fn failure(action: &str, file: &Path, error: io::Error) -> Error {
    Error::new(
        ErrorKind::Internal,
        format!("Cannot {action} {}: {error}", file.display()),
    )
}
