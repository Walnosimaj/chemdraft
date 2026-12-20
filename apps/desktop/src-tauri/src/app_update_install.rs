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
//! - Which package is running decides everything: the `.deb` (exactly `/usr/bin/chemdraft`, owned
//!   by this build's own package as `dpkg-query -S` reports: `chem-draft`, or `chem-draft-dev` for
//!   a branch build, [`crate::app_update_root::expected_deb_package_name`]) installs through pkexec, an AppImage
//!   replaces the file at `$APPIMAGE`. Any other run (`cargo run`, a binary copied out of a
//!   package, an RPM, a distro repack) cannot update itself, so every command refuses it before the
//!   network is touched ([`linux_update_package`]).
//! - The plugin's `.deb` install (`try_install_with_privileges`, updater.rs:1183) treats every
//!   `pkexec` failure alike: a cancelled password prompt (exit 126) falls through to a zenity or
//!   kdialog password box whose text it pipes to `sudo -S`, then to a bare `sudo` that would wait on
//!   the terminal ChemDraft was started from, and ends in the one error `PackageInstallFailed`. It
//!   also hands root a path in the user's own temp folder. ChemDraft runs `pkexec` once, with its
//!   terminal agent disabled, on its OWN packaged binary ([`crate::app_update_root::pkexec_command`]); that
//!   administrator side re-reads the package once, re-verifies its signature over its own copy,
//!   checks it is ChemDraft's package and newer, and installs a root-owned copy
//!   (`app_update_root.rs`). The exit status maps to one message ([`pkexec_outcome`]): cancelled
//!   is "Update canceled." and nothing else happens.
//! - The plugin's AppImage install renames the running image aside and then writes the new one: a
//!   crash in between leaves no app, and a symlinked `$APPIMAGE` becomes a plain file. ChemDraft
//!   writes a temporary file beside the real image and renames it over it in one step
//!   ([`replace_file_atomically`]). Before downloading, it makes that same first write in the
//!   image's folder ([`probe_appimage_folder`]); a folder that isn't writable gets the message
//!   with the release link at once, and nothing is downloaded ([`check_before_download`]).
//! - Every failure reaches the user as one short, specific sentence ([`failure_message`]): the
//!   plugin's errors are classified natively, where their variants are visible, not by matching
//!   text in the webview.
//!
//! On success the Linux install returns (it does not end the process as Windows does); the webview
//! then saves the document session and restarts ChemDraft through `relaunch_app`. See
//! docs/releasing/linux.md.
//!
//! ## Both: stable builds only, and signatures bound to their version
//!
//! Only the released app (identifier [`STABLE_APP_IDENTIFIER`]) updates itself. The webview never
//! starts a check on any other build, and the wrapper refuses every updater command natively there
//! too ([`route`]), so a branch build cannot check, download or install whatever the webview asks.
//!
//! `plugins.updater.requireSignedVersion` is on (tauri.windows.conf.json, tauri.linux.conf.json):
//! the plugin's download accepts a package only when its signature's trusted comment carries
//! `version:<v>` equal to the feed's `version`. A refusal (`MissingSignedVersion`,
//! `SignedVersionMismatch`) reads [`SIGNED_VERSION_MESSAGE`] on both platforms: natively on Linux
//! ([`classify_download_error`]), in the webview on Windows, where the download is the plugin's
//! own (`signedVersionFailure` in apps/desktop/src/appUpdates.ts).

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

/// The released app's bundle identifier; a branch build ("ChemDraft (dev)") and `pnpm dev` have
/// another. Must match `STABLE_APP_IDENTIFIER` in apps/desktop/src/appUpdates.ts.
pub(crate) const STABLE_APP_IDENTIFIER: &str = "org.chemdraft.desktop";

/// Whether a build with this identifier is the released app, the only build that updates itself.
pub(crate) fn is_stable_build(identifier: &str) -> bool {
    identifier == STABLE_APP_IDENTIFIER
}

/// Who answers an IPC command addressed to the wrapped plugin.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
pub(crate) enum Route {
    /// The wrapper's own handler.
    Override,
    /// The wrapped plugin's `extend_api`, with the invoke unchanged.
    Plugin,
    /// Refused with `DEVELOPMENT_UPDATES_MESSAGE`: this build is not the released app.
    Refuse,
}

/// The routing decision [`CommandOverride::extend_api`] acts on: on a build that is not the
/// released app every command is refused; otherwise only an exact overridden command name goes to
/// the override.
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
pub(crate) fn route(command: &str, overridden: &[&str], stable: bool) -> Route {
    if !stable {
        Route::Refuse
    } else if overridden.contains(&command) {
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
    /// Set from the app's identifier when the plugin is initialized, before any command can
    /// arrive; until then every command is refused.
    stable: bool,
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
            stable: false,
        }
    }

    /// Records whether this build is the released app (see [`route`]).
    pub(crate) fn set_identifier(&mut self, identifier: &str) {
        self.stable = is_stable_build(identifier);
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
        self.set_identifier(&app.config().identifier);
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
        match route(invoke.message.command(), self.commands, self.stable) {
            Route::Refuse => {
                invoke.resolver.reject(crate::DEVELOPMENT_UPDATES_MESSAGE);
                true
            }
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

/// The download's signature carries no version, or another version than the feed announced
/// (`requireSignedVersion`). Must match `SIGNED_VERSION_MESSAGE` in apps/desktop/src/appUpdates.ts,
/// which shows the same text for the plugin's Windows download.
pub(crate) const SIGNED_VERSION_MESSAGE: &str =
    "This update's signature doesn't match its version. Nothing was installed.";

use crate::app_update_root::{RootRefusal, DPKG_QUERY, PACKAGED_BINARY};

/// Which package the running Linux app is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) enum UpdatePackage {
    /// Installed from ChemDraft's `.deb`: updates through pkexec and `app_update_root`.
    Deb,
    /// Started from ChemDraft's AppImage: updates by replacing the file at `$APPIMAGE`.
    AppImage,
    /// Anything else: updates come from the releases page, and nothing is ever downloaded. Every
    /// Linux command refuses it with [`UNSUPPORTED_RUN_MESSAGE`] before touching the network; the
    /// webview recognises that text and shows it as information.
    Unsupported,
}

/// Which package this run is, from the bundle type Tauri's bundler wrote into the binary
/// (`tauri::utils::platform::bundle_type`), the `APPIMAGE` variable the AppImage runtime sets, the
/// running executable, the package `dpkg-query -S` says owns it ([`dpkg_owner`]; `None` when
/// the query failed or was not run), and this build's own package name (`expected_deb`,
/// [`crate::app_update_root::expected_deb_package_name`]; `None` fails closed).
///
/// - `.deb`: only the binary the package installed, exactly [`PACKAGED_BINARY`], and only while
///   dpkg says this build's own package owns it (a branch build's `chem-draft-dev`, never the
///   stable `chem-draft`, and the other way round). The same bytes copied elsewhere, renamed, or repacked
///   into another package still say "deb", and must not install ChemDraft's package over them.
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
    deb_owner: Option<&str>,
    expected_deb: Option<&str>,
) -> UpdatePackage {
    match bundle {
        Some(BundleType::Deb)
            if executable == Some(Path::new(PACKAGED_BINARY))
                && deb_owner.is_some()
                && deb_owner == expected_deb =>
        {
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

/// Whether the `.deb` check needs to ask dpkg who owns the executable at all.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn needs_deb_owner(bundle: Option<&BundleType>, executable: Option<&Path>) -> bool {
    matches!(bundle, Some(BundleType::Deb)) && executable == Some(Path::new(PACKAGED_BINARY))
}

/// `dpkg-query -S /usr/bin/chemdraft`, unprivileged, by absolute path.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn dpkg_owner_query() -> (&'static str, [&'static str; 2]) {
    (DPKG_QUERY, ["-S", PACKAGED_BINARY])
}

/// The one package `dpkg-query -S <path>` names as the owner of `path` (`chem-draft:
/// /usr/bin/chemdraft`, or with an architecture, `chem-draft:amd64: …`). Several owners, a
/// diversion line only, or no line for `path` is no answer.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn dpkg_owner(output: &str, path: &str) -> Option<String> {
    let suffix = format!(": {path}");
    let mut owners = output
        .lines()
        .filter(|line| !line.starts_with("diversion by "))
        .filter_map(|line| line.strip_suffix(&suffix));
    let owner = owners.next()?;
    if owners.next().is_some() || owner.contains(',') {
        return None;
    }
    let name = owner.split(':').next()?.trim();
    (!name.is_empty()).then(|| name.to_owned())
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
    /// The signature verified but carries no version, or another version than the feed's.
    SignedVersionRejected,
    /// The administrator password prompt was cancelled (`pkexec` exit 126).
    Canceled,
    /// ChemDraft's administrator side refused the package or could not install it
    /// (`app_update_root.rs`, one exit code each).
    Refused(RootRefusal),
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
        UpdateFailure::SignedVersionRejected => SIGNED_VERSION_MESSAGE.to_owned(),
        UpdateFailure::Canceled => UPDATE_CANCELED_MESSAGE.to_owned(),
        UpdateFailure::Refused(refusal) => refusal_message(*refusal, version),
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

/// The message for a refusal of ChemDraft's administrator side. ([`pkexec_outcome`] already turns
/// a bad signature and dpkg's own failures into their ordinary failures; they read the same here.)
fn refusal_message(refusal: RootRefusal, version: Option<&str>) -> String {
    let named = version.map_or_else(
        || "the update".to_owned(),
        |version| format!("ChemDraft {version}"),
    );
    let release = release_page_url(version);
    match refusal {
        RootRefusal::BadSignature => failure_message(&UpdateFailure::SignatureRejected, version),
        RootRefusal::NotChemDraftPackage => format!(
            "{named} wasn't installed: the download isn't ChemDraft's Debian package. Nothing was \
             installed."
        ),
        RootRefusal::NotNewer => format!(
            "{named} wasn't installed: it isn't newer than the ChemDraft already installed. \
             Nothing was installed."
        ),
        RootRefusal::InstalledVersionUnknown => format!(
            "{named} wasn't installed: dpkg couldn't say which version of ChemDraft is installed. \
             Install the .deb by hand from the releases page: {release}"
        ),
        RootRefusal::Usage => format!(
            "{named} couldn't be installed: ChemDraft's installer was started with the wrong \
             arguments. Nothing was installed."
        ),
        RootRefusal::NotAuthorized => format!(
            "{named} couldn't be installed: ChemDraft's installer runs only as administrator, \
             through pkexec. Nothing was installed."
        ),
        RootRefusal::Unreadable => format!(
            "{named} couldn't be installed: ChemDraft's installer couldn't read the downloaded \
             package. Nothing was installed."
        ),
        RootRefusal::StagingFailed => format!(
            "{named} couldn't be installed: ChemDraft's installer couldn't copy the package to \
             /var/cache. Nothing was installed."
        ),
        RootRefusal::DpkgStopped => {
            failure_message(&UpdateFailure::PackageInstallFailed(None), version)
        }
        RootRefusal::DpkgFailed(code) => {
            failure_message(&UpdateFailure::PackageInstallFailed(Some(code)), version)
        }
    }
}

/// The outcome of [`crate::app_update_root::pkexec_command`]: its exit code (`None` when a signal
/// ended it), or the error from starting pkexec. pkexec(1): 126 means the user dismissed the
/// authentication dialog and 127 that authorization could not be obtained (no polkit agent, not
/// authorized, or an error). Otherwise the code is ChemDraft's administrator side's
/// ([`RootRefusal::from_exit_code`]): its own refusals (64-72), or dpkg's code passed through.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn pkexec_outcome(
    status: Result<Option<i32>, &std::io::Error>,
) -> Result<(), UpdateFailure> {
    match status {
        Ok(Some(0)) => Ok(()),
        Ok(Some(126)) => Err(UpdateFailure::Canceled),
        Ok(Some(127)) => Err(UpdateFailure::NoAdminPrompt),
        Ok(Some(code)) => Err(match RootRefusal::from_exit_code(code) {
            Some(RootRefusal::BadSignature) => UpdateFailure::SignatureRejected,
            Some(RootRefusal::DpkgFailed(code)) => UpdateFailure::PackageInstallFailed(Some(code)),
            Some(RootRefusal::DpkgStopped) => UpdateFailure::PackageInstallFailed(None),
            Some(refusal) => UpdateFailure::Refused(refusal),
            None => UpdateFailure::PackageInstallFailed(Some(code)),
        }),
        Ok(None) => Err(UpdateFailure::PackageInstallFailed(None)),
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

/// Replaces the AppImage at `appimage` with `bytes` so that, whatever happens, the file is either
/// the old image or the whole new one:
///
/// 1. resolve `appimage` (`$APPIMAGE` may be a symlink: the real file is replaced and the symlink
///    keeps pointing at it);
/// 2. write the new bytes to a new file with a random name in the SAME folder (`create_new`, no
///    symlink followed), give it the old file's permission bits (the executable bit included), and
///    fsync it;
/// 3. rename it over the real file, which is atomic within a folder, and fsync the folder.
///
/// On any failure before the rename, the temporary file is removed and the original is untouched.
/// A folder that refuses the write is [`UpdateFailure::FolderNotWritable`]. The running image is
/// unaffected: it keeps the old file open (the AppImage runtime mounted it), and the next launch
/// starts the new one. Unix, not Linux only, so its tests run on macOS too.
#[cfg(unix)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn replace_file_atomically(appimage: &Path, bytes: &[u8]) -> Result<(), UpdateFailure> {
    replace_file_with(appimage, bytes, |file, bytes| {
        std::io::Write::write_all(file, bytes)
    })
}

/// Whether an update may be downloaded for `package`. An AppImage whose folder refuses a new file
/// can never be replaced, so its update stops here, before the download, with the message the
/// install would end with ([`UpdateFailure::FolderNotWritable`], which links the release page).
/// `probe` makes the replacement's first write in that folder ([`probe_appimage_folder`]) and runs
/// only for an AppImage. Any other probe failure is left to the install step, which reports its own
/// cause. The `.deb` is installed by the administrator side and is never probed.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn check_before_download(
    package: UpdatePackage,
    appimage: Option<&Path>,
    probe: impl FnOnce(&Path) -> Result<(), UpdateFailure>,
) -> Result<(), UpdateFailure> {
    match (package, appimage) {
        (UpdatePackage::AppImage, Some(appimage)) => match probe(appimage) {
            Err(failure @ UpdateFailure::FolderNotWritable(_)) => Err(failure),
            _ => Ok(()),
        },
        _ => Ok(()),
    }
}

/// The result of [`check_before_download`] after it ran on a blocking thread. If that thread stopped
/// unexpectedly (`joined` is `Err`), the download goes ahead, as after any other probe failure: the
/// install step reports its own cause.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn check_before_download_finished<E>(
    joined: Result<Result<(), UpdateFailure>, E>,
) -> Result<(), UpdateFailure> {
    joined.unwrap_or(Ok(()))
}

/// Whether the folder of the AppImage at `appimage` takes a new file, tested the way
/// [`replace_file_atomically`] writes one: resolve `appimage` (symlinks included), create a new file
/// with a random name beside the real file, then remove it at once. A folder that refuses it is
/// [`UpdateFailure::FolderNotWritable`], naming the real file, as the replacement would report.
/// Unix, not Linux only, so its tests run on macOS too.
#[cfg(unix)]
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) fn probe_appimage_folder(appimage: &Path) -> Result<(), UpdateFailure> {
    let (real, _) = resolve_appimage(appimage)?;
    let (probe, file) = create_beside(&real)?;
    drop(file);
    let _ = std::fs::remove_file(&probe);
    Ok(())
}

/// The real file behind `appimage` (symlinks resolved) and its permission bits, or why it cannot
/// be replaced.
#[cfg(unix)]
fn resolve_appimage(appimage: &Path) -> Result<(PathBuf, u32), UpdateFailure> {
    use std::os::unix::fs::PermissionsExt;

    let real = std::fs::canonicalize(appimage).map_err(|error| {
        UpdateFailure::InstallFailed(format!("couldn't find {} ({error})", appimage.display()))
    })?;
    let metadata = std::fs::metadata(&real)
        .map_err(|error| UpdateFailure::InstallFailed(error.to_string()))?;
    if !metadata.is_file() {
        return Err(UpdateFailure::InstallFailed(format!(
            "{} isn't a file",
            real.display()
        )));
    }
    // The permission bits only: never carry a set-user-ID or set-group-ID bit over.
    Ok((real, metadata.permissions().mode() & 0o777))
}

/// A new, empty file with a random name in the folder of `real` (`create_new`, no symlink
/// followed, readable only by this user), and its path. A folder that refuses the write is
/// [`UpdateFailure::FolderNotWritable`].
#[cfg(unix)]
fn create_beside(real: &Path) -> Result<(PathBuf, std::fs::File), UpdateFailure> {
    use std::os::unix::fs::OpenOptionsExt;

    let (Some(folder), Some(name)) = (real.parent(), real.file_name()) else {
        return Err(UpdateFailure::InstallFailed(format!(
            "{} has no folder",
            real.display()
        )));
    };
    let mut random = [0_u8; 8];
    getrandom::fill(&mut random)
        .map_err(|error| UpdateFailure::InstallFailed(error.to_string()))?;
    let suffix: String = random.iter().map(|byte| format!("{byte:02x}")).collect();
    let temporary = folder.join(format!(
        ".{}.chemdraft-update-{suffix}",
        name.to_string_lossy()
    ));
    let file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(&temporary)
        .map_err(|error| appimage_io_failure(&error, real))?;
    Ok((temporary, file))
}

/// [`replace_file_atomically`] with the write step injected, so a test can fail it half way.
#[cfg(unix)]
fn replace_file_with(
    appimage: &Path,
    bytes: &[u8],
    write: impl FnOnce(&mut std::fs::File, &[u8]) -> std::io::Result<()>,
) -> Result<(), UpdateFailure> {
    use std::os::unix::fs::PermissionsExt;

    let (real, mode) = resolve_appimage(appimage)?;
    let (temporary, mut file) = create_beside(&real)?;
    let written = (|| {
        write(&mut file, bytes)?;
        file.set_permissions(std::fs::Permissions::from_mode(mode))?;
        file.sync_all()?;
        drop(file);
        std::fs::rename(&temporary, &real)
    })();
    if let Err(error) = written {
        let _ = std::fs::remove_file(&temporary);
        return Err(appimage_io_failure(&error, &real));
    }
    // The rename is done; making it durable is best effort (some file systems refuse a folder
    // fsync), and failing here would wrongly report an installed update as not installed.
    if let Some(Ok(folder)) = real.parent().map(std::fs::File::open) {
        let _ = folder.sync_all();
    }
    Ok(())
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

// The plugin's reqwest (0.13) is not the app's (0.12), so the error is read here, by its own
// methods, and the phrase chosen by the shared `network_reason`.
#[cfg(any(test, target_os = "linux"))]
macro_rules! network_reason {
    ($error:expr) => {{
        let error = $error;
        network_reason(
            error.is_timeout(),
            error.is_connect(),
            error.status().map(|status| status.to_string()),
            error.to_string(),
        )
    }};
}

/// Why a Linux check failed, from the plugin's own error. Compiled for tests on every host (the
/// plugin is a dev-dependency there), so they exercise exactly this code.
#[cfg(any(test, target_os = "linux"))]
pub(crate) fn classify_check_error(error: &tauri_plugin_updater::Error) -> UpdateFailure {
    use tauri_plugin_updater::Error;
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

/// Why a Linux download failed, from the plugin's own error (its download also verifies the
/// signature, then, with `requireSignedVersion`, the signed version against the feed's).
#[cfg(any(test, target_os = "linux"))]
pub(crate) fn classify_download_error(error: &tauri_plugin_updater::Error) -> UpdateFailure {
    use tauri_plugin_updater::Error;
    match error {
        Error::Minisign(_) | Error::Base64(_) | Error::SignatureUtf8(_) => {
            UpdateFailure::SignatureRejected
        }
        Error::SignedVersionMismatch { .. } | Error::MissingSignedVersion => {
            UpdateFailure::SignedVersionRejected
        }
        Error::Network(status) => UpdateFailure::DownloadFailed(status.clone()),
        Error::Reqwest(error) => UpdateFailure::DownloadFailed(network_reason!(error)),
        other => UpdateFailure::DownloadFailed(other.to_string()),
    }
}

/// The two-step refusal `download_and_install` gives a supported run.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
pub(crate) const TWO_STEP_MESSAGE: &str =
    "ChemDraft installs updates in two steps; download first, then install.";

/// The Linux commands. Each refuses an unsupported run before doing anything else, so the native
/// side never downloads or installs for one, whatever the webview asks.
#[cfg(target_os = "linux")]
mod linux {
    use std::{
        path::{Path, PathBuf},
        process::{Command, Stdio},
    };

    use tauri::{ipc::Channel, AppHandle, Manager, Resource, ResourceId, Runtime, Webview};
    use tauri_plugin_updater::Update;

    use super::{
        check_before_download, check_before_download_finished, check_update, classify_check_error,
        classify_download_error, dpkg_owner, dpkg_owner_query, failure_message, linux_feed_key,
        linux_update_package, needs_deb_owner, pkexec_outcome, probe_appimage_folder,
        replace_file_atomically, UpdateFailure, UpdateMetadata, UpdatePackage, TWO_STEP_MESSAGE,
    };
    use crate::app_update_root::{pkexec_command, PACKAGED_BINARY, ROOT_PATH};

    fn current_package<R: Runtime>(app: &AppHandle<R>) -> UpdatePackage {
        let bundle = tauri::utils::platform::bundle_type();
        let executable = tauri::utils::platform::current_exe().ok();
        let appimage = app.env().appimage.map(PathBuf::from);
        let owner = needs_deb_owner(bundle.as_ref(), executable.as_deref())
            .then(query_deb_owner)
            .flatten();
        linux_update_package(
            bundle,
            appimage.as_deref(),
            executable.as_deref(),
            owner.as_deref(),
            crate::app_update_root::expected_deb_package_name(),
        )
    }

    /// Who dpkg says owns `/usr/bin/chemdraft`, asked unprivileged; `None` on any failure.
    fn query_deb_owner() -> Option<String> {
        let (program, args) = dpkg_owner_query();
        let output = Command::new(program)
            .args(args)
            .env_clear()
            .env("PATH", ROOT_PATH)
            .stdin(Stdio::null())
            .stderr(Stdio::null())
            .output()
            .ok()?;
        if !output.status.success() {
            return None;
        }
        dpkg_owner(&String::from_utf8_lossy(&output.stdout), PACKAGED_BINARY)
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
    /// `Update::download` does both), then keep the verified bytes for `install`. An AppImage whose
    /// folder isn't writable is stopped first, without downloading ([`check_before_download`]).
    #[tauri::command]
    pub(crate) async fn download<R: Runtime>(
        webview: Webview<R>,
        rid: ResourceId,
        on_event: Channel<super::DownloadEvent>,
        timeout: Option<u64>,
    ) -> Result<ResourceId, String> {
        let package = supported_package(webview.app_handle())?;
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
        let appimage = webview.app_handle().env().appimage.map(PathBuf::from);
        // The folder probe creates and removes a file, so it runs off the async runtime, as the
        // install does.
        let joined = tauri::async_runtime::spawn_blocking(move || {
            check_before_download(package, appimage.as_deref(), probe_appimage_folder)
        })
        .await;
        if let Err(error) = &joined {
            eprintln!("ChemDraft {version} folder check stopped unexpectedly: {error}");
        }
        check_before_download_finished(joined).map_err(|failure| {
            eprintln!("ChemDraft {version} not downloaded: {failure:?}");
            failure_message(&failure, Some(&version))
        })?;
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
    ///
    /// Like the plugin's own `install`, it closes the downloaded bytes only on success. On failure
    /// they stay in the table for the webview's `Update.close()`, which closes them and then the
    /// update; closing them here as well would make that close reject and leak the update.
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
        let signature = update.signature.clone();
        let appimage = webview.app_handle().env().appimage.map(PathBuf::from);
        let outcome = tauri::async_runtime::spawn_blocking(move || match (package, appimage) {
            (UpdatePackage::Deb, _) => install_deb(&verified.bytes, &signature),
            (UpdatePackage::AppImage, Some(appimage)) => {
                replace_file_atomically(&appimage, &verified.bytes)
            }
            _ => Err(UpdateFailure::UnsupportedRun),
        })
        .await
        .unwrap_or_else(|error| {
            Err(UpdateFailure::InstallFailed(format!(
                "the install stopped unexpectedly ({error})"
            )))
        });
        match outcome {
            Ok(()) => {
                // Free the package (tens of megabytes) now that it is installed.
                let _ = webview.resources_table().close(bytes_rid);
                Ok(())
            }
            Err(failure) => {
                eprintln!("ChemDraft {version} install failed: {failure:?}");
                Err(failure_message(&failure, Some(&version)))
            }
        }
    }

    /// Refused: ChemDraft downloads and installs in two steps, so the session is saved between them
    /// and the install is always [`install`]'s. An unsupported run gets its own message first, as
    /// from every other command.
    #[tauri::command]
    pub(crate) fn download_and_install<R: Runtime>(webview: Webview<R>) -> Result<(), String> {
        supported_package(webview.app_handle())?;
        Err(TWO_STEP_MESSAGE.into())
    }

    /// Stage the verified `.deb` in a private folder of the user's, then run ChemDraft's own
    /// administrator side on it through pkexec, once: no password box of ChemDraft's own, no
    /// `sudo`, no terminal prompt (without a polkit agent pkexec exits 127 at once). The
    /// administrator side re-verifies everything itself; this copy is only how the bytes travel.
    fn install_deb(bytes: &[u8], signature: &str) -> Result<(), UpdateFailure> {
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
        let (program, args) = pkexec_command(&package, signature);
        let status = Command::new(program)
            .args(args)
            // Nothing may wait on a terminal: a dpkg question reads end-of-file and fails.
            .stdin(Stdio::null())
            .status();
        pkexec_outcome(status.as_ref().map(std::process::ExitStatus::code))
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
            // `create`, not `create_all`: the directory must not exist yet; an existing path, symlinks included, is an error.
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
        assert_eq!(
            route("check", WINDOWS_OVERRIDDEN_COMMANDS, true),
            Route::Override
        );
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
                route(command, WINDOWS_OVERRIDDEN_COMMANDS, true),
                Route::Plugin,
                "{command:?} must reach the plugin itself"
            );
        }
    }

    #[test]
    fn routing_follows_the_commands_the_wrapper_was_built_with() {
        assert_eq!(route("download", &["download"], true), Route::Override);
        assert_eq!(route("check", &["download"], true), Route::Plugin);
        assert_eq!(route("check", &[], true), Route::Plugin);
    }

    #[test]
    fn the_linux_wrapper_answers_every_plugin_command_itself() {
        // All four of tauri-plugin-updater 2.12.0's commands, so nothing reaches the plugin's own
        // .deb install with its zenity/kdialog password box and sudo fallbacks.
        for command in ["check", "download", "install", "download_and_install"] {
            assert_eq!(
                route(command, LINUX_OVERRIDDEN_COMMANDS, true),
                Route::Override,
                "{command:?} must be answered by ChemDraft on Linux"
            );
        }
        for command in ["", "Check", "close", "plugin:updater|install"] {
            assert_eq!(
                route(command, LINUX_OVERRIDDEN_COMMANDS, true),
                Route::Plugin
            );
        }
    }

    #[test]
    fn a_build_that_is_not_the_released_app_has_every_updater_command_refused_natively() {
        // Every command tauri-plugin-updater 2.12.0 has, plus near misses, on both platforms: a
        // branch build never checks, downloads or installs, whatever the webview asks.
        for overridden in [WINDOWS_OVERRIDDEN_COMMANDS, LINUX_OVERRIDDEN_COMMANDS] {
            for command in [
                "check",
                "download",
                "install",
                "download_and_install",
                "close",
                "",
                "Check",
            ] {
                assert_eq!(
                    route(command, overridden, false),
                    Route::Refuse,
                    "{command:?} must be refused on a development build"
                );
            }
        }
        assert_eq!(
            crate::DEVELOPMENT_UPDATES_MESSAGE,
            "Updates are off in development builds. Install the released ChemDraft to get updates."
        );
    }

    #[test]
    fn only_the_release_identifier_is_a_stable_build() {
        assert!(is_stable_build("org.chemdraft.desktop"));
        for identifier in [
            "org.chemdraft.desktop.dev",
            "org.chemdraft.desktop ",
            "Org.chemdraft.desktop",
            "org.chemdraft",
            "",
        ] {
            assert!(!is_stable_build(identifier), "{identifier:?}");
        }
        // The webview's gate reads the same identifier.
        let typescript = include_str!("../../src/appUpdates.ts");
        assert!(typescript.contains(&format!(
            "export const STABLE_APP_IDENTIFIER = \"{STABLE_APP_IDENTIFIER}\";"
        )));
    }

    #[test]
    fn the_wrapper_refuses_everything_until_it_knows_this_is_the_released_app() {
        let calls = Arc::new(Mutex::new(Vec::new()));
        let mut wrapper = wrapped(&calls);
        assert!(!wrapper.stable, "refused before initialize");
        wrapper.set_identifier("org.chemdraft.desktop.dev");
        assert!(!wrapper.stable);
        wrapper.set_identifier("org.chemdraft.desktop");
        assert!(wrapper.stable);
        wrapper.set_identifier("org.chemdraft.desktop.dev");
        assert!(!wrapper.stable);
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

    /// The decision as `current_package` makes it for a stable build (package `chem-draft`): dpkg
    /// is asked only when `needs_deb_owner` says so, and answers `owner`.
    fn package_owned_by(
        bundle: Option<BundleType>,
        appimage: Option<&str>,
        executable: Option<&str>,
        owner: Option<&str>,
    ) -> UpdatePackage {
        package_for_build(bundle, appimage, executable, owner, Some("chem-draft"))
    }

    /// The same, for a build whose own package is `expected` (`None`: no name compiled in).
    fn package_for_build(
        bundle: Option<BundleType>,
        appimage: Option<&str>,
        executable: Option<&str>,
        owner: Option<&str>,
        expected: Option<&str>,
    ) -> UpdatePackage {
        let executable = executable.map(Path::new);
        let asked = needs_deb_owner(bundle.as_ref(), executable)
            .then_some(owner)
            .flatten();
        linux_update_package(bundle, appimage.map(Path::new), executable, asked, expected)
    }

    fn package(
        bundle: Option<BundleType>,
        appimage: Option<&str>,
        executable: Option<&str>,
    ) -> UpdatePackage {
        package_owned_by(bundle, appimage, executable, Some("chem-draft"))
    }

    #[test]
    fn the_installed_deb_and_a_started_appimage_are_supported() {
        assert_eq!(
            package(Some(BundleType::Deb), None, Some(DEB_BINARY)),
            UpdatePackage::Deb
        );
        assert_eq!(DEB_BINARY, PACKAGED_BINARY);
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
            // Another binary in /usr/bin (a renamed copy, or another package's program).
            (Some(BundleType::Deb), None, Some("/usr/bin/chemdraft-old")),
            (Some(BundleType::Deb), None, Some("/usr/bin/python3")),
            (
                Some(BundleType::Deb),
                None,
                Some("/usr/bin/../bin/chemdraft"),
            ),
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
    fn the_deb_must_be_owned_by_chemdrafts_package() {
        // A repack owned by another package, no owner (copied in by hand), or a failed query.
        for owner in [
            Some("chemdraft-repack"),
            Some("chem-draft-git"),
            Some(""),
            None,
        ] {
            assert_eq!(
                package_owned_by(Some(BundleType::Deb), None, Some(DEB_BINARY), owner),
                UpdatePackage::Unsupported,
                "{owner:?}"
            );
        }
        // dpkg is asked only about the exact packaged binary of a .deb build.
        assert!(needs_deb_owner(
            Some(&BundleType::Deb),
            Some(Path::new(DEB_BINARY))
        ));
        assert!(!needs_deb_owner(
            Some(&BundleType::Deb),
            Some(Path::new("/opt/chemdraft"))
        ));
        assert!(!needs_deb_owner(
            Some(&BundleType::AppImage),
            Some(Path::new(DEB_BINARY))
        ));
        assert!(!needs_deb_owner(None, Some(Path::new(DEB_BINARY))));
        assert_eq!(
            dpkg_owner_query(),
            ("/usr/bin/dpkg-query", ["-S", "/usr/bin/chemdraft"])
        );
    }

    #[test]
    fn a_deb_updates_only_when_owned_by_this_builds_own_package() {
        let deb = |owner, expected| {
            package_for_build(
                Some(BundleType::Deb),
                None,
                Some(DEB_BINARY),
                owner,
                expected,
            )
        };
        assert_eq!(
            deb(Some("chem-draft"), Some("chem-draft")),
            UpdatePackage::Deb
        );
        assert_eq!(
            deb(Some("chem-draft-dev"), Some("chem-draft-dev")),
            UpdatePackage::Deb
        );
        // A dev build on the stable package, a stable build on the dev package, and a build with
        // no package name compiled in (fails closed) are not updatable .deb installs.
        for (owner, expected) in [
            (Some("chem-draft"), Some("chem-draft-dev")),
            (Some("chem-draft-dev"), Some("chem-draft")),
            (Some("chem-draft"), None),
            (None, None),
        ] {
            assert_eq!(
                deb(owner, expected),
                UpdatePackage::Unsupported,
                "{owner:?} {expected:?}"
            );
        }
        // This build's own name is what current_package passes.
        assert!(matches!(
            crate::app_update_root::expected_deb_package_name(),
            Some("chem-draft" | "chem-draft-dev")
        ));
    }

    #[test]
    fn dpkg_ownership_is_read_from_its_query_output() {
        for (output, owner) in [
            ("chem-draft: /usr/bin/chemdraft\n", Some("chem-draft")),
            ("chem-draft:amd64: /usr/bin/chemdraft\n", Some("chem-draft")),
            (
                "diversion by other from: /usr/bin/chemdraft\nchem-draft: /usr/bin/chemdraft\n",
                Some("chem-draft"),
            ),
            ("other-app: /usr/bin/chemdraft\n", Some("other-app")),
            // Two owners, another path only, nothing at all: no answer.
            ("chem-draft, other-app: /usr/bin/chemdraft\n", None),
            ("chem-draft: /usr/bin/chemdraft-old\n", None),
            (
                "dpkg-query: no path found matching pattern /usr/bin/chemdraft\n",
                None,
            ),
            ("", None),
        ] {
            assert_eq!(
                dpkg_owner(output, PACKAGED_BINARY).as_deref(),
                owner,
                "{output:?}"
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
    fn a_signature_without_the_feeds_version_says_so_and_that_nothing_was_installed() {
        use tauri_plugin_updater::Error;
        for error in [
            Error::MissingSignedVersion,
            Error::SignedVersionMismatch {
                signed: "1.2.5".into(),
                announced: "1.2.6".into(),
            },
            Error::SignedVersionMismatch {
                signed: "1.2.7".into(),
                announced: "1.2.6".into(),
            },
        ] {
            let failure = classify_download_error(&error);
            assert_eq!(failure, UpdateFailure::SignedVersionRejected, "{error:?}");
            for version in [Some("1.2.6"), None] {
                assert_eq!(
                    failure_message(&failure, version),
                    "This update's signature doesn't match its version. Nothing was installed."
                );
            }
        }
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
    fn each_refusal_of_the_administrator_side_has_its_own_message() {
        let failure = |code| pkexec_outcome(Ok(Some(code))).unwrap_err();
        let message = |code| failure_message(&failure(code), Some("1.2.6"));
        assert_eq!(failure(67), UpdateFailure::SignatureRejected);
        assert_eq!(
            message(67),
            "ChemDraft 1.2.6 wasn't installed: the download failed its signature check, so it may \
             be damaged or not from ChemDraft. Nothing was installed."
        );
        assert_eq!(
            message(68),
            "ChemDraft 1.2.6 wasn't installed: the download isn't ChemDraft's Debian package. \
             Nothing was installed."
        );
        assert_eq!(
            message(69),
            "ChemDraft 1.2.6 wasn't installed: it isn't newer than the ChemDraft already \
             installed. Nothing was installed."
        );
        assert_eq!(
            message(72),
            "ChemDraft 1.2.6 wasn't installed: dpkg couldn't say which version of ChemDraft is \
             installed. Install the .deb by hand from the releases page: \
             https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6"
        );
        assert_eq!(
            message(64),
            "ChemDraft 1.2.6 couldn't be installed: ChemDraft's installer was started with the \
             wrong arguments. Nothing was installed."
        );
        assert_eq!(
            message(65),
            "ChemDraft 1.2.6 couldn't be installed: ChemDraft's installer runs only as \
             administrator, through pkexec. Nothing was installed."
        );
        assert_eq!(
            message(66),
            "ChemDraft 1.2.6 couldn't be installed: ChemDraft's installer couldn't read the \
             downloaded package. Nothing was installed."
        );
        assert_eq!(
            message(70),
            "ChemDraft 1.2.6 couldn't be installed: ChemDraft's installer couldn't copy the \
             package to /var/cache. Nothing was installed."
        );
        // dpkg's own failures, and a dpkg that did not finish, read as dpkg failures.
        assert_eq!(failure(2), UpdateFailure::PackageInstallFailed(Some(2)));
        assert_eq!(failure(71), UpdateFailure::PackageInstallFailed(None));
        assert_eq!(
            message(71),
            "dpkg couldn't install ChemDraft 1.2.6 (it was stopped). Install the .deb by hand \
             from the releases page: https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6"
        );
        // An unknown code is reported as is.
        assert_eq!(failure(200), UpdateFailure::PackageInstallFailed(Some(200)));
        // Every refusal reads the same whichever way it arrives.
        for code in 64..=72 {
            let refusal = RootRefusal::from_exit_code(code).unwrap();
            assert_eq!(
                failure_message(&UpdateFailure::Refused(refusal), Some("1.2.6")),
                message(code),
                "{code}"
            );
        }
    }

    // ---- The shipped classifiers, with the plugin's real `Error` values ------------------------

    #[test]
    fn check_errors_are_classified_from_the_plugins_own_variants() {
        use tauri_plugin_updater::Error;
        let json = serde_json::from_str::<serde_json::Value>("{").unwrap_err();
        let json_text = json.to_string();
        let semver = "one.two".parse::<semver::Version>().unwrap_err();
        let semver_text = semver.to_string();
        assert_eq!(
            classify_check_error(&Error::ReleaseNotFound),
            UpdateFailure::FeedNotFound
        );
        assert_eq!(
            classify_check_error(&Error::Serialization(json)),
            UpdateFailure::FeedUnreadable(json_text)
        );
        assert_eq!(
            classify_check_error(&Error::Semver(semver)),
            UpdateFailure::FeedUnreadable(semver_text)
        );
        assert_eq!(
            classify_check_error(&Error::TargetNotFound("linux-x86_64-deb".into())),
            UpdateFailure::FeedHasNoPackage(vec!["linux-x86_64-deb".into()])
        );
        assert_eq!(
            classify_check_error(&Error::TargetsNotFound(vec![
                "linux-x86_64-appimage".into(),
                "linux-x86_64".into()
            ])),
            UpdateFailure::FeedHasNoPackage(vec![
                "linux-x86_64-appimage".into(),
                "linux-x86_64".into()
            ])
        );
        assert_eq!(
            classify_check_error(&Error::InsecureTransportProtocol),
            UpdateFailure::CheckFailed(Error::InsecureTransportProtocol.to_string())
        );
        assert_eq!(
            failure_message(
                &classify_check_error(&Error::TargetNotFound("linux-x86_64-deb".into())),
                None
            ),
            "Couldn't check for updates: the update feed has no download for this package \
             (linux-x86_64-deb)."
        );
    }

    #[test]
    fn download_errors_are_classified_from_the_plugins_own_variants() {
        use tauri_plugin_updater::Error;
        let minisign = minisign_verify::Signature::decode("not a signature")
            .err()
            .unwrap();
        let base64 = {
            use base64::Engine;
            base64::engine::general_purpose::STANDARD
                .decode("!!!")
                .unwrap_err()
        };
        for error in [
            Error::Minisign(minisign),
            Error::Base64(base64),
            Error::SignatureUtf8("x".into()),
        ] {
            assert_eq!(
                classify_download_error(&error),
                UpdateFailure::SignatureRejected,
                "{error:?}"
            );
        }
        assert_eq!(
            classify_download_error(&Error::Network(
                "Download request failed with status: 404 Not Found".into()
            )),
            UpdateFailure::DownloadFailed(
                "Download request failed with status: 404 Not Found".into()
            )
        );
        let io = Error::Io(std::io::Error::other("disk full"));
        assert_eq!(
            classify_download_error(&io),
            UpdateFailure::DownloadFailed("disk full".into())
        );
    }

    #[test]
    fn download_and_install_is_refused_in_two_steps() {
        assert_eq!(
            TWO_STEP_MESSAGE,
            "ChemDraft installs updates in two steps; download first, then install."
        );
    }

    // ---- The AppImage replacement ----------------------------------------------------------

    #[cfg(unix)]
    fn appimage_folder(name: &str) -> PathBuf {
        let mut random = [0_u8; 6];
        getrandom::fill(&mut random).unwrap();
        let suffix: String = random.iter().map(|b| format!("{b:02x}")).collect();
        let folder = std::env::temp_dir().join(format!("chemdraft-appimage-test-{name}-{suffix}"));
        std::fs::create_dir(&folder).unwrap();
        // Canonical, so paths compare equal to what the replacement resolves (macOS's /var is a
        // symlink to /private/var).
        std::fs::canonicalize(folder).unwrap()
    }

    #[cfg(unix)]
    fn entries(folder: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(folder)
            .unwrap()
            .map(|entry| entry.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[cfg(unix)]
    fn mode(path: &Path) -> u32 {
        use std::os::unix::fs::PermissionsExt;
        std::fs::metadata(path).unwrap().permissions().mode() & 0o7777
    }

    #[cfg(unix)]
    fn set_mode(path: &Path, mode: u32) {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode)).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_appimage_is_replaced_whole_and_keeps_its_mode() {
        let folder = appimage_folder("replace");
        let appimage = folder.join("ChemDraft.AppImage");
        std::fs::write(&appimage, b"old image").unwrap();
        set_mode(&appimage, 0o750);
        assert_eq!(replace_file_atomically(&appimage, b"new image"), Ok(()));
        assert_eq!(std::fs::read(&appimage).unwrap(), b"new image");
        assert_eq!(mode(&appimage), 0o750);
        // No temporary file is left beside it.
        assert_eq!(entries(&folder), ["ChemDraft.AppImage"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_symlinked_appimage_keeps_its_symlink_and_the_target_is_replaced() {
        let folder = appimage_folder("symlink");
        let real = folder.join("ChemDraft_1.2.5_amd64.AppImage");
        let link = folder.join("ChemDraft.AppImage");
        std::fs::write(&real, b"old image").unwrap();
        set_mode(&real, 0o755);
        std::os::unix::fs::symlink(&real, &link).unwrap();
        assert_eq!(replace_file_atomically(&link, b"new image"), Ok(()));
        assert!(std::fs::symlink_metadata(&link)
            .unwrap()
            .file_type()
            .is_symlink());
        assert_eq!(std::fs::read_link(&link).unwrap(), real);
        assert_eq!(std::fs::read(&real).unwrap(), b"new image");
        assert_eq!(mode(&real), 0o755);
        assert_eq!(
            entries(&folder),
            ["ChemDraft.AppImage", "ChemDraft_1.2.5_amd64.AppImage"]
        );
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_read_only_folder_says_so_and_leaves_the_appimage_alone() {
        let folder = appimage_folder("read-only");
        let appimage = folder.join("ChemDraft.AppImage");
        std::fs::write(&appimage, b"old image").unwrap();
        set_mode(&folder, 0o555);
        let outcome = replace_file_atomically(&appimage, b"new image");
        set_mode(&folder, 0o755);
        // Root ignores folder permissions; the check only means something for a user.
        // SAFETY: geteuid has no preconditions.
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(
                outcome,
                Err(UpdateFailure::FolderNotWritable(appimage.clone()))
            );
            assert_eq!(std::fs::read(&appimage).unwrap(), b"old image");
            assert_eq!(entries(&folder), ["ChemDraft.AppImage"]);
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_failure_half_way_leaves_the_original_byte_for_byte() {
        let folder = appimage_folder("half-way");
        let appimage = folder.join("ChemDraft.AppImage");
        let original: Vec<u8> = (0..=255).cycle().take(64 * 1024).collect();
        std::fs::write(&appimage, &original).unwrap();
        set_mode(&appimage, 0o755);
        let outcome = replace_file_with(&appimage, b"new image bytes", |file, bytes| {
            std::io::Write::write_all(file, &bytes[..4])?;
            Err(std::io::Error::other("disk full"))
        });
        assert_eq!(
            outcome,
            Err(UpdateFailure::InstallFailed("disk full".into()))
        );
        assert_eq!(std::fs::read(&appimage).unwrap(), original);
        assert_eq!(mode(&appimage), 0o755);
        assert_eq!(entries(&folder), ["ChemDraft.AppImage"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_appimage_or_a_folder_is_not_replaced() {
        let folder = appimage_folder("missing");
        assert!(matches!(
            replace_file_atomically(&folder.join("gone.AppImage"), b"new"),
            Err(UpdateFailure::InstallFailed(_))
        ));
        assert!(matches!(
            replace_file_atomically(&folder, b"new"),
            Err(UpdateFailure::InstallFailed(_))
        ));
        assert!(entries(&folder).is_empty());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    // ---- The AppImage folder check before a download ----------------------------------------

    #[test]
    fn only_an_appimage_whose_folder_refuses_a_new_file_is_stopped_before_the_download() {
        let appimage = Path::new(APPIMAGE);
        let not_writable = UpdateFailure::FolderNotWritable(appimage.to_path_buf());
        // The decision: a folder that isn't writable stops the update before anything is fetched.
        assert_eq!(
            check_before_download(UpdatePackage::AppImage, Some(appimage), |path| {
                assert_eq!(path, appimage);
                Err(not_writable.clone())
            }),
            Err(not_writable.clone())
        );
        assert_eq!(
            check_before_download(UpdatePackage::AppImage, Some(appimage), |_| Ok(())),
            Ok(())
        );
        // Any other probe failure is the install step's to report, with its own cause.
        assert_eq!(
            check_before_download(UpdatePackage::AppImage, Some(appimage), |_| Err(
                UpdateFailure::InstallFailed("couldn't find it".into())
            )),
            Ok(())
        );
        // The .deb, an unsupported run and an AppImage without $APPIMAGE are never probed.
        for (package, path) in [
            (UpdatePackage::Deb, Some(appimage)),
            (UpdatePackage::Unsupported, Some(appimage)),
            (UpdatePackage::AppImage, None),
        ] {
            assert_eq!(
                check_before_download(package, path, |_| panic!("probed {package:?}")),
                Ok(())
            );
        }
        // The probe runs on a blocking thread: its result comes through as it is, and a thread that
        // stopped unexpectedly lets the download go ahead, like any other probe failure.
        assert_eq!(
            check_before_download_finished::<String>(Ok(Err(not_writable.clone()))),
            Err(not_writable.clone())
        );
        assert_eq!(check_before_download_finished::<String>(Ok(Ok(()))), Ok(()));
        assert_eq!(
            check_before_download_finished(Err("the blocking task panicked")),
            Ok(())
        );
        // What the user reads, right away: the existing message, with the release link.
        assert_eq!(
            failure_message(&not_writable, Some("1.2.6")),
            format!(
                "ChemDraft couldn't replace {}: the folder isn't writable. Download 1.2.6 from the \
                 releases page: https://github.com/jgassens/ChemDraft/releases/tag/v1.2.6",
                appimage.display()
            )
        );
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_probe_writes_nothing_that_stays_and_finds_a_writable_folder() {
        let folder = appimage_folder("probe-ok");
        let appimage = folder.join("ChemDraft.AppImage");
        std::fs::write(&appimage, b"old image").unwrap();
        set_mode(&appimage, 0o755);
        assert_eq!(probe_appimage_folder(&appimage), Ok(()));
        assert_eq!(
            check_before_download(
                UpdatePackage::AppImage,
                Some(&appimage),
                probe_appimage_folder
            ),
            Ok(())
        );
        assert_eq!(std::fs::read(&appimage).unwrap(), b"old image");
        assert_eq!(mode(&appimage), 0o755);
        assert_eq!(entries(&folder), ["ChemDraft.AppImage"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_probe_finds_a_read_only_folder_as_the_replacement_would() {
        let folder = appimage_folder("probe-read-only");
        let appimage = folder.join("ChemDraft.AppImage");
        std::fs::write(&appimage, b"old image").unwrap();
        set_mode(&folder, 0o555);
        let probed = probe_appimage_folder(&appimage);
        let checked = check_before_download(
            UpdatePackage::AppImage,
            Some(&appimage),
            probe_appimage_folder,
        );
        let replaced = replace_file_atomically(&appimage, b"new image");
        set_mode(&folder, 0o755);
        // Root ignores folder permissions; the check only means something for a user.
        // SAFETY: geteuid has no preconditions.
        if unsafe { libc::geteuid() } != 0 {
            let not_writable = Err(UpdateFailure::FolderNotWritable(appimage.clone()));
            assert_eq!(probed, not_writable);
            assert_eq!(checked, not_writable);
            // The probe and the replacement agree.
            assert_eq!(replaced, not_writable);
        }
        assert_eq!(std::fs::read(&appimage).unwrap(), b"old image");
        assert_eq!(entries(&folder), ["ChemDraft.AppImage"]);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn the_folder_probe_follows_a_symlinked_appimage_to_the_real_files_folder() {
        let links = appimage_folder("probe-links");
        let images = appimage_folder("probe-images");
        let real = images.join("ChemDraft_1.2.5_amd64.AppImage");
        let link = links.join("ChemDraft.AppImage");
        std::fs::write(&real, b"old image").unwrap();
        std::os::unix::fs::symlink(&real, &link).unwrap();
        // The real file's folder is read-only, the symlink's is not: the update is stopped, and
        // the message names the real file, the one that would be replaced.
        set_mode(&images, 0o555);
        let behind_read_only = probe_appimage_folder(&link);
        set_mode(&images, 0o755);
        // The other way round: a read-only folder holding only the symlink does not matter.
        set_mode(&links, 0o555);
        let link_in_read_only = probe_appimage_folder(&link);
        set_mode(&links, 0o755);
        // SAFETY: geteuid has no preconditions.
        if unsafe { libc::geteuid() } != 0 {
            assert_eq!(
                behind_read_only,
                Err(UpdateFailure::FolderNotWritable(real.clone()))
            );
        }
        assert_eq!(link_in_read_only, Ok(()));
        assert_eq!(entries(&images), ["ChemDraft_1.2.5_amd64.AppImage"]);
        assert_eq!(entries(&links), ["ChemDraft.AppImage"]);
        std::fs::remove_dir_all(&links).unwrap();
        std::fs::remove_dir_all(&images).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn a_missing_appimage_is_left_to_the_install_step() {
        let folder = appimage_folder("probe-missing");
        let gone = folder.join("gone.AppImage");
        assert!(matches!(
            probe_appimage_folder(&gone),
            Err(UpdateFailure::InstallFailed(_))
        ));
        assert_eq!(
            check_before_download(UpdatePackage::AppImage, Some(&gone), probe_appimage_folder),
            Ok(())
        );
        assert!(entries(&folder).is_empty());
        std::fs::remove_dir_all(&folder).unwrap();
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
        assert!(typescript.contains(&format!(
            "SIGNED_VERSION_MESSAGE =\n  \"{SIGNED_VERSION_MESSAGE}\""
        )));
    }

    #[test]
    fn the_webview_recognizes_the_plugins_signed_version_errors_on_windows() {
        // On Windows the download is the plugin's own, so these errors reach the webview as their
        // Display text; appUpdates.ts lists the start of each and shows SIGNED_VERSION_MESSAGE.
        use tauri_plugin_updater::Error;
        let typescript = include_str!("../../src/appUpdates.ts");
        for (error, start) in [
            (
                Error::MissingSignedVersion,
                "The update signature does not specify the version it was signed for",
            ),
            (
                Error::SignedVersionMismatch {
                    signed: "1.2.5".into(),
                    announced: "1.2.6".into(),
                },
                "The update was signed for version ",
            ),
        ] {
            let text = error.to_string();
            assert!(
                text.starts_with(start),
                "{text:?} must start with {start:?}"
            );
            assert!(
                typescript.contains(&format!("\"{start}\"")),
                "appUpdates.ts must list {start:?}"
            );
        }
    }

    // ---- Signatures bound to their version -------------------------------------------------
    //
    // tests/fixtures/updater-signature was made by the real Tauri CLI 2.11.5 with a throwaway key
    // (only its public key is kept): `tauri signer sign --app-version 1.2.3 package.bin`, then the
    // same without `--app-version`. Checked here with minisign-verify 0.2.5, as the plugin checks,
    // and the plugin's own trusted-comment rule.

    /// tauri-plugin-updater 2.12.0's `signed_version` (updater.rs), line for line.
    fn signed_version(trusted_comment: &str) -> Option<&str> {
        trusted_comment
            .split('\t')
            .find_map(|field| field.strip_prefix("version:"))
    }

    /// tauri-plugin-updater 2.12.0's `verify_signed_version` with `requireSignedVersion` on.
    fn verify_signed_version(
        trusted_comment: &str,
        announced: &str,
    ) -> Result<(), tauri_plugin_updater::Error> {
        use tauri_plugin_updater::Error;
        let Some(signed) = signed_version(trusted_comment) else {
            return Err(Error::MissingSignedVersion);
        };
        let matches = match (
            semver::Version::parse(signed.trim_start_matches('v')),
            semver::Version::parse(announced.trim_start_matches('v')),
        ) {
            (Ok(signed), Ok(announced)) => signed == announced,
            _ => signed == announced,
        };
        if matches {
            Ok(())
        } else {
            Err(Error::SignedVersionMismatch {
                signed: signed.into(),
                announced: announced.into(),
            })
        }
    }

    fn fixture_signature(text: &str) -> minisign_verify::Signature {
        use base64::Engine;
        let decoded = base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .expect("the fixture is Tauri's base64 envelope");
        minisign_verify::Signature::decode(&String::from_utf8(decoded).unwrap())
            .expect("a minisign signature")
    }

    #[test]
    fn a_real_cli_signature_carries_its_version_by_the_plugins_rule() {
        use base64::Engine;
        let package = include_bytes!("../tests/fixtures/updater-signature/package.bin");
        let public_key = minisign_verify::PublicKey::decode(
            &String::from_utf8(
                base64::engine::general_purpose::STANDARD
                    .decode(
                        include_str!("../tests/fixtures/updater-signature/throwaway-key.pub")
                            .trim(),
                    )
                    .unwrap(),
            )
            .unwrap(),
        )
        .expect("the throwaway public key");

        let versioned = fixture_signature(include_str!(
            "../tests/fixtures/updater-signature/package.bin.versioned.sig"
        ));
        public_key
            .verify(package, &versioned, true)
            .expect("the CLI's signature verifies");
        assert_eq!(signed_version(versioned.trusted_comment()), Some("1.2.3"));
        assert!(versioned.trusted_comment().ends_with("\tversion:1.2.3"));
        assert!(verify_signed_version(versioned.trusted_comment(), "1.2.3").is_ok());
        for other in ["1.2.2", "1.2.4", "1.3.0"] {
            let error = verify_signed_version(versioned.trusted_comment(), other).unwrap_err();
            assert_eq!(
                classify_download_error(&error),
                UpdateFailure::SignedVersionRejected,
                "{other}"
            );
        }
        // The version is inside the signed comment: other bytes, or another key, fail first.
        assert!(public_key.verify(b"other bytes", &versioned, true).is_err());

        let unversioned = fixture_signature(include_str!(
            "../tests/fixtures/updater-signature/package.bin.unversioned.sig"
        ));
        public_key
            .verify(package, &unversioned, true)
            .expect("the CLI's signature verifies");
        assert_eq!(signed_version(unversioned.trusted_comment()), None);
        let error = verify_signed_version(unversioned.trusted_comment(), "1.2.3").unwrap_err();
        assert!(matches!(
            error,
            tauri_plugin_updater::Error::MissingSignedVersion
        ));
        assert_eq!(
            failure_message(&classify_download_error(&error), Some("1.2.3")),
            SIGNED_VERSION_MESSAGE
        );
    }

    #[test]
    fn the_signed_version_is_the_first_version_field_and_nothing_else() {
        assert_eq!(
            signed_version("timestamp:1\tfile:a.deb\tversion:1.2.6"),
            Some("1.2.6")
        );
        assert_eq!(signed_version("timestamp:1\tfile:a.deb"), None);
        assert_eq!(signed_version("timestamp:1\tfile:app-version:2.deb"), None);
        assert_eq!(
            signed_version("version:1.2.6\tversion:9.9.9"),
            Some("1.2.6")
        );
    }
}
