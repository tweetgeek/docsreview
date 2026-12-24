//! The routes. They translate calls and errors of the core and contain no rules.

use std::{
    path::{Path, PathBuf},
    sync::Arc,
};

use axum::{
    body::Bytes,
    extract::{Request, State},
    http::{header, HeaderName, HeaderValue, StatusCode, Uri},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::get,
    Json, Router,
};
use docsreview_core::{App, Error, ErrorKind};
use serde::Serialize;
use serde_json::{json, Value};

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
    answer(directory(&body).and_then(|dir| shared.app.add_project(&dir)))
}

fn directory(body: &[u8]) -> Result<PathBuf, Error> {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|value| value.get("path")?.as_str().map(|p| Path::new(p).into()))
        .ok_or_else(|| Error::new(ErrorKind::Invalid, "Invalid request data"))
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
        Err(error) => {
            let error = error.into_public();
            let status = match error.kind {
                ErrorKind::Invalid => StatusCode::BAD_REQUEST,
                ErrorKind::Forbidden => StatusCode::FORBIDDEN,
                ErrorKind::NotFound => StatusCode::NOT_FOUND,
                ErrorKind::Internal => StatusCode::INTERNAL_SERVER_ERROR,
            };
            message(status, &error.message)
        }
    }
}
