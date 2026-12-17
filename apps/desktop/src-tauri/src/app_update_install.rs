//! Windows app updates: keep ChemDraft whole until the installer has actually started.
//!
//! The cause this module exists for (tauri-plugin-updater 2.12.0, tauri 2.11.2): the plugin's
//! `check` command builds every `Update` through `UpdaterExt::updater_builder`, which always installs
//! an `on_before_exit` hook that calls `AppHandle::cleanup_before_exit`. On Windows,
//! `Update::install` runs that hook *before* `ShellExecuteW` launches the installer. The cleanup
//! clears the app's, every window's and every webview's resource table and hides every window
//! (`window.hide()` under `cfg(windows)`), on the assumption that `std::process::exit(0)` follows.
//! When `ShellExecuteW` fails instead (the all-users installer's UAC prompt cancelled is
//! `ERROR_CANCELLED`, os error 1223), `install` returns the error to the webview, but the document
//! window is already hidden and the native update handle already dropped: ChemDraft keeps running
//! with no window at all. The plugin's `Builder` offers no way to replace that hook.
//!
//! The fix: register the plugin behind [`CommandOverride`], which keeps its name (`updater`, so the
//! `updater:default` grant in `capabilities/app-updates.json` and the JS `@tauri-apps/plugin-updater`
//! calls are unchanged) and delegates everything to it except `check`. Our `check` is the plugin's
//! own, line for line, with the hook replaced by [`before_installer_launch`], which does nothing
//! irreversible. The `Update` it returns lives in the same webview resource table, so the plugin's
//! `download`, `install` and `close` find it as before. On success `install` still ends the process
//! with `exit(0)` right after `ShellExecuteW`; the skipped cleanup had nothing that must happen before
//! then (ChemDraft has no tray icon, the `tray-icon` feature is off, and the OS reclaims the dropped
//! resources). On failure the window is still there, the error reaches the webview, and the handle
//! can be closed so the next check offers the update again. See docs/releasing/windows-updates.md.

use serde::Serialize;
use tauri::{
    ipc::Invoke, plugin::Plugin, webview::PageLoadPayload, AppHandle, RunEvent, Runtime, Url,
    Webview, Window,
};

/// The plugin command this module answers itself; every other one goes to the plugin unchanged.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) const OVERRIDDEN_COMMAND: &str = "check";

/// Who answers an IPC command addressed to the wrapped plugin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) enum Route {
    /// The wrapper's own handler.
    Override,
    /// The wrapped plugin's `extend_api`, with the invoke unchanged.
    Plugin,
}

/// The routing decision [`CommandOverride::extend_api`] acts on: only the exact overridden command
/// name goes to the override.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn route(command: &str, overridden: &str) -> Route {
    if command == overridden {
        Route::Override
    } else {
        Route::Plugin
    }
}

/// A plugin that answers one of its commands itself and hands everything else, setup included, to
/// the plugin it wraps. It keeps the wrapped plugin's name, so Tauri's ACL (resolved by plugin name
/// and command before `extend_api` runs) and the plugin's config section apply unchanged.
///
/// Generic over the wrapped plugin and the handler rather than boxing them as trait objects: a
/// `Box<dyn Plugin<R>>` or `Box<dyn Fn(Invoke<R>)>` emits a vtable, and a vtable compiles every
/// hook for the runtime (window, webview and app-handle drop glue, which reaches muda's menu code
/// and `TaskDialogIndirect`). With static dispatch only the hooks actually called are compiled, so
/// the unit tests below can exercise the wrapper without bringing a window runtime into the Windows
/// lib test executable, which has no common-controls v6 manifest (see perf_log.rs, `ClockRequest`).
#[cfg_attr(not(windows), allow(dead_code))] // only the Windows updater is wrapped
pub(crate) struct CommandOverride<P, H> {
    inner: P,
    command: &'static str,
    handler: H,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl<P, H> CommandOverride<P, H> {
    // The bounds are the `Plugin` impl's, stated here too so a closure handler (`generate_handler!`)
    // gets its `Invoke<R>` argument type inferred.
    pub(crate) fn new<R>(inner: P, command: &'static str, handler: H) -> Self
    where
        R: Runtime,
        P: Plugin<R>,
        H: Fn(Invoke<R>) -> bool + Send,
    {
        Self {
            inner,
            command,
            handler,
        }
    }
}

impl<R, P, H> Plugin<R> for CommandOverride<P, H>
where
    R: Runtime,
    P: Plugin<R>,
    H: Fn(Invoke<R>) -> bool + Send,
{
    fn name(&self) -> &'static str {
        self.inner.name()
    }

    fn initialize(
        &mut self,
        app: &AppHandle<R>,
        config: serde_json::Value,
    ) -> Result<(), Box<dyn std::error::Error>> {
        self.inner.initialize(app, config)
    }

    // `initialization_script_2` is left at its default (this script, main frame only): its return
    // type is not re-exported by tauri. The updater plugin has no initialization script at all.
    fn initialization_script(&self) -> Option<String> {
        self.inner.initialization_script()
    }

    fn window_created(&mut self, window: Window<R>) {
        self.inner.window_created(window)
    }

    fn webview_created(&mut self, webview: Webview<R>) {
        self.inner.webview_created(webview)
    }

    fn on_navigation(&mut self, webview: &Webview<R>, url: &Url) -> bool {
        self.inner.on_navigation(webview, url)
    }

    fn on_page_load(&mut self, webview: &Webview<R>, payload: &PageLoadPayload<'_>) {
        self.inner.on_page_load(webview, payload)
    }

    fn on_event(&mut self, app: &AppHandle<R>, event: &RunEvent) {
        self.inner.on_event(app, event)
    }

    fn extend_api(&mut self, invoke: Invoke<R>) -> bool {
        match route(invoke.message.command(), self.command) {
            Route::Override => (self.handler)(invoke),
            Route::Plugin => self.inner.extend_api(invoke),
        }
    }
}

/// What `check` returns to `new Update(metadata)` in `@tauri-apps/plugin-updater`; the same fields
/// and casing as the plugin's own (crate-private) `Metadata`.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) struct UpdateMetadata {
    pub(crate) rid: tauri::ResourceId,
    pub(crate) current_version: String,
    pub(crate) version: String,
    pub(crate) date: Option<String>,
    pub(crate) body: Option<String>,
    pub(crate) raw_json: serde_json::Value,
}

/// The publish date as the manifest announced it (`pub_date`, RFC 3339), which is what the plugin
/// parsed into `Update::date`. The plugin re-formats its parsed value; the `time` crate is not a
/// direct dependency here, so the announced text is passed on instead. Nothing in ChemDraft reads it.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn announced_pub_date(raw_json: &serde_json::Value) -> Option<String> {
    raw_json
        .get("pub_date")
        .and_then(serde_json::Value::as_str)
        .map(str::to_owned)
}

/// The `on_before_exit` hook for ChemDraft's updates. `Update::install` calls it before
/// `ShellExecuteW`, so it must not do anything that cannot be undone if the installer never starts
/// (UAC cancelled, installer missing, blocked by policy). The document session was already written by
/// the webview (`runUpdateFlow` in apps/desktop/src/appUpdates.ts), and on success the process ends
/// with `exit(0)` immediately after `ShellExecuteW`, so there is deliberately nothing to do here.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn before_installer_launch() {}

/// The updater plugin, with `check` replaced so its updates carry [`before_installer_launch`].
#[cfg(windows)]
pub(crate) fn updater_plugin<R: Runtime>() -> impl Plugin<R> {
    CommandOverride::new(
        tauri_plugin_updater::Builder::new().build::<R>(),
        OVERRIDDEN_COMMAND,
        // `#![plugin(updater)]`: should `removeUnusedCommands` ever be turned on, the command is
        // looked up as `plugin:updater|check` (granted by `updater:default`), not as an app command.
        tauri::generate_handler![#![plugin(updater)] check],
    )
}

/// tauri-plugin-updater 2.12.0's `commands::check`, with the `on_before_exit` hook replaced. Keep
/// the arguments in step with the plugin's JS `check(options)` when the plugin is upgraded.
#[cfg(windows)]
#[tauri::command]
async fn check<R: Runtime>(
    webview: Webview<R>,
    headers: Option<Vec<(String, String)>>,
    timeout: Option<u64>,
    proxy: Option<String>,
    target: Option<String>,
) -> tauri_plugin_updater::Result<Option<UpdateMetadata>> {
    use tauri::Manager;
    use tauri_plugin_updater::UpdaterExt;

    let mut builder = webview
        .updater_builder()
        .on_before_exit(before_installer_launch);
    if let Some(headers) = headers {
        for (key, value) in headers {
            builder = builder.header(key, value)?;
        }
    }
    if let Some(timeout) = timeout {
        builder = builder.timeout(std::time::Duration::from_millis(timeout));
    }
    if let Some(proxy) = proxy {
        builder = builder.proxy(Url::parse(&proxy)?);
    }
    if let Some(target) = target {
        builder = builder.target(target);
    }

    let Some(update) = builder.build()?.check().await? else {
        return Ok(None);
    };
    let date = update
        .date
        .and_then(|_| announced_pub_date(&update.raw_json));
    Ok(Some(UpdateMetadata {
        current_version: update.current_version.clone(),
        version: update.version.clone(),
        date,
        body: update.body.clone(),
        raw_json: update.raw_json.clone(),
        rid: webview.resources_table().add(update),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::sync::{Arc, Mutex};

    use tauri::test::MockRuntime;

    #[test]
    fn the_wrapper_answers_only_check_itself() {
        assert_eq!(OVERRIDDEN_COMMAND, "check");
        assert_eq!(route("check", OVERRIDDEN_COMMAND), Route::Override);
    }

    #[test]
    fn every_other_command_goes_to_the_plugin() {
        // The rest of tauri-plugin-updater 2.12.0's commands, plus near misses: the match is exact.
        for command in [
            "download",
            "install",
            "download_and_install",
            "close",
            "",
            "Check",
            "check ",
            " check",
            "checks",
            "plugin:updater|check",
        ] {
            assert_eq!(
                route(command, OVERRIDDEN_COMMAND),
                Route::Plugin,
                "{command:?} must reach the plugin itself"
            );
        }
    }

    #[test]
    fn routing_follows_the_command_the_wrapper_was_built_with() {
        assert_eq!(route("download", "download"), Route::Override);
        assert_eq!(route("check", "download"), Route::Plugin);
    }

    /// A stand-in for the wrapped plugin that records which of its hooks were called and returns
    /// values the wrapper could not produce itself.
    struct RecordingPlugin {
        calls: Arc<Mutex<Vec<&'static str>>>,
    }

    impl<R: Runtime> Plugin<R> for RecordingPlugin {
        fn name(&self) -> &'static str {
            self.calls.lock().unwrap().push("name");
            "updater"
        }

        fn initialization_script(&self) -> Option<String> {
            self.calls.lock().unwrap().push("initialization_script");
            Some("window.__wrappedPluginScript = true;".to_owned())
        }
    }

    /// Built the way `updater_plugin` builds it on Windows, over `MockRuntime` instead of Wry. The
    /// handler is never called and stays an unnamed closure type: calling it, boxing it or casting it
    /// to a `fn` pointer would compile its `Invoke` drop glue, and with it the window runtime this
    /// module's tests must keep out of the Windows test executable (see `CommandOverride`).
    fn wrapped(
        calls: &Arc<Mutex<Vec<&'static str>>>,
    ) -> CommandOverride<RecordingPlugin, impl Fn(Invoke<MockRuntime>) -> bool + Send> {
        CommandOverride::new(
            RecordingPlugin {
                calls: Arc::clone(calls),
            },
            OVERRIDDEN_COMMAND,
            |_invoke: Invoke<MockRuntime>| true,
        )
    }

    #[test]
    fn the_wrapper_is_built_to_override_check() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        assert_eq!(wrapped(&calls).command, "check");
        assert!(calls.lock().unwrap().is_empty());
    }

    #[test]
    fn the_wrapper_passes_the_plugin_name_through() {
        // Tauri resolves the ACL and the `plugins.<name>` config by this name, so it must stay the
        // wrapped plugin's.
        let calls = Arc::new(Mutex::new(Vec::new()));
        assert_eq!(
            <_ as Plugin<MockRuntime>>::name(&wrapped(&calls)),
            "updater"
        );
        assert_eq!(*calls.lock().unwrap(), ["name"]);
    }

    #[test]
    fn the_wrapper_passes_the_initialization_script_through_unchanged() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        assert_eq!(
            <_ as Plugin<MockRuntime>>::initialization_script(&wrapped(&calls)).as_deref(),
            Some("window.__wrappedPluginScript = true;")
        );
        assert_eq!(*calls.lock().unwrap(), ["initialization_script"]);
    }

    #[test]
    fn metadata_matches_the_plugin_js_update_constructor() {
        let metadata = UpdateMetadata {
            rid: 7,
            current_version: "1.2.3".into(),
            version: "1.2.4".into(),
            date: Some("2026-12-01T12:00:00Z".into()),
            body: Some("Notes".into()),
            raw_json: serde_json::json!({ "version": "1.2.4" }),
        };
        assert_eq!(
            serde_json::to_value(&metadata).unwrap(),
            serde_json::json!({
                "rid": 7,
                "currentVersion": "1.2.3",
                "version": "1.2.4",
                "date": "2026-12-01T12:00:00Z",
                "body": "Notes",
                "rawJson": { "version": "1.2.4" }
            })
        );
    }

    #[test]
    fn announced_pub_date_reads_the_manifest_field() {
        assert_eq!(
            announced_pub_date(&serde_json::json!({ "pub_date": "2026-12-01T12:00:00Z" })),
            Some("2026-12-01T12:00:00Z".to_owned())
        );
        assert_eq!(announced_pub_date(&serde_json::json!({})), None);
        assert_eq!(
            announced_pub_date(&serde_json::json!({ "pub_date": 5 })),
            None
        );
    }
}
