//! A running server and a minimal HTTP client, so that tests control every header.
#![allow(dead_code)]

#[path = "../../../core/tests/common/mod.rs"]
mod files;

use std::{
    collections::BTreeMap,
    io::{Read, Write},
    net::{SocketAddr, TcpStream},
    time::Duration,
};

use docsreview_test_server::{start, Config, Server};
use serde_json::{json, Value};

pub use files::TempDir;

pub const TOKEN: &str = "test-token";

pub struct Running {
    server: Server,
    _runtime: tokio::runtime::Runtime,
    pub data: TempDir,
    pub web: TempDir,
    pub work: TempDir,
}

pub struct Response {
    pub status: u16,
    pub headers: BTreeMap<String, String>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.body).into_owned()
    }

    pub fn json(&self) -> Value {
        serde_json::from_slice(&self.body)
            .unwrap_or_else(|_| panic!("not JSON ({}): {}", self.status, self.text()))
    }

    pub fn header(&self, name: &str) -> &str {
        self.headers.get(name).map(String::as_str).unwrap_or("")
    }
}

pub fn runtime() -> tokio::runtime::Runtime {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(2)
        .enable_all()
        .build()
        .unwrap()
}

impl Running {
    pub fn start() -> Self {
        let (data, web, work) = (TempDir::new(), TempDir::new(), TempDir::new());
        web.write("index.html", "<!doctype html><title>DocsReview</title>");
        let runtime = runtime();
        let server = runtime
            .block_on(start(Config {
                data_dir: data.path().to_path_buf(),
                web_dir: web.path().to_path_buf(),
                token: TOKEN.to_string(),
                port: 0,
            }))
            .unwrap();
        Self {
            server,
            _runtime: runtime,
            data,
            web,
            work,
        }
    }

    pub fn addr(&self) -> SocketAddr {
        self.server.local_addr()
    }

    pub fn port(&self) -> u16 {
        self.addr().port()
    }

    /// Sends the request exactly as given: only Content-Length and Connection are added.
    pub fn raw(
        &self,
        method: &str,
        target: &str,
        headers: &[(&str, &str)],
        body: Option<&str>,
    ) -> Response {
        let mut stream = TcpStream::connect(("127.0.0.1", self.port())).unwrap();
        stream
            .set_read_timeout(Some(Duration::from_secs(10)))
            .unwrap();
        let mut request = format!("{method} {target} HTTP/1.1\r\nConnection: close\r\n");
        for (name, value) in headers {
            request.push_str(&format!("{name}: {value}\r\n"));
        }
        let body = body.unwrap_or("");
        request.push_str(&format!("Content-Length: {}\r\n\r\n{body}", body.len()));
        stream.write_all(request.as_bytes()).unwrap();
        let mut received = Vec::new();
        stream.read_to_end(&mut received).unwrap();
        parse(&received)
    }

    pub fn host(&self) -> String {
        format!("127.0.0.1:{}", self.port())
    }

    /// A request with the right Host and token.
    pub fn send(&self, method: &str, target: &str, body: Option<&str>) -> Response {
        let host = self.host();
        let bearer = format!("Bearer {TOKEN}");
        self.raw(
            method,
            target,
            &[
                ("Host", &host),
                ("Authorization", &bearer),
                ("Content-Type", "application/json"),
            ],
            body,
        )
    }

    pub fn get(&self, target: &str) -> Response {
        self.send("GET", target, None)
    }

    /// A browser request: no token.
    pub fn browse(&self, target: &str) -> Response {
        let host = self.host();
        self.raw("GET", target, &[("Host", &host)], None)
    }

    /// Adds a directory inside `work` and returns the id of its project.
    pub fn add_project(&self, relative: &str) -> u64 {
        let dir = self.work.mkdir(relative);
        let response = self.send(
            "POST",
            "/api/projects",
            Some(&json!({"path": dir}).to_string()),
        );
        assert_eq!(response.status, 200, "{}", response.text());
        response.json()["lastOpenedId"].as_u64().unwrap()
    }
}

fn parse(received: &[u8]) -> Response {
    let split = received
        .windows(4)
        .position(|window| window == b"\r\n\r\n")
        .unwrap_or_else(|| panic!("no response: {:?}", String::from_utf8_lossy(received)));
    let head = String::from_utf8_lossy(&received[..split]);
    let mut lines = head.split("\r\n");
    let status = lines
        .next()
        .and_then(|line| line.split(' ').nth(1))
        .and_then(|code| code.parse().ok())
        .expect("a status line");
    let headers = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(name, value)| (name.to_ascii_lowercase(), value.trim().to_string()))
        .collect();
    Response {
        status,
        headers,
        body: received[split + 4..].to_vec(),
    }
}
