//! The stream of changes of a project. Messages are waited for with a generous
//! limit, and "no message" is always followed by a change that must give one.

mod common;

use std::{fs, time::Duration};

use common::{Running, Stream};

const PATIENCE: Duration = Duration::from_secs(10);
/// Well above the 100 ms of grouping and the delay of the system.
const SILENCE: Duration = Duration::from_millis(700);

fn watch(server: &Running, id: u64) -> Stream {
    let stream = server.stream(&format!("/api/projects/{id}/changes"));
    assert_eq!(stream.status, 200);
    stream
}

/// Exactly one message: one line feed, without paths or content.
fn expect_message(stream: &mut Stream, after: &str) {
    let piece = stream.next_piece(PATIENCE);
    assert_eq!(piece.as_deref(), Some(&b"\n"[..]), "after {after}");
    assert_eq!(stream.next_piece(SILENCE), None, "after {after}");
}

fn drain(stream: &mut Stream) {
    while stream.next_piece(SILENCE).is_some() {}
}

#[test]
fn each_group_of_changes_sends_one_message() {
    let server = Running::start();
    let id = server.add_project("app");
    let mut stream = watch(&server, id);

    // The watch runs by the time the headers are sent.
    server.work.write("app/plan.md", "first\n");
    expect_message(&mut stream, "the first change");

    server.work.write("app/plan.md", "second\n");
    expect_message(&mut stream, "the second change");
}

#[test]
fn clients_get_only_the_changes_of_their_project() {
    let server = Running::start();
    let first = server.add_project("first");
    let second = server.add_project("second");
    let mut of_first = watch(&server, first);
    let mut of_second = watch(&server, second);
    drain(&mut of_first);
    drain(&mut of_second);

    server.work.write("first/a.md", "a\n");
    expect_message(&mut of_first, "a change of the first project");
    assert_eq!(of_second.next_piece(SILENCE), None);

    server.work.write("second/b.md", "b\n");
    expect_message(&mut of_second, "a change of the second project");
    assert_eq!(of_first.next_piece(SILENCE), None);
}

#[test]
fn a_project_that_cannot_be_watched_is_refused() {
    let server = Running::start();
    let gone = server.add_project("gone");
    let dir = server.work.join("gone");
    fs::remove_dir(&dir).unwrap();

    for (id, status, said) in [
        (999, 404, "The project does not exist."),
        (gone, 400, dir.to_str().unwrap()),
    ] {
        let response = server.get(&format!("/api/projects/{id}/changes"));

        assert_eq!(response.status, status, "{}", response.text());
        assert!(response
            .header("content-type")
            .starts_with("application/json"));
        let message = response.json()["error"].as_str().unwrap().to_string();
        assert!(message.contains(said), "{message}");
    }
}
