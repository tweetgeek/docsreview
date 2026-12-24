//! The UI built for the test mode, under the content policy of the application.

use std::{
    fs, io,
    path::{Component, Path, PathBuf},
};

use axum::{
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use serde_json::Value;

pub(crate) struct Ui {
    dir: PathBuf,
    policy: String,
}

impl Ui {
    pub fn new(dir: PathBuf) -> io::Result<Self> {
        Ok(Self {
            dir,
            policy: policy()?,
        })
    }

    /// The file of the address, or the start page when there is none.
    pub fn serve(&self, address: &str) -> Response {
        let requested = Path::new(address.trim_start_matches('/'));
        // Only plain names, so that no address leaves the directory of the UI.
        let plain = requested
            .components()
            .all(|part| matches!(part, Component::Normal(_)));
        let file = plain.then(|| self.dir.join(requested));
        let index = self.dir.join("index.html");
        let found = file
            .and_then(|file| Some((fs::read(&file).ok()?, content_type(&file))))
            .or_else(|| Some((fs::read(&index).ok()?, content_type(&index))));
        let Some((content, content_type)) = found else {
            return StatusCode::NOT_FOUND.into_response();
        };
        (
            [
                (header::CONTENT_TYPE, content_type),
                (header::CONTENT_SECURITY_POLICY, self.policy.as_str()),
                (header::CACHE_CONTROL, "no-cache"),
            ],
            content,
        )
            .into_response()
    }
}

fn content_type(file: &Path) -> &'static str {
    match file.extension().and_then(|extension| extension.to_str()) {
        Some("html") => "text/html; charset=utf-8",
        Some("js") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        _ => "application/octet-stream",
    }
}

/// The policy of the application, with connections limited to this server.
fn policy() -> io::Result<String> {
    let config: Value = serde_json::from_str(include_str!("../../../src-tauri/tauri.conf.json"))?;
    let policy = config["app"]["security"]["csp"]
        .as_str()
        .ok_or_else(|| io::Error::other("tauri.conf.json has no content security policy"))?;
    let directives: Vec<&str> = policy
        .split(';')
        .map(str::trim)
        .filter(|directive| !directive.is_empty())
        .map(
            |directive| match directive.split_whitespace().next() == Some("connect-src") {
                true => "connect-src 'self'",
                false => directive,
            },
        )
        .collect();
    Ok(directives.join("; "))
}
