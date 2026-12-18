//! App updates on Windows and Linux (macOS keeps Sparkle): tauri-plugin-updater 2.12.0, wrapped so
//! that ChemDraft decides what happens around the install.
//!
//! ## Windows: keep ChemDraft whole until the installer has actually started
//!
//! The cause (tauri-plugin-updater 2.12.0, tauri 2.11.2): the plugin's `check` command builds every
//! `Update` through `UpdaterExt::updater_builder`, which always installs an `on_before_exit` hook that
//! calls `AppHandle::cleanup_before_exit`. On Windows, `Update::install` runs that hook *before*
//! `ShellExecuteW` launches the installer. The cleanup clears the app's, every window's and every
//! webview's resource table and hides every window (`window.hide()` under `cfg(windows)`), on the
//! assumption that `std::process::exit(0)` follows. When `ShellExecuteW` fails instead (the all-users
//! installer's UAC prompt cancelled is `ERROR_CANCELLED`, os error 1223), `install` returns the error
//! to the webview, but the document window is already hidden and the native update handle already
//! dropped: ChemDraft keeps running with no window at all. The plugin's `Builder` offers no way to
//! replace that hook.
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
//!
//! ## Linux: the `.deb` and the AppImage, and nothing else
//!
//! On Linux the wrapper answers `check`, `download`, `install` and `download_and_install` itself
//! (see `linux`), for three reasons found in the plugin's source:
//!
//! - Which package is running decides everything: a `.deb` installs with `pkexec dpkg -i`, an
//!   AppImage replaces the file at `$APPIMAGE`. Any other run (`cargo run`, a binary copied out of a
//!   package, an RPM, a distro repack) cannot update itself, so every command refuses it before the
//!   network is touched ([`linux_update_package`]).
//! - The plugin's `.deb` install (`try_install_with_privileges`, updater.rs:1183) treats every
//!   `pkexec` failure alike: a cancelled password prompt (exit 126) falls through to a zenity or
//!   kdialog password box whose text it pipes to `sudo -S`, then to a bare `sudo` that would wait on
//!   the terminal ChemDraft was started from, and ends in the one error `PackageInstallFailed`.
//!   ChemDraft runs `pkexec` once, with its terminal agent disabled, and maps its exit status
//!   ([`pkexec_outcome`]): cancelled is "Update canceled." and nothing else happens.
//! - Every failure reaches the user as one short, specific sentence ([`failure_message`]): the
//!   plugin's errors are classified natively, where their variants are visible, not by matching
//!   text in the webview.
//!
//! On success the Linux install returns (it does not end the process as Windows does); the webview
//! then saves the document session and restarts ChemDraft through `relaunch_app`. See
//! docs/releasing/linux.md.

use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::{
    ipc::Invoke, plugin::Plugin, utils::config::BundleType, webview::PageLoadPayload, AppHandle,
    RunEvent, Runtime, Url, Webview, Window,
};

/// The plugin commands the Windows wrapper answers itself; every other one goes to the plugin
/// unchanged.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) const WINDOWS_OVERRIDDEN_COMMANDS: &[&str] = &["check"];

/// The plugin commands the Linux wrapper answers itself: all four of the plugin's own, so no
/// request reaches the plugin's `.deb` install with its password-box and `sudo` fallbacks.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) const LINUX_OVERRIDDEN_COMMANDS: &[&str] =
    &["check", "download", "install", "download_and_install"];

/// Who answers an IPC command addressed to the wrapped plugin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
pub(crate) enum Route {
    /// The wrapper's own handler.
    Override,
    /// The wrapped plugin's `extend_api`, with the invoke unchanged.
    Plugin,
}

/// The routing decision [`CommandOverride::extend_api`] acts on: only an exact overridden command
/// name goes to the override.
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
pub(crate) fn route(command: &str, overridden: &[&str]) -> Route {
    if overridden.contains(&command) {
        Route::Override
    } else {
        Route::Plugin
    }
}

/// A plugin that answers some of its commands itself and hands everything else, setup included, to
/// the plugin it wraps. It keeps the wrapped plugin's name, so Tauri's ACL (resolved by plugin name
/// and command before `extend_api` runs) and the plugin's config section apply unchanged.
///
/// Generic over the wrapped plugin and the handler rather than boxing them as trait objects: a
/// `Box<dyn Plugin<R>>` or `Box<dyn Fn(Invoke<R>)>` emits a vtable, and a vtable compiles every
/// hook for the runtime (window, webview and app-handle drop glue, which reaches muda's menu code
/// and `TaskDialogIndirect`). With static dispatch only the hooks actually called are compiled, so
/// the unit tests below can exercise the wrapper without bringing a window runtime into the Windows
/// lib test executable, which has no common-controls v6 manifest (see perf_log.rs, `ClockRequest`).
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))] // macOS uses Sparkle
pub(crate) struct CommandOverride<P, H> {
    inner: P,
    commands: &'static [&'static str],
    handler: H,
}

#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
impl<P, H> CommandOverride<P, H> {
    // The bounds are the `Plugin` impl's, stated here too so a closure handler (`generate_handler!`)
    // gets its `Invoke<R>` argument type inferred.
    pub(crate) fn new<R>(inner: P, commands: &'static [&'static str], handler: H) -> Self
    where
        R: Runtime,
        P: Plugin<R>,
        H: Fn(Invoke<R>) -> bool + Send,
    {
        Self {
            inner,
            commands,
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
        match route(invoke.message.command(), self.commands) {
            Route::Override => (self.handler)(invoke),
            Route::Plugin => self.inner.extend_api(invoke),
        }
    }
}

/// What `check` returns to `new Update(metadata)` in `@tauri-apps/plugin-updater`; the same fields
/// and casing as the plugin's own (crate-private) `Metadata`.
#[derive(Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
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
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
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
/// The plugin never calls it on Linux.
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
pub(crate) fn before_installer_launch() {}

/// The updater plugin, with `check` replaced so its updates carry [`before_installer_launch`].
#[cfg(windows)]
pub(crate) fn updater_plugin<R: Runtime>() -> impl Plugin<R> {
    CommandOverride::new(
        tauri_plugin_updater::Builder::new().build::<R>(),
        WINDOWS_OVERRIDDEN_COMMANDS,
        // `#![plugin(updater)]`: should `removeUnusedCommands` ever be turned on, the command is
        // looked up as `plugin:updater|check` (granted by `updater:default`), not as an app command.
        tauri::generate_handler![#![plugin(updater)] check],
    )
}

/// The updater plugin, with every command answered by [`linux`]: the plugin keeps its config
/// (`plugins.updater` in tauri.linux.conf.json), its `Update` type and its signature check.
#[cfg(target_os = "linux")]
pub(crate) fn updater_plugin<R: Runtime>() -> impl Plugin<R> {
    CommandOverride::new(
        tauri_plugin_updater::Builder::new().build::<R>(),
        LINUX_OVERRIDDEN_COMMANDS,
        tauri::generate_handler![
            #![plugin(updater)]
            linux::check,
            linux::download,
            linux::install,
            linux::download_and_install
        ],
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
    check_update(webview, headers, timeout, proxy, target).await
}

/// The body of the plugin's `commands::check`, shared by the Windows and Linux overrides: build the
/// updater with [`before_installer_launch`] as its hook, check, and keep the `Update` in the
/// webview's resource table for `download` and `install`.
#[cfg(any(windows, target_os = "linux"))]
async fn check_update<R: Runtime>(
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

// ---------------------------------------------------------------------------------------------
// Linux decisions. Pure, so every branch is tested on every host (AGENTS.md section 1).
// ---------------------------------------------------------------------------------------------

/// Where every Linux update message that cannot install sends the user.
pub(crate) const RELEASES_PAGE_URL: &str = "https://github.com/jgassens/ChemDraft/releases";

/// A run that cannot update itself. Must match `LINUX_UNSUPPORTED_UPDATE_MESSAGE` in
/// apps/desktop/src/appUpdates.ts.
pub(crate) const UNSUPPORTED_RUN_MESSAGE: &str = "This copy of ChemDraft can't update itself. Get new versions from the releases page: https://github.com/jgassens/ChemDraft/releases";

/// The cancelled password prompt. Must match `UPDATE_CANCELED_MESSAGE` in
/// apps/desktop/src/appUpdates.ts, which shows it as information, not as an error.
pub(crate) const UPDATE_CANCELED_MESSAGE: &str = "Update canceled.";

/// `pkexec` and `dpkg` by absolute path: `pkexec` resets `PATH` for its program anyway, and a
/// relative name would let any directory early on the user's `PATH` stand in for the prompt.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) const PKEXEC: &str = "/usr/bin/pkexec";
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) const DPKG: &str = "/usr/bin/dpkg";

/// Which package the running Linux app is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) enum UpdatePackage {
    /// Installed from ChemDraft's `.deb`: updates with `pkexec dpkg -i`.
    Deb,
    /// Started from ChemDraft's AppImage: updates by replacing the file at `$APPIMAGE`.
    AppImage,
    /// Anything else: updates come from the releases page, and nothing is ever downloaded. Every
    /// Linux command refuses it with [`UNSUPPORTED_RUN_MESSAGE`] before touching the network; the
    /// webview recognises that text and shows it as information.
    Unsupported,
}

/// Which package this run is, from the bundle type Tauri's bundler wrote into the binary
/// (`tauri::utils::platform::bundle_type`), the `APPIMAGE` variable the AppImage runtime sets, and
/// the running executable.
///
/// - `.deb`: only the binary the package installed (`/usr/bin/<name>`). The same bytes copied out
///   of the package still say "deb", and must not run `dpkg` over a system install.
/// - AppImage: only with an absolute `$APPIMAGE`, the file the plugin replaces. A binary extracted
///   from the image still says "AppImage", but without `$APPIMAGE` the plugin would overwrite the
///   extracted executable itself.
/// - No bundle type (`cargo run`, `./run-app --dev`), RPM (no RPM is published, ever), or a
///   Windows/macOS type: unsupported.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn linux_update_package(
    bundle: Option<BundleType>,
    appimage: Option<&Path>,
    executable: Option<&Path>,
) -> UpdatePackage {
    match bundle {
        Some(BundleType::Deb) if executable.is_some_and(is_deb_install_location) => {
            UpdatePackage::Deb
        }
        // `has_root`, not `is_absolute`: the decision is tested on Windows too, where a Unix path
        // has a root but no drive and so is never "absolute".
        Some(BundleType::AppImage)
            if appimage.is_some_and(|path| path.has_root() && path.file_name().is_some()) =>
        {
            UpdatePackage::AppImage
        }
        _ => UpdatePackage::Unsupported,
    }
}

fn is_deb_install_location(executable: &Path) -> bool {
    executable.parent() == Some(Path::new("/usr/bin"))
}

/// The updater's name for an architecture (tauri-plugin-updater's `updater_arch`, updater.rs:1414),
/// from `std::env::consts::ARCH`.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn updater_arch(arch: &str) -> Option<&'static str> {
    match arch {
        "x86" => Some("i686"),
        "x86_64" => Some("x86_64"),
        "arm" => Some("armv7"),
        "aarch64" => Some("aarch64"),
        "riscv64" => Some("riscv64"),
        _ => None,
    }
}

/// The one key of `latest-linux.json` this package reads: `linux-<arch>-deb` or
/// `linux-<arch>-appimage`. The plugin, left to itself, would also fall back to `linux-<arch>`
/// (updater.rs:618-637); ChemDraft passes this key as the target, so a feed without the right
/// package never offers the other one.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn linux_feed_key(arch: &str, package: UpdatePackage) -> Option<String> {
    let installer = match package {
        UpdatePackage::Deb => "deb",
        UpdatePackage::AppImage => "appimage",
        UpdatePackage::Unsupported => return None,
    };
    Some(format!("linux-{}-{installer}", updater_arch(arch)?))
}

/// The release page for `version`, or the list of releases when the version is unknown.
pub(crate) fn release_page_url(version: Option<&str>) -> String {
    match version.map(str::trim).filter(|version| !version.is_empty()) {
        Some(version) => format!(
            "{RELEASES_PAGE_URL}/tag/v{}",
            version.trim_start_matches('v')
        ),
        None => RELEASES_PAGE_URL.to_owned(),
    }
}

/// Why a Linux update did not happen, classified from the plugin's error or the install's outcome.
#[derive(Debug, Clone, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) enum UpdateFailure {
    /// This run is not the `.deb` or the AppImage.
    UnsupportedRun,
    /// The feed could not be fetched: no network, DNS, TLS, timeout. The reason is a phrase.
    FeedUnreachable(String),
    /// The server answered with an error status (404 and the like) for the feed.
    FeedNotFound,
    /// The feed arrived but is not a valid update manifest.
    FeedUnreadable(String),
    /// The feed has no entry for this package (the keys looked for).
    FeedHasNoPackage(Vec<String>),
    /// Any other failure while checking.
    CheckFailed(String),
    /// The package download failed (network, or an error status).
    DownloadFailed(String),
    /// The downloaded package failed minisign verification against the built-in public key.
    SignatureRejected,
    /// The administrator password prompt was cancelled (`pkexec` exit 126).
    Canceled,
    /// No administrator password prompt is possible here: `pkexec` is missing, not executable,
    /// has no polkit agent to ask through, or the user is not authorized (exit 127).
    NoAdminPrompt,
    /// `dpkg -i` ran and failed, with its exit code (`None`: ended by a signal).
    PackageInstallFailed(Option<i32>),
    /// The verified download is not a Debian package.
    NotADebPackage,
    /// The AppImage's folder cannot be written, so the file cannot be replaced.
    FolderNotWritable(PathBuf),
    /// Any other failure while installing.
    InstallFailed(String),
}

/// The message the user reads for `failure`. `version` is the update's version, once known.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn failure_message(failure: &UpdateFailure, version: Option<&str>) -> String {
    let named = version.map_or_else(
        || "the update".to_owned(),
        |version| format!("ChemDraft {version}"),
    );
    let release = release_page_url(version);
    match failure {
        UpdateFailure::UnsupportedRun => UNSUPPORTED_RUN_MESSAGE.to_owned(),
        UpdateFailure::FeedUnreachable(reason) => format!("Couldn't check for updates: {reason}."),
        UpdateFailure::FeedNotFound => {
            "Couldn't check for updates: the update feed wasn't found on the server.".to_owned()
        }
        UpdateFailure::FeedUnreadable(reason) => {
            format!("Couldn't check for updates: the update feed couldn't be read ({reason}).")
        }
        UpdateFailure::FeedHasNoPackage(keys) => format!(
            "Couldn't check for updates: the update feed has no download for this package ({}).",
            keys.join(" or ")
        ),
        UpdateFailure::CheckFailed(reason) => format!("Couldn't check for updates: {reason}."),
        UpdateFailure::DownloadFailed(reason) => {
            format!("Couldn't download {named}: {reason}. Nothing was installed.")
        }
        UpdateFailure::SignatureRejected => format!(
            "{named} wasn't installed: the download failed its signature check, so it may be \
             damaged or not from ChemDraft. Nothing was installed."
        ),
        UpdateFailure::Canceled => UPDATE_CANCELED_MESSAGE.to_owned(),
        UpdateFailure::NoAdminPrompt => format!(
            "ChemDraft couldn't ask for the administrator password on this desktop, so {named} \
             wasn't installed. Install the .deb by hand from the releases page: {release}"
        ),
        UpdateFailure::PackageInstallFailed(code) => {
            let exit = code.map_or_else(
                || "it was stopped".to_owned(),
                |code| format!("it exited with code {code}"),
            );
            format!(
                "dpkg couldn't install {named} ({exit}). Install the .deb by hand from the \
                 releases page: {release}"
            )
        }
        UpdateFailure::NotADebPackage => {
            format!("{named} wasn't installed: the download isn't a Debian package.")
        }
        UpdateFailure::FolderNotWritable(path) => format!(
            "ChemDraft couldn't replace {}: the folder isn't writable. Download {} from the \
             releases page: {release}",
            path.display(),
            version.unwrap_or("the update"),
        ),
        UpdateFailure::InstallFailed(reason) => format!("{named} couldn't be installed: {reason}."),
    }
}

/// The outcome of `pkexec --disable-internal-agent dpkg -i <package>`: its exit code (`None` when a
/// signal ended it), or the error from starting it. pkexec(1): 126 means the user dismissed the
/// authentication dialog and 127 that authorization could not be obtained (no polkit agent, not
/// authorized, or an error); otherwise the code is `dpkg`'s own.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn pkexec_outcome(
    status: Result<Option<i32>, &std::io::Error>,
) -> Result<(), UpdateFailure> {
    match status {
        Ok(Some(0)) => Ok(()),
        Ok(Some(126)) => Err(UpdateFailure::Canceled),
        Ok(Some(127)) => Err(UpdateFailure::NoAdminPrompt),
        Ok(code) => Err(UpdateFailure::PackageInstallFailed(code)),
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied
            ) =>
        {
            Err(UpdateFailure::NoAdminPrompt)
        }
        Err(error) => Err(UpdateFailure::InstallFailed(format!(
            "the administrator password prompt couldn't start ({error})"
        ))),
    }
}

/// An I/O error from replacing the AppImage at `appimage`: a folder that refuses the write (no
/// permission, or a read-only file system) is the specific case; anything else is reported as is.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn appimage_io_failure(error: &std::io::Error, appimage: &Path) -> UpdateFailure {
    match error.kind() {
        std::io::ErrorKind::PermissionDenied | std::io::ErrorKind::ReadOnlyFilesystem => {
            UpdateFailure::FolderNotWritable(appimage.to_path_buf())
        }
        _ => UpdateFailure::InstallFailed(error.to_string()),
    }
}

/// A network failure as a phrase: a timeout, a refused or failed connection, an error status, or
/// the error's own text.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn network_reason(
    timed_out: bool,
    connect_failed: bool,
    status: Option<String>,
    detail: String,
) -> String {
    if timed_out {
        "the update server didn't answer in time".into()
    } else if connect_failed {
        "couldn't connect to the update server".into()
    } else if let Some(status) = status {
        format!("the update server answered {status}")
    } else {
        detail
    }
}

/// Whether `bytes` start like a Debian package: an `ar` archive whose first member is
/// `debian-binary` (the same test as the plugin's `infer::archive::is_deb`).
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn is_deb_package(bytes: &[u8]) -> bool {
    bytes.starts_with(b"!<arch>\ndebian-binary")
}

/// What the plugin's download reports through its `Channel` (the plugin's own `DownloadEvent`,
/// which is crate-private; same tags and casing, which `Update.download` in the JS API reads).
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(tag = "event", content = "data")]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) enum DownloadEvent {
    #[serde(rename_all = "camelCase")]
    Started {
        content_length: Option<u64>,
    },
    #[serde(rename_all = "camelCase")]
    Progress {
        chunk_length: usize,
    },
    Finished,
}

/// The Linux commands. Each refuses an unsupported run before doing anything else, so the native
/// side never downloads or installs for one, whatever the webview asks.
#[cfg(target_os = "linux")]
mod linux {
    use std::{
        path::{Path, PathBuf},
        process::{Command, Stdio},
    };

    use tauri::{ipc::Channel, AppHandle, Manager, Resource, ResourceId, Runtime, Webview};
    use tauri_plugin_updater::{Error, Update};

    use super::{
        check_update, failure_message, linux_feed_key, linux_update_package, pkexec_outcome,
        UpdateFailure, UpdateMetadata, UpdatePackage, DPKG, PKEXEC,
    };

    fn current_package<R: Runtime>(app: &AppHandle<R>) -> UpdatePackage {
        let executable = tauri::utils::platform::current_exe().ok();
        let appimage = app.env().appimage.map(PathBuf::from);
        linux_update_package(
            tauri::utils::platform::bundle_type(),
            appimage.as_deref(),
            executable.as_deref(),
        )
    }

    fn supported_package<R: Runtime>(app: &AppHandle<R>) -> Result<UpdatePackage, String> {
        match current_package(app) {
            UpdatePackage::Unsupported => {
                Err(failure_message(&UpdateFailure::UnsupportedRun, None))
            }
            package => Ok(package),
        }
    }

    /// A verified package, kept in the webview's resource table between `download` and `install`.
    struct VerifiedPackage {
        version: String,
        bytes: Vec<u8>,
    }

    impl Resource for VerifiedPackage {}

    /// `check`, for the `.deb` and the AppImage only, reading exactly this package's feed key. The
    /// webview's `target` is ignored: ChemDraft decides which package it is. Any other run gets
    /// [`super::UNSUPPORTED_RUN_MESSAGE`] before the updater is even built, so it never reaches the
    /// network.
    #[tauri::command]
    pub(crate) async fn check<R: Runtime>(
        webview: Webview<R>,
        headers: Option<Vec<(String, String)>>,
        timeout: Option<u64>,
        proxy: Option<String>,
    ) -> Result<Option<UpdateMetadata>, String> {
        let package = supported_package(webview.app_handle())?;
        let key = linux_feed_key(std::env::consts::ARCH, package).ok_or_else(|| {
            failure_message(
                &UpdateFailure::CheckFailed(format!(
                    "this processor ({}) has no ChemDraft updates",
                    std::env::consts::ARCH
                )),
                None,
            )
        })?;
        check_update(webview, headers, timeout, proxy, Some(key))
            .await
            .map_err(|error| {
                eprintln!("ChemDraft update check failed: {error:?}");
                failure_message(&classify_check_error(&error), None)
            })
    }

    /// The plugin's `download`: fetch the package and verify its minisign signature (the plugin's
    /// `Update::download` does both), then keep the verified bytes for `install`.
    #[tauri::command]
    pub(crate) async fn download<R: Runtime>(
        webview: Webview<R>,
        rid: ResourceId,
        on_event: Channel<super::DownloadEvent>,
        timeout: Option<u64>,
    ) -> Result<ResourceId, String> {
        supported_package(webview.app_handle())?;
        let update = webview
            .resources_table()
            .get::<Update>(rid)
            .map_err(|error| {
                failure_message(&UpdateFailure::DownloadFailed(error.to_string()), None)
            })?;
        let mut update = (*update).clone();
        if let Some(timeout) = timeout {
            update.timeout = Some(std::time::Duration::from_millis(timeout));
        }
        let version = update.version.clone();
        let mut first_chunk = true;
        let bytes = update
            .download(
                |chunk_length, content_length| {
                    if first_chunk {
                        first_chunk = false;
                        let _ = on_event.send(super::DownloadEvent::Started { content_length });
                    }
                    let _ = on_event.send(super::DownloadEvent::Progress { chunk_length });
                },
                || {
                    let _ = on_event.send(super::DownloadEvent::Finished);
                },
            )
            .await
            .map_err(|error| {
                eprintln!("ChemDraft {version} download failed: {error:?}");
                failure_message(&classify_download_error(&error), Some(&version))
            })?;
        Ok(webview
            .resources_table()
            .add(VerifiedPackage { version, bytes }))
    }

    /// The plugin's `install`, for verified bytes from [`download`]. Runs off the async runtime: the
    /// password prompt can stay up for as long as the user leaves it. Returns when the install is
    /// done; the webview then saves the session and restarts ChemDraft.
    #[tauri::command]
    pub(crate) async fn install<R: Runtime>(
        webview: Webview<R>,
        update_rid: ResourceId,
        bytes_rid: ResourceId,
    ) -> Result<(), String> {
        let package = supported_package(webview.app_handle())?;
        let table_error = |error: tauri::Error| {
            failure_message(&UpdateFailure::InstallFailed(error.to_string()), None)
        };
        let update = webview
            .resources_table()
            .get::<Update>(update_rid)
            .map_err(table_error)?;
        let verified = webview
            .resources_table()
            .get::<VerifiedPackage>(bytes_rid)
            .map_err(table_error)?;
        let version = verified.version.clone();
        if update.version != version {
            return Err(failure_message(
                &UpdateFailure::InstallFailed(
                    "the downloaded package is for a different version".into(),
                ),
                Some(&version),
            ));
        }
        let appimage = webview.app_handle().env().appimage.map(PathBuf::from);
        let outcome = tauri::async_runtime::spawn_blocking(move || match (package, appimage) {
            (UpdatePackage::Deb, _) => install_deb(&verified.bytes),
            (UpdatePackage::AppImage, Some(appimage)) => {
                install_appimage(&update, &verified.bytes, &appimage)
            }
            _ => Err(UpdateFailure::UnsupportedRun),
        })
        .await
        .unwrap_or_else(|error| {
            Err(UpdateFailure::InstallFailed(format!(
                "the install stopped unexpectedly ({error})"
            )))
        });
        // Free the package (tens of megabytes) whatever happened: a retry starts with a new check.
        let _ = webview.resources_table().close(bytes_rid);
        if let Err(failure) = &outcome {
            eprintln!("ChemDraft {version} install failed: {failure:?}");
        }
        outcome.map_err(|failure| failure_message(&failure, Some(&version)))
    }

    /// Refused: ChemDraft downloads and installs in two steps, so the session is saved between them
    /// and the install is always [`install`]'s.
    #[tauri::command]
    pub(crate) fn download_and_install() -> Result<(), String> {
        Err("ChemDraft installs updates in two steps; download first, then install.".into())
    }

    // The plugin's reqwest (0.13) is not the app's (0.12), so the error is read here, by its own
    // methods, and the phrase chosen by the shared `network_reason`.
    macro_rules! network_reason {
        ($error:expr) => {{
            let error = $error;
            super::network_reason(
                error.is_timeout(),
                error.is_connect(),
                error.status().map(|status| status.to_string()),
                error.to_string(),
            )
        }};
    }

    fn classify_check_error(error: &Error) -> UpdateFailure {
        match error {
            Error::Reqwest(error) => UpdateFailure::FeedUnreachable(network_reason!(error)),
            Error::ReleaseNotFound => UpdateFailure::FeedNotFound,
            Error::Serialization(error) => UpdateFailure::FeedUnreadable(error.to_string()),
            Error::Semver(error) => UpdateFailure::FeedUnreadable(error.to_string()),
            Error::TargetNotFound(key) => UpdateFailure::FeedHasNoPackage(vec![key.clone()]),
            Error::TargetsNotFound(keys) => UpdateFailure::FeedHasNoPackage(keys.clone()),
            other => UpdateFailure::CheckFailed(other.to_string()),
        }
    }

    fn classify_download_error(error: &Error) -> UpdateFailure {
        match error {
            Error::Minisign(_)
            | Error::Base64(_)
            | Error::SignatureUtf8(_)
            | Error::SignedVersionMismatch { .. }
            | Error::MissingSignedVersion => UpdateFailure::SignatureRejected,
            Error::Network(status) => UpdateFailure::DownloadFailed(status.clone()),
            Error::Reqwest(error) => UpdateFailure::DownloadFailed(network_reason!(error)),
            other => UpdateFailure::DownloadFailed(other.to_string()),
        }
    }

    /// `pkexec --disable-internal-agent dpkg -i <package>`, once. No password box of ChemDraft's
    /// own, no `sudo`, and no terminal prompt: without a polkit agent pkexec exits 127 at once.
    fn install_deb(bytes: &[u8]) -> Result<(), UpdateFailure> {
        if !super::is_deb_package(bytes) {
            return Err(UpdateFailure::NotADebPackage);
        }
        let staging = PrivateDir::create(&std::env::temp_dir()).map_err(|error| {
            UpdateFailure::InstallFailed(format!("couldn't save the downloaded package ({error})"))
        })?;
        let package = staging.path.join("chemdraft-update.deb");
        write_new_file(&package, bytes).map_err(|error| {
            UpdateFailure::InstallFailed(format!("couldn't save the downloaded package ({error})"))
        })?;
        let status = Command::new(PKEXEC)
            .arg("--disable-internal-agent")
            .arg(DPKG)
            .arg("-i")
            .arg(&package)
            // dpkg must never wait on a terminal: a conffile question reads end-of-file and fails.
            .stdin(Stdio::null())
            .status();
        pkexec_outcome(status.as_ref().map(std::process::ExitStatus::code))
    }

    /// The plugin's AppImage install (rename the running image aside, write the new one, restore the
    /// old one on failure), after checking that the folder can be written at all.
    fn install_appimage(
        update: &Update,
        bytes: &[u8],
        appimage: &Path,
    ) -> Result<(), UpdateFailure> {
        let folder = appimage.parent().unwrap_or_else(|| Path::new("/"));
        if !folder_writable(folder) {
            return Err(UpdateFailure::FolderNotWritable(appimage.to_path_buf()));
        }
        update.install(bytes).map_err(|error| match &error {
            Error::Io(io) => super::appimage_io_failure(io, appimage),
            other => UpdateFailure::InstallFailed(other.to_string()),
        })
    }

    fn folder_writable(folder: &Path) -> bool {
        use std::os::unix::ffi::OsStrExt;
        let Ok(path) = std::ffi::CString::new(folder.as_os_str().as_bytes()) else {
            return false;
        };
        // SAFETY: `path` is a valid NUL-terminated string that outlives the call.
        unsafe { libc::access(path.as_ptr(), libc::W_OK) == 0 }
    }

    /// A fresh directory only this user can enter, removed with everything in it when dropped.
    struct PrivateDir {
        path: PathBuf,
    }

    impl PrivateDir {
        fn create(parent: &Path) -> std::io::Result<Self> {
            use std::os::unix::fs::DirBuilderExt;
            let mut random = [0_u8; 8];
            getrandom::fill(&mut random)
                .map_err(|error| std::io::Error::other(error.to_string()))?;
            let suffix: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
            let path = parent.join(format!("chemdraft-update-{suffix}"));
            // `create`, not `create_all`: an existing path (or a planted symlink) is an error.
            std::fs::DirBuilder::new().mode(0o700).create(&path)?;
            Ok(Self { path })
        }
    }

    impl Drop for PrivateDir {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.path);
        }
    }

    fn write_new_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
        use std::io::Write;
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .open(path)?;
        file.write_all(bytes)?;
        file.sync_all()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    use std::sync::{Arc, Mutex};

    use tauri::test::MockRuntime;

    #[test]
    fn the_windows_wrapper_answers_only_check_itself() {
        assert_eq!(WINDOWS_OVERRIDDEN_COMMANDS, ["check"]);
        assert_eq!(route("check", WINDOWS_OVERRIDDEN_COMMANDS), Route::Override);
    }

    #[test]
    fn every_other_windows_command_goes_to_the_plugin() {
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
                route(command, WINDOWS_OVERRIDDEN_COMMANDS),
                Route::Plugin,
                "{command:?} must reach the plugin itself"
            );
        }
    }

    #[test]
    fn routing_follows_the_commands_the_wrapper_was_built_with() {
        assert_eq!(route("download", &["download"]), Route::Override);
        assert_eq!(route("check", &["download"]), Route::Plugin);
        assert_eq!(route("check", &[]), Route::Plugin);
    }

    #[test]
    fn the_linux_wrapper_answers_every_plugin_command_itself() {
        // All four of tauri-plugin-updater 2.12.0's commands, so nothing reaches the plugin's own
        // .deb install with its zenity/kdialog password box and sudo fallbacks.
        for command in ["check", "download", "install", "download_and_install"] {
            assert_eq!(
                route(command, LINUX_OVERRIDDEN_COMMANDS),
                Route::Override,
                "{command:?} must be answered by ChemDraft on Linux"
            );
        }
        for command in ["", "Check", "close", "plugin:updater|install"] {
            assert_eq!(route(command, LINUX_OVERRIDDEN_COMMANDS), Route::Plugin);
        }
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
            WINDOWS_OVERRIDDEN_COMMANDS,
            |_invoke: Invoke<MockRuntime>| true,
        )
    }

    #[test]
    fn the_wrapper_is_built_to_override_check() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        assert_eq!(wrapped(&calls).commands, ["check"]);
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

    // ---- Linux decisions -------------------------------------------------------------------

    const DEB_BINARY: &str = "/usr/bin/chemdraft";
    const APPIMAGE: &str = "/home/ada/Applications/ChemDraft_1.2.6_amd64.AppImage";
    const MOUNTED_BINARY: &str = "/tmp/.mount_ChemDrXXXXXX/usr/bin/chemdraft";

    fn package(
        bundle: Option<BundleType>,
        appimage: Option<&str>,
        executable: Option<&str>,
    ) -> UpdatePackage {
        linux_update_package(bundle, appimage.map(Path::new), executable.map(Path::new))
    }

    #[test]
    fn the_installed_deb_and_a_started_appimage_are_supported() {
        assert_eq!(
            package(Some(BundleType::Deb), None, Some(DEB_BINARY)),
            UpdatePackage::Deb
        );
        assert_eq!(
            package(
                Some(BundleType::AppImage),
                Some(APPIMAGE),
                Some(MOUNTED_BINARY)
            ),
            UpdatePackage::AppImage
        );
        // A renamed AppImage, or one run with APPIMAGE_EXTRACT_AND_RUN, still names its own file.
        assert_eq!(
            package(
                Some(BundleType::AppImage),
                Some("/opt/chemdraft"),
                Some("/tmp/appimage_extracted_0123/usr/bin/chemdraft")
            ),
            UpdatePackage::AppImage
        );
    }

    #[test]
    fn every_other_run_is_unsupported_and_never_downloads() {
        for (bundle, appimage, executable) in [
            // cargo run, ./run-app --dev: no bundle type written into the binary.
            (
                None,
                None,
                Some("/home/ada/chemdraw/target/debug/chemdraft"),
            ),
            (None, Some(APPIMAGE), Some(MOUNTED_BINARY)),
            // RPM: never published.
            (Some(BundleType::Rpm), None, Some(DEB_BINARY)),
            // The .deb's binary copied out of the package, or no executable path at all.
            (Some(BundleType::Deb), None, Some("/home/ada/bin/chemdraft")),
            (
                Some(BundleType::Deb),
                None,
                Some("/usr/local/bin/chemdraft"),
            ),
            (Some(BundleType::Deb), None, None),
            // An AppImage's binary run without $APPIMAGE (extracted by hand), or with a bad one.
            (Some(BundleType::AppImage), None, Some(MOUNTED_BINARY)),
            (
                Some(BundleType::AppImage),
                Some("ChemDraft.AppImage"),
                Some(MOUNTED_BINARY),
            ),
            (Some(BundleType::AppImage), Some("/"), Some(MOUNTED_BINARY)),
            // Windows and macOS bundle types never take the Linux path.
            (Some(BundleType::Nsis), None, Some(DEB_BINARY)),
            (Some(BundleType::Msi), None, Some(DEB_BINARY)),
            (Some(BundleType::App), None, Some(DEB_BINARY)),
            (Some(BundleType::Dmg), None, Some(DEB_BINARY)),
        ] {
            assert_eq!(
                package(bundle.clone(), appimage, executable),
                UpdatePackage::Unsupported,
                "{bundle:?} {appimage:?} {executable:?}"
            );
        }
    }

    #[test]
    fn each_package_reads_exactly_its_own_feed_key() {
        // latest-linux.json carries exactly these two keys (owner decision: no RPM, no bare
        // `linux-x86_64` fallback).
        assert_eq!(
            linux_feed_key("x86_64", UpdatePackage::Deb).as_deref(),
            Some("linux-x86_64-deb")
        );
        assert_eq!(
            linux_feed_key("x86_64", UpdatePackage::AppImage).as_deref(),
            Some("linux-x86_64-appimage")
        );
        assert_eq!(linux_feed_key("x86_64", UpdatePackage::Unsupported), None);
        // Other processors name a key the feed does not have, so the check says so.
        assert_eq!(
            linux_feed_key("aarch64", UpdatePackage::Deb).as_deref(),
            Some("linux-aarch64-deb")
        );
        assert_eq!(linux_feed_key("powerpc64", UpdatePackage::Deb), None);
    }

    #[test]
    fn updater_arch_matches_the_plugin() {
        for (arch, name) in [
            ("x86", Some("i686")),
            ("x86_64", Some("x86_64")),
            ("arm", Some("armv7")),
            ("aarch64", Some("aarch64")),
            ("riscv64", Some("riscv64")),
            ("mips", None),
        ] {
            assert_eq!(updater_arch(arch), name, "{arch}");
        }
    }

    #[test]
    fn release_links_name_the_version_tag() {
        assert_eq!(
            release_page_url(Some("1.2.6")),
            "https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6"
        );
        assert_eq!(
            release_page_url(Some("v1.2.6")),
            "https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6"
        );
        assert_eq!(release_page_url(None), RELEASES_PAGE_URL);
        assert_eq!(release_page_url(Some("  ")), RELEASES_PAGE_URL);
        assert!(UNSUPPORTED_RUN_MESSAGE.ends_with(RELEASES_PAGE_URL));
    }

    #[test]
    fn a_cancelled_password_prompt_is_update_canceled() {
        assert_eq!(pkexec_outcome(Ok(Some(126))), Err(UpdateFailure::Canceled));
        assert_eq!(
            failure_message(&UpdateFailure::Canceled, Some("1.2.6")),
            "Update canceled."
        );
    }

    #[test]
    fn no_way_to_ask_for_the_password_points_at_the_deb() {
        let missing = std::io::Error::from(std::io::ErrorKind::NotFound);
        let not_executable = std::io::Error::from(std::io::ErrorKind::PermissionDenied);
        for outcome in [
            pkexec_outcome(Ok(Some(127))),
            pkexec_outcome(Err(&missing)),
            pkexec_outcome(Err(&not_executable)),
        ] {
            assert_eq!(outcome, Err(UpdateFailure::NoAdminPrompt));
        }
        assert_eq!(
            failure_message(&UpdateFailure::NoAdminPrompt, Some("1.2.6")),
            "ChemDraft couldn't ask for the administrator password on this desktop, so ChemDraft \
             1.2.6 wasn't installed. Install the .deb by hand from the releases page: \
             https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6"
        );
    }

    #[test]
    fn pkexec_success_and_dpkg_failures() {
        assert_eq!(pkexec_outcome(Ok(Some(0))), Ok(()));
        assert_eq!(
            pkexec_outcome(Ok(Some(1))),
            Err(UpdateFailure::PackageInstallFailed(Some(1)))
        );
        assert_eq!(
            pkexec_outcome(Ok(None)),
            Err(UpdateFailure::PackageInstallFailed(None))
        );
        let busy = std::io::Error::other("resource busy");
        assert_eq!(
            pkexec_outcome(Err(&busy)),
            Err(UpdateFailure::InstallFailed(
                "the administrator password prompt couldn't start (resource busy)".into()
            ))
        );
        assert_eq!(
            failure_message(&UpdateFailure::PackageInstallFailed(Some(2)), Some("1.2.6")),
            "dpkg couldn't install ChemDraft 1.2.6 (it exited with code 2). Install the .deb by \
             hand from the releases page: https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6"
        );
    }

    #[test]
    fn a_read_only_appimage_folder_names_the_file_and_the_release() {
        let appimage = Path::new(APPIMAGE);
        for kind in [
            std::io::ErrorKind::PermissionDenied,
            std::io::ErrorKind::ReadOnlyFilesystem,
        ] {
            assert_eq!(
                appimage_io_failure(&std::io::Error::from(kind), appimage),
                UpdateFailure::FolderNotWritable(appimage.to_path_buf())
            );
        }
        assert_eq!(
            failure_message(
                &UpdateFailure::FolderNotWritable(appimage.to_path_buf()),
                Some("1.2.6")
            ),
            format!(
                "ChemDraft couldn't replace {}: the folder isn't writable. Download 1.2.6 from the \
                 releases page: https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6",
                appimage.display()
            )
        );
        assert_eq!(
            appimage_io_failure(&std::io::Error::other("disk full"), appimage),
            UpdateFailure::InstallFailed("disk full".into())
        );
    }

    #[test]
    fn a_bad_signature_says_so_and_that_nothing_was_installed() {
        let message = failure_message(&UpdateFailure::SignatureRejected, Some("1.2.6"));
        assert_eq!(
            message,
            "ChemDraft 1.2.6 wasn't installed: the download failed its signature check, so it may \
             be damaged or not from ChemDraft. Nothing was installed."
        );
    }

    #[test]
    fn network_and_feed_failures_say_couldnt_check_with_the_reason() {
        assert_eq!(
            failure_message(
                &UpdateFailure::FeedUnreachable(network_reason(
                    false,
                    true,
                    None,
                    "error sending request".into()
                )),
                None
            ),
            "Couldn't check for updates: couldn't connect to the update server."
        );
        assert_eq!(
            failure_message(&UpdateFailure::FeedNotFound, None),
            "Couldn't check for updates: the update feed wasn't found on the server."
        );
        assert_eq!(
            failure_message(
                &UpdateFailure::FeedHasNoPackage(vec!["linux-x86_64-deb".into()]),
                None
            ),
            "Couldn't check for updates: the update feed has no download for this package \
             (linux-x86_64-deb)."
        );
        assert_eq!(
            failure_message(
                &UpdateFailure::FeedUnreadable("expected value".into()),
                None
            ),
            "Couldn't check for updates: the update feed couldn't be read (expected value)."
        );
        assert_eq!(
            failure_message(&UpdateFailure::UnsupportedRun, None),
            UNSUPPORTED_RUN_MESSAGE
        );
        assert_eq!(
            failure_message(
                &UpdateFailure::DownloadFailed(
                    "Download request failed with status: 404 Not Found".into()
                ),
                Some("1.2.6")
            ),
            "Couldn't download ChemDraft 1.2.6: Download request failed with status: 404 Not \
             Found. Nothing was installed."
        );
    }

    #[test]
    fn network_reasons_prefer_the_plain_cause() {
        assert_eq!(
            network_reason(true, true, Some("500".into()), "x".into()),
            "the update server didn't answer in time"
        );
        assert_eq!(
            network_reason(false, true, None, "x".into()),
            "couldn't connect to the update server"
        );
        assert_eq!(
            network_reason(false, false, Some("404 Not Found".into()), "x".into()),
            "the update server answered 404 Not Found"
        );
        assert_eq!(
            network_reason(false, false, None, "dns error".into()),
            "dns error"
        );
    }

    #[test]
    fn only_a_debian_package_goes_to_dpkg() {
        assert!(is_deb_package(
            b"!<arch>\ndebian-binary   1700000000  0     0     100644  4         `\n2.0\n"
        ));
        assert!(!is_deb_package(b"!<arch>\ncontrol.tar.gz"));
        assert!(!is_deb_package(b"\x7fELF\x02\x01\x01"));
        assert!(!is_deb_package(b""));
        assert_eq!(
            failure_message(&UpdateFailure::NotADebPackage, Some("1.2.6")),
            "ChemDraft 1.2.6 wasn't installed: the download isn't a Debian package."
        );
    }

    #[test]
    fn download_events_match_the_plugin_js_channel() {
        assert_eq!(
            serde_json::to_value(DownloadEvent::Started {
                content_length: Some(42)
            })
            .unwrap(),
            serde_json::json!({ "event": "Started", "data": { "contentLength": 42 } })
        );
        assert_eq!(
            serde_json::to_value(DownloadEvent::Progress { chunk_length: 7 }).unwrap(),
            serde_json::json!({ "event": "Progress", "data": { "chunkLength": 7 } })
        );
        assert_eq!(
            serde_json::to_value(DownloadEvent::Finished).unwrap(),
            serde_json::json!({ "event": "Finished" })
        );
    }

    #[test]
    fn linux_messages_match_the_webview() {
        // appUpdates.ts compares and shows these texts; a drift would break the cancel path.
        let typescript = include_str!("../../src/appUpdates.ts");
        assert!(typescript.contains(&format!(
            "LINUX_UNSUPPORTED_UPDATE_MESSAGE =\n  \"{UNSUPPORTED_RUN_MESSAGE}\""
        )));
        assert!(typescript.contains(&format!(
            "UPDATE_CANCELED_MESSAGE = \"{UPDATE_CANCELED_MESSAGE}\""
        )));
    }
}
