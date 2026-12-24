mod common;

use common::Running;
use serde_json::{json, Value};

fn message(response: &common::Response) -> String {
    response.json()["error"]
        .as_str()
        .unwrap_or_else(|| panic!("no message: {}", response.text()))
        .to_string()
}

#[test]
fn maps_backend_errors_to_400_403_404() {
    let server = Running::start();
    let id = server.add_project("app");
    server.work.write("secret.md", "secret\n");
    let missing = server.work.join("no-such-dir");

    let cases = [
        (server.get(&format!("/api/projects/{id}/file")), 400),
        (server.get(&format!("/api/projects/{id}/file?path=")), 400),
        (
            server.send(
                "POST",
                "/api/projects",
                Some(&json!({"path": missing}).to_string()),
            ),
            400,
        ),
        (
            server.get(&format!("/api/projects/{id}/file?path=..%2Fsecret.md")),
            403,
        ),
        (
            server.get(&format!("/api/projects/{id}/file?path=gone.md")),
            404,
        ),
        (server.get("/api/projects/999/files"), 404),
        (server.get("/api/projects/999/file?path=a.md"), 404),
        (server.send("POST", "/api/projects/999/open", None), 404),
    ];

    for (index, (response, status)) in cases.iter().enumerate() {
        assert_eq!(
            response.status,
            *status,
            "case {index}: {}",
            response.text()
        );
        assert!(response
            .header("content-type")
            .starts_with("application/json"));
        assert!(!message(response).is_empty());
        assert!(!response.text().contains("secret\\n"));
    }
}

#[test]
fn unknown_api_address_is_404_json() {
    let server = Running::start();

    for target in ["/api/nope", "/api/projects/1/nope", "/api/dirs"] {
        let response = server.get(target);

        assert_eq!(response.status, 404, "{target}");
        assert!(!message(&response).is_empty());
    }
}

#[test]
fn invalid_bodies_are_400_and_change_nothing() {
    let server = Running::start();
    let id = server.add_project("app");
    let before = server.get("/api/projects").json();
    let patch = format!("/api/projects/{id}");

    for (method, target, body) in [
        ("POST", "/api/projects", "not json"),
        ("POST", "/api/projects", ""),
        ("POST", "/api/projects", "[]"),
        ("POST", "/api/projects", "\"/tmp\""),
        ("POST", "/api/projects", "{}"),
        ("POST", "/api/projects", r#"{"path": 5}"#),
        ("PATCH", patch.as_str(), "not json"),
        ("PATCH", patch.as_str(), "[true]"),
        ("PATCH", patch.as_str(), "{}"),
        ("PATCH", patch.as_str(), r#"{"showIgnored": "yes"}"#),
        ("PATCH", patch.as_str(), r#"{"showIgnored": 1}"#),
    ] {
        let response = server.send(method, target, Some(body));

        assert_eq!(response.status, 400, "{method} {body}: {}", response.text());
        assert!(!message(&response).is_empty());
        assert_eq!(
            server.get("/api/projects").json(),
            before,
            "{method} {body}"
        );
    }
}

#[test]
fn unexpected_errors_are_500_without_details() {
    let server = Running::start();
    server.data.mkdir("projects.json");

    let response = server.get("/api/projects");

    assert_eq!(response.status, 500);
    let said = message(&response);
    assert!(!said.is_empty());
    assert!(!said.contains('/'), "{said}");
    assert!(!said.contains("projects.json"), "{said}");
}

/// The same keys and the same kinds of values; null in the sample accepts anything.
fn assert_shape(actual: &Value, sample: &Value, at: &str) {
    match sample {
        Value::Null => {}
        Value::Object(fields) => {
            let actual = actual
                .as_object()
                .unwrap_or_else(|| panic!("{at}: {actual}"));
            let mut keys: Vec<&String> = actual.keys().collect();
            let mut expected: Vec<&String> = fields.keys().collect();
            keys.sort();
            expected.sort();
            assert_eq!(keys, expected, "{at}");
            for (key, value) in fields {
                assert_shape(&actual[key], value, &format!("{at}.{key}"));
            }
        }
        Value::Array(items) => {
            let actual = actual
                .as_array()
                .unwrap_or_else(|| panic!("{at}: {actual}"));
            assert!(!actual.is_empty(), "{at} is empty");
            for item in actual {
                assert_shape(item, &items[0], &format!("{at}[]"));
            }
        }
        _ => assert_eq!(
            std::mem::discriminant(actual),
            std::mem::discriminant(sample),
            "{at}: {actual}"
        ),
    }
}

#[test]
fn every_operation_answers_the_documented_shape() {
    let contract: Value =
        serde_json::from_str(include_str!("../../../tests/fixtures/ipc-contract.json")).unwrap();
    let sample = |name: &str| {
        contract["commands"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["command"] == name)
            .unwrap()["response"]
            .clone()
    };
    let server = Running::start();
    server.work.write("app/docs/a.md", "# A\n");
    let path = json!({"path": server.work.join("app")}).to_string();

    let added = server.send("POST", "/api/projects", Some(&path));
    assert_shape(&added.json(), &sample("add_project"), "add_project");
    let id = added.json()["lastOpenedId"].as_u64().unwrap();

    let listed = server.get("/api/projects");
    assert_shape(&listed.json(), &sample("list_projects"), "list_projects");
    let opened = server.send("POST", &format!("/api/projects/{id}/open"), None);
    assert_shape(&opened.json(), &sample("open_project"), "open_project");
    let changed = server.send(
        "PATCH",
        &format!("/api/projects/{id}"),
        Some(r#"{"showIgnored": true}"#),
    );
    assert_shape(
        &changed.json(),
        &sample("set_show_ignored"),
        "set_show_ignored",
    );
    assert_eq!(changed.json()["projects"][0]["showIgnored"], true);
    let files = server.get(&format!("/api/projects/{id}/files"));
    assert_shape(&files.json(), &sample("list_files"), "list_files");
    let file = server.get(&format!("/api/projects/{id}/file?path=docs%2Fa.md"));
    assert_shape(&file.json(), &sample("read_file"), "read_file");
    assert_eq!(
        file.json(),
        json!({"path": "docs/a.md", "content": "# A\n", "tooLarge": false})
    );
    for response in [added, listed, opened, changed, files, file] {
        assert_eq!(response.status, 200, "{}", response.text());
        assert!(response
            .header("content-type")
            .starts_with("application/json"));
    }
}
