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
pub(crate) use dialogs::{Action as DialogAction, KIND as DIALOG_KIND};
pub(crate) use endpoint::{arm_native_menu, cleanup, register_shared_tool_dispatch, State};

/// The filesystem plugin, with each catalog commit (a rename) ordered against launches
/// (`catalog::ordered_filesystem`) and against a click's consent store write
/// (`arming::commit_after_saves`).
pub(crate) fn ordered_filesystem<R: tauri::Runtime>() -> impl tauri::plugin::Plugin<R> {
    SavesOrdered(catalog::ordered_filesystem())
}

struct SavesOrdered<P>(P);

/// The filesystem command a catalog commit is: `installedPluginStore.ts` commits by renaming its
/// temporary catalog.
const CATALOG_COMMIT: &str = "rename";

impl<P> SavesOrdered<P> {
    /// Runs `call`, a command of the wrapped plugin (`commit`: a catalog commit), as
    /// `extend_api` does: a commit once no click's consent store write is in progress
    /// (`arming::commit_after_saves`), anything else at once. A write holds the save gate only for
    /// its last checks and the write, never for slow work, so a commit on the main thread waits for
    /// no codesign or app read.
    fn run<T>(&mut self, commit: bool, call: impl FnOnce(&mut P) -> T) -> T {
        if commit {
            arming::commit_after_saves(|| call(&mut self.0))
        } else {
            call(&mut self.0)
        }
    }
}

impl<R: tauri::Runtime, P: tauri::plugin::Plugin<R>> tauri::plugin::Plugin<R> for SavesOrdered<P> {
    fn name(&self) -> &'static str {
        self.0.name()
    }

    fn initialize(
        &mut self,
        app: &tauri::AppHandle<R>,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.0.initialize(app, config)
    }

    fn on_event(&mut self, app: &tauri::AppHandle<R>, event: &tauri::RunEvent) {
        self.0.on_event(app, event)
    }

    fn extend_api(&mut self, invoke: tauri::ipc::Invoke<R>) -> bool {
        let commit = invoke.message.command() == CATALOG_COMMIT;
        self.run(commit, |plugin| plugin.extend_api(invoke))
    }
}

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
