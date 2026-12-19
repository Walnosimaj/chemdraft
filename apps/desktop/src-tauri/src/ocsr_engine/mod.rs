mod install;
mod pins;
mod platform;
mod process;
mod progress;
mod protocol;
mod receipt;
mod requirements;
mod upgrade;

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, TryLockError};
use std::time::{Duration, Instant};

use std::borrow::Cow;

use crate::local_engine::EngineSpec;
use base64::Engine;
use image::ImageFormat;
use serde::Serialize;
use tauri::ipc::{Channel, JavaScriptChannelId};
use tauri::{Manager, Runtime};

use install::{InstallPaths, RunningChild, SystemInstallIo};
use platform::EnginePlatform;
use process::{KillSwitch, LaunchPaths, ProcessError, ProcessManager, RecognitionProgress};
use protocol::{RecognitionAgreement, RecognitionWarning, RecognizedAtom, RecognizedBond};
use receipt::{LegacyReceiptV1, ReceiptRead};
use upgrade::{ModelPin, UpgradeError};

const MAX_IMAGE_BYTES: usize = 25 * 1024 * 1024;
static NEXT_TEMP_IMAGE: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum EngineState {
    NotInstalled,
    Installing,
    Installed,
    Broken,
    Unsupported,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledEngine {
    pub uv_version: String,
    pub python_version: String,
    pub molscribe_commit: String,
    pub model_sha256: String,
    pub installed_at: String,
    pub disk_bytes: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcsrEngineStatus {
    pub state: EngineState,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub installed: Option<InstalledEngine>,
    pub required_disk_bytes: u64,
    pub free_disk_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// While `installing`: the latest progress event, so a window that did not start the install
    /// (or was closed and reopened) can show where it is instead of offering Install again.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub progress: Option<InstallProgress>,
    /// While `installing`: milliseconds since the install started.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub install_elapsed_ms: Option<u64>,
    /// While `installing`: true when what runs is the one-time check of an engine that is already
    /// on disk (`begin_receipt_upgrade`), not a download. A recognition waits for it with its own
    /// progress indicator instead of opening the install dialog. Omitted when false.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub engine_check: bool,
}

pub use crate::local_engine::{InstallError, InstallErrorCode, InstallPhase, InstallProgress};

impl InstallError {
    fn cancelled() -> Self {
        Self {
            code: InstallErrorCode::Cancelled,
            message: "MolScribe installation was canceled.".to_string(),
        }
    }

    fn failed_io(error: std::io::Error) -> Self {
        Self::failed(format!("OCSR installation failed: {error}"))
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub enum RecognitionErrorCode {
    InvalidImage,
    RecognitionFailed,
    EngineCrashed,
    Timeout,
    Busy,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecognitionEngine {
    pub name: &'static str,
    pub molscribe_commit: &'static str,
    pub model_sha256: &'static str,
}

// One value per recognition, built once and serialized straight to the webview: boxing the
// recognized variant to shrink the others would buy nothing.
#[allow(clippy::large_enum_variant)]
#[derive(Debug, Serialize)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum RecognitionResponse {
    Recognized {
        smiles: String,
        molfile: String,
        confidence: Option<f64>,
        atoms: Vec<RecognizedAtom>,
        bonds: Vec<RecognizedBond>,
        agreement: RecognitionAgreement,
        elapsed_ms: u64,
        /// What the reviewer must be told about this reading (validated sidecar warnings, such as
        /// a stereo mark dropped at an abbreviation). Empty when there is nothing to say.
        warnings: Vec<RecognitionWarning>,
        engine: RecognitionEngine,
    },
    NotInstalled,
    Failed {
        code: RecognitionErrorCode,
        message: String,
    },
    /// The user cancelled this recognition (`ocsr_recognize_cancel`). Never sent for a stop the
    /// app made itself (exit, install, uninstall), which stays an `engineCrashed` failure.
    Cancelled,
}

/// The running install's start time and latest progress, read by `ocsr_engine_status`.
struct InstallSnapshot {
    started: Instant,
    progress: Option<InstallProgress>,
    /// The one-time in-place check of an installed engine, not a download.
    engine_check: bool,
}

pub struct OcsrEngineState {
    installing: Arc<AtomicBool>,
    cancel_install: Arc<AtomicBool>,
    install_snapshot: Arc<Mutex<Option<InstallSnapshot>>>,
    /// The uv child a running install is waiting on, killed as a tree at app exit.
    install_child: Arc<RunningChild>,
    /// Held while anything creates or deletes the `ocsr-engine*` trees (an install, an uninstall,
    /// the startup sweep of stale staging), so none of them deletes what another is writing.
    pub(crate) registry: crate::local_engine::EngineRegistry,
    stop_reaper: Arc<AtomicBool>,
    shut_down: AtomicBool,
    request_gate: Arc<Mutex<()>>,
    /// Held by a recognition for its whole length (up to `process::REQUEST_TIMEOUT`).
    process: Arc<Mutex<ProcessManager>>,
    /// Kills the sidecar without `process`'s lock; see `process::KillSwitch`.
    sidecar_kill: KillSwitch,
    /// Bumped by every `ocsr_recognize_cancel`. A recognition reads it when it starts; a different
    /// value later means the user cancelled that recognition (see `cancel_recognition`).
    recognition_cancels: Arc<AtomicU64>,
    /// Set when the in-place receipt upgrade (`upgrade.rs`) refused the installed engine, so status
    /// reports it without checking again: the check hashes the model (about 190 MB, or 1.1 GB for
    /// an engine that holds the float32 model). Holds the plain text
    /// the user sees. Cleared by an install or uninstall.
    upgrade_refused: Arc<Mutex<Option<String>>>,
}

impl Default for OcsrEngineState {
    fn default() -> Self {
        Self::with_process_manager(ProcessManager::system())
    }
}

impl OcsrEngineState {
    fn with_process_manager(manager: ProcessManager) -> Self {
        Self {
            installing: Arc::new(AtomicBool::new(false)),
            cancel_install: Arc::new(AtomicBool::new(false)),
            install_snapshot: Arc::new(Mutex::new(None)),
            install_child: Arc::default(),
            registry: crate::local_engine::EngineRegistry::default(),
            stop_reaper: Arc::new(AtomicBool::new(false)),
            shut_down: AtomicBool::new(false),
            request_gate: Arc::new(Mutex::new(())),
            sidecar_kill: manager.kill_switch(),
            recognition_cancels: Arc::new(AtomicU64::new(0)),
            process: Arc::new(Mutex::new(manager)),
            upgrade_refused: Arc::new(Mutex::new(None)),
        }
    }

    pub fn start_idle_reaper(&self) {
        crate::local_engine::process::start_idle_reaper(
            self.stop_reaper.clone(),
            self.process.clone(),
        );
    }

    /// Removes the staging trees a quit or crash mid-install left behind (see
    /// `install::remove_stale_staging`), on a background thread: a partial tree can be gigabytes.
    /// An install or uninstall started meanwhile waits for it on the staging lock.
    pub fn remove_stale_staging<R: Runtime>(&self, app: &tauri::AppHandle<R>) {
        let (Ok(paths), Ok(platform)) = (install_paths(app), platform::current()) else {
            return;
        };
        let staging = self.registry.staging.clone();
        let installing = self.installing.clone();
        let cancel = self.cancel_install.clone();
        let running = self.install_child.clone();
        std::thread::spawn(move || {
            let _staging = lock_ignoring_poison(&staging);
            // An install that has started but not yet reached the staging lock is about to
            // replace the staging tree itself; leave the disk to it.
            if installing.load(Ordering::SeqCst) {
                return;
            }
            let io = SystemInstallIo::offline(running);
            for path in install::remove_stale_staging(&paths, platform.as_ref(), &io, &cancel) {
                eprintln!(
                    "[chemdraft ocsr] removed {} left by an interrupted install",
                    path.display()
                );
            }
        });
    }

    /// App exit. Runs on the main thread from several teardown events, so it is idempotent and
    /// never waits for a recognition or an install: it raises the install's cancel flag, kills
    /// the install's uv process tree, and kills the sidecar (stopping it gracefully only when no
    /// recognition holds it). The staging tree an install leaves is removed at the next launch.
    pub fn shutdown(&self) {
        if self.shut_down.swap(true, Ordering::SeqCst) {
            return;
        }
        self.stop_reaper.store(true, Ordering::SeqCst);
        self.cancel_install.store(true, Ordering::SeqCst);
        self.install_child.kill_tree();
        match self.process.try_lock() {
            Ok(mut manager) => manager.stop(),
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner().stop(),
            Err(TryLockError::WouldBlock) => self.sidecar_kill.kill_now(),
        }
    }

    /// A forced exit (lib.rs's exit watchdog): kill an install's uv tree and the sidecar at once,
    /// then the usual shutdown. Neither child is tied to ChemDraft's lifetime (own process group, no
    /// job object). `shutdown` runs once, and on the main thread it may be asking the sidecar to
    /// quit; then the sidecar has been sent Shutdown and loses its stdin with this process, so it
    /// ends either way.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn kill_for_forced_exit(&self) {
        self.cancel_install.store(true, Ordering::SeqCst);
        self.install_child.kill_tree();
        self.sidecar_kill.kill_now();
        self.shutdown();
    }

    /// Stops the sidecar before its files are replaced or deleted. Blocking, but never on a
    /// recognition: a running one is killed, which releases the manager within milliseconds.
    /// Call it off the main thread.
    fn stop_sidecar_blocking(process: &Mutex<ProcessManager>, kill: &KillSwitch) {
        crate::local_engine::process::stop_sidecar_blocking(process, kill);
    }
}

impl Drop for OcsrEngineState {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[tauri::command]
pub fn ocsr_engine_status<R: Runtime>(
    app: tauri::AppHandle<R>,
    state: tauri::State<'_, OcsrEngineState>,
) -> OcsrEngineStatus {
    status_impl(&app, &state)
}

#[tauri::command]
pub async fn ocsr_engine_install<R: Runtime>(
    app: tauri::AppHandle<R>,
    on_progress: Channel<InstallProgress>,
) -> Result<OcsrEngineStatus, InstallError> {
    let paths = install_paths(&app)?;
    let platform = platform::current().map_err(InstallError::unsupported)?;
    let disk_path = existing_ancestor(&paths.app_data);
    let free = platform::free_disk_bytes(&disk_path).map_err(InstallError::failed)?;
    let state = app.state::<OcsrEngineState>();
    if state
        .installing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err(InstallError::failed(
            "A MolScribe installation is already running.",
        ));
    }
    state.cancel_install.store(false, Ordering::SeqCst);
    let snapshot = state.install_snapshot.clone();
    *lock_ignoring_poison(&snapshot) = Some(InstallSnapshot {
        started: Instant::now(),
        progress: None,
        engine_check: false,
    });
    let installing = state.installing.clone();
    let cancel = state.cancel_install.clone();
    let install_child = state.install_child.clone();
    let staging = state.registry.staging.clone();
    let process = state.process.clone();
    let sidecar_kill = state.sidecar_kill.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        struct ResetInstall(Arc<AtomicBool>, Arc<Mutex<Option<InstallSnapshot>>>);
        impl Drop for ResetInstall {
            fn drop(&mut self) {
                *lock_ignoring_poison(&self.1) = None;
                self.0.store(false, Ordering::SeqCst);
            }
        }
        let _reset = ResetInstall(installing, snapshot.clone());
        // A reinstall replaces the files a running sidecar was started from; recognition reports
        // `notInstalled` while `installing` is set, so nothing restarts it until the install ends.
        OcsrEngineState::stop_sidecar_blocking(&process, &sidecar_kill);
        let _staging = lock_ignoring_poison(&staging);
        let io = SystemInstallIo::new(install_child)?;
        // Every event updates the snapshot; the channel gets at most about four a second.
        let throttle = Mutex::new(progress::ProgressThrottle::new(progress::EMIT_INTERVAL));
        let reporter = move |progress: InstallProgress| {
            if let Some(current) = lock_ignoring_poison(&snapshot).as_mut() {
                current.progress = Some(progress.clone());
            }
            if lock_ignoring_poison(&throttle).admit(&progress, Instant::now()) {
                let _ = on_progress.send(progress);
            }
        };
        install::install(&paths, platform.as_ref(), &io, &cancel, &reporter, free)
    })
    .await
    .map_err(|error| InstallError::failed(format!("Could not schedule installation: {error}")))?;
    result?;
    let state = app.state::<OcsrEngineState>();
    *lock_ignoring_poison(&state.upgrade_refused) = None;
    Ok(status_impl(&app, &state))
}

#[tauri::command]
pub fn ocsr_engine_cancel_install(state: tauri::State<'_, OcsrEngineState>) {
    state.cancel_install.store(true, Ordering::SeqCst);
}

#[tauri::command]
pub async fn ocsr_engine_uninstall<R: Runtime>(app: tauri::AppHandle<R>) -> OcsrEngineStatus {
    let state = app.state::<OcsrEngineState>();
    state.cancel_install.store(true, Ordering::SeqCst);
    let paths = match install_paths(&app) {
        Ok(paths) => paths,
        Err(error) => return broken_status(0, error.message),
    };
    let installing = state.installing.clone();
    let staging = state.registry.staging.clone();
    let process = state.process.clone();
    let sidecar_kill = state.sidecar_kill.clone();
    let upgrade_refused = state.upgrade_refused.clone();
    // Waiting for the install, stopping the sidecar and deleting gigabytes all block, so none of
    // it runs on the async executor.
    // `Some(status)` names the directory that could not be removed.
    let failure = tauri::async_runtime::spawn_blocking(move || {
        while installing.load(Ordering::SeqCst) {
            std::thread::sleep(Duration::from_millis(50));
        }
        OcsrEngineState::stop_sidecar_blocking(&process, &sidecar_kill);
        let _staging = lock_ignoring_poison(&staging);
        *lock_ignoring_poison(&upgrade_refused) = None;
        // Rename-first, never an in-place delete: a quit mid-delete must not leave a
        // half-deleted `ocsr-engine/` behind (see `install::remove_engine_trees`).
        match install::remove_engine_trees(&paths) {
            Ok(()) => None,
            Err((path, error)) => Some(broken_status(
                free_disk_for(&paths.app_data),
                format!("Could not remove {}: {error}", path.display()),
            )),
        }
    })
    .await;
    match failure {
        Ok(None) => status_impl(&app, &app.state::<OcsrEngineState>()),
        Ok(Some(status)) => status,
        Err(error) => broken_status(0, format!("Could not schedule removal: {error}")),
    }
}

/// `on_progress` is optional so a caller that shows no progress need not create a channel (a
/// `Channel` argument cannot be optional itself, so the raw channel id is taken and bound to the
/// calling webview). It hears `starting` when the sidecar has to be launched and each reading the
/// sidecar announces, at most about four a second; the returned response is unchanged by it.
#[tauri::command]
pub async fn ocsr_recognize_image<R: Runtime>(
    app: tauri::AppHandle<R>,
    webview: tauri::Webview<R>,
    media_type: String,
    bytes_base64: String,
    on_progress: Option<JavaScriptChannelId>,
) -> RecognitionResponse {
    let state = app.state::<OcsrEngineState>();
    // Read before anything else, so a Cancel pressed at any point after the call was made counts.
    let cancels_at_start = state.recognition_cancels.load(Ordering::SeqCst);
    let on_progress: Option<Channel<RecognitionProgress>> =
        on_progress.map(|id| id.channel_on(webview));
    let status = status_impl(&app, &state);
    match status.state {
        // An unsupported platform has no engine installed; the status command says why.
        EngineState::NotInstalled | EngineState::Installing | EngineState::Unsupported => {
            return RecognitionResponse::NotInstalled
        }
        EngineState::Broken => {
            return failed(
                RecognitionErrorCode::EngineCrashed,
                status
                    .detail
                    .unwrap_or_else(|| "The MolScribe installation is unavailable.".to_string()),
            )
        }
        EngineState::Installed => {}
    }
    if !is_supported_media_type(&media_type) {
        return failed(
            RecognitionErrorCode::InvalidImage,
            format!("Unsupported image media type: {media_type}"),
        );
    }
    // Base64 carries 3 bytes per 4 characters; the bound can exceed the true size by up to two
    // padding bytes, so only a payload that cannot fit is rejected before decoding.
    if decoded_size_upper_bound(bytes_base64.len()) > MAX_IMAGE_BYTES + 2 {
        return failed(
            RecognitionErrorCode::InvalidImage,
            "The image exceeds the 25 MB limit.",
        );
    }
    let bytes = match base64::engine::general_purpose::STANDARD.decode(bytes_base64.as_bytes()) {
        Ok(bytes) if bytes.len() <= MAX_IMAGE_BYTES => bytes,
        Ok(_) => {
            return failed(
                RecognitionErrorCode::InvalidImage,
                "The image exceeds the 25 MB limit.",
            )
        }
        Err(error) => {
            return failed(
                RecognitionErrorCode::InvalidImage,
                format!("The image payload is not valid base64: {error}"),
            )
        }
    };
    let install_paths = match install_paths(&app) {
        Ok(paths) => paths,
        Err(error) => return failed(RecognitionErrorCode::EngineCrashed, error.message),
    };
    let sidecar = match resource_path(&app, "resources/ocsr/molscribe_sidecar.py") {
        Some(path) => path,
        None => {
            return failed(
                RecognitionErrorCode::EngineCrashed,
                "The MolScribe sidecar is not present in this build.",
            )
        }
    };
    let temp_dir = app
        .path()
        .temp_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let request_gate = state.request_gate.clone();
    let manager = state.process.clone();
    let cancels = state.recognition_cancels.clone();
    let installing = state.installing.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let Some(_request) = enter_request(&request_gate) else {
            return failed(
                RecognitionErrorCode::Busy,
                "MolScribe is already recognizing another image.",
            );
        };
        let (extension, bytes) = match prepare_image(&bytes) {
            Ok(prepared) => prepared,
            Err(message) => return failed(RecognitionErrorCode::InvalidImage, message),
        };
        let temp = match TempImage::write(&temp_dir, extension, &bytes) {
            Ok(temp) => temp,
            Err(error) => {
                return failed(
                    RecognitionErrorCode::InvalidImage,
                    format!("Could not prepare the image: {error}"),
                )
            }
        };
        let platform = match platform::current() {
            Ok(platform) => platform,
            Err(message) => return failed(RecognitionErrorCode::EngineCrashed, message),
        };
        let root = install_paths.final_dir();
        let select_launch =
            || select_engine_launch(&root, platform.as_ref(), &sidecar, &installing);
        let throttle = Mutex::new(progress::RecognitionThrottle::new(progress::EMIT_INTERVAL));
        let report = |event: RecognitionProgress| {
            if let Some(channel) = &on_progress {
                if lock_ignoring_poison(&throttle).admit(event, Instant::now()) {
                    let _ = channel.send(event);
                }
            }
        };
        run_recognition(
            &manager,
            platform.as_ref(),
            &select_launch,
            temp.path(),
            &cancels,
            cancels_at_start,
            &report,
        )
    })
    .await
    .unwrap_or_else(|error| {
        failed(
            RecognitionErrorCode::EngineCrashed,
            format!("Could not schedule recognition: {error}"),
        )
    })
}

/// Stops the running recognition at once: its sidecar is killed (and started again lazily by the
/// next recognition) and it answers `cancelled`. Main window only, like every OCSR command. A
/// Cancel with nothing running does nothing, and never touches an install or the one-time engine
/// check.
#[tauri::command]
pub fn ocsr_recognize_cancel(state: tauri::State<'_, OcsrEngineState>) {
    cancel_recognition(&state.recognition_cancels, &state.sidecar_kill);
}

/// The bump comes first: a recognition that has not yet begun its request finds the new value when
/// it does, and one already running is killed through the switch. Between them no request can slip
/// through (see `ProcessManager::recognize_with`).
fn cancel_recognition(cancels: &AtomicU64, kill: &KillSwitch) {
    crate::local_engine::process::cancel_request(cancels, kill);
}

/// How the sidecar is started, and the accepted model its `paths.model` file is.
struct EngineLaunch {
    paths: LaunchPaths,
    model: &'static pins::ModelArtifact,
}

/// How the sidecar is started for the engine at `root`, which holds `model`.
fn engine_launch(
    root: &Path,
    platform: &dyn EnginePlatform,
    sidecar: PathBuf,
    model: &'static pins::ModelArtifact,
) -> EngineLaunch {
    EngineLaunch {
        paths: LaunchPaths::for_engine(
            platform.venv_python(root),
            sidecar,
            root.join(model.filename),
        )
        .with_model_sha256(model.sha256),
        model,
    }
}

/// The launch for the engine installed at `root` as it is now, read by `run_recognition` under the
/// process manager's lock, right before a sidecar may be started. A recognition that passed the
/// status check just before an install began must not start a sidecar on a half-replaced engine:
/// once an install has set `installing` this answers `notInstalled`, and an install that sets it
/// later stops the sidecar (`stop_sidecar_blocking`, which waits for this lock) before it touches
/// any file. The model is the one the receipt names now, as its static pin (the file name never
/// comes from the receipt), and its files are checked again.
fn select_engine_launch(
    root: &Path,
    platform: &dyn EnginePlatform,
    sidecar: &Path,
    installing: &AtomicBool,
) -> Result<EngineLaunch, Box<RecognitionResponse>> {
    if installing.load(Ordering::SeqCst) {
        return Err(Box::new(RecognitionResponse::NotInstalled));
    }
    let Some(model) = install::installed_model(root) else {
        return Err(Box::new(failed(
            RecognitionErrorCode::EngineCrashed,
            "The MolScribe installation is unavailable.",
        )));
    };
    if let Err(error) = install::verify_layout_for(root, platform, model) {
        return Err(Box::new(failed(
            RecognitionErrorCode::EngineCrashed,
            error.message,
        )));
    }
    Ok(engine_launch(root, platform, sidecar.to_path_buf(), model))
}

/// One recognition on the blocking pool, after the request gate: the part of
/// `ocsr_recognize_image` that tests drive with a fake sidecar.
///
/// `select_launch` is called once the manager's lock is held (see `select_engine_launch`); an
/// error it returns is the answer. A warm sidecar that loaded a different model than the one
/// selected is stopped and a new one started (`ProcessManager` matches
/// `LaunchPaths::loaded_artifact`), so the hash in the answer is always the model that answered.
fn run_recognition(
    manager: &Mutex<ProcessManager>,
    platform: &dyn EnginePlatform,
    select_launch: &dyn Fn() -> Result<EngineLaunch, Box<RecognitionResponse>>,
    image: &Path,
    cancels: &AtomicU64,
    cancels_at_start: u64,
    report: &dyn Fn(RecognitionProgress),
) -> RecognitionResponse {
    let cancelled = || cancels.load(Ordering::SeqCst) != cancels_at_start;
    if cancelled() {
        return RecognitionResponse::Cancelled;
    }
    let mut process = lock_ignoring_poison(manager);
    let launch = match select_launch() {
        Ok(launch) => launch,
        Err(response) => return *response,
    };
    let result = match process.recognize_reporting_loaded(
        platform,
        &launch.paths,
        image,
        process::REQUEST_TIMEOUT,
        report,
        &cancelled,
    ) {
        // The manager reports what the answering process loaded, taken when it answered (a stop
        // racing the answer clears the manager's own record but not this); an answer is labelled
        // only with that.
        Ok((payload, answered_by)) => {
            if !answered_by_launch(answered_by.as_deref(), &launch.paths) {
                process.stop();
                return failed(
                    RecognitionErrorCode::EngineCrashed,
                    "The MolScribe engine that answered was not started from the installed model.",
                );
            }
            Ok(payload)
        }
        Err(error) => Err(error),
    };
    match result {
        Ok(payload) => RecognitionResponse::Recognized {
            smiles: payload.smiles,
            molfile: payload.molfile,
            confidence: payload.confidence,
            atoms: payload.atoms,
            bonds: payload.bonds,
            agreement: payload.agreement,
            elapsed_ms: payload.elapsed_ms,
            warnings: payload.warnings,
            engine: RecognitionEngine {
                name: "MolScribe",
                molscribe_commit: pins::MOLSCRIBE_COMMIT,
                model_sha256: launch.model.sha256,
            },
        },
        Err(ProcessError::InvalidImage(message)) => {
            failed(RecognitionErrorCode::InvalidImage, message)
        }
        Err(ProcessError::RecognitionFailed(message)) => {
            failed(RecognitionErrorCode::RecognitionFailed, message)
        }
        Err(ProcessError::Crashed(message)) => failed(RecognitionErrorCode::EngineCrashed, message),
        Err(ProcessError::Timeout) => failed(RecognitionErrorCode::Timeout, timeout_message()),
        Err(ProcessError::Cancelled) if cancelled() => RecognitionResponse::Cancelled,
        Err(ProcessError::Cancelled) => failed(
            RecognitionErrorCode::EngineCrashed,
            "MolScribe was stopped before it finished, because the app is quitting or the \
                 engine is being reinstalled or removed.",
        ),
    }
}

/// Whether a process that reported `answered_by` (its `LaunchPaths::loaded_artifact`, as recorded
/// when it answered) was started from the launch `paths` selected.
fn answered_by_launch(answered_by: Option<&str>, paths: &LaunchPaths) -> bool {
    answered_by == Some(paths.loaded_artifact().as_str())
}

fn status_impl<R: Runtime>(app: &tauri::AppHandle<R>, state: &OcsrEngineState) -> OcsrEngineStatus {
    let paths = match install_paths(app) {
        Ok(paths) => paths,
        Err(error) => return broken_status(0, error.message),
    };
    let free = free_disk_for(&paths.app_data);
    let platform = match platform::current() {
        Ok(platform) => platform,
        Err(detail) => {
            return OcsrEngineStatus {
                state: EngineState::Unsupported,
                installed: None,
                required_disk_bytes: pins::REQUIRED_DISK_BYTES,
                free_disk_bytes: free,
                detail: Some(detail),
                progress: None,
                install_elapsed_ms: None,
                engine_check: false,
            }
        }
    };
    let root = paths.final_dir();
    engine_status_at(&root, platform.as_ref(), free, state, |legacy| {
        let requirements = paths.requirements.clone();
        let upgrade_root = root.clone();
        let install_child = state.install_child.clone();
        begin_receipt_upgrade(state, move |cancel| {
            // A status call that raced the end of an earlier check finds the receipt rewritten.
            let receipt_path = upgrade_root.join(install::RECEIPT_FILE);
            if matches!(
                receipt::read_receipt(&receipt_path),
                Ok(ReceiptRead::Current(_))
            ) {
                return Ok(());
            }
            let platform = platform::current().map_err(UpgradeError::Mismatch)?;
            let requirements = fs::read(&requirements).map_err(|error| {
                UpgradeError::Mismatch(format!("could not read the bundled lock: {error}"))
            })?;
            let io = SystemInstallIo::new(install_child)
                .map_err(|error| UpgradeError::Mismatch(error.message))?;
            upgrade::upgrade_legacy_receipt(
                &upgrade_root,
                platform.as_ref(),
                &legacy,
                &requirements,
                &ModelPin::pinned(),
                &io,
                cancel,
            )
            .map(|_| ())
        });
    })
}

/// Status for the engine at `root`. A receipt from an older ChemDraft is handed to
/// `start_upgrade`, once: while the check runs, status reports `installing` (phase `verifying`),
/// and afterwards either the rewritten receipt or the remembered refusal answers without checking
/// again.
fn engine_status_at(
    root: &Path,
    platform: &dyn EnginePlatform,
    free: u64,
    state: &OcsrEngineState,
    start_upgrade: impl FnOnce(LegacyReceiptV1),
) -> OcsrEngineStatus {
    if state.installing.load(Ordering::SeqCst) {
        return installing_status(state, free);
    }
    if !root.exists() {
        return OcsrEngineStatus {
            state: EngineState::NotInstalled,
            installed: None,
            required_disk_bytes: pins::REQUIRED_DISK_BYTES,
            free_disk_bytes: free,
            detail: None,
            progress: None,
            install_elapsed_ms: None,
            engine_check: false,
        };
    }
    let receipt = match receipt::read_receipt(&root.join(install::RECEIPT_FILE)) {
        Ok(ReceiptRead::Current(receipt)) => receipt,
        Ok(ReceiptRead::Legacy(legacy)) => {
            if let Some(detail) = lock_ignoring_poison(&state.upgrade_refused).clone() {
                return broken_status(free, detail);
            }
            start_upgrade(legacy);
            return installing_status(state, free);
        }
        Err(error) => {
            eprintln!("[chemdraft ocsr] {error}");
            return broken_status(free, error.plain_message());
        }
    };
    // The model is matched as a whole to one accepted artifact; its file name and size come from
    // that artifact, never from the receipt.
    let model = match receipt.model_artifact() {
        Some(model) if receipt.matches_pins(platform) => model,
        _ => return broken_status(free, upgrade::ENGINE_NEEDS_UPDATE),
    };
    if let Err(error) = install::verify_layout_for(root, platform, model) {
        return broken_status(free, error.message);
    }
    OcsrEngineStatus {
        state: EngineState::Installed,
        installed: Some(InstalledEngine {
            uv_version: receipt.uv_version,
            python_version: receipt.python_version,
            molscribe_commit: receipt.molscribe_commit,
            model_sha256: model.sha256.to_string(),
            installed_at: receipt.installed_at,
            disk_bytes: receipt.disk_bytes,
        }),
        required_disk_bytes: pins::REQUIRED_DISK_BYTES,
        free_disk_bytes: free,
        detail: None,
        progress: None,
        install_elapsed_ms: None,
        engine_check: false,
    }
}

fn installing_status(state: &OcsrEngineState, free: u64) -> OcsrEngineStatus {
    let (progress, install_elapsed_ms, engine_check) =
        match lock_ignoring_poison(&state.install_snapshot).as_ref() {
            Some(snapshot) => (
                snapshot.progress.clone(),
                Some(u64::try_from(snapshot.started.elapsed().as_millis()).unwrap_or(u64::MAX)),
                snapshot.engine_check,
            ),
            None => (None, None, false),
        };
    OcsrEngineStatus {
        state: EngineState::Installing,
        installed: None,
        required_disk_bytes: pins::REQUIRED_DISK_BYTES,
        free_disk_bytes: free,
        detail: None,
        progress,
        install_elapsed_ms,
        engine_check,
    }
}

const UPGRADE_CANCELLED: &str =
    "The check of the recognition engine was stopped. Restart ChemDraft to check it again, or \
     install the engine again.";

/// Runs the in-place receipt upgrade on its own thread, as an install: it holds the `installing`
/// flag (so status reports `installing`, a real install waits, and uninstall cancels it) and the
/// staging lock. `status` runs on the main thread and must never wait for it. Returns whether it
/// started; it does not when an install is already running.
fn begin_receipt_upgrade<F>(state: &OcsrEngineState, job: F) -> bool
where
    F: FnOnce(&AtomicBool) -> Result<(), UpgradeError> + Send + 'static,
{
    if state
        .installing
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return false;
    }
    state.cancel_install.store(false, Ordering::SeqCst);
    *lock_ignoring_poison(&state.install_snapshot) = Some(InstallSnapshot {
        started: Instant::now(),
        progress: Some(InstallProgress {
            phase: InstallPhase::Verifying,
            message: "Checking the installed recognition engine against this version of ChemDraft."
                .to_string(),
            bytes_done: None,
            bytes_total: None,
            estimated: false,
        }),
        engine_check: true,
    });
    let installing = state.installing.clone();
    let snapshot = state.install_snapshot.clone();
    let cancel = state.cancel_install.clone();
    let staging = state.registry.staging.clone();
    let refused = state.upgrade_refused.clone();
    std::thread::spawn(move || {
        let _staging = lock_ignoring_poison(&staging);
        let started = Instant::now();
        let outcome = job(&cancel);
        match &outcome {
            Ok(()) => eprintln!(
                "[chemdraft ocsr] upgraded the install receipt in place after verifying the engine ({:?})",
                started.elapsed()
            ),
            Err(UpgradeError::Mismatch(detail)) => {
                eprintln!("[chemdraft ocsr] the installed engine does not match this build: {detail}")
            }
            Err(UpgradeError::Cancelled) => {
                eprintln!("[chemdraft ocsr] the engine check was canceled")
            }
        }
        // Remembered before `installing` clears, so no status call sees neither.
        *lock_ignoring_poison(&refused) = match outcome {
            Ok(()) => None,
            Err(UpgradeError::Mismatch(_)) => Some(upgrade::ENGINE_NEEDS_UPDATE.to_string()),
            Err(UpgradeError::Cancelled) => Some(UPGRADE_CANCELLED.to_string()),
        };
        *lock_ignoring_poison(&snapshot) = None;
        installing.store(false, Ordering::SeqCst);
    });
    true
}

fn install_paths<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<InstallPaths, InstallError> {
    let app_data = app.path().app_data_dir().map_err(|error| {
        InstallError::failed(format!("No app data directory is available: {error}"))
    })?;
    let platform = platform::current().map_err(InstallError::unsupported)?;
    let requirements = resource_path(
        app,
        install::MolScribeSpec::requirements_for(platform.as_ref()).0,
    )
    .ok_or_else(|| {
        InstallError::failed("The OCSR requirements file is not present in this build.")
    })?;
    Ok(InstallPaths {
        app_data,
        requirements,
    })
}

fn resource_path<R: Runtime>(app: &tauri::AppHandle<R>, relative: &str) -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(dir) = app.path().resource_dir() {
        candidates.push(dir.join(relative));
    }
    if cfg!(debug_assertions) {
        candidates.push(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join(relative));
    }
    candidates.into_iter().find(|path| path.is_file())
}

/// One recognition at a time; `None` while another is running. A panic in an earlier
/// recognition poisons the gate, which guards no data, so the next request proceeds rather than
/// recognition being disabled for the rest of the session.
fn enter_request(gate: &Mutex<()>) -> Option<std::sync::MutexGuard<'_, ()>> {
    crate::local_engine::process::enter_request(gate)
}

fn timeout_message() -> String {
    format!(
        "MolScribe did not finish within {} seconds.",
        process::REQUEST_TIMEOUT.as_secs()
    )
}

fn free_disk_for(path: &Path) -> u64 {
    platform::free_disk_bytes(&existing_ancestor(path)).unwrap_or(0)
}

fn existing_ancestor(path: &Path) -> PathBuf {
    let mut candidate = path;
    while !candidate.exists() {
        match candidate.parent() {
            Some(parent) => candidate = parent,
            None => return PathBuf::from("."),
        }
    }
    candidate.to_path_buf()
}

fn lock_ignoring_poison<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    crate::local_engine::process::lock_ignoring_poison(mutex)
}

fn broken_status(free_disk_bytes: u64, detail: impl Into<String>) -> OcsrEngineStatus {
    OcsrEngineStatus {
        state: EngineState::Broken,
        installed: None,
        required_disk_bytes: pins::REQUIRED_DISK_BYTES,
        free_disk_bytes,
        detail: Some(detail.into()),
        progress: None,
        install_elapsed_ms: None,
        engine_check: false,
    }
}

fn failed(code: RecognitionErrorCode, message: impl Into<String>) -> RecognitionResponse {
    RecognitionResponse::Failed {
        code,
        message: message.into(),
    }
}

/// Exactly the media types a host hands a plugin (`PluginImageMediaTypes` in
/// packages/plugin-api/src/index.ts). An image the host accepts must never be refused here; a test
/// reads the TypeScript list and fails if the two differ.
const SUPPORTED_MEDIA_TYPES: [&str; 4] = ["image/png", "image/jpeg", "image/tiff", "image/webp"];

fn is_supported_media_type(media_type: &str) -> bool {
    let essence = media_type
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    SUPPORTED_MEDIA_TYPES.contains(&essence.as_str())
}

/// Decodes the image here, so a corrupt or mislabelled payload is reported as `invalidImage`
/// before the engine starts, and picks the file the sidecar will read. The format comes from the
/// bytes, not the declared media type. PNG, JPEG, BMP and TIFF pass through unchanged; anything
/// else (GIF) is re-encoded as PNG, because MolScribe reads with OpenCV, which cannot open GIF.
///
/// WebP is the exception to decoding here: this build's `image` crate has no WebP decoder, so a
/// WebP passes through by its signature and the sidecar decodes it with Pillow (which it does for
/// every format), reporting `invalid_image` if it cannot.
fn prepare_image(bytes: &[u8]) -> Result<(&'static str, Cow<'_, [u8]>), String> {
    let format = image::guess_format(bytes)
        .map_err(|_| "The image format is not recognized.".to_string())?;
    if format == ImageFormat::WebP {
        return Ok(("webp", Cow::Borrowed(bytes)));
    }
    let decoded = image::load_from_memory_with_format(bytes, format)
        .map_err(|error| format!("The image could not be decoded: {error}"))?;
    match format {
        ImageFormat::Png => Ok(("png", Cow::Borrowed(bytes))),
        ImageFormat::Jpeg => Ok(("jpg", Cow::Borrowed(bytes))),
        ImageFormat::Bmp => Ok(("bmp", Cow::Borrowed(bytes))),
        ImageFormat::Tiff => Ok(("tiff", Cow::Borrowed(bytes))),
        _ => {
            let mut png = std::io::Cursor::new(Vec::new());
            decoded
                .write_to(&mut png, ImageFormat::Png)
                .map_err(|error| format!("The image could not be converted to PNG: {error}"))?;
            Ok(("png", Cow::Owned(png.into_inner())))
        }
    }
}

fn decoded_size_upper_bound(encoded_len: usize) -> usize {
    encoded_len.saturating_add(3) / 4 * 3
}

struct TempImage {
    path: PathBuf,
}

impl TempImage {
    fn write(directory: &Path, extension: &str, bytes: &[u8]) -> std::io::Result<Self> {
        fs::create_dir_all(directory)?;
        for _ in 0..32 {
            let id = NEXT_TEMP_IMAGE.fetch_add(1, Ordering::Relaxed);
            let path = directory.join(format!(
                "chemdraft-ocsr-{}-{id}.{extension}",
                std::process::id()
            ));
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            match options.open(&path) {
                Ok(mut file) => {
                    use std::io::Write;
                    file.write_all(bytes)?;
                    file.sync_all()?;
                    return Ok(Self { path });
                }
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error),
            }
        }
        Err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "could not allocate a unique temporary image",
        ))
    }

    fn path(&self) -> &Path {
        &self.path
    }
}

impl Drop for TempImage {
    fn drop(&mut self) {
        if let Err(error) = fs::remove_file(&self.path) {
            if error.kind() != std::io::ErrorKind::NotFound {
                eprintln!(
                    "[chemdraft ocsr] could not remove temporary image {}: {error}",
                    self.path.display()
                );
            }
        }
    }
}

/// Sizes a test stand-in for a large download without writing it. `set_len` is sparse on APFS and
/// ext4 but allocates every byte on NTFS unless the file is flagged sparse first, and the tests that
/// stand in for the model (about 190 MB, or 1.1 GB for the float32 one) would otherwise fill a
/// Windows disk between them.
#[cfg(test)]
pub(crate) fn set_sparse_len(file: &fs::File, len: u64) -> std::io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::io::AsRawHandle;
        use windows_sys::Win32::System::{Ioctl::FSCTL_SET_SPARSE, IO::DeviceIoControl};
        let mut returned = 0u32;
        // SAFETY: a live handle owned by `file`, no input or output buffers.
        let ok = unsafe {
            DeviceIoControl(
                file.as_raw_handle(),
                FSCTL_SET_SPARSE,
                std::ptr::null(),
                0,
                std::ptr::null_mut(),
                0,
                &mut returned,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error());
        }
    }
    file.set_len(len)
}

#[cfg(test)]
mod tests {
    use super::*;
    use platform::{EnginePlatform, MacArchitecture, MacPlatform};
    use process::{EngineProcess, ProcessSpawner};
    use protocol::RecognitionPayload;
    use std::sync::mpsc;

    /// A sidecar whose request never answers: it ends only when its kill switch fires.
    struct UntilKilledSpawner;

    struct UntilKilledProcess(mpsc::Receiver<()>);

    impl EngineProcess for UntilKilledProcess {
        fn recognize(
            &mut self,
            _request_id: &str,
            _image_path: &Path,
            timeout: Duration,
            progress: &dyn Fn(RecognitionProgress),
        ) -> Result<RecognitionPayload, ProcessError> {
            progress(RecognitionProgress::Reading {
                run: 1,
                runs_planned: 5,
            });
            match self.0.recv_timeout(timeout) {
                Err(mpsc::RecvTimeoutError::Timeout) => Err(ProcessError::Timeout),
                _ => Err(ProcessError::Crashed("killed".to_string())),
            }
        }

        fn shutdown(&mut self) {}
    }

    impl ProcessSpawner for UntilKilledSpawner {
        fn spawn(
            &self,
            _platform: &dyn EnginePlatform,
            _paths: &LaunchPaths,
            _timeout: Duration,
            kill_switch: &KillSwitch,
        ) -> Result<Box<dyn EngineProcess>, ProcessError> {
            let (killed, receiver) = mpsc::channel();
            kill_switch.arm(Box::new(move || {
                let _ = killed.send(());
            }));
            Ok(Box::new(UntilKilledProcess(receiver)))
        }
    }

    fn wait_until_not_installing(state: &OcsrEngineState) {
        let deadline = Instant::now() + Duration::from_secs(10);
        while state.installing.load(Ordering::SeqCst) {
            assert!(Instant::now() < deadline, "the upgrade never finished");
            std::thread::sleep(Duration::from_millis(10));
        }
    }

    /// Status for `engine`, whose upgrade (if status starts one) runs against `probe` and the
    /// stand-in model; `starts` counts how often status started it.
    fn status_with_upgrade(
        engine: &Path,
        state: &OcsrEngineState,
        probe: &Arc<upgrade::tests::FakeProbe>,
        starts: &AtomicU64,
    ) -> OcsrEngineStatus {
        let platform = MacPlatform::new(MacArchitecture::Aarch64);
        engine_status_at(engine, &platform, 7, state, |legacy| {
            starts.fetch_add(1, Ordering::SeqCst);
            let (engine, probe) = (engine.to_path_buf(), probe.clone());
            assert!(begin_receipt_upgrade(state, move |cancel| {
                upgrade::upgrade_legacy_receipt(
                    &engine,
                    &MacPlatform::new(MacArchitecture::Aarch64),
                    &legacy,
                    upgrade::tests::BUNDLED_REQUIREMENTS.as_bytes(),
                    &upgrade::tests::fake_model_pin(),
                    probe.as_ref(),
                    cancel,
                )
                .map(|_| ())
            }));
        })
    }

    #[test]
    fn a_legacy_receipt_is_upgraded_once_off_the_calling_thread_and_then_reads_installed() {
        let root = upgrade::tests::temp_root("status");
        let engine = upgrade::tests::fake_legacy_engine(&root);
        let state = OcsrEngineState::default();
        let probe = Arc::new(upgrade::tests::FakeProbe::matching());
        let starts = AtomicU64::new(0);

        let first = status_with_upgrade(&engine, &state, &probe, &starts);
        assert_eq!(first.state, EngineState::Installing);
        assert_eq!(
            first.progress.as_ref().map(|progress| progress.phase),
            Some(InstallPhase::Verifying)
        );
        wait_until_not_installing(&state);
        // The check hashed a small stand-in; status's layout check wants the pinned size, which a
        // sparse file gives without writing a gigabyte.
        fs::File::options()
            .write(true)
            .open(engine.join(pins::LEGACY_FP32_MODEL.filename))
            .and_then(|model| super::set_sparse_len(&model, pins::LEGACY_FP32_MODEL.bytes))
            .expect("pinned-size model");

        for _ in 0..3 {
            let status = status_with_upgrade(&engine, &state, &probe, &starts);
            assert_eq!(status.state, EngineState::Installed, "{:?}", status.detail);
            assert_eq!(
                status
                    .installed
                    .as_ref()
                    .map(|engine| engine.installed_at.as_str()),
                Some("2026-09-24T21:32:08.676809+00:00")
            );
            // The upgraded receipt records the float32 model the engine holds.
            assert_eq!(
                status
                    .installed
                    .as_ref()
                    .map(|engine| engine.model_sha256.as_str()),
                Some(pins::LEGACY_FP32_MODEL.sha256)
            );
        }
        assert_eq!(starts.load(Ordering::SeqCst), 1, "the check ran once");
        assert_eq!(
            probe.call_count(),
            2,
            "no status call re-verified the engine"
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_refused_upgrade_reads_broken_in_plain_words_without_checking_again() {
        let root = upgrade::tests::temp_root("status-refused");
        let engine = upgrade::tests::fake_legacy_engine(&root);
        fs::write(
            engine.join(pins::LEGACY_FP32_MODEL.filename),
            b"x".repeat(upgrade::tests::FAKE_MODEL.len()),
        )
        .expect("tampered model");
        let state = OcsrEngineState::default();
        let probe = Arc::new(upgrade::tests::FakeProbe::matching());
        let starts = AtomicU64::new(0);

        assert_eq!(
            status_with_upgrade(&engine, &state, &probe, &starts).state,
            EngineState::Installing
        );
        wait_until_not_installing(&state);
        for _ in 0..3 {
            let status = status_with_upgrade(&engine, &state, &probe, &starts);
            assert_eq!(status.state, EngineState::Broken);
            assert_eq!(status.detail.as_deref(), Some(upgrade::ENGINE_NEEDS_UPDATE));
        }
        assert_eq!(starts.load(Ordering::SeqCst), 1);
        assert_eq!(probe.call_count(), 2);
        // The old receipt is untouched, so a reinstall (or a later build) can still read it.
        assert!(matches!(
            receipt::read_receipt(&engine.join(install::RECEIPT_FILE)),
            Ok(ReceiptRead::Legacy(_))
        ));
        let _ = fs::remove_dir_all(root);
    }

    /// Status for an engine laid out by `fake_legacy_engine` (uv and Python present) whose current
    /// receipt is `receipt`, with `files` as (name, size) sparse model files.
    fn status_of_engine(
        engine: &Path,
        receipt: &receipt::InstallReceipt,
        files: &[(&str, u64)],
    ) -> OcsrEngineStatus {
        for artifact in pins::ACCEPTED_MODELS {
            let _ = fs::remove_file(engine.join(artifact.filename));
        }
        for (name, len) in files {
            fs::File::create(engine.join(name))
                .and_then(|model| super::set_sparse_len(&model, *len))
                .expect("model file");
        }
        receipt::write_receipt(&engine.join(install::RECEIPT_FILE), receipt).expect("receipt");
        engine_status_at(
            engine,
            &MacPlatform::new(MacArchitecture::Aarch64),
            0,
            &OcsrEngineState::default(),
            |_| panic!("not a legacy receipt"),
        )
    }

    #[test]
    fn an_engine_holding_either_accepted_model_is_installed_and_launches_with_that_file() {
        let root = upgrade::tests::temp_root("status-models");
        let engine = upgrade::tests::fake_legacy_engine(&root);
        let platform = MacPlatform::new(MacArchitecture::Aarch64);
        for artifact in pins::ACCEPTED_MODELS {
            let receipt = receipt::InstallReceipt::recording(&platform, 1, artifact);
            let status =
                status_of_engine(&engine, &receipt, &[(artifact.filename, artifact.bytes)]);
            assert_eq!(status.state, EngineState::Installed, "{:?}", status.detail);
            assert_eq!(
                status
                    .installed
                    .as_ref()
                    .map(|engine| engine.model_sha256.as_str()),
                Some(artifact.sha256)
            );
            let model = install::installed_model(&engine).expect("named model");
            assert_eq!(model, artifact);
            let launch = engine_launch(&engine, &platform, "sidecar.py".into(), model);
            assert_eq!(launch.paths.model, engine.join(artifact.filename));
            assert_eq!(launch.model, artifact);
        }
        // The float32 engine an earlier ChemDraft installed launches with the float32 file.
        let receipt = receipt::InstallReceipt::recording(&platform, 1, &pins::LEGACY_FP32_MODEL);
        let status = status_of_engine(
            &engine,
            &receipt,
            &[(
                pins::LEGACY_FP32_MODEL.filename,
                pins::LEGACY_FP32_MODEL.bytes,
            )],
        );
        assert_eq!(status.state, EngineState::Installed);
        let model = install::installed_model(&engine).expect("float32 model");
        assert_eq!(
            engine_launch(&engine, &platform, "sidecar.py".into(), model)
                .paths
                .model,
            engine.join("swin_base_char_aux_1m.pth")
        );
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn a_receipt_naming_a_model_that_is_not_on_disk_or_no_accepted_model_is_broken() {
        let root = upgrade::tests::temp_root("status-model-mismatch");
        let engine = upgrade::tests::fake_legacy_engine(&root);
        let platform = MacPlatform::new(MacArchitecture::Aarch64);
        let float32 = &pins::LEGACY_FP32_MODEL;

        // Names the float16 model; only the float32 file is there.
        let receipt = receipt::InstallReceipt::pinned(&platform, 1);
        let status = status_of_engine(&engine, &receipt, &[(float32.filename, float32.bytes)]);
        assert_eq!(status.state, EngineState::Broken);
        assert!(status.installed.is_none());

        // Mixes the two models' fields: names neither, so the engine needs updating.
        let mixed = receipt::InstallReceipt {
            model_bytes: float32.bytes,
            ..receipt::InstallReceipt::pinned(&platform, 1)
        };
        let status = status_of_engine(
            &engine,
            &mixed,
            &[
                (pins::MODEL.filename, pins::MODEL.bytes),
                (float32.filename, float32.bytes),
            ],
        );
        assert_eq!(status.state, EngineState::Broken);
        assert_eq!(status.detail.as_deref(), Some(upgrade::ENGINE_NEEDS_UPDATE));
        assert_eq!(install::installed_model(&engine), None);
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn an_unreadable_receipt_is_reported_in_plain_words() {
        let root = upgrade::tests::temp_root("status-malformed");
        let engine = root.join("ocsr-engine");
        fs::create_dir_all(&engine).expect("engine dir");
        // What the owner saw: a version-2 receipt missing a field reached the dialog verbatim.
        fs::write(
            engine.join(install::RECEIPT_FILE),
            r#"{"receiptVersion": 2, "uvVersion": "0.12.18"}"#,
        )
        .expect("receipt");
        let state = OcsrEngineState::default();
        let status = engine_status_at(
            &engine,
            &MacPlatform::new(MacArchitecture::Aarch64),
            0,
            &state,
            |_| panic!("not a legacy receipt"),
        );
        assert_eq!(status.state, EngineState::Broken);
        let detail = status.detail.expect("detail");
        assert!(
            !detail.contains("missing field") && !detail.contains("line"),
            "{detail}"
        );
        let _ = fs::remove_dir_all(root);
    }

    /// Starts a recognition that holds the manager's lock until it is killed.
    fn start_stuck_recognition(
        state: &OcsrEngineState,
    ) -> std::thread::JoinHandle<Result<RecognitionPayload, ProcessError>> {
        let process = state.process.clone();
        let worker = std::thread::spawn(move || {
            let launch =
                LaunchPaths::for_engine("python".into(), "sidecar.py".into(), "model.pth".into());
            lock_ignoring_poison(&process).recognize(
                &MacPlatform::new(MacArchitecture::Aarch64),
                &launch,
                Path::new("image.png"),
                Duration::from_secs(60),
            )
        });
        while state.process.try_lock().is_ok() {
            std::thread::sleep(Duration::from_millis(5));
        }
        worker
    }

    fn test_launch() -> EngineLaunch {
        EngineLaunch {
            paths: LaunchPaths::for_engine(
                "python".into(),
                "sidecar.py".into(),
                "model.pth".into(),
            ),
            model: &pins::MODEL,
        }
    }

    /// Runs `run_recognition` on its own thread against `state`'s manager, collecting progress, and
    /// returns once the recognition holds the manager (so it is past its first cancel check).
    fn start_observed_recognition(
        state: &OcsrEngineState,
    ) -> (
        std::thread::JoinHandle<RecognitionResponse>,
        mpsc::Receiver<RecognitionProgress>,
    ) {
        let process = state.process.clone();
        let cancels = state.recognition_cancels.clone();
        let at_start = cancels.load(Ordering::SeqCst);
        let (events, received) = mpsc::channel();
        let worker = std::thread::spawn(move || {
            let events = Mutex::new(events);
            run_recognition(
                &process,
                &MacPlatform::new(MacArchitecture::Aarch64),
                &|| Ok(test_launch()),
                Path::new("image.png"),
                &cancels,
                at_start,
                &|event| {
                    let _ = lock_ignoring_poison(&events).send(event);
                },
            )
        });
        (worker, received)
    }

    #[test]
    fn progress_reaches_the_caller_and_cancel_answers_cancelled_at_once() {
        let state = OcsrEngineState::with_process_manager(ProcessManager::new(Arc::new(
            UntilKilledSpawner,
        )));
        let (worker, events) = start_observed_recognition(&state);
        assert_eq!(
            events.recv_timeout(Duration::from_secs(5)),
            Ok(RecognitionProgress::Starting)
        );
        assert_eq!(
            events.recv_timeout(Duration::from_secs(5)),
            Ok(RecognitionProgress::Reading {
                run: 1,
                runs_planned: 5
            })
        );
        let started = Instant::now();
        cancel_recognition(&state.recognition_cancels, &state.sidecar_kill);
        let response = worker.join().expect("recognition thread");
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(
            matches!(response, RecognitionResponse::Cancelled),
            "{response:?}"
        );
        // The manager was released and holds no dead sidecar: the next recognition starts one.
        let (worker, events) = start_observed_recognition(&state);
        assert_eq!(
            events.recv_timeout(Duration::from_secs(5)),
            Ok(RecognitionProgress::Starting)
        );
        cancel_recognition(&state.recognition_cancels, &state.sidecar_kill);
        assert!(matches!(
            worker.join().expect("recognition thread"),
            RecognitionResponse::Cancelled
        ));
    }

    #[test]
    fn a_cancel_before_the_recognition_starts_work_answers_cancelled_without_starting_the_engine() {
        let state = OcsrEngineState::with_process_manager(ProcessManager::new(Arc::new(
            UntilKilledSpawner,
        )));
        let at_start = state.recognition_cancels.load(Ordering::SeqCst);
        // Nothing is running yet, so this only bumps the count the recognition compares against.
        cancel_recognition(&state.recognition_cancels, &state.sidecar_kill);
        let events = Mutex::new(Vec::new());
        let response = run_recognition(
            &state.process,
            &MacPlatform::new(MacArchitecture::Aarch64),
            &|| Ok(test_launch()),
            Path::new("image.png"),
            &state.recognition_cancels,
            at_start,
            &|event| lock_ignoring_poison(&events).push(event),
        );
        assert!(matches!(response, RecognitionResponse::Cancelled));
        assert!(
            lock_ignoring_poison(&events).is_empty(),
            "no engine started"
        );
    }

    /// A sidecar stand-in that answers every request with the checkpoint it was started from, so a
    /// test can tell which process answered.
    struct LoadedModelProcess {
        model: PathBuf,
        shutdowns: Arc<AtomicU64>,
    }

    impl EngineProcess for LoadedModelProcess {
        fn recognize(
            &mut self,
            _request_id: &str,
            _image_path: &Path,
            _timeout: Duration,
            _progress: &dyn Fn(RecognitionProgress),
        ) -> Result<RecognitionPayload, ProcessError> {
            Ok(RecognitionPayload {
                smiles: self.model.display().to_string(),
                molfile: "mol".to_string(),
                confidence: None,
                atoms: Vec::new(),
                bonds: Vec::new(),
                agreement: protocol::RecognitionAgreement {
                    runs: 1,
                    agreeing: 1,
                    invalid_runs: 0,
                    scales_px: vec![800],
                },
                elapsed_ms: 1,
                warnings: Vec::new(),
            })
        }

        fn shutdown(&mut self) {
            self.shutdowns.fetch_add(1, Ordering::SeqCst);
        }
    }

    /// Records the checkpoint of every sidecar it starts.
    #[derive(Default)]
    struct RecordingSpawner {
        spawned: Mutex<Vec<PathBuf>>,
        shutdowns: Arc<AtomicU64>,
    }

    impl ProcessSpawner for RecordingSpawner {
        fn spawn(
            &self,
            _platform: &dyn EnginePlatform,
            paths: &LaunchPaths,
            _timeout: Duration,
            _kill_switch: &KillSwitch,
        ) -> Result<Box<dyn EngineProcess>, ProcessError> {
            lock_ignoring_poison(&self.spawned).push(paths.model.clone());
            Ok(Box::new(LoadedModelProcess {
                model: paths.model.clone(),
                shutdowns: self.shutdowns.clone(),
            }))
        }
    }

    #[test]
    fn a_warm_sidecar_is_restarted_when_a_reinstall_changes_the_model() {
        let root = upgrade::tests::temp_root("warm-model-switch");
        let engine = upgrade::tests::fake_legacy_engine(&root);
        let platform = MacPlatform::new(MacArchitecture::Aarch64);
        let float32 = &pins::LEGACY_FP32_MODEL;
        let float16 = &pins::MODEL;
        let spawner = Arc::new(RecordingSpawner::default());
        let state = OcsrEngineState::with_process_manager(ProcessManager::new(spawner.clone()));
        let recognize = || {
            run_recognition(
                &state.process,
                &platform,
                &|| {
                    select_engine_launch(
                        &engine,
                        &platform,
                        Path::new("sidecar.py"),
                        &state.installing,
                    )
                },
                Path::new("image.png"),
                &state.recognition_cancels,
                state.recognition_cancels.load(Ordering::SeqCst),
                &|_| {},
            )
        };
        let answered_by = |response: RecognitionResponse| match response {
            RecognitionResponse::Recognized { smiles, engine, .. } => {
                (PathBuf::from(smiles), engine.model_sha256)
            }
            other => panic!("expected an answer, got {other:?}"),
        };

        // An engine an earlier ChemDraft installed, with the float32 model.
        let receipt = receipt::InstallReceipt::recording(&platform, 1, float32);
        let status = status_of_engine(&engine, &receipt, &[(float32.filename, float32.bytes)]);
        assert_eq!(status.state, EngineState::Installed, "{:?}", status.detail);
        let float32_path = engine.join(float32.filename);
        assert_eq!(
            answered_by(recognize()),
            (float32_path.clone(), float32.sha256)
        );
        // The same model again: the warm sidecar answers.
        assert_eq!(
            answered_by(recognize()),
            (float32_path.clone(), float32.sha256)
        );
        assert_eq!(
            *lock_ignoring_poison(&spawner.spawned),
            vec![float32_path.clone()]
        );

        // A reinstall swaps in the float16 model and its receipt while the float32 sidecar is warm
        // (as when a recognition started it just before the install stopped the sidecar).
        let receipt = receipt::InstallReceipt::recording(&platform, 1, float16);
        let status = status_of_engine(&engine, &receipt, &[(float16.filename, float16.bytes)]);
        assert_eq!(status.state, EngineState::Installed, "{:?}", status.detail);
        let float16_path = engine.join(float16.filename);
        assert_eq!(
            answered_by(recognize()),
            (float16_path.clone(), float16.sha256),
            "the answer comes from, and names, the float16 model"
        );
        assert_eq!(
            *lock_ignoring_poison(&spawner.spawned),
            vec![float32_path, float16_path.clone()],
            "the float32 sidecar was replaced"
        );
        assert_eq!(
            spawner.shutdowns.load(Ordering::SeqCst),
            1,
            "the old sidecar was stopped"
        );
        assert_eq!(
            lock_ignoring_poison(&state.process).loaded_artifact(),
            Some(
                LaunchPaths::for_engine("python".into(), "sidecar.py".into(), float16_path)
                    .with_model_sha256(float16.sha256)
                    .loaded_artifact()
                    .as_str()
            )
        );

        // Once an install is running, a recognition that passed status earlier starts nothing.
        state.installing.store(true, Ordering::SeqCst);
        lock_ignoring_poison(&state.process).stop();
        assert!(matches!(recognize(), RecognitionResponse::NotInstalled));
        state.installing.store(false, Ordering::SeqCst);
        assert_eq!(lock_ignoring_poison(&spawner.spawned).len(), 2);

        // A receipt that no longer names an installed model starts nothing either.
        fs::remove_file(engine.join(install::RECEIPT_FILE)).expect("remove receipt");
        assert!(matches!(
            recognize(),
            RecognitionResponse::Failed {
                code: RecognitionErrorCode::EngineCrashed,
                ..
            }
        ));
        assert_eq!(lock_ignoring_poison(&spawner.spawned).len(), 2);
        let _ = fs::remove_dir_all(root);
    }

    /// Answers every request, but a stop (app quit, reinstall: `KillSwitch::kill_now`, which is how
    /// `shutdown` and `stop_sidecar_blocking` reach a sidecar whose manager is busy) lands after the
    /// answer was read and before the recognition looks at it.
    struct StoppedAfterAnswerSpawner;

    struct StoppedAfterAnswerProcess {
        kill_switch: KillSwitch,
        inner: LoadedModelProcess,
    }

    impl EngineProcess for StoppedAfterAnswerProcess {
        fn recognize(
            &mut self,
            request_id: &str,
            image_path: &Path,
            timeout: Duration,
            progress: &dyn Fn(RecognitionProgress),
        ) -> Result<RecognitionPayload, ProcessError> {
            let answer = self
                .inner
                .recognize(request_id, image_path, timeout, progress);
            self.kill_switch.kill_now();
            answer
        }

        fn shutdown(&mut self) {
            self.inner.shutdown();
        }
    }

    impl ProcessSpawner for StoppedAfterAnswerSpawner {
        fn spawn(
            &self,
            _platform: &dyn EnginePlatform,
            paths: &LaunchPaths,
            _timeout: Duration,
            kill_switch: &KillSwitch,
        ) -> Result<Box<dyn EngineProcess>, ProcessError> {
            Ok(Box::new(StoppedAfterAnswerProcess {
                kill_switch: kill_switch.clone(),
                inner: LoadedModelProcess {
                    model: paths.model.clone(),
                    shutdowns: Arc::new(AtomicU64::new(0)),
                },
            }))
        }
    }

    #[test]
    fn a_good_answer_that_races_a_stop_is_returned_not_an_engine_failure() {
        let state = OcsrEngineState::with_process_manager(ProcessManager::new(Arc::new(
            StoppedAfterAnswerSpawner,
        )));
        let launch = || {
            Ok(EngineLaunch {
                paths: test_launch().paths.with_model_sha256(pins::MODEL.sha256),
                model: &pins::MODEL,
            })
        };
        let response = run_recognition(
            &state.process,
            &MacPlatform::new(MacArchitecture::Aarch64),
            &launch,
            Path::new("image.png"),
            &state.recognition_cancels,
            state.recognition_cancels.load(Ordering::SeqCst),
            &|_| {},
        );
        match response {
            RecognitionResponse::Recognized { smiles, engine, .. } => {
                assert_eq!(smiles, "model.pth");
                assert_eq!(engine.model_sha256, pins::MODEL.sha256);
            }
            other => panic!("expected the answer, got {other:?}"),
        }
        // The stop still took effect: the sidecar is gone and its record with it.
        let manager = lock_ignoring_poison(&state.process);
        assert!(manager.process.is_none());
        assert_eq!(manager.loaded_artifact(), None);
    }

    #[test]
    fn an_answer_is_accepted_only_from_the_model_selected() {
        let float16 = LaunchPaths::for_engine(
            "python".into(),
            "sidecar.py".into(),
            PathBuf::from("engine").join(pins::MODEL.filename),
        )
        .with_model_sha256(pins::MODEL.sha256);
        let float32 = LaunchPaths::for_engine(
            "python".into(),
            "sidecar.py".into(),
            PathBuf::from("engine").join(pins::LEGACY_FP32_MODEL.filename),
        )
        .with_model_sha256(pins::LEGACY_FP32_MODEL.sha256);
        let same_path_other_hash = LaunchPaths::for_engine(
            "python".into(),
            "sidecar.py".into(),
            PathBuf::from("engine").join(pins::MODEL.filename),
        )
        .with_model_sha256(pins::LEGACY_FP32_MODEL.sha256);
        let float16_loaded = float16.loaded_artifact();
        assert!(answered_by_launch(Some(&float16_loaded), &float16));
        assert!(!answered_by_launch(Some(&float16_loaded), &float32));
        assert!(!answered_by_launch(
            Some(&float16_loaded),
            &same_path_other_hash
        ));
        assert!(!answered_by_launch(None, &float16));
    }

    #[test]
    fn a_stop_the_app_made_is_still_an_engine_failure_not_a_cancel() {
        let state = OcsrEngineState::with_process_manager(ProcessManager::new(Arc::new(
            UntilKilledSpawner,
        )));
        let (worker, events) = start_observed_recognition(&state);
        assert_eq!(
            events.recv_timeout(Duration::from_secs(5)),
            Ok(RecognitionProgress::Starting)
        );
        // Install and uninstall stop the sidecar this way; the user did not cancel.
        OcsrEngineState::stop_sidecar_blocking(&state.process, &state.sidecar_kill);
        assert!(matches!(
            worker.join().expect("recognition thread"),
            RecognitionResponse::Failed {
                code: RecognitionErrorCode::EngineCrashed,
                ..
            }
        ));
    }

    #[test]
    fn the_one_time_engine_check_is_marked_on_status_and_a_cancel_leaves_it_running() {
        let root = upgrade::tests::temp_root("status-check-flag");
        let engine = upgrade::tests::fake_legacy_engine(&root);
        let state = OcsrEngineState::default();
        let probe = Arc::new(upgrade::tests::FakeProbe::matching());
        let starts = AtomicU64::new(0);
        let status = status_with_upgrade(&engine, &state, &probe, &starts);
        assert_eq!(status.state, EngineState::Installing);
        assert!(status.engine_check);
        assert_eq!(
            serde_json::to_value(&status).expect("status")["engineCheck"],
            serde_json::json!(true)
        );
        // A recognition Cancel is not an install cancel: the check carries on to its own answer.
        cancel_recognition(&state.recognition_cancels, &state.sidecar_kill);
        assert!(!state.cancel_install.load(Ordering::SeqCst));
        wait_until_not_installing(&state);
        assert!(lock_ignoring_poison(&state.upgrade_refused).is_none());
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn app_exit_cancels_the_install_and_never_waits_for_a_recognition() {
        let state = OcsrEngineState::with_process_manager(ProcessManager::new(Arc::new(
            UntilKilledSpawner,
        )));
        let worker = start_stuck_recognition(&state);
        let started = Instant::now();
        state.shutdown();
        assert!(started.elapsed() < Duration::from_secs(1));
        assert!(state.cancel_install.load(Ordering::SeqCst));
        assert!(state.stop_reaper.load(Ordering::SeqCst));
        assert_eq!(
            worker.join().expect("recognition thread"),
            Err(ProcessError::Cancelled)
        );
        // Exit and ExitRequested (and window teardown, and Drop) may all call it.
        state.shutdown();
    }

    #[test]
    fn install_and_uninstall_stop_a_running_recognition_instead_of_waiting() {
        let state = OcsrEngineState::with_process_manager(ProcessManager::new(Arc::new(
            UntilKilledSpawner,
        )));
        let worker = start_stuck_recognition(&state);
        let started = Instant::now();
        OcsrEngineState::stop_sidecar_blocking(&state.process, &state.sidecar_kill);
        assert!(started.elapsed() < Duration::from_secs(1));
        assert_eq!(
            worker.join().expect("recognition thread"),
            Err(ProcessError::Cancelled)
        );
    }

    #[test]
    fn a_poisoned_request_gate_does_not_disable_recognition() {
        let gate = Arc::new(Mutex::new(()));
        let poisoner = gate.clone();
        let _ = std::thread::spawn(move || {
            let _guard = poisoner.lock().expect("gate");
            panic!("a recognition panicked");
        })
        .join();
        assert!(gate.is_poisoned());
        let guard = enter_request(&gate).expect("a poisoned gate still admits a request");
        assert!(enter_request(&gate).is_none(), "and still admits only one");
        drop(guard);
        assert!(enter_request(&gate).is_some());
    }

    #[test]
    fn the_timeout_message_states_the_real_timeout() {
        assert_eq!(
            timeout_message(),
            format!(
                "MolScribe did not finish within {} seconds.",
                process::REQUEST_TIMEOUT.as_secs()
            )
        );
        assert!(timeout_message().contains("300"));
    }

    #[test]
    fn recognition_contract_serializes_exact_camel_case_shape() {
        let response = RecognitionResponse::Recognized {
            smiles: "C".to_string(),
            molfile: "mol".to_string(),
            confidence: None,
            atoms: vec![],
            bonds: vec![],
            agreement: RecognitionAgreement {
                runs: 3,
                agreeing: 2,
                invalid_runs: 1,
                scales_px: vec![800, 1000, 1200],
            },
            elapsed_ms: 12,
            warnings: vec![RecognitionWarning {
                code: "stereo_dropped_at_abbreviation".to_string(),
                message: "An E/Z mark could not be kept.".to_string(),
            }],
            engine: RecognitionEngine {
                name: "MolScribe",
                molscribe_commit: pins::MOLSCRIBE_COMMIT,
                model_sha256: pins::MODEL.sha256,
            },
        };
        let value = serde_json::to_value(response).expect("serialize response");
        assert_eq!(value["status"], "recognized");
        assert_eq!(value["elapsedMs"], 12);
        assert_eq!(
            value["agreement"],
            serde_json::json!({"runs": 3, "agreeing": 2, "invalidRuns": 1, "scalesPx": [800, 1000, 1200]})
        );
        assert_eq!(value["confidence"], serde_json::Value::Null);
        assert_eq!(
            value["warnings"],
            serde_json::json!([{"code": "stereo_dropped_at_abbreviation", "message": "An E/Z mark could not be kept."}])
        );
        assert_eq!(value["engine"]["name"], "MolScribe");
        assert_eq!(
            serde_json::to_value(RecognitionResponse::Cancelled).expect("cancelled"),
            serde_json::json!({"status": "cancelled"})
        );
    }

    #[test]
    fn status_progress_and_install_error_serialize_the_exact_contract() {
        let status = OcsrEngineStatus {
            state: EngineState::NotInstalled,
            installed: None,
            required_disk_bytes: pins::REQUIRED_DISK_BYTES,
            free_disk_bytes: 7,
            detail: None,
            progress: None,
            install_elapsed_ms: None,
            engine_check: false,
        };
        assert_eq!(
            serde_json::to_value(&status).expect("status"),
            serde_json::json!({
                "state": "notInstalled",
                "requiredDiskBytes": 3_000_000_000_u64,
                "freeDiskBytes": 7,
            })
        );
        let installed = OcsrEngineStatus {
            state: EngineState::Installed,
            installed: Some(InstalledEngine {
                uv_version: pins::UV_VERSION.to_string(),
                python_version: pins::PYTHON_VERSION.to_string(),
                molscribe_commit: pins::MOLSCRIBE_COMMIT.to_string(),
                model_sha256: pins::MODEL.sha256.to_string(),
                installed_at: "2026-09-24T00:00:00+00:00".to_string(),
                disk_bytes: 1,
            }),
            detail: Some("ok".to_string()),
            ..status
        };
        let value = serde_json::to_value(&installed).expect("installed status");
        assert_eq!(value["state"], "installed");
        assert_eq!(value["detail"], "ok");
        let keys: Vec<_> = value["installed"]
            .as_object()
            .expect("installed object")
            .keys()
            .cloned()
            .collect();
        assert_eq!(
            keys,
            [
                "diskBytes",
                "installedAt",
                "modelSha256",
                "molscribeCommit",
                "pythonVersion",
                "uvVersion"
            ]
        );
        for (state, name) in [
            (EngineState::Installing, "installing"),
            (EngineState::Broken, "broken"),
            (EngineState::Unsupported, "unsupported"),
        ] {
            assert_eq!(serde_json::to_value(state).expect("state"), name);
        }

        let progress = InstallProgress {
            phase: InstallPhase::DownloadingModel,
            message: "m".to_string(),
            bytes_done: Some(1),
            bytes_total: Some(2),
            estimated: false,
        };
        assert_eq!(
            serde_json::to_value(&progress).expect("progress"),
            serde_json::json!({"phase": "downloadingModel", "message": "m", "bytesDone": 1, "bytesTotal": 2})
        );
        let estimate = InstallProgress {
            phase: InstallPhase::InstallingPackages,
            estimated: true,
            ..progress
        };
        let installing = OcsrEngineStatus {
            state: EngineState::Installing,
            installed: None,
            required_disk_bytes: 3,
            free_disk_bytes: 7,
            detail: None,
            progress: Some(estimate),
            install_elapsed_ms: Some(1_500),
            engine_check: false,
        };
        assert_eq!(
            serde_json::to_value(&installing).expect("installing status"),
            serde_json::json!({
                "state": "installing",
                "requiredDiskBytes": 3,
                "freeDiskBytes": 7,
                "progress": {
                    "phase": "installingPackages",
                    "message": "m",
                    "bytesDone": 1,
                    "bytesTotal": 2,
                    "estimated": true
                },
                "installElapsedMs": 1_500
            })
        );
        for (phase, name) in [
            (InstallPhase::CheckingDisk, "checkingDisk"),
            (InstallPhase::DownloadingUv, "downloadingUv"),
            (InstallPhase::InstallingPython, "installingPython"),
            (InstallPhase::InstallingPackages, "installingPackages"),
            (InstallPhase::Verifying, "verifying"),
            (InstallPhase::Done, "done"),
        ] {
            assert_eq!(serde_json::to_value(phase).expect("phase"), name);
        }

        for (error, code) in [
            (
                InstallError {
                    code: InstallErrorCode::InsufficientDisk,
                    message: String::new(),
                },
                "insufficientDisk",
            ),
            (InstallError::network(""), "network"),
            (InstallError::checksum(""), "checksumMismatch"),
            (InstallError::cancelled(), "cancelled"),
            (InstallError::unsupported(""), "unsupported"),
            (InstallError::failed(""), "failed"),
        ] {
            assert_eq!(serde_json::to_value(&error).expect("error")["code"], code);
        }
    }

    #[test]
    fn recognition_failures_and_not_installed_serialize_the_exact_contract() {
        assert_eq!(
            serde_json::to_value(RecognitionResponse::NotInstalled).expect("not installed"),
            serde_json::json!({"status": "notInstalled"})
        );
        for (code, name) in [
            (RecognitionErrorCode::InvalidImage, "invalidImage"),
            (RecognitionErrorCode::RecognitionFailed, "recognitionFailed"),
            (RecognitionErrorCode::EngineCrashed, "engineCrashed"),
            (RecognitionErrorCode::Timeout, "timeout"),
            (RecognitionErrorCode::Busy, "busy"),
        ] {
            assert_eq!(
                serde_json::to_value(failed(code, "why")).expect("failure"),
                serde_json::json!({"status": "failed", "code": name, "message": "why"})
            );
        }
        let atom = RecognizedAtom {
            index: 0,
            symbol: "C".to_string(),
            x: Some(0.5),
            y: None,
            confidence: None,
        };
        let bond = RecognizedBond {
            begin: 0,
            end: 1,
            bond_type: "single".to_string(),
            confidence: Some(0.9),
        };
        assert_eq!(
            serde_json::to_value(atom).expect("atom"),
            serde_json::json!({"index": 0, "symbol": "C", "x": 0.5, "y": null, "confidence": null})
        );
        assert_eq!(
            serde_json::to_value(bond).expect("bond"),
            serde_json::json!({"begin": 0, "end": 1, "bondType": "single", "confidence": 0.9})
        );
    }

    #[test]
    fn engine_media_types_match_the_host_image_media_types() {
        let plugin_api = include_str!("../../../../../packages/plugin-api/src/index.ts");
        let declaration = "export const PluginImageMediaTypes = [";
        let start = plugin_api
            .find(declaration)
            .expect("PluginImageMediaTypes declaration")
            + declaration.len();
        let end = start + plugin_api[start..].find(']').expect("end of list");
        let host: Vec<&str> = plugin_api[start..end]
            .split(',')
            .map(|item| item.trim().trim_matches('"'))
            .filter(|item| !item.is_empty())
            .collect();
        assert_eq!(host, SUPPORTED_MEDIA_TYPES);
        for media_type in host {
            assert!(is_supported_media_type(media_type), "{media_type}");
        }
    }

    #[test]
    fn webp_passes_through_for_the_sidecar_to_decode() {
        // A 1x1 white lossless WebP, as Pillow writes it.
        let webp: &[u8] = &[
            0x52, 0x49, 0x46, 0x46, 0x1e, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50,
            0x38, 0x4c, 0x11, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x00, 0x07, 0xd0, 0xff,
            0xfe, 0xf7, 0xbf, 0xff, 0x81, 0x88, 0xe8, 0x7f, 0x00, 0x00,
        ];
        let (extension, bytes) = prepare_image(webp).expect("webp");
        assert_eq!(extension, "webp");
        assert!(matches!(bytes, Cow::Borrowed(_)));
    }

    #[test]
    fn media_types_and_size_guard_are_strict() {
        assert!(is_supported_media_type("image/png"));
        assert!(is_supported_media_type("image/webp"));
        assert!(is_supported_media_type("IMAGE/JPEG; charset=binary"));
        assert!(!is_supported_media_type("image/gif"));
        assert!(!is_supported_media_type("image/svg+xml"));
        assert!(!is_supported_media_type("application/octet-stream"));
        for len in 0..64 {
            let encoded = base64::engine::general_purpose::STANDARD.encode(vec![0_u8; len]);
            let bound = decoded_size_upper_bound(encoded.len());
            assert!(bound >= len && bound <= len + 2, "len {len}");
        }
    }

    fn encoded(format: ImageFormat) -> Vec<u8> {
        let mut bytes = std::io::Cursor::new(Vec::new());
        image::DynamicImage::new_rgb8(3, 2)
            .write_to(&mut bytes, format)
            .expect("encode fixture");
        bytes.into_inner()
    }

    #[test]
    fn images_are_decoded_and_gif_becomes_png() {
        let png = encoded(ImageFormat::Png);
        let (extension, bytes) = prepare_image(&png).expect("png");
        assert_eq!(extension, "png");
        assert!(matches!(bytes, Cow::Borrowed(_)));

        let jpeg = encoded(ImageFormat::Jpeg);
        let (extension, _) = prepare_image(&jpeg).expect("jpeg");
        assert_eq!(extension, "jpg");

        let gif = encoded(ImageFormat::Gif);
        let (extension, bytes) = prepare_image(&gif).expect("gif");
        assert_eq!(extension, "png");
        assert_eq!(
            image::guess_format(&bytes).expect("converted"),
            ImageFormat::Png
        );

        assert!(prepare_image(b"not an image").is_err());
        let mut truncated = png.clone();
        truncated.truncate(png.len() / 2);
        assert!(prepare_image(&truncated).is_err());
    }

    #[test]
    fn temporary_images_are_deleted_on_drop() {
        let root =
            std::env::temp_dir().join(format!("chemdraft-ocsr-temp-test-{}", std::process::id()));
        let temp = TempImage::write(&root, "png", b"fixture").expect("temp image");
        let path = temp.path().to_path_buf();
        assert!(path.exists());
        drop(temp);
        assert!(!path.exists());
        let _ = fs::remove_dir(root);
    }

    #[cfg(unix)]
    #[test]
    fn temporary_images_are_created_with_owner_only_permissions() {
        use std::os::unix::fs::PermissionsExt;

        let root = std::env::temp_dir().join(format!(
            "chemdraft-ocsr-temp-perm-test-{}",
            std::process::id()
        ));
        let temp = TempImage::write(&root, "png", b"fixture").expect("temp image");
        let metadata = fs::metadata(temp.path()).expect("temp image metadata");
        assert_eq!(metadata.permissions().mode() & 0o777, 0o600);
        drop(temp);
        let _ = fs::remove_dir(root);
    }

    #[test]
    fn ocsr_capability_is_main_window_only_and_grants_every_command() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../../capabilities/ocsr-engine.json"))
                .expect("OCSR capability JSON");
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        let permissions = capability["permissions"]
            .as_array()
            .expect("permission array");
        for permission in [
            "allow-ocsr-engine-status",
            "allow-ocsr-engine-install",
            "allow-ocsr-engine-cancel-install",
            "allow-ocsr-engine-uninstall",
            "allow-ocsr-recognize-image",
            "allow-ocsr-recognize-cancel",
        ] {
            assert!(
                permissions.iter().any(|item| item == permission),
                "missing {permission}"
            );
        }
    }

    #[test]
    fn bundled_requirements_are_the_reviewed_hash_lock() {
        for target in [
            platform::EngineTarget::MacosAarch64,
            platform::EngineTarget::MacosX86_64,
        ] {
            assert_reviewed_hash_lock(requirements::RequirementsProfile::for_target(target));
        }
    }

    fn assert_reviewed_hash_lock(profile: requirements::RequirementsProfile) {
        let path = Path::new(env!("CARGO_MANIFEST_DIR")).join(profile.path);
        let requirements = fs::read_to_string(&path).unwrap_or_else(|error| {
            panic!(
                "{} is missing: generate the reviewed lock and set its SHA-256 pin: {error}",
                path.display()
            )
        });
        assert_eq!(
            pins::text_sha256(requirements.as_bytes()),
            profile.sha256,
            "{} changed: re-lock deliberately and update its REQUIREMENTS_LOCK_SHA256 pin",
            profile.path
        );
        // Every requirement is an exact `==` pin followed by at least one hash, so uv's
        // --require-hashes has something to check for each package.
        let mut lines = requirements.lines().peekable();
        let mut packages = Vec::new();
        while let Some(line) = lines.next() {
            if line.trim().is_empty() || line.starts_with('#') || line.starts_with(' ') {
                continue;
            }
            let spec = line.trim_end_matches('\\').trim();
            let name_version = spec.split(';').next().unwrap_or_default().trim();
            assert!(
                name_version.contains("==") && !name_version.contains("://"),
                "not an exact pin: {line}"
            );
            assert!(
                lines
                    .peek()
                    .is_some_and(|next| next.trim_start().starts_with("--hash=sha256:")),
                "no hash for {line}"
            );
            packages.push(name_version.to_string());
        }
        for pin in [
            format!("numpy=={}", profile.numpy),
            format!("torch=={}", profile.torch),
            format!("torchvision=={}", profile.torchvision),
            format!("rdkit=={}", profile.rdkit),
            format!("opencv-python=={}", profile.opencv_python),
            format!("opencv-python-headless=={}", profile.opencv_python_headless),
        ] {
            assert!(packages.contains(&pin), "missing {pin}");
        }
        // MolScribe itself is not in the lock: it is installed --no-deps from the archive that
        // Rust verified against MOLSCRIBE_SOURCE_SHA256.
        assert!(!requirements.contains("MolScribe/archive"));
        assert!(!packages.iter().any(|pin| pin.starts_with("molscribe")));
    }
}
