//! The routes. They translate calls and errors of the core and contain no rules.

use std::{
    collections::HashMap,
    convert::Infallible,
    path::PathBuf,
    pin::Pin,
    sync::Arc,
    task::{Context, Poll},
};

use axum::{
    body::{Body, Bytes},
    extract::{Path as Segment, Query, Request, State},
    http::{header, HeaderName, HeaderValue, StatusCode, Uri},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, patch, post},
    Json, Router,
};
use docsreview_core::{App, Error, ErrorKind, Watch};
use futures_core::Stream;
use serde::Serialize;
use serde_json::{json, Value};
use tokio::sync::mpsc::{unbounded_channel, UnboundedReceiver};

use crate::{security, static_files::Ui};

pub(crate) struct Shared {
    pub app: App,
    pub token: String,
    pub port: u16,
    pub ui: Ui,
}

pub(crate) fn router(shared: Shared) -> Router {
    let shared = Arc::new(shared);
    Router::new()
        .route("/api/projects", get(list_projects).post(add_project))
        .route("/api/projects/{id}", patch(set_show_ignored))
        .route("/api/projects/{id}/open", post(open_project))
        .route("/api/projects/{id}/files", get(list_files))
        .route("/api/projects/{id}/file", get(read_file))
        .route("/api/projects/{id}/changes", get(changes))
        .method_not_allowed_fallback(|| async { not_found() })
        .fallback(fallback)
        // Around everything, so that nothing is routed before the checks.
        .layer(middleware::from_fn_with_state(shared.clone(), guard))
        .with_state(shared)
}

fn is_api(path: &str) -> bool {
    path == "/api" || path.starts_with("/api/")
}

async fn guard(State(shared): State<Arc<Shared>>, request: Request, next: Next) -> Response {
    if is_api(request.uri().path()) {
        let header = |name: HeaderName| request.headers().get(name).map(HeaderValue::as_bytes);
        if !security::host_allowed(header(header::HOST), shared.port) {
            return message(StatusCode::FORBIDDEN, "Host not allowed");
        }
        if !security::authorized(header(header::AUTHORIZATION), &shared.token) {
            return message(StatusCode::UNAUTHORIZED, "Unauthorized");
        }
    }
    next.run(request).await
}

async fn list_projects(State(shared): State<Arc<Shared>>) -> Response {
    answer(shared.app.list_projects())
}

/// Stands in for the directory picker of the application.
async fn add_project(State(shared): State<Arc<Shared>>, body: Bytes) -> Response {
    let dir = field(&body, "path", |value| value.as_str().map(PathBuf::from));
    answer(dir.and_then(|dir| shared.app.add_project(&dir)))
}

async fn open_project(State(shared): State<Arc<Shared>>, Segment(id): Segment<String>) -> Response {
    answer(project_id(&id).and_then(|id| shared.app.open_project(id)))
}

async fn set_show_ignored(
    State(shared): State<Arc<Shared>>,
    Segment(id): Segment<String>,
    body: Bytes,
) -> Response {
    let value = field(&body, "showIgnored", Value::as_bool);
    answer(value.and_then(|value| shared.app.set_show_ignored(project_id(&id)?, value)))
}

async fn list_files(State(shared): State<Arc<Shared>>, Segment(id): Segment<String>) -> Response {
    answer(project_id(&id).and_then(|id| shared.app.list_files(id)))
}

async fn read_file(
    State(shared): State<Arc<Shared>>,
    Segment(id): Segment<String>,
    Query(query): Query<HashMap<String, String>>,
) -> Response {
    // Without a path it is the core that refuses the empty one.
    let path = query.get("path").map_or("", String::as_str);
    answer(project_id(&id).and_then(|id| shared.app.read_file(id, path)))
}

/// A response that stays open and gets a line feed after each group of changes.
/// The watch runs by the time the headers are sent.
async fn changes(State(shared): State<Arc<Shared>>, Segment(id): Segment<String>) -> Response {
    let (signal, signals) = unbounded_channel();
    let watch = project_id(&id).and_then(|id| {
        shared.app.watch(id, move || {
            // The response is being dropped, and the watch with it.
            let _ = signal.send(());
        })
    });
    match watch {
        Ok(watch) => Body::from_stream(Changes {
            signals,
            _watch: watch,
        })
        .into_response(),
        Err(error) => refusal(error),
    }
}

/// The body of that response. Dropping it, when the client disconnects, ends the
/// watch.
struct Changes {
    signals: UnboundedReceiver<()>,
    _watch: Watch,
}

impl Stream for Changes {
    type Item = Result<&'static str, Infallible>;

    fn poll_next(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<Option<Self::Item>> {
        self.signals
            .poll_recv(context)
            .map(|signal| signal.map(|()| Ok("\n")))
    }
}

/// A field of the JSON object in a body, read as the type it has to have.
fn field<T>(body: &[u8], name: &str, read: impl FnOnce(&Value) -> Option<T>) -> Result<T, Error> {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|value| read(value.get(name)?))
        .ok_or_else(|| Error::new(ErrorKind::Invalid, "Invalid request data"))
}

/// The id in an address. Anything but a number names no project.
fn project_id(segment: &str) -> Result<u64, Error> {
    segment
        .parse()
        .map_err(|_| Error::new(ErrorKind::NotFound, "The project does not exist."))
}

async fn fallback(State(shared): State<Arc<Shared>>, uri: Uri) -> Response {
    if is_api(uri.path()) {
        not_found()
    } else {
        shared.ui.serve(uri.path())
    }
}

fn not_found() -> Response {
    message(StatusCode::NOT_FOUND, "Not found")
}

fn message(status: StatusCode, text: &str) -> Response {
    (status, Json(json!({ "error": text }))).into_response()
}

fn answer<T: Serialize>(result: Result<T, Error>) -> Response {
    match result {
        Ok(value) => Json(value).into_response(),
        Err(error) => refusal(error),
    }
}

fn refusal(error: Error) -> Response {
    let error = error.into_public();
    let status = match error.kind {
        ErrorKind::Invalid => StatusCode::BAD_REQUEST,
        ErrorKind::Forbidden => StatusCode::FORBIDDEN,
        ErrorKind::NotFound => StatusCode::NOT_FOUND,
        ErrorKind::Internal => StatusCode::INTERNAL_SERVER_ERROR,
    };
    message(status, &error.message)
}
