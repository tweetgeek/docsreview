use std::{net::SocketAddr, path::PathBuf};

pub struct Config {
    pub data_dir: PathBuf,
    pub web_dir: PathBuf,
    pub token: String,
    /// 0 takes a free port.
    pub port: u16,
}

pub struct Server {
    addr: SocketAddr,
}

impl Server {
    pub fn local_addr(&self) -> SocketAddr {
        self.addr
    }

    /// Serves until the process ends.
    pub async fn wait(self) -> std::io::Result<()> {
        todo!()
    }
}

/// Listens and serves in the background of the current Tokio runtime.
pub async fn start(_config: Config) -> std::io::Result<Server> {
    todo!()
}
