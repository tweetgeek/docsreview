mod common;

use std::{
    future::Future,
    io::Read,
    net::{IpAddr, Ipv4Addr, SocketAddr, TcpListener, TcpStream, UdpSocket},
    pin::pin,
    process::{Command, Stdio},
    sync::mpsc,
    task::{Context, Waker},
    thread,
    time::Duration,
};

use common::{runtime, Running, TempDir, TOKEN};
use docsreview_test_server::{start, Config};
use serde_json::json;

fn with_host(server: &Running, host: Option<&str>) -> common::Response {
    let bearer = format!("Bearer {TOKEN}");
    let mut headers = vec![("Authorization", bearer.as_str())];
    if let Some(host) = host {
        headers.push(("Host", host));
    }
    server.raw("GET", "/api/projects", &headers, None)
}

#[test]
fn answers_local_host_names() {
    let server = Running::start();
    server.add_project("handbook");

    for name in ["127.0.0.1", "localhost"] {
        let response = with_host(&server, Some(&format!("{name}:{}", server.port())));

        assert_eq!(response.status, 200, "{name}");
        assert_eq!(response.json()["projects"][0]["name"], "handbook");
    }
}

#[test]
fn refuses_foreign_missing_and_wrong_port_hosts() {
    let server = Running::start();
    server.add_project("handbook");
    let port = server.port();
    let other = port.wrapping_add(1);

    for host in [
        Some(format!("evil.example:{port}")),
        Some(format!("127.0.0.1.evil.example:{port}")),
        Some(format!("127.0.0.1:{other}")),
        Some(format!("localhost:{other}")),
        Some("127.0.0.1".to_string()),
        Some(format!("evil.example@127.0.0.1:{port}")),
        None,
    ] {
        let response = with_host(&server, host.as_deref());

        assert_eq!(response.status, 403, "{host:?}");
        assert!(!response.text().contains("handbook"), "{host:?}");
    }
}

#[test]
fn listens_only_on_loopback() {
    let server = Running::start();

    assert_eq!(server.addr().ip(), IpAddr::V4(Ipv4Addr::LOCALHOST));
    assert!(TcpStream::connect(server.addr()).is_ok());
    if let Some(ip) = outward_address() {
        let other = SocketAddr::new(ip, server.port());
        let connected = TcpStream::connect_timeout(&other, Duration::from_secs(2));
        assert!(connected.is_err(), "{other} accepts connections");
    }
}

/// The address of this machine towards other hosts, if it has a network. Choosing
/// a route for a datagram socket sends nothing.
fn outward_address() -> Option<IpAddr> {
    let socket = UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("192.0.2.1:9").ok()?;
    let ip = socket.local_addr().ok()?.ip();
    (!ip.is_loopback() && !ip.is_unspecified()).then_some(ip)
}

#[test]
fn refuses_missing_wrong_and_partial_tokens() {
    let server = Running::start();
    server.add_project("handbook");
    let host = server.host();
    let partial = format!("Bearer {}", &TOKEN[..TOKEN.len() - 1]);
    let longer = format!("Bearer {TOKEN}x");
    let basic = format!("Basic {TOKEN}");

    for authorization in [
        None,
        Some("Bearer wrong-token"),
        Some("Bearer "),
        Some(partial.as_str()),
        Some(longer.as_str()),
        Some(basic.as_str()),
        Some(TOKEN),
    ] {
        let mut headers = vec![("Host", host.as_str())];
        if let Some(value) = authorization {
            headers.push(("Authorization", value));
        }
        let response = server.raw("GET", "/api/projects", &headers, None);

        assert_eq!(response.status, 401, "{authorization:?}");
        assert!(!response.text().contains("handbook"), "{authorization:?}");
    }
}

#[test]
fn refuses_a_wrong_token_of_the_right_length() {
    let server = Running::start();
    server.add_project("handbook");
    let host = server.host();
    let wrong = format!("Bearer {}x", &TOKEN[..TOKEN.len() - 1]);

    let response = server.raw(
        "GET",
        "/api/projects",
        &[("Host", &host), ("Authorization", &wrong)],
        None,
    );

    assert_eq!(response.status, 401);
    assert!(!response.text().contains("handbook"));
}

/// Right length and right characters: a comparison that lets two equal
/// differences cancel each other would accept it.
#[test]
fn refuses_a_token_with_two_characters_swapped() {
    let server = Running::start();
    server.add_project("handbook");
    let host = server.host();
    let mut characters: Vec<char> = TOKEN.chars().collect();
    characters.swap(0, 1);
    let swapped: String = characters.into_iter().collect();
    assert_ne!(swapped, TOKEN);
    let authorization = format!("Bearer {swapped}");

    let response = server.raw(
        "GET",
        "/api/projects",
        &[("Host", &host), ("Authorization", &authorization)],
        None,
    );

    assert_eq!(response.status, 401);
    assert!(!response.text().contains("handbook"));
}

#[test]
fn refuses_a_token_in_the_address() {
    let server = Running::start();
    server.add_project("handbook");

    let response = server.browse(&format!("/api/projects?token={TOKEN}"));

    assert_eq!(response.status, 401);
    assert!(!response.text().contains("handbook"));
}

#[test]
fn unknown_api_address_without_a_token_is_401() {
    let server = Running::start();

    for target in ["/api/nope", "/api/", "/api/projects/1/nope"] {
        assert_eq!(server.browse(target).status, 401, "{target}");
    }
}

#[test]
fn every_operation_checks_the_token_and_the_host() {
    let server = Running::start();
    server
        .work
        .write("handbook/confidential.md", "classified\n");
    let first = server.add_project("handbook");
    // The second one is active, so that opening the first would change the list.
    server.add_project("notes");
    let before = server.get("/api/projects").json();
    let added = json!({"path": server.work.mkdir("intruder")}).to_string();
    let project = format!("/api/projects/{first}");
    let operations = [
        ("GET", "/api/projects".to_string(), None),
        ("POST", "/api/projects".to_string(), Some(added.as_str())),
        ("POST", format!("{project}/open"), None),
        ("PATCH", project.clone(), Some(r#"{"showIgnored": true}"#)),
        ("GET", format!("{project}/files"), None),
        ("GET", format!("{project}/file?path=confidential.md"), None),
        ("GET", format!("{project}/changes"), None),
    ];
    let host = server.host();
    let foreign = format!("evil.example:{}", server.port());
    let right = format!("Bearer {TOKEN}");

    for (method, target, body) in &operations {
        let joint = if target.contains('?') { '&' } else { '?' };
        let in_query = format!("{target}{joint}token={TOKEN}");
        for (case, host, authorization, target, status) in [
            ("no token", &host, None, target, 401),
            ("wrong token", &host, Some("Bearer wrong"), target, 401),
            ("token in the address", &host, None, &in_query, 401),
            ("foreign host", &foreign, Some(right.as_str()), target, 403),
        ] {
            let mut headers = vec![
                ("Host", host.as_str()),
                ("Content-Type", "application/json"),
            ];
            if let Some(value) = authorization {
                headers.push(("Authorization", value));
            }

            let response = server.raw(method, target, &headers, *body);

            let at = format!("{method} {target}: {case}");
            assert_eq!(response.status, status, "{at}");
            for secret in ["handbook", "notes", "confidential", "classified"] {
                assert!(!response.text().contains(secret), "{at}: {secret}");
            }
            assert_eq!(server.get("/api/projects").json(), before, "{at}");
        }
    }
}

#[test]
fn waiting_for_the_server_lasts_as_long_as_it_serves() {
    let (data, web) = (TempDir::new(), TempDir::new());
    let runtime = runtime();
    let server = runtime
        .block_on(start(Config {
            data_dir: data.path().to_path_buf(),
            web_dir: web.path().to_path_buf(),
            token: TOKEN.to_string(),
            port: 0,
        }))
        .unwrap();
    let mut waiting = pin!(server.wait());

    // One look at the future is enough and needs no clock.
    let state = waiting
        .as_mut()
        .poll(&mut Context::from_waker(Waker::noop()));

    assert!(state.is_pending());
}

/// Runs the server binary with the given token and returns whether it failed and what it said.
fn run_binary(token: Option<&str>) -> (bool, String, u16) {
    let (data, web) = (TempDir::new(), TempDir::new());
    let port = TcpListener::bind("127.0.0.1:0")
        .unwrap()
        .local_addr()
        .unwrap()
        .port();
    let mut command = Command::new(env!("CARGO_BIN_EXE_docsreview-test-server"));
    command
        .arg("--web-dir")
        .arg(web.path())
        .args(["--port", &port.to_string()])
        .env("DOCSREVIEW_DATA_DIR", data.path())
        .env_remove("DOCSREVIEW_TOKEN")
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    if let Some(token) = token {
        command.env("DOCSREVIEW_TOKEN", token);
    }
    let mut child = command.spawn().unwrap();
    let mut stderr = child.stderr.take().unwrap();
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut said = String::new();
        let _ = stderr.read_to_string(&mut said);
        let _ = sender.send(said);
    });
    let said = receiver.recv_timeout(Duration::from_secs(10));
    if said.is_err() {
        child.kill().unwrap();
    }
    let status = child.wait().unwrap();
    (
        !status.success(),
        said.expect("the server exits instead of serving"),
        port,
    )
}

#[test]
fn does_not_start_without_a_token() {
    for token in [None, Some("")] {
        let (failed, said, port) = run_binary(token);

        assert!(failed, "{token:?}");
        assert!(said.contains("DOCSREVIEW_TOKEN"), "{token:?}: {said}");
        assert!(TcpStream::connect(("127.0.0.1", port)).is_err());
    }

    let (data, web) = (TempDir::new(), TempDir::new());
    let started = runtime().block_on(start(Config {
        data_dir: data.path().to_path_buf(),
        web_dir: web.path().to_path_buf(),
        token: String::new(),
        port: 0,
    }));
    assert!(started.is_err());
}
