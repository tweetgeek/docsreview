//! The commands as the web view calls them, through the mock runtime and the real configuration.

#[path = "../../crates/core/tests/common/mod.rs"]
mod common;
#[path = "../../crates/core/tests/common/shape.rs"]
mod shape;

use std::{
    path::PathBuf,
    sync::mpsc::{channel, Receiver, RecvTimeoutError},
    time::Duration,
};

use common::TempDir;
use docsreview_core::App;
use docsreview_lib::{configure, DirectoryPicker};
use serde_json::{json, Value};
use shape::assert_shape;
use tauri::{
    ipc::{CallbackFn, InvokeBody, InvokeResponseBody},
    test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY},
    webview::InvokeRequest,
    Builder, Manager, WebviewWindow, WebviewWindowBuilder,
};

struct Window {
    window: WebviewWindow<MockRuntime>,
    _app: tauri::App<MockRuntime>,
    data: TempDir,
}

impl Window {
    /// The application with a picker that answers `picked`.
    fn open(picked: Option<PathBuf>) -> Self {
        Self::build(picked, mock_builder())
    }

    /// The same, with the messages of every channel: its id and their JSON.
    fn listening(picked: Option<PathBuf>) -> (Self, Receiver<(u32, String)>) {
        let (sent, received) = channel();
        let builder = mock_builder().channel_interceptor(move |_, callback, _, body| {
            let json = match body {
                InvokeResponseBody::Json(json) => json.clone(),
                InvokeResponseBody::Raw(bytes) => format!("{bytes:?}"),
            };
            let _ = sent.send((callback.0, json));
            true
        });
        (Self::build(picked, builder), received)
    }

    fn build(picked: Option<PathBuf>, builder: Builder<MockRuntime>) -> Self {
        let data = TempDir::new();
        let app = configure(builder)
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
            "watch_project" => assert_eq!(response, Value::Null),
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

const PATIENCE: Duration = Duration::from_secs(10);
/// Well above the 100 ms of grouping and the delay of the system.
const SILENCE: Duration = Duration::from_millis(700);

fn watch(window: &Window, id: &Value, channel: u32) {
    let args = json!({"id": id, "onChange": format!("__CHANNEL__:{channel}")});
    assert_eq!(window.invoke("watch_project", args), Ok(Value::Null));
}

fn drain(messages: &Receiver<(u32, String)>) {
    while messages.recv_timeout(SILENCE).is_ok() {}
}

#[test]
fn changes_reach_the_channel_of_the_window() {
    let work = TempDir::new();
    let (window, messages) = Window::listening(Some(work.mkdir("app")));
    let id = window.invoke("add_project", json!({})).unwrap()["lastOpenedId"].clone();
    watch(&window, &id, 7);
    drain(&messages);

    for content in ["first\n", "second\n"] {
        work.write("app/plan.md", content);

        let message = messages.recv_timeout(PATIENCE).expect("a message");
        // The signal carries nothing: no paths and no content.
        assert_eq!(message, (7, "null".to_string()));
        assert_eq!(
            messages.recv_timeout(SILENCE),
            Err(RecvTimeoutError::Timeout)
        );
    }
}

#[test]
fn watching_another_project_ends_the_previous_watch() {
    let work = TempDir::new();
    let first = work.mkdir("first");
    let (window, messages) = Window::listening(Some(first));
    let first_id = window.invoke("add_project", json!({})).unwrap()["lastOpenedId"].clone();
    let second = work.mkdir("second");
    let second_id = window
        ._app
        .state::<App>()
        .add_project(&second)
        .unwrap()
        .last_opened_id;
    watch(&window, &first_id, 1);
    watch(&window, &json!(second_id), 2);
    drain(&messages);

    work.write("first/a.md", "a\n");
    assert_eq!(
        messages.recv_timeout(SILENCE),
        Err(RecvTimeoutError::Timeout)
    );

    work.write("second/b.md", "b\n");
    assert_eq!(
        messages.recv_timeout(PATIENCE).expect("a message"),
        (2, "null".to_string())
    );
}

#[test]
fn a_watch_that_cannot_start_still_ends_the_previous_one() {
    let work = TempDir::new();
    let (window, messages) = Window::listening(Some(work.mkdir("first")));
    let first_id = window.invoke("add_project", json!({})).unwrap()["lastOpenedId"].clone();
    let gone = work.mkdir("gone");
    let gone_id = window
        ._app
        .state::<App>()
        .add_project(&gone)
        .unwrap()
        .last_opened_id;
    std::fs::remove_dir(&gone).unwrap();
    watch(&window, &first_id, 1);
    drain(&messages);

    let args = json!({"id": gone_id, "onChange": "__CHANNEL__:2"});
    let error = window.invoke("watch_project", args).unwrap_err();
    assert_eq!(error["kind"], "invalid", "{error}");

    work.write("first/a.md", "a\n");
    assert_eq!(
        messages.recv_timeout(SILENCE),
        Err(RecvTimeoutError::Timeout)
    );
}
