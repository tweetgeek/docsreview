use std::{env, path::PathBuf, process::ExitCode};

use docsreview_test_server::{start, Config};

const USAGE: &str = "usage: docsreview-test-server --web-dir <dir> [--port <number>]";

#[tokio::main]
async fn main() -> ExitCode {
    match run().await {
        Ok(()) => ExitCode::SUCCESS,
        Err(message) => {
            eprintln!("{message}");
            ExitCode::FAILURE
        }
    }
}

async fn run() -> Result<(), String> {
    let mut web_dir = None;
    let mut port = 0;
    let mut args = env::args().skip(1);
    while let Some(flag) = args.next() {
        let value = args.next().ok_or(USAGE)?;
        match flag.as_str() {
            "--web-dir" => web_dir = Some(PathBuf::from(value)),
            "--port" => port = value.parse().map_err(|_| USAGE)?,
            _ => return Err(USAGE.to_string()),
        }
    }
    let server = start(Config {
        data_dir: env::var_os("DOCSREVIEW_DATA_DIR")
            .ok_or("DOCSREVIEW_DATA_DIR is missing")?
            .into(),
        web_dir: web_dir.ok_or(USAGE)?,
        token: env::var("DOCSREVIEW_TOKEN").unwrap_or_default(),
        port,
    })
    .await
    .map_err(|error| error.to_string())?;
    println!("Test server at http://{}/", server.local_addr());
    server.wait().await.map_err(|error| error.to_string())
}
