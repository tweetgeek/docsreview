/// The commands of the application. Each gets an `allow-` permission, which
/// `capabilities/` grants to the window.
const COMMANDS: &[&str] = &[
    "list_projects",
    "add_project",
    "open_project",
    "set_show_ignored",
    "list_files",
    "read_file",
    "watch_project",
];

fn main() {
    // Tauri refuses to compile without the directory of the UI.
    std::fs::create_dir_all("../dist/web").expect("cannot create dist/web");
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("cannot build the application");
}
