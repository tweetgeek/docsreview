//! The HTTP shell of DocsReview, for browser tests and QA only. The application
//! does not depend on it.

mod api;
mod security;
mod static_files;

use std::{
    io,
    net::{Ipv4Addr, SocketAddr},
    path::PathBuf,
};

use docsreview_core::App;
use tokio::{net::TcpListener, task::JoinHandle};

pub struct Config {
    pub data_dir: PathBuf,
    pub web_dir: PathBuf,
    pub token: String,
    /// 0 takes a free port.
    pub port: u16,
}

pub struct Server {
    addr: SocketAddr,
    serving: JoinHandle<io::Result<()>>,
}

impl Server {
    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    /// Serves until the process ends.
    pub async fn wait(self) -> io::Result<()> {
        self.serving.await.map_err(io::Error::other)?
    }
}

/// Listens and serves in the background of the current Tokio runtime.
pub async fn start(config: Config) -> io::Result<Server> {
    if config.token.is_empty() {
        return Err(io::Error::other("DOCSREVIEW_TOKEN is missing or empty"));
    }
    let ui = static_files::Ui::new(config.web_dir)?;
    let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, config.port)).await?;
    let addr = listener.local_addr()?;
    let router = api::router(api::Shared {
        app: App::new(config.data_dir),
        token: config.token,
        port: addr.port(),
        ui,
    });
    let serving = tokio::spawn(async move { axum::serve(listener, router).await });
    Ok(Server { addr, serving })
}
