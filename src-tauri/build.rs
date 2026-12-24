fn main() {
    // Tauri refuses to compile without the directory of the UI.
    std::fs::create_dir_all("../dist/web").expect("cannot create dist/web");
    tauri_build::build()
}
