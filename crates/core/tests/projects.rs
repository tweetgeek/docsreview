mod common;
#[path = "common/app.rs"]
mod helpers;

use std::path::Path;

use common::TempDir;
use docsreview_core::{App, ErrorKind};
use helpers::{add, kind_of};

#[test]
fn new_directory_becomes_active_project_named_after_it() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let handbook = work.mkdir("handbook");
    let app = App::new(data.path());

    let state = app.add_project(&handbook).unwrap();

    assert_eq!(state.projects.len(), 1);
    let project = &state.projects[0];
    assert_eq!(project.name, "handbook");
    assert_eq!(Path::new(&project.root), handbook);
    assert!(!project.show_ignored);
    assert_eq!(state.last_opened_id, Some(project.id));
    assert_eq!(state.warning, None);
}

#[test]
fn known_directory_opens_existing_project() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    let first = add(&app, &work.mkdir("first"));
    add(&app, &work.mkdir("second"));

    let state = app.add_project(&work.join("first")).unwrap();

    assert_eq!(state.projects.len(), 2);
    assert_eq!(state.last_opened_id, Some(first));
}

#[cfg(unix)]
#[test]
fn symlink_to_known_directory_opens_existing_project() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    let real = work.mkdir("real");
    let first = add(&app, &real);
    add(&app, &work.mkdir("second"));
    std::os::unix::fs::symlink(&real, work.join("link")).unwrap();

    let state = app.add_project(&work.join("link")).unwrap();

    assert_eq!(state.projects.len(), 2);
    assert_eq!(state.last_opened_id, Some(first));
    assert_eq!(Path::new(&state.projects[0].root), real);
}

#[cfg(unix)]
#[test]
fn unreadable_directory_is_refused_and_changes_nothing() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    add(&app, &work.mkdir("kept"));
    let before = app.list_projects().unwrap();
    let file = work.write("file.md", "x\n");
    let locked = work.mkdir("locked");
    let _mode = common::Mode::set(&locked, 0o000);
    let mut refused = vec![work.join("missing"), file];
    // The administrator can read everything, so the last case needs another user.
    if std::fs::read_dir(&locked).is_err() {
        refused.push(locked.clone());
    }

    for dir in refused {
        let error = app.add_project(&dir).expect_err("refused");
        assert_eq!(error.kind, ErrorKind::Invalid, "{dir:?}");
        assert!(
            error.message.contains(dir.to_str().unwrap()),
            "{}",
            error.message
        );
        assert_eq!(app.list_projects().unwrap(), before);
    }
}

#[test]
fn lists_25_projects_in_order_of_adding() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    // Reverse alphabetical order, so that sorting by name would be noticed.
    let names: Vec<String> = (0..25).map(|n| format!("project-{:02}", 24 - n)).collect();
    for name in &names {
        add(&app, &work.mkdir(name));
    }

    let state = app.list_projects().unwrap();

    let listed: Vec<&str> = state.projects.iter().map(|p| p.name.as_str()).collect();
    assert_eq!(listed, names);
    for project in &state.projects {
        assert_eq!(
            app.open_project(project.id).unwrap().last_opened_id,
            Some(project.id)
        );
    }
    let after: Vec<String> = app
        .list_projects()
        .unwrap()
        .projects
        .into_iter()
        .map(|p| p.name)
        .collect();
    assert_eq!(after, names);
}

#[test]
fn projects_with_the_same_name_keep_their_paths() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    let one = work.mkdir("one/docs");
    let two = work.mkdir("two/docs");

    let first = add(&app, &one);
    let second = add(&app, &two);

    let projects = app.list_projects().unwrap().projects;
    assert_ne!(first, second);
    assert_eq!(
        projects.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(),
        ["docs", "docs"]
    );
    assert_eq!(Path::new(&projects[0].root), one);
    assert_eq!(Path::new(&projects[1].root), two);
}

#[test]
fn opening_a_project_with_a_missing_directory_keeps_it_and_names_the_path() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    let gone = work.mkdir("gone");
    let id = add(&app, &gone);
    add(&app, &work.mkdir("other"));
    std::fs::remove_dir(&gone).unwrap();

    let state = app.open_project(id).unwrap();
    let error = app.list_files(id).expect_err("no tree without a directory");

    assert_eq!(state.last_opened_id, Some(id));
    assert_eq!(state.projects.len(), 2);
    // An internal error would reach the UI without the path.
    assert_ne!(error.kind, ErrorKind::Internal);
    assert!(
        error.message.contains(gone.to_str().unwrap()),
        "{}",
        error.message
    );
}

#[test]
fn an_unknown_project_cannot_be_opened_or_changed() {
    let (data, work) = (TempDir::new(), TempDir::new());
    let app = App::new(data.path());
    let id = add(&app, &work.mkdir("one"));

    assert_eq!(kind_of(app.open_project(id + 1)), ErrorKind::NotFound);
    assert_eq!(
        kind_of(app.set_show_ignored(id + 1, true)),
        ErrorKind::NotFound
    );
    assert_eq!(app.list_projects().unwrap().last_opened_id, Some(id));
}
