//! A running server and a minimal HTTP client, so that tests control every header.
#![allow(dead_code)]

#[path = "../../../core/tests/common/mod.rs"]
mod files;

use std::{
    collections::BTreeMap,
    io::{ErrorKind, Read, Write},
    net::{SocketAddr, TcpStream},
    time::{Duration, Instant},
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

    /// Sends a request with the right Host and token and leaves the response
    /// open, to be read piece by piece.
    pub fn stream(&self, target: &str) -> Stream {
        let mut socket = TcpStream::connect(("127.0.0.1", self.port())).unwrap();
        let request = format!(
            "GET {target} HTTP/1.1\r\nHost: {}\r\nAuthorization: Bearer {TOKEN}\r\n\r\n",
            self.host()
        );
        socket.write_all(request.as_bytes()).unwrap();
        let mut stream = Stream {
            socket,
            received: Vec::new(),
            status: 0,
            headers: BTreeMap::new(),
        };
        let deadline = Instant::now() + Duration::from_secs(10);
        while !stream.received.windows(4).any(|w| w == b"\r\n\r\n") {
            assert!(stream.receive(deadline), "no response head in time");
        }
        let head = parse(&stream.received);
        stream.status = head.status;
        stream.headers = head.headers;
        stream.received = head.body;
        stream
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

/// A response whose body arrives over time, in chunked encoding.
pub struct Stream {
    socket: TcpStream,
    /// Received and not yet handed out.
    received: Vec<u8>,
    pub status: u16,
    pub headers: BTreeMap<String, String>,
}

impl Stream {
    /// The next chunk of the body, or `None` if none arrives within `patience`.
    pub fn next_piece(&mut self, patience: Duration) -> Option<Vec<u8>> {
        assert_eq!(
            self.headers.get("transfer-encoding").map(String::as_str),
            Some("chunked"),
            "an open response"
        );
        let deadline = Instant::now() + patience;
        loop {
            if let Some(piece) = self.take_chunk() {
                return Some(piece);
            }
            if !self.receive(deadline) {
                return None;
            }
        }
    }

    fn take_chunk(&mut self) -> Option<Vec<u8>> {
        let line = self.received.windows(2).position(|w| w == b"\r\n")?;
        let size = std::str::from_utf8(&self.received[..line]).expect("a chunk size");
        let size = usize::from_str_radix(size, 16).expect("a chunk size");
        assert!(size > 0, "the response has ended");
        let (start, end) = (line + 2, line + 2 + size);
        if self.received.len() < end + 2 {
            return None;
        }
        let piece = self.received[start..end].to_vec();
        self.received.drain(..end + 2);
        Some(piece)
    }

    /// Reads what has arrived. False when nothing does before the deadline.
    fn receive(&mut self, deadline: Instant) -> bool {
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return false;
        }
        self.socket.set_read_timeout(Some(left)).unwrap();
        let mut buffer = [0; 4096];
        match self.socket.read(&mut buffer) {
            Ok(0) => panic!("the server closed the response"),
            Ok(count) => {
                self.received.extend_from_slice(&buffer[..count]);
                true
            }
            Err(error) if matches!(error.kind(), ErrorKind::WouldBlock | ErrorKind::TimedOut) => {
                false
            }
            Err(error) => panic!("cannot read the response: {error}"),
        }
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
