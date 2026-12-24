//! Which paths git ignores, by the `.gitignore` files alone. The layering is that
//! of the TypeScript version, which used npm `ignore`. Single patterns follow the
//! `ignore` crate, which sides with git where the two disagree on unusual lines.

use std::{
    fs,
    path::{Path, PathBuf},
};

use ignore::{
    gitignore::{Gitignore, GitignoreBuilder, Glob},
    Match,
};

/// The rules of one `.gitignore`.
pub(crate) struct Layer {
    dir: PathBuf,
    rules: Gitignore,
}

impl Layer {
    /// The `.gitignore` of a directory, if it has one that can be read.
    pub fn read(dir: &Path) -> Option<Self> {
        let content = fs::read(dir.join(".gitignore")).ok()?;
        let text = String::from_utf8_lossy(&content);
        let mut builder = GitignoreBuilder::new(dir);
        // Letter case does not matter: patterns and paths are both compared in
        // lower case. The crate's own option only covers ASCII letters.
        for line in text.strip_prefix('\u{feff}').unwrap_or(&text).lines() {
            // An invalid line is passed over; the others still apply.
            let _ = builder.add_line(None, &literal_braces(&line.to_lowercase()));
        }
        Some(Self {
            dir: dir.to_path_buf(),
            rules: builder.build().ok()?,
        })
    }

    /// What this file says about a path. As git does, it looks at the directories
    /// from the top and stops at the first ignored one. The crate cannot do that:
    /// `matched` skips the parents and `matched_path_or_any_parents` starts below.
    fn verdict(&self, path: &Path, is_dir: bool) -> Match<&Glob> {
        let Ok(relative) = path.strip_prefix(&self.dir) else {
            return Match::None;
        };
        let mut prefix = PathBuf::new();
        let mut names = relative.components().peekable();
        while let Some(name) = names.next() {
            prefix.push(name.as_os_str().to_string_lossy().to_lowercase());
            let last = names.peek().is_none();
            let found = self.rules.matched(&prefix, is_dir || !last);
            if last || found.is_ignore() {
                return found;
            }
        }
        // The path is the directory of this `.gitignore` itself.
        Match::None
    }
}

/// The crate reads `{a,b}` as a choice; for git and npm `ignore` braces are ordinary.
fn literal_braces(line: &str) -> String {
    let mut literal = String::with_capacity(line.len());
    let mut escaped = false;
    for character in line.chars() {
        if matches!(character, '{' | '}') && !escaped {
            literal.push('\\');
        }
        escaped = character == '\\' && !escaped;
        literal.push(character);
    }
    literal
}

/// Later layers, which are deeper ones, override earlier ones.
pub(crate) fn is_ignored(layers: &[Layer], path: &Path, is_dir: bool) -> bool {
    layers
        .iter()
        .fold(false, |ignored, layer| match layer.verdict(path, is_dir) {
            Match::Ignore(_) => true,
            Match::Whitelist(_) => false,
            Match::None => ignored,
        })
}

/// The layers above a project: from the root of its repository, which is the
/// nearest directory with `.git`, down to its parent. None outside a repository.
pub(crate) fn above(root: &Path) -> Vec<Layer> {
    // `.git` is a directory, or a file in a worktree.
    let Some(repository) = root
        .ancestors()
        .find(|dir| fs::symlink_metadata(dir.join(".git")).is_ok())
    else {
        return Vec::new();
    };
    let mut layers: Vec<Layer> = root
        .ancestors()
        .skip(1)
        .take_while(|dir| dir.starts_with(repository))
        .filter_map(Layer::read)
        .collect();
    layers.reverse();
    layers
}
