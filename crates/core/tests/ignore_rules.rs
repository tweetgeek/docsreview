mod common;
#[path = "common/app.rs"]
mod helpers;

use std::fs;

use common::TempDir;
use docsreview_core::{App, FileEntry};
use helpers::{add, entry};

/// A temporary tree and an application that looks at a directory inside it.
struct Fixture {
    data: TempDir,
    work: TempDir,
}

impl Fixture {
    fn new() -> Self {
        Self {
            data: TempDir::new(),
            work: TempDir::new(),
        }
    }

    fn gitignore(self, dir: &str, content: impl AsRef<[u8]>) -> Self {
        self.work.write(&format!("{dir}.gitignore"), content);
        self
    }

    fn files(self, files: &[&str]) -> Self {
        for file in files {
            self.work.write(file, "x\n");
        }
        self
    }

    /// Every file of the project with its ignored flag, as shown with "Show ignored".
    fn all(&self, project: &str) -> Vec<FileEntry> {
        let app = App::new(self.data.path());
        let id = add(&app, &self.work.join(project));
        app.set_show_ignored(id, true).unwrap();
        app.list_files(id).unwrap()
    }

    fn visible(&self, project: &str) -> Vec<FileEntry> {
        let app = App::new(self.data.path());
        let id = add(&app, &self.work.join(project));
        app.set_show_ignored(id, false).unwrap();
        app.list_files(id).unwrap()
    }
}

#[test]
fn root_patterns() {
    let fixture = Fixture::new()
        .gitignore("", "# comment\n\nvendor/\n*.local.md\n")
        .files(&["vendor/pkg/README.md", "CLAUDE.local.md", "docs/a.md"]);

    assert_eq!(fixture.visible(""), [entry("docs/a.md", false)]);
}

#[test]
fn patterns_ignore_letter_case() {
    let fixture = Fixture::new()
        .gitignore("", "Drafts/\n*.LOCAL.md\n")
        .files(&["drafts/a.md", "notes.local.md", "b.md"]);

    assert_eq!(
        fixture.all(""),
        [
            entry("b.md", false),
            entry("drafts/a.md", true),
            entry("notes.local.md", true)
        ]
    );
}

#[test]
fn patterns_ignore_the_case_of_accented_letters() {
    let fixture = Fixture::new()
        .gitignore("", "ŁÓDŹ/\nnotatki-ś.md\n")
        .files(&["łódź/a.md", "NOTATKI-Ś.md", "b.md"]);

    assert_eq!(fixture.visible(""), [entry("b.md", false)]);
}

#[test]
fn nested_gitignore_applies_to_its_subtree() {
    let fixture = Fixture::new()
        .gitignore("docs/", "drafts/\n/top.md\n")
        .files(&[
            "docs/drafts/a.md",
            "docs/top.md",
            "docs/sub/top.md",
            "drafts/b.md",
            "top.md",
        ]);

    assert_eq!(
        fixture.visible(""),
        [
            entry("docs/sub/top.md", false),
            entry("drafts/b.md", false),
            entry("top.md", false)
        ]
    );
}

#[test]
fn re_includes_files() {
    let fixture = Fixture::new()
        .gitignore("", "*.md\n!keep.md\n")
        .gitignore("docs/", "!guide.md\n")
        .files(&["keep.md", "docs/guide.md", "other.md"]);

    assert_eq!(
        fixture.all(""),
        [
            entry("docs/guide.md", false),
            entry("keep.md", false),
            entry("other.md", true)
        ]
    );
}

#[test]
fn cannot_re_include_below_an_ignored_directory() {
    let fixture = Fixture::new()
        .gitignore("", "vendor/\n!vendor/keep.md\n")
        .gitignore("vendor/", "!keep.md\n")
        .files(&["vendor/keep.md"]);

    assert_eq!(fixture.all(""), [entry("vendor/keep.md", true)]);
    assert_eq!(fixture.visible(""), []);
}

// Unlike git, and left so by the owner (design O14).
#[test]
fn a_nested_gitignore_does_not_re_include_a_directory() {
    let fixture = Fixture::new()
        .gitignore("", "sub/\n")
        .gitignore("p/", "!sub/\n")
        .files(&["p/sub/a.md"]);

    assert_eq!(fixture.all(""), [entry("p/sub/a.md", true)]);
}

#[test]
fn rules_above_the_project_inside_a_repository() {
    let fixture = Fixture::new()
        .gitignore("", "generated/\n")
        .gitignore("a/", "secret.md\n")
        .files(&["a/docs/generated/g.md", "a/docs/secret.md", "a/docs/b.md"]);
    fixture.work.mkdir(".git");

    assert_eq!(fixture.visible("a/docs"), [entry("b.md", false)]);
}

#[test]
fn the_repository_root_is_the_nearest_git_directory() {
    let fixture = Fixture::new()
        .gitignore("", "inner/\nouter.md\n")
        .gitignore("inner/", "own.md\n")
        .files(&[
            "inner/a.md",
            "inner/own.md",
            "inner/docs/b.md",
            "inner/docs/outer.md",
            "inner/docs/own.md",
        ]);
    fixture.work.mkdir(".git");
    fixture.work.mkdir("inner/.git");

    // A repository of its own: the rules of the repository around it do not apply.
    assert_eq!(
        fixture.visible("inner"),
        [
            entry("a.md", false),
            entry("docs/b.md", false),
            entry("docs/outer.md", false)
        ]
    );
    assert_eq!(
        fixture.visible("inner/docs"),
        [entry("b.md", false), entry("outer.md", false)]
    );
}

#[test]
fn git_file_marks_the_repository_root() {
    let fixture = Fixture::new()
        .gitignore("", "generated/\n")
        .files(&["docs/generated/a.md", "docs/b.md"]);
    fixture.work.write(".git", "gitdir: /elsewhere\n");

    assert_eq!(fixture.visible("docs"), [entry("b.md", false)]);
}

#[test]
fn rules_above_the_project_outside_a_repository_do_not_apply() {
    let fixture = Fixture::new()
        .gitignore("", "generated/\n")
        .files(&["docs/generated/a.md"]);

    assert_eq!(fixture.visible("docs"), [entry("generated/a.md", false)]);
}

#[test]
fn project_inside_an_ignored_directory_is_ignored() {
    // git does not look below an ignored directory, so re-including a deeper one changes nothing.
    for rules in ["vendor/\n", "vendor/\n!vendor/pkg/\n!vendor/pkg/docs/\n"] {
        let fixture = Fixture::new()
            .gitignore("", rules)
            .files(&["vendor/pkg/docs/a.md", "vendor/pkg/docs/sub/b.md"]);
        fixture.work.mkdir(".git");

        assert_eq!(fixture.visible("vendor/pkg/docs"), [], "{rules:?}");
        assert_eq!(
            fixture.all("vendor/pkg/docs"),
            [entry("a.md", true), entry("sub/b.md", true)],
            "{rules:?}"
        );
    }
}

#[test]
fn a_gitignore_inside_an_ignored_directory_re_includes_nothing_for_a_project_below_it() {
    // git does not read a `.gitignore` of an ignored directory, so wherever the
    // project starts below `vendor`, everything in it stays ignored.
    for rules in ["!pkg/\n!*.md\n", "!*\n"] {
        let fixture = Fixture::new()
            .gitignore("", "vendor/\n")
            .gitignore("vendor/", rules)
            .files(&["vendor/pkg/a.md", "vendor/pkg/docs/b.md"]);
        fixture.work.mkdir(".git");

        for (project, files) in [
            ("vendor/pkg", ["a.md", "docs/b.md"].as_slice()),
            ("vendor/pkg/docs", &["b.md"]),
        ] {
            assert_eq!(fixture.visible(project), [], "{rules:?} {project}");
            let expected: Vec<FileEntry> = files.iter().map(|path| entry(path, true)).collect();
            assert_eq!(fixture.all(project), expected, "{rules:?} {project}");
        }
    }
}

#[test]
fn git_info_exclude_and_global_excludes_do_not_count() {
    let home = TempDir::new();
    home.write(".gitconfig", "[core]\n\texcludesfile = ~/excludes\n");
    home.write("excludes", "global.md\n");
    home.write(".config/git/ignore", "xdg.md\n");
    // The only test of this binary that depends on the environment.
    std::env::set_var("HOME", home.path());
    std::env::set_var("XDG_CONFIG_HOME", home.join(".config"));
    let fixture = Fixture::new().files(&["excluded.md", "global.md", "xdg.md"]);
    fixture.work.write(".git/info/exclude", "excluded.md\n");

    assert_eq!(
        fixture.visible(""),
        [
            entry("excluded.md", false),
            entry("global.md", false),
            entry("xdg.md", false)
        ]
    );
}

#[test]
fn broken_gitignore_keeps_valid_patterns() {
    let fixture = Fixture::new()
        .gitignore("", b"a[\n{b\nfirst.md\n\xff\xfe.md\nlast.md\n")
        .files(&["first.md", "last.md", "kept.md", "sub/kept.md"]);
    // A directory in the place of the file cannot be read as one.
    fixture.work.mkdir("sub/.gitignore");

    assert_eq!(
        fixture.visible(""),
        [entry("kept.md", false), entry("sub/kept.md", false)]
    );
}

#[test]
fn braces_are_ordinary_characters() {
    let fixture = Fixture::new()
        .gitignore("", "{a,b}.md\n")
        .files(&["{a,b}.md", "a.md", "b.md"]);

    assert_eq!(
        fixture.visible(""),
        [entry("a.md", false), entry("b.md", false)]
    );
}

#[cfg(unix)]
#[test]
fn a_gitignore_without_read_permission_is_passed_over() {
    let fixture = Fixture::new()
        .gitignore("", "top.md\n")
        .gitignore("sub/", "a.md\n")
        .files(&["top.md", "sub/a.md"]);
    let _mode = common::Mode::set(&fixture.work.join("sub/.gitignore"), 0o000);
    if fs::read(fixture.work.join("sub/.gitignore")).is_ok() {
        return; // the administrator ignores permissions
    }

    assert_eq!(fixture.visible(""), [entry("sub/a.md", false)]);
}

#[test]
fn braces_are_ordinary_characters_also_when_escaped() {
    let fixture = Fixture::new()
        .gitignore("", "\\{one}.md\ntwo{a,b}.md\nodd{c}.md\n\\#hash.md\n")
        .files(&[
            "{one}.md",
            "two{a,b}.md",
            "twoa.md",
            "odd{c}.md",
            "oddc.md",
            "#hash.md",
        ]);

    assert_eq!(
        fixture.visible(""),
        [entry("oddc.md", false), entry("twoa.md", false)]
    );
}

// A backslash cannot be part of a file name on Windows.
#[cfg(unix)]
#[test]
fn a_brace_after_an_escaped_backslash_is_still_ordinary() {
    let fixture = Fixture::new().gitignore("", "a\\\\{b,c}.md\n").files(&[
        "a\\{b,c}.md",
        "a\\b.md",
        "kept.md",
    ]);

    assert_eq!(
        fixture.visible(""),
        [entry("a\\b.md", false), entry("kept.md", false)]
    );
}

#[test]
fn show_ignored_lists_and_flags_ignored_files() {
    let fixture = Fixture::new()
        .gitignore("", "vendor/\n*.local.md\n")
        .files(&["vendor/pkg/README.md", "CLAUDE.local.md", "docs/a.md"]);
    let app = App::new(fixture.data.path());
    let id = add(&app, fixture.work.path());

    assert_eq!(app.list_files(id).unwrap(), [entry("docs/a.md", false)]);

    let state = app.set_show_ignored(id, true).unwrap();
    assert!(state.projects[0].show_ignored);
    assert_eq!(
        app.list_files(id).unwrap(),
        [
            entry("CLAUDE.local.md", true),
            entry("docs/a.md", false),
            entry("vendor/pkg/README.md", true),
        ]
    );

    app.set_show_ignored(id, false).unwrap();
    assert_eq!(app.list_files(id).unwrap(), [entry("docs/a.md", false)]);
}

#[test]
fn unusual_lines_follow_git() {
    let fixture = Fixture::new()
        .gitignore("", "vendor/ \n")
        .files(&["a/vendor/x.md", "a/kept.md"]);

    assert_eq!(fixture.visible(""), [entry("a/kept.md", false)]);
}
