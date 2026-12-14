//! Native app handoff: menu arming, consent, companion launch, and pipelines.
//! Native menu arming starts with a menu event observed by Rust; the document relay
//! receives the nonce for that click.
//! Write scopes protect the consent file, and catalog commits share the launch gate.

mod arming;
mod catalog;
mod command_line;
mod companion_path;
mod consent;
mod dialogs;
pub(crate) mod endpoint;
mod identity;
mod picker;
mod retry;
mod runner;
mod setup;
mod temp_files;
mod wire;
mod workspace;

#[cfg(target_os = "macos")]
#[path = "dialogs/foreground_macos.rs"]
mod dialog_foreground;
#[cfg(windows)]
#[path = "dialogs/foreground_windows.rs"]
mod dialog_foreground;

#[cfg(test)]
mod tests;
#[cfg(windows)]
mod windows_process;
#[cfg(test)]
mod wire_tests;

pub(crate) use arming::MenuInvocation;
pub(crate) use catalog::{installed_package_matches, ordered_filesystem, while_installs_hold};
pub(crate) use dialogs::{Action as DialogAction, KIND as DIALOG_KIND};
pub(crate) use endpoint::{arm_native_menu, cleanup, register_shared_tool_dispatch, State};

pub(crate) fn registration_policy(identifier: &str) -> tauri::plugin::TauriPlugin<tauri::Wry> {
    let allow_sideload = catalog::is_development_build(identifier);
    // The synchronous renderer registration gate mirrors native policy. Native calls still read
    // build identity and installed provenance directly.
    tauri::plugin::Builder::new("app-handoff-registration")
        .js_init_script(format!(
            "Object.defineProperty(window, '__CHEMDRAFT_HANDOFF_SIDELOAD_ALLOWED__', {{ value: {allow_sideload} }});"
        ))
        .build()
}

fn plugin_id_valid(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && !id.starts_with('.')
        && !id.ends_with('.')
        && !id.contains("..")
        && !temp_files::reserved_name(id)
        && id
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'.' | b'_' | b'-'))
}
