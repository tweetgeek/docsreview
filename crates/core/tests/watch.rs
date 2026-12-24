//! What a watch of a project reports, against the real file system. A signal is
//! waited for with a generous limit. "No signal" is always followed by a change
//! that must give one.

mod common;
#[path = "common/app.rs"]
mod helpers;

use std::{
    fs,
    path::Path,
    sync::mpsc::{channel, Receiver, RecvTimeoutError},
    time::{Duration, Instant},
};

use common::TempDir;
use docsreview_core::{App, ErrorKind, Watch};
use helpers::add;

const PATIENCE: Duration = Duration::from_secs(10);
/// Well above the 100 ms of grouping and the delay of the system.
const SILENCE: Duration = Duration::from_millis(700);

struct Watched {
    signals: Receiver<()>,
    watch: Watch,
}

impl Watched {
    /// Watches the project and lets signals of its setup pass.
    fn start(app: &App, id: u64) -> Self {
        let (signal, signals) = channel();
        let watch = app
            .watch(id, move || {
                let _ = signal.send(());
            })
            .expect("the project is watched");
        let watched = Self { signals, watch };
        watched.drain();
        watched
    }

    fn drain(&self) {
        while self.signals.recv_timeout(SILENCE).is_ok() {}
    }

    fn expect_signal(&self, after: &str) {
        self.signals
            .recv_timeout(PATIENCE)
            .unwrap_or_else(|error| panic!("no signal after {after}: {error}"));
        self.drain();
    }

    fn expect_silence(&self, after: &str) {
        assert_eq!(
            self.signals.recv_timeout(SILENCE),
            Err(RecvTimeoutError::Timeout),
            "after {after}"
        );
    }
}

/// A project in its own directory, watched after `setup` has filled it.
struct Fixture {
    _data: TempDir,
    work: TempDir,
    app: App,
    id: u64,
}

impl Fixture {
    fn new(setup: impl FnOnce(&TempDir)) -> Self {
        let (data, work) = (TempDir::new(), TempDir::new());
        work.mkdir("app");
        setup(&work);
        let app = App::new(data.path());
        let id = add(&app, &work.join("app"));
        Self {
            _data: data,
            work,
            app,
            id,
        }
    }

    fn watch(&self) -> Watched {
        Watched::start(&self.app, self.id)
    }

    fn rename(&self, from: &str, to: &str) {
        fs::rename(self.work.join(from), self.work.join(to)).unwrap();
    }

    fn remove(&self, file: &str) {
        fs::remove_file(self.work.join(file)).unwrap();
    }
}

#[test]
fn a_changed_markdown_file_signals() {
    let fixture = Fixture::new(|work| {
        work.write("app/a.md", "a\n");
        work.write("app/docs/b.MD", "b\n");
    });
    let watched = fixture.watch();

    fixture.work.write("app/a.md", "changed\n");
    watched.expect_signal("writing a.md");
    fixture.work.write("app/docs/b.MD", "changed\n");
    watched.expect_signal("writing docs/b.MD");

    // Many editors write a temporary file and rename it over the original.
    fixture.work.write("app/a.md.tmp", "saved\n");
    fixture.rename("app/a.md.tmp", "app/a.md");
    watched.expect_signal("an atomic save of a.md");
}

#[test]
fn added_deleted_and_renamed_files_signal() {
    let fixture = Fixture::new(|work| {
        work.write("app/a.md", "a\n");
        work.write("app/old.md", "old\n");
        work.write("app/notes.txt", "notes\n");
    });
    let watched = fixture.watch();

    fixture.work.write("app/new.md", "new\n");
    watched.expect_signal("adding new.md");
    fixture.remove("app/old.md");
    watched.expect_signal("deleting old.md");
    fixture.rename("app/a.md", "app/b.md");
    watched.expect_signal("renaming a.md to b.md");
    fixture.rename("app/b.md", "app/b.txt");
    watched.expect_signal("renaming b.md to b.txt");
    fixture.rename("app/notes.txt", "app/notes.md");
    watched.expect_signal("renaming notes.txt to notes.md");
}

#[test]
fn a_renamed_moved_or_deleted_directory_signals() {
    let fixture = Fixture::new(|work| {
        work.write("app/docs/a.md", "a\n");
        work.mkdir("app/archive");
        work.write("outside/incoming/c.md", "c\n");
    });
    let watched = fixture.watch();

    fixture.rename("app/docs", "app/guides");
    watched.expect_signal("renaming docs to guides");
    fixture.rename("app/guides", "app/archive/guides");
    watched.expect_signal("moving guides into archive");
    fixture.rename("app/archive/guides", "outside/guides");
    watched.expect_signal("moving guides out of the project");
    fixture.rename("outside/incoming", "app/incoming");
    watched.expect_signal("moving a directory into the project");
    fs::remove_dir_all(fixture.work.join("app/incoming")).unwrap();
    watched.expect_signal("deleting a directory");
}

#[test]
fn a_gitignore_in_the_project_signals() {
    let fixture = Fixture::new(|work| {
        work.write("app/docs/a.md", "a\n");
    });
    let watched = fixture.watch();

    for file in ["app/.gitignore", "app/docs/.gitignore"] {
        fixture.work.write(file, "drafts/\n");
        watched.expect_signal(&format!("adding {file}"));
        fixture.work.write(file, "build/\n");
        watched.expect_signal(&format!("changing {file}"));
        fixture.remove(file);
        watched.expect_signal(&format!("deleting {file}"));
    }
}

#[test]
fn git_node_modules_and_application_data_do_not_signal() {
    let work = TempDir::new();
    work.write("app/.git/notes.md", "n\n");
    work.write("app/web/node_modules/pkg/README.md", "r\n");
    work.mkdir("app/web/node_modules/pkg/sub");
    // The data directory of the application lies inside the project.
    work.mkdir("app/app-data");
    let app = App::new(work.join("app/app-data"));
    let id = add(&app, &work.join("app"));
    let watched = Watched::start(&app, id);

    work.write("app/.git/notes.md", "changed\n");
    work.write("app/.git/new.md", "new\n");
    work.mkdir("app/.git/refs");
    work.write("app/web/node_modules/pkg/README.md", "changed\n");
    work.write("app/web/node_modules/pkg/.gitignore", "x\n");
    fs::rename(
        work.join("app/web/node_modules/pkg/sub"),
        work.join("app/web/node_modules/pkg/moved"),
    )
    .unwrap();
    work.write("app/node_modules/other/a.md", "a\n");
    work.write("app/app-data/draft.md", "d\n");
    work.mkdir("app/app-data/more");
    app.open_project(id).unwrap();
    watched.expect_silence("changes in skipped directories");

    // Only those exact names are skipped.
    for file in ["app/.github/a.md", "app/node_modules_old/a.md"] {
        work.write(file, "a\n");
        watched.expect_signal(&format!("writing {file}"));
    }
}

#[test]
fn other_files_do_not_signal() {
    let fixture = Fixture::new(|work| {
        work.write("app/a.md", "a\n");
        work.mkdir("app/src");
    });
    let watched = fixture.watch();

    fixture.work.write("app/src/index.ts", "1\n");
    watched.expect_silence("creating src/index.ts");
    fixture.work.write("app/src/index.ts", "2\n");
    watched.expect_silence("changing src/index.ts");
    fixture.remove("app/src/index.ts");
    watched.expect_silence("deleting src/index.ts");

    fixture.work.write("app/a.md", "changed\n");
    watched.expect_signal("writing a.md");
}

#[test]
fn reading_the_project_does_not_signal() {
    let fixture = Fixture::new(|work| {
        work.write("app/.gitignore", "hidden/\n");
        work.write("app/hidden/h.md", "h\n");
        work.write("app/docs/a.md", "a\n");
    });
    let watched = fixture.watch();

    for show_ignored in [true, false] {
        fixture
            .app
            .set_show_ignored(fixture.id, show_ignored)
            .unwrap();
        for file in fixture.app.list_files(fixture.id).unwrap() {
            fixture.app.read_file(fixture.id, &file.path).unwrap();
        }
    }
    watched.expect_silence("reading the project");

    fixture.work.write("app/docs/a.md", "changed\n");
    watched.expect_signal("writing docs/a.md");
}

#[cfg(unix)]
#[test]
fn an_unreadable_subdirectory_does_not_stop_the_rest() {
    let fixture = Fixture::new(|work| {
        work.write("app/a.md", "a\n");
        work.write("app/locked/b.md", "b\n");
    });
    let _mode = common::Mode::set(&fixture.work.join("app/locked"), 0o000);
    let watched = fixture.watch();

    fixture.work.write("app/a.md", "changed\n");

    watched.expect_signal("writing a.md next to an unreadable directory");
}

#[test]
fn continuous_writing_signals_about_once_per_second() {
    let fixture = Fixture::new(|work| {
        work.write("app/a.md", "a\n");
    });
    let watched = fixture.watch();
    let start = Instant::now();
    let mut signals = Vec::new();

    // A write every 20 ms, so that the changes never pause for 100 ms.
    for line in 0.. {
        assert!(
            start.elapsed() < PATIENCE,
            "signals so far: {}",
            signals.len()
        );
        fixture.work.write("app/a.md", format!("{line}\n"));
        if watched
            .signals
            .recv_timeout(Duration::from_millis(20))
            .is_ok()
        {
            signals.push(start.elapsed());
        }
        if signals.len() == 3 {
            break;
        }
    }

    assert!(signals[0] >= Duration::from_millis(900), "{signals:?}");
    assert!(signals[0] < Duration::from_secs(3), "{signals:?}");
    for pair in signals.windows(2) {
        let between = pair[1] - pair[0];
        assert!(between >= Duration::from_millis(900), "{signals:?}");
        assert!(between < Duration::from_secs(3), "{signals:?}");
    }
}

#[test]
fn a_dropped_watch_gives_no_more_signals() {
    let fixture = Fixture::new(|work| {
        work.write("app/a.md", "a\n");
    });
    let Watched { signals, watch } = fixture.watch();
    let other = fixture.watch();

    // The group that is open when the watch ends is dropped as well.
    fixture.work.write("app/a.md", "open group\n");
    drop(watch);
    other.expect_signal("writing a.md");
    fixture.work.write("app/a.md", "after the end\n");
    other.expect_signal("writing a.md again");

    assert!(signals.recv_timeout(SILENCE).is_err());
}

/// The system reports a directory under the same path again only on macOS.
#[cfg(target_os = "macos")]
#[test]
fn a_project_directory_that_returns_signals_again() {
    let fixture = Fixture::new(|work| {
        work.write("app/a.md", "a\n");
    });
    let watched = fixture.watch();

    fs::remove_dir_all(fixture.work.join("app")).unwrap();
    watched.expect_signal("deleting the project directory");
    fixture.work.write("app/a.md", "back\n");
    watched.expect_signal("creating the directory again");
    fixture.work.write("app/a.md", "changed\n");
    watched.expect_signal("writing in the new directory");
}

#[test]
fn unknown_projects_and_missing_directories_cannot_be_watched() {
    let fixture = Fixture::new(|_| {});
    let refusal = |id: u64| {
        fixture
            .app
            .watch(id, || {})
            .err()
            .expect("the watch is refused")
    };

    assert_eq!(refusal(fixture.id + 1).kind, ErrorKind::NotFound);

    let dir: &Path = &fixture.work.join("app");
    fs::remove_dir(dir).unwrap();
    let error = refusal(fixture.id);
    assert_eq!(error.kind, ErrorKind::Invalid);
    assert!(
        error.message.contains(dir.to_str().unwrap()),
        "{}",
        error.message
    );
}
