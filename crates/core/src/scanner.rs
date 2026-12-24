//! The Markdown files of a project.

use std::{fs, path::Path};

use crate::{
    ignore_rules::{self, is_ignored, Layer},
    FileEntry,
};

pub(crate) fn is_markdown(name: &str) -> bool {
    name.to_ascii_lowercase().ends_with(".md")
}

/// The `.md` files below `root`, ordered by path. Symlinks, `.git`,
/// `node_modules` and `data_dir` are never entered; a directory that cannot be
/// read is passed over.
pub(crate) fn scan(root: &Path, show_ignored: bool, data_dir: &Path) -> Vec<FileEntry> {
    let mut scan = Scan {
        show_ignored,
        data_dir,
        layers: ignore_rules::above(root),
        found: Vec::new(),
    };
    // Every directory above counts as well: git reads no `.gitignore` inside an
    // ignored directory, so one there cannot re-include the project.
    let root_ignored = root
        .ancestors()
        .any(|dir| is_ignored(&scan.layers, dir, true));
    if show_ignored || !root_ignored {
        scan.walk(root, "", root_ignored);
    }
    scan.found.sort_by(|a, b| a.path.cmp(&b.path));
    scan.found
}

struct Scan<'a> {
    show_ignored: bool,
    data_dir: &'a Path,
    /// The rules that apply to the directory being walked.
    layers: Vec<Layer>,
    found: Vec<FileEntry>,
}

impl Scan<'_> {
    /// `prefix` is the path of `dir` inside the project, empty or ending in `/`.
    /// Everything below an ignored directory is ignored.
    fn walk(&mut self, dir: &Path, prefix: &str, dir_ignored: bool) {
        let Ok(entries) = fs::read_dir(dir) else {
            return;
        };
        let outer = self.layers.len();
        self.layers.extend(Layer::read(dir));
        for entry in entries.flatten() {
            // The type of the entry itself: a symlink is neither a file nor a directory.
            let Ok(kind) = entry.file_type() else {
                continue;
            };
            // A name that is not Unicode could not be asked for again.
            let Ok(name) = entry.file_name().into_string() else {
                continue;
            };
            let path = entry.path();
            let skipped = if kind.is_dir() {
                name == ".git" || name == "node_modules" || path == self.data_dir
            } else {
                !(kind.is_file() && is_markdown(&name))
            };
            if skipped {
                continue;
            }
            let ignored = dir_ignored || is_ignored(&self.layers, &path, kind.is_dir());
            if ignored && !self.show_ignored {
                continue;
            }
            let relative = format!("{prefix}{name}");
            if kind.is_dir() {
                self.walk(&path, &format!("{relative}/"), ignored);
            } else {
                self.found.push(FileEntry {
                    path: relative,
                    ignored,
                });
            }
        }
        self.layers.truncate(outer);
    }
}
