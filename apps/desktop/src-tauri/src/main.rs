// Release builds on Windows are GUI-subsystem executables: no console window behind the app.
// Debug builds keep the console so `pnpm dev` shows Rust-side logs.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Linux: `pkexec /usr/bin/chemdraft --chemdraft-install-update …` is the .deb update's
    // administrator side. It must run before any Tauri, GTK or webview code, and never starts the
    // app. Elsewhere this is always `None`.
    if let Some(code) = chemdraft_lib::app_update_root::install_helper_requested() {
        std::process::exit(code);
    }
    chemdraft_lib::run();
}
