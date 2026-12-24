mod common;
#[path = "common/app.rs"]
mod helpers;

use std::fs;

use common::TempDir;
use docsreview_core::App;
use helpers::{add, paths};

/// Writes the files into a new project and returns what the application lists.
fn listed(files: &[&str]) -> Vec<String> {
    let (data, work) = (TempDir::new(), TempDir::new());
    for file in files {
        work.write(file, "x\n");
    }
    let app = App::new(data.path());
    let id = add(&app, work.path());
    paths(&app, id)
}

#[test]
fn finds_markdown_at_any_depth_sorted_by_path() {
    assert_eq!(
        listed(&[
            "README.md",
            "docs/adr/0001.md",
            "docs/UPPER.MD",
            "docs/notes.txt",
            "src/index.ts",
            "notes.mdx",
            "md",
        ]),
        ["README.md", "docs/UPPER.MD", "docs/adr/0001.md"]
    );
    // A plain comparison of whole paths: capitals first, "-" before "/".
    assert_eq!(
        listed(&["docs/a.md", "a.md", "docs-x.md", "Z.md", "empty/.md"]),
        ["Z.md", "a.md", "docs-x.md", "docs/a.md", "empty/.md"]
    );
}

#[test]
fn lists_hidden_directories() {
    assert_eq!(
        listed(&[".claude/skills/deploy/SKILL.md", ".notes.md"]),
        [".claude/skills/deploy/SKILL.md", ".notes.md"]
    );
}

#[test]
fn keeps_special_characters_in_names() {
    assert_eq!(
        listed(&["docs/Rollout plan café #2.md"]),
        ["docs/Rollout plan café #2.md"]
    );
}

#[test]
fn always_skips_git_and_node_modules() {
    let (data, work) = (TempDir::new(), TempDir::new());
    for file in [
        ".git/description.md",
        "node_modules/pkg/README.md",
        "sub/node_modules/x.md",
        "a.md",
    ] {
        work.write(file, "x\n");
    }
    let app = App::new(data.path());
    let id = add(&app, work.path());

    assert_eq!(paths(&app, id), ["a.md"]);
    app.set_show_ignored(id, true).unwrap();
    assert_eq!(paths(&app, id), ["a.md"]);
}

#[cfg(unix)]
#[test]
fn skips_symlinks() {
    let (data, work, outside) = (TempDir::new(), TempDir::new(), TempDir::new());
    work.write("real/a.md", "x\n");
    outside.write("b.md", "x\n");
    let link = std::os::unix::fs::symlink::<std::path::PathBuf, std::path::PathBuf>;
    link(work.join("real"), work.join("linked-dir")).unwrap();
    link(work.join("real/a.md"), work.join("linked.md")).unwrap();
    link(outside.path().to_path_buf(), work.join("outside")).unwrap();
    let app = App::new(data.path());
    let id = add(&app, work.path());

    assert_eq!(paths(&app, id), ["real/a.md"]);
}

#[cfg(unix)]
#[test]
fn skips_an_unreadable_subdirectory() {
    let (data, work) = (TempDir::new(), TempDir::new());
    work.write("ok.md", "x\n");
    work.write("locked/secret.md", "x\n");
    let _mode = common::Mode::set(&work.join("locked"), 0o000);
    if fs::read_dir(work.join("locked")).is_ok() {
        return; // the administrator ignores permissions
    }
    let app = App::new(data.path());
    let id = add(&app, work.path());

    assert_eq!(paths(&app, id), ["ok.md"]);
}

#[test]
fn skips_application_data_inside_the_project() {
    let work = TempDir::new();
    work.write("a.md", "x\n");
    work.write("data-notes/b.md", "x\n");
    let data = work.mkdir("data");
    work.write("data/snapshots/abc.md", "x\n");
    fs::write(data.join("note.md"), "x\n").unwrap();
    let app = App::new(&data);
    let id = add(&app, work.path());

    assert_eq!(paths(&app, id), ["a.md", "data-notes/b.md"]);
    app.set_show_ignored(id, true).unwrap();
    assert_eq!(paths(&app, id), ["a.md", "data-notes/b.md"]);
}
