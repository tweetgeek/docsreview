mod common;
#[path = "common/app.rs"]
mod helpers;

use std::{fs, path::Path, sync::Arc, thread};

use common::{snapshot, TempDir};
use docsreview_core::{App, ErrorKind, ProjectState};
use helpers::{add, paths};

/// The names of the files in the data directory.
fn stored(data: &TempDir) -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(data.path())
        .unwrap()
        .map(|e| e.unwrap().file_name().into_string().unwrap())
        .collect();
    names.sort();
    names
}

fn names(state: &ProjectState) -> Vec<&str> {
    state.projects.iter().map(|p| p.name.as_str()).collect()
}

#[test]
fn list_and_last_opened_survive_restart() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let before = {
        let app = App::new(data.path());
        let first = add(&app, &work.mkdir("first"));
        add(&app, &work.mkdir("second"));
        app.open_project(first).unwrap()
    };

    let after = App::new(data.path()).list_projects().unwrap();

    assert_eq!(after, before);
    assert_eq!(names(&after), ["first", "second"]);
    assert_eq!(after.last_opened_id, Some(after.projects[0].id));
    assert_eq!(stored(&data), ["projects.json"]);
}

#[test]
fn starts_when_the_last_opened_directory_is_gone() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let gone = work.mkdir("gone");
    let id = {
        let app = App::new(data.path());
        add(&app, &work.mkdir("kept"));
        add(&app, &gone)
    };
    fs::remove_dir(&gone).unwrap();
    let app = App::new(data.path());

    let state = app.list_projects().unwrap();
    let error = app.list_files(id).expect_err("the directory is gone");

    assert_eq!(names(&state), ["kept", "gone"]);
    assert_eq!(state.last_opened_id, Some(id));
    assert!(
        error.message.contains(gone.to_str().unwrap()),
        "{}",
        error.message
    );
}

#[test]
fn concurrent_adds_are_all_stored_without_temporary_files() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = Arc::new(App::new(data.path()));
    let dirs: Vec<_> = (0..24).map(|n| work.mkdir(&format!("p{n:02}"))).collect();

    let threads: Vec<_> = dirs
        .iter()
        .cloned()
        .map(|dir| {
            let app = Arc::clone(&app);
            thread::spawn(move || app.add_project(&dir).map(|_| ()))
        })
        .collect();
    for thread in threads {
        thread.join().unwrap().unwrap();
    }

    let state = App::new(data.path()).list_projects().unwrap();
    let mut listed = names(&state);
    listed.sort();
    assert_eq!(
        listed,
        (0..24).map(|n| format!("p{n:02}")).collect::<Vec<_>>()
    );
    let mut ids: Vec<u64> = state.projects.iter().map(|p| p.id).collect();
    ids.sort();
    ids.dedup();
    assert_eq!(ids.len(), 24);
    assert_eq!(stored(&data), ["projects.json"]);
}

#[cfg(unix)]
#[test]
fn failed_save_keeps_the_previous_list() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    add(&app, &work.mkdir("first"));
    let saved = fs::read(data.join("projects.json")).unwrap();
    // The list itself stays writable: only replacing it as a whole is impossible.
    let _mode = common::Mode::set(data.path(), 0o555);
    if fs::write(data.join("probe"), "").is_ok() {
        return; // the administrator ignores permissions
    }

    let error = app
        .add_project(&work.mkdir("second"))
        .expect_err("the save fails");

    assert_eq!(error.kind, ErrorKind::Internal);
    assert_eq!(fs::read(data.join("projects.json")).unwrap(), saved);
    assert_eq!(names(&app.list_projects().unwrap()), ["first"]);
}

fn assert_set_aside(content: &str) {
    let data = TempDir::new();
    data.write("projects.json", content);
    let app = App::new(data.path());

    let state = app.list_projects().unwrap();

    assert!(state.projects.is_empty());
    assert_eq!(state.last_opened_id, None);
    let files = stored(&data);
    let broken: Vec<&String> = files
        .iter()
        .filter(|name| name.starts_with("projects.json.broken-"))
        .collect();
    assert_eq!(broken.len(), 1, "{files:?}");
    assert_eq!(fs::read_to_string(data.join(broken[0])).unwrap(), content);
    let warning = state.warning.expect("a warning");
    assert!(warning.contains(broken[0].as_str()), "{warning}");
}

#[cfg(unix)]
#[test]
fn a_corrupt_list_that_cannot_be_set_aside_is_reported_and_left_in_place() {
    let data = TempDir::new();
    data.write("projects.json", "{ not json");
    let _mode = common::Mode::set(data.path(), 0o555);
    if fs::write(data.join("probe"), "").is_ok() {
        return; // the administrator ignores permissions
    }

    let error = App::new(data.path())
        .list_projects()
        .expect_err("an empty list would lose the corrupt one on the next save");

    assert_eq!(error.kind, ErrorKind::Internal);
    assert_eq!(stored(&data), ["projects.json"]);
}

#[test]
fn corrupt_list_is_set_aside_with_a_warning() {
    assert_set_aside("{ not json");
    assert_set_aside(r#"{"version": 1, "projects": "none"}"#);
}

#[test]
fn unknown_version_is_set_aside() {
    assert_set_aside(r#"{"version": 2, "nextId": 1, "lastOpenedId": null, "projects": []}"#);
}

#[test]
fn a_list_that_cannot_be_read_is_reported_and_left_in_place() {
    let data = TempDir::new();
    data.mkdir("projects.json");
    let app = App::new(data.path());

    let error = app
        .list_projects()
        .expect_err("only a missing file is an empty list");

    assert_eq!(error.kind, ErrorKind::Internal);
    assert_eq!(stored(&data), ["projects.json"]);
}

#[test]
fn a_missing_data_directory_is_an_empty_list_and_is_created_on_save() {
    let (base, work) = (TempDir::new(), TempDir::new());
    let data = base.join("Application Support/pl.tweetgeek.docsreview");
    let app = App::new(&data);

    assert!(app.list_projects().unwrap().projects.is_empty());
    add(&app, &work.mkdir("one"));

    assert_eq!(names(&App::new(&data).list_projects().unwrap()), ["one"]);
}

#[test]
fn show_ignored_is_kept_per_project_after_restart() {
    let (data, work) = (TempDir::new(), TempDir::new());
    for name in ["a", "b"] {
        work.write(&format!("{name}/.gitignore"), "hidden.md\n");
        work.write(&format!("{name}/hidden.md"), "x\n");
    }
    let (a, b) = {
        let app = App::new(data.path());
        let a = add(&app, &work.join("a"));
        let b = add(&app, &work.join("b"));
        app.set_show_ignored(a, true).unwrap();
        (a, b)
    };

    let app = App::new(data.path());
    let state = app.list_projects().unwrap();

    assert_eq!(
        state
            .projects
            .iter()
            .map(|p| p.show_ignored)
            .collect::<Vec<_>>(),
        [true, false]
    );
    assert_eq!(paths(&app, a), ["hidden.md"]);
    assert!(paths(&app, b).is_empty());
}

#[test]
fn writes_only_to_its_data_directory() {
    let (home, data, work) = (TempDir::new(), TempDir::new(), TempDir::new());
    home.write(".docsreview/recent.json", format!("[{:?}]\n", work.path()));
    home.write(
        ".docsreview/reviews/work-abc/state.json",
        r#"{"version":1,"showIgnored":true,"comments":[],"handoff":null}"#,
    );
    let before = snapshot(home.path());
    // The only test of this binary that depends on the environment.
    std::env::set_var("HOME", home.path());
    let app = App::new(data.path());

    assert!(app.list_projects().unwrap().projects.is_empty());
    let id = add(&app, &work.mkdir("one"));
    app.set_show_ignored(id, true).unwrap();
    app.open_project(id).unwrap();

    assert_eq!(snapshot(home.path()), before);
    assert_eq!(stored(&data), ["projects.json"]);
    assert!(Path::new(&data.join("projects.json")).is_file());
}
