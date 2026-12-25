mod common;
#[path = "common/app.rs"]
mod helpers;

use std::fs;

use common::{snapshot, TempDir};
use docsreview_core::{App, ErrorKind, OpenFile};
use helpers::{add, kind_of};

/// `work/app` is the project; everything else in `work` is outside of it.
struct Fixture {
    _data: TempDir,
    work: TempDir,
    app: App,
    id: u64,
}

impl Fixture {
    fn new() -> Self {
        let (data, work) = (TempDir::new(), TempDir::new());
        work.write("app/docs/a.md", "inside\n");
        work.write("app/notes.txt", "not markdown\n");
        work.write("secret.md", "secret\n");
        work.write("app-private/a.md", "secret\n");
        let app = App::new(data.path());
        let id = add(&app, &work.join("app"));
        Self {
            _data: data,
            work,
            app,
            id,
        }
    }

    fn read(&self, path: &str) -> Result<OpenFile, docsreview_core::Error> {
        self.app.read_file(self.id, path)
    }

    #[cfg(unix)]
    fn link(&self, target: &str, link: &str) {
        std::os::unix::fs::symlink(self.work.join(target), self.work.join(link)).unwrap();
    }

    fn assert_forbidden(&self, path: &str) {
        let error = self.read(path).expect_err(path);
        assert_eq!(error.kind, ErrorKind::Forbidden, "{path}");
        assert!(!error.message.contains("secret\n"), "{}", error.message);
    }
}

#[test]
fn refuses_paths_that_leave_the_project() {
    let fixture = Fixture::new();
    let absolute = fixture.work.join("secret.md");
    for path in [
        "../secret.md",
        "docs/../../secret.md",
        "/etc/secret.md",
        absolute.to_str().unwrap(),
        "..",
    ] {
        fixture.assert_forbidden(path);
    }
    // Going up and coming back stays inside.
    assert_eq!(
        fixture.read("docs/../docs/a.md").unwrap().content,
        "inside\n"
    );
}

#[cfg(unix)]
#[test]
fn refuses_a_sibling_directory_with_the_same_prefix() {
    let fixture = Fixture::new();
    fixture.link("app-private/a.md", "app/sibling.md");

    fixture.assert_forbidden("sibling.md");
}

#[cfg(unix)]
#[test]
fn refuses_symlinks_that_leave_the_project() {
    let fixture = Fixture::new();
    fixture.link("secret.md", "app/link.md");
    fixture.link("app-private", "app/linked-dir");

    fixture.assert_forbidden("link.md");
    fixture.assert_forbidden("linked-dir/a.md");
}

#[cfg(unix)]
#[test]
fn reads_a_symlink_inside_the_project() {
    let fixture = Fixture::new();
    fixture.link("app/docs/a.md", "app/alias.md");

    assert_eq!(fixture.read("alias.md").unwrap().content, "inside\n");
}

#[cfg(unix)]
#[test]
fn refuses_files_that_are_not_markdown() {
    let fixture = Fixture::new();
    fixture.link("app/notes.txt", "app/disguised.md");

    fixture.assert_forbidden("notes.txt");
    fixture.assert_forbidden("disguised.md");
    fixture.work.write("app/UPPER.MD", "upper\n");
    assert_eq!(fixture.read("UPPER.MD").unwrap().content, "upper\n");
}

#[test]
fn missing_path_is_invalid_and_missing_file_is_not_found() {
    let fixture = Fixture::new();

    assert_eq!(kind_of(fixture.read("")), ErrorKind::Invalid);
    assert_eq!(kind_of(fixture.read("gone.md")), ErrorKind::NotFound);
    assert_eq!(kind_of(fixture.read("no/such/dir.md")), ErrorKind::NotFound);
}

#[test]
fn a_path_that_cannot_name_a_file_is_refused_by_its_kind() {
    let fixture = Fixture::new();
    fixture.work.mkdir("app/folder.md");

    assert_eq!(kind_of(fixture.read("folder.md")), ErrorKind::NotFound);
    assert_eq!(kind_of(fixture.read("docs/a.md/b.md")), ErrorKind::NotFound);
    let too_long = format!("{}.md", "a".repeat(300));
    assert_eq!(kind_of(fixture.read(&too_long)), ErrorKind::NotFound);
    assert_eq!(kind_of(fixture.read("docs/a\0.md")), ErrorKind::Invalid);
    // A trailing separator does not name a Markdown file.
    fixture.assert_forbidden("docs/a.md/");
}

#[test]
fn the_answer_names_the_file_without_detours() {
    let fixture = Fixture::new();

    assert_eq!(
        fixture.read("./docs/../docs/a.md").unwrap().path,
        "docs/a.md"
    );
}

#[cfg(unix)]
#[test]
fn a_file_without_read_permission_is_an_internal_error() {
    let fixture = Fixture::new();
    let _mode = common::Mode::set(&fixture.work.join("app/docs/a.md"), 0o000);

    assert_eq!(kind_of(fixture.read("docs/a.md")), ErrorKind::Internal);
}

#[test]
fn unknown_project_is_not_found() {
    let fixture = Fixture::new();
    let unknown = fixture.id + 1;

    assert_eq!(
        kind_of(fixture.app.read_file(unknown, "docs/a.md")),
        ErrorKind::NotFound
    );
    assert_eq!(
        kind_of(fixture.app.list_files(unknown)),
        ErrorKind::NotFound
    );
}

#[test]
fn limit_is_exactly_1_048_576_bytes() {
    let fixture = Fixture::new();
    fixture.work.write("app/limit.md", "a".repeat(1_048_576));
    fixture.work.write("app/above.md", "a".repeat(1_048_577));
    // Fewer characters than the limit, more bytes: bytes count.
    fixture.work.write("app/accents.md", "é".repeat(524_289));

    let limit = fixture.read("limit.md").unwrap();
    assert!(!limit.too_large);
    assert_eq!(limit.content.len(), 1_048_576);

    let above = fixture.read("above.md").unwrap();
    assert!(above.too_large);
    assert_eq!(above.content.len(), 1_048_577);
    assert_eq!(above.path, "above.md");

    assert!(fixture.read("accents.md").unwrap().too_large);
}

#[test]
fn invalid_utf8_is_replaced() {
    let fixture = Fixture::new();
    fixture.work.write("app/bytes.md", b"a\xffb\n");

    assert_eq!(fixture.read("bytes.md").unwrap().content, "a\u{fffd}b\n");
}

#[test]
fn reopening_reads_from_disk_again() {
    let fixture = Fixture::new();
    assert_eq!(fixture.read("docs/a.md").unwrap().content, "inside\n");

    fixture.work.write("app/docs/a.md", "changed\n");

    assert_eq!(
        fixture.read("docs/a.md").unwrap(),
        OpenFile {
            path: "docs/a.md".to_string(),
            content: "changed\n".to_string(),
            too_large: false
        }
    );
}

#[test]
fn using_every_operation_leaves_the_project_untouched() {
    let (data, work) = (TempDir::new(), TempDir::new());
    work.write(".gitignore", "hidden/\n");
    work.write("hidden/h.md", "h\n");
    work.write("docs/a.md", "a\n");
    work.write("big.md", "a".repeat(1_048_577));
    let before = snapshot(work.path());
    let app = App::new(data.path());

    let id = add(&app, work.path());
    let watch = app.watch(id, || {}).unwrap();
    app.list_projects().unwrap();
    app.open_project(id).unwrap();
    for show_ignored in [true, false] {
        app.set_show_ignored(id, show_ignored).unwrap();
        for file in app.list_files(id).unwrap() {
            app.read_file(id, &file.path).unwrap();
        }
    }

    drop(watch);

    assert_eq!(snapshot(work.path()), before);
    assert!(fs::read_to_string(work.join("docs/a.md")).is_ok());
}
