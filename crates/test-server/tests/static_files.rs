mod common;

use std::collections::BTreeMap;

use common::Running;
use serde_json::Value;

#[test]
fn serves_ui_files_with_content_types_and_falls_back_to_the_start_page() {
    let server = Running::start();
    server.web.write("assets/app.js", "console.log(1)");
    server.web.write("assets/app.css", "body{}");

    for target in [
        "/",
        "/?token=test-token",
        "/no/such/page",
        "/assets/gone.js",
    ] {
        let response = server.browse(target);

        assert_eq!(response.status, 200, "{target}");
        assert_eq!(response.header("content-type"), "text/html; charset=utf-8");
        assert!(response.text().contains("<title>DocsReview</title>"));
    }
    let script = server.browse("/assets/app.js");
    assert_eq!(
        script.header("content-type"),
        "text/javascript; charset=utf-8"
    );
    assert_eq!(script.text(), "console.log(1)");
    let style = server.browse("/assets/app.css");
    assert_eq!(style.header("content-type"), "text/css; charset=utf-8");
}

#[test]
fn stays_inside_the_ui_directory() {
    let server = Running::start();
    // A sibling of the UI directory, reachable with one step up.
    let secret = server.web.path().with_extension("secret.txt");
    std::fs::write(&secret, "top secret").unwrap();
    let name = secret.file_name().unwrap().to_str().unwrap().to_string();
    let absolute = secret.to_str().unwrap().replace('/', "%2F");

    for target in [
        format!("/..%2F{name}"),
        format!("/../{name}"),
        format!("/%2e%2e/{name}"),
        format!("/assets/..%2F..%2F{name}"),
        format!("/{absolute}"),
    ] {
        let response = server.browse(&target);

        assert!(!response.text().contains("top secret"), "{target}");
        assert!(response.status < 500, "{target}");
    }
    std::fs::remove_file(secret).unwrap();
}

fn directives(policy: &str) -> BTreeMap<String, Vec<String>> {
    policy
        .split(';')
        .filter_map(|directive| {
            let mut words = directive.split_whitespace().map(str::to_string);
            let name = words.next()?;
            Some((name, words.collect()))
        })
        .collect()
}

#[test]
fn policy_equals_the_application_policy_except_connections() {
    let config: Value =
        serde_json::from_str(include_str!("../../../src-tauri/tauri.conf.json")).unwrap();
    let server = Running::start();

    let response = server.browse("/");

    let served = directives(response.header("content-security-policy"));
    let mut expected = directives(
        config["app"]["security"]["csp"]
            .as_str()
            .expect("the application has a content security policy"),
    );
    expected.insert("connect-src".to_string(), vec!["'self'".to_string()]);
    assert_eq!(served, expected);
}
