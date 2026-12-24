//! Reading a file of a project: nothing but Markdown files that really are inside
//! its directory.

use std::{
    fs, io,
    path::{Component, Path},
};

use crate::{scanner::is_markdown, Error, ErrorKind, OpenFile};

/// A larger file is shown as raw text only.
const MAX_RENDER_BYTES: usize = 1024 * 1024;

/// Reads `path` of the project whose real directory is `root`.
pub(crate) fn read(root: &Path, path: &str) -> Result<OpenFile, Error> {
    let path = normalize(path)?;
    let real = fs::canonicalize(root.join(&path)).map_err(|error| unreadable(&path, error))?;
    // Symlinks are resolved by now. The comparison is by whole components, so a
    // neighbour such as `app-private` is not inside `app`. The name is checked
    // again, because a link may be called `.md` and point to something else.
    if !real.starts_with(root) || !is_markdown(&real.to_string_lossy()) {
        return Err(forbidden());
    }
    // Only a file is read: a pipe, for one, would never end.
    let metadata = fs::metadata(&real).map_err(|error| unreadable(&path, error))?;
    if !metadata.is_file() {
        return Err(missing());
    }
    let bytes = fs::read(&real).map_err(|error| unreadable(&path, error))?;
    Ok(OpenFile {
        too_large: bytes.len() > MAX_RENDER_BYTES,
        content: String::from_utf8_lossy(&bytes).into_owned(),
        path,
    })
}

/// The path without `.` and `..`, if it names a Markdown file and stays in the project.
fn normalize(path: &str) -> Result<String, Error> {
    if path.is_empty() {
        return Err(Error::new(ErrorKind::Invalid, "Missing file path"));
    }
    // The text as given: `a.md/` has the components of `a.md`, but is not one.
    if !is_markdown(path) {
        return Err(forbidden());
    }
    let mut names = Vec::new();
    for component in Path::new(path).components() {
        match component {
            Component::Normal(name) => names.push(name.to_string_lossy()),
            Component::CurDir => {}
            Component::ParentDir => {
                names.pop().ok_or_else(forbidden)?;
            }
            Component::RootDir | Component::Prefix(_) => return Err(forbidden()),
        }
    }
    Ok(names.join("/"))
}

fn forbidden() -> Error {
    Error::new(ErrorKind::Forbidden, "Path not allowed")
}

fn missing() -> Error {
    Error::new(ErrorKind::NotFound, "The file does not exist.")
}

fn unreadable(path: &str, error: io::Error) -> Error {
    match error.kind() {
        io::ErrorKind::NotFound | io::ErrorKind::NotADirectory | io::ErrorKind::InvalidFilename => {
            missing()
        }
        // A NUL character, which no file name can hold.
        io::ErrorKind::InvalidInput => Error::new(ErrorKind::Invalid, "Invalid file path"),
        _ => Error::new(ErrorKind::Internal, format!("Cannot read {path}: {error}")),
    }
}
