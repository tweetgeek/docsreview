//! The commands as the web view calls them, through the mock runtime and the real configuration.

#[path = "../../crates/core/tests/common/mod.rs"]
mod common;

use std::path::PathBuf;

use common::TempDir;
use docsreview_core::App;
use docsreview_lib::{configure, DirectoryPicker};
use serde_json::{json, Value};
use tauri::{
    ipc::{CallbackFn, InvokeBody},
    test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY},
    webview::InvokeRequest,
    Manager, WebviewWindow, WebviewWindowBuilder,
};

struct Window {
    window: WebviewWindow<MockRuntime>,
    _app: tauri::App<MockRuntime>,
    data: TempDir,
}

impl Window {
    /// The application with a picker that answers `picked`.
    fn open(picked: Option<PathBuf>) -> Self {
        let data = TempDir::new();
        let app = configure(mock_builder())
            .manage(App::new(data.path()))
            .manage(DirectoryPicker::new(move || picked.clone()))
            .build(tauri::generate_context!(test = true))
            .expect("the application builds");
        let window = app.get_webview_window("main").unwrap_or_else(|| {
            WebviewWindowBuilder::new(&app, "main", Default::default())
                .build()
                .unwrap()
        });
        Self {
            window,
            _app: app,
            data,
        }
    }

    fn invoke(&self, command: &str, args: Value) -> Result<Value, Value> {
        let origin = if cfg!(windows) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        };
        get_ipc_response(
            &self.window,
            InvokeRequest {
                cmd: command.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: origin.parse().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|body| body.deserialize::<Value>().unwrap())
    }
}

fn contract() -> Vec<Value> {
    let contract: Value =
        serde_json::from_str(include_str!("../../tests/fixtures/ipc-contract.json")).unwrap();
    contract["commands"].as_array().unwrap().clone()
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
fn every_contract_command_is_answered() {
    let work = TempDir::new();
    work.write("app/docs/a.md", "# A\n");
    let window = Window::open(Some(work.join("app")));
    let mut id = Value::Null;

    for entry in contract() {
        let command = entry["command"].as_str().unwrap();
        let mut args = entry["args"].clone();
        if args.get("id").is_some() {
            args["id"] = id.clone();
        }

        let response = window
            .invoke(command, args)
            .unwrap_or_else(|error| panic!("{command}: {error}"));

        assert_shape(&response, &entry["response"], command);
        match command {
            "add_project" => id = response["lastOpenedId"].clone(),
            "set_show_ignored" => assert_eq!(response["projects"][0]["showIgnored"], true),
            "list_files" => assert_eq!(response, json!([{"path": "docs/a.md", "ignored": false}])),
            "read_file" => assert_eq!(
                response,
                json!({"path": "docs/a.md", "content": "# A\n", "tooLarge": false})
            ),
            _ => assert_eq!(response["lastOpenedId"], id),
        }
    }
    assert!(window.data.join("projects.json").is_file());
}

#[test]
fn errors_reach_the_window_with_their_kind_and_message() {
    let work = TempDir::new();
    let window = Window::open(Some(work.mkdir("app")));
    let id = window.invoke("add_project", json!({})).unwrap()["lastOpenedId"].clone();

    for (args, kind) in [
        (json!({"id": id, "path": ""}), "invalid"),
        (json!({"id": id, "path": "../a.md"}), "forbidden"),
        (json!({"id": id, "path": "gone.md"}), "not-found"),
    ] {
        let error = window.invoke("read_file", args.clone()).unwrap_err();

        assert_eq!(error["kind"], kind, "{args}: {error}");
        assert!(!error["message"].as_str().unwrap_or("").is_empty());
    }
}

#[test]
fn unexpected_errors_reach_the_window_without_details() {
    let window = Window::open(None);
    window.data.mkdir("projects.json");

    let error = window.invoke("list_projects", json!({})).unwrap_err();

    assert_eq!(error["kind"], "internal", "{error}");
    let message = error["message"].as_str().unwrap();
    assert!(
        !message.is_empty() && !message.contains("projects.json"),
        "{message}"
    );
}

#[test]
fn add_project_ignores_a_path_sent_by_the_ui() {
    let work = TempDir::new();
    let window = Window::open(Some(work.mkdir("chosen")));
    let sent = work.mkdir("sent");

    let state = window
        .invoke("add_project", json!({"path": sent, "dir": sent}))
        .unwrap();

    let projects = state["projects"].as_array().unwrap();
    assert_eq!(projects.len(), 1);
    assert_eq!(projects[0]["name"], "chosen");
}

#[test]
fn a_cancelled_picker_adds_nothing() {
    let window = Window::open(None);

    assert_eq!(window.invoke("add_project", json!({})), Ok(Value::Null));
    let state = window.invoke("list_projects", json!({})).unwrap();
    assert_eq!(state["projects"], json!([]));
}

#[test]
fn the_window_cannot_open_other_addresses_or_use_other_plugins() {
    let window = Window::open(None);

    for url in [
        "file:///no/such/docsreview-file",
        "/no/such/docsreview-file",
        "docsreview-test://x",
    ] {
        let error = window
            .invoke("plugin:opener|open_url", json!({"url": url}))
            .expect_err(url);
        assert!(
            error.to_string().to_lowercase().contains("not allowed"),
            "{url}: {error}"
        );
    }
    let reveal = window
        .invoke(
            "plugin:opener|reveal_item_in_dir",
            json!({"paths": ["/no/such/docsreview-file"]}),
        )
        .expect_err("showing files is not granted");
    assert!(reveal.to_string().contains("not allowed"), "{reveal}");
    window
        .invoke(
            "plugin:dialog|open",
            json!({"options": {"directory": true}}),
        )
        .expect_err("the picker is not granted");
}
