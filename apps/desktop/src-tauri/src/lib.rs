mod app_handoff;
mod app_update_install;
/// The administrator side of the Linux `.deb` update; `main.rs` calls it before the app starts.
pub mod app_update_root;
#[cfg(target_os = "linux")]
mod appimage_dialogs;
#[cfg(target_os = "linux")]
mod appimage_single_instance;
mod assistant_mcp;
mod canvas_context_menu;
mod canvas_occlusion;
mod clipboard_formats;
mod clipboard_images;
mod clipboard_limits;
mod dialog_windows;
mod document_session;
mod download_diagnosis;
mod engine3d_rules;
mod export;
mod external_tools;
mod file_drop;
mod file_warnings_window;
mod first_paint;
mod fonts;
mod installed_plugins;
#[cfg(target_os = "linux")]
mod linux_clipboard;
#[cfg(any(target_os = "linux", test))]
mod linux_file_drop;
mod linux_session_end;
#[cfg(any(target_os = "linux", test))]
mod linux_startup;
mod local_engine;
#[cfg(target_os = "macos")]
mod macos_quit;
#[cfg(target_os = "macos")]
mod macos_single_instance;
mod macos_version;
mod main_window_placement;
mod monitor_query;
mod naming_engine;
#[cfg(any(target_os = "linux", test))]
mod native_dialog_parent;
mod network_error;
#[cfg(test)]
mod network_test_http;
mod ocsr_engine;
mod opsin;
mod palette_first_paint;
mod palette_fit_math;
mod palette_map_pin;
mod panel_full_size;
mod panel_window;
mod panel_window_controls;
mod panel_window_frame;
mod perf_log;
mod plugin_package;
#[cfg(test)]
mod plugin_panel_acl_tests;
mod plugin_starter;
mod problem_reports;
mod resizable_toolset_zoom;
mod screen_capture;
mod shortcut_recording_menu;
mod structure_search;
mod toolset_fit;
mod toolset_off_screen;
mod utility_suspension;
#[cfg(test)]
mod utility_suspension_tests;
mod utility_window;
mod webview_context_menus;
#[cfg(test)]
mod webview_context_menus_tests;
#[cfg(any(target_os = "linux", test))]
mod webview_recovery;
mod window_drag;
mod windows_activation_log;
mod windows_clipboard;
mod windows_session_end;

use clipboard_formats::{
    validate_clipboard_items, ClipboardWriteItem, ClipboardWriteResult, ValidatedClipboardItem,
};
use clipboard_images::{ClipboardImageItem, SkippedClipboardImageItem};

use std::{
    collections::HashMap,
    fs,
    io::Write,
    path::{Path, PathBuf},
    process::Command,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant},
};

#[cfg(not(target_os = "macos"))]
use dialog_windows::{raise_shown_window, RaiseMode};
use download_diagnosis::diagnose_download_host;
use panel_window_frame::{toolset_content_placement, toolset_position_in_work_area};
use plugin_starter::plugin_starter_computer;
use tauri::{
    menu::{CheckMenuItem, Menu, MenuItem, MenuItemKind, PredefinedMenuItem, Submenu},
    webview::PageLoadEvent,
    Emitter, Listener, Manager, RunEvent, Runtime, WebviewUrl, WebviewWindowBuilder, WindowEvent,
};
// Linux builds every message prompt through `appimage_dialogs::prompt`.
#[cfg(not(target_os = "linux"))]
use tauri_plugin_dialog::DialogExt;
use webview_context_menus::disable_default_context_menus;

#[cfg(target_os = "macos")]
use objc2::MainThreadMarker;
#[cfg(target_os = "macos")]
use objc2_app_kit::{
    NSEvent, NSFloatingWindowLevel, NSNormalWindowLevel, NSPasteboard, NSPasteboardTypeString,
    NSWindow, NSWindowAnimationBehavior, NSWindowCollectionBehavior, NSWindowLevel,
    NSWindowStyleMask,
};
#[cfg(target_os = "macos")]
use objc2_foundation::NSString;
#[cfg(target_os = "macos")]
use tauri_plugin_sparkle_updater::SparkleUpdaterExt;

const MAIN_WINDOW_LABEL: &str = "main";

/// The single place that decides whether a window label is a document window. Today only the
/// main window is one; the multi-window work must replace this body with a document-window
/// registry lookup.
pub(crate) fn is_document_window(label: &str) -> bool {
    label == MAIN_WINDOW_LABEL
}

#[cfg(test)]
mod document_window_tests {
    use super::is_document_window;

    #[test]
    fn recognizes_only_document_window_labels() {
        assert!(is_document_window("main"));
        for label in ["palette-main", "dialog-x", ""] {
            assert!(!is_document_window(label));
        }
    }
}

/// Helper processes (OPSIN's JVM among them) are console programs. Spawned from a
/// GUI-subsystem app on Windows, each would flash a console window; CREATE_NO_WINDOW suppresses it.
/// A no-op elsewhere.
pub(crate) trait WithoutConsoleWindow {
    fn without_console_window(&mut self) -> &mut Self;
}

impl WithoutConsoleWindow for Command {
    fn without_console_window(&mut self) -> &mut Self {
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            self.creation_flags(CREATE_NO_WINDOW);
        }
        self
    }
}

/// AppRun's working folder is for WebKitGTK. App-owned children start in the user's home
/// unless the caller sets a resource or workspace directory of its own.
fn child_command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let command = Command::new(program);
    #[cfg(target_os = "linux")]
    {
        let mut command = command;
        linux_startup::set_child_directory(&mut command);
        command
    }
    #[cfg(not(target_os = "linux"))]
    command
}

const SPIN3D_DEBUGGER_WINDOW_LABEL: &str = "spin3d-debugger";
const SPIN3D_DEBUGGER_WINDOW_ROUTE: &str = "/?window=spin3d-debugger";
const SPIN3D_DEBUGGER_TOGGLE_COMMAND_ID: &str = "view.toggle3dDebugger";
const PREFERENCES_WINDOW_LABEL: &str = "preferences";
const PREFERENCES_WINDOW_ROUTE: &str = "/?window=preferences";
const PREFERENCES_TOGGLE_COMMAND_ID: &str = "view.togglePreferences";
const CHECK_FOR_UPDATES_COMMAND_ID: &str = "app.checkForUpdates";
/// The two Close Window / Close Tab items (File and Window menus). Native window closes stay
/// native; with multiple document tabs the main window routes document.closeTab to the webview.
/// Two ids because muda item ids are meant to be unique.
#[cfg(target_os = "macos")]
const CLOSE_WINDOW_FILE_MENU_ID: &str = "app.closeWindow.file";
#[cfg(target_os = "macos")]
const CLOSE_WINDOW_WINDOW_MENU_ID: &str = "app.closeWindow.window";
/// Linux: muda's predefined Minimize, Maximize and Close Window are unsupported in GTK menus, so
/// Linux builds ordinary items backed by these registry commands (`windowCommands.ts`). A click
/// routes to the webview like any other menu command, and the command asks for the native action
/// on the document window over `WINDOW_ACTION_EVENT`. macOS and Windows keep the predefined items.
const WINDOW_MINIMIZE_COMMAND_ID: &str = "window.minimize";
const WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID: &str = "window.toggleMaximize";
const WINDOW_CLOSE_COMMAND_ID: &str = "window.close";
/// Routed only on Linux, the one build whose menu carries them (`is_routed_menu_command`).
const LINUX_WINDOW_COMMAND_IDS: &[&str] = &[
    WINDOW_MINIMIZE_COMMAND_ID,
    WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID,
    WINDOW_CLOSE_COMMAND_ID,
];
/// File ▸ Close Window has its own id because muda item ids are meant to be unique; it routes as
/// `window.close`, like the Window menu's item (`linux_menu_command_id`).
#[cfg(any(target_os = "linux", test))]
const LINUX_CLOSE_WINDOW_FILE_MENU_ID: &str = "window.close.fileMenu";
/// Sent by the window commands with `{ commandId }`. Mirrors `WINDOW_ACTION_EVENT` in
/// apps/desktop/src/windowCommands.ts.
#[cfg(any(target_os = "linux", test))]
const WINDOW_ACTION_EVENT: &str = "chemdraft://window-action";
const DOM_COMMAND_EVENT: &str = "chemdraft:native-command";
/// Which toolbar control a drawing tool was chosen through, dispatched by Rust into the toolbar
/// windows (`toolbarToolChoice.ts`). Only Rust can put a DOM event into another webview.
const TOOLBAR_TOOL_CHOICE_DOM_EVENT: &str = "chemdraft:toolbar-tool-choice";
#[cfg(target_os = "macos")]
const PALETTE_POINTER_EVENT: &str = "chemdraft://palette-pointer";
/// macOS: the pointer poll's leave. Linux: a GTK leave-notify on the palette
/// (install_toolset_pointer_leave). Windows never emits it.
const PALETTE_POINTER_LEAVE_EVENT: &str = "chemdraft://palette-pointer-leave";
const OPEN_DOCUMENT_EVENT: &str = "chemdraft://open-document";
const TOOLSET_WINDOW_STATE_EVENT: &str = "chemdraft://toolset-window-state";
const TOOLSET_TOGGLE_PREFIX: &str = "view.toolset.toggle.";
/// Namespace for plugin command ids (manifest-enforced). Native menu clicks on ids with this prefix
/// are routed to the webview, which invokes the plugin command (ADR-0016).
const PLUGIN_COMMAND_PREFIX: &str = "plugin.";
const AGENT_BRIDGE_ENV_VAR: &str = "CHEMDRAFT_AGENT_BRIDGE";
const AGENT_BRIDGE_CLI_ARG: &str = "--chemdraft-agent-bridge";
const ENGINE3D_PROTOCOL_VERSION: u32 = 2;
const STRUCTURE_INTERACTIVE3D_COMMAND_ID: &str = "structure.openInteractive3d";
/// `CHEMDRAFT_ENGINE3D_LOG=1` turns on the Interactive 3D diagnostic on stderr (`engine3d_log`).
/// Off by default, and the same on every platform.
const ENGINE3D_LOG_ENV_VAR: &str = "CHEMDRAFT_ENGINE3D_LOG";
/// Set once app exit begins. Quit teardown destroys every palette window; without this guard those
/// Destroyed events would be recorded as user closes (visible: false) and clobber the saved
/// open-palette set that the next launch restores.
static APP_QUITTING: AtomicBool = AtomicBool::new(false);

/// Application-menu Quit on macOS, File ▸ Exit elsewhere.
const APP_QUIT_COMMAND_ID: &str = "app.quit";
/// Sent with the `committed` phase once native quit can no longer be cancelled. The document
/// window flushes its session and answers with `quit_after_flush`. Mirrors `QUIT_FLUSH_REQUEST_EVENT` in
/// apps/desktop/src/window-manager/index.ts.
const QUIT_FLUSH_REQUEST_EVENT: &str = "chemdraft://flush-before-quit";
/// How long a quit waits for the document window's flush before quitting anyway.
const QUIT_FLUSH_GRACE: Duration = Duration::from_secs(3);
/// How long the event loop gets to end the app once a quit is decided, before the process ends
/// itself (Windows; see `QuitHost::force_exit`).
const EXIT_WATCHDOG: Duration = Duration::from_secs(2);

/// The app's quit flow. Tests run their own `QuitFlow` with a fake host and short timings.
static QUIT: QuitFlow = QuitFlow::new(&APP_QUITTING, QUIT_FLUSH_GRACE, EXIT_WATCHDOG);
static ASK_TO_SAVE_ON_QUIT: AtomicBool = AtomicBool::new(false);
const QUIT_PROMPT_REQUEST_EVENT: &str = "chemdraft://prompt-before-quit";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum QuitPromptPhase {
    Idle,
    AwaitingWindow,
    Showing,
    Flushing,
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, PartialEq, Eq)]
enum AppkitQuitDecision {
    TerminateNow,
    Prompt,
    DeferReply,
    WaitForReply,
}

#[cfg(any(target_os = "macos", test))]
fn appkit_quit_decision(
    is_macos: bool,
    enabled: bool,
    quitting: bool,
    reply_pending: bool,
    reason: u32,
) -> AppkitQuitDecision {
    if !is_macos {
        return AppkitQuitDecision::TerminateNow;
    }
    if reply_pending {
        return AppkitQuitDecision::WaitForReply;
    }
    if quitting {
        return AppkitQuitDecision::TerminateNow;
    }
    if enabled {
        // System termination must never wait for a save prompt.
        return if reason == 0 || reason == u32::from_be_bytes(*b"quit") {
            AppkitQuitDecision::Prompt
        } else {
            AppkitQuitDecision::DeferReply
        };
    }
    AppkitQuitDecision::DeferReply
}

#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum AppkitReplyState {
    Idle,
    Pending,
    Claimed,
    Delivered,
}

#[cfg(any(target_os = "macos", test))]
impl AppkitReplyState {
    fn awaiting_delivery(self) -> bool {
        matches!(self, Self::Pending | Self::Claimed)
    }
}

#[cfg(any(target_os = "macos", test))]
type AppkitReplyTask = std::sync::Arc<dyn Fn() + Send + Sync>;

/// A dispatch failure leaves the reply claimed until the native fallback actually runs it.
/// Both dispatchers share one consumable reply, even if a failed dispatcher retained its task.
#[cfg(any(target_os = "macos", test))]
fn dispatch_appkit_reply_with<E>(
    flow: &'static QuitFlow,
    on_main_thread: bool,
    dispatch: impl FnOnce(AppkitReplyTask) -> Result<(), E>,
    fallback: impl FnOnce(AppkitReplyTask),
    reply: impl FnOnce() + Send + 'static,
) -> Result<(), E> {
    let reply = Mutex::new(Some(reply));
    let deliver: AppkitReplyTask = std::sync::Arc::new(move || {
        let reply = reply.lock().unwrap().take();
        if let Some(reply) = reply {
            reply();
            *flow.appkit_reply.lock().unwrap() = AppkitReplyState::Delivered;
        }
    });
    if on_main_thread {
        deliver();
        return Ok(());
    }
    if let Err(error) = dispatch(deliver.clone()) {
        fallback(deliver);
        return Err(error);
    }
    Ok(())
}

/// A quit's state and timings. A visible save prompt can pause the grace and cancel a request;
/// AppKit termination uses its reply handshake, while menu quits retain the exit watchdog.
struct QuitFlow {
    /// Set while a quit is requested; cancellation permits another request.
    requested: AtomicBool,
    /// Set once the quit is decided (`quit_now`); the app's is `APP_QUITTING`.
    quitting: &'static AtomicBool,
    /// Set once the exit watchdog is running, so it is started at most once.
    watchdog_armed: AtomicBool,
    /// Confirmation joins final frame writes once, inside the original flush grace.
    position_drain_started: AtomicBool,
    /// Generation and visible-prompt flag, serialized with timeout/cancel decisions.
    prompt: Mutex<(u64, QuitPromptPhase)>,
    next_request_id: AtomicU64,
    flush: Mutex<Option<QuitFlush>>,
    /// Claiming a reply and delivering it on the main thread are separate transitions.
    #[cfg(any(target_os = "macos", test))]
    appkit_reply: Mutex<AppkitReplyState>,
    flush_grace: Duration,
    exit_watchdog: Duration,
}

#[derive(Clone, Copy)]
struct QuitFlush {
    id: u64,
    confirmed: bool,
}

impl QuitFlow {
    fn in_progress(&self) -> bool {
        self.requested.load(Ordering::SeqCst) || self.quitting.load(Ordering::SeqCst)
    }

    /// Any quit-prompt phase (awaiting the document window, showing, flushing) or a requested or
    /// decided quit. `in_progress` alone is false while the prompt awaits its window or shows.
    fn prompt_or_quit_under_way(&self) -> bool {
        self.prompt.lock().unwrap().1 != QuitPromptPhase::Idle || self.in_progress()
    }

    // The user can still use save dialogs while the prompt is up, but a second launch
    // must wait for cancellation or take over after a confirmed quit.
    #[cfg(target_os = "macos")]
    fn refuses_macos_launch(&self) -> bool {
        self.prompt_or_quit_under_way()
    }

    const fn new(
        quitting: &'static AtomicBool,
        flush_grace: Duration,
        exit_watchdog: Duration,
    ) -> Self {
        Self {
            requested: AtomicBool::new(false),
            prompt: Mutex::new((0, QuitPromptPhase::Idle)),
            next_request_id: AtomicU64::new(1),
            flush: Mutex::new(None),
            #[cfg(any(target_os = "macos", test))]
            appkit_reply: Mutex::new(AppkitReplyState::Idle),
            quitting,
            watchdog_armed: AtomicBool::new(false),
            position_drain_started: AtomicBool::new(false),
            flush_grace,
            exit_watchdog,
        }
    }

    /// Menu, window-close, and OS termination all share one committed flush.
    fn begin_flush(&self, prompt_id: Option<u64>) -> (u64, bool) {
        let mut flush = self.flush.lock().unwrap();
        if let Some(existing) = *flush {
            return (existing.id, false);
        }
        let id = prompt_id.unwrap_or_else(|| self.next_request_id.fetch_add(1, Ordering::SeqCst));
        *flush = Some(QuitFlush {
            id,
            confirmed: false,
        });
        (id, true)
    }

    fn request_flush<E>(&self, emit: impl FnOnce(u64) -> Result<(), E>) -> Result<u64, E> {
        let (request_id, started) = self.begin_flush(None);
        if !started {
            return Ok(request_id);
        }
        if let Err(error) = emit(request_id) {
            let mut flush = self.flush.lock().unwrap();
            if flush.is_some_and(|current| current.id == request_id) {
                *flush = None;
            }
            return Err(error);
        }
        Ok(request_id)
    }

    fn confirm_flush(&self, request_id: u64) -> bool {
        let mut flush = self.flush.lock().unwrap();
        let Some(current) = flush.as_mut() else {
            return false;
        };
        if current.id != request_id || current.confirmed {
            return false;
        }
        current.confirmed = true;
        true
    }

    #[cfg(any(windows, target_os = "linux", test))]
    fn flush_confirmed(&self, request_id: u64) -> bool {
        self.flush
            .lock()
            .unwrap()
            .is_some_and(|flush| flush.id == request_id && flush.confirmed)
    }
}

/// Every committed flush comes here, the Windows and Linux session ends included, so the handoff
/// menu clicks end here too (`QuitHost::end_handoff_clicks`), before the document is asked.
fn request_document_quit_flush<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::Result<Option<u64>> {
    if let Some(handoff) = app.try_state::<app_handoff::State>() {
        handoff.end_for_quit();
    }
    if app.get_webview_window(MAIN_WINDOW_LABEL).is_none() {
        return Ok(None);
    }
    QUIT.request_flush(|request_id| {
        app.emit_to(
            MAIN_WINDOW_LABEL,
            QUIT_FLUSH_REQUEST_EVENT,
            serde_json::json!({ "phase": "committed", "requestId": request_id }),
        )
    })
    .map(Some)
}

/// How a quit was decided. The forced-exit line names it, since only a confirmed flush means the
/// last edits were saved.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum QuitReason {
    /// The document window confirmed its session flush (`quit_after_flush`).
    FlushConfirmed,
    /// The document window did not answer within the flush grace.
    GraceExpired,
    /// There was no document window to ask.
    NoDocument,
    /// The user asked again while the macOS quit was waiting for its flush.
    RepeatedRequest,
}

impl QuitReason {
    fn describe(self) -> &'static str {
        match self {
            Self::FlushConfirmed => "after the session flush was confirmed",
            Self::GraceExpired => "after the flush grace expired (session flush not confirmed)",
            Self::NoDocument => "with no document window to flush",
            Self::RepeatedRequest => "after a repeated quit request (session flush not confirmed)",
        }
    }
}

/// The watchdog's stderr line: the quit's path, then how long the event loop was given.
#[cfg_attr(not(windows), allow(dead_code))]
fn forced_exit_message(reason: QuitReason, waited: Duration) -> String {
    format!(
        "ChemDraft: forced exit {}; event loop did not exit within {} s",
        reason.describe(),
        waited.as_secs()
    )
}

/// What the quit flow does to the app. A fake stands in for it in the tests.
trait QuitHost: Clone + Send + 'static {
    /// Asks the document window to flush its session; false when there is none to ask.
    fn ask_document_to_flush(&self) -> bool;
    fn ask_document_to_prompt(&self, request_id: u64) -> bool {
        let _ = request_id;
        self.ask_document_to_flush()
    }
    /// Independent timers never join persistence workers.
    fn schedule_after(&self, wait: Duration, task: impl FnOnce() + Send + 'static) {
        let deadline = Instant::now() + wait;
        thread::spawn(move || {
            thread::sleep(deadline.saturating_duration_since(Instant::now()));
            task();
        });
    }
    fn dispatch_worker(&self, task: impl FnOnce() + Send + 'static) {
        thread::spawn(task);
    }
    fn drain_pending_position_writes(&self) {}
    /// Ends every app handoff menu click, as closing the document window does, once a quit is
    /// committed: running companion work then starts no further step or attempt and opens nothing,
    /// while a step already running finishes within its limit (the exit's `shutdown` stops it).
    /// No click arms after it, even one that checked for a quit just before the commit.
    fn end_handoff_clicks(&self);
    /// Asks the event loop, on the main thread, to end the app.
    fn exit(&self);
    /// Completes the pending AppKit termination handshake on the main thread.
    #[cfg(any(target_os = "macos", test))]
    fn reply_to_appkit_termination(&self, _flow: &'static QuitFlow) {
        unreachable!("AppKit termination is only available on macOS");
    }
    /// Ends the process now, from the watchdog thread.
    fn force_exit(&self, waited: Duration, reason: QuitReason);
}

impl<R: Runtime> QuitHost for tauri::AppHandle<R> {
    fn ask_document_to_flush(&self) -> bool {
        let app = self.clone();
        // Queue the request after applicationShouldTerminate returns TerminateLater.
        self.dispatch_worker(move || {
            let request = app.clone();
            if let Err(error) = app.run_on_main_thread(move || {
                if !matches!(request_document_quit_flush(&request), Ok(Some(_))) {
                    complete_quit_flush_with(&QUIT, &request, QuitReason::NoDocument);
                }
            }) {
                eprintln!("Could not dispatch session flush: {error}");
                // The independent grace still completes the quit.
            }
        });
        true
    }

    fn drain_pending_position_writes(&self) {
        // Capture and close native dialogs only after the renderer has written the session.
        let app = self.clone();
        if let Err(error) =
            run_on_main_thread_blocking(self, move || capture_quit_window_frames(&app))
        {
            eprintln!("Could not dispatch final dialog capture: {error}");
        }
        LAYOUT_POSITION_WRITER.drain();
        dialog_windows::drain_pending_position_writes();
    }

    fn ask_document_to_prompt(&self, request_id: u64) -> bool {
        self.get_webview_window(MAIN_WINDOW_LABEL).is_some()
            && self
                .emit_to(MAIN_WINDOW_LABEL, QUIT_PROMPT_REQUEST_EVENT, request_id)
                .is_ok()
    }

    fn end_handoff_clicks(&self) {
        if let Some(handoff) = self.try_state::<app_handoff::State>() {
            handoff.end_for_quit();
        }
    }

    fn exit(&self) {
        tauri::AppHandle::exit(self, 0);
    }

    #[cfg(target_os = "macos")]
    fn reply_to_appkit_termination(&self, flow: &'static QuitFlow) {
        macos_quit::reply_to_termination(self, flow);
    }

    /// Windows: `exit` only asks the event loop to stop, and the event loop runs on the main thread,
    /// which a window build can hold for many seconds: each WebView2 is built there, and on a busy
    /// machine one build took 12 s. A document-window close then saved the session at once but did
    /// not quit for 10 s to 2 min, and the next launch handed itself to the dying process through
    /// the single-instance lock. The session is written (or its grace has run out) before a quit is
    /// decided, and nothing else waits for exit: updates install when accepted, frames and plugin
    /// storage are written as they change, there is no log to flush. Only the OCSR engine's
    /// children outlive a process (their own process group, no job object), so they are killed
    /// first.
    #[cfg(windows)]
    fn force_exit(&self, waited: Duration, reason: QuitReason) {
        eprintln!("{}", forced_exit_message(reason, waited));
        self.state::<app_handoff::State>().stop_processes();
        self.state::<ocsr_engine::OcsrEngineState>()
            .kill_for_forced_exit();
        self.state::<naming_engine::NamingEngineState>()
            .kill_for_forced_exit();
        // TerminateProcess, not std::process::exit: ExitProcess runs every DLL's detach, and
        // WebView2's spent about 3 s tearing down there (once raising a dialog), so a forced exit
        // took flush + 5 s. The session is written, the OCSR children are killed, and stderr is
        // unbuffered: nothing is left for a detach to do.
        use windows_sys::Win32::System::Threading::{GetCurrentProcess, TerminateProcess};
        // SAFETY: GetCurrentProcess returns a pseudo-handle that needs no closing, and terminating
        // this process is the intent; the call does not return when it succeeds.
        unsafe {
            TerminateProcess(GetCurrentProcess(), 0);
        }
        std::process::exit(0);
    }

    /// Only Windows needs a forced process exit for stuck WebView2 teardown. On macOS and
    /// Linux, leave teardown to the event loop after the bounded flush wait.
    #[cfg(not(windows))]
    fn force_exit(&self, waited: Duration, reason: QuitReason) {
        eprintln!(
            "ChemDraft: event loop did not exit within {} s of the quit (decided {}); leaving it to the event loop",
            waited.as_secs(),
            reason.describe()
        );
    }
}

/// Quit without losing the last edits. The session autosave is an 800 ms debounce in the
/// webview, so exiting straight away dropped anything edited in
/// the last moment. Ask the document window to flush first; it confirms through `quit_after_flush`,
/// and a grace timer quits regardless if the webview can't answer.
fn request_quit<R: Runtime>(app: &tauri::AppHandle<R>) {
    if windows_session_end::in_progress() || linux_session_end::in_progress() {
        return;
    }
    if ASK_TO_SAVE_ON_QUIT.load(Ordering::SeqCst) {
        // A repeated menu/Dock quit also reveals a prompt that was subsequently minimized.
        if prompt_waits_for_user(&QUIT) {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                let reveal = window.clone();
                let _ = window.run_on_main_thread(move || {
                    let _ = reveal.unminimize();
                    let _ = reveal.show();
                    let _ = reveal.set_focus();
                });
            }
        }
        request_prompted_quit_with(&QUIT, app);
    } else {
        request_quit_with(&QUIT, app, cfg!(target_os = "macos"));
    }
}

/// A quit is committed (a flush requested or the quit decided), so no app handoff click may arm.
/// The handoff reads it under its arms lock (`app_handoff::State::arm_click`), so it must keep to
/// atomic flags and take no lock.
pub(crate) fn quit_committed() -> bool {
    QUIT.in_progress()
}

fn prompt_waits_for_user(flow: &QuitFlow) -> bool {
    matches!(
        flow.prompt.lock().unwrap().1,
        QuitPromptPhase::AwaitingWindow | QuitPromptPhase::Showing
    )
}

// Preference-off and system termination share the original #99 flush handshake.
fn request_quit_with<H: QuitHost>(flow: &'static QuitFlow, host: &H, force_repeated_quit: bool) {
    if flow.requested.swap(true, Ordering::SeqCst) {
        if force_repeated_quit {
            quit_now_with(flow, host, QuitReason::RepeatedRequest);
        }
        return;
    }
    // The quit is committed: as a window close does, end the handoff clicks before the flush.
    host.end_handoff_clicks();
    arm_quit_flush_grace(flow, host);
    if !host.ask_document_to_flush() {
        quit_now_with(flow, host, QuitReason::NoDocument);
    }
}

fn arm_quit_flush_grace<H: QuitHost>(flow: &'static QuitFlow, host: &H) {
    let timer_host = host.clone();
    host.schedule_after(flow.flush_grace, move || {
        expire_quit_flush_with(flow, &timer_host);
    });
}

/// Read native frames on the main thread and queue their writes for the bounded drain.
fn capture_quit_window_frames<R: Runtime>(app: &tauri::AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
        let webview: &tauri::Webview<R> = window.as_ref();
        if let Err(error) = persist_main_window_geometry(&webview.window()) {
            eprintln!("Could not capture ChemDraft main window frame for quit: {error}");
        }
    }
    dialog_windows::dismiss_owned(app, "quit");
}

/// Session confirmation has priority; only then join geometry workers. The deadline never joins.
fn complete_quit_flush_with<H: QuitHost>(flow: &'static QuitFlow, host: &H, reason: QuitReason) {
    if windows_session_end::in_progress()
        || linux_session_end::in_progress()
        || flow.position_drain_started.swap(true, Ordering::SeqCst)
    {
        return;
    }
    let drain_host = host.clone();
    host.dispatch_worker(move || {
        drain_host.drain_pending_position_writes();
        quit_now_with(flow, &drain_host, reason);
    });
}

fn expire_quit_flush_with<H: QuitHost>(flow: &'static QuitFlow, host: &H) {
    quit_now_with(flow, host, QuitReason::GraceExpired);
}

/// AppKit keeps the original Dock/AppleScript/system termination request open while we flush.
/// If a menu quit already requested a flush, reuse it and its existing deadline.
/// False means another quit was already decided, so the delegate must return TerminateNow.
#[cfg(any(target_os = "macos", test))]
fn request_appkit_quit_with<H: QuitHost>(flow: &'static QuitFlow, host: &H) -> bool {
    let mut reply = flow.appkit_reply.lock().unwrap();
    if *reply != AppkitReplyState::Idle {
        return true;
    }
    if flow.quitting.load(Ordering::SeqCst) {
        return false;
    }
    *reply = AppkitReplyState::Pending;
    drop(reply);
    // Logout supersedes a pending ordinary save prompt, including its timers and late answers.
    flow.prompt.lock().unwrap().1 = QuitPromptPhase::Flushing;
    request_quit_with(flow, host, false);
    true
}

fn request_prompted_quit_with<H: QuitHost>(flow: &'static QuitFlow, host: &H) -> Option<u64> {
    let mut prompt = flow.prompt.lock().unwrap();
    if prompt.1 != QuitPromptPhase::Idle
        || flow.requested.load(Ordering::SeqCst)
        || flow.quitting.load(Ordering::SeqCst)
    {
        return None;
    }
    prompt.0 = flow.next_request_id.fetch_add(1, Ordering::SeqCst);
    prompt.1 = QuitPromptPhase::AwaitingWindow;
    let request_id = prompt.0;
    drop(prompt);
    if !host.ask_document_to_prompt(request_id) {
        quit_now_with(flow, host, QuitReason::NoDocument);
    } else {
        arm_prompt_grace(flow, host, request_id, QuitPromptPhase::AwaitingWindow);
    }
    Some(request_id)
}

fn arm_prompt_grace<H: QuitHost>(
    flow: &'static QuitFlow,
    host: &H,
    request_id: u64,
    phase: QuitPromptPhase,
) {
    let timer_host = host.clone();
    host.schedule_after(flow.flush_grace, move || {
        let expired = {
            let prompt = flow.prompt.lock().unwrap();
            if *prompt == (request_id, phase) && !flow.quitting.load(Ordering::SeqCst) {
                // Serialize expiration with Cancel, then release the lock before dispatching exit.
                flow.quitting.store(true, Ordering::SeqCst);
                true
            } else {
                false
            }
        };
        if expired {
            quit_now_with(flow, &timer_host, QuitReason::GraceExpired);
        }
    });
}

fn resume_prompted_quit_with<H: QuitHost>(
    flow: &'static QuitFlow,
    host: &H,
    request_id: u64,
) -> bool {
    let mut prompt = flow.prompt.lock().unwrap();
    if prompt.0 != request_id
        || !matches!(
            prompt.1,
            QuitPromptPhase::AwaitingWindow | QuitPromptPhase::Showing
        )
        || flow.quitting.load(Ordering::SeqCst)
        || !flow.begin_flush(Some(request_id)).1
    {
        return false;
    }
    prompt.1 = QuitPromptPhase::Flushing;
    flow.requested.store(true, Ordering::SeqCst);
    drop(prompt);
    // The prompt was answered with quit: the quit is committed from here.
    host.end_handoff_clicks();
    arm_prompt_grace(flow, host, request_id, QuitPromptPhase::Flushing);
    true
}

/// The session is written, or its grace has run out. Reply to a deferred AppKit termination;
/// otherwise arm the exit watchdog here and nowhere else, then request event-loop exit.
fn quit_now_with<H: QuitHost>(flow: &'static QuitFlow, host: &H, reason: QuitReason) {
    if windows_session_end::in_progress() || linux_session_end::in_progress() {
        // The committed system shutdown owns the flush and the exit deadline.
        return;
    }
    // A prompt whose grace ran out decides the quit here without a flush request.
    host.end_handoff_clicks();
    #[cfg(any(target_os = "macos", test))]
    {
        let mut reply = flow.appkit_reply.lock().unwrap();
        // Confirmation and deadline race for this transition. Late confirmations/timeouts
        // must neither reply again nor fall through to AppHandle::exit.
        match *reply {
            AppkitReplyState::Claimed | AppkitReplyState::Delivered => return,
            AppkitReplyState::Pending => {
                // A menu repeat must not complete AppKit's handshake before the flush/deadline.
                if reason == QuitReason::RepeatedRequest {
                    return;
                }
                *reply = AppkitReplyState::Claimed;
                // Let Tao's applicationWillTerminate -> RunEvent::Exit do normal cleanup.
                // Any ExitRequested in between must also pass without requesting a new flush.
                flow.quitting.store(true, Ordering::SeqCst);
                drop(reply);
                if reason == QuitReason::NoDocument {
                    // This path can run inside applicationShouldTerminate. Dispatch from a
                    // worker so its TerminateLater return precedes the main-thread YES.
                    let host = host.clone();
                    thread::spawn(move || host.reply_to_appkit_termination(flow));
                } else {
                    host.reply_to_appkit_termination(flow);
                }
                return;
            }
            AppkitReplyState::Idle => {
                flow.quitting.store(true, Ordering::SeqCst);
            }
        }
    }
    // Raised first so the palette teardown that follows isn't recorded as user closes.
    #[cfg(not(any(target_os = "macos", test)))]
    flow.quitting.store(true, Ordering::SeqCst);
    if !flow.watchdog_armed.swap(true, Ordering::SeqCst) {
        let timer_host = host.clone();
        let wait = flow.exit_watchdog;
        host.schedule_after(wait, move || {
            timer_host.force_exit(wait, reason);
        });
    }
    host.exit();
}

/// The document window's answer to `QUIT_FLUSH_REQUEST_EVENT`: its session is written, quit now.
/// `async`, so it runs on a worker: a sync command runs on the main thread, and when a window build
/// held that thread the answer waited too, so the quit (and the exit watchdog) started only when the
/// 3 s grace ran out. Deciding here posts the exit request or AppKit reply to the main thread.
#[tauri::command]
async fn quit_after_flush(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request_id: u64,
) -> Result<(), String> {
    authorize_quit_window(window.label())?;
    if QUIT.confirm_flush(request_id) {
        #[cfg(target_os = "linux")]
        linux_session_end::acknowledge_flush();
        complete_quit_flush_with(&QUIT, &app, QuitReason::FlushConfirmed);
    }
    Ok(())
}

fn authorize_quit_window(label: &str) -> Result<(), String> {
    if label == MAIN_WINDOW_LABEL {
        Ok(())
    } else {
        Err("Only the document window can control quitting.".into())
    }
}

fn acknowledge_quit_prompt(flow: &QuitFlow, request_id: u64, visible: bool) -> bool {
    let mut prompt = flow.prompt.lock().unwrap();
    if !visible
        || prompt.0 != request_id
        || !matches!(
            prompt.1,
            QuitPromptPhase::AwaitingWindow | QuitPromptPhase::Showing
        )
        || flow.quitting.load(Ordering::SeqCst)
    {
        return false;
    }
    prompt.1 = QuitPromptPhase::Showing;
    true
}

#[derive(Debug, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
enum QuitCancelOutcome {
    Cancelled,
    Superseded,
    Committed,
}

fn cancel_quit_with(flow: &QuitFlow, request_id: u64) -> QuitCancelOutcome {
    let mut prompt = flow.prompt.lock().unwrap();
    if prompt.1 == QuitPromptPhase::Flushing || flow.in_progress() {
        return QuitCancelOutcome::Committed;
    }
    if request_id == 0 || prompt.0 != request_id {
        return QuitCancelOutcome::Superseded;
    }
    prompt.1 = QuitPromptPhase::Idle;
    QuitCancelOutcome::Cancelled
}

#[tauri::command]
async fn set_quit_prompt_enabled(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<(), String> {
    authorize_quit_window(window.label())?;
    ASK_TO_SAVE_ON_QUIT.store(enabled, Ordering::SeqCst);
    Ok(())
}

#[tauri::command]
async fn prepare_quit_prompt(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request_id: u64,
) -> Result<bool, String> {
    authorize_quit_window(window.label())?;
    if *QUIT.prompt.lock().unwrap() != (request_id, QuitPromptPhase::AwaitingWindow)
        || QUIT.quitting.load(Ordering::SeqCst)
    {
        return Ok(false);
    }
    let reveal = window.clone();
    run_on_main_thread_blocking(&window, move || {
        if *QUIT.prompt.lock().unwrap() != (request_id, QuitPromptPhase::AwaitingWindow)
            || QUIT.quitting.load(Ordering::SeqCst)
        {
            return Ok(false);
        }
        // Awaiting the prompt is not shutdown: file panels and utility suspension are permitted.
        reveal.unminimize().map_err(|e| e.to_string())?;
        reveal.show().map_err(|e| e.to_string())?;
        reveal.set_focus().map_err(|e| e.to_string())?;
        let _ = app;
        Ok(true)
    })?
}

#[tauri::command]
async fn quit_prompt_showing(
    window: tauri::WebviewWindow,
    request_id: u64,
) -> Result<bool, String> {
    authorize_quit_window(window.label())?;
    let visible = window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true);
    Ok(acknowledge_quit_prompt(&QUIT, request_id, visible))
}

#[tauri::command]
async fn cancel_quit(
    window: tauri::WebviewWindow,
    request_id: u64,
) -> Result<QuitCancelOutcome, String> {
    authorize_quit_window(window.label())?;
    Ok(cancel_quit_with(&QUIT, request_id))
}

#[tauri::command]
async fn request_quit_after_close(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<(), String> {
    authorize_quit_window(window.label())?;
    request_quit(&app);
    Ok(())
}

#[tauri::command]
async fn resume_quit_after_prompt(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request_id: u64,
) -> Result<bool, String> {
    authorize_quit_window(window.label())?;
    Ok(resume_prompted_quit_with(&QUIT, &app, request_id))
}

#[tauri::command]
async fn confirm_prompted_quit(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request_id: u64,
) -> Result<(), String> {
    quit_after_flush(app, window, request_id).await
}

const TOOLSET_LAYOUT_STATE_FILENAME: &str = "toolbar-state.json";
const TOOLSET_CUSTOMIZATION_STATE_FILENAME: &str = "toolbar-layout-state.json";
const TOOLSET_CUSTOMIZATION_EXTENSIONS_FILENAME: &str = "toolbar-layout-state.v2.json";
const DOCUMENT_SESSION_FILENAME: &str = "document-session.json";
const ABOUT_COMMAND_ID: &str = "help.about";
/// View > Zoom In, Zoom Out and Actual Size run the toolbar zoom widget's own commands
/// (`documentZoom.ts`); Actual Size is its 100% preset.
const ZOOM_IN_COMMAND_ID: &str = "view.zoomIn";
const ZOOM_OUT_COMMAND_ID: &str = "view.zoomOut";
const ACTUAL_SIZE_COMMAND_ID: &str = "view.zoomPercent.100";
const MENU_COMMAND_IDS: &[&str] = &[
    "table.insertDialog",
    "template.insertDialog",
    "edit.undo",
    "edit.redo",
    "edit.selectAll",
    "clipboard.copyAs.smiles",
    "clipboard.copyAs.inchi",
    "clipboard.copyAs.inchiKey",
    "clipboard.copyAs.cdxml",
    "clipboard.copyAs.mol",
    "clipboard.copyAs.molV2000",
    "clipboard.copyAs.svg",
    "clipboard.copyAs.png",
    "document.new",
    "document.open",
    "document.save",
    "document.saveAs",
    "export.open",
    "page.setSize.letter",
    "page.setSize.legal",
    "page.setSize.a4",
    "page.setSize.a3",
    "page.setSize.a2",
    "page.setSize.a1",
    "page.setSize.a0",
    "page.setSize.a5",
    "page.setSizeCustom",
    "page.setOrientation.portrait",
    "page.setOrientation.landscape",
    ZOOM_IN_COMMAND_ID,
    ZOOM_OUT_COMMAND_ID,
    ACTUAL_SIZE_COMMAND_ID,
    "view.toggleRulers",
    "view.toggleCrosshairs",
    "view.customizeToolbars",
    "view.customizeMainToolbar",
    "layout.group",
    "layout.ungroup",
    SPIN3D_DEBUGGER_TOGGLE_COMMAND_ID,
    PREFERENCES_TOGGLE_COMMAND_ID,
    "structure.cleanup2d",
    "text.convertToAtomLabel",
    "atom.clearIsotope",
    "analyze.molecularProperties",
    "chemistry.validateSelection",
    STRUCTURE_INTERACTIVE3D_COMMAND_ID,
    "plugins.manage",
    "plugins.vibeCodeStarter",
    ABOUT_COMMAND_ID,
    "help.showTour",
    "help.reportBug",
];

/// A plugin's contributed menu item, synced from the webview (which owns the plugin registry) so the
/// native menu can include it. Plugin ids route by prefix; core items opt in explicitly (ADR-0016).
#[derive(Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct PluginMenuItemInput {
    id: String,
    #[serde(default)]
    core_routed: bool,
    #[serde(default)]
    separator_before: bool,
    label: String,
    #[serde(default = "default_plugin_menu_location")]
    location: String,
    #[serde(default = "default_menu_item_enabled")]
    enabled: bool,
}

fn default_plugin_menu_location() -> String {
    "analyze".to_owned()
}

fn default_menu_item_enabled() -> bool {
    true
}

fn is_core_routed_dynamic_menu_command(command_id: &str, items: &[PluginMenuItemInput]) -> bool {
    items
        .iter()
        .any(|item| item.core_routed && item.id == command_id)
}

fn plugin_menu_items_in<'a>(
    items: &'a [PluginMenuItemInput],
    location: &str,
) -> Vec<&'a PluginMenuItemInput> {
    items
        .iter()
        .filter(|item| item.location == location)
        .collect()
}

/// The plugin menu items last synced from the webview. Read by every menu rebuild so the items
/// survive toolset-driven rebuilds, not only plugin syncs.
#[derive(Default)]
struct PluginNativeMenuItems(std::sync::Mutex<Vec<PluginMenuItemInput>>);

/// The Toolbars-menu rows and View-toggle state last pushed by JS (`set_toolbars_menu`). Stored so a
/// plugin-menu sync (`sync_plugin_menu_items`) can rebuild the whole native menu from the same model
/// without waiting for the next toolbar push — the menu's source of truth stays the TS toolbar registry.
#[derive(Default)]
struct ToolbarsMenuModel(std::sync::Mutex<(Vec<ToolbarMenuEntry>, ViewMenuState)>);

/// Set after a failed native update. Only a complete rebuild can trust the cached models again.
#[derive(Default)]
struct NativeMenuNeedsRebuild(AtomicBool);

/// ChemDraft's one built-in keyboard-shortcut set (owner decision, 2026-11-26). Its id, "chemdraw",
/// is a storage and protocol id only and is never shown. The native menu's default accelerators come
/// from it; the user's custom keys arrive from the webview as `MenuAcceleratorOverrides`.
#[derive(
    Clone,
    Copy,
    Debug,
    Default,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    serde::Deserialize,
    serde::Serialize,
)]
#[serde(rename_all = "lowercase")]
enum KeybindingScheme {
    #[default]
    ChemDraw,
}

type MenuAccelerators = std::collections::BTreeMap<String, Option<String>>;

#[derive(Default)]
struct MenuAcceleratorOverrides(Mutex<MenuAccelerators>);

fn native_menu_shortcut<R: Runtime>(
    app: &tauri::AppHandle<R>,
    id: &str,
    default: &str,
) -> Option<String> {
    custom_menu_shortcut(app, id).unwrap_or_else(|| Some(default.to_owned()))
}

fn custom_menu_shortcut<R: Runtime>(app: &tauri::AppHandle<R>, id: &str) -> Option<Option<String>> {
    app.try_state::<MenuAcceleratorOverrides>()
        .and_then(|state| state.0.lock().unwrap().get(id).cloned())
}

#[derive(Clone, Copy, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolsetWindowPosition {
    x: f64,
    y: f64,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolsetWindowState {
    toolset_id: String,
    open: bool,
    focused: bool,
    position: Option<ToolsetWindowPosition>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolsetCommandPayload {
    command_id: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct NativeOpenDocumentPayload {
    #[cfg(target_os = "macos")]
    #[serde(skip_serializing_if = "Option::is_none")]
    receipt: Option<macos_single_instance::RendererReceipt>,
    path: String,
    display_name: String,
    contents: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    bytes: Option<Vec<u8>>,
}

#[derive(Default)]
struct PendingOpenDocument {
    payloads: Mutex<Vec<NativeOpenDocumentPayload>>,
    // Window existence is not a readiness signal: macOS may close every window after setup.
    setup_completed: AtomicBool,
}

#[derive(Debug, PartialEq, Eq)]
enum OpenDocumentDelivery {
    PendingOnly,
    CreateWindowAndEmit,
    ShowWindowAndEmit,
}

impl PendingOpenDocument {
    fn record(
        &self,
        payloads: Vec<NativeOpenDocumentPayload>,
        main_window_exists: bool,
    ) -> Result<OpenDocumentDelivery, String> {
        self.payloads
            .lock()
            .map_err(|error| error.to_string())?
            .extend(payloads);
        Ok(if !self.setup_completed.load(Ordering::SeqCst) {
            OpenDocumentDelivery::PendingOnly
        } else if main_window_exists {
            OpenDocumentDelivery::ShowWindowAndEmit
        } else {
            OpenDocumentDelivery::CreateWindowAndEmit
        })
    }

    fn drain(&self) -> Result<Vec<NativeOpenDocumentPayload>, String> {
        let mut pending = self.payloads.lock().map_err(|error| error.to_string())?;
        Ok(std::mem::take(&mut *pending))
    }
}

#[derive(Default)]
struct ToolsetWindowDirectory {
    // Palette window LABEL -> real toolset id. The label is lossy (non-alphanumerics collapse to
    // '-'), so it can't be reversed by parsing — we record the mapping when the window is created.
    // This lets label->id resolution and window enumeration stop scanning the manifest.
    labels: Mutex<HashMap<String, String>>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardTextItem {
    r#type: String,
    text: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardReadPayload {
    types: Vec<String>,
    text_items: Vec<ClipboardTextItem>,
    image_items: Vec<ClipboardImageItem>,
    skipped_image_items: Vec<SkippedClipboardImageItem>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    skipped_items: Vec<clipboard_limits::SkippedClipboardItem>,
}

#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ClipboardWriteTextItem {
    r#type: String,
    text: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct AgentBridgeStatus {
    enabled: bool,
    source: String,
    env_var: String,
    cli_arg: String,
}

/// The shell's answer to `engine3d_status`: whether this build offers Interactive 3D, the protocol
/// it speaks, the build target, whether the diagnostic is on, and the engine switches set in the
/// shell's environment (verbatim; unset ones are left out so the engine's defaults apply).
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Engine3dStatus {
    available: bool,
    protocol_version: u32,
    target_triple: String,
    log_enabled: bool,
    switches: std::collections::BTreeMap<String, String>,
}

#[derive(Clone, Default, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PersistedToolsetState {
    // Window geometry only. Palette *visibility* is owned by the TypeScript side and persisted to
    // toolbar-layout-state.json (toolsetOverrides[].visible); Rust must not write a second, stale
    // copy here. Old files may still carry a `visible` key — serde ignores it on read.
    #[serde(skip_serializing_if = "Option::is_none")]
    x: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    y: Option<f64>,
    // The backing scale makes x/y unambiguous in the Windows virtual desktop.
    #[serde(skip_serializing_if = "Option::is_none")]
    position_scale: Option<f64>,
    // A resizable palette's client size: CSS px when `size_unit` is "css", else (older builds) the
    // window's logical px (resizable_toolset_zoom::SavedToolsetSize).
    #[serde(skip_serializing_if = "Option::is_none")]
    width: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    height: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    size_unit: Option<String>,
}

impl PersistedToolsetState {
    fn position(&self) -> Option<ToolsetWindowPosition> {
        Some(ToolsetWindowPosition {
            x: self.x?,
            y: self.y?,
        })
    }

    fn window_size(&self, resizable: bool) -> Option<(f64, f64)> {
        let (width, height) = (self.width?, self.height?);
        (resizable && width.is_finite() && height.is_finite() && width > 0.0 && height > 0.0)
            .then_some((width, height))
    }

    fn saved_size(&self, resizable: bool) -> Option<resizable_toolset_zoom::SavedToolsetSize> {
        Some(resizable_toolset_zoom::SavedToolsetSize {
            size: self.window_size(resizable)?,
            marked_css: self.size_unit.as_deref() == Some(resizable_toolset_zoom::CSS_SIZE_UNIT),
        })
    }
}

#[derive(Clone, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolsetLayoutState {
    version: u32,
    toolsets: HashMap<String, PersistedToolsetState>,
    /// Last main document window frame. Saved on every move/resize, restored by
    /// `ensure_main_window_visible`; centering is only the fallback when nothing usable was saved.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    main_window: Option<MainWindowGeometry>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    plugin_panels: HashMap<String, panel_window_frame::Frame>,
    /// Linux: the palette page zoom last learned (resizable_toolset_zoom::PersistedPageZoom).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    palette_page_zoom: Option<resizable_toolset_zoom::PersistedPageZoom>,
}

impl Default for ToolsetLayoutState {
    fn default() -> Self {
        Self {
            version: 1,
            toolsets: HashMap::new(),
            main_window: None,
            plugin_panels: HashMap::new(),
            palette_page_zoom: None,
        }
    }
}

/// Main window frame in logical points: outer (top-left) position + inner content size, matching
/// what `set_position`/`set_size` take, so a saved frame round-trips exactly.
#[derive(Clone, Copy, Debug, PartialEq, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct MainWindowGeometry {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    /// Whether the window was maximized. The frame fields keep the NORMAL (restored) frame, so
    /// un-maximizing after a relaunch returns to where the user last had it. Absent in older files.
    #[serde(default)]
    maximized: bool,
}

/// Logical points of title bar that must remain on a monitor for the window to stay grabbable.
const MAIN_WINDOW_TITLE_GRAB_PT: f64 = 22.0;

/// The document window's content size on first launch, in logical points (also tauri.conf.json).
const DOCUMENT_WINDOW_DEFAULT_CONTENT: (f64, f64) = (1280.0, 820.0);
/// The document window's minimum content size, in logical points (also tauri.conf.json).
const DOCUMENT_WINDOW_MIN_CONTENT: (f64, f64) = (900.0, 640.0);

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    let startup = linux_startup::configure();
    // First, before GTK opens the display: see monitor_query.rs.
    #[cfg(target_os = "linux")]
    monitor_query::init_xlib_threads();
    let perf_enabled = agent_bridge_status().enabled;
    windows_activation_log::init(perf_enabled);
    let perf_log = perf_log::PerfLog::new(perf_enabled);
    let builder = tauri::Builder::default();
    #[cfg(target_os = "linux")]
    let is_appimage = startup.appimage.is_some();
    #[cfg(target_os = "linux")]
    let builder = builder.manage(startup);

    // Both guards run before any webview or app setup can touch session/settings files.
    let context = tauri::generate_context!();
    #[cfg(target_os = "macos")]
    let (context, primary_lock, secondary) = {
        let mut context = context;
        let (primary_lock, secondary) = macos_single_instance::init(&mut context);
        (context, primary_lock, secondary)
    };
    #[cfg(target_os = "macos")]
    let builder = if let Some(guard) = primary_lock {
        builder
            .plugin(macos_single_instance::plugin(
                guard,
                handle_macos_second_launch,
            ))
            .plugin(tauri_plugin_sparkle_updater::init())
            .menu(create_app_menu)
    } else {
        builder.enable_macos_default_menu(false)
    };
    #[cfg(not(any(
        target_os = "linux",
        target_os = "macos",
        target_os = "ios",
        target_os = "android"
    )))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(handle_second_launch));
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(if is_appimage {
        appimage_single_instance::init()
    } else {
        tauri_plugin_single_instance::init(handle_second_launch)
    });

    let builder = if perf_enabled {
        builder.plugin(
            tauri::plugin::Builder::<tauri::Wry>::new("perf-probe")
                .on_window_ready(|window| {
                    if let Some(state) = window.app_handle().try_state::<perf_log::PerfLog>() {
                        state.window_created(window.label());
                    }
                })
                .js_init_script(
                    "Object.defineProperty(window, '__CHEMDRAFT_PERF_ALLOWED__', { value: true });",
                )
                .build(),
        )
    } else {
        builder
    };
    let builder = builder
        .plugin(app_handoff::registration_policy(
            &context.config().identifier,
        ))
        .manage(perf_log)
        .manage(PendingOpenDocument::default())
        .manage(canvas_context_menu::PopupState::default())
        .manage(panel_window::PanelFocusState::default())
        .manage(panel_full_size::State::default())
        .manage(ocsr_engine::OcsrEngineState::default())
        .manage(external_tools::ExternalToolsState::default())
        .manage(app_handoff::State::default())
        .manage(naming_engine::NamingEngineState::default())
        .manage(ToolsetWindowDirectory::default())
        .manage(PluginNativeMenuItems::default())
        .manage(ToolbarsMenuModel::default())
        .manage(NativeMenuNeedsRebuild::default())
        .manage(MenuAcceleratorOverrides::default())
        // Take over the app's OWN `tauri://` origin so one handler serves both the document and any
        // staged plugin package (ADR-0029 §6 as amended; M36). This *replaces* Tauri's built-in
        // handler rather than adding a scheme — a new scheme would be a new origin, and M35 measured
        // that a plugin package only loads same-origin. The origin is unchanged, so no origin-keyed
        // state (localStorage, IndexedDB) is disturbed. See `installed_plugins` for the full rationale.
        .register_uri_scheme_protocol("tauri", installed_plugins::handle_tauri_request);
    let dialogs = tauri_plugin_dialog::init();
    // Every Linux build wraps the dialog plugin: message prompts need a parent (rfd drops it), and
    // the file pickers hold one app-wide chooser slot per request and are made transient for the
    // window that asked (rfd drops that parent too; see native_dialog_parent.rs).
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(appimage_dialogs::AppImageDialogs { inner: dialogs });
    #[cfg(not(target_os = "linux"))]
    let builder = builder.plugin(dialogs);
    let builder = builder
        .plugin(app_handoff::ordered_filesystem())
        // Host-owned network transport for the allowlisted plugin-update catalog. Installed plugin
        // workers remain under connect-src 'self' and never receive this capability.
        .plugin(tauri_plugin_http::init());

    #[cfg(target_os = "linux")]
    let builder = builder.plugin(webview_recovery::plugin());

    // Windows and Linux app updates: an update manifest on main (`plugins.updater` in
    // tauri.windows.conf.json / tauri.linux.conf.json) and a signed NSIS installer, .deb or AppImage.
    // The webview drives the flow, and only a stable build ever checks; see
    // docs/releasing/windows-updates.md and docs/releasing/linux.md. Wrapped so a cancelled UAC
    // prompt leaves the window, and so Linux installs only its own package, with specific errors.
    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.plugin(app_update_install::updater_plugin());

    // Only macOS has an app-wide menu bar. Elsewhere an app-wide Tauri menu is attached to EVERY
    // window, which subclasses each palette/popover with muda's menu proc; see `install_app_menu`
    // for why that crashed. There the menu is attached to the document window in `setup` instead.
    #[cfg(target_os = "macos")]
    let builder = builder.manage(FullscreenMenuItem::<tauri::Wry>(Mutex::new(None)));
    #[cfg(target_os = "macos")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry>::new("windows-menu")
            .on_window_ready(|window| {
                match window.ns_window() {
                    Ok(pointer) => {
                        // SAFETY: Tauri calls this hook on the main thread with a live window.
                        if let Some(native) = unsafe { pointer.cast::<NSWindow>().as_ref() } {
                            if is_document_window(window.label()) {
                                observe_document_fullscreen(window.app_handle(), native);
                            } else {
                                native.setExcludedFromWindowsMenu(true);
                            }
                        }
                    }
                    Err(error) => eprintln!(
                        "Could not configure the native menu for ChemDraft window {}: {error}",
                        window.label()
                    ),
                }
            })
            .build(),
    );

    #[cfg(target_os = "macos")]
    let builder = builder.manage(Mutex::new(macos_single_instance::RendererOpens::default()));
    #[cfg(target_os = "macos")]
    let collecting_launch = secondary.is_some();
    #[cfg(target_os = "macos")]
    let setup_secondary = secondary.clone();
    let app = builder
        .on_page_load(|webview, payload| {
            if matches!(payload.event(), PageLoadEvent::Finished) {
                if let Some(window) = webview.app_handle().get_webview_window(webview.label()) {
                    let target = window.clone();
                    if let Err(error) = run_on_main_thread_blocking(&window, move || {
                        panel_window::install_pointer_guard(&target)
                    })
                    .and_then(|result| result)
                    {
                        eprintln!("Could not observe window pointer intent: {error}");
                    }
                }
            }
            if webview.label() == MAIN_WINDOW_LABEL && matches!(payload.event(), PageLoadEvent::Started) {
                webview.state::<app_handoff::State>().discard_menu_invocations(false);
            }
            if is_input_focus_window_label(webview.label())
                && matches!(payload.event(), PageLoadEvent::Started)
            {
                // Reset before the new page can install its focus listener or acquire a lease.
                panel_window::reset_for_webview(&webview.window());
            }
            if webview.label() == MAIN_WINDOW_LABEL
                && matches!(payload.event(), PageLoadEvent::Finished)
            {
                // WKWebView can apply index.html's title after setup. Restore the worktree label
                // if the React document has yet to publish its title.
                let _ = set_startup_title(&webview.window());
            }
        })
        .on_menu_event(|app, event| {
            windows_activation_log::menu(Some(event.id().as_ref()));
            if canvas_context_menu::menu_event(app, event.id().as_ref()) {
                return;
            }
            // Single brain: every menu click (toolset toggles included) routes to the JS
            // command dispatcher, which owns visibility and pushes checkmarks back via
            // `set_menu_checked`. Rust no longer opens palettes or special-cases toolsets.
            let command_id = event.id().as_ref();
            if command_id == CHECK_FOR_UPDATES_COMMAND_ID {
                check_for_updates(app);
                return;
            }
            if command_id == APP_QUIT_COMMAND_ID {
                request_quit(app);
                return;
            }
            #[cfg(target_os = "macos")]
            if command_id == CLOSE_WINDOW_FILE_MENU_ID || command_id == CLOSE_WINDOW_WINDOW_MENU_ID
            {
                close_key_window(app);
                return;
            }
            #[cfg(target_os = "linux")]
            let command_id = linux_menu_command_id(command_id);
            if (is_routed_menu_command(command_id)
                || (is_clipboard_edit_menu_command(command_id)
                    && custom_menu_shortcut(app, command_id).is_some()))
                || is_core_routed_dynamic_menu_command(command_id, &current_plugin_menu_items(app))
            {
                let handoff = app_handoff::arm_native_menu(app, command_id);
                if let Err(error) = handoff.and_then(|invocation| emit_menu_command(app, command_id, invocation)) {
                    eprintln!("Could not route ChemDraft menu command {command_id}: {error}");
                }
            }
        })
        .on_window_event(|window, event| {
            file_warnings_window::on_window_event(window, event);
            if window.label() == PREFERENCES_WINDOW_LABEL
                && matches!(event, WindowEvent::Focused(false) | WindowEvent::Destroyed)
            {
                shortcut_recording_menu::set_recording(false);
            }
            if window.label() == MAIN_WINDOW_LABEL {
                if on_main_window_geometry_event_with(&QUIT, event, || {
                    // Windows sends Resized when the owner is restored from the taskbar;
                    // macOS also reports its restored frame. Never release a prompt here.
                    schedule_suspended_utility_restore(window.app_handle());
                    palette_first_paint::release_held(window.app_handle());
                    if let Err(error) = persist_main_window_geometry(window) {
                        eprintln!("Could not persist ChemDraft main window frame: {error}");
                    }
                }) {
                    return;
                }
                match event {
                    // macOS: closing the document window hides it and the app lives on in the
                    // Dock (RunEvent::Reopen brings it back).
                    #[cfg(target_os = "macos")]
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        // A New or Open delivered just before this close (Tao drains queued menu
                        // events first) keeps the window shown, as does the quit's save prompt.
                        let last_revealing = *LAST_REVEALING_COMMAND_DELIVERY.lock().unwrap();
                        if main_close_hides_document_window(
                            last_revealing,
                            Instant::now(),
                            &QUIT,
                        ) {
                            // Hiding keeps the app alive, so end the window's menu clicks here:
                            // running companion work launches and opens nothing more.
                            // Dock reopen reuses this webview and its synchronized menu.
                            window.state::<app_handoff::State>().discard_menu_invocations(true);
                            dialog_windows::dismiss_owned(window.app_handle(), "ownerClose");
                            if let Err(error) = window.hide() {
                                eprintln!("Could not hide ChemDraft main window: {error}");
                            }
                        }
                    }
                    // Elsewhere there is no Dock to reopen from, and the hidden tooltip and
                    // prewarmed popovers would keep a windowless process alive: closing the
                    // document window quits — after the document flushes its pending autosave.
                    #[cfg(not(target_os = "macos"))]
                    WindowEvent::CloseRequested { api, .. } => {
                        api.prevent_close();
                        // Quitting waits for the document's flush; launch nothing meanwhile.
                        window.state::<app_handoff::State>().discard_menu_invocations(false);
                        request_quit(window.app_handle());
                    }
                    WindowEvent::Destroyed => {
                        // The close button only hides the main window, so its actual destruction
                        // means the app is dying — including SIGTERM teardowns that never fire
                        // ExitRequested. Raise the quit flag so palette destruction that follows
                        // isn't recorded as user closes.
                        APP_QUITTING.store(true, Ordering::SeqCst);
                        panel_full_size::restore_all(window.app_handle());
                        dialog_windows::dismiss_owned(window.app_handle(), "quit");
                        window.state::<ocsr_engine::OcsrEngineState>().shutdown();
                        external_tools::shutdown(window.app_handle());
                        window.state::<app_handoff::State>().shutdown();
                        assistant_mcp::shutdown();
                        window
                            .state::<naming_engine::NamingEngineState>()
                            .shutdown();
                    }
                    // Files dropped from the file manager: sent to the page with the drop point
                    // corrected for the title bar (file_drop.rs). tauri-plugin-fs has already
                    // added the paths to its scope, on the RunEvent that precedes this listener.
                    WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, position }) => {
                        file_drop::emit_document_drop(window, paths, *position);
                    }
                    WindowEvent::Focused(true) => {
                        #[cfg(target_os = "macos")]
                        reattach_visible_plugin_panels(window.app_handle());
                        schedule_suspended_utility_restore(window.app_handle());
                        palette_first_paint::release_held(window.app_handle());
                    }
                    _ => {}
                }
                return;
            }

            if window.label().starts_with("toolset-popover-")
                && matches!(event, WindowEvent::Destroyed)
            {
                toolset_popover_command_sources().remove(window.label());
            }

            // Owned windows may finish unminimizing after their owner's Resized event.
            if dialog_windows::is_dialog_label(window.label()) {
                dialog_windows::on_window_event(window, event);
            }
            if is_suspended_utility_label(window.label())
                && matches!(event, WindowEvent::Resized(_) | WindowEvent::Focused(true))
            {
                schedule_suspended_utility_restore(window.app_handle());
            }

            // A window closed during a prompt must not come back. Plugin panels are hidden on close
            // (below), never destroyed, so their CloseRequested counts; a toolbar's close request
            // could still be refused, so for toolbars only Destroyed does.
            if is_suspended_utility_label(window.label())
                && (matches!(event, WindowEvent::Destroyed)
                    || (is_plugin_panel_window_label(window.label())
                        && matches!(event, WindowEvent::CloseRequested { .. })))
            {
                UTILITY_SUSPENSION
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .closed(window.label());
            }

            #[cfg(target_os = "linux")]
            if is_input_focus_window_label(window.label()) {
                if let WindowEvent::Focused(active) = event {
                    panel_window::linux::focus_changed(window, *active);
                }
            }
            if is_input_focus_window_label(window.label())
                && matches!(event, WindowEvent::Destroyed)
            {
                panel_window::forget(window);
            }

            if is_input_focus_window_label(window.label())
                && matches!(event, WindowEvent::CloseRequested { .. })
            {
                panel_window::end_for_hide(window.app_handle(), window.label());
            }

            // A report or analysis window closed natively (Window > Close Window, Cmd+W) must take
            // the same path as its own close control: hidden, not destroyed, and the main document
            // told, so a plugin gets its close signal (AGENTS.md §8a) and a later report re-shows the
            // window. Destroying it left the main window believing it was still open.
            if is_plugin_panel_window_label(window.label()) {
                if matches!(
                    event,
                    WindowEvent::Moved(_)
                        | WindowEvent::Resized(_)
                        | WindowEvent::CloseRequested { .. }
                ) {
                    if let Err(error) = persist_plugin_panel_geometry(window) {
                        eprintln!(
                            "Could not persist ChemDraft panel frame {}: {error}",
                            window.label()
                        );
                    }
                }
                if matches!(event, WindowEvent::Destroyed) {
                    panel_full_size::forget(window);
                }
                if let WindowEvent::CloseRequested { api, .. } = event {
                    panel_full_size::will_hide(window);
                    if APP_QUITTING.load(Ordering::SeqCst) {
                        return;
                    }
                    api.prevent_close();
                    if let Err(error) = window.hide() {
                        eprintln!(
                            "Could not hide ChemDraft panel window {}: {error}",
                            window.label()
                        );
                    }
                    if let Err(error) = window.app_handle().emit_to(
                        MAIN_WINDOW_LABEL,
                        PLUGIN_PANEL_WINDOW_CLOSED_EVENT,
                        window.label(),
                    ) {
                        eprintln!(
                            "Could not report the closed panel window {}: {error}",
                            window.label()
                        );
                    }
                }
                return;
            }

            let app = window.app_handle();
            let Some(toolset_id) = toolset_id_for_window_label(app, window.label()) else {
                return;
            };

            // Linux: GDK's integer scale changed (Tao's only scale event there). Its absence across
            // a display scale change shows that GDK never saw that change.
            #[cfg(target_os = "linux")]
            if let WindowEvent::ScaleFactorChanged { scale_factor, .. } = event {
                if palette_frame_log_enabled() {
                    if let Some(palette) = app.get_webview_window(window.label()) {
                        let webview: &tauri::Webview<_> = palette.as_ref();
                        palette_scale_log(
                            webview,
                            "scale-changed",
                            format!("event_scale={scale_factor}"),
                        );
                    }
                }
            }

            // Linux X11: a window manager placing a palette it just mapped again is undone, and
            // never saved, even while a restore keeps the suspension active.
            if matches!(event, WindowEvent::Moved(_)) && palette_moved_by_map(window) {
                return;
            }
            // A destroyed palette's pin must not outlive it, suspended or not.
            if matches!(event, WindowEvent::Destroyed) {
                palette_map_pin::with_pins(|pins| pins.forget(window.label()));
                // Nor its tooltip: GTK only drops a destroyed parent (the tooltip is not
                // destroy-with-parent), so on Linux X11 it would stay up, unparented.
                #[cfg(target_os = "linux")]
                if utility_window::map_replaces_position(app) {
                    let owns_tooltip = toolset_tooltip_owned_by(
                        TOOLSET_TOOLTIP_OWNER
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner())
                            .as_deref(),
                        &toolset_id,
                    );
                    if owns_tooltip {
                        let _ = hide_toolset_tooltip(app);
                    }
                }
            }

            if utility_windows_suspended() {
                return;
            }

            match event {
                WindowEvent::Moved(_) => {
                    // A queued Moved can arrive after a hide or report an older position.
                    let Some(position) = visible_toolset_physical_position(window) else {
                        return;
                    };
                    if !UTILITY_SUSPENSION
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .persist_move(window.label(), (position.x, position.y))
                    {
                        return;
                    }
                    // A work-area fit is ChemDraft's adjustment, not the user's position (B9).
                    let decision = toolset_fit::with_memory(|memory| {
                        memory.moved(window.label(), (position.x, position.y))
                    });
                    if decision == toolset_fit::FitEventDecision::Skip {
                        return;
                    }
                    match toolset_off_screen::persist_toolset_position_on_screen(
                        window,
                        &toolset_id,
                        position,
                        window.scale_factor().unwrap_or(1.0),
                    ) {
                        Ok(toolset_off_screen::ToolsetPositionSave::Saved) => {}
                        // Nothing of it is on a work area: the stored position stays, and the
                        // palette is brought back (toolbar-offscreen-first-launch).
                        Ok(toolset_off_screen::ToolsetPositionSave::OffScreen) => {
                            toolset_off_screen::recover_toolset_off_screen(window, &toolset_id);
                            return;
                        }
                        Err(error) => eprintln!(
                            "Could not persist ChemDraft toolset position {toolset_id}: {error}"
                        ),
                    }
                    // Moving a fitted inspector makes its fitted size the user's too.
                    if decision == toolset_fit::FitEventDecision::PersistFrame
                        && toolset_is_resizable(&toolset_id)
                    {
                        if let Err(error) = persist_toolset_size(window, &toolset_id) {
                            eprintln!(
                                "Could not persist ChemDraft toolset size {toolset_id}: {error}"
                            );
                        }
                    }
                }
                WindowEvent::Resized(_) if toolset_is_resizable(&toolset_id) => {
                    // A minimize or hide can arrive as a resize (Windows reports 0 x 0). It is no
                    // user frame, so it must not end a fit either; the `Moved` arm skips it too.
                    if visible_toolset_physical_position(window).is_none() {
                        return;
                    }
                    let Ok(size) = window.inner_size() else {
                        return;
                    };
                    let decision = toolset_fit::with_memory(|memory| {
                        memory.resized(window.label(), (size.width, size.height))
                    });
                    if decision == toolset_fit::FitEventDecision::Skip {
                        return;
                    }
                    if let Err(error) = persist_toolset_size(window, &toolset_id) {
                        eprintln!("Could not persist ChemDraft toolset size {toolset_id}: {error}");
                    }
                    // Resizing a fitted inspector makes its fitted position the user's too.
                    if decision == toolset_fit::FitEventDecision::PersistFrame {
                        if let Some(position) = visible_toolset_physical_position(window) {
                            if let Err(error) = toolset_off_screen::persist_toolset_position_on_screen(
                                window,
                                &toolset_id,
                                position,
                                window.scale_factor().unwrap_or(1.0),
                            ) {
                                eprintln!(
                                    "Could not persist ChemDraft toolset position {toolset_id}: {error}"
                                );
                            }
                        }
                    }
                }
                WindowEvent::CloseRequested { .. } | WindowEvent::Destroyed => {
                    if matches!(event, WindowEvent::Destroyed) {
                        toolset_fit::with_memory(|memory| memory.forget(window.label()));
                        resizable_toolset_zoom::with_state(|zoom| zoom.forget(window.label()));
                    }
                    // Only a user close reaches the saved layout state; quit teardown must not.
                    if APP_QUITTING.load(Ordering::SeqCst) {
                        return;
                    }
                    if let Err(error) = mark_toolset_window_closed(app, &toolset_id) {
                        eprintln!(
                            "Could not update ChemDraft toolbar menu state {toolset_id}: {error}"
                        );
                    }
                }
                _ => {}
            }
        })
        .setup(move |app| {
            app.add_capability(
                r#"{"identifier":"document-window-title","webviews":["main"],"permissions":["core:window:allow-set-title"]}"#,
            )?;
            #[cfg(target_os = "macos")]
            {
                if let Err(error) = macos_quit::install(app.handle(), setup_secondary) {
                    eprintln!("Could not install ChemDraft AppKit quit handler: {error}");
                }
                if collecting_launch {
                    return Ok(());
                }
            }
            setup_primary_app(app.handle())
        })
        .invoke_handler(tauri::generate_handler![
            first_paint::window_first_paint,
            canvas_context_menu::popup_canvas_context_menu,
            canvas_context_menu::popup_toolbar_context_menu,
            file_warnings_window::file_warnings_open,
            file_warnings_window::file_warnings_request,
            file_warnings_window::file_warnings_publish,
            file_warnings_window::file_warnings_ready,
            file_warnings_window::file_warnings_action,
            file_warnings_window::file_warnings_close,
            file_warnings_window::file_warnings_dismiss,
            assistant_mcp::assistant_mcp_session_open,
            assistant_mcp::assistant_mcp_session_close,
            assistant_mcp::assistant_mcp_respond,
            assistant_mcp::assistant_mcp_status,
            app_handoff::endpoint::app_handoff_menu_invocation,
            app_handoff::endpoint::app_handoff_assistant_invocation,
            app_handoff::endpoint::app_handoff_call,
            app_handoff::endpoint::app_handoff_consent_list,
            app_handoff::endpoint::app_handoff_consent_revoke,
            app_handoff::endpoint::app_handoff_consent_clear_plugin,
            external_tools::external_tool_status,
            external_tools::external_tool_install,
            external_tools::external_tool_cancel_install,
            external_tools::external_tool_uninstall,
            external_tools::external_tool_sign_in,
            external_tools::external_tool_consent_set,
            external_tools::external_tool_consent_list,
            external_tools::external_tool_consent_revoke,
            external_tools::external_tool_consent_clear_plugin,
            external_tools::external_tool_run_start,
            external_tools::external_tool_run_poll,
            external_tools::external_tool_run_cancel,
            external_tools::external_tool_conversation_clear,
            diagnose_download_host,
            plugin_starter_computer,
            macos_version::macos_product_version,
            plugin_package::read_plugin_package,
            dialog_windows::dialog_open,
            dialog_windows::dialog_request,
            dialog_windows::dialog_send,
            dialog_windows::dialog_publish,
            dialog_windows::dialog_close,
            problem_reports::open_problem_report_email,
            problem_reports::open_issue_tracker,
            structure_search::open_structure_search,
            structure_search::set_structure_search_enabled,
            problem_reports::take_pending_crash_report,
            open_toolset_window,
            close_toolset_window,
            suspend_toolset_windows,
            list_toolset_window_states,
            load_toolset_customization_state,
            save_toolset_customization_state,
            load_document_session,
            save_document_session,
            set_toolbars_menu,
            focus_main_document_window,
            focus_main_document_window_if_app_active,
            set_menu_checked,
            set_keybinding_scheme,
            desktop_preferences,
            plugin_storage_read,
            plugin_storage_write,
            plugin_storage_delete,
            open_plugin_panel_window,
            plugin_panel_action_forward,
            plugin_panel_event_forward,
            set_plugin_panel_full_size,
            panel_window_controls::hide_plugin_panel_window,
            panel_window_controls::hide_plugin_panel_from_main,
            register_plugin_panel_input_focus,
            set_plugin_panel_input_focus,
            open_toolset_popover,
            prewarm_toolset_popover,
            prewarm_toolset_tooltip,
            show_toolset_popover_window,
            show_toolset_tooltip_window,
            hide_toolset_tooltip_window,
            set_current_window_global_position,
            clamp_current_inspector_frame,
            resize_toolset_window,
            monitor_query::current_window_logical_work_area,
            monitor_query::monitor_logical_bounds_at,
            start_window_drag,
            quit_after_flush,
            set_quit_prompt_enabled,
            prepare_quit_prompt,
            resume_quit_after_prompt,
            confirm_prompted_quit,
            request_quit_after_close,
            quit_prompt_showing,
            cancel_quit,
            close_toolset_popover,
            route_toolset_command,
            set_palette_command_hit_boxes,
            sync_plugin_menu_items,
            read_clipboard_payload,
            write_clipboard_items,
            write_clipboard_text_items,
            write_clipboard_image,
            toggle_spin3d_debugger_window,
            toggle_preferences_window,
            dialog_windows::preferences_ready,
            window_logical_position,
            canvas_occlusion::document_canvas_occlusion,
            agent_bridge_status,
            palette_focus_diagnostic,
            perf_log::perf_log_clock,
            perf_log::perf_log_append,
            perf_log::perf_log_complete,
            perf_log::perf_log_window_state,
            opsin::opsin_status,
            opsin::opsin_name_to_structure,
            naming_engine::naming_engine_status,
            naming_engine::naming_engine_install,
            naming_engine::naming_engine_cancel_install,
            naming_engine::naming_engine_uninstall,
            naming_engine::name_structure_raw,
            naming_engine::naming_cancel,
            ocsr_engine::ocsr_engine_status,
            ocsr_engine::ocsr_engine_install,
            ocsr_engine::ocsr_engine_cancel_install,
            ocsr_engine::ocsr_engine_uninstall,
            ocsr_engine::ocsr_recognize_image,
            ocsr_engine::ocsr_recognize_cancel,
            screen_capture::screen_capture_available,
            screen_capture::screen_capture_permission_status,
            screen_capture::request_screen_capture_permission,
            screen_capture::open_screen_capture_settings,
            screen_capture::capture_screen_region,
            screen_capture::relaunch_app,
            screen_capture::retain_recognition_screen_capture,
            screen_capture::reveal_recognition_screen_captures,
            engine3d_status,
            take_pending_open_document,
            export::rasterize_svg,
            fonts::list_system_fonts
        ])
        .build(context)
        .expect("error while building ChemDraft");
    #[cfg(target_os = "macos")]
    let app = {
        let mut app = app;
        if collecting_launch {
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);
        }
        app
    };
    app.run(move |app, event| {
        #[cfg(target_os = "macos")]
        if secondary
            .as_ref()
            .is_some_and(|launch| launch.handle_event(app, &event, start_macos_primary))
        {
            return;
        }
        match event {
            RunEvent::MainEventsCleared => canvas_context_menu::events_cleared(app),
            RunEvent::ExitRequested { code, api, .. } => {
                if windows_session_end::in_progress() || linux_session_end::blocks_exit() {
                    // A queued app quit must give the committed OS flush time to finish.
                    api.prevent_exit();
                } else if should_flush_exit_request(
                    cfg!(target_os = "macos"),
                    code,
                    APP_QUITTING.load(Ordering::SeqCst),
                ) {
                    // AppHandle::exit and last-window destruction are preventable. The exit
                    // posted by quit_now is allowed through because APP_QUITTING is then true.
                    api.prevent_exit();
                    request_quit(app);
                } else {
                    APP_QUITTING.store(true, Ordering::SeqCst);
                    panel_full_size::restore_all(app);
                    app.state::<ocsr_engine::OcsrEngineState>().shutdown();
                    external_tools::shutdown(app);
                    app.state::<app_handoff::State>().shutdown();
                    assistant_mcp::shutdown();
                    app.state::<naming_engine::NamingEngineState>().shutdown();
                }
            }
            RunEvent::Exit => {
                // AppKit quit decisions are handled before this final cleanup.
                APP_QUITTING.store(true, Ordering::SeqCst);
                #[cfg(target_os = "macos")]
                macos_single_instance::renderer_exiting(app);
                panel_full_size::restore_all(app);
                app.state::<ocsr_engine::OcsrEngineState>().shutdown();
                external_tools::shutdown(app);
                app.state::<app_handoff::State>().shutdown();
                assistant_mcp::shutdown();
                app.state::<naming_engine::NamingEngineState>().shutdown();
            }
            // Dock-icon click with no visible windows; a macOS-only event.
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. }
                if app
                    .state::<PendingOpenDocument>()
                    .setup_completed
                    .load(Ordering::SeqCst) =>
            {
                if let Err(error) = ensure_main_window_visible(app) {
                    eprintln!("Could not reopen ChemDraft main window: {error}");
                }
            }
            #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
            RunEvent::Opened { urls } => {
                if let Err(error) = handle_opened_document_urls(app, urls) {
                    eprintln!("Could not open ChemDraft document from OS event: {error}");
                }
            }
            _ => {}
        }
    });
}

#[cfg(target_os = "macos")]
fn start_macos_primary(
    app: &tauri::AppHandle,
    guard: macos_single_instance::InstanceLock,
) -> Result<(), Box<dyn std::error::Error>> {
    app.plugin(macos_single_instance::plugin(
        guard,
        handle_macos_second_launch,
    ))?;
    app.plugin(tauri_plugin_sparkle_updater::init())?;
    install_app_menu(app, create_app_menu(app)?)?;

    create_main_window(app)?;
    setup_primary_app(app)
}

fn setup_primary_app(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    if let Err(error) = windows_session_end::install(app) {
        eprintln!("Could not install ChemDraft session-end handler: {error}");
    }
    #[cfg(target_os = "linux")]
    if let Err(error) = linux_session_end::install(app) {
        eprintln!("Could not install ChemDraft Linux termination handlers: {error}");
    }
    #[cfg(target_os = "linux")]
    listen_for_linux_window_actions(app);
    panel_window::observe_document_pointer_release(app);
    file_warnings_window::observe_document(app)?;
    // Programmatic panel removal hides a reusable window, so it produces neither
    // CloseRequested nor Destroyed. Cancel its native restore work via the same bridge
    // messages that clear the report and notify the host of a panel's close control.
    for event in [PLUGIN_PANEL_REPORT_CLEARED_EVENT, PLUGIN_PANEL_CLOSED_EVENT] {
        app.listen(event, |event| {
            cancel_plugin_panel_restore(&UTILITY_SUSPENSION, event.payload());
        });
    }
    problem_reports::install_panic_hook(app);
    let ocsr = app.state::<ocsr_engine::OcsrEngineState>();
    ocsr.start_idle_reaper();
    ocsr.remove_stale_staging(app);
    external_tools::setup(app);
    app_handoff::cleanup(app);
    // Before the document window can open an MCP session, so every shared tool call is recorded
    // with the companion it reaches.
    app_handoff::register_shared_tool_dispatch(app);
    let naming = app.state::<naming_engine::NamingEngineState>();
    naming.start_idle_reaper();
    naming.remove_stale_staging(app);
    // The Toolbars menu starts empty and is filled by JS (set_toolbars_menu) once the main
    // window loads; Rust no longer parses the manifest or applies customization for it.
    // Activation policy is a macOS Dock concept; other platforms have no equivalent.
    #[cfg(target_os = "macos")]
    if let Err(error) = app.set_activation_policy(tauri::ActivationPolicy::Regular) {
        eprintln!("Could not set ChemDraft activation policy: {error}");
    }

    #[cfg(not(target_os = "macos"))]
    if let Err(error) = create_app_menu(app).and_then(|menu| install_app_menu(app, menu)) {
        eprintln!("Could not install the ChemDraft menu: {error}");
    }

    if let Err(error) = ensure_main_window_visible(app) {
        eprintln!("Could not show ChemDraft main window: {error}");
    }

    if let Err(error) = focus_main_document_window_impl(app, MainWindowFocusMode::Force) {
        eprintln!("Could not focus ChemDraft document window: {error}");
    }

    // Palettes never become key, so hover must be fed to their webviews (see
    // start_palette_pointer_feed's doc for why the OS won't deliver it).
    start_palette_pointer_feed(app.clone());

    #[cfg(target_os = "macos")]
    observe_hide_for_document_key_restore(app.clone());

    // The tooltip window is NOT built here: a palette prewarms it once it has painted
    // (prewarm_toolset_tooltip). Building it in setup put a hidden webview ahead of every
    // palette in the queue for window creation.

    app.state::<PendingOpenDocument>()
        .setup_completed
        .store(true, Ordering::SeqCst);

    // Off macOS a document opened from the shell arrives as a launch argument. Keep the
    // existing queue-and-emit behavior, now that setup and the config window are ready.
    #[cfg(not(any(
        target_os = "linux",
        target_os = "macos",
        target_os = "ios",
        target_os = "android"
    )))]
    if let Ok(cwd) = std::env::current_dir() {
        let args = std::env::args_os()
            .skip(1)
            .map(|arg| arg.to_string_lossy().into_owned());
        if let Err(error) = handle_opened_document_args(app, args, &cwd) {
            eprintln!("Could not open ChemDraft document from launch arguments: {error}");
        }
    }
    #[cfg(target_os = "linux")]
    if let Err(error) = handle_opened_document_paths(
        app,
        app.state::<linux_startup::Startup>()
            .documents
            .iter()
            .filter(|path| is_openable_document_path(path))
            .cloned(),
    ) {
        eprintln!("Could not open ChemDraft document from launch arguments: {error}");
        show_open_document_error(app, &error);
    }

    Ok(())
}

// Must match appUpdateChannelNotice in apps/desktop/src/appUpdates.ts. Also the native refusal of
// every updater command on such a build (app_update_install::route).
const DEVELOPMENT_UPDATES_MESSAGE: &str =
    "Updates are off in development builds. Install the released ChemDraft to get updates.";

fn update_channel_available(identifier: &str, feed_url: Option<&str>) -> bool {
    app_update_install::is_stable_build(identifier)
        && feed_url.is_some_and(|url| !url.trim().is_empty())
}

#[derive(Debug, PartialEq, Eq)]
enum UpdateCheckRoute {
    DevelopmentNotice,
    RunUpdater,
}

fn update_check_route(identifier: &str, feed_url: Option<&str>) -> UpdateCheckRoute {
    if update_channel_available(identifier, feed_url) {
        UpdateCheckRoute::RunUpdater
    } else {
        UpdateCheckRoute::DevelopmentNotice
    }
}

#[cfg(target_os = "macos")]
fn update_feed_url<R: Runtime>(_app: &tauri::AppHandle<R>) -> Option<String> {
    objc2_foundation::NSBundle::mainBundle()
        .objectForInfoDictionaryKey(&NSString::from_str("SUFeedURL"))?
        .downcast_ref::<NSString>()
        .map(|url| url.to_string())
}

#[cfg(not(target_os = "macos"))]
fn update_feed_url<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<String> {
    app.config()
        .plugins
        .0
        .get("updater")?
        .get("endpoints")?
        .as_array()?
        .iter()
        .filter_map(serde_json::Value::as_str)
        .find(|url| !url.trim().is_empty())
        .map(str::to_owned)
}

fn check_for_updates<R: Runtime>(app: &tauri::AppHandle<R>) {
    let feed_url = update_feed_url(app);
    if update_check_route(&app.config().identifier, feed_url.as_deref())
        == UpdateCheckRoute::DevelopmentNotice
    {
        // Linux shows every prompt through the GTK-safe path, which also keeps it above the
        // document window.
        #[cfg(target_os = "linux")]
        let message = appimage_dialogs::prompt(
            app,
            None,
            Some("ChemDraft Update"),
            DEVELOPMENT_UPDATES_MESSAGE,
        );
        #[cfg(not(target_os = "linux"))]
        let message = {
            let mut message = app
                .dialog()
                .message(DEVELOPMENT_UPDATES_MESSAGE)
                .title("ChemDraft Update");
            if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                message = message.parent(&window);
            }
            message
        };
        message.show(|_| {});
        return;
    }

    #[cfg(target_os = "macos")]
    {
        let Some(updater) = app.sparkle_updater() else {
            // `tauri dev` runs the binary outside an application bundle, so Sparkle deliberately
            // does not start there.
            eprintln!("Sparkle update checks are unavailable outside a packaged ChemDraft app.");
            return;
        };

        if let Err(error) = updater.check_for_updates() {
            eprintln!("Could not check for a ChemDraft update: {error}");
        }
    }
    // Windows and Linux run the webview flow, including saving before the installer takes over.
    #[cfg(not(target_os = "macos"))]
    if let Err(error) = emit_command_to_main(app, CHECK_FOR_UPDATES_COMMAND_ID) {
        eprintln!("Could not route the update check: {error}");
    }
}

#[derive(Debug, PartialEq, Eq)]
enum MainWindowFrameAction {
    Keep,
    Restore,
    Center,
}

fn main_window_frame_action(visible: bool, has_saved_frame: bool) -> MainWindowFrameAction {
    if visible {
        MainWindowFrameAction::Keep
    } else if has_saved_frame {
        MainWindowFrameAction::Restore
    } else {
        MainWindowFrameAction::Center
    }
}

fn ensure_main_window_visible<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    let window = match app.get_webview_window(MAIN_WINDOW_LABEL) {
        Some(window) => window,
        None => create_main_window(app)?,
    };

    let target = window.clone();
    if let Err(error) = run_on_main_thread_blocking(&window, move || {
        panel_window::install_pointer_guard(&target)
    })
    .and_then(|result| result)
    {
        eprintln!("Could not observe window pointer intent: {error}");
    }
    let already_on_screen = window.is_visible().unwrap_or(false);
    main_window_placement::reveal_after_preparation(
        |errors| {
            // The auto-created window starts with the config title. On subsequent reveals the
            // active document's title is already set.
            errors.record("set title", set_startup_title(&window.as_ref().window()));
            errors.record("set decorations", window.set_decorations(true));
            errors.record("configure webview", configure_document_webview(&window));
            errors.record("set focusable", window.set_focusable(true));
            errors.record("set taskbar visibility", window.set_skip_taskbar(false));
            // Apply the last-used frame only when bringing the window up from hidden (launch, macOS
            // Reopen); center only when there is nothing to restore (first launch, or the saved frame is on
            // a display that's gone). A window already on screen — a second launch or an open-document
            // call — keeps its live frame: re-applying position/size clears tao's maximized state, so a
            // document opened from Explorer used to un-maximize the window.
            errors.record("unminimize", window.unminimize());
            // Fullscreen owns its frame even when hidden (macOS close then Dock reopen).
            let keep_frame = already_on_screen || window.is_fullscreen().unwrap_or(false);
            let geometry = if keep_frame {
                None
            } else {
                let latest = *LATEST_MAIN_WINDOW_GEOMETRY
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                latest.for_restore(|| load_toolset_layout_state(app).main_window)
            };
            match main_window_frame_action(keep_frame, geometry.is_some()) {
                MainWindowFrameAction::Keep => false,
                MainWindowFrameAction::Restore => restore_main_window_geometry(
                    &window,
                    geometry.as_ref().expect("saved frame"),
                    errors,
                ),
                MainWindowFrameAction::Center => {
                    center_main_window(&window, None, errors, "center");
                    false
                }
            }
        },
        |maximize_on_show| {
            if !already_on_screen {
                main_window_placement::show(&window, maximize_on_show)
            } else {
                Ok(())
            }
        },
        || window.set_focus().map_err(|error| error.to_string()),
    )
}

#[cfg(target_os = "macos")]
fn configure_document_webview<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    window
        .with_webview(|webview| unsafe {
            let view: &objc2_web_kit::WKWebView = &*webview.inner().cast();
            view.setAllowsMagnification(false);
            view.setMagnification(1.0);
        })
        .map_err(|error| error.to_string())
}

#[cfg(not(target_os = "macos"))]
fn configure_document_webview<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    // Also covers Tauri's automatically created config window, which skips create_main_window.
    disable_default_context_menus(window);
    Ok(())
}

#[derive(Clone, Copy)]
enum MainWindowFocusMode {
    Force,
    OnlyIfAppActive,
    RestoreForPreferences,
}

fn should_raise_main_window(mode: MainWindowFocusMode, foreground_is_ours: bool) -> bool {
    !matches!(mode, MainWindowFocusMode::OnlyIfAppActive) || foreground_is_ours
}

fn should_focus_main_window(mode: MainWindowFocusMode) -> bool {
    !matches!(mode, MainWindowFocusMode::RestoreForPreferences)
}

#[cfg(windows)]
fn foreground_belongs_to_app() -> bool {
    use windows_sys::Win32::{
        System::Threading::GetCurrentProcessId,
        UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
    };

    // HWND is a pointer in windows-sys 0.61. No foreground window (or an API failure) refuses
    // activation, rather than treating it as permission to take focus from another process.
    unsafe {
        let foreground = GetForegroundWindow();
        if foreground.is_null() {
            return false;
        }
        let mut process_id = 0;
        GetWindowThreadProcessId(foreground, &mut process_id);
        process_id == GetCurrentProcessId()
    }
}

#[cfg(target_os = "macos")]
fn foreground_belongs_to_app() -> bool {
    MainThreadMarker::new()
        .is_some_and(|mtm| objc2_app_kit::NSApplication::sharedApplication(mtm).isActive())
}

#[cfg(target_os = "linux")]
fn foreground_belongs_to_app() -> bool {
    use gtk::prelude::*;
    gtk::is_initialized_main_thread()
        && gtk::Window::list_toplevels().iter().any(|widget| {
            widget
                .downcast_ref::<gtk::Window>()
                .is_some_and(|window| window.has_toplevel_focus())
        })
}

#[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
fn foreground_belongs_to_app() -> bool {
    false
}

fn focus_main_document_window_impl<R: Runtime>(
    app: &tauri::AppHandle<R>,
    mode: MainWindowFocusMode,
) -> Result<bool, String> {
    // Force paths retain their existing behavior, even when a different app is in front.
    if !should_raise_main_window(
        mode,
        matches!(mode, MainWindowFocusMode::OnlyIfAppActive) && foreground_belongs_to_app(),
    ) {
        return Ok(false);
    }
    let window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "Main document window is not available.".to_string())?;

    if !should_focus_main_window(mode) {
        clear_document_key_after_unhide_for_preferences();
        restore_main_document_window_without_focus(&window)?;
        return Ok(true);
    }
    window
        .set_focusable(true)
        .map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    // Startup/open paths already revealed the window after restoring its frame.
    if !window.is_visible().unwrap_or(false) {
        window.show().map_err(|error| error.to_string())?;
    }
    focus_native_document_window(&window)?;
    window.set_focus().map_err(|error| error.to_string())?;
    Ok(true)
}

#[cfg(any(windows, test))]
trait WindowEnabledState {
    fn is_enabled(&self) -> Result<bool, String>;
    fn set_enabled(&self, enabled: bool) -> Result<(), String>;
}

#[cfg(windows)]
impl<R: Runtime> WindowEnabledState for tauri::WebviewWindow<R> {
    fn is_enabled(&self) -> Result<bool, String> {
        tauri::WebviewWindow::is_enabled(self).map_err(|error| error.to_string())
    }

    fn set_enabled(&self, enabled: bool) -> Result<(), String> {
        tauri::WebviewWindow::set_enabled(self, enabled).map_err(|error| error.to_string())
    }
}

/// Restores the prior enabled state even if owner restoration exits early or unwinds.
#[cfg(any(windows, test))]
struct WindowEnabledGuard<'a, W: WindowEnabledState> {
    window: &'a W,
    restore_enabled: Option<bool>,
}

#[cfg(any(windows, test))]
impl<'a, W: WindowEnabledState> WindowEnabledGuard<'a, W> {
    fn disable(window: &'a W) -> Result<Self, String> {
        let enabled = window.is_enabled()?;
        window.set_enabled(false)?;
        // Arm immediately after a successful disable; no fallible work may intervene.
        Ok(Self {
            window,
            restore_enabled: Some(enabled),
        })
    }

    fn restore(&mut self) -> Result<(), String> {
        if let Some(enabled) = self.restore_enabled {
            self.window.set_enabled(enabled)?;
            self.restore_enabled = None;
        }
        Ok(())
    }
}

#[cfg(any(windows, test))]
impl<W: WindowEnabledState> Drop for WindowEnabledGuard<'_, W> {
    fn drop(&mut self) {
        if let Err(error) = self.restore() {
            eprintln!("ChemDraft: could not restore document window enabled state: {error}");
        }
    }
}

#[cfg(test)]
mod window_enabled_guard_tests {
    use super::{WindowEnabledGuard, WindowEnabledState};
    use std::cell::{Cell, RefCell};

    struct FakeWindow {
        enabled: Cell<bool>,
        fail_next_set: Cell<bool>,
        set_calls: RefCell<Vec<bool>>,
    }

    impl FakeWindow {
        fn new(enabled: bool) -> Self {
            Self {
                enabled: Cell::new(enabled),
                fail_next_set: Cell::new(false),
                set_calls: RefCell::new(Vec::new()),
            }
        }
    }

    impl WindowEnabledState for FakeWindow {
        fn is_enabled(&self) -> Result<bool, String> {
            Ok(self.enabled.get())
        }

        fn set_enabled(&self, enabled: bool) -> Result<(), String> {
            self.set_calls.borrow_mut().push(enabled);
            if self.fail_next_set.replace(false) {
                return Err("set_enabled failed".into());
            }
            self.enabled.set(enabled);
            Ok(())
        }
    }

    fn restore_owner(
        window: &FakeWindow,
        skip_restore: bool,
        restore: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let mut guard = WindowEnabledGuard::disable(window)?;
        assert!(!window.enabled.get());
        if skip_restore {
            return Ok(());
        }
        restore()?;
        guard.restore()
    }

    #[test]
    fn restores_prior_enabled_state_after_success() {
        for enabled in [true, false] {
            let window = FakeWindow::new(enabled);
            assert!(restore_owner(&window, false, || Ok(())).is_ok());
            assert_eq!(window.enabled.get(), enabled);
            assert_eq!(*window.set_calls.borrow(), [false, enabled]);
        }
    }

    #[test]
    fn restores_prior_enabled_state_after_restore_error() {
        for enabled in [true, false] {
            let window = FakeWindow::new(enabled);
            let result = restore_owner(&window, false, || Err("owner restore failed".into()));
            assert_eq!(result, Err("owner restore failed".into()));
            assert_eq!(window.enabled.get(), enabled);
            assert_eq!(*window.set_calls.borrow(), [false, enabled]);
        }
    }

    #[test]
    fn restores_prior_enabled_state_after_early_return() {
        for enabled in [true, false] {
            let window = FakeWindow::new(enabled);
            assert!(restore_owner(&window, true, || panic!("must return early")).is_ok());
            assert_eq!(window.enabled.get(), enabled);
            assert_eq!(*window.set_calls.borrow(), [false, enabled]);
        }
    }

    #[test]
    fn restores_prior_enabled_state_after_panic() {
        for enabled in [true, false] {
            let window = FakeWindow::new(enabled);
            let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                restore_owner(&window, false, || panic!("owner restore panicked"))
            }));
            assert!(result.is_err());
            assert_eq!(window.enabled.get(), enabled);
            assert_eq!(*window.set_calls.borrow(), [false, enabled]);
        }
    }

    #[test]
    fn failed_disable_leaves_state_unchanged_and_does_not_arm_guard() {
        for enabled in [true, false] {
            let window = FakeWindow::new(enabled);
            window.fail_next_set.set(true);
            assert!(WindowEnabledGuard::disable(&window).is_err());
            assert_eq!(window.enabled.get(), enabled);
            assert_eq!(*window.set_calls.borrow(), [false]);
        }
    }

    #[test]
    fn failed_explicit_reenable_returns_error_and_drop_retries() {
        let window = FakeWindow::new(true);
        let result = restore_owner(&window, false, || {
            window.fail_next_set.set(true);
            Ok(())
        });
        assert_eq!(result, Err("set_enabled failed".into()));
        assert!(window.enabled.get());
        assert_eq!(*window.set_calls.borrow(), [false, true, true]);
    }
}

/// Main-thread-only. Tauri's show() makes the document key on macOS, and its Windows
/// unminimize path can activate the owner. Preferences needs only a restored, visible owner.
fn restore_main_document_window_without_focus<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let ptr = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
        let native =
            unsafe { ptr.as_ref() }.ok_or("Could not access native ChemDraft document window.")?;
        if native.isMiniaturized() {
            native.deminiaturize(None);
        }
        native.orderFront(None);
        reattach_visible_plugin_panels(window.app_handle());
    }
    #[cfg(windows)]
    {
        // A disabled HWND cannot receive focus. Use Tauri for restoration so Tao's cached
        // visible/minimized flags stay in sync, and always restore the prior enabled state.
        let mut enabled_guard = WindowEnabledGuard::disable(window)?;
        window.unminimize().map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
        enabled_guard.restore()?;
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        window.unminimize().map_err(|error| error.to_string())?;
        window.show().map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn focus_native_document_window<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    let ns_window_ptr = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
    let Some(ns_window) = (unsafe { ns_window_ptr.as_ref() }) else {
        return Err("Could not access native ChemDraft document window.".to_string());
    };

    ns_window.makeMainWindow();
    ns_window.makeKeyWindow();
    ns_window.makeKeyAndOrderFront(None);
    Ok(())
}

#[cfg(not(target_os = "macos"))]
fn focus_native_document_window<R: Runtime>(
    _window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    Ok(())
}

/// The running build's plain version as the About box and the window title show it.
/// Mirrors `versionLabel` in src/appVersionLabel.ts.
pub(crate) fn display_version(version: &str) -> String {
    version.to_string()
}

/// The main window title, suffixed with the worktree label baked in at build time by `run-app` or
/// `scripts/desktop-tauri.mjs` (e.g. "ChemDraft — chemdraw-toolbars [refactor/toolbars]"). With
/// several ChemDraft worktrees building an identically-named app, this is what tells the running
/// windows apart in the title bar, Mission Control, and cmd-tab. A stable package build bakes in an
/// empty label and gets plain "ChemDraft"; there is no git fallback here. See AGENTS.md §21.1.
/// The Linux build also names its version ("ChemDraft 1.2.3"), as the document title does.
fn main_window_title() -> String {
    window_title_for(
        option_env!("CHEMDRAFT_WORKTREE_LABEL"),
        cfg!(target_os = "linux").then(|| display_version(env!("CARGO_PKG_VERSION"))),
    )
}

fn set_startup_title<R: Runtime>(window: &tauri::Window<R>) -> tauri::Result<()> {
    if needs_initial_main_window_title(&window.title()?) {
        window.set_title(&main_window_title())?;
    }
    Ok(())
}

fn needs_initial_main_window_title(current_title: &str) -> bool {
    matches!(current_title, "" | "ChemDraft")
}

/// `version` is the label to show after the product name, or `None` for the plain "ChemDraft".
fn window_title_for(label: Option<&str>, version: Option<String>) -> String {
    let product = match version {
        Some(version) => format!("ChemDraft {version}"),
        None => "ChemDraft".to_string(),
    };
    match label {
        Some(label) if !label.trim().is_empty() => format!("{product} — {}", label.trim()),
        _ => product,
    }
}

#[cfg(test)]
mod window_title_tests {
    use super::{
        display_version, main_window_title, needs_initial_main_window_title, window_title_for,
    };

    #[test]
    fn unlabeled_builds_get_the_plain_title() {
        assert_eq!(window_title_for(None, None), "ChemDraft");
        assert_eq!(window_title_for(Some(""), None), "ChemDraft");
        assert_eq!(window_title_for(Some("  "), None), "ChemDraft");
    }

    #[test]
    fn labeled_builds_append_the_trimmed_label() {
        assert_eq!(
            window_title_for(Some("chemdraw [x]"), None),
            "ChemDraft — chemdraw [x]"
        );
        assert_eq!(window_title_for(Some(" a [b] "), None), "ChemDraft — a [b]");
    }

    #[test]
    fn linux_titles_name_the_plain_version() {
        assert_eq!(display_version("1.2.3"), "1.2.3");
        assert_eq!(
            window_title_for(None, Some(display_version("1.2.3"))),
            "ChemDraft 1.2.3"
        );
        assert_eq!(
            window_title_for(Some(" a [b] "), Some(display_version("1.2.3"))),
            "ChemDraft 1.2.3 — a [b]"
        );
    }

    #[test]
    fn only_the_linux_build_names_the_plain_version_in_its_title() {
        let version = env!("CARGO_PKG_VERSION");
        assert_eq!(display_version(version), version);
        let plain = window_title_for(option_env!("CHEMDRAFT_WORKTREE_LABEL"), None);
        if cfg!(target_os = "linux") {
            let with_version = window_title_for(
                option_env!("CHEMDRAFT_WORKTREE_LABEL"),
                Some(version.to_string()),
            );
            assert_eq!(main_window_title(), with_version);
            assert_ne!(main_window_title(), plain);
            assert!(main_window_title().starts_with(&format!("ChemDraft {version}")));
        } else {
            assert_eq!(main_window_title(), plain);
        }
    }

    #[test]
    fn revealing_the_window_preserves_the_document_title() {
        assert!(needs_initial_main_window_title(""));
        assert!(needs_initial_main_window_title("ChemDraft"));
        assert!(!needs_initial_main_window_title(
            "Probe A.chemdraft — ChemDraft"
        ));
        assert!(!needs_initial_main_window_title(
            "Probe A.chemdraft • — ChemDraft — worktree [branch]"
        ));
    }
}

fn create_main_window<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<tauri::WebviewWindow<R>, String> {
    let title = main_window_title();
    if let Some(config) = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW_LABEL)
    {
        // The config (tauri.conf.json) fixes the title to "ChemDraft"; override it post-build so the
        // worktree label shows even on this primary path.
        let window = WebviewWindowBuilder::from_config(app, config)
            .map_err(|error| error.to_string())?
            .build()
            .map_err(|error| error.to_string())?;
        disable_default_context_menus(&window);
        let _ = window.set_title(&title);
        return Ok(window);
    }

    let window = WebviewWindowBuilder::new(app, MAIN_WINDOW_LABEL, WebviewUrl::App("/".into()))
        .title(&title)
        .inner_size(
            DOCUMENT_WINDOW_DEFAULT_CONTENT.0,
            DOCUMENT_WINDOW_DEFAULT_CONTENT.1,
        )
        .min_inner_size(DOCUMENT_WINDOW_MIN_CONTENT.0, DOCUMENT_WINDOW_MIN_CONTENT.1)
        .resizable(true)
        .accept_first_mouse(true)
        // Match the config window: ensure_main_window_visible places it before revealing it.
        .visible(false)
        .build()
        .map_err(|error| error.to_string())?;
    disable_default_context_menus(&window);
    Ok(window)
}

/// Window geometry supplied by JS (which owns the toolbar registry) when opening a palette, so Rust
/// doesn't have to read the manifest for the title/size. `title` is the toolset title; Rust adds the
/// "ChemDraft " prefix. The initial size is a starting point — PaletteWindow resizes to fit content.
#[derive(Debug, Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolsetWindowGeometry {
    title: String,
    width: f64,
    height: f64,
    // Default top-left for a first-ever placement (JS staggers by registry order); a persisted
    // position overrides it.
    x: f64,
    y: f64,
}

// Every command that creates a window is `async`, and must stay so. Synchronous commands run on the
// main thread, and on Windows WebView2 creation needs that same thread: a sync command that builds a
// window deadlocks, leaving the window with no webview and every later IPC call unanswered
// (documented Tauri/wry limitation). Async commands build from a worker and Tauri marshals the
// window creation to the main thread.
//
// Two consequences of running on a worker:
// - Raw platform calls are NOT marshalled by Tauri. On macOS every NSWindow call these paths make
//   goes through `run_on_main_thread_blocking` (see `configure_toolset_utility_window`).
// - Commands no longer serialize on the main thread, so "does the window exist? else build it" can
//   interleave: two opens of one label both pass the check, and the loser's rollback deleted the
//   winner's directory entry (or two windows were built). `WINDOW_CREATION` makes each
//   check-then-build atomic. Only these async commands take it; the main thread never does, so
//   holding it across `build()` (which waits on the main thread) cannot deadlock.
static WINDOW_CREATION: Mutex<()> = Mutex::new(());
static UTILITY_SUSPENSION: std::sync::LazyLock<Mutex<utility_suspension::UtilitySuspension>> =
    std::sync::LazyLock::new(|| Mutex::new(utility_suspension::UtilitySuspension::default()));

fn utility_windows_suspended() -> bool {
    quit_in_progress()
        || UTILITY_SUSPENSION
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .active()
}

fn is_suspended_utility_label(label: &str) -> bool {
    // Plugin panels float above their owner too: Windows owned windows and macOS child windows.
    label.starts_with("toolset-")
        || is_plugin_panel_window_label(label)
        || dialog_windows::is_dialog_label(label)
}

fn utility_restore_priority(label: &str) -> u8 {
    if label == TOOLSET_TOOLTIP_WINDOW_LABEL {
        3
    } else if label.starts_with("toolset-popover-") {
        2
    } else if is_plugin_panel_window_label(label) || dialog_windows::is_dialog_label(label) {
        0
    } else {
        1
    }
}

/// Main-thread-only, inside suspend_toolset_windows' run_on_main_thread_blocking transaction.
/// Read before hiding anything. A partial native list is a failure too: silently mixing it with
/// registry order would scramble siblings. The caller logs and keeps the old fallback ordering.
fn utility_windows_top_to_bottom<R: Runtime>(
    windows: &[tauri::WebviewWindow<R>],
) -> Result<Vec<String>, String> {
    if windows.is_empty() {
        return Ok(Vec::new());
    }
    #[cfg(target_os = "macos")]
    {
        MainThreadMarker::new()
            .ok_or_else(|| "AppKit stacking order must be read on the main thread.".to_string())?;
        let mut labels = HashMap::new();
        for window in windows {
            let pointer = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
            let native = unsafe { pointer.as_ref() }
                .ok_or_else(|| "Could not access a native ChemDraft utility window.".to_string())?;
            labels.insert(native.windowNumber(), window.label().to_string());
        }
        // Not NSApp.orderedWindows: it lists only scriptable windows and leaves panels out, and
        // these are panels by style. +[NSWindow windowNumbersWithOptions:0] is the window server's
        // front-to-back order of this app's on-screen windows on the active space, across window
        // levels. SAFETY: a class method returning an autoreleased NSArray<NSNumber> (or nil),
        // called on the main thread; Retained keeps the snapshot alive while it is read.
        let numbers: Option<
            objc2::rc::Retained<objc2_foundation::NSArray<objc2_foundation::NSNumber>>,
        > = unsafe { objc2::msg_send![objc2::class!(NSWindow), windowNumbersWithOptions: 0usize] };
        let numbers =
            numbers.ok_or_else(|| "NSWindow windowNumbersWithOptions returned nil.".to_string())?;
        let mut order = Vec::new();
        for number in numbers.iter() {
            if let Some(label) = labels.remove(&number.integerValue()) {
                order.push(label);
            }
        }
        if !labels.is_empty() {
            return Err(format!(
                "NSWindow windowNumbersWithOptions omitted {} visible utility window(s).",
                labels.len()
            ));
        }
        Ok(order)
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::{Foundation::HWND, UI::WindowsAndMessaging::EnumWindows};

        struct Snapshot {
            labels: HashMap<usize, String>,
            order: Vec<String>,
        }
        unsafe extern "system" fn collect(hwnd: HWND, data: isize) -> i32 {
            // SAFETY: EnumWindows invokes this synchronously with our live Snapshot pointer.
            let snapshot = unsafe { &mut *(data as *mut Snapshot) };
            if let Some(label) = snapshot.labels.remove(&(hwnd as usize)) {
                snapshot.order.push(label);
            }
            1
        }

        let mut snapshot = Snapshot {
            labels: HashMap::new(),
            order: Vec::new(),
        };
        for window in windows {
            let hwnd = window.hwnd().map_err(|error| error.to_string())?;
            snapshot
                .labels
                .insert(hwnd.0 as usize, window.label().to_string());
        }
        // SAFETY: EnumWindows enumerates top-level windows (including the document's owned
        // utilities) from top to bottom. The callback only records matching handles; it neither
        // mutates windows nor changes focus. Snapshot outlives the synchronous enumeration.
        if unsafe { EnumWindows(Some(collect), &mut snapshot as *mut Snapshot as isize) } == 0 {
            return Err(format!(
                "EnumWindows failed: {}",
                std::io::Error::last_os_error()
            ));
        }
        if !snapshot.labels.is_empty() {
            return Err(format!(
                "EnumWindows omitted {} visible utility window(s).",
                snapshot.labels.len()
            ));
        }
        Ok(snapshot.order)
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        Err("Native utility stacking order is unavailable on this platform.".to_string())
    }
}

/// Main-thread-only: capture ownership before orderOut can detach document children.
fn utility_is_document_child<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    main: &tauri::WebviewWindow<R>,
) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        let pointer = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
        let native = unsafe { pointer.as_ref() }
            .ok_or_else(|| "Could not snapshot native ChemDraft utility parent.".to_string())?;
        let owner = main.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
        Ok(native
            .parentWindow()
            .is_some_and(|parent| std::ptr::eq(&*parent, owner)))
    }
    #[cfg(not(target_os = "macos"))]
    {
        // Windows ownership is retained by hide/show; restoration never changes the owner HWND.
        let _ = (window, main);
        Ok(false)
    }
}

/// Async for the same reason as window creation: never take WINDOW_CREATION on the main thread.
/// The actual hide/show transaction runs on the main thread, serializing it with late flyout and
/// tooltip reveals. Future in-app dialogs should acquire/release this same counter.
#[tauri::command]
async fn suspend_toolset_windows(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    suspended: bool,
    focus_export_session_id: Option<String>,
) -> Result<(), String> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Err("Only the document window can suspend floating windows.".into());
    }
    let _creation = match lock_window_creation() {
        Ok(guard) => guard,
        Err(error) => {
            if !suspended {
                UTILITY_SUSPENSION
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner())
                    .release(true);
            }
            return Err(error);
        }
    };
    let restore_app = app.clone();
    run_on_main_thread_blocking(&window, move || {
        if suspended {
            if quit_in_progress() {
                return Err(QUITTING_WINDOW_REFUSAL.to_string());
            }
            let windows: Vec<_> = app
                .webview_windows()
                .into_values()
                .filter(|window| is_suspended_utility_label(window.label()))
                .collect();
            let main = app
                .get_webview_window(MAIN_WINDOW_LABEL)
                .ok_or_else(|| "ChemDraft utility suspension owner disappeared.".to_string())?;
            let document_minimized = main.is_minimized().unwrap_or(true);
            let mut snapshot: Vec<_> = windows
                .iter()
                .map(|window| {
                    Ok((
                        window.label().to_string(),
                        window.is_visible().unwrap_or(false),
                        document_minimized || window.is_minimized().unwrap_or(true),
                        utility_is_document_child(window, &main)?,
                    ))
                })
                .collect::<Result<_, String>>()?;
            // Only the first acquisition reads the native order. Nested prompts and re-acquisition
            // during pending restoration keep the original order; newly visible windows join it.
            let top_to_bottom = if UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .active()
            {
                None
            } else {
                let visible_windows: Vec<_> = windows
                    .iter()
                    .filter(|window| {
                        snapshot.iter().any(|(label, visible, minimized, _)| {
                            label == window.label() && *visible && !*minimized
                        })
                    })
                    .cloned()
                    .collect();
                match utility_windows_top_to_bottom(&visible_windows) {
                    Ok(order) => Some(order),
                    Err(error) => {
                        eprintln!(
                            "Could not read ChemDraft floating window stacking order; using the \
                             default restore order: {error}"
                        );
                        None
                    }
                }
            };
            // Preserve the previous panel/toolbar/flyout/tooltip order if the native query fails.
            snapshot.sort_by_key(|(label, _, _, _)| utility_restore_priority(label));
            if !UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .begin(snapshot, top_to_bottom)
            {
                return Ok(());
            }
            for window in windows {
                if !window.is_visible().unwrap_or(false)
                    || window.is_minimized().unwrap_or(true)
                    || document_minimized
                {
                    continue;
                }
                panel_window::end_for_hide(window.app_handle(), window.label());
                panel_full_size::before_hide(&window);
                // The restore decides from this frame, never from the hidden window's. A palette
                // still pinned through an earlier map (palette_map_pin) records its pin: its live
                // frame may be the window manager's clamp, with the move back still on its way.
                let live = window
                    .outer_position()
                    .ok()
                    .map(|position| (position.x, position.y));
                let webview: &tauri::Webview<_> = window.as_ref();
                let hidden_at = palette_position_to_keep(&webview.window(), live);
                if let Some(position) = hidden_at {
                    UTILITY_SUSPENSION
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner())
                        .hiding_at(window.label(), position);
                }
                if let Err(error) = window.hide() {
                    // A failed acquisition must undo its own temporary hides; JS will not release
                    // an acquisition that rejected and will use the in-app fallback instead.
                    let _ = restore_suspended_utility_windows(&app);
                    return Err(error.to_string());
                }
            }
            Ok(())
        } else {
            let restored = restore_suspended_utility_windows(&app);
            // A palette whose first paint arrived during the suspension was held; show it now.
            palette_first_paint::release_held(&app);
            restored?;
            if let Some(session_id) = focus_export_session_id {
                dialog_windows::focus_export_after_picker(&app, &session_id)?;
            }
            Ok(())
        }
    })??;
    restore_deferred_plugin_panels(&restore_app)
}

fn restore_suspended_utility_windows<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    let labels = UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .release(quit_in_progress());
    restore_utility_labels(app, labels)
}

fn schedule_suspended_utility_restore<R: Runtime>(app: &tauri::AppHandle<R>) {
    if UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .pending_restore()
        .is_none()
    {
        return;
    }
    let app = app.clone();
    // Serialize unminimize recovery with async panel creation just like prompt release. Taking
    // WINDOW_CREATION in the event callback would deadlock a build waiting on the main thread;
    // restoring without it could clear the snapshot before a queued panel is enrolled.
    tauri::async_runtime::spawn(async move {
        let Ok(_creation) = lock_window_creation() else {
            return;
        };
        let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return;
        };
        let restore_app = app.clone();
        let result = run_on_main_thread_blocking(&main, move || {
            let labels = UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .pending_restore();
            let restored = restore_utility_labels(&app, labels);
            // This restoration is what clears a suspension whose prompt ended while the document
            // was minimized; the restore event's own retry ran while it was still active. Retry
            // the held first-paint reveals now that it may have cleared.
            palette_first_paint::release_held(&app);
            restored
        });
        if let Err(error) = result
            .and_then(|result| result)
            .and_then(|()| restore_deferred_plugin_panels(&restore_app))
        {
            eprintln!("Could not restore ChemDraft floating windows: {error}");
        }
    });
}

/// Main-thread-only. Keep every obligation if the document is minimized; its restore event retries.
fn restore_utility_labels<R: Runtime>(
    app: &tauri::AppHandle<R>,
    labels: Option<Vec<String>>,
) -> Result<(), String> {
    let Some(labels) = labels else {
        return Ok(());
    };
    if quit_in_progress() {
        UTILITY_SUSPENSION
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .release(true);
        return Ok(());
    }
    if app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .is_none_or(|main| main.is_minimized().unwrap_or(true))
    {
        return Ok(());
    }
    // AppKit palettes use the floating level and hide on deactivation. Ordering them in while
    // inactive could expose that level above another app even with a relative anchor. Keep the
    // obligations until the document/utility Focused(true) event retries. Windows utilities are
    // non-topmost owned windows and can safely restore behind the foreground app using HWNDs.
    #[cfg(target_os = "macos")]
    if !foreground_belongs_to_app() {
        return Ok(());
    }
    UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .start_restore();
    // Restore top-down so each next window can go directly below its restored sibling. Retried
    // windows also use the full cycle's order, including siblings restored in an earlier pass.
    let mut result = Ok(());
    for label in labels.into_iter().rev() {
        if quit_in_progress() {
            result = Err(QUITTING_WINDOW_REFUSAL.to_string());
            break;
        }
        let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            break;
        };
        if main.is_minimized().unwrap_or(true) || !main.is_visible().unwrap_or(false) {
            break;
        }
        #[cfg(target_os = "macos")]
        if !foreground_belongs_to_app() {
            break;
        }
        let Some(window) = app.get_webview_window(&label) else {
            let mut suspension = UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            // A queued panel has no window until the creation worker resumes below.
            if !suspension.has_deferred_panel(&label) {
                suspension.restored(&label);
            }
            continue;
        };
        if window.is_minimized().unwrap_or(true) {
            continue;
        }
        if let Some(toolset_id) = toolset_id_for_window_label(app, &label) {
            buffer_utility_recovery_position(&window);
            let resizable = toolset_is_resizable(&toolset_id);
            // A dialog must not move palettes (B6). A palette the user left partly off-screen keeps
            // its place; only one whose grip rail can no longer be grabbed is pulled back. Clamping
            // every palette here made Main jump after any prompt when it overhung the screen edge
            // (GitHub #304). A frame ChemDraft fitted to a smaller work area still recovers, which
            // returns it to the user's frame once there is room (B9). Resizable inspectors
            // (Molecular Inspector, Drawn Structure Settings) keep the full-frame fit they always
            // had: their whole content must stay usable, not just their grip rail.
            //
            // The rail test uses the frame recorded just before the hide, not the hidden window's.
            let hidden_at = UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .hidden_position(&label);
            let fitted = toolset_fit::with_memory(|memory| memory.is_fitted(&label));
            // Linux: a fixed palette comes back at the frame it had when the dialog hid it, even one
            // ChemDraft fitted earlier (GitHub #304: Main came back somewhere else after the
            // page-size question at 150%). Only an unreachable title still recovers.
            let keep_hidden_frame =
                restore_keeps_hidden_frame(cfg!(target_os = "linux"), resizable, hidden_at);
            let mut title_reachable = None;
            let refit = restore_refits_toolset(resizable, fitted && !keep_hidden_frame, || {
                let reachable = toolset_grip_rail_reachable(app, &window, hidden_at);
                title_reachable = Some(reachable);
                reachable
            });
            if palette_frame_log_enabled() {
                palette_frame_log(format_args!(
                    "restore label={label} path=dialog-end hidden_at={hidden_at:?} live={:?} \
                     resizable={resizable} fitted={fitted} keep_hidden_frame={keep_hidden_frame} \
                     title_reachable={title_reachable:?} refit={refit}",
                    window
                        .outer_position()
                        .ok()
                        .map(|position| (position.x, position.y)),
                ));
            }
            let moved_to = if refit {
                recover_offscreen_toolset_window(app, &window, resizable, "dialog-end restore")
            } else {
                None
            };
            // X11: the show below maps the palette again, and the window manager may place it anew.
            pin_palette_for_map(
                app,
                &window,
                resizable,
                moved_to,
                hidden_at.map(Into::into),
                "dialog-end",
            );
            // X11/XWayland: a palette that keeps its pre-hide frame holds it through any placement
            // the window manager makes as it maps it again (centered, cascaded, or a late one after
            // an earlier move back), not only its clamp (GitHub #304; QN-08). The same pin and the
            // same looks after the show do it; a grip-rail drag ends the pin at once
            // (window_drag::start). The pin exists only where pin_palette_for_map made one: on
            // X11/XWayland, with the pre-hide grip rail reachable.
            if keep_hidden_frame && !refit {
                let marked = palette_map_pin::with_pins(|pins| {
                    pins.mark_dialog_restore(&label, std::time::Instant::now())
                });
                if marked {
                    palette_frame_log(format_args!(
                        "pin label={label} path=dialog-end dialog-restore"
                    ));
                }
            }
        }
        if dialog_windows::is_dialog_label(&label) {
            dialog_windows::mark_transient(&label);
            buffer_utility_recovery_position(&window);
        }
        let shown = restore_utility_in_document_group(&window);
        if let Err(error) = shown {
            result = Err(error);
        } else {
            if toolset_id_for_window_label(app, &label).is_some() {
                buffer_utility_recovery_position(&window);
                // X11: a palette mapped again at the clamp of its pin, or after a dialog anywhere
                // else, may get no Moved event.
                correct_pinned_palette_after_map(&window, "dialog-end");
            }
            if dialog_windows::is_dialog_label(&label) {
                buffer_utility_recovery_position(&window);
            }
            UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .restored(&label);
        }
    }
    UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .finish_restore();
    result
}

fn buffer_utility_recovery_position<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    if let Ok(position) = window.outer_position() {
        UTILITY_SUSPENSION
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .recovery_move(window.label(), (position.x, position.y));
    }
}

/// Main-thread-only. Also used by deferred panel creation, so a worker retry uses the same retained
/// sibling order as an existing window's Resized retry, without an app-wide reveal in between.
fn restore_utility_in_document_group<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    // A close/removal may arrive after the restore list was collected or while a deferred
    // WebView2 build was waiting for the main thread. Never reveal that cancelled window.
    if !UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .needs_restore(window.label())
    {
        return Ok(());
    }
    let app = window.app_handle();
    let main = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "ChemDraft utility restore owner disappeared.".to_string())?;
    if main.is_minimized().unwrap_or(true) || !main.is_visible().unwrap_or(false) {
        return Err("ChemDraft utility restore owner is not visible; retrying.".into());
    }
    #[cfg(target_os = "macos")]
    if !foreground_belongs_to_app() {
        return Err("ChemDraft utility restore is waiting for app activation.".into());
    }
    let placement = UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .restore_placement(window.label(), |sibling| {
            app.get_webview_window(sibling).is_some_and(|sibling| {
                sibling.is_visible().unwrap_or(false) && !sibling.is_minimized().unwrap_or(true)
            })
        });
    let (anchor, below) = match placement {
        utility_suspension::RestorePlacement::Below(sibling) => {
            (app.get_webview_window(&sibling), true)
        }
        utility_suspension::RestorePlacement::Above(sibling) => {
            (app.get_webview_window(&sibling), false)
        }
        utility_suspension::RestorePlacement::AboveDocument => (Some(main.clone()), false),
    };
    let anchor =
        anchor.ok_or_else(|| "ChemDraft utility restore anchor disappeared.".to_string())?;
    if is_plugin_panel_window_label(window.label()) {
        recover_hidden_plugin_panel_frame(window, None)?;
    }
    restore_utility_window(window, &main, &anchor, below)
}

fn restore_utility_window<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    main: &tauri::WebviewWindow<R>,
    anchor: &tauri::WebviewWindow<R>,
    below: bool,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        // Already on the main thread. Preserve each panel's traits (in particular the tooltip's
        // click-through setting). orderWindow:relativeTo: shows without making the window key,
        // and anchors it to the document group rather than using orderFront's app-wide raise.
        let pointer = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
        let native = unsafe { pointer.as_ref() }
            .ok_or_else(|| "Could not restore native ChemDraft utility window.".to_string())?;
        if is_plugin_panel_window_label(window.label()) {
            configure_analysis_window_traits(window, native)?;
        }
        if dialog_windows::is_dialog_label(window.label()) {
            dialog_windows::configure_on_main(window)?;
        }
        let main_pointer = main.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
        let owner = unsafe { main_pointer.as_ref() }
            .ok_or_else(|| "Could not access native ChemDraft document window.".to_string())?;
        let anchor_pointer =
            anchor.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
        let anchor = unsafe { anchor_pointer.as_ref() }
            .ok_or_else(|| "Could not access native ChemDraft restore anchor.".to_string())?;
        // Ordering out can detach children. Reports belong to the now-visible document, even
        // when they first opened while it was hidden. Preserve other recorded relationships.
        // Both children and unparented utilities use the retained relative stacking position below.
        let restore_as_document_child = is_plugin_panel_window_label(window.label())
            || UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .restore_as_document_child(window.label());
        if restore_as_document_child
            && native
                .parentWindow()
                .is_none_or(|parent| !std::ptr::eq(&*parent, owner))
        {
            unsafe {
                owner.addChildWindow_ordered(native, objc2_app_kit::NSWindowOrderingMode::Above)
            };
        }
        native.orderWindow_relativeTo(
            if below {
                objc2_app_kit::NSWindowOrderingMode::Below
            } else {
                objc2_app_kit::NSWindowOrderingMode::Above
            },
            anchor.windowNumber(),
        );
        Ok(())
    }
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            GetWindow, SetWindowPos, GW_HWNDPREV, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER,
            SWP_NOSIZE,
        };
        let _ = main;
        let hwnd = window.hwnd().map_err(|error| error.to_string())?.0 as _;
        let anchor = anchor.hwnd().map_err(|error| error.to_string())?.0 as _;
        // SetWindowPos inserts BELOW its HWND anchor. To go above a lower sibling/the document,
        // use its current predecessor, keeping the group's position below foreign windows/dialogs.
        // SAFETY: live top-level HWNDs, queried/reordered on the main thread without activation.
        let insert_after = if below {
            anchor
        } else {
            unsafe { GetWindow(anchor, GW_HWNDPREV) }
        };
        if insert_after.is_null() {
            // A null insert-after means HWND_TOP, not "no sibling". Refuse that global raise. An
            // owned utility normally already precedes its owner, even while hidden; retain the
            // obligation if that relationship is temporarily unavailable rather than moving apps.
            return Err(
                "ChemDraft utility restore has no window above its anchor; retrying.".into(),
            );
        }
        if insert_after != hwnd
            && unsafe {
                SetWindowPos(
                    hwnd,
                    insert_after,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER,
                )
            } == 0
        {
            return Err(format!(
                "Could not restore ChemDraft utility stacking order: {}",
                std::io::Error::last_os_error()
            ));
        }
        // All utilities, including explicitly requested analysis panels, are BUILT focused(false).
        // Tao retains MARKER_DONT_FOCUS for their lifetime, so set_visible uses SW_SHOWNOACTIVATE
        // and keeps the z-order we just set. Going through Tauri also updates Tao's VISIBLE flag.
        window.show().map_err(|error| error.to_string())
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (main, anchor, below);
        window.show().map_err(|error| error.to_string())
    }
}

/// What a window request gets once the app is quitting.
const QUITTING_WINDOW_REFUSAL: &str = "ChemDraft is quitting; no new windows";

/// What a second launch, forwarded here by the single-instance lock, does to this process.
#[cfg_attr(any(target_os = "ios", target_os = "android"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SecondLaunchAction {
    /// Open its documents and bring the document window up.
    OpenAndShow,
    /// Setup has not finished: queue its documents; setup shows the window itself.
    OpenOnly,
    /// This process is quitting. Opening a document into it, or showing (even rebuilding) the
    /// document window, would be lost with the process and would hold the main thread the quit is
    /// waiting on. macOS refuses the handoff so the second process can wait for the lock.
    /// Windows keeps the single-instance plugin's WM_COPYDATA behavior.
    IgnoreWhileQuitting,
}

#[cfg_attr(any(target_os = "ios", target_os = "android"), allow(dead_code))]
fn second_launch_action(quitting: bool, setup_completed: bool) -> SecondLaunchAction {
    if quitting {
        SecondLaunchAction::IgnoreWhileQuitting
    } else if setup_completed {
        SecondLaunchAction::OpenAndShow
    } else {
        SecondLaunchAction::OpenOnly
    }
}

#[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
fn handle_second_launch<R: Runtime>(app: &tauri::AppHandle<R>, argv: Vec<String>, cwd: String) {
    let result = handle_second_launch_with(app, || {
        handle_opened_document_args(app, argv.into_iter().skip(1), Path::new(&cwd))
    });
    #[cfg(target_os = "linux")]
    if let Some(Err(error)) = &result {
        show_open_document_error(app, error);
    }
    #[cfg(not(target_os = "linux"))]
    let _ = result;
}

#[cfg(target_os = "macos")]
fn handle_macos_second_launch(
    app: &tauri::AppHandle,
    launch: macos_single_instance::LaunchRequest,
    reply: macos_single_instance::Reply,
) {
    use macos_single_instance::Acknowledgement;
    let ready = app
        .state::<PendingOpenDocument>()
        .setup_completed
        .load(Ordering::SeqCst);
    if second_launch_action(QUIT.refuses_macos_launch(), ready) != SecondLaunchAction::OpenAndShow {
        reply.finish(
            Acknowledgement::Refused,
            "ChemDraft is starting or quitting.",
        );
        return;
    }
    // Refusal is only valid before queuing anything. After this point a failure is
    // definitive or ambiguous, and the secondary must not resend to the same owner.
    if let Err(error) = ensure_main_window_visible(app) {
        reply.finish(Acknowledgement::Failed, &error);
        return;
    }
    if let Err(error) = focus_main_document_window_impl(app, MainWindowFocusMode::Force) {
        eprintln!("Could not focus ChemDraft document window for a second launch: {error}");
    }
    open_macos_launch(app, &launch, reply);
}

#[cfg(target_os = "macos")]
fn open_macos_launch(
    app: &tauri::AppHandle,
    launch: &macos_single_instance::LaunchRequest,
    reply: macos_single_instance::Reply,
) {
    use macos_single_instance::Acknowledgement;
    if QUIT.refuses_macos_launch() {
        reply.finish(Acknowledgement::Refused, "ChemDraft is quitting.");
        return;
    }
    let (mut opened, mut errors) = read_opened_documents(forwarded_document_payloads(launch));
    if !errors.is_empty() {
        if !opened.is_empty() {
            if let Err(error) = deliver_opened_document(app, opened) {
                errors.push(error);
            }
        }
        reply.finish(Acknowledgement::Failed, &errors.join("\n"));
    } else if opened.is_empty() {
        reply.finish(Acknowledgement::Accepted, "");
    } else {
        let id = macos_single_instance::track_renderer_open(app, &mut opened, reply);
        if let Err(error) = deliver_opened_document(app, opened) {
            macos_single_instance::fail_renderer_open(app, id, &error);
        }
    }
}

#[cfg(target_os = "macos")]
fn forwarded_document_payloads(
    launch: &macos_single_instance::LaunchRequest,
) -> impl Iterator<Item = Result<NativeOpenDocumentPayload, String>> {
    let event_paths: std::collections::HashSet<_> = launch
        .urls
        .iter()
        .filter_map(|url| url.to_file_path().ok())
        .collect();
    let cwd = Path::new(&launch.cwd);
    let arg_paths: Vec<_> = launch
        .argv
        .iter()
        .skip(1)
        .filter(|arg| !arg.starts_with('-'))
        .map(|arg| cwd.join(arg))
        .filter(|path| has_document_extension(path) || is_openable_document_path(path))
        .collect();
    // Preserve the native event batch. Some callers can also supply the same file in argv.
    opened_document_payloads_from_urls(launch.urls.clone()).chain(
        arg_paths
            .into_iter()
            .filter(move |path| !event_paths.contains(path))
            .map(|path| open_document_payload_from_path(&path)),
    )
}

#[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
fn handle_second_launch_with<R: Runtime>(
    app: &tauri::AppHandle<R>,
    open: impl FnOnce() -> Result<(), String>,
) -> Option<Result<(), String>> {
    let setup_completed = app
        .state::<PendingOpenDocument>()
        .setup_completed
        .load(Ordering::SeqCst);
    let action = second_launch_action(quit_in_progress(), setup_completed);
    if action == SecondLaunchAction::IgnoreWhileQuitting {
        eprintln!(
            "ChemDraft: a second launch arrived while quitting; ignored (this process is exiting)"
        );
        return None;
    }
    let result = open();
    if let Err(error) = &result {
        eprintln!("Could not open ChemDraft document from a second launch: {error}");
    }
    if action == SecondLaunchAction::OpenOnly {
        return Some(result);
    }
    if let Err(error) = ensure_main_window_visible(app) {
        eprintln!("Could not show ChemDraft main window for a second launch: {error}");
    }
    if let Err(error) = focus_main_document_window_impl(app, MainWindowFocusMode::Force) {
        eprintln!("Could not focus ChemDraft document window for a second launch: {error}");
    }
    Some(result)
}

/// Whether a quit has begun: off macOS a document-window close requests one, and the exit itself
/// raises `APP_QUITTING` everywhere.
fn quit_in_progress() -> bool {
    QUIT.in_progress()
}

/// The production Moved/Resized event path, shared with the stalled-writer regression. Queued
/// events during the drain must not replace the explicit final capture with teardown geometry.
fn on_main_window_geometry_event_with(
    flow: &QuitFlow,
    event: &WindowEvent,
    persist: impl FnOnce(),
) -> bool {
    if !matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_)) {
        return false;
    }
    if !flow.in_progress() {
        persist();
    }
    true
}

/// Takes the window-creation lock, and refuses once a quit has begun. A window built during a quit
/// only delays it: each WebView2 is built on the main thread, and the quit's flush, its grace timer
/// and the exit itself all wait behind that build. A close made while the palettes were still
/// prewarming their popovers and tooltip on a busy machine took 10 s to 2 min to exit, as each queued
/// build ran in turn. The flag is read after the lock, so a request queued behind a build in
/// progress is refused too.
fn lock_window_creation() -> Result<std::sync::MutexGuard<'static, ()>, String> {
    lock_window_creation_with(&QUIT)
}

fn lock_window_creation_with(
    flow: &QuitFlow,
) -> Result<std::sync::MutexGuard<'static, ()>, String> {
    let guard = WINDOW_CREATION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if flow.requested.load(Ordering::SeqCst) || flow.quitting.load(Ordering::SeqCst) {
        return Err(QUITTING_WINDOW_REFUSAL.to_string());
    }
    Ok(guard)
}

#[tauri::command]
async fn open_toolset_window(
    app: tauri::AppHandle,
    toolset_id: String,
    window: Option<ToolsetWindowGeometry>,
) -> Result<ToolsetWindowState, String> {
    // Windows: recorded before waiting for the creation lock, so a close that arrives while this
    // open waits, builds or arms wins over it (palette_first_paint.rs). No-op elsewhere.
    palette_first_paint::requested(&toolset_window_label(&toolset_id));
    let _creation = lock_window_creation()?;
    if utility_windows_suspended() {
        return toolset_state(&app, &toolset_id);
    }
    ensure_toolset_window(&app, &toolset_id, window.as_ref())?;

    let state = toolset_state(&app, &toolset_id)?;
    // Windows: a palette closed while this open was in flight stays closed, menu item included.
    // macOS and Linux check it as before.
    set_toolset_menu_checked(
        &app,
        &toolset_id,
        state.open || !palette_first_paint::tracks_palettes(),
    )?;
    let _ = emit_toolset_window_state_to_main(&app, &state);
    Ok(state)
}

#[tauri::command]
fn close_toolset_window(
    app: tauri::AppHandle,
    toolset_id: String,
) -> Result<ToolsetWindowState, String> {
    if utility_windows_suspended() {
        return toolset_state(&app, &toolset_id);
    }
    // Windows: before anything else, and whether or not the window exists yet, so an open still
    // waiting for, building or arming its window does not show it afterwards (a later open does).
    palette_first_paint::closed(&toolset_window_label(&toolset_id));
    let window = app.get_webview_window(&toolset_window_label(&toolset_id));
    // A fitted palette's live position is ChemDraft's adjustment to a smaller work area, not the
    // user's (toolset_fit): saving it would stop a later open from restoring the user's own frame.
    let fitted = window
        .as_ref()
        .is_some_and(|window| toolset_fit::with_memory(|memory| memory.is_fitted(window.label())));
    // One look at the pin (palette_map_pin) for the whole close: whether the palette is pinned
    // decides both the position saved and whether a reopen starts from it, even if the pin
    // expires while the close runs.
    let now = std::time::Instant::now();
    // `late_clamp`: no live pin, but a held late clamp (palette_map_pin::MovedDecision::LateClamp),
    // or a content fit with no live pin moments ago (palette_map_pin::MapPins::fit_moved_unpinned).
    let (pinned, late_clamp) = window.as_ref().map_or((false, false), |window| {
        palette_map_pin::with_pins(|pins| {
            let pinned = pins.keeps_position(window.label(), now);
            (pinned, pinned && pins.target(window.label(), now).is_none())
        })
    });
    let mut closed_at = None;
    if let Some(window) = window.as_ref().filter(|_| !fitted) {
        let webview: &tauri::Webview = window.as_ref();
        // A palette still pinned through a map (palette_map_pin) saves its pin: its live frame may
        // be the window manager's clamp, closed before the move back landed.
        // A palette closed this way and reopened starts from that pin too, not from the clamp
        // its hidden window may still sit at (palette_map_pin::MapPins::take_closed_pin).
        let native = webview.window();
        // Visibility and transient state are read once: only a shown palette reads its position.
        let position = if toolset_frame_is_shown(&native) {
            match native.outer_position() {
                Ok(live) => {
                    palette_position_to_keep_at(&native, Some((live.x, live.y)), pinned, now)
                }
                // A shown palette holding a late clamp whose position cannot be read keeps its
                // saved overhang, and a reopen starts from it: the unread frame may well be the
                // clamp.
                Err(_) if late_clamp => palette_position_to_keep_at(&native, None, pinned, now),
                Err(_) => None,
            }
        } else {
            None
        };
        closed_at = position;
        if let Some((x, y)) = position {
            let position = tauri::PhysicalPosition::new(x, y);
            // Best-effort, exactly like the `Moved` handler. Remembering where the palette was is
            // housekeeping; it must never be able to veto the close the user asked for. Once
            // `update_toolset_layout_state` began propagating read errors instead of swallowing
            // them as defaults, a `?` here meant an unreadable toolbar-state.json left the palette
            // on screen with its menu item still checked and no state event emitted.
            if let Err(error) = toolset_off_screen::persist_toolset_position_on_screen(
                &native,
                &toolset_id,
                position,
                window.scale_factor().unwrap_or(1.0),
            ) {
                eprintln!(
                    "chemdraft: could not save the position of toolset {toolset_id}: {error}"
                );
            }
        }
    }

    let state = mark_toolset_window_closed(&app, &toolset_id)?;

    // The shared tooltip window outlives any one palette: once the close proceeds, hide it on
    // every platform when it was shown for THIS palette, so it cannot stay floating at its spot.
    // A tooltip another palette shows under the pointer stays. Best-effort: hiding must never
    // veto the close, and the next hover shows a tooltip again.
    let owns_tooltip = toolset_tooltip_owned_by(
        TOOLSET_TOOLTIP_OWNER
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .as_deref(),
        &toolset_id,
    );
    if owns_tooltip {
        let _ = hide_toolset_tooltip(&app);
    }

    if let Some(window) = window {
        // The pin held this map only; a reopen pins the palette again, from the position saved
        // here when a pin was live.
        let kept = closed_at.filter(|_| pinned);
        palette_map_pin::with_pins(|pins| pins.close(window.label(), kept));
        panel_window::end_for_hide(window.app_handle(), window.label());
        window.hide().map_err(|error| error.to_string())?;
    }

    Ok(state)
}

#[derive(serde::Serialize)]
#[serde(untagged)]
enum ToolsetWindowQueryResult {
    States(Vec<ToolsetWindowState>),
    Foreground(Option<String>),
}

#[tauri::command]
fn list_toolset_window_states(
    app: tauri::AppHandle,
    foreground_only: Option<bool>,
) -> Result<ToolsetWindowQueryResult, String> {
    if foreground_only == Some(true) {
        let target = app.clone();
        return run_on_main_thread_blocking(&app, move || foreground_app_window_label(&target))
            .map(ToolsetWindowQueryResult::Foreground);
    }

    // Report the state of every palette window we've opened this session (from the directory),
    // rather than scanning the manifest. The JS reconciler only cares about which are open.
    let toolset_ids: Vec<String> = {
        let directory = app.state::<ToolsetWindowDirectory>();
        let labels = directory.labels.lock().map_err(|error| error.to_string())?;
        labels.values().cloned().collect()
    };
    toolset_ids
        .iter()
        .map(|toolset_id| toolset_state(&app, toolset_id))
        .collect::<Result<_, _>>()
        .map(ToolsetWindowQueryResult::States)
}

#[cfg(target_os = "macos")]
fn foreground_app_window_label(app: &tauri::AppHandle) -> Option<String> {
    let marker = MainThreadMarker::new()?;
    let application = objc2_app_kit::NSApplication::sharedApplication(marker);
    if !application.isActive() {
        return None;
    }
    let key_window = application.keyWindow()?;
    let key_ptr = objc2::rc::Retained::as_ptr(&key_window).cast::<std::ffi::c_void>();
    app.webview_windows()
        .into_iter()
        .find_map(|(label, window)| {
            window
                .ns_window()
                .is_ok_and(|pointer| pointer.cast_const() == key_ptr)
                .then_some(label)
        })
}

#[cfg(windows)]
fn foreground_app_window_label(app: &tauri::AppHandle) -> Option<String> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetAncestor, GetForegroundWindow, GA_ROOT};

    // Foreground is sampled once. The parent chain maps a WebView2 child back to its host
    // without following the owner of a separate foreground window.
    let foreground = unsafe { GetForegroundWindow() };
    if foreground.is_null() {
        return None;
    }
    let root = unsafe { GetAncestor(foreground, GA_ROOT) };
    app.webview_windows()
        .into_iter()
        .find_map(|(label, window)| {
            window
                .hwnd()
                .is_ok_and(|hwnd| hwnd.0 == foreground || hwnd.0 == root)
                .then_some(label)
        })
}

#[cfg(not(any(target_os = "macos", windows)))]
fn foreground_app_window_label(_app: &tauri::AppHandle) -> Option<String> {
    None
}

/// Read a file, distinguishing "not there yet" (`Ok(None)`) from a genuine read failure (`Err`).
/// Swallowing every error as "absent" is a data-loss trap: a transient or permission read miss then
/// looks like "no saved state", and the caller's next save overwrites the real file with defaults.
fn read_optional_file(path: &Path) -> Result<Option<String>, String> {
    match fs::read_to_string(path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

/// Write `contents` to `path` atomically. A plain `fs::write` truncates then rewrites, so a crash or
/// power loss mid-write can leave a partial, unparseable file. Instead write a complete sibling temp
/// in the SAME directory (so the rename stays on one filesystem) and `rename` it over the target:
/// `rename(2)` atomically replaces the destination, leaving either the old complete file or the new
/// complete one, never a torn one. The temp name carries this process's pid AND a per-write counter:
/// the pid separates ChemDraft instances, and the counter separates concurrent writes *within* one
/// instance — Tauri runs commands on a thread pool, so a fire-and-forget autosave that outlives its
/// debounce can overlap the next one, and a shared temp name would let writer A's rename publish
/// writer B's half-written bytes, which is exactly the torn file this helper exists to prevent.
fn write_file_atomic(path: &Path, contents: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    static WRITE_SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
    let sequence = WRITE_SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(format!(".{}.{}.tmp", std::process::id(), sequence));
    let tmp = PathBuf::from(tmp);
    // Clean up on BOTH failure paths. The rename arm already did; the write arm did not, so a
    // write that failed partway (a full disk, a quota) left its temp sibling behind next to the
    // real file — and the name carries a pid and a counter, so each attempt orphaned a new one.
    fs::write(&tmp, contents).map_err(|error| {
        let _ = fs::remove_file(&tmp);
        error.to_string()
    })?;
    #[cfg(windows)]
    let replaced = replace_with_windows_retry(|| fs::rename(&tmp, path), std::thread::sleep);
    #[cfg(not(windows))]
    let replaced = fs::rename(&tmp, path);
    replaced.map_err(|error| {
        let _ = fs::remove_file(&tmp);
        error.to_string()
    })
}

/// Windows can temporarily deny replacement while a reader or another replacement holds the
/// destination open. Retry only those OS errors, with at most ten attempts and 180 ms of backoff.
/// Compile for tests on every host so injected Windows errors exercise the actual retry policy.
#[cfg(any(windows, test))]
fn replace_with_windows_retry(
    mut rename: impl FnMut() -> std::io::Result<()>,
    mut sleep: impl FnMut(std::time::Duration),
) -> std::io::Result<()> {
    for attempt in 0..10 {
        match rename() {
            // ERROR_ACCESS_DENIED (5), ERROR_SHARING_VIOLATION (32).
            Err(error) if matches!(error.raw_os_error(), Some(5 | 32)) && attempt < 9 => {
                sleep(std::time::Duration::from_millis(20));
            }
            result => return result,
        }
    }
    unreachable!("the final attempt always returns")
}

#[tauri::command]
fn load_toolset_customization_state(
    app: tauri::AppHandle,
) -> Result<Option<serde_json::Value>, String> {
    let path = toolset_customization_state_path(&app)?;
    read_toolset_customization_state(&path)
}

// Frozen v1.1.1 top-level contract. New layout fields belong ONLY in the side file: the released
// app uses a strict Zod schema and cannot ignore unknown fields in toolbar-layout-state.json.
const LEGACY_TOOLSET_CUSTOMIZATION_KEYS: &[&str] = &[
    "version",
    "toolsetOrder",
    "toolsetOverrides",
    "userToolsets",
];

// Transient load provenance, consumed by the desktop migration before schema validation.
const TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY: &str =
    "mainToolbarDefaultsMetadataUnavailable";

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolsetCustomizationExtensions {
    version: u32,
    // Bind metadata to its layout. An older app may rewrite the main file without touching this
    // one, and an interrupted two-file save must not apply a revision to the wrong layout.
    legacy_state: serde_json::Value,
    fields: serde_json::Map<String, serde_json::Value>,
    // Retain the binding for the main file still on disk while publishing the next one.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    previous: Option<ToolsetCustomizationBinding>,
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct ToolsetCustomizationBinding {
    legacy_state: serde_json::Value,
    fields: serde_json::Map<String, serde_json::Value>,
}

fn valid_toolset_customization_fields(fields: &serde_json::Map<String, serde_json::Value>) -> bool {
    // Keep this list aligned with the in-memory ToolsetLayoutState schema. Unrecognised
    // side-file fields are corrupt/unsupported metadata, not layout.
    fields
        .keys()
        .all(|key| key == "mainToolbarDefaultsRevision")
        && fields
            .get("mainToolbarDefaultsRevision")
            .is_none_or(|value| value.as_u64().is_some_and(|revision| revision > 0))
}

fn split_toolset_customization_state(
    state: serde_json::Value,
) -> Result<(serde_json::Value, ToolsetCustomizationExtensions), String> {
    let serde_json::Value::Object(mut fields) = state else {
        return Err("Toolbar customization state must be an object".into());
    };
    // This is an IPC hint, never a persisted layout field (including in the side file).
    fields.remove(TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY);
    let (legacy, fields) = fields
        .into_iter()
        .partition(|(key, _)| LEGACY_TOOLSET_CUSTOMIZATION_KEYS.contains(&key.as_str()));
    let legacy = serde_json::Value::Object(legacy);
    let extensions = ToolsetCustomizationExtensions {
        version: 1,
        legacy_state: legacy.clone(),
        fields,
        previous: None,
    };
    Ok((legacy, extensions))
}

fn read_toolset_customization_state(path: &Path) -> Result<Option<serde_json::Value>, String> {
    let Some(contents) = read_optional_file(path)? else {
        return Ok(None);
    };
    let state = serde_json::from_str(&contents)
        .map_err(|error| format!("Toolbar customization state is invalid: {error}"))?;
    restore_toolset_customization_extensions(path, state).map(Some)
}

fn restore_toolset_customization_extensions(
    path: &Path,
    state: serde_json::Value,
) -> Result<serde_json::Value, String> {
    let (mut legacy, inline) = split_toolset_customization_state(state)?;
    let side_path = path.with_file_name(TOOLSET_CUSTOMIZATION_EXTENSIONS_FILENAME);
    // The side file is optional metadata. Missing, unreadable or invalid metadata must never
    // discard the user's otherwise valid layout (main-file errors still propagate above).
    let side_contents = read_optional_file(&side_path);
    // No side file is the normal v1.1.1 upgrade path: JS must still migrate its old defaults.
    // Only a present/unreadable side file can indicate lost metadata from a newer build.
    let side_missing = matches!(&side_contents, Ok(None));
    let extensions = side_contents
        .ok()
        .flatten()
        .and_then(|text| serde_json::from_str::<ToolsetCustomizationExtensions>(&text).ok())
        .filter(|side| side.version == 1)
        .and_then(|side| {
            if side.legacy_state == legacy && valid_toolset_customization_fields(&side.fields) {
                Some(side.fields)
            } else {
                side.previous
                    .filter(|previous| {
                        previous.legacy_state == legacy
                            && valid_toolset_customization_fields(&previous.fields)
                    })
                    .map(|previous| previous.fields)
            }
        });
    let fields = legacy.as_object_mut().expect("split returns an object");
    if let Some(extensions) = extensions {
        fields.extend(extensions);
    }
    // Earlier 1.2 builds wrote extensions inline. They take precedence until the next save
    // moves them to the side file and repairs the legacy file for a downgrade.
    fields.extend(inline.fields);
    if !side_missing && !fields.contains_key("mainToolbarDefaultsRevision") {
        fields.insert(
            TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY.into(),
            serde_json::Value::Bool(true),
        );
    }
    Ok(legacy)
}

fn write_toolset_customization_state(path: &Path, state: serde_json::Value) -> Result<(), String> {
    write_toolset_customization_state_with_main_writer(path, state, write_file_atomic)
}

fn write_toolset_customization_state_with_main_writer(
    path: &Path,
    state: serde_json::Value,
    write_main: impl FnOnce(&Path, &str) -> Result<(), String>,
) -> Result<(), String> {
    let (legacy, mut extensions) = split_toolset_customization_state(state)?;
    // An explicit replacement can recover malformed JSON: there is no usable previous binding
    // to preserve. Genuine read failures still abort before either file is written; LOAD remains
    // strict so it can never turn corrupt saved data into defaults and overwrite it silently.
    let contents = match fs::read(path) {
        Ok(contents) => Some(contents),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => None,
        Err(error) => return Err(error.to_string()),
    };
    let previous = contents
        .and_then(|contents| serde_json::from_slice::<serde_json::Value>(&contents).ok())
        .filter(serde_json::Value::is_object)
        .map(|state| restore_toolset_customization_extensions(path, state))
        .transpose()?;
    // Read back whichever binding matches the CURRENT main file, including a previous binding
    // left by an interrupted save. Repeated failed saves must not evict that binding either.
    if let Some(previous) = previous {
        let (previous_legacy, previous_extensions) = split_toolset_customization_state(previous)?;
        if previous_legacy != legacy {
            extensions.previous = Some(ToolsetCustomizationBinding {
                legacy_state: previous_legacy,
                fields: previous_extensions.fields,
            });
        }
    }
    let side_path = path.with_file_name(TOOLSET_CUSTOMIZATION_EXTENSIONS_FILENAME);
    let side_contents =
        serde_json::to_string_pretty(&extensions).map_err(|error| error.to_string())?;
    let contents = serde_json::to_string_pretty(&legacy).map_err(|error| error.to_string())?;
    // Publish both bindings before replacing main: a failed rename or interrupted process can
    // then load the revision for either complete main file without repeating a defaults migration.
    write_file_atomic(&side_path, &side_contents)?;
    write_main(path, &contents)?;
    if extensions.previous.take().is_some() {
        let collapsed =
            serde_json::to_string_pretty(&extensions).map_err(|error| error.to_string())?;
        // Main is committed. Cleanup is optional: both bindings remain safe if this fails or the
        // process stops here, and the next save retries collapsing to just the committed binding.
        let _ = write_file_atomic(&side_path, &collapsed);
    }
    Ok(())
}

/// JS owns toolbar customization. Rust separates its extensions from the strict v1.1.1 file.
#[tauri::command]
fn save_toolset_customization_state(
    app: tauri::AppHandle,
    state: serde_json::Value,
) -> Result<(), String> {
    let suspension = UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if suspension.active() {
        return Ok(());
    }
    let path = toolset_customization_state_path(&app)?;
    write_toolset_customization_state(&path, state)
}

#[cfg(test)]
mod toolbar_customization_persistence_tests {
    use super::*;
    use serde_json::{json, Value};

    struct Files(PathBuf);

    impl Files {
        fn new() -> Self {
            static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
            let root = std::env::temp_dir().join(format!(
                "chemdraft-toolbar-downgrade-{}-{}",
                std::process::id(),
                SEQUENCE.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&root).unwrap();
            Self(root)
        }

        fn main(&self) -> PathBuf {
            self.0.join(TOOLSET_CUSTOMIZATION_STATE_FILENAME)
        }

        fn side(&self) -> PathBuf {
            self.0.join(TOOLSET_CUSTOMIZATION_EXTENSIONS_FILENAME)
        }
    }

    impl Drop for Files {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn fixture() -> (Value, Value) {
        // The Vitest downgrade contract parses this exact expected on-disk main file with a
        // frozen copy of tag v1.1.1's COMPLETE Zod schema, including strict nested objects.
        let fixture: Value = serde_json::from_str(include_str!(
            "../../src/__fixtures__/toolbarLayoutDowngrade.json"
        ))
        .unwrap();
        let legacy = fixture["legacyState"].clone();
        let mut current = legacy.clone();
        current
            .as_object_mut()
            .unwrap()
            .extend(fixture["extensions"].as_object().unwrap().clone());
        (legacy, current)
    }

    fn read_json(path: &Path) -> Value {
        serde_json::from_str(&fs::read_to_string(path).unwrap()).unwrap()
    }

    fn without_metadata(mut legacy: Value) -> Value {
        legacy[TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY] = json!(true);
        legacy
    }

    #[test]
    fn saves_released_file_shape_and_round_trips_extensions() {
        let files = Files::new();
        let (legacy, current) = fixture();
        write_toolset_customization_state(&files.main(), current.clone()).unwrap();
        assert_eq!(read_json(&files.main()), legacy);
        assert_eq!(
            read_json(&files.side()),
            json!({"version": 1, "legacyState": legacy, "fields": {"mainToolbarDefaultsRevision": 1}})
        );
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(current)
        );
        // Saving a state without extensions must clear any previously stored revision.
        write_toolset_customization_state(&files.main(), legacy.clone()).unwrap();
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(without_metadata(legacy))
        );
    }

    fn assert_explicit_save_recovers_corrupt_main_file(with_side_file: bool) {
        let files = Files::new();
        let (legacy, current) = fixture();
        fs::write(files.main(), "{").unwrap();
        if with_side_file {
            let mut stale_legacy = legacy.clone();
            stale_legacy["toolsetOverrides"][0]["visible"] = json!(false);
            fs::write(
                files.side(),
                json!({
                    "version": 1,
                    "legacyState": stale_legacy,
                    "fields": {"mainToolbarDefaultsRevision": 2}
                })
                .to_string(),
            )
            .unwrap();
        }

        // Use the persistence function called by save_toolset_customization_state: an explicit
        // customization must replace corrupt saved data with the user's chosen valid layout.
        write_toolset_customization_state(&files.main(), current.clone())
            .expect("explicit customization must recover a corrupt main file");
        // This exact fixture has the frozen v1.1.1 shape, with no extension fields inline.
        assert_eq!(read_json(&files.main()), legacy);
        assert_eq!(
            read_json(&files.side()),
            json!({"version": 1, "legacyState": legacy, "fields": {"mainToolbarDefaultsRevision": 1}})
        );
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(current)
        );
    }

    #[test]
    fn explicit_save_recovers_corrupt_main_file() {
        assert_explicit_save_recovers_corrupt_main_file(false);
    }

    #[test]
    fn explicit_save_recovers_corrupt_main_file_with_valid_side_file() {
        assert_explicit_save_recovers_corrupt_main_file(true);
    }

    fn assert_explicit_save_recovers_invalid_main_bytes(contents: &[u8]) {
        let files = Files::new();
        let (legacy, current) = fixture();
        fs::write(files.main(), contents).unwrap();
        write_toolset_customization_state(&files.main(), current.clone()).unwrap();
        assert_eq!(read_json(&files.main()), legacy);
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(current)
        );
    }

    #[test]
    fn explicit_save_recovers_null_main_file() {
        assert_explicit_save_recovers_invalid_main_bytes(b"null");
    }

    #[test]
    fn explicit_save_recovers_array_main_file() {
        assert_explicit_save_recovers_invalid_main_bytes(b"[]");
    }

    #[test]
    fn explicit_save_recovers_non_utf8_main_file() {
        assert_explicit_save_recovers_invalid_main_bytes(&[0xff, 0xfe]);
    }

    #[test]
    fn explicit_save_propagates_main_file_read_errors_without_writing() {
        let files = Files::new();
        let (legacy, current) = fixture();
        // A directory at the main path causes a genuine I/O failure on macOS and Windows,
        // independent of whether the test runner can bypass filesystem permission bits.
        fs::create_dir(files.main()).unwrap();
        let side = json!({
            "version": 1,
            "legacyState": legacy,
            "fields": {"mainToolbarDefaultsRevision": 2}
        })
        .to_string();
        fs::write(files.side(), &side).unwrap();
        let read_error = fs::read_to_string(files.main()).unwrap_err().to_string();

        assert_eq!(
            write_toolset_customization_state(&files.main(), current).unwrap_err(),
            read_error
        );
        assert!(files.main().is_dir());
        assert_eq!(fs::read_to_string(files.side()).unwrap(), side);
    }

    #[test]
    fn migrates_inline_prerelease_revision_and_repairs_on_next_save() {
        let files = Files::new();
        let (legacy, current) = fixture();
        fs::write(files.main(), current.to_string()).unwrap();
        // Test with no side file and with an older conflicting side-file revision.
        for side in [
            None,
            Some(json!({
                "version": 1, "legacyState": legacy, "fields": {"mainToolbarDefaultsRevision": 2}
            })),
        ] {
            if let Some(side) = side {
                fs::write(files.side(), side.to_string()).unwrap();
            }
            let loaded = read_toolset_customization_state(&files.main())
                .unwrap()
                .unwrap();
            assert_eq!(loaded, current);
        }
        let loaded = read_toolset_customization_state(&files.main())
            .unwrap()
            .unwrap();
        write_toolset_customization_state(&files.main(), loaded).unwrap();
        assert_eq!(read_json(&files.main()), legacy);
        assert_eq!(
            read_json(&files.side())["fields"],
            json!({"mainToolbarDefaultsRevision": 1})
        );
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(current)
        );
    }

    #[test]
    fn legacy_layout_without_side_file_loads_without_metadata_hint() {
        let files = Files::new();
        let (legacy, _) = fixture();
        fs::write(files.main(), legacy.to_string()).unwrap();
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(legacy)
        );
    }

    #[test]
    fn present_but_corrupt_or_unreadable_side_file_sets_metadata_hint() {
        let files = Files::new();
        let (legacy, _) = fixture();
        fs::write(files.main(), legacy.to_string()).unwrap();
        let valid = json!({"version": 1, "legacyState": legacy, "fields": {"mainToolbarDefaultsRevision": 1}});
        let mut corrupt = vec![
            "{".to_string(),
            "null".to_string(),
            "[]".to_string(),
            "{}".to_string(),
        ];
        for revision in [json!(0), json!(-1), json!(1.5), json!("1"), Value::Null] {
            let mut side = valid.clone();
            side["fields"]["mainToolbarDefaultsRevision"] = revision;
            corrupt.push(side.to_string());
        }
        for (key, value) in [
            ("version", json!(2)),
            ("legacyState", json!({})),
            ("fields", json!([])),
            ("fields", json!({"version": 1})),
            ("fields", json!({"unknown": true})),
            ("unknown", json!(true)),
        ] {
            let mut side = valid.clone();
            side[key] = value;
            corrupt.push(side.to_string());
        }
        for side in corrupt {
            fs::write(files.side(), &side).unwrap();
            assert_eq!(
                read_toolset_customization_state(&files.main()).unwrap(),
                Some(without_metadata(legacy.clone())),
                "side file: {side}"
            );
        }
        fs::remove_file(files.side()).unwrap();
        fs::create_dir(files.side()).unwrap();
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(without_metadata(legacy))
        );
    }

    #[test]
    fn older_app_edits_and_interrupted_saves_do_not_reuse_stale_revision() {
        let files = Files::new();
        let (mut legacy, current) = fixture();
        write_toolset_customization_state(&files.main(), current).unwrap();
        legacy["toolsetOverrides"][0]["visible"] = json!(false);
        fs::write(files.main(), legacy.to_string()).unwrap();
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(without_metadata(legacy))
        );
        // An orphan side file must never resurrect a layout when the main file is absent.
        fs::remove_file(files.main()).unwrap();
        assert!(read_toolset_customization_state(&files.main())
            .unwrap()
            .is_none());
        fs::write(files.main(), "{").unwrap();
        assert!(read_toolset_customization_state(&files.main()).is_err());
    }

    #[test]
    fn future_top_level_fields_cannot_leak_into_released_file() {
        let files = Files::new();
        let (legacy, mut current) = fixture();
        current["futureExtension"] = json!({"value": true});
        write_toolset_customization_state(&files.main(), current).unwrap();
        assert_eq!(read_json(&files.main()), legacy);
        assert_eq!(
            read_json(&files.side())["fields"]["futureExtension"],
            json!({"value": true})
        );
    }

    #[test]
    fn side_write_failure_is_reported_and_leaves_existing_layout_intact() {
        let files = Files::new();
        let (legacy, current) = fixture();
        fs::write(files.main(), legacy.to_string()).unwrap();
        fs::create_dir(files.side()).unwrap();
        assert!(write_toolset_customization_state(&files.main(), current).is_err());
        assert_eq!(read_json(&files.main()), legacy);
    }

    #[test]
    fn failed_main_write_preserves_revision_and_custom_layout_on_next_load() {
        let files = Files::new();
        let (legacy, current) = fixture();
        // Main has itemOrder AND itemAdditions. Losing this revision used to make startup
        // add Chain and hide Double/Triple Bond, then persist that destructive fallback.
        write_toolset_customization_state(&files.main(), current.clone()).unwrap();
        let mut pending = current.clone();
        pending["toolsetOverrides"][0]["itemOrder"]["core.main.items"] = json!([
            "tool.select",
            "tool.doubleBond",
            "user.main.space.1",
            "tool.tripleBond"
        ]);
        pending["toolsetOverrides"][0]["itemAdditions"][0]["index"] = json!(2);
        let (pending_legacy, _) = split_toolset_customization_state(pending.clone()).unwrap();

        for _ in 0..2 {
            let result = write_toolset_customization_state_with_main_writer(
                &files.main(),
                pending.clone(),
                |_, _| Err("injected main rename failure".into()),
            );
            assert_eq!(result.unwrap_err(), "injected main rename failure");
            assert_eq!(read_json(&files.main()), legacy);
            let side = read_json(&files.side());
            assert_eq!(side["legacyState"], pending_legacy);
            assert_eq!(side["previous"]["legacyState"], legacy);
            assert_eq!(side["previous"]["fields"]["mainToolbarDefaultsRevision"], 1);
            // A fresh load, including after another failed save, returns the complete old state.
            assert_eq!(
                read_toolset_customization_state(&files.main()).unwrap(),
                Some(current.clone())
            );
        }

        // Also simulate a process stopping just AFTER main rename, before optional cleanup.
        fs::write(files.main(), pending_legacy.to_string()).unwrap();
        let loaded = read_toolset_customization_state(&files.main())
            .unwrap()
            .unwrap();
        assert_eq!(loaded, pending);
        write_toolset_customization_state(&files.main(), loaded).unwrap();
        assert!(read_json(&files.side()).get("previous").is_none());
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(pending)
        );
    }

    #[test]
    fn successful_main_write_collapses_bindings_and_transient_hint_is_never_persisted() {
        let files = Files::new();
        let (legacy, mut current) = fixture();
        fs::write(files.main(), legacy.to_string()).unwrap();
        current["toolsetOverrides"][0]["visible"] = json!(false);
        current[TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY] = json!(true);
        write_toolset_customization_state(&files.main(), current.clone()).unwrap();
        let side = read_json(&files.side());
        assert!(side.get("previous").is_none());
        assert!(side["fields"]
            .get(TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY)
            .is_none());
        assert!(read_json(&files.main())
            .get(TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY)
            .is_none());
        current
            .as_object_mut()
            .unwrap()
            .remove(TOOLSET_CUSTOMIZATION_METADATA_UNAVAILABLE_KEY);
        assert_eq!(
            read_toolset_customization_state(&files.main()).unwrap(),
            Some(current)
        );
    }
}

#[tauri::command]
fn load_document_session(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> Result<Option<serde_json::Value>, String> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Err("Only the main document window can restore the document session".into());
    }
    let path = document_session_path(&app)?;
    let Some(contents) = read_optional_file(&path)? else {
        return Ok(None);
    };

    let mut session = serde_json::from_str(&contents)
        .map_err(|error| format!("Document session is invalid: {error}"))?;
    document_session::restore_file_scopes(&mut session, |path| {
        use tauri_plugin_fs::FsExt;
        let scope = app
            .try_fs_scope()
            .ok_or("File access scope is unavailable")?;
        scope.allow_file(path).map_err(|error| error.to_string())?;
        if !scope.is_allowed(path) {
            return Err("File access could not be restored".into());
        }
        if let Some(scopes) = app.try_state::<tauri::scope::Scopes>() {
            scopes.allow_file(path).map_err(|error| error.to_string())?;
        }
        Ok(())
    });
    Ok(Some(session))
}

/// The working document's autosave (serialized contents + file association). JS owns the envelope
/// and writes it on every edit so a relaunch resumes the last edited state; Rust just persists the
/// opaque JSON. Async keeps session disk I/O off AppKit's reply queue.
#[tauri::command]
async fn save_document_session(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    state: serde_json::Value,
) -> Result<(), String> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Err("Only the main document window can persist the document session".into());
    }
    let path = document_session_path(&app)?;
    let contents = serde_json::to_string_pretty(&state).map_err(|error| error.to_string())?;
    write_file_atomic(&path, &contents)
}

/// Apply the webview's toolbar rows and View state to the document menu on the UI thread.
#[tauri::command]
fn set_toolbars_menu(
    app: tauri::AppHandle,
    entries: Vec<ToolbarMenuEntry>,
    rulers_visible: bool,
    crosshairs_visible: bool,
    has_multiple_document_tabs: Option<bool>,
) -> Result<(), String> {
    // JS carries the current View-toggle state so the whole-menu rebuild preserves the Show Rulers /
    // Show Crosshairs checkmarks (they aren't re-mirrored by set_menu_checked like toolset toggles).
    let view_state = ViewMenuState {
        rulers_visible,
        crosshairs_visible,
        has_multiple_document_tabs: has_multiple_document_tabs.unwrap_or(false),
    };
    run_on_main_thread_blocking(&app.clone(), move || {
        let previous = current_toolbars_menu_model(&app);
        apply_menu_update(
            &app.state::<NativeMenuNeedsRebuild>().0,
            classify_toolbars_menu_update(&previous, &entries, view_state),
            || {
                let menu = installed_app_menu(&app)?;
                for (old, new) in previous.0.iter().zip(&entries) {
                    if old == new {
                        continue;
                    }
                    let id = toolset_toggle_command_id(&new.toolset_id);
                    let MenuItemKind::Check(item) = required_menu_item(&menu, &id)? else {
                        return Err(format!("Expected a checkable toolbar menu item for {id}"));
                    };
                    if new.title != old.title {
                        item.set_text(&new.title).map_err(|e| e.to_string())?;
                    }
                    item.set_checked(new.visible).map_err(|e| e.to_string())?;
                }
                for (id, old, new) in [
                    (
                        "view.toggleRulers",
                        previous.1.rulers_visible,
                        view_state.rulers_visible,
                    ),
                    (
                        "view.toggleCrosshairs",
                        previous.1.crosshairs_visible,
                        view_state.crosshairs_visible,
                    ),
                ] {
                    if old != new {
                        let MenuItemKind::Check(item) = required_menu_item(&menu, id)? else {
                            return Err(format!("Expected a checkable View menu item for {id}"));
                        };
                        item.set_checked(new).map_err(|e| e.to_string())?;
                    }
                }
                #[cfg(target_os = "macos")]
                if previous.1.has_multiple_document_tabs != view_state.has_multiple_document_tabs {
                    for id in [CLOSE_WINDOW_FILE_MENU_ID, CLOSE_WINDOW_WINDOW_MENU_ID] {
                        let MenuItemKind::MenuItem(item) = required_menu_item(&menu, id)? else {
                            return Err(format!("Expected a close menu item for {id}"));
                        };
                        item.set_text(close_menu_title(view_state.has_multiple_document_tabs))
                            .map_err(|e| e.to_string())?;
                    }
                }
                Ok(())
            },
            || {
                reinstall_app_menu(
                    &app,
                    &entries,
                    view_state,
                    &current_plugin_menu_items(&app),
                    KeybindingScheme::ChemDraw,
                )
            },
        )?;
        *app.state::<ToolbarsMenuModel>().0.lock().unwrap() = (entries, view_state);
        Ok(())
    })?
}

#[tauri::command]
fn focus_main_document_window(app: tauri::AppHandle) -> Result<(), String> {
    focus_main_document_window_impl(&app, MainWindowFocusMode::Force).map(|_| ())
}

#[tauri::command]
fn focus_main_document_window_if_app_active(app: tauri::AppHandle) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        // Check NSApplication and raise on the same AppKit thread, even if this command's caller
        // is later moved to a worker. A missing main-thread marker must never authorize a raise.
        let window = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .ok_or_else(|| "Main document window is not available.".to_string())?;
        run_on_main_thread_blocking(&window, move || {
            focus_main_document_window_impl(&app, MainWindowFocusMode::OnlyIfAppActive)
        })?
    }
    #[cfg(not(target_os = "macos"))]
    focus_main_document_window_impl(&app, MainWindowFocusMode::OnlyIfAppActive)
}

/// JS owns menu check state now: after the main window changes toolset visibility it
/// pushes each toggle's checkmark here. Takes the full menu command id
/// (e.g. `view.toolset.toggle.core.main`) so it works for any check menu item.
#[tauri::command]
fn set_menu_checked(
    app: tauri::AppHandle,
    command_id: String,
    checked: bool,
) -> Result<(), String> {
    let command_id = command_id.trim();
    if command_id.is_empty() {
        return Err("Menu command id cannot be empty.".to_string());
    }
    set_check_menu_item_checked(&app, command_id, checked)
}

/// Guards the storage path against traversal: plugin ids become directory names, so the
/// charset is restricted and dot-leading names (".", "..", hidden dirs) are rejected.
/// Windows strips trailing dots from paths, so those names cannot own separate storage either.
fn is_valid_plugin_storage_id(plugin_id: &str) -> bool {
    !plugin_id.is_empty()
        && !plugin_id.starts_with('.')
        && !plugin_id.ends_with('.')
        && plugin_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-')
}

#[cfg(test)]
mod plugin_storage_id_tests {
    use super::{
        delete_plugin_storage, delete_plugin_storage_with_directory_cleanup,
        is_valid_plugin_storage_id,
    };

    #[test]
    fn accepts_reverse_domain_plugin_ids() {
        assert!(is_valid_plugin_storage_id("org.chemdraft.fixture"));
        assert!(is_valid_plugin_storage_id("mass-fragment_v2"));
        assert!(is_valid_plugin_storage_id("Org.ChemDraft.Fixture"));
        assert!(is_valid_plugin_storage_id("a..b_-"));
    }

    #[test]
    fn rejects_windows_trailing_dot_aliases() {
        for id in ["org.chemdraft.fixture.", "org.chemdraft.fixture..", "a."] {
            assert!(!is_valid_plugin_storage_id(id));
        }
    }

    #[test]
    fn rejects_path_traversal_shapes() {
        assert!(!is_valid_plugin_storage_id(""));
        assert!(!is_valid_plugin_storage_id(".."));
        assert!(!is_valid_plugin_storage_id(".hidden"));
        assert!(!is_valid_plugin_storage_id("a/b"));
        assert!(!is_valid_plugin_storage_id("a\\b"));
        assert!(!is_valid_plugin_storage_id("a b"));
    }

    #[test]
    fn plugin_storage_delete_removes_only_storage_and_accepts_missing_files() {
        let root = std::env::temp_dir().join(format!(
            "chemdraft-plugin-storage-delete-{}",
            std::process::id()
        ));
        let plugin_id = "org.chemdraft.fixture";
        let directory = root.join("plugins").join(plugin_id);
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("storage.json");
        std::fs::write(&path, r#"{"setupDone":true}"#).unwrap();
        delete_plugin_storage(&root, plugin_id).unwrap();
        assert!(!path.exists());
        assert!(!directory.exists());
        delete_plugin_storage(&root, plugin_id).unwrap();

        // Never recursively remove other plugin data while cleaning up an empty directory.
        std::fs::create_dir_all(&directory).unwrap();
        std::fs::write(&path, "{}").unwrap();
        let other = directory.join("other.json");
        std::fs::write(&other, "keep").unwrap();
        delete_plugin_storage(&root, plugin_id).unwrap();
        assert!(!path.exists());
        assert_eq!(std::fs::read_to_string(&other).unwrap(), "keep");
        delete_plugin_storage(&root, plugin_id).unwrap();

        for invalid in ["", "..", ".hidden", "a/b", "a\\b", "org.chemdraft.fixture."] {
            assert!(delete_plugin_storage(&root, invalid)
                .unwrap_err()
                .contains("Invalid plugin id"));
        }
        assert!(other.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn plugin_storage_delete_succeeds_when_directory_cleanup_is_denied() {
        let root = std::env::temp_dir().join(format!(
            "chemdraft-plugin-storage-directory-denied-{}",
            std::process::id()
        ));
        let plugin_id = "org.chemdraft.fixture";
        let directory = root.join("plugins").join(plugin_id);
        std::fs::create_dir_all(&directory).unwrap();
        let path = directory.join("storage.json");
        std::fs::write(&path, "{}").unwrap();
        let result = delete_plugin_storage_with_directory_cleanup(&root, plugin_id, |dir| {
            assert_eq!(dir, directory);
            assert!(!path.exists());
            // Portable simulation of a Windows sharing violation or a denied parent directory.
            Err(std::io::Error::new(
                std::io::ErrorKind::PermissionDenied,
                "directory locked",
            ))
        });
        assert!(result.is_ok(), "{result:?}");
        assert!(!path.exists());
        assert!(directory.exists());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn plugin_storage_delete_reports_storage_file_failure() {
        let root = std::env::temp_dir().join(format!(
            "chemdraft-plugin-storage-file-denied-{}",
            std::process::id()
        ));
        let directory = root.join("plugins").join("org.chemdraft.fixture");
        // remove_file must fail for a directory on both platforms, regardless of user permissions.
        std::fs::create_dir_all(directory.join("storage.json")).unwrap();
        let error =
            delete_plugin_storage_with_directory_cleanup(&root, "org.chemdraft.fixture", |_| {
                panic!("directory cleanup must not run when file deletion fails")
            })
            .unwrap_err();
        assert!(error.contains("Could not delete plugin storage"));
        std::fs::remove_dir_all(root).unwrap();
    }
}

const PLUGIN_STORAGE_MAX_BYTES: usize = 5 * 1024 * 1024;

fn plugin_storage_path<R: Runtime>(
    app: &tauri::AppHandle<R>,
    plugin_id: &str,
) -> Result<PathBuf, String> {
    if !is_valid_plugin_storage_id(plugin_id) {
        return Err(format!("Invalid plugin id \"{plugin_id}\"."));
    }
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("plugins")
        .join(plugin_id)
        .join("storage.json"))
}

#[tauri::command]
fn plugin_storage_read(app: tauri::AppHandle, plugin_id: String) -> Result<Option<String>, String> {
    let path = plugin_storage_path(&app, &plugin_id)?;
    match std::fs::read_to_string(&path) {
        Ok(contents) => Ok(Some(contents)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command]
fn plugin_storage_write(
    app: tauri::AppHandle,
    plugin_id: String,
    contents: String,
) -> Result<(), String> {
    if contents.len() > PLUGIN_STORAGE_MAX_BYTES {
        return Err(format!(
            "Plugin storage payload exceeds {PLUGIN_STORAGE_MAX_BYTES} bytes."
        ));
    }
    let path = plugin_storage_path(&app, &plugin_id)?;
    write_file_atomic(&path, &contents)
}

fn delete_plugin_storage(app_data_dir: &Path, plugin_id: &str) -> Result<(), String> {
    delete_plugin_storage_with_directory_cleanup(app_data_dir, plugin_id, |directory| {
        std::fs::remove_dir(directory)
    })
}

fn delete_plugin_storage_with_directory_cleanup(
    app_data_dir: &Path,
    plugin_id: &str,
    remove_directory: impl FnOnce(&Path) -> std::io::Result<()>,
) -> Result<(), String> {
    if !is_valid_plugin_storage_id(plugin_id) {
        return Err(format!("Invalid plugin id \"{plugin_id}\"."));
    }
    let directory = app_data_dir.join("plugins").join(plugin_id);
    let path = directory.join("storage.json");
    match std::fs::remove_file(&path) {
        Ok(()) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => {
            return Err(format!(
                "Could not delete plugin storage at {}: {error}",
                path.display()
            ));
        }
    }
    match remove_directory(&directory) {
        Ok(()) => {}
        Err(error)
            if matches!(
                error.kind(),
                std::io::ErrorKind::NotFound | std::io::ErrorKind::DirectoryNotEmpty
            ) => {}
        Err(error) => eprintln!(
            "Could not remove empty plugin storage directory {}: {error}",
            directory.display()
        ),
    }
    Ok(())
}

#[tauri::command]
fn plugin_storage_delete(app: tauri::AppHandle, plugin_id: String) -> Result<(), String> {
    // Validate before even resolving the application data directory, like read and write.
    if !is_valid_plugin_storage_id(&plugin_id) {
        return Err(format!("Invalid plugin id \"{plugin_id}\"."));
    }
    let app_data_dir = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?;
    delete_plugin_storage(&app_data_dir, &plugin_id)
}

#[derive(Clone, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenPluginPanelRequest {
    panel_id: String,
    title: String,
    width: Option<f64>,
    height: Option<f64>,
    /// Legacy reveal hint from the host. Opening a panel never grants keyboard focus;
    /// only a native pointer activation may grant it, independently of report updates.
    #[serde(default, rename = "focus")]
    _focus: bool,
}

/// The native window label for a panel id. Must be injective: `panel.a-b.c` and `panel.a.b-c` are
/// different panels and must never share (and so replace or reveal) one window. Tauri labels allow
/// `:` but not `.`, and panel ids never contain `:` (`is_valid_plugin_storage_id`), so swapping `.`
/// for `:` loses nothing. The app's hex-encoded ids (`pluginPanelWindowId` in panelBridge.ts)
/// contain neither and pass through unchanged, which `hidePluginPanelWindow` relies on.
fn plugin_panel_window_label(panel_id: &str) -> String {
    format!(
        "{PLUGIN_PANEL_WINDOW_LABEL_PREFIX}{}",
        panel_id.replace('.', ":")
    )
}

const PLUGIN_PANEL_WINDOW_LABEL_PREFIX: &str = "plugin-panel-";

#[tauri::command]
async fn set_plugin_panel_full_size(
    window: tauri::WebviewWindow,
    enabled: bool,
    width: f64,
    height: f64,
) -> Result<panel_full_size::Status, String> {
    panel_full_size::authorize(window.label())?;
    let target = window.clone();
    run_on_main_thread_blocking(&window, move || {
        let webview: &tauri::Webview = target.as_ref();
        panel_full_size::set(&webview.window(), enabled, width, height)
    })?
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PluginPanelActionForwardRequest {
    id: String,
    request: serde_json::Value,
}

/// Only native IPC supplies `sourceLabel`; callers cannot nominate another panel's label.
fn authenticated_plugin_panel_action(
    label: &str,
    request: PluginPanelActionForwardRequest,
) -> Result<serde_json::Value, String> {
    if !is_plugin_panel_window_label(label) {
        return Err("Only a ChemDraft panel window may forward panel actions.".into());
    }
    Ok(serde_json::json!({
        "id": request.id,
        "request": request.request,
        "sourceLabel": label,
    }))
}

#[tauri::command]
fn plugin_panel_action_forward(
    window: tauri::WebviewWindow,
    request: PluginPanelActionForwardRequest,
) -> Result<(), String> {
    let payload = authenticated_plugin_panel_action(window.label(), request)?;
    window
        .app_handle()
        .emit_to(
            MAIN_WINDOW_LABEL,
            "chemdraft://plugin-panel-action",
            payload,
        )
        .map_err(|error| error.to_string())
}

/// Panel windows cannot emit arbitrary events (including forged authenticated actions).
/// Preserve their bridges through this fixed list only. Shortcut forwarding uses the live
/// host command catalog and the same document dispatcher as toolbars, without moving focus.
#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PluginPanelShortcut {
    command_id: String,
    #[serde(default)]
    key: String,
    #[serde(default)]
    meta_key: bool,
    #[serde(default)]
    ctrl_key: bool,
    #[serde(default)]
    alt_key: bool,
}

impl PluginPanelShortcut {
    fn parse(payload: &serde_json::Value) -> Result<Self, String> {
        let shortcut: Self = serde_json::from_value(payload.clone())
            .map_err(|_| "Invalid panel shortcut.".to_string())?;
        if shortcut.key.len() > 256
            || shortcut.command_id.is_empty()
            || shortcut.command_id.len() > 4096
            || shortcut.command_id.trim() != shortcut.command_id
            || panel_shortcut_reaches_document_window(&shortcut.command_id)
        {
            return Err("Invalid panel shortcut command.".into());
        }
        Ok(shortcut)
    }

    fn document_command_id(&self) -> String {
        // The panel already declined local editing. Like other secondary windows, skip any
        // editor the inactive document webview retained when the user clicked the panel.
        if is_edit_history_command(&self.command_id) || self.command_id == "edit.selectAll" {
            format!("{}:forceDocumentHistory", self.command_id)
        } else {
            self.command_id.clone()
        }
    }
}

/// Commands a panel's shortcut bridge must never forward: closing a document tab, and the window
/// commands, whose native half minimizes, maximizes or closes the whole document window on the
/// panel's behalf. Compared without any `:` routing suffix (`document_command_id`) or `.` variant.
fn panel_shortcut_reaches_document_window(command_id: &str) -> bool {
    let command = command_id
        .split_once(':')
        .map_or(command_id, |(command, _)| command);
    std::iter::once("document.closeTab")
        .chain(LINUX_WINDOW_COMMAND_IDS.iter().copied())
        .any(|blocked| {
            command == blocked
                || command
                    .strip_prefix(blocked)
                    .is_some_and(|variant| variant.starts_with('.'))
        })
}

fn validate_plugin_panel_event(
    label: &str,
    event: &str,
    payload: &serde_json::Value,
) -> Result<(), String> {
    if !is_plugin_panel_window_label(label) {
        return Err("Only a ChemDraft panel window may forward panel events.".into());
    }
    match event {
        "chemdraft://plugin-panel-request"
        | "chemdraft://plugin-panel-rerun"
        | "chemdraft://plugin-panel-closed" => {
            let plugin_id = payload["pluginId"].as_str().ok_or("Missing panel owner.")?;
            let panel_id = payload["panelId"].as_str().ok_or("Missing panel id.")?;
            if plugin_panel_identity_window_label(plugin_id, panel_id) != label {
                return Err("This event does not belong to its source panel.".into());
            }
            Ok(())
        }
        "chemdraft://analysis-window-action" if payload.is_object() => Ok(()),
        "chemdraft://toolset-command-specs-request" if payload == &serde_json::json!({}) => Ok(()),
        "chemdraft://plugin-panel-shortcut" => PluginPanelShortcut::parse(payload).map(|_| ()),
        _ => Err("This event cannot be forwarded by a panel window.".into()),
    }
}

fn authenticated_plugin_panel_event(
    label: &str,
    event: &str,
    mut payload: serde_json::Value,
) -> Result<serde_json::Value, String> {
    validate_plugin_panel_event(label, event, &payload)?;
    if event == "chemdraft://analysis-window-action" {
        payload["sourceLabel"] = serde_json::Value::String(label.into());
    }
    Ok(payload)
}

#[tauri::command]
fn plugin_panel_event_forward(
    window: tauri::WebviewWindow,
    event: String,
    payload: serde_json::Value,
) -> Result<(), String> {
    let payload = authenticated_plugin_panel_event(window.label(), &event, payload)?;
    if event == "chemdraft://plugin-panel-shortcut" {
        let shortcut = PluginPanelShortcut::parse(&payload)?;
        let target = window.clone();
        return run_on_main_thread_blocking(&window, move || {
            if !utility_windows_suspended()
                && !panel_window::palette_blocks_forwarded_shortcut(
                    target.label(),
                    &shortcut.key,
                    shortcut.meta_key,
                    shortcut.ctrl_key,
                    shortcut.alt_key,
                )
                && panel_window::is_active(&target)?
            {
                return emit_command_to_main(target.app_handle(), &shortcut.document_command_id());
            }
            Ok(())
        })?;
    }
    window
        .app_handle()
        .emit_to(MAIN_WINDOW_LABEL, &event, payload)
        .map_err(|error| error.to_string())
}

/// The IPC injects the calling window; it never accepts a caller-selected target label.
fn validate_plugin_panel_focus_caller(label: &str) -> Result<(), String> {
    if is_input_focus_window_label(label) {
        Ok(())
    } else {
        Err("Only a ChemDraft panel or tool palette window may request input focus.".into())
    }
}

fn is_input_focus_window_label(label: &str) -> bool {
    is_plugin_panel_window_label(label)
        || label.strip_prefix("toolset-").is_some_and(|suffix| {
            // Popovers share a window between command flyouts and editable colour fields.
            !suffix.is_empty() && suffix != "tooltip" && suffix != "popover" && suffix != "popover-"
        })
}

#[tauri::command]
fn register_plugin_panel_input_focus(window: tauri::WebviewWindow) -> Result<String, String> {
    validate_plugin_panel_focus_caller(window.label())?;
    Ok(panel_window::page_token(&window))
}

// Keep the existing flat IPC payload compatible.
#[allow(clippy::too_many_arguments)]
#[tauri::command]
async fn set_plugin_panel_input_focus(
    window: tauri::WebviewWindow,
    page_token: String,
    editing: bool,
    generation: u64,
    click_sequence: Option<u64>,
    pointer_before: Option<u64>,
    return_focus: Option<bool>,
    select_interaction: Option<bool>,
) -> Result<bool, String> {
    validate_plugin_panel_focus_caller(window.label())?;
    #[cfg(target_os = "linux")]
    if editing {
        return panel_window::linux::acquire(
            window,
            &page_token,
            generation,
            click_sequence,
            pointer_before.unwrap_or(0),
        )
        .await;
    }
    if is_plugin_panel_window_label(window.label()) {
        return set_plugin_panel_activation(window, page_token, editing, generation);
    }
    let result: Result<bool, String> = (|| {
        validate_plugin_panel_focus_caller(window.label())?;
        let before = pointer_before.unwrap_or(0);
        // Register the pending generation BEFORE marshalling acquisition to the UI thread.
        // A native loss while that operation is queued must cancel it, not be forgotten.
        let Some(epoch) = panel_window::request(
            &window,
            generation,
            &page_token,
            editing,
            select_interaction.unwrap_or(false),
        ) else {
            if !editing {
                palette_focus_log(format_args!(
                    "hand-back label={} result=skipped reason=stale-page-or-generation",
                    window.label()
                ));
            }
            panel_window::end_pointer_guard(
                window.app_handle(),
                window.label(),
                panel_window::PointerGuardEnd::Refused,
                click_sequence,
                before,
            );
            return Ok(false);
        };
        let target = window.clone();
        run_on_main_thread_blocking(&window, move || {
            if !panel_window::is_current(&target, generation, epoch)
                || (editing && !panel_window::acquired(&target, generation, epoch, true))
            {
                if !editing {
                    palette_focus_log(format_args!(
                        "hand-back label={} result=skipped reason=stale-or-deactivated-lease",
                        target.label()
                    ));
                }
                panel_window::end_pointer_guard(
                    target.app_handle(),
                    target.label(),
                    panel_window::PointerGuardEnd::Refused,
                    click_sequence,
                    before,
                );
                return Ok(false);
            }
            #[cfg(not(target_os = "linux"))]
            if editing {
                let result = (|| -> Result<bool, String> {
                    // An acquisition dispatched before a hide can arrive afterwards.
                    // Hidden reusable palettes must wait for a fresh visible click.
                    if !target.is_visible().unwrap_or(false) {
                        return Ok(false);
                    }
                    #[cfg(target_os = "macos")]
                    {
                        // makeKeyWindow must not lend a background app a persistent lease.
                        let marker = MainThreadMarker::new()
                            .ok_or("Panel focus requires the main thread.")?;
                        if !objc2_app_kit::NSApplication::sharedApplication(marker).isActive() {
                            return Ok(false);
                        }
                        target
                            .set_focusable(true)
                            .map_err(|error| error.to_string())?;
                        let pointer =
                            target.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
                        let panel = unsafe { pointer.as_ref() }.ok_or_else(|| {
                            "Could not access native ChemDraft panel window.".to_string()
                        })?;
                        // Tao's set_focus activates NSApplication even for a NonactivatingPanel.
                        // Only make this panel key: an exposed input click or delayed IPC must never
                        // activate ChemDraft after the user has switched to another application.
                        panel.makeKeyWindow();
                    }
                    #[cfg(windows)]
                    {
                        // Never use Tao's force_window_active (including its synthetic Alt fallback).
                        // Keep NOACTIVATE throughout the lease and drop delayed background requests.
                        let hwnd = target.hwnd().map_err(|error| error.to_string())?.0;
                        let already_active = unsafe {
                            windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow()
                                == hwnd
                        };
                        if !panel_window::focus_if_app_active(hwnd, pointer_before.is_none()) {
                            return Ok(false);
                        }
                        // A native colour popup may have opened during the click default before
                        // this IPC runs. Refocusing its WebView2 owner would dismiss the popup.
                        if already_active {
                            return Ok(true);
                        }
                    }
                    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
                    {
                        target
                            .set_focusable(false)
                            .map_err(|error| error.to_string())?;
                        target.set_focus().map_err(|error| error.to_string())?;
                    }
                    let webview: &tauri::Webview = target.as_ref();
                    webview.set_focus().map_err(|error| error.to_string())?;
                    #[cfg(windows)]
                    return Ok(unsafe {
                        windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow()
                            == target.hwnd().map_err(|error| error.to_string())?.0
                    });
                    #[cfg(target_os = "macos")]
                    return Ok(unsafe {
                        &*(target.ns_window().map_err(|error| error.to_string())? as *mut NSWindow)
                    }
                    .isKeyWindow());
                    #[cfg(not(any(target_os = "linux", target_os = "macos", windows)))]
                    target.is_focused().map_err(|error| error.to_string())
                })();
                let held = panel_window::acquired(
                    &target,
                    generation,
                    epoch,
                    result.as_ref().copied().unwrap_or(false),
                );
                panel_window::end_pointer_guard(
                    target.app_handle(),
                    target.label(),
                    if held {
                        panel_window::PointerGuardEnd::Acquired
                    } else {
                        panel_window::PointerGuardEnd::Refused
                    },
                    click_sequence,
                    before,
                );
                if !held && panel_window::is_current(&target, generation, epoch) {
                    let _ = target.set_focusable(false);
                }
                return result.map(|_| held);
            }
            panel_window::end_pointer_guard(
                target.app_handle(),
                target.label(),
                panel_window::PointerGuardEnd::Released,
                click_sequence,
                before,
            );
            // Hand back before disabling key eligibility: AppKit can resign a panel as
            // that flag changes. The helper checks the actual key/foreground window,
            // current lease and app activation; native loss/cleanup never request it.
            if let Err(error) =
                panel_window::return_focus_after_interaction(&target, return_focus.unwrap_or(false))
            {
                palette_focus_log(format_args!(
                    "hand-back label={} result=skipped reason=error error={error}",
                    target.label()
                ));
                eprintln!("Could not return panel keyboard focus after release: {error}");
            }
            target
                .set_focusable(false)
                .map_err(|error| error.to_string())?;
            Ok(false)
        })?
    })();
    palette_focus_log(format_args!(
        "set_plugin_panel_input_focus label={} editing={editing} returnFocus={} clickSequencePresent={} selectInteraction={} result={result:?}",
        window.label(),
        return_focus.unwrap_or(false),
        click_sequence.is_some(),
        select_interaction.unwrap_or(false)
    ));
    result
}
// Panel releases only clear input bookkeeping. macOS and Windows already observe
// pointer activation before their panel acquisition runs.
fn set_plugin_panel_activation(
    window: tauri::WebviewWindow,
    page_token: String,
    editing: bool,
    generation: u64,
) -> Result<bool, String> {
    validate_plugin_panel_focus_caller(window.label())?;
    // Register the pending generation BEFORE marshalling acquisition to the UI thread.
    // A native loss while that operation is queued must cancel it, not be forgotten.
    let Some(epoch) = panel_window::request(&window, generation, &page_token, editing, false)
    else {
        return Ok(false);
    };
    let target = window.clone();
    run_on_main_thread_blocking(&window, move || {
        if !panel_window::is_current(&target, generation, epoch)
            || (editing && !panel_window::acquired(&target, generation, epoch, true))
        {
            return Ok(false);
        }
        if !editing {
            // Releasing input bookkeeping never moves OS focus. Only a user switching windows
            // (or closing this one) ends panel activation.
            return Ok(false);
        }
        let result = (|| -> Result<bool, String> {
            // Pointer activation already made the panel key/foreground. A delayed request must
            // never reclaim it from the document, another panel, or another application.
            if !panel_window::is_active(&target)? {
                return Ok(false);
            }
            let webview: &tauri::Webview = target.as_ref();
            webview.set_focus().map_err(|error| error.to_string())?;
            panel_window::is_active(&target)
        })();
        let held = panel_window::acquired(
            &target,
            generation,
            epoch,
            result.as_ref().copied().unwrap_or(false),
        );
        result.map(|_| held)
    })?
}

/// Sent to the main window with the closed window's label; `listenForNativePanelWindowCloses` in
/// panelBridge.ts decodes it back to the panel.
const PLUGIN_PANEL_WINDOW_CLOSED_EVENT: &str = "chemdraft://plugin-panel-window-closed";
const PLUGIN_PANEL_REPORT_CLEARED_EVENT: &str = "chemdraft://plugin-panel-report-cleared";
const PLUGIN_PANEL_CLOSED_EVENT: &str = "chemdraft://plugin-panel-closed";

/// Mirror panelBridge.ts's UTF-8 hex identity, including the plugin owner: contributed panel ids
/// alone are not unique. Extra payload fields (such as the report revision) are intentionally ignored.
fn cancel_plugin_panel_restore(
    suspension: &Mutex<utility_suspension::UtilitySuspension>,
    payload: &str,
) {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct PanelIdentity {
        plugin_id: String,
        panel_id: String,
    }
    let Ok(identity) = serde_json::from_str::<PanelIdentity>(payload) else {
        return;
    };
    if identity.plugin_id.is_empty() || identity.panel_id.is_empty() {
        return;
    }
    let label = plugin_panel_identity_window_label(&identity.plugin_id, &identity.panel_id);
    suspension
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .closed(&label);
}

fn plugin_panel_identity_window_label(plugin_id: &str, panel_id: &str) -> String {
    let hex = |value: &str| {
        value
            .as_bytes()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
    };
    plugin_panel_window_label(&format!("v1x{}x{}", hex(plugin_id), hex(panel_id)))
}

fn is_plugin_panel_window_label(label: &str) -> bool {
    label.len() > PLUGIN_PANEL_WINDOW_LABEL_PREFIX.len()
        && label.starts_with(PLUGIN_PANEL_WINDOW_LABEL_PREFIX)
}

/// AppKit children inherit the document's level and deactivate visibility. Dialogs need the
/// independent floating-window behavior of toolbars, even if an old snapshot recorded a parent.
#[cfg(any(target_os = "macos", test))]
fn should_attach_as_document_child(label: &str) -> bool {
    !dialog_windows::is_dialog_label(label)
}

/// Normal document parenting policy, shared by plugin-panel creation and suspended restoration.
/// Palettes/popovers/dialogs stay unparented on macOS; Windows utility ownership is set separately.
fn utility_window_has_document_parent(label: &str) -> bool {
    is_plugin_panel_window_label(label)
        || (cfg!(not(target_os = "macos")) && dialog_windows::is_dialog_label(label))
}

#[cfg(test)]
mod plugin_panel_label_tests {
    use super::{
        choose_analysis_window_position, is_plugin_panel_window_label, is_valid_plugin_storage_id,
        plugin_panel_window_label, OpenPluginPanelRequest, ScreenRect,
    };

    #[test]
    fn plugin_panel_action_forward_authenticates_the_injected_caller() {
        use super::{authenticated_plugin_panel_action, PluginPanelActionForwardRequest};
        let request = || PluginPanelActionForwardRequest {
            id: "request-1".into(),
            request: serde_json::json!({"panelId": "panel.b.chat", "sectionId": "message"}),
        };
        for label in ["main", "preferences", "toolset-core-main", "plugin-panel-"] {
            assert!(authenticated_plugin_panel_action(label, request()).is_err());
        }
        let label = plugin_panel_window_label("v1x61x70616e656c");
        let forwarded = authenticated_plugin_panel_action(&label, request()).unwrap();
        assert_eq!(forwarded["sourceLabel"], label);
        assert_eq!(forwarded["id"], "request-1");
        assert_eq!(forwarded["request"]["panelId"], "panel.b.chat");
        // Even a forged extra field is refused by the IPC argument schema.
        assert!(
            serde_json::from_value::<PluginPanelActionForwardRequest>(serde_json::json!({
                "id": "forged", "request": {}, "sourceLabel": "plugin-panel-other"
            }))
            .is_err()
        );
    }

    #[test]
    fn plugin_panel_event_forward_cannot_spoof_authenticated_actions() {
        use super::validate_plugin_panel_event;
        let label = plugin_panel_window_label("v1x61x62");
        let payload = serde_json::json!({"pluginId": "a", "panelId": "b"});
        for event in [
            "chemdraft://plugin-panel-action",
            "chemdraft://plugin-panel-action-result",
            "menu-command",
        ] {
            assert!(validate_plugin_panel_event(&label, event, &payload).is_err());
        }
        for event in [
            "chemdraft://plugin-panel-request",
            "chemdraft://plugin-panel-rerun",
            "chemdraft://plugin-panel-closed",
            "chemdraft://analysis-window-action",
        ] {
            assert!(validate_plugin_panel_event(&label, event, &payload).is_ok());
            assert!(validate_plugin_panel_event("main", event, &payload).is_err());
        }
        for event in [
            "chemdraft://plugin-panel-request",
            "chemdraft://plugin-panel-rerun",
            "chemdraft://plugin-panel-closed",
        ] {
            assert!(validate_plugin_panel_event(
                &label,
                event,
                &serde_json::json!({
                    "pluginId": "other", "panelId": "b"
                })
            )
            .is_err());
        }
    }

    #[test]
    fn panel_shortcut_length_caps_allow_real_catalog_ids_and_long_keyboard_names() {
        use super::PluginPanelShortcut;
        let command = format!("plugin.synthetic.{}", "a".repeat(380));
        let payload = serde_json::json!({"commandId": command, "key": "AudioVolumeDown"});
        let parsed = PluginPanelShortcut::parse(&payload).unwrap();
        assert_eq!(parsed.command_id, command);
        assert_eq!(parsed.key, "AudioVolumeDown");
        for bad in [
            serde_json::json!({"commandId": "x".repeat(4097)}),
            serde_json::json!({"commandId": "edit.undo", "key": "x".repeat(257)}),
        ] {
            assert!(PluginPanelShortcut::parse(&bad).is_err());
        }
    }

    #[test]
    fn panel_shortcut_bridge_is_typed_caller_bound_and_cannot_close_documents() {
        use super::validate_plugin_panel_event;
        let label = plugin_panel_window_label("panel.test");
        let event = "chemdraft://plugin-panel-shortcut";
        let undo = serde_json::json!({"commandId": "edit.undo"});
        assert!(validate_plugin_panel_event(&label, event, &undo).is_ok());
        assert!(validate_plugin_panel_event("main", event, &undo).is_err());
        for payload in [
            serde_json::json!({}),
            serde_json::json!({"commandId": ""}),
            serde_json::json!({"commandId": " edit.undo"}),
            serde_json::json!({"commandId": "document.closeTab"}),
            serde_json::json!({"commandId": "document.closeTab.other"}),
            serde_json::json!({"commandId": "document.closeTab:forceDocumentHistory"}),
            serde_json::json!({"commandId": "edit.undo", "sourceLabel": "main"}),
        ] {
            assert!(validate_plugin_panel_event(&label, event, &payload).is_err());
        }
        // The window commands act natively on the whole document window, on every platform's
        // bridge, so a panel can no more minimize, maximize or close it than close its tab.
        for command in [
            "window.close",
            "window.minimize",
            "window.toggleMaximize",
            "window.close.fileMenu",
            "window.close:forceDocumentHistory",
            "window.minimize:forceDocumentHistory",
            "window.toggleMaximize.other",
        ] {
            let payload = serde_json::json!({"commandId": command});
            assert!(
                validate_plugin_panel_event(&label, event, &payload).is_err(),
                "{command}"
            );
            assert!(
                super::PluginPanelShortcut::parse(&payload).is_err(),
                "{command}"
            );
        }
        for allowed in [
            "window.minimizeAll",
            "document.closeTabs",
            "view.window.close",
        ] {
            let payload = serde_json::json!({"commandId": allowed});
            assert!(
                validate_plugin_panel_event(&label, event, &payload).is_ok(),
                "{allowed}"
            );
        }
        // window-action is a plain event: only the trusted app windows may emit at all. Plugin
        // panels hold no emit permission, so their only route to it was the shortcut bridge.
        let panel_capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/plugin-panel.json")).unwrap();
        for permission in panel_capability["permissions"].as_array().unwrap() {
            // An entry is an identifier string or an object carrying one.
            let permission = permission
                .as_str()
                .or_else(|| permission["identifier"].as_str())
                .unwrap_or_default();
            assert!(
                !matches!(
                    permission,
                    "core:default"
                        | "core:event:default"
                        | "core:event:allow-emit"
                        | "core:event:allow-emit-to"
                ),
                "{permission}"
            );
        }
        let request = "chemdraft://toolset-command-specs-request";
        assert!(validate_plugin_panel_event(&label, request, &serde_json::json!({})).is_ok());
        assert!(validate_plugin_panel_event(&label, request, &undo).is_err());
    }

    #[test]
    fn panel_shortcuts_preserve_secondary_window_document_routing() {
        use super::PluginPanelShortcut;
        for command in ["edit.undo", "edit.redo", "edit.selectAll"] {
            let shortcut =
                PluginPanelShortcut::parse(&serde_json::json!({"commandId": command})).unwrap();
            let forwarded = shortcut.document_command_id();
            assert_eq!(forwarded, format!("{command}:forceDocumentHistory"));
            let already_forwarded =
                PluginPanelShortcut::parse(&serde_json::json!({"commandId": forwarded})).unwrap();
            assert_eq!(already_forwarded.document_command_id(), forwarded);
        }
        for command in ["tool.bond", "clipboard.copy", "plugin.example.run"] {
            let shortcut =
                PluginPanelShortcut::parse(&serde_json::json!({"commandId": command})).unwrap();
            assert_eq!(shortcut.document_command_id(), command);
        }
    }

    #[test]
    fn plugin_panel_analysis_actions_overwrite_forged_sources() {
        use super::authenticated_plugin_panel_event;
        let label = plugin_panel_window_label("v1x61x62");
        let event = "chemdraft://analysis-window-action";
        for kind in [
            "close",
            "copyMolecularInspector",
            "changeMolecularInterpretation",
            "acceptPluginProposal",
            "rejectPluginProposal",
            "copySpectrum",
            "saveBinaryFile",
            "saveTextFile",
        ] {
            for source in [
                serde_json::Value::Null,
                serde_json::json!("plugin-panel-other"),
            ] {
                let payload = serde_json::json!({"kind": kind, "sourceLabel": source});
                let forwarded = authenticated_plugin_panel_event(&label, event, payload).unwrap();
                assert_eq!(forwarded["sourceLabel"], label);
                assert_eq!(forwarded["kind"], kind);
            }
            let forwarded =
                authenticated_plugin_panel_event(&label, event, serde_json::json!({"kind": kind}))
                    .unwrap();
            assert_eq!(forwarded["sourceLabel"], label);
        }
        for payload in [
            serde_json::Value::Null,
            serde_json::json!([]),
            serde_json::json!(1),
        ] {
            assert!(authenticated_plugin_panel_event(&label, event, payload).is_err());
        }
    }

    #[test]
    fn plugin_panel_publications_are_private_and_document_owned() {
        use super::{plugin_panel_publication_script, PluginPanelPublication};
        let state = std::sync::Mutex::new(super::utility_suspension::UtilitySuspension::default());
        let mut publication = PluginPanelPublication {
            target_label: plugin_panel_window_label("v1x61x62"),
            event: "chemdraft://analysis-window-snapshot".into(),
            payload: serde_json::json!({"text": "\"}); alert('untrusted'); //"}),
        };
        for source in ["plugin-panel-other", "preferences", "toolset-core-main"] {
            assert!(plugin_panel_publication_script(source, &publication, &state).is_err());
        }
        let script = plugin_panel_publication_script("main", &publication, &state).unwrap();
        assert!(script.starts_with("window.dispatchEvent(new CustomEvent("));
        assert!(script.contains("JSON.parse("));
        assert!(!script.contains("__TAURI_EVENT_PLUGIN_INTERNALS__"));
        for event in [
            "chemdraft://plugin-panel-report",
            "chemdraft://plugin-panel-report-cleared",
            "chemdraft://plugin-panel-staleness",
            "chemdraft://analysis-window-snapshot",
            "chemdraft://analysis-window-action-result",
            "chemdraft://plugin-panel-action-result",
        ] {
            publication.event = event.into();
            assert!(plugin_panel_publication_script("main", &publication, &state).is_ok());
        }
        publication.event = "chemdraft://analysis-window-action".into();
        assert!(plugin_panel_publication_script("main", &publication, &state).is_err());
        publication.event = "chemdraft://analysis-window-snapshot".into();
        publication.target_label = "main".into();
        assert!(plugin_panel_publication_script("main", &publication, &state).is_err());
    }

    #[test]
    fn plugin_panel_private_tombstones_cancel_suspended_restores() {
        use super::{
            dispatch_plugin_panel_open, plugin_panel_publication_script,
            resume_deferred_plugin_panels, PluginPanelPublication,
        };
        let state = std::sync::Mutex::new(super::utility_suspension::UtilitySuspension::default());
        let label = plugin_panel_window_label("v1x61x62");
        state.lock().unwrap().begin([], None);
        let request = serde_json::from_value(serde_json::json!({
            "panelId": "v1x61x62", "title": "Result"
        }))
        .unwrap();
        dispatch_plugin_panel_open(&state, request, false, |_| panic!("suspended")).unwrap();
        let publication = PluginPanelPublication {
            target_label: label,
            event: super::PLUGIN_PANEL_REPORT_CLEARED_EVENT.into(),
            payload: serde_json::json!({"pluginId": "a", "panelId": "b", "revision": 2}),
        };
        plugin_panel_publication_script("main", &publication, &state).unwrap();
        state.lock().unwrap().release(false);
        resume_deferred_plugin_panels(&state, || false, |_| panic!("removed panel restored"))
            .unwrap();
    }

    #[test]
    fn suspended_panel_opens_skip_builder_and_duplicates_build_once_after_last_resume() {
        use super::{dispatch_plugin_panel_open, resume_deferred_plugin_panels};
        let state = std::sync::Mutex::new(super::utility_suspension::UtilitySuspension::default());
        state.lock().unwrap().begin([], None);
        state.lock().unwrap().begin([], None);
        let request: OpenPluginPanelRequest = serde_json::from_value(serde_json::json!({
            "panelId": "panel.test", "title": "Analyze", "focus": true
        }))
        .unwrap();
        for _ in 0..2 {
            dispatch_plugin_panel_open(&state, request.clone(), false, |_| {
                panic!("must not build or parent while suspended")
            })
            .unwrap();
        }
        assert!(state.lock().unwrap().release(false).is_none());
        resume_deferred_plugin_panels(&state, || false, |_| panic!("nested prompt still open"))
            .unwrap();
        let labels = state.lock().unwrap().release(false).unwrap();
        assert_eq!(labels, vec![plugin_panel_window_label("panel.test")]);
        state.lock().unwrap().start_restore();
        resume_deferred_plugin_panels(
            &state,
            || false,
            |_| panic!("restore transaction still running"),
        )
        .unwrap();
        state.lock().unwrap().finish_restore();
        let mut builds = 0;
        resume_deferred_plugin_panels(
            &state,
            || false,
            |request| {
                assert!(!request._focus, "resume must not activate the panel");
                assert_eq!(request.panel_id, "panel.test");
                builds += 1;
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(builds, 1);
        assert!(!state.lock().unwrap().active());
        resume_deferred_plugin_panels(&state, || false, |_| panic!("already built")).unwrap();
    }

    #[test]
    fn quit_drops_new_and_previously_deferred_panel_requests() {
        use super::{dispatch_plugin_panel_open, resume_deferred_plugin_panels};
        let state = std::sync::Mutex::new(super::utility_suspension::UtilitySuspension::default());
        state.lock().unwrap().begin([], None);
        let request: OpenPluginPanelRequest = serde_json::from_value(serde_json::json!({
            "panelId": "panel.test", "title": "Analyze"
        }))
        .unwrap();
        assert!(
            dispatch_plugin_panel_open(&state, request.clone(), true, |_| panic!("quitting"))
                .is_err()
        );
        state.lock().unwrap().release(false);
        resume_deferred_plugin_panels(&state, || false, |_| panic!("quit request was queued"))
            .unwrap();
        state.lock().unwrap().begin([], None);
        dispatch_plugin_panel_open(&state, request, false, |_| panic!("suspended")).unwrap();
        state.lock().unwrap().release(false);
        resume_deferred_plugin_panels(&state, || true, |_| panic!("quitting")).unwrap();
        assert!(!state.lock().unwrap().active());
        resume_deferred_plugin_panels(&state, || false, |_| panic!("quit discarded request"))
            .unwrap();
    }

    #[test]
    fn legacy_open_focus_hints_are_accepted_without_granting_input_focus() {
        let automatic: OpenPluginPanelRequest =
            serde_json::from_str(r#"{"panelId":"v1x61x62","title":"Proposals"}"#).unwrap();
        assert!(!automatic._focus);
        let explicit: OpenPluginPanelRequest =
            serde_json::from_str(r#"{"panelId":"v1x61x62","title":"Proposals","focus":true}"#)
                .unwrap();
        assert!(explicit._focus);
    }

    #[test]
    fn native_close_interception_covers_every_panel_window_and_nothing_else() {
        assert!(is_plugin_panel_window_label(&plugin_panel_window_label(
            "v1x6f7267x70616e656c"
        )));
        assert!(is_plugin_panel_window_label(&plugin_panel_window_label(
            "panel.a.b"
        )));
        for other in [
            "main",
            "toolset-core-main",
            "plugin-panel-",
            "palette-popover",
            "plugin-panels",
        ] {
            assert!(!is_plugin_panel_window_label(other), "{other}");
        }
    }

    #[test]
    fn input_focus_command_accepts_only_its_injected_panel_or_palette_caller() {
        use super::validate_plugin_panel_focus_caller;
        assert!(validate_plugin_panel_focus_caller(&plugin_panel_window_label("panel.a")).is_ok());
        for label in [
            "toolset-core-main",
            "toolset-core-drawnStructureSettings",
            "toolset-popover-core-art",
        ] {
            assert!(validate_plugin_panel_focus_caller(label).is_ok(), "{label}");
        }
        for label in [
            "",
            "main",
            "dialog-main-export-1",
            "preferences",
            "plugin-panel-",
            "toolset-",
            "toolset-tooltip",
            "toolset-popover",
            "toolset-popover-",
        ] {
            assert!(
                validate_plugin_panel_focus_caller(label).is_err(),
                "{label}"
            );
        }
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/plugin-panel.json")).unwrap();
        let permissions = capability["permissions"].as_array().unwrap();
        assert!(permissions
            .iter()
            .any(|permission| permission == "allow-set-plugin-panel-input-focus"));
        assert!(!permissions
            .iter()
            .any(|permission| permission == "core:window:allow-set-focus"
                || permission == "core:webview:allow-set-webview-focus"));
    }

    #[test]
    fn distinct_panel_ids_never_share_a_window_label() {
        let ids = [
            "panel.a-b.c",
            "panel.a.b-c",
            "panel-a.b.c",
            "panel.a.b.c",
            "panel-a-b-c",
            "panel_a.b",
        ];
        let labels: std::collections::HashSet<_> =
            ids.iter().map(|id| plugin_panel_window_label(id)).collect();
        assert_eq!(labels.len(), ids.len());
    }

    #[test]
    fn labels_use_only_characters_tauri_accepts() {
        let label = plugin_panel_window_label("org.chemdraft.nmr_v2-panel");
        assert!(label
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '/' | ':' | '_')));
        assert!(is_valid_plugin_storage_id("org.chemdraft.nmr_v2-panel"));
    }

    #[test]
    fn analysis_windows_open_beside_the_main_window_when_the_screen_has_room() {
        let monitor = ScreenRect::new(0.0, 0.0, 2560.0, 1440.0);
        let main = ScreenRect::new(401.0, 134.0, 1280.0, 820.0);
        assert_eq!(
            choose_analysis_window_position(main, monitor, 420.0, 420.0, &[]),
            (1697.0, 182.0)
        );
    }

    #[test]
    fn analysis_windows_inside_the_main_window_avoid_the_floating_palettes() {
        // The live-test layout: a 1728-wide screen leaves no room beside the main window, and the
        // Main and Art palettes sit over its top-left, where the old fallback opened the window.
        let monitor = ScreenRect::new(0.0, 0.0, 1728.0, 1117.0);
        let main = ScreenRect::new(401.0, 134.0, 1280.0, 820.0);
        let palettes = [
            ScreenRect::new(88.0, 176.0, 420.0, 64.0),
            ScreenRect::new(608.0, 262.0, 360.0, 240.0),
        ];
        let (x, y) = choose_analysis_window_position(main, monitor, 420.0, 420.0, &palettes);
        let frame = ScreenRect::new(x, y, 420.0, 420.0);
        assert!(palettes
            .iter()
            .all(|palette| frame.overlap_area(palette) == 0.0));
        assert_eq!((x, y), (1245.0, 182.0));
    }

    #[test]
    fn analysis_windows_take_the_least_covered_corner_when_none_is_clear() {
        let monitor = ScreenRect::new(0.0, 0.0, 1440.0, 900.0);
        let main = ScreenRect::new(0.0, 25.0, 1440.0, 875.0);
        // A wide palette strip over the whole top of the window; only the bottom corners are clear.
        let palettes = [ScreenRect::new(0.0, 60.0, 1440.0, 120.0)];
        let (x, y) = choose_analysis_window_position(main, monitor, 420.0, 420.0, &palettes);
        assert_eq!((x, y), (1004.0, 464.0));
    }

    #[test]
    fn analysis_windows_are_clamped_onto_the_work_area() {
        // Work area of a 1728x1117 display with a 25pt menu bar and no Dock.
        let area = ScreenRect::new(0.0, 25.0, 1728.0, 1092.0);
        // Beside a main window low on the screen: pulled up so the whole window fits.
        let low_main = ScreenRect::new(0.0, 700.0, 1200.0, 400.0);
        assert_eq!(
            choose_analysis_window_position(low_main, area, 380.0, 520.0, &[]),
            (1216.0, 597.0)
        );
        // Taller than the work area: pinned below the menu bar so the title strip stays reachable.
        let main = ScreenRect::new(0.0, 0.0, 1200.0, 800.0);
        assert_eq!(
            choose_analysis_window_position(main, area, 380.0, 2000.0, &[]),
            (1216.0, 25.0)
        );
    }

    #[test]
    fn close_window_closes_reports_and_hosted_dialogs_through_tauri() {
        use super::{close_window_route, CloseWindowRoute};
        assert_eq!(
            close_window_route(Some(&plugin_panel_window_label("v1x6f7267x70616e656c"))),
            CloseWindowRoute::TauriClose
        );
        assert_eq!(
            close_window_route(Some("preferences")),
            CloseWindowRoute::TauriClose
        );
        for other in [
            Some("main"),
            Some("spin3d-debugger"),
            Some("toolset-core-main"),
            Some("plugin-panel-"),
            None,
        ] {
            assert_eq!(
                close_window_route(other),
                CloseWindowRoute::PerformClose,
                "{other:?}"
            );
        }
    }

    #[test]
    fn hex_window_ids_from_the_app_pass_through_unchanged() {
        // panelBridge.ts hides a window by rebuilding this exact label.
        assert_eq!(
            plugin_panel_window_label("v1x6f7267x70616e656c"),
            "plugin-panel-v1x6f7267x70616e656c"
        );
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct PluginPanelPublication {
    target_label: String,
    event: String,
    payload: serde_json::Value,
}

fn plugin_panel_publication_script(
    source: &str,
    publication: &PluginPanelPublication,
    suspension: &Mutex<utility_suspension::UtilitySuspension>,
) -> Result<String, String> {
    if source != MAIN_WINDOW_LABEL || !is_plugin_panel_window_label(&publication.target_label) {
        return Err("Only the document window may publish to a panel.".into());
    }
    match publication.event.as_str() {
        "chemdraft://plugin-panel-report"
        | "chemdraft://plugin-panel-report-cleared"
        | "chemdraft://plugin-panel-staleness"
        | "chemdraft://analysis-window-snapshot"
        | "chemdraft://analysis-window-action-result"
        | "chemdraft://plugin-panel-action-result" => {}
        _ => return Err("This event cannot be published to a panel.".into()),
    }
    let event = serde_json::to_string(&publication.event).map_err(|error| error.to_string())?;
    let payload = serde_json::to_string(&publication.payload).map_err(|error| error.to_string())?;
    if publication.event == PLUGIN_PANEL_REPORT_CLEARED_EVENT {
        cancel_plugin_panel_restore(suspension, &payload);
    }
    let payload = serde_json::to_string(&payload).map_err(|error| error.to_string())?;
    Ok(format!(
        "window.dispatchEvent(new CustomEvent({event}, {{ detail: JSON.parse({payload}) }}));"
    ))
}

/// Host-owned analysis windows share their existing document-window grant for private publications.
/// Publication mode delivers content without opening or revealing a window.
#[tauri::command]
async fn open_plugin_panel_window(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: Option<OpenPluginPanelRequest>,
    publication: Option<PluginPanelPublication>,
) -> Result<(), String> {
    if let Some(publication) = publication {
        if request.is_some() {
            return Err("Cannot open and publish a panel in the same request.".into());
        }
        let script =
            plugin_panel_publication_script(window.label(), &publication, &UTILITY_SUSPENSION)?;
        // Tauri's emit_to also reaches Any listeners in other webviews. Evaluate only in the
        // recipient so proposal snapshots and replies never enter that shared event bus.
        if let Some(target) = app.get_webview_window(&publication.target_label) {
            target.eval(script).map_err(|error| error.to_string())?;
        }
        return Ok(());
    }
    let request = request.ok_or("Missing plugin panel request.")?;
    if !is_valid_plugin_storage_id(&request.panel_id) {
        return Err(format!("Invalid plugin panel id \"{}\".", request.panel_id));
    }

    let _creation = lock_window_creation()?;
    dispatch_plugin_panel_open(
        &UTILITY_SUSPENSION,
        request,
        quit_in_progress(),
        |request| build_or_show_plugin_panel(&app, request, false),
    )
}

/// Even hidden macOS children are ordered onscreen by parent attachment. Keep the injectable
/// builder behind this gate, and release the state lock before any native operations.
fn dispatch_plugin_panel_open(
    suspension: &Mutex<utility_suspension::UtilitySuspension>,
    request: OpenPluginPanelRequest,
    quitting: bool,
    builder: impl FnOnce(OpenPluginPanelRequest) -> Result<(), String>,
) -> Result<(), String> {
    if quitting {
        return Err(QUITTING_WINDOW_REFUSAL.to_string());
    }
    {
        let mut state = suspension.lock().unwrap_or_else(|p| p.into_inner());
        if state.active() {
            state.defer_panel(plugin_panel_window_label(&request.panel_id), request);
            return Ok(());
        }
    }
    builder(request)
}

/// Worker-thread-only, with WINDOW_CREATION held. Prompt release and unminimize both come here
/// after restoring existing windows on the main thread. Resume never steals keyboard focus.
fn restore_deferred_plugin_panels<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    if quit_in_progress() {
        UTILITY_SUSPENSION
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .release(true);
        return Ok(());
    }
    if app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .is_none_or(|main| main.is_minimized().unwrap_or(true))
    {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    {
        let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return Ok(());
        };
        if !run_on_main_thread_blocking(&main, foreground_belongs_to_app)? {
            return Ok(());
        }
    }
    resume_deferred_plugin_panels(&UTILITY_SUSPENSION, quit_in_progress, |request| {
        build_or_show_plugin_panel(app, request, true)
    })
}

fn resume_deferred_plugin_panels(
    suspension: &Mutex<utility_suspension::UtilitySuspension>,
    quitting: impl Fn() -> bool,
    mut builder: impl FnMut(OpenPluginPanelRequest) -> Result<(), String>,
) -> Result<(), String> {
    if quitting() {
        suspension
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .release(true);
        return Ok(());
    }
    let Some(requests) = suspension
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .take_deferred_panels()
    else {
        return Ok(());
    };
    let mut result = Ok(());
    for (label, mut request) in requests {
        if quitting() {
            suspension
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .release(true);
            return Ok(());
        }
        if !suspension
            .lock()
            .unwrap_or_else(|p| p.into_inner())
            .needs_restore(&label)
        {
            continue;
        }
        request._focus = false;
        if let Err(error) = builder(request.clone()) {
            let mut state = suspension.lock().unwrap_or_else(|p| p.into_inner());
            // A removal during the native build must not be undone by its error/retry path.
            if state.needs_restore(&label) {
                state.defer_panel(label, request);
            }
            result = Err(error);
        } else {
            suspension
                .lock()
                .unwrap_or_else(|p| p.into_inner())
                .restored(&label);
        }
    }
    suspension
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .finish_restore();
    result
}

/// Marks a plugin or analysis panel page, before it loads, as a macOS window whose top-left corner
/// belongs to native resizing: macOS 27 takes a press in a 12 pt square there (and a 3 pt band along
/// each edge) before the page sees it, so App.css moves the panel's close dot clear of the corner
/// (`:root[data-resize-corner-inset="macos"]`). Windows and Linux pages stay unmarked and unchanged.
const PLUGIN_PANEL_MACOS_PAGE_SCRIPT: &str =
    "document.documentElement.setAttribute(\"data-resize-corner-inset\", \"macos\");";

fn plugin_panel_page_initialization_script(macos: bool) -> Option<&'static str> {
    macos.then_some(PLUGIN_PANEL_MACOS_PAGE_SCRIPT)
}

fn build_or_show_plugin_panel<R: Runtime>(
    app: &tauri::AppHandle<R>,
    request: OpenPluginPanelRequest,
    restoring: bool,
) -> Result<(), String> {
    if quit_in_progress() {
        return Err(QUITTING_WINDOW_REFUSAL.to_string());
    }
    let label = plugin_panel_window_label(&request.panel_id);
    if let Some(window) = app.get_webview_window(&label) {
        if restoring {
            let target = window.clone();
            return run_on_main_thread_blocking(&window, move || {
                restore_utility_in_document_group(&target)
            })?;
        }
        let target = window.clone();
        return run_on_main_thread_blocking(&window, move || {
            // Read and recover the frame just before revealing the panel. A separate placement
            // task could apply old coordinates after another reveal or move.
            recover_hidden_plugin_panel_frame(&target, Some(&request))?;
            reveal_plugin_panel(&target)
        })?;
    }

    let saved = load_toolset_layout_state(app)
        .plugin_panels
        .get(&request.panel_id)
        .cloned();
    let (width, height, placement) = plugin_panel_initial_geometry(app, &request, saved);
    // `.parent` is an owner window on Windows (no taskbar entry, stays above the document), the
    // same relationship utility_window_builder gives the palettes.
    let mut builder = WebviewWindowBuilder::new(
        app,
        &label,
        WebviewUrl::App(format!("/?window=pluginPanel&panelId={}", request.panel_id).into()),
    )
    .title(format!("ChemDraft {}", request.title))
    .inner_size(width, height)
    .min_inner_size(
        panel_window_frame::MIN_WIDTH,
        panel_window_frame::MIN_HEIGHT,
    )
    .accept_first_mouse(true)
    .focusable(false)
    // Windows uses this creation trait for EVERY later show, not just the initial reveal.
    .focused(false)
    .visible(false)
    .resizable(true)
    .decorations(false)
    // Overlapping panels need a visible edge, matching the palette popover's native shadow.
    .shadow(true)
    .skip_taskbar(true);
    if let Some(script) = plugin_panel_page_initialization_script(cfg!(target_os = "macos")) {
        builder = builder.initialization_script(script);
    }
    // AppKit parent attachment can order a hidden child in before the queued placement runs.
    // Attach at reveal on macOS so a user cannot drag the panel before its initial frame is set.
    if !cfg!(target_os = "macos") && utility_window_has_document_parent(&label) {
        if let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) {
            builder = builder.parent(&main).map_err(|error| error.to_string())?;
        }
    }
    let window = builder.build().map_err(|error| error.to_string())?;
    windows_activation_log::frame_set(&label, "panel creation", "pixels", || {
        (window.outer_position().ok(), window.inner_size().ok())
    });
    disable_default_context_menus(&window);
    let target = window.clone();
    let installed = run_on_main_thread_blocking(&window, move || {
        #[cfg(target_os = "macos")]
        {
            // Finalize the one-time nonactivation style before placing the panel and adding
            // its resize overlay. Later reveals see the same style and skip the setter.
            let pointer = target.ns_window().map_err(|error| error.to_string())?;
            let native = unsafe { &*(pointer as *const NSWindow) };
            configure_analysis_window_traits(&target, native)?;
        }
        if let Some(placement) = placement.filter(|_| !target.is_visible().unwrap_or(true)) {
            let webview: &tauri::Webview<R> = target.as_ref();
            panel_full_size::apply(&webview.window(), placement, "initial panel placement")?;
        }
        panel_window::install_resize_hit_test(&target)
    })
    .and_then(|result| result);
    panel_window::finish_installation(installed, || {
        window.destroy().map_err(|error| error.to_string())
    })?;

    let target = window.clone();
    run_on_main_thread_blocking(&window, move || {
        if restoring {
            restore_utility_in_document_group(&target)
        } else {
            reveal_plugin_panel(&target)
        }
    })?
}

#[cfg(target_os = "macos")]
fn reveal_plugin_panel<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    configure_analysis_window_on_main_thread(window)
}

#[cfg(not(target_os = "macos"))]
fn reveal_plugin_panel<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    if !window.is_visible().map_err(|error| error.to_string())? {
        window.show().map_err(|error| error.to_string())?;
        window
            .set_focusable(false)
            .map_err(|error| error.to_string())?;
    }
    // A panel hidden by its close comes back at its OLD z-order slot (SW_SHOWNOACTIVATE), under a
    // palette clicked since (ledger reshown-dialog-under-main-toolbar). Every explicit open raises
    // it above the document's other floating windows, as macOS's orderFront above does, without
    // activating it. Suspension restores keep their recorded order (restore_utility_window).
    // The panel is already shown, so a failed raise is logged and the open still succeeds.
    raise_shown_window(window, RaiseMode::AboveSiblings);
    Ok(())
}

/// Main-thread-only. Recover a hidden panel immediately before either reveal path.
fn recover_hidden_plugin_panel_frame<R: Runtime>(
    target: &tauri::WebviewWindow<R>,
    request: Option<&OpenPluginPanelRequest>,
) -> Result<(), String> {
    if target.is_visible().unwrap_or(true) || target.is_minimized().unwrap_or(true) {
        return Ok(());
    }
    let app = target.app_handle();
    let webview: &tauri::Webview<R> = target.as_ref();
    let window = webview.window();
    let live = current_plugin_panel_geometry(&window);
    let placement = panel_window_frame::Frame::hidden_reopen(
        live.as_ref(),
        &plugin_panel_monitors(app),
        || {
            let (width, height) = match request {
                Some(request) => panel_window_frame::default_size(request.width, request.height),
                None => live.as_ref().map_or_else(
                    || panel_window_frame::default_size(None, None),
                    |frame| (frame.width, frame.height),
                ),
            };
            plugin_panel_default_placement(app, width, height)
        },
    );
    if let Some(placement) = placement {
        panel_full_size::apply(&window, placement, "recover hidden panel")?;
    }
    Ok(())
}

fn current_plugin_panel_geometry<R: Runtime>(
    window: &tauri::Window<R>,
) -> Option<panel_window_frame::Frame> {
    let position = window.outer_position().ok()?;
    let size = window.inner_size().ok()?;
    let monitor = panel_window_frame::Monitor::from_native(
        &monitor_query::current_monitor(window).ok().flatten()?,
    );
    panel_window_frame::Frame::from_physical(
        (position.x, position.y),
        (size.width, size.height),
        &monitor,
    )
}

fn plugin_panel_initial_geometry<R: Runtime>(
    app: &tauri::AppHandle<R>,
    request: &OpenPluginPanelRequest,
    saved: Option<panel_window_frame::Frame>,
) -> (f64, f64, Option<panel_window_frame::Placement>) {
    let (width, height) = panel_window_frame::default_size(request.width, request.height);
    let placement = match saved.as_ref() {
        Some(frame) => plugin_panel_saved_placement(app, frame),
        None => plugin_panel_first_placement(app, (width, height)),
    }
    .or_else(|| plugin_panel_default_placement(app, width, height));
    (width, height, placement)
}

fn plugin_panel_first_placement<R: Runtime>(
    app: &tauri::AppHandle<R>,
    size: (f64, f64),
) -> Option<panel_window_frame::Placement> {
    let owner = app.get_webview_window(MAIN_WINDOW_LABEL)?;
    let monitor = panel_window_frame::Monitor::from_native(
        &monitor_query::current_monitor(&owner).ok().flatten()?,
    );
    let position = owner.inner_position().ok()?;
    let owner_size = owner.inner_size().ok()?;
    panel_window_frame::Frame::first_placement(
        (position.x, position.y),
        (owner_size.width, owner_size.height),
        size,
        &monitor,
    )
}

fn plugin_panel_saved_placement<R: Runtime>(
    app: &tauri::AppHandle<R>,
    frame: &panel_window_frame::Frame,
) -> Option<panel_window_frame::Placement> {
    frame.restore(&plugin_panel_monitors(app))
}

fn plugin_panel_monitors<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> Vec<panel_window_frame::Monitor> {
    monitor_query::available_monitors(app)
        .unwrap_or_default()
        .iter()
        .map(panel_window_frame::Monitor::from_native)
        .collect()
}

fn plugin_panel_restore_geometry<R: Runtime>(
    app: &tauri::AppHandle<R>,
    saved: &panel_window_frame::Frame,
) -> Option<(panel_window_frame::Placement, panel_window_frame::Frame)> {
    let monitors = plugin_panel_monitors(app);
    if let Some(placement) = saved.restore_normal(&monitors) {
        let monitor = monitors.iter().find(|m| m.identity == saved.monitor)?;
        let frame =
            panel_window_frame::Frame::from_physical(placement.position, placement.size, monitor)?;
        return Some((placement, frame));
    }
    let (width, height) = panel_window_frame::default_size(None, None);
    let placement = plugin_panel_default_placement(app, width, height)?;
    let main = app.get_webview_window(MAIN_WINDOW_LABEL)?;
    let monitor = panel_window_frame::Monitor::from_native(
        &monitor_query::current_monitor(&main).ok().flatten()?,
    );
    let frame =
        panel_window_frame::Frame::from_physical(placement.position, placement.size, &monitor)?;
    Some((placement, frame))
}

fn plugin_panel_default_placement<R: Runtime>(
    app: &tauri::AppHandle<R>,
    width: f64,
    height: f64,
) -> Option<panel_window_frame::Placement> {
    let main = app.get_webview_window(MAIN_WINDOW_LABEL)?;
    let monitor = monitor_query::current_monitor(&main).ok().flatten()?;
    let work_area = monitor_logical_work_area(&monitor);
    let width = width.min(work_area.width);
    let height = height.min(work_area.height);
    let position = analysis_window_initial_position(app, width, height, work_area)?;
    let scale = monitor.scale_factor();
    let position = position.to_physical::<i32>(scale);
    let size = tauri::LogicalSize::new(width, height).to_physical::<u32>(scale);
    Some(panel_window_frame::Placement {
        position: (position.x, position.y),
        size: (size.width, size.height),
        scale,
    })
}

fn analysis_window_initial_position<R: Runtime>(
    app: &tauri::AppHandle<R>,
    width: f64,
    height: f64,
    work_area: ScreenRect,
) -> Option<tauri::LogicalPosition<f64>> {
    let main = app.get_webview_window(MAIN_WINDOW_LABEL)?;
    let scale = main.scale_factor().ok()?;
    let main_position = main.outer_position().ok()?.to_logical::<f64>(scale);
    let main_size = main.inner_size().ok()?.to_logical::<f64>(scale);
    // Clamp to the work area, not the full display: a window pushed under the menu bar or the Dock
    // has its title strip -- the only way to drag an undecorated window -- out of reach.
    // The floating palettes sit at a higher window level than this window, so wherever they are is
    // somewhere the new window would open underneath them, title bar and all.
    let palettes: Vec<ScreenRect> = app
        .webview_windows()
        .into_iter()
        .filter(|(label, window)| {
            label.starts_with("toolset-") && window.is_visible().unwrap_or(false)
        })
        .filter_map(|(_, window)| {
            let window_scale = window.scale_factor().ok()?;
            let position = window
                .outer_position()
                .ok()?
                .to_logical::<f64>(window_scale);
            let size = window.outer_size().ok()?.to_logical::<f64>(window_scale);
            Some(ScreenRect::new(
                position.x,
                position.y,
                size.width,
                size.height,
            ))
        })
        .collect();
    let (x, y) = choose_analysis_window_position(
        ScreenRect::new(
            main_position.x,
            main_position.y,
            main_size.width,
            main_size.height,
        ),
        work_area,
        width,
        height,
        &palettes,
    );
    Some(tauri::LogicalPosition::new(x, y))
}

/// A rectangle in screen coordinates. Comparisons use the same units for both rectangles.
#[derive(Clone, Copy, Debug, PartialEq)]
struct ScreenRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

impl ScreenRect {
    fn new(x: f64, y: f64, width: f64, height: f64) -> Self {
        Self {
            x,
            y,
            width,
            height,
        }
    }

    fn overlap_area(&self, other: &ScreenRect) -> f64 {
        let width = (self.x + self.width).min(other.x + other.width) - self.x.max(other.x);
        let height = (self.y + self.height).min(other.y + other.height) - self.y.max(other.y);
        if width <= 0.0 || height <= 0.0 {
            0.0
        } else {
            width * height
        }
    }

    /// Whether a window with a title row across its top (an analysis panel) can be grabbed by
    /// it: enough of the row's width lies on this work area, and its full height is clear of the
    /// menu bar, taskbar or Dock.
    fn contains_title_strip(&self, x: f64, y: f64, width: f64, title_height: f64) -> bool {
        let overlap = (x + width).min(self.x + self.width) - x.max(self.x);
        overlap >= width.min(48.0) && y >= self.y && y + title_height <= self.y + self.height
    }

    /// Whether a palette whose outer frame starts at (`x`, `y`) can be grabbed and closed by its
    /// grip rail: the rail's full width on its left edge, from the close control at its top down
    /// through the first grip dots ([`TOOLSET_GRIP_RAIL_REACH_HEIGHT`]), lies on this work area.
    /// Palettes have no title row, so how much of the frame's right part is on screen does not
    /// matter. `scale` converts the rail's point sizes into this rectangle's units (1 for
    /// logical points, the window's scale for physical pixels).
    fn contains_grip_rail_at_scale(&self, x: f64, y: f64, scale: f64) -> bool {
        x >= self.x
            && x + TOOLSET_GRIP_RAIL_WIDTH * scale <= self.x + self.width
            && y >= self.y
            && y + TOOLSET_GRIP_RAIL_REACH_HEIGHT * scale <= self.y + self.height
    }

    fn contains_grip_rail(&self, x: f64, y: f64) -> bool {
        self.contains_grip_rail_at_scale(x, y, 1.0)
    }

    /// The one exception to the grip-rail rule ([`WidePaletteReach`]): with
    /// [`WidePaletteReach::VisibleWidth`], a palette whose frame (`width`, this rectangle's units)
    /// is WIDER than this work area also counts as reachable while its rows are on the area
    /// vertically, as the rail rule asks ([`TOOLSET_GRIP_RAIL_REACH_HEIGHT`] from its top), and
    /// at least [`wide_palette_min_visible_width`] of its width lies on the area. A palette that
    /// fits the area, a platform with [`WidePaletteReach::RailOnly`], or less than that width on
    /// the area gives `false`, so the rail rule alone decides. `scale` is as for
    /// [`Self::contains_grip_rail_at_scale`].
    fn contains_wide_palette_at_scale(
        &self,
        x: f64,
        y: f64,
        width: f64,
        scale: f64,
        reach: WidePaletteReach,
    ) -> bool {
        if reach != WidePaletteReach::VisibleWidth
            || !(width.is_finite() && scale.is_finite() && scale > 0.0)
            || width <= self.width
        {
            return false;
        }
        let visible = (x + width).min(self.x + self.width) - x.max(self.x);
        visible >= wide_palette_min_visible_width(scale)
            && y >= self.y
            && y + TOOLSET_GRIP_RAIL_REACH_HEIGHT * scale <= self.y + self.height
    }

    /// Whether a palette with its outer (visible) frame at (`x`, `y`), `width` wide, can be grabbed
    /// on this work area: by its grip rail ([`Self::contains_grip_rail_at_scale`]) or, for a
    /// palette wider than the area, by the part of it on the area
    /// ([`Self::contains_wide_palette_at_scale`]).
    fn contains_palette_reach_at_scale(
        &self,
        x: f64,
        y: f64,
        width: f64,
        scale: f64,
        reach: WidePaletteReach,
    ) -> bool {
        self.contains_grip_rail_at_scale(x, y, scale)
            || self.contains_wide_palette_at_scale(x, y, width, scale, reach)
    }
}

/// The platform setting of the palette reach rule ([`ScreenRect::contains_palette_reach_at_scale`]):
/// whether a palette WIDER than its work area may be judged by how much of it is on that area
/// rather than by its grip rail. Passed in, so the rule has one copy and every platform's setting
/// can be tested on any host.
///
/// Why (Linux, owner decision 1.2.3, commit 8adf1484): a fixed toolbar keeps its natural width,
/// even wider than the screen, and the user drags it. At KDE 150% the Main toolbar is 1959 px wide
/// on a 1680 px work area, so its right-hand tools can be used only with its grip rail off the
/// left edge. Judged by its rail alone (commit 636e0b1a) every dialog, reopen and relaunch pulled
/// it back to x = 0. A palette can be dragged from any spot that is not a control
/// (PaletteWindow.tsx `startDragFromPaletteSurface`), so the part left on screen is enough when it
/// is at least [`wide_palette_min_visible_width`] wide.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum WidePaletteReach {
    /// The grip rail alone decides (resizable inspectors, [`toolset_monitor_choice_reach`]).
    /// Windows' own clamp never judges an inspector by the exception at all
    /// ([`clamp_toolset_frame_in_physical_space_clear_of`]), so outside tests only the other
    /// platforms build this value.
    #[cfg_attr(all(windows, not(test)), allow(dead_code))]
    RailOnly,
    /// A palette wider than its work area also counts as reachable with enough of it on the area
    /// (every platform's setting, [`Self::for_platform`]).
    VisibleWidth,
}

impl WidePaletteReach {
    /// The setting for `platform`: on for every platform. Linux since 1.2.3; macOS and Windows
    /// since the owner decision of Nov 25 (ledger wide-toolbar-jumps-back-mac-windows): a toolbar
    /// wider than its work area, dropped with its grip rail off-screen to reach its right-hand
    /// tools, stays where it was dropped after a dialog, a reopen and a relaunch, as on Linux.
    /// [`RailOnly`](Self::RailOnly) remains for resizable inspectors
    /// ([`toolset_monitor_choice_reach`]) and for tests.
    fn for_platform(platform: ContentFitPlatform) -> Self {
        match platform {
            ContentFitPlatform::Linux | ContentFitPlatform::MacOs | ContentFitPlatform::Windows => {
                Self::VisibleWidth
            }
        }
    }

    /// The setting for the platform this build runs on.
    fn current() -> Self {
        Self::for_platform(ContentFitPlatform::current())
    }
}

/// M, in CSS px at the content's own drawing size: how much of a palette wider than its work area
/// must be on that area ([`ScreenRect::contains_wide_palette_at_scale`]). Whichever part of the
/// toolbar is showing, at any end position, a stretch this wide holds a real drag spot: a place
/// where a press reaches PaletteWindow.tsx `startDragFromPaletteSurface` (no button, select,
/// input, textarea, `[data-palette-control]`, scroll owner or disabled control under it), at
/// least 3 px wide.
///
/// Derivation (Main toolbar: 61 items, one `core.main.items` group on a fixed two-row grid; App.css
/// and ToolPalette.tsx):
/// - Cells are `--cd-control-height` = 24 px buttons, `--cd-space-2` = 4 px apart in both
///   directions; the toolbar's padding is 4 px on every side (`.palette-window-shell
///   .tool-palette.floating.horizontal`), so it is 4 + 24 + 4 + 24 + 4 = 60 px tall (90 px at
///   KDE 150%). A press in the padding, a column gap or the row gap lands on the `.tool-palette`
///   aside or the `.tool-group` grid: neither is a control nor a scroll owner (`overflow:
///   visible`, hidden scrollbars), so it drags. The top padding runs the whole width above the
///   tools, so strictly the longest stretch with no drag spot is 0.
/// - Not counting on the 4 px padding or row-gap strips (thin targets, and a hanging-off-the-bottom
///   toolbar is only judged on its top 22 px), the drag spots left are the 4 px column gaps, which
///   run the grid's full height. A gap is missing only inside a multi-cell control: Document Zoom
///   is one `[data-palette-control]` element 4 cells wide (4 x 24 + 3 x 4 = 108 px, one row,
///   gaps included), and a select's `label` spans at most 4 cells (the font selects, 108 px).
///   Separators and spacers are drag spots themselves. The style widget (11 x 2 cells) is not a
///   control: its cells, swatch, alignment and toggle groups sit 4 px apart (flex gaps that drag),
///   and so do its two rows. So the longest stretch is 108 px.
/// - A window of width M is sure to hold 3 px of a gap beside a 108 px stretch when
///   M >= 3 + 108 + 3 = 114 px; 128 px leaves a margin.
///
/// Scale: the frame is judged in physical pixels or logical points, and the content can be drawn
/// larger than the window's scale (KDE 150% under XWayland: GTK scale 1, the content drawn at 1.5
/// physical px per CSS px; a larger Text size zooms it further). [`wide_palette_min_visible_width`]
/// therefore uses [`WIDE_PALETTE_DRAW_HEADROOM`] times the window's scale.
const WIDE_PALETTE_MIN_VISIBLE_CSS_WIDTH: f64 = 128.0;

/// How much larger than the window's own scale a palette's content may be drawn while
/// [`WIDE_PALETTE_MIN_VISIBLE_CSS_WIDTH`] still holds: twice. GTK's scale is a whole number and KDE
/// draws at most one step above it (150% and 175% at GTK scale 1, 250% at 2), so 2x covers every
/// fractional scale, and Text size 125% on top at 150% (1.875x). 128 x 2 = 256 also covers the
/// strict 114 px need at up to 2.2x.
///
/// macOS and Windows (wide-toolbar-jumps-back-mac-windows): there the window's scale IS the
/// display's, fractional ones included (Windows 125%, 150%, 175%; macOS 1x and 2x Retina, whose
/// "scaled" modes change the points, not the scale), so the content is drawn above the window's
/// scale only by the Text size setting. macOS judges the frame in points (`scale` 1, M = 256 pt =
/// 256 CSS px at Text size 100%); Windows in physical pixels at the window's scale (256 x 1.5 =
/// 384 px at 150%, still 256 CSS px). Either holds the 114 CSS px need with Text size up to 200%
/// (headroom 2), and up to 220% strictly.
const WIDE_PALETTE_DRAW_HEADROOM: f64 = 2.0;

/// [`WIDE_PALETTE_MIN_VISIBLE_CSS_WIDTH`] in a work area's units, where `scale` converts points
/// to those units as for the grip rail (1 for logical points, the window's scale for physical
/// pixels): 256 px on Linux at GTK scale 1 (100%, 150%, 175%), 512 px at GTK scale 2; 256 pt on
/// macOS; 256 x the display scale in physical pixels on Windows (320 px at 125%, 512 px at 200%).
fn wide_palette_min_visible_width(scale: f64) -> f64 {
    WIDE_PALETTE_MIN_VISIBLE_CSS_WIDTH * WIDE_PALETTE_DRAW_HEADROOM * scale
}

/// Where a new analysis window opens: beside the main window when the screen has room, otherwise
/// inside the main window's frame — in whichever corner the floating palettes cover least, so the
/// window (and the title strip it is dragged by) does not open underneath them. Every candidate is
/// clamped to `monitor` (the work area); among equally clear candidates the earlier one wins.
fn choose_analysis_window_position(
    main: ScreenRect,
    monitor: ScreenRect,
    width: f64,
    height: f64,
    palettes: &[ScreenRect],
) -> (f64, f64) {
    let gap = 16.0;
    // Below the main window's own title bar.
    let top_inset = 48.0;
    let monitor_right = monitor.x + monitor.width;
    let monitor_bottom = monitor.y + monitor.height;
    let max_x = (monitor_right - width).max(monitor.x);
    let max_y = (monitor_bottom - height).max(monitor.y);
    let clamp = |x: f64, y: f64| (x.clamp(monitor.x, max_x), y.clamp(monitor.y, max_y));

    let top = main.y + top_inset;
    let bottom = main.y + main.height - height - gap;
    let right_of_main = main.x + main.width + gap;
    let left_of_main = main.x - width - gap;
    let mut candidates = Vec::new();
    if right_of_main + width <= monitor_right {
        candidates.push((right_of_main, top));
    }
    if left_of_main >= monitor.x {
        candidates.push((left_of_main, top));
    }
    let inner_right = main.x + main.width - width - gap;
    let inner_left = main.x + gap;
    candidates.extend([
        (inner_right, top),
        (inner_right, bottom),
        (inner_left, bottom),
        (inner_left, top),
    ]);

    let covered = |(x, y): (f64, f64)| {
        let frame = ScreenRect::new(x, y, width, height);
        palettes
            .iter()
            .map(|palette| frame.overlap_area(palette))
            .sum::<f64>()
    };
    let mut best = clamp(candidates[0].0, candidates[0].1);
    let mut best_covered = covered(best);
    for &(x, y) in &candidates[1..] {
        if best_covered == 0.0 {
            break;
        }
        let candidate = clamp(x, y);
        let candidate_covered = covered(candidate);
        if candidate_covered < best_covered {
            best = candidate;
            best_covered = candidate_covered;
        }
    }
    best
}

/// Order the panel front without making it key. Called on the UI thread.
#[cfg(target_os = "macos")]
fn configure_analysis_window_on_main_thread<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Result<(), String> {
    let ns_window_ptr = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
    let Some(ns_window) = (unsafe { ns_window_ptr.as_ref() }) else {
        return Err("Could not access native ChemDraft analysis window.".to_string());
    };
    configure_analysis_window_traits(window, ns_window)?;
    // Explicit panel opens keep their existing reveal behavior; suspension restores use only
    // orderWindow:relativeTo: in restore_utility_window instead of this app-wide orderFront.
    ns_window.orderFront(None);
    attach_to_main_window(window.app_handle(), window.label(), ns_window);
    Ok(())
}

#[cfg(target_os = "macos")]
fn configure_analysis_window_traits<R: Runtime>(
    _window: &tauri::WebviewWindow<R>,
    ns_window: &NSWindow,
) -> Result<(), String> {
    // Normal level + a native parent keeps this movable/resizable, non-activating panel with its
    // document. Only native pointer activation enables keyboard focus.
    ns_window.setLevel(NSNormalWindowLevel);
    ns_window.setHidesOnDeactivate(false);
    ns_window.setCanHide(true);
    ns_window.setIgnoresMouseEvents(false);
    // Resizable is already set by the builder. Even an unchanged style setter can rebuild
    // the content hierarchy, so configure only the missing nonactivation bit, once.
    panel_window::configure_macos_style(ns_window.styleMask(), |style| {
        let responder = ns_window.firstResponder();
        ns_window.setStyleMask(style);
        // AppKit can reset keyboard routing during a style change. Keep Wry's responder,
        // without taking key status or asking tao to focus its original, detached NSView.
        if let Some(responder) = responder {
            let current = ns_window
                .firstResponder()
                .is_some_and(|current| std::ptr::eq(&*current, &*responder));
            if !current {
                ns_window.makeFirstResponder(Some(&responder));
            }
        }
    });
    ns_window.setAcceptsMouseMovedEvents(true);
    Ok(())
}

/// Makes `child` a child window of the main document window again, if it is not one already.
///
/// AppKit drops the relationship whenever the child is ordered out. Attach on each reveal so the
/// panel stays above the document on the next canvas click. Call it only once `child` is on screen:
/// `addChildWindow:` orders a hidden child in. Leave a hidden main window alone so the child can
/// stay visible independently until the document returns.
#[cfg(target_os = "macos")]
fn attach_to_main_window<R: Runtime>(app: &tauri::AppHandle<R>, label: &str, child: &NSWindow) {
    if !should_attach_as_document_child(label) {
        return;
    }
    let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    let Ok(main_ptr) = main.ns_window() else {
        return;
    };
    let Some(main) = (unsafe { (main_ptr as *mut NSWindow).as_ref() }) else {
        return;
    };
    if std::ptr::eq(main, child) || !main.isVisible() || !child.isVisible() {
        return;
    }
    if child
        .parentWindow()
        .is_some_and(|parent| std::ptr::eq(&*parent, main))
    {
        return;
    }
    unsafe { main.addChildWindow_ordered(child, objc2_app_kit::NSWindowOrderingMode::Above) };
}

/// `attach_to_main_window` for a Tauri window, for callers outside this file.
#[cfg(target_os = "macos")]
pub(crate) fn attach_webview_window_to_main<R: Runtime>(window: &tauri::WebviewWindow<R>) {
    let Ok(pointer) = window.ns_window() else {
        return;
    };
    if let Some(ns_window) = unsafe { (pointer as *mut NSWindow).as_ref() } {
        attach_to_main_window(window.app_handle(), window.label(), ns_window);
    }
}

/// Main-thread-only. Panels already on screen can be attached without changing the key window.
#[cfg(target_os = "macos")]
fn reattach_visible_plugin_panels<R: Runtime>(app: &tauri::AppHandle<R>) {
    for (label, panel) in app.webview_windows() {
        if is_plugin_panel_window_label(&label) {
            attach_webview_window_to_main(&panel);
        }
    }
}

/// Whether the document should get keyboard focus back once a hidden app is active again.
///
/// On unhide AppKit picks a key window itself, and with a report window parented above the
/// document it picks the report — so typing after Cmd+H and back went to the report, not the
/// canvas. The decision is platform-neutral so it is tested everywhere; only the hide/activate
/// notifications that drive it are AppKit's (`observe_hide_for_document_key_restore`).
#[cfg(any(target_os = "macos", test))]
#[derive(Debug, Default)]
struct DocumentKeyAfterUnhide {
    /// `Some` between a hide and the next activation: whether the document was key when hidden.
    document_was_key_at_hide: Option<bool>,
}

#[cfg(any(target_os = "macos", test))]
impl DocumentKeyAfterUnhide {
    fn will_hide(&mut self, document_was_key: bool) {
        self.document_was_key_at_hide = Some(document_was_key);
    }

    /// Called once the app is active again. Consumes the pending hide either way, so an ordinary
    /// activation later (Cmd+Tab with no hide) never steals focus from a report the user clicked.
    fn take_restore(&mut self, document_visible: bool, document_is_key: bool) -> bool {
        self.document_was_key_at_hide.take() == Some(true) && document_visible && !document_is_key
    }

    fn preferences_raised(&mut self) {
        self.document_was_key_at_hide = None;
    }
}

#[cfg(target_os = "macos")]
static DOCUMENT_KEY_AFTER_UNHIDE: Mutex<DocumentKeyAfterUnhide> =
    Mutex::new(DocumentKeyAfterUnhide {
        document_was_key_at_hide: None,
    });

#[cfg(target_os = "macos")]
fn clear_document_key_after_unhide_for_preferences() {
    if let Ok(mut state) = DOCUMENT_KEY_AFTER_UNHIDE.lock() {
        state.preferences_raised();
    }
}

#[cfg(not(target_os = "macos"))]
fn clear_document_key_after_unhide_for_preferences() {
    // There is no document-key-after-unhide observer on other platforms.
}

#[cfg(test)]
mod document_key_after_unhide_tests {
    use super::DocumentKeyAfterUnhide;

    #[test]
    fn restores_the_document_when_it_was_key_at_hide_and_a_report_took_key() {
        let mut state = DocumentKeyAfterUnhide::default();
        state.will_hide(true);
        assert!(state.take_restore(true, false));
    }

    #[test]
    fn leaves_a_report_key_when_the_report_was_key_at_hide() {
        let mut state = DocumentKeyAfterUnhide::default();
        state.will_hide(false);
        assert!(!state.take_restore(true, false));
    }

    #[test]
    fn ordinary_activation_without_a_hide_never_moves_focus() {
        let mut state = DocumentKeyAfterUnhide::default();
        assert!(!state.take_restore(true, false));
    }

    #[test]
    fn a_hide_is_consumed_by_the_first_activation() {
        let mut state = DocumentKeyAfterUnhide::default();
        state.will_hide(true);
        assert!(state.take_restore(true, false));
        // A later Cmd+Tab back after the user clicked into the report must not steal focus.
        assert!(!state.take_restore(true, false));
    }

    #[test]
    fn explicit_preferences_raise_clears_pending_document_key_restore() {
        for was_key in [false, true] {
            let mut state = DocumentKeyAfterUnhide::default();
            state.will_hide(was_key);
            state.preferences_raised();
            assert_eq!(state.document_was_key_at_hide, None);
            assert!(!state.take_restore(true, false));
            assert!(!state.take_restore(true, false));
            // A later hide still records the user's new choice normally.
            state.will_hide(true);
            assert!(state.take_restore(true, false));
        }
    }

    #[test]
    fn does_nothing_when_the_document_is_already_key_or_hidden() {
        let mut state = DocumentKeyAfterUnhide::default();
        state.will_hide(true);
        assert!(!state.take_restore(true, true));
        state.will_hide(true);
        assert!(!state.take_restore(false, false));
    }
}

#[cfg(target_os = "macos")]
fn main_ns_window<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<&'static NSWindow> {
    let pointer = app
        .get_webview_window(MAIN_WINDOW_LABEL)?
        .ns_window()
        .ok()?;
    // The main window is never destroyed while the app runs (closing only hides it).
    unsafe { (pointer as *mut NSWindow).as_ref() }
}

/// Records whether the document was key at Cmd+H, and restores it after the app is active again.
/// The main-thread callback can run inline during activation. Explicit Preferences requests
/// clear its pending restore before activation; `makeKeyWindow` preserves the existing layering.
#[cfg(target_os = "macos")]
fn observe_hide_for_document_key_restore<R: Runtime>(app: tauri::AppHandle<R>) {
    use objc2_app_kit::{
        NSApplicationDidBecomeActiveNotification, NSApplicationWillHideNotification,
    };
    use objc2_foundation::{NSNotification, NSNotificationCenter};
    use std::ptr::NonNull;

    let center = NSNotificationCenter::defaultCenter();
    let hide_app = app.clone();
    let on_hide = block2::RcBlock::new(move |_: NonNull<NSNotification>| {
        // Hiding the app keeps enlarged panels enlarged; quit and panel hide/close restore them.
        let was_key = main_ns_window(&hide_app).is_some_and(|main| main.isKeyWindow());
        if let Ok(mut state) = DOCUMENT_KEY_AFTER_UNHIDE.lock() {
            state.will_hide(was_key);
        }
    });
    let on_active = block2::RcBlock::new(move |_: NonNull<NSNotification>| {
        let restore_app = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(main) = main_ns_window(&restore_app) else {
                return;
            };
            reattach_visible_plugin_panels(&restore_app);
            let restore = DOCUMENT_KEY_AFTER_UNHIDE
                .lock()
                .map(|mut state| state.take_restore(main.isVisible(), main.isKeyWindow()))
                .unwrap_or(false);
            if restore {
                main.makeKeyWindow();
            }
        });
    });
    // The observer tokens live for the whole process; there is nothing to unregister at quit.
    unsafe {
        std::mem::forget(center.addObserverForName_object_queue_usingBlock(
            Some(NSApplicationWillHideNotification),
            None,
            None,
            &on_hide,
        ));
        std::mem::forget(center.addObserverForName_object_queue_usingBlock(
            Some(NSApplicationDidBecomeActiveNotification),
            None,
            None,
            &on_active,
        ));
    }
}

/// Preserve document focus for E/Z mouse opens; permit an explicit focus lease for keyboard
/// opens and the shared color picker's text fields.
#[derive(Clone, Copy, Default, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum ToolsetPopoverFocusMode {
    Preserve,
    #[default]
    Focus,
}

/// Opens (or repositions + reshows) a small floating popover window for a palette — e.g. the
/// Art color picker. A webview can't paint outside its own window, so palette popovers that are
/// taller/wider than the little palette window clip at its edge; giving the popover its OWN
/// floating window lets it overflow and float over the document, the native macOS way. The
/// window is opaque (a transparent one gets re-clipped to the main window on macOS) with a real
/// drop shadow so it reads as a panel drawn over the palette. `x`/`y` are logical screen
/// coordinates of the anchor (the palette computes them from its own window position + the
/// swatch's client rect).
#[tauri::command]
async fn open_toolset_popover(
    app: tauri::AppHandle,
    toolset_id: String,
    kind: String,
    x: f64,
    y: f64,
    focus_mode: Option<ToolsetPopoverFocusMode>,
) -> Result<(), String> {
    let label = toolset_popover_window_label(&toolset_id);
    // Linux: capture the opening press's user time now, before a cold build can let later input
    // through; the reveal stamps it on the popover before its first map.
    utility_window::record_opening_user_time(&app, &label)?;
    let focus_mode = effective_toolset_popover_focus_mode(&label, focus_mode.unwrap_or_default());
    let _creation = lock_window_creation()?;
    if utility_windows_suspended() {
        return Ok(());
    }
    if let Some(window) = app.get_webview_window(&label) {
        // Warm reuse: position it, but do NOT show yet — the palette pushes the requested content
        // right after this call, and the popover webview reveals itself once that content has
        // painted at the right size (getCurrentWindow().show(), permitted by
        // core:window:allow-show). Showing here would flash whatever the webview painted last
        // (a stale flyout, or a prewarmed window's empty shell) before the swap landed.
        //
        // Configure FIRST, position LAST: panel configuration (level, collection behavior)
        // can nudge an NSWindow's frame, and the first open after a prewarm used to land the
        // popover away from its anchor. An explicit LogicalPosition set is the final word in
        // both the warm and cold paths.
        panel_window::set_popover_content(&window, &kind)?;
        configure_toolset_popover_window(&window, focus_mode)?;
        attach_toolset_popover_to_owner(&window, &toolset_id)?;
        window
            .set_title(toolset_popover_title(&label, &kind))
            .map_err(|error| error.to_string())?;
        let owner_scale = monitor_query::popover_owner_scale(&app, &toolset_id);
        set_window_global_logical_position(&window, x, y, owner_scale)?;
        return Ok(());
    }

    build_toolset_popover_window(&app, &label, &toolset_id, &kind, false, (x, y), focus_mode)
}

/// Builds a palette's popover window hidden, before any flyout/color press needs it. The cold build
/// is the expensive part of a popover open (a fresh webview loading the whole app bundle — easily a
/// second or more), which used to land on the FIRST press-and-hold as a long, sometimes-gave-up-
/// looking delay. Prewarming at palette startup moves that cost off the interaction entirely: every
/// user-visible open then takes the warm path (reposition + content push + self-reveal, a frame or
/// two). The `prewarm=1` route param tells the webview to stay hidden until real content arrives.
#[tauri::command]
async fn prewarm_toolset_popover(app: tauri::AppHandle, toolset_id: String) -> Result<(), String> {
    let label = toolset_popover_window_label(&toolset_id);
    let _creation = lock_window_creation()?;
    if app.get_webview_window(&label).is_some() {
        return Ok(());
    }

    build_toolset_popover_window(
        &app,
        &label,
        &toolset_id,
        "artColor",
        true,
        (0.0, 0.0),
        effective_toolset_popover_focus_mode(&label, ToolsetPopoverFocusMode::Focus),
    )
}

/// Builds the shared tooltip window hidden, once a palette has painted. It used to be built in
/// `setup`, which queued a hidden webview ahead of every palette: window creation runs one window at
/// a time on the main thread, and on Windows each WebView2 costs hundreds of milliseconds, so the
/// toolbars appeared that much later. Nothing needs the tooltip before the first hover, and
/// show/hide already no-op while it doesn't exist. Every palette asks; the first ask builds it.
#[tauri::command]
async fn prewarm_toolset_tooltip(app: tauri::AppHandle) -> Result<(), String> {
    let _creation = lock_window_creation()?;
    build_toolset_tooltip_window(&app)
}

fn toolset_popover_title(label: &str, kind: &str) -> &'static str {
    if label == toolset_popover_window_label("core.bondStereo") {
        "E/Z not specified"
    } else if matches!(kind, "artColor" | "textColor") {
        "ChemDraft color picker"
    } else {
        "ChemDraft tools"
    }
}

/// The actual builder configuration is also the test seam for native creation.
/// `parent` gives Windows an owner and Linux a GTK transient parent. Keep macOS popovers
/// unparented because AppKit child windows can reveal hidden/prewarmed windows and alter their
/// level/Spaces behavior.
fn toolset_popover_window_config(
    label: &str,
    toolset_id: &str,
    kind: &str,
    prewarm: bool,
    focus_mode: ToolsetPopoverFocusMode,
) -> tauri::utils::config::WindowConfig {
    let prewarm_param = if prewarm { "&prewarm=1" } else { "" };
    tauri::utils::config::WindowConfig {
        label: label.into(),
        url: WebviewUrl::App(
            format!("/?window=toolsetPopover&toolsetId={toolset_id}&kind={kind}{prewarm_param}")
                .into(),
        ),
        title: toolset_popover_title(&toolset_popover_window_label(toolset_id), kind).into(),
        #[cfg(any(windows, target_os = "linux"))]
        parent: Some(MAIN_WINDOW_LABEL.into()),
        #[cfg(not(any(windows, target_os = "linux")))]
        parent: None,
        width: 320.0,
        height: 300.0,
        min_width: Some(96.0),
        min_height: Some(56.0),
        accept_first_mouse: true,
        // Tao creates WS_EX_NOACTIVATE when focusable is false. Keyboard opens
        // and the color picker's text fields still explicitly permit focus.
        focusable: focus_mode == ToolsetPopoverFocusMode::Focus,
        // Also selects SW_SHOWNOACTIVATE for Tao's Windows show path.
        focus: false,
        resizable: false,
        decorations: false,
        skip_taskbar: true,
        // Both cold and prewarmed windows reveal only after their content is ready.
        visible: false,
        ..Default::default()
    }
}

fn build_toolset_popover_window(
    app: &tauri::AppHandle,
    label: &str,
    toolset_id: &str,
    kind: &str,
    prewarm: bool,
    position: (f64, f64),
    focus_mode: ToolsetPopoverFocusMode,
) -> Result<(), String> {
    let native_wayland = utility_window::uses_native_wayland(app)?;
    let mut config = toolset_popover_window_config(label, toolset_id, kind, prewarm, focus_mode);
    config.resizable |= native_wayland;
    let builder =
        WebviewWindowBuilder::from_config(app, &config).map_err(|error| error.to_string())?;
    // Windows: the palette background as its first frame. Still shown only by its own reveal.
    let builder =
        palette_first_paint::builder_step(builder, palette_first_paint::PaletteWindowKind::Popover);
    let builder = if native_wayland {
        builder
    } else {
        builder.position(position.0, position.1)
    };
    let window = builder.build().map_err(|error| error.to_string())?;

    disable_default_context_menus(&window);
    utility_window::prepare(&window, utility_window::Kind::Popover, native_wayland)?;
    configure_toolset_popover_window(&window, focus_mode)?;
    attach_toolset_popover_to_owner(&window, toolset_id)?;
    install_toolset_input_focus(&window)?;
    panel_window::set_popover_content(&window, kind)?;
    // Re-assert the anchor as the FINAL step, mirroring the warm path: panel configuration
    // can nudge the frame, and builder-time positioning has proven less trustworthy than an
    // explicit post-build LogicalPosition set (first opens landed away from the anchor).
    // Prewarm builds pass (0, 0), where this is harmless — the warm open repositions.
    let owner_scale = monitor_query::popover_owner_scale(app, toolset_id);
    set_window_global_logical_position(&window, position.0, position.1, owner_scale)?;
    Ok(())
}

/// Reapply the requested focus policy on every reuse, including keyboard → mouse.
/// Only macOS E/Z keyboard opens use Focus; palette colour fields borrow the keyboard through
/// the guarded input lease instead (see `effective_toolset_popover_focus_mode`).
fn configure_toolset_popover_window<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    focus_mode: ToolsetPopoverFocusMode,
) -> Result<(), String> {
    let target = window.clone();
    run_on_main_thread_blocking(window, move || {
        configure_toolset_utility_window(&target, false)?;
        target
            .set_focusable(focus_mode == ToolsetPopoverFocusMode::Focus)
            .map_err(|error| error.to_string())?;
        // Keyboard-opened popovers own their navigation keys without a field lease.
        panel_window::set_keyboard_popover(
            target.label(),
            focus_mode == ToolsetPopoverFocusMode::Focus,
        );
        #[cfg(windows)]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::{
                GetWindowLongPtrW, SetWindowLongPtrW, GWL_EXSTYLE,
            };
            let hwnd = target.hwnd().map_err(|error| error.to_string())?.0;
            // SAFETY: this is a live owned window, on its UI thread, after Tao's
            // focusability update. Preserve unrelated styles; never remove ownership.
            unsafe {
                SetWindowLongPtrW(
                    hwnd,
                    GWL_EXSTYLE,
                    toolset_popover_extended_style(GetWindowLongPtrW(hwnd, GWL_EXSTYLE)),
                );
            }
        }
        Ok(())
    })?
}

#[cfg(windows)]
fn toolset_popover_extended_style(style: isize) -> isize {
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };
    (style | (WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE) as isize) & !(WS_EX_APPWINDOW as isize)
}

#[tauri::command]
fn close_toolset_popover(app: tauri::AppHandle, toolset_id: String) -> Result<(), String> {
    if let Some(window) = app.get_webview_window(&toolset_popover_window_label(&toolset_id)) {
        panel_window::end_for_hide(window.app_handle(), window.label());
        #[cfg(target_os = "linux")]
        utility_window::set_visible(&window, false)?;
        #[cfg(not(target_os = "linux"))]
        window.hide().map_err(|error| error.to_string())?;
        toolset_popover_command_sources().remove(window.label());
    }
    Ok(())
}

fn toolset_popover_window_label(toolset_id: &str) -> String {
    format!("toolset-popover-{}", toolset_id.replace('.', "-"))
}

/// The window that owns a popover: the palette that opened it, since every palette opens and
/// prewarms popovers under its own toolset id. The canvas's E/Z popover has no palette, and a
/// palette may be gone; both fall back to the document window, the builder's parent. On Linux the
/// popover stacks above it; on every host the monitor query reads the anchor's scale from it.
fn toolset_popover_owner_label(toolset_id: &str, window_exists: impl Fn(&str) -> bool) -> String {
    let palette = toolset_window_label(toolset_id);
    if window_exists(&palette) {
        palette
    } else {
        MAIN_WINDOW_LABEL.to_string()
    }
}

/// Linux: make the popover transient for the palette that owns it, so the window manager keeps
/// it above that palette (B7: on KDE it opened behind the Main toolbar). Rechecked on every open,
/// in case the palette's native window was rebuilt; an unchanged parent is not rewritten.
#[cfg(target_os = "linux")]
fn attach_toolset_popover_to_owner<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    toolset_id: &str,
) -> Result<(), String> {
    let app = window.app_handle();
    let owner_label =
        toolset_popover_owner_label(toolset_id, |label| app.get_webview_window(label).is_some());
    match app.get_webview_window(&owner_label) {
        Some(owner) => utility_window::set_transient_owner(window, &owner),
        None => Ok(()),
    }
}

/// macOS keeps popovers unparented (see `toolset_popover_window_config`) and Windows orders them
/// through their owner and `raise_shown_window(.., RaiseMode::Top)`.
#[cfg(not(target_os = "linux"))]
fn attach_toolset_popover_to_owner<R: Runtime>(
    _window: &tauri::WebviewWindow<R>,
    _toolset_id: &str,
) -> Result<(), String> {
    Ok(())
}

/// Palette popovers (colour pickers and flyouts) never take key status when they open: their
/// text fields borrow the keyboard through the guarded input lease (`install_toolset_input_focus`),
/// like palette settings. macOS E/Z keyboard opens retain native focus; Windows
/// routes navigation from the document and never grants this exception.
fn effective_toolset_popover_focus_mode(
    label: &str,
    requested: ToolsetPopoverFocusMode,
) -> ToolsetPopoverFocusMode {
    #[cfg(windows)]
    {
        let _ = (label, requested);
        ToolsetPopoverFocusMode::Preserve
    }
    #[cfg(not(windows))]
    {
        if label == toolset_popover_window_label("core.bondStereo") {
            requested
        } else {
            ToolsetPopoverFocusMode::Preserve
        }
    }
}

#[derive(Clone, serde::Serialize)]
struct WindowLogicalPosition {
    x: f64,
    y: f64,
    scale: f64,
    /// Where the window's visible frame sits relative to its position and content size
    /// (`monitor_query::VisibleFrameInsets`). The palette tooltip keeps that frame, not its outer
    /// rectangle or its content, inside the work area; popovers get it with the monitor query.
    #[serde(skip_serializing_if = "Option::is_none")]
    frame: Option<monitor_query::VisibleFrameInsets>,
}

/// The calling window's outer position in global logical coordinates, read natively.
/// The JS route (outerPosition()/scaleFactor(), divide) proved fragile on the FIRST
/// call in a palette webview: the popover anchored through it landed at the raw
/// palette-local offset, as if the palette sat at the origin — and every later call
/// was fine. Native reads have no warm-up; the window server is the source of truth.
#[tauri::command]
fn window_logical_position(
    window: tauri::WebviewWindow,
    content_origin: Option<bool>,
) -> Result<WindowLogicalPosition, String> {
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let position = if content_origin.unwrap_or(false) {
        window.inner_position()
    } else {
        window.outer_position()
    }
    .map_err(|error| error.to_string())?
    .to_logical::<f64>(scale);
    Ok(WindowLogicalPosition {
        x: position.x,
        y: position.y,
        scale,
        frame: monitor_query::window_visible_frame(&window),
    })
}

/// Starts a drag on the invoking window, retaining the original window-local grab point.
#[tauri::command]
fn start_window_drag(window: tauri::WebviewWindow, grab_x: f64, grab_y: f64) -> Result<(), String> {
    window_drag::start(&window, grab_x, grab_y)
}

const TOOLSET_TOOLTIP_WINDOW_LABEL: &str = "toolset-tooltip";

/// The toolset whose palette the shared tooltip is showing for, set by each reveal and cleared by
/// every hide (hide_toolset_tooltip). Closing a palette hides only its own tooltip.
static TOOLSET_TOOLTIP_OWNER: Mutex<Option<String>> = Mutex::new(None);

/// Counts tooltip reveals and hides, so a raise queued for one reveal (Linux X11) can tell that
/// the tooltip was hidden or shown again before it ran.
static TOOLSET_TOOLTIP_REVEALS: AtomicU64 = AtomicU64::new(0);

/// The window the tooltip stacks above on Linux X11: the palette it describes, like a popover's
/// (`toolset_popover_owner_label`); the document window when the reveal names no palette.
#[cfg(any(target_os = "linux", test))]
fn toolset_tooltip_owner_label(
    source_toolset_id: Option<&str>,
    window_exists: impl Fn(&str) -> bool,
) -> String {
    source_toolset_id.map_or_else(
        || MAIN_WINDOW_LABEL.to_string(),
        |toolset_id| toolset_popover_owner_label(toolset_id, window_exists),
    )
}

fn toolset_tooltip_owned_by(owner: Option<&str>, toolset_id: &str) -> bool {
    owner == Some(toolset_id)
}

/// A reveal names the palette it was measured for. Its show may land after that palette closed or
/// hid (a keyboard or programmatic close while the tooltip webview was still measuring), and must
/// not bring the tooltip back then. `source_visible` is None when the palette's window is gone.
/// A reveal that names no palette keeps the old behavior.
fn toolset_tooltip_reveal_allowed(
    source_toolset_id: Option<&str>,
    source_visible: impl FnOnce(&str) -> Option<bool>,
) -> bool {
    source_toolset_id.is_none_or(|toolset_id| source_visible(toolset_id).unwrap_or(false))
}

/// Read current native visibility rather than keeping a second open/closed ledger: prewarming,
/// click-away, app deactivation, and closing a palette can all hide a popover independently.
fn toolset_tooltip_suppressed<'a>(windows: impl IntoIterator<Item = (&'a str, bool)>) -> bool {
    windows
        .into_iter()
        .any(|(label, visible)| label.starts_with("toolset-popover-") && visible)
}

/// Place the (pre-built, hidden) tooltip window at global-logical `x`/`y` (when given) and order it
/// front. On macOS the webview sizes itself before invoking this. Palettes and popovers use the same
/// NSWindow::orderFront path to reveal their focusable(false) panels.
///
/// Linux passes the measured size for GTK to pin and apply before placement. Windows passes native
/// logical dimensions for conversion to physical pixels at the window's scale after placement.
#[tauri::command]
fn show_toolset_tooltip_window(
    app: tauri::AppHandle,
    x: Option<f64>,
    y: Option<f64>,
    width: Option<f64>,
    height: Option<f64>,
    source_toolset_id: Option<String>,
) -> Result<(), String> {
    if utility_windows_suspended() {
        return Ok(());
    }
    // Both reveal commands are synchronous on the main thread. A delayed hover request must
    // recheck here, immediately before showing, even if its measurement began before the popover.
    // Hidden/prewarmed popovers do not block the next hover after the last popover closes.
    let windows = app.webview_windows();
    // A window being torn down may have unreadable visibility; it must not suppress tooltips.
    if toolset_tooltip_suppressed(
        windows
            .iter()
            .filter(|(label, _)| label.starts_with("toolset-popover-"))
            .map(|(label, window)| (label.as_str(), window.is_visible().unwrap_or(false))),
    ) {
        return Ok(());
    }
    if !toolset_tooltip_reveal_allowed(source_toolset_id.as_deref(), |toolset_id| {
        app.get_webview_window(&toolset_window_label(toolset_id))
            .map(|palette| palette.is_visible().unwrap_or(false))
    }) {
        return Ok(());
    }
    let Some(window) = app.get_webview_window(TOOLSET_TOOLTIP_WINDOW_LABEL) else {
        return Ok(());
    };
    // Linux: a GtkWindow resize is clamped to the window's current size hints, and GTK's own
    // non-resizable sizing could keep the previous tooltip's larger frame (a one-line tooltip in a
    // 220x64 window). Pin this tooltip's size, then resize, before the position and the map.
    #[cfg(target_os = "linux")]
    if let Some((width, height)) = tooltip_content_size(width, height) {
        let webview: &tauri::Webview = window.as_ref();
        let size = tauri::LogicalSize::new(width, height);
        utility_window::pin_content_fit_frame(&webview.window(), size.into())?;
        window.set_size(size).map_err(|error| error.to_string())?;
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    let _ = (width, height);
    // Linux X11/XWayland: KWin stacked the tooltip behind the palettes, as it did the flyouts
    // (B7). Make it transient for the palette it describes before it maps, as a flyout is
    // (attach_toolset_popover_to_owner). Best-effort: a failure must not stop the tooltip.
    #[cfg(target_os = "linux")]
    let x11_stacking = utility_window::map_replaces_position(&app);
    #[cfg(target_os = "linux")]
    if x11_stacking {
        let owner_label = toolset_tooltip_owner_label(source_toolset_id.as_deref(), |label| {
            app.get_webview_window(label).is_some()
        });
        if let Some(owner) = app.get_webview_window(&owner_label) {
            if let Err(error) = utility_window::set_transient_owner(&window, &owner) {
                eprintln!("chemdraft: could not parent the tooltip to {owner_label}: {error}");
            }
        }
    }
    // Placing and showing in one command halves the tooltip's IPC round trips (it used to be
    // monitor query → set size → set position → show, all strictly sequential).
    if let (Some(x), Some(y)) = (x, y) {
        // The anchor was measured in the source palette: its scale picks the monitor, as in the
        // tooltip's work-area query, not the monitor the tooltip was last shown on.
        let owner_scale = source_toolset_id
            .as_deref()
            .and_then(|id| monitor_query::popover_owner_scale(&app, id));
        set_window_global_logical_position(&window, x, y, owner_scale)?;
    }
    #[cfg(windows)]
    {
        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        if let Some(size) = tooltip_physical_size(width, height, scale) {
            window.set_size(size).map_err(|error| error.to_string())?;
        }
    }
    #[cfg(target_os = "macos")]
    {
        let ns_window_ptr = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
        if let Some(ns_window) = unsafe { ns_window_ptr.as_ref() } {
            ns_window.orderFront(None);
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        // The tooltip is built `focused(false)` (utility_window_builder), so this is
        // ShowWindow(SW_SHOWNOACTIVATE) on Windows and never takes activation from the document.
        // On Linux Tao queues this after the position request, so it maps at the new anchor.
        window.show().map_err(|error| error.to_string())?;
    }
    let reveal = TOOLSET_TOOLTIP_REVEALS.fetch_add(1, Ordering::SeqCst) + 1;
    // Linux X11: then raise it, without activating it, as a flyout is (utility_window::raise), but
    // only once Tao has mapped it, and not if it was hidden or shown again, or a dialog suspended
    // the palettes, meanwhile.
    #[cfg(target_os = "linux")]
    if x11_stacking {
        let current = move || {
            TOOLSET_TOOLTIP_REVEALS.load(Ordering::SeqCst) == reveal && !utility_windows_suspended()
        };
        if let Err(error) = utility_window::raise_after_queued_show(&window, current) {
            eprintln!("chemdraft: could not raise the tooltip: {error}");
        }
    }
    #[cfg(not(target_os = "linux"))]
    let _ = reveal;
    *TOOLSET_TOOLTIP_OWNER
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = source_toolset_id;
    // SW_SHOWNOACTIVATE keeps the hidden window's old z-order, which left the tooltip behind the
    // palette it describes. Windows: HWND_TOP, as before; Linux keeps its X11 raise above.
    #[cfg(not(target_os = "macos"))]
    raise_shown_window(&window, RaiseMode::Top);
    Ok(())
}

/// A tooltip size the show command may apply: both sides given, finite and positive.
#[cfg(any(target_os = "linux", windows, test))]
fn tooltip_content_size(width: Option<f64>, height: Option<f64>) -> Option<(f64, f64)> {
    let (width, height) = (width?, height?);
    [width, height]
        .into_iter()
        .all(|n| n.is_finite() && n > 0.0)
        .then_some((width, height))
}

#[cfg(any(windows, test))]
fn tooltip_physical_size(
    width: Option<f64>,
    height: Option<f64>,
    scale: f64,
) -> Option<tauri::PhysicalSize<u32>> {
    let (width, height) = tooltip_content_size(width, height)?;
    Some(tauri::PhysicalSize::new(
        palette_fit_math::physical_extent_covering(width, scale),
        palette_fit_math::physical_extent_covering(height, scale),
    ))
}

#[derive(Debug, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolsetFlyoutOpening {
    toolset_id: String,
    flyout_id: String,
    opened_at: f64,
    generation: Option<u64>,
    bond_stereo_session_id: Option<String>,
}

enum ToolsetPopoverCommandSource {
    TextColor,
    Flyout(ToolsetFlyoutOpening),
}

/// What a palette window or flyout popover says about the control a drawing tool was chosen
/// through, sent with the command. It names no toolbar, and any toolset id in the payload is
/// ignored: the toolbar comes from the sender (`verified_toolbar_tool_choice`).
#[derive(Debug, Default, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolbarToolChoiceClaim {
    item_id: Option<String>,
    flyout_id: Option<String>,
}

/// A toolbar tool choice as the toolbar windows receive it, credited to the sender's own toolbar.
#[derive(Debug, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ToolbarToolChoice {
    toolset_id: String,
    command_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    item_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    flyout_id: Option<String>,
}

/// The window a toolbar tool choice came from, as Rust knows it rather than as the page says.
enum ToolbarToolChoiceSender<'a> {
    /// A flyout popover dispatching under its current opening, which `show_toolset_popover_window`
    /// matched to the popover's own label and `route_toolset_command` matched to the request.
    Flyout(&'a ToolsetFlyoutOpening),
    /// A palette window, with the toolset id recorded when Rust built it.
    Palette(&'a str),
}

/// A window can only speak for its own toolbar: a palette for the toolset it was built for, a
/// flyout popover for the dropdown its verified opening belongs to.
fn verified_toolbar_tool_choice(
    sender: ToolbarToolChoiceSender<'_>,
    command_id: &str,
    claim: ToolbarToolChoiceClaim,
) -> ToolbarToolChoice {
    match sender {
        ToolbarToolChoiceSender::Flyout(opening) => ToolbarToolChoice {
            toolset_id: opening.toolset_id.clone(),
            command_id: command_id.to_string(),
            item_id: None,
            flyout_id: Some(opening.flyout_id.clone()),
        },
        ToolbarToolChoiceSender::Palette(toolset_id) => ToolbarToolChoice {
            toolset_id: toolset_id.to_string(),
            command_id: command_id.to_string(),
            item_id: claim.item_id,
            flyout_id: claim.flyout_id,
        },
    }
}

/// Every window that draws toolbars except the sender, which applied its own choice when it was
/// made: an echo arriving after the tool changed again would restore a stale choice there.
fn toolbar_tool_choice_targets<'a>(
    sender_label: &str,
    palette_labels: impl IntoIterator<Item = &'a String>,
) -> Vec<String> {
    let mut targets = vec![MAIN_WINDOW_LABEL.to_string()];
    for label in palette_labels {
        if !targets.contains(label) {
            targets.push(label.clone());
        }
    }
    targets.retain(|label| label != sender_label);
    targets
}

fn deliver_toolbar_tool_choice<R: Runtime>(
    app: &tauri::AppHandle<R>,
    sender_label: &str,
    choice: &ToolbarToolChoice,
) {
    let palette_labels: Vec<String> = app
        .state::<ToolsetWindowDirectory>()
        .labels
        .lock()
        .map(|labels| labels.keys().cloned().collect())
        .unwrap_or_default();
    for label in toolbar_tool_choice_targets(sender_label, &palette_labels) {
        if let Some(target) = app.get_webview_window(&label) {
            // Best effort: a toolbar that misses a choice treats the tool as chosen elsewhere.
            if let Err(error) =
                dispatch_dom_toolset_event(&target, choice, TOOLBAR_TOOL_CHOICE_DOM_EVENT)
            {
                log::debug!("toolbar tool choice not delivered to {label}: {error}");
            }
        }
    }
}

fn toolset_popover_command_sources(
) -> std::sync::MutexGuard<'static, HashMap<String, ToolsetPopoverCommandSource>> {
    static SOURCES: std::sync::LazyLock<Mutex<HashMap<String, ToolsetPopoverCommandSource>>> =
        std::sync::LazyLock::new(|| Mutex::new(HashMap::new()));
    SOURCES
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn can_dispatch_flyout_command(
    visible: bool,
    current: &ToolsetFlyoutOpening,
    requested: Option<&ToolsetFlyoutOpening>,
) -> bool {
    visible && requested == Some(current)
}

/// Reveal the calling palette popover once it has painted its content at the right size, and put it
/// above the palette it belongs to. A mouse-opened E/Z popover must not become key/active.
#[tauri::command]
fn show_toolset_popover_window(
    window: tauri::WebviewWindow,
    focus_mode: Option<ToolsetPopoverFocusMode>,
    kind: Option<String>,
    flyout_opening: Option<ToolsetFlyoutOpening>,
) -> Result<bool, String> {
    if !window.label().starts_with("toolset-popover-") {
        return Err("Only toolset popovers may reveal popover content".into());
    }
    if utility_windows_suspended() {
        #[cfg(windows)]
        log::debug!(target: "chemdraft::windows_activation",
            "popover acceptance refused label={} reason=utility-windows-suspended", window.label());
        return Ok(false);
    }
    let source = match (kind.as_deref(), flyout_opening) {
        (Some("flyout"), Some(opening))
            if window.label() == toolset_popover_window_label(&opening.toolset_id) =>
        {
            Some(ToolsetPopoverCommandSource::Flyout(opening))
        }
        (_, Some(_)) => return Err("Flyout opening does not match its popover window".into()),
        (Some("textColor"), None) => Some(ToolsetPopoverCommandSource::TextColor),
        _ => None,
    };
    // The renderer has painted this content. Retire the previous opening even if reveal fails.
    if let Some(source) = source {
        toolset_popover_command_sources().insert(window.label().to_string(), source);
    } else {
        toolset_popover_command_sources().remove(window.label());
    }
    // The page owns the live content, including a prewarmed/reused Art window switching
    // between its colour picker and command flyouts. Titles are fixed native strings.
    if let Some(kind) = kind {
        panel_window::set_popover_content(&window, &kind)?;
        window
            .set_title(toolset_popover_title(window.label(), &kind))
            .map_err(|error| error.to_string())?;
    }
    let focus_mode =
        effective_toolset_popover_focus_mode(window.label(), focus_mode.unwrap_or_default());
    configure_toolset_popover_window(&window, focus_mode)?;
    // Remove a tooltip already on screen before revealing this popover on either platform.
    // Subsequent tooltip-show commands are blocked by its native visibility until it hides.
    // Best-effort: a tooltip-hide failure must not prevent opening the requested popover.
    let _ = hide_toolset_tooltip_window(window.app_handle().clone());
    #[cfg(target_os = "macos")]
    if focus_mode == ToolsetPopoverFocusMode::Preserve {
        // TaoWindow subclasses NSWindow; focusable(false) guards canBecomeKeyWindow.
        // Use orderFront rather than show's makeKeyAndOrderFront to keep the document key.
        let target = window.clone();
        run_on_main_thread_blocking(&window, move || {
            configure_toolset_utility_window_on_main_thread(&target, true)
        })??;
    } else {
        window.show().map_err(|error| error.to_string())?;
    }
    // Linux: map it as the answer to the opening press (its user time, recorded by
    // open_toolset_popover), so KWin neither refuses it nor marks a newly created popover as
    // demanding attention. Windows shows it with SW_SHOWNOACTIVATE and
    // macOS orders it front above; neither has a user time to carry.
    #[cfg(target_os = "linux")]
    utility_window::stamp_user_time(&window)?;
    #[cfg(not(target_os = "macos"))]
    // `focus: false` at creation makes Tao use SW_SHOWNOACTIVATE on Windows.
    // Keep its visibility state in sync (a raw ShowWindow alone breaks later hide()).
    utility_window::set_visible(&window, true)?;
    // Linux: a restack request, not gtk_window_present, so the document keeps focus. KWin's
    // focus-stealing prevention maps the non-activating popover under the active application's
    // windows; this raise and its palette parent (attach_toolset_popover_to_owner) lift it again.
    #[cfg(target_os = "linux")]
    utility_window::raise(&window)?;
    // Windows: HWND_TOP, so a flyout opened from a palette is never clipped behind another
    // application's window. Already shown: a failed raise is logged, not an open failure.
    #[cfg(not(target_os = "macos"))]
    raise_shown_window(&window, RaiseMode::Top);
    let visibility = window.is_visible();
    #[cfg(windows)]
    if !matches!(visibility, Ok(true)) {
        let reason = if visibility.is_err() {
            "visibility-query-failed"
        } else {
            "native-window-hidden"
        };
        log::debug!(target: "chemdraft::windows_activation",
            "popover acceptance refused label={} reason={reason}", window.label());
    }
    Ok(visibility.unwrap_or(false))
}

/// Hide the tooltip window. Deliberately a sync command like `show_toolset_tooltip_window`: both
/// run on the main thread in the order the tooltip webview sent them. Hiding through the JS window
/// API instead took a different IPC path, so a hide sent right after a show could land first and
/// strand the tooltip visible over the palette.
#[tauri::command]
fn hide_toolset_tooltip_window(app: tauri::AppHandle) -> Result<(), String> {
    hide_toolset_tooltip(&app)
}

fn hide_toolset_tooltip<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    // A hidden tooltip belongs to no palette. Whatever hid it (the pointer left, its palette
    // closed, the palette's own hide), it must not come back when a dialog's suspension ends:
    // drop its restore entry, as a closed utility's (UtilitySuspension::closed). A raise still
    // queued for the last reveal (Linux X11) must not run.
    TOOLSET_TOOLTIP_REVEALS.fetch_add(1, Ordering::SeqCst);
    TOOLSET_TOOLTIP_OWNER
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take();
    UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .closed(TOOLSET_TOOLTIP_WINDOW_LABEL);
    let Some(window) = app.get_webview_window(TOOLSET_TOOLTIP_WINDOW_LABEL) else {
        return Ok(());
    };
    window.hide().map_err(|error| error.to_string())
}

/// Move `window` to the point (x, y) in ChemDraft's global logical space, converted to physical
/// pixels with the monitor that contains it (`monitor_query::global_logical_to_physical`).
/// Tauri's `set_position(LogicalPosition)` converts with the moving window's OWN current scale, so
/// on mixed-DPI setups (e.g. a 150% display beside a 100% one) a popover or tooltip anchored to a
/// palette on one monitor landed hundreds of pixels away on the other. On a single scale factor
/// every conversion agrees.
///
/// Where mixed-scale monitors overlap in that space, `measuring_scale` picks the monitor: the
/// scale of the window the point was measured in (a popover's or tooltip's owner, the same scale
/// its work-area query used). Without one, the moving window's own scale, for windows that
/// measure their own position.
fn set_window_global_logical_position<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    x: f64,
    y: f64,
    measuring_scale: Option<f64>,
) -> Result<(), String> {
    // On native Wayland the compositor positions transient toplevels.
    if utility_window::uses_native_wayland(window.app_handle())? {
        return Ok(());
    }
    let measuring_scale = measuring_scale.unwrap_or_else(|| window.scale_factor().unwrap_or(1.0));
    let (physical_x, physical_y) =
        monitor_query::global_logical_to_physical(window.app_handle(), x, y, measuring_scale);
    let position =
        tauri::PhysicalPosition::new(physical_x.round() as i32, physical_y.round() as i32);
    if is_plugin_panel_window_label(window.label()) || window.label().starts_with("toolset-") {
        windows_activation_log::frame_set(
            window.label(),
            "global position request",
            "pixels",
            || (position, window.inner_size().ok()),
        );
    }
    window
        .set_position(position)
        .map_err(|error| error.to_string())
}

/// Move the calling window to a point in global logical coordinates (see
/// [`set_window_global_logical_position`]). Replaces the JS `setPosition(new LogicalPosition(...))`,
/// which converted with the window's own scale factor. A toolset popover passes its `toolset_id`:
/// its position was measured in its owner window, whose scale picks the monitor, as in its
/// work-area query. The id counts only from that toolset's own popover window; any other caller
/// converts with its own scale.
#[tauri::command]
fn set_current_window_global_position(
    window: tauri::WebviewWindow,
    x: f64,
    y: f64,
    toolset_id: Option<String>,
) -> Result<(), String> {
    let measuring_scale = toolset_id
        .as_deref()
        .filter(|id| window.label() == toolset_popover_window_label(id))
        .and_then(|id| monitor_query::popover_owner_scale(window.app_handle(), id));
    set_window_global_logical_position(&window, x, y, measuring_scale)
}

/// Constrain the live frame after the inspector webview observes a move or work-area change.
#[tauri::command]
fn clamp_current_inspector_frame(window: tauri::WebviewWindow) {
    let app = window.app_handle();
    if toolset_id_for_window_label(app, window.label()).is_some_and(|id| toolset_is_resizable(&id))
        && window.is_visible().unwrap_or(false)
        && !utility_windows_suspended()
    {
        recover_offscreen_toolset_window(app, &window, true, "inspector clamp");
    }
}

/// Request a content resize and return its physical client-size target for settled readback.
/// `rescaled`: the fit follows a UI scale change (Windows sends it when the page ratio moved, for
/// example after a live Text size change); see [`panel_window_frame::toolset_position_after_rescale`].
#[tauri::command]
fn resize_toolset_window(
    window: tauri::WebviewWindow,
    width: f64,
    height: f64,
    physical_size: Option<tauri::PhysicalSize<u32>>,
    rescaled: Option<bool>,
) -> Result<Option<tauri::PhysicalSize<u32>>, String> {
    let app = window.app_handle();
    let toolset_id = toolset_id_for_window_label(app, window.label());
    if toolset_id.is_none_or(|id| toolset_is_resizable(&id)) {
        return Err("Only a ChemDraft tool palette may resize to fit its content.".into());
    }
    if ![width, height]
        .into_iter()
        .all(|n| n.is_finite() && n > 0.0)
        || physical_size.is_some_and(|size| size.width == 0 || size.height == 0)
    {
        return Err("Tool palette dimensions must be positive and finite.".into());
    }
    // This synchronous command runs on the UI thread. On macOS, applying the frame directly
    // also avoids Tao queuing independent resize and top-left updates on the AppKit queue.
    let palette_window = &window;
    let webview: &tauri::Webview = window.as_ref();
    let window = webview.window();
    if toolset_frame_is_transient(app, &window) {
        return Ok(None);
    }
    let monitor = monitor_query::current_monitor(&window)
        .map_err(|error| error.to_string())?
        .or_else(|| monitor_query::primary_monitor(app).ok().flatten())
        .ok_or("The tool palette's monitor is unavailable.")?;
    let area = monitor_logical_work_area(&monitor);
    // Only Linux builds use native Wayland (uses_native_wayland is false elsewhere). The compositor
    // places the window, so leave the position alone. Like every other platform, a fixed palette
    // keeps its natural width even when that is wider than the work area (owner rule: a toolbar is
    // never shrunk or given a scrollbar; it runs off the screen and the user drags it). Only the
    // height is capped, as toolset_content_placement does.
    if utility_window::uses_native_wayland(app)? {
        let (width, height) = panel_window_frame::toolset_logical_size((width, height), area);
        let size = tauri::LogicalSize::new(width, height);
        let scale = window.scale_factor().map_err(|error| error.to_string())?;
        window.set_size(size).map_err(|error| error.to_string())?;
        return Ok(Some(size.to_physical(scale)));
    }
    let scale = monitor.scale_factor();
    // Linux at a fractional scale: the page zoom this fit measured sizes the resizable palettes
    // too (linux-structure-settings-narrow-at-150). Nothing is learned elsewhere.
    resizable_toolset_zoom::learn_palette_page_zoom(
        app,
        resizable_toolset_zoom::palette_page_zoom_from_content_fit(
            ContentFitPlatform::current(),
            physical_size.map(|size| (size.width, size.height)),
            (width, height),
            window.scale_factor().unwrap_or(scale),
        ),
    );
    // Linux: what the page asked for, before content_fit_physical_size may drop it (for the log).
    #[cfg(target_os = "linux")]
    let page_physical_size = physical_size;
    let physical_size = content_fit_physical_size(
        ContentFitPlatform::current(),
        physical_size,
        (width, height),
        scale,
        area,
    );
    #[cfg(not(target_os = "macos"))]
    let window_scale = window.scale_factor().unwrap_or(scale);
    let position = window.outer_position().map_err(|error| error.to_string())?;
    let origin = (position.x, position.y);
    let label = window.label();
    let live_size = window.inner_size().map_err(|error| error.to_string())?;
    // The palette's visible frame (Windows: the outer origin includes the invisible resize border,
    // and the visible frame is a little larger than the client area), which the work-area clamp,
    // the keep-inside rule and Main's sideways step judge by.
    let palette = refit_palette_of(palette_window);
    let memory = toolset_fit::with_memory(|memory| ContentFitMemory::take(memory, label));
    let rescaled = rescaled.unwrap_or(false);
    let reach = WidePaletteReach::current();
    let mut fit = plan_toolset_content_fit(
        origin,
        // The user's saved position, read only for a fitted palette.
        memory
            .fitted
            .then(|| content_fit_saved_toolset_state(app, label))
            .flatten()
            .and_then(|state| {
                let saved = state.position()?;
                let saved_scale = state
                    .position_scale
                    .unwrap_or_else(|| window.scale_factor().unwrap_or(scale));
                Some((
                    (saved.x * saved_scale).round() as i32,
                    (saved.y * saved_scale).round() as i32,
                ))
            }),
        memory,
        rescaled,
        (live_size.width, live_size.height),
        (width, height),
        scale,
        area,
        physical_size,
        palette,
        reach,
        || {
            // The Main toolbar in the work area's logical space (physical over the monitor's scale).
            main_toolbar_frame(app, label).map(|(toolbar, _)| {
                ScreenRect::new(
                    toolbar.x / scale,
                    toolbar.y / scale,
                    toolbar.width / scale,
                    toolbar.height / scale,
                )
            })
        },
    );
    let source = fit.source;
    let edges = palette.visible_edges();
    // Where the palette's grip rail is visible, at the fit's source, and its visible frame's width
    // at the size this fit gives it (physical), for the wide-palette exception (WidePaletteReach).
    let rail = edges.visible_position(source);
    let (visible_left, visible_right) = edges.span(source.0, fit.placement.size.0);
    let visible_width = (visible_right - visible_left) as f64;
    // The monitor under most of the palette can differ from the one under its grip rail.
    if fit.kept_inside.is_none()
        && fit.placement.position != source
        && monitor_query::available_monitors(app)
            .unwrap_or_default()
            .iter()
            .any(|monitor| {
                // AppKit reports the outer position in the window's backing scale.
                #[cfg(target_os = "macos")]
                {
                    monitor_logical_work_area(monitor).contains_palette_reach_at_scale(
                        f64::from(rail.0) / scale,
                        f64::from(rail.1) / scale,
                        visible_width / scale,
                        1.0,
                        reach,
                    )
                }
                // Windows uses one virtual desktop in physical pixels. Size the rail with
                // the window's DPI before comparing it to another monitor's physical work area.
                #[cfg(not(target_os = "macos"))]
                {
                    toolset_reachable_in_physical_work_area(
                        rail,
                        visible_width,
                        window_scale,
                        &monitor_query::work_area(monitor),
                        reach,
                    )
                }
            })
    {
        fit.placement.position = source;
    }
    let placement = fit.placement;
    // The keep-inside decision of a rescaled fit, and of every Main toolbar fit, also when the
    // palette keeps its place (the move line below is written only when it moves): what it
    // started from, the size before and after, which frame it was judged by (`judged=visible` on
    // Windows, `outer` where the window has no frame outside its client area) and that frame
    // before and after as (left, top, right, bottom) in physical pixels, and the result.
    if palette_frame_log_enabled() && (rescaled || palette.is_main()) {
        palette_frame_log(format_args!(
            "content-fit-rule label={label} rescaled={rescaled} opening={} remembered={:?} \
             fitted={} origin={origin:?} source={source:?} before={:?} size->{:?} \
             judged={} visible_edges={edges:?} visible={:?} -> {:?} \
             work_area=({:.1},{:.1} {:.1}x{:.1}) scale={scale} kept_inside={:?} position={:?} \
             moved={}",
            memory.opening,
            memory.rescaled,
            fit.fitted,
            (live_size.width, live_size.height),
            placement.size,
            edges.judged(),
            edges.rect(origin, (live_size.width, live_size.height)),
            edges.rect(placement.position, placement.size),
            area.x,
            area.y,
            area.width,
            area.height,
            fit.kept_inside,
            placement.position,
            placement.position != origin,
        ));
    }
    // Linux: the CSS size the page measured and the physical frame this fit gives it.
    #[cfg(target_os = "linux")]
    if palette_frame_log_enabled() {
        palette_scale_log(
            webview,
            "content-fit",
            format!(
                "css_size=({width}, {height}) page_physical={page_physical_size:?} \
                 used_physical={physical_size:?} monitor_scale={scale} window_scale={window_scale} \
                 origin={origin:?} placement_position={:?} placement_size={:?}",
                placement.position, placement.size
            ),
        );
    }
    // A move made only to fit the work area is not saved as the user's position (B9).
    toolset_fit::with_memory(|memory| {
        remember_toolset_content_fit(
            memory,
            label,
            &fit,
            origin,
            (live_size.width, live_size.height),
        )
    });
    let target = tauri::PhysicalSize::new(placement.size.0, placement.size.1);
    if placement.position != origin {
        palette_frame_log(format_args!(
            "content-fit label={label} path=content-fit {origin:?} -> {:?} source={source:?} \
             fitted={} size->{:?}",
            placement.position, fit.fitted, placement.size
        ));
    }
    let outer = window
        .outer_size()
        .ok()
        .map(|outer| (outer.width, outer.height));
    let unpinned_fit = utility_window::map_replaces_position(app);
    palette_map_pin::with_pins(|pins| {
        record_content_fit_in_pins(
            pins,
            label,
            origin,
            &placement,
            outer,
            (live_size.width, live_size.height),
            unpinned_fit,
            std::time::Instant::now(),
        )
    });
    // X11/XWayland: pin the GtkWindow to the new size before resizing it. GTK clamps a resize to
    // the window's current hints, which still hold the previous content size.
    #[cfg(target_os = "linux")]
    utility_window::pin_content_fit_frame(&window, target.into())?;
    #[cfg(not(target_os = "macos"))]
    if placement.position == origin {
        windows_activation_log::frame_set(window.label(), "toolbar content fit", "pixels", || {
            (placement.position, placement.size)
        });
        let frame = window.set_size(target).map_err(|error| error.to_string());
        return toolset_fit::content_fit_result(
            frame,
            || refresh_toolset_webview_bounds(webview),
            target,
        );
    }
    let frame = panel_full_size::apply(&window, placement, "toolbar content fit");
    toolset_fit::content_fit_result(frame, || refresh_toolset_webview_bounds(webview), target)
}

/// What a content fit (resize_toolset_window) reads from the fit memory for a palette.
#[derive(Clone, Copy, Debug)]
struct ContentFitMemory {
    fitted: bool,
    rescaled: Option<toolset_fit::RescaledFrom>,
    /// The first content fit since the palette was created (Windows): the opening rule applies.
    opening: bool,
}

impl ContentFitMemory {
    /// Read the palette's memory, clearing its opening mark ([`toolset_fit::ToolsetFitMemory::take_opening`]).
    fn take(memory: &mut toolset_fit::ToolsetFitMemory, label: &str) -> Self {
        Self {
            fitted: memory.is_fitted(label),
            rescaled: memory.rescaled_from(label),
            opening: memory.take_opening(label),
        }
    }
}

/// What a content fit of `label` from `origin` to `placement` records in the map pins
/// (palette_map_pin) at `now`: `outer` is the window's outer frame before the fit, when it can be
/// read, and `live` its inner size. A palette pinned through a map is held where the fit puts it,
/// with the outer frame the fit gives it. A fit in place keeps the pin's target but still records
/// the new frame, so a later retarget archives the target with the size it really had. Where a map
/// replaces the position (`unpinned_fit`: X11/XWayland), a fit that moves the palette after its pin
/// expired (a slow machine) still keeps the window manager's late push of the new frame, or a late
/// report of the old one, from being saved (palette_map_pin::MapPins::fit_moved_unpinned). Nothing
/// is moved and no pin starts.
#[allow(clippy::too_many_arguments)]
fn record_content_fit_in_pins(
    pins: &mut palette_map_pin::MapPins,
    label: &str,
    origin: (i32, i32),
    placement: &panel_window_frame::Placement,
    outer: Option<(u32, u32)>,
    live: (u32, u32),
    unpinned_fit: bool,
    now: std::time::Instant,
) {
    let outer_for =
        |inner| outer.map(|outer| palette_map_pin::outer_size_for_inner(outer, live, inner));
    let fitted_outer = outer_for(placement.size);
    if placement.position != origin {
        pins.moved_by_chemdraft(label, placement.position, fitted_outer, now);
        if unpinned_fit {
            pins.fit_moved_unpinned(
                label,
                origin,
                outer_for(live),
                placement.position,
                fitted_outer,
                now,
            );
        }
    } else if let Some(fitted_outer) = fitted_outer {
        pins.resized_by_chemdraft(label, fitted_outer, now);
    }
}

/// A content fit's frame ([`plan_toolset_content_fit`]).
#[derive(Clone, Copy, Debug)]
struct ToolsetContentFit {
    /// Where the fit starts: the user's saved position for a fitted palette, else where a
    /// keep-inside move of a never-dragged palette started, else its live position.
    source: (i32, i32),
    placement: panel_window_frame::Placement,
    /// The rule that moved it to keep it inside its work area, if one did.
    kept_inside: Option<panel_window_frame::InsideRule>,
    /// Whether the palette was fitted when the fit began.
    fitted: bool,
}

/// The platform a content fit's size rule (or a palette's Main clearance) is for, passed in so every
/// host can test each rule.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum ContentFitPlatform {
    MacOs,
    Windows,
    Linux,
}

impl ContentFitPlatform {
    fn current() -> Self {
        if cfg!(windows) {
            Self::Windows
        } else if cfg!(target_os = "macos") {
            Self::MacOs
        } else {
            Self::Linux
        }
    }
}

/// The physical client size a content fit takes from the page, if any (`requested`, sent with the
/// page's CSS `content` size).
///
/// Windows: always; WebView2 content arrives in device pixels at the page's ratio. macOS: never.
/// Linux: only when it differs by more than a pixel of rounding from what the CSS size gives at
/// GTK's whole-number `scale`. On KDE at a fractional scale (XWayland, 150%: GTK scale 1, font DPI
/// 144) WebKitGTK draws a CSS pixel 1.5 X pixels wide, so the CSS size times GTK's scale made the
/// window a third too small: Main stayed 1306 x 60 physical px while its content needed 1959 x 90
/// (Linux VM, 1.2.5). The page measures how many physical pixels its CSS pixels really take
/// (PaletteWindow, `measurePaletteDrawRatio`) and sends that size; where it agrees with GTK's scale
/// (100%, 200%) the CSS path is kept, so nothing changes there.
fn content_fit_physical_size(
    platform: ContentFitPlatform,
    requested: Option<tauri::PhysicalSize<u32>>,
    content: (f64, f64),
    scale: f64,
    area: ScreenRect,
) -> Option<tauri::PhysicalSize<u32>> {
    match platform {
        ContentFitPlatform::Windows => requested,
        ContentFitPlatform::MacOs => None,
        ContentFitPlatform::Linux => requested.filter(|page| {
            let (width, height) = palette_fit_math::physical_size_covering(
                panel_window_frame::toolset_logical_size(content, area),
                scale,
            );
            page.width.abs_diff(width) > 1 || page.height.abs_diff(height) > 1
        }),
    }
}

/// The frame a content fit (resize_toolset_window) gives a fixed palette, kept apart from the window
/// so it can be tested; the command then checks the other monitors' grip rails.
///
/// A palette ChemDraft moved to fit a smaller work area starts from the user's saved position
/// (`saved`, physical, read only when fitted), so it returns there once the work area can hold it
/// again (B9); one ChemDraft moved to keep it inside with no saved position (never dragged) starts
/// from where it was before that move, so it returns there too. Then the keep-inside rule
/// ([`panel_window_frame::toolset_position_after_rescale`]) applies, the first of: the rule that
/// moved it before (judged from the user's position at its size from before a rescale, so it stays
/// moved while the grown frame cannot fit there and goes back once it can); the opening rule on its
/// first fit after creation (Windows: a toolbar opens fully on screen); the rescale rule when the
/// fit follows a UI scale change (`rescaled`; a toolbar that grew past its work area moves back
/// inside it, unless it already ran past before it grew). `toolbar` gives the Main toolbar in the
/// work area's logical space, and is asked only when a rule applies. `palette` says whether the
/// palette is the Main toolbar, which a rule also keeps inside horizontally
/// ([`panel_window_frame::fixed_position_after_refit`]), and carries the palette window's
/// visible-frame edges, which the work-area clamp and the rule judge it by. `reach` is the
/// platform's setting of the wide-palette exception to the grip-rail rule ([`WidePaletteReach`]),
/// judged at the size this fit gives the palette, never the one it had before.
#[allow(clippy::too_many_arguments)]
fn plan_toolset_content_fit(
    origin: (i32, i32),
    saved: Option<(i32, i32)>,
    memory: ContentFitMemory,
    rescaled: bool,
    live_size: (u32, u32),
    content: (f64, f64),
    scale: f64,
    area: ScreenRect,
    physical_size: Option<tauri::PhysicalSize<u32>>,
    palette: panel_window_frame::RefitPalette,
    reach: WidePaletteReach,
    toolbar: impl FnOnce() -> Option<ScreenRect>,
) -> ToolsetContentFit {
    let source = saved
        .filter(|_| memory.fitted)
        .or_else(|| {
            memory
                .rescaled
                .filter(|_| memory.fitted)
                .map(|rescale| rescale.position)
        })
        .unwrap_or(origin);
    let mut placement = toolset_content_placement(
        source,
        content,
        scale,
        area,
        physical_size,
        palette.visible_edges(),
    );
    // The clamp above judged the palette by its grip rail. One wider than its work area at the
    // width this fit gives it keeps its place while enough of it is on the area (WidePaletteReach):
    // the Main toolbar dragged left to reach its last tools stays where it was dropped.
    let wide_kept =
        wide_palette_keeps_place(source, &placement, area, palette.visible_edges(), reach);
    if wide_kept {
        placement.position = source;
    }
    let rule = memory
        .rescaled
        .filter(|_| memory.fitted)
        .map(|rescale| rescale.rule)
        .or_else(|| {
            memory
                .opening
                .then_some(panel_window_frame::InsideRule::Opening)
        })
        .or_else(|| rescaled.then_some(panel_window_frame::InsideRule::Rescaled(live_size)));
    let kept_inside = rule.and_then(|rule| {
        // A rescale is judged from where the palette was; an opening from where the work-area
        // clamp puts it.
        let start = match rule {
            panel_window_frame::InsideRule::Rescaled(_) => source,
            panel_window_frame::InsideRule::Opening => placement.position,
        };
        let moved = panel_window_frame::fixed_position_after_refit(
            start,
            rule,
            &placement,
            area,
            toolbar(),
            palette,
        )?;
        let moved = wide_palette_rule_position(wide_kept, placement.position, moved)?;
        placement.position = moved;
        Some(rule)
    });
    ToolsetContentFit {
        source,
        placement,
        kept_inside,
        fitted: memory.fitted,
    }
}

/// Where a keep-inside rule ([`panel_window_frame::fixed_position_after_refit`]) leaves a fixed
/// palette at `kept` that it moved to `moved`, or `None` when nothing then moves. A palette the
/// wide-palette exception keeps (`wide_kept`: wider than its work area, enough of it on the area,
/// [`WidePaletteReach`]) keeps its horizontal place: such a toolbar can never lie fully inside
/// the area, and the user dropped it there to reach its far tools (owner decision, Nov 25; the
/// opening rule would otherwise pull it back to the area's left edge on every relaunch and
/// reopen). Its vertical correction stays. Any other palette takes the rule's move.
fn wide_palette_rule_position(
    wide_kept: bool,
    kept: (i32, i32),
    moved: (i32, i32),
) -> Option<(i32, i32)> {
    let moved = if wide_kept { (kept.0, moved.1) } else { moved };
    (moved != kept).then_some(moved)
}

/// Whether a fixed palette at physical outer `position`, with the client size `placement` gives it
/// (physical, at `placement.scale`, the monitor's), counts as reachable on `area` (that monitor's
/// logical work area) by the wide-palette exception alone ([`ScreenRect::contains_wide_palette_at_scale`]):
/// its visible frame (`edges`) is wider than `area` and enough of it is on it. The content fit then
/// keeps it at `position` where the grip-rail clamp would have moved it.
fn wide_palette_keeps_place(
    position: (i32, i32),
    placement: &panel_window_frame::Placement,
    area: ScreenRect,
    edges: panel_window_frame::VisibleFrameEdges,
    reach: WidePaletteReach,
) -> bool {
    let scale = placement.scale;
    if !scale.is_finite() || scale <= 0.0 {
        return false;
    }
    let (left, right) = edges.span(position.0, placement.size.0);
    let top = i64::from(position.1) + i64::from(edges.top);
    area.contains_wide_palette_at_scale(
        left as f64 / scale,
        top as f64 / scale,
        (right - left) as f64 / scale,
        1.0,
        reach,
    )
}

/// The fit memory after a content fit from the live `origin` and client size: a move made only to
/// fit the work area is remembered as a fit, never saved as the user's position (B9). A keep-inside
/// move also remembers its rule and where it started, so later fits and recoveries start from there.
fn remember_toolset_content_fit(
    memory: &mut toolset_fit::ToolsetFitMemory,
    label: &str,
    fit: &ToolsetContentFit,
    origin: (i32, i32),
    live_size: (u32, u32),
) {
    let plan = toolset_fit::plan_fit(
        fit.placement.position == origin,
        fit.placement.position != fit.source,
        fit.fitted,
    );
    match plan.memory {
        toolset_fit::FitMemoryChange::Keep => {}
        toolset_fit::FitMemoryChange::Forget => memory.forget(label),
        toolset_fit::FitMemoryChange::Record => memory.record(
            label,
            toolset_fit::FittedFrame {
                from: origin,
                to: fit.placement.position,
                from_size: live_size,
                to_size: fit.placement.size,
                tolerance: refit_tolerance(label, fit.kept_inside, fit.placement.scale),
            },
        ),
    }
    if let Some(rule) = fit.kept_inside {
        memory.set_rescaled_from(
            label,
            toolset_fit::RescaledFrom {
                rule,
                position: fit.source,
            },
        );
    }
}

/// Re-apply a palette window's client rectangle to its WebView2 controller after a content fit.
///
/// windows-toolbar-webview-stale-after-text-change (1.2.5, display 200%, Text 125% -> 150% live):
/// the Text toolbar window grew to 1282x268 but its WebView2 content stayed about 1069x224 (the old
/// size), clipping buttons and leaving a blank strip, while the page reported the full innerWidth.
/// Wry resizes the controller from the parent's WM_SIZE with an asynchronous host move; this sets
/// the host window and the controller bounds to the parent's client rect synchronously, then tells
/// WebView2 its parent changed.
///
/// A refresh that fails fails the content fit (toolset_fit::content_fit_result), so the renderer
/// retries the fit rather than verifying a toolbar whose painted content is still clipped.
#[cfg(windows)]
fn refresh_toolset_webview_bounds(webview: &tauri::Webview) -> Result<(), String> {
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClientRect, GetParent, SetWindowPos, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOZORDER,
    };
    let label = webview.label().to_string();
    // with_webview runs the closure before returning when called on the UI thread, as this
    // synchronous command is; the closure reports its result here.
    let reported = std::sync::Arc::new(std::sync::Mutex::new(None));
    let report = std::sync::Arc::clone(&reported);
    if let Err(error) = webview.with_webview(move |platform| {
        let controller = platform.controller();
        let mut host = HWND::default();
        // SAFETY: with_webview runs on the webview's owning UI thread. The controller and the
        // window handles read from it stay in this closure and belong to this live webview; each
        // RECT outlives the call that writes it. These inherent controller methods use wry's
        // existing webview2-com dependency, so no direct crate dependency is needed.
        let result = unsafe {
            controller
                .ParentWindow(&mut host)
                .and_then(|()| GetParent(host))
                .and_then(|parent| {
                    let mut client = RECT::default();
                    GetClientRect(parent, &mut client).map(|()| client)
                })
                .and_then(|client| {
                    let (width, height) = (client.right - client.left, client.bottom - client.top);
                    if width <= 0 || height <= 0 {
                        return Ok(());
                    }
                    SetWindowPos(
                        host,
                        None,
                        0,
                        0,
                        width,
                        height,
                        SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOZORDER,
                    )?;
                    controller.SetBounds(RECT {
                        left: 0,
                        top: 0,
                        right: width,
                        bottom: height,
                    })?;
                    controller.NotifyParentWindowPositionChanged()
                })
        };
        let result = result.map_err(|error| {
            let message = format!("Could not refresh the WebView2 bounds for {label}: {error}");
            eprintln!("{message}");
            message
        });
        *report
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(result);
    }) {
        let message = format!(
            "Could not reach the WebView2 controller for {}: {error}",
            webview.label()
        );
        eprintln!("{message}");
        return Err(message);
    }
    let reported = reported
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .take();
    toolset_fit::webview_refresh_outcome(reported)
}

/// WebView2 only: other webviews follow their window's size natively.
#[cfg(not(windows))]
fn refresh_toolset_webview_bounds(_webview: &tauri::Webview) -> Result<(), String> {
    Ok(())
}

/// Whether a palette's grip rail lies on a physical work area. The rail is sized with the palette
/// window's own scale, which can differ from the monitor's (Windows mixes monitor scales in one
/// virtual desktop). The rail rule alone: every caller now uses
/// [`toolset_reachable_in_physical_work_area`], which adds the wide-palette exception.
#[cfg(test)]
fn toolset_grip_rail_in_physical_work_area(
    position: (i32, i32),
    window_scale: f64,
    area: &tauri::PhysicalRect<i32, u32>,
) -> bool {
    physical_work_area_rect(area).contains_grip_rail_at_scale(
        f64::from(position.0),
        f64::from(position.1),
        window_scale,
    )
}

/// Whether a palette whose visible frame starts at physical `position`, `width` physical pixels
/// wide, can be grabbed on a physical work area: by its grip rail, or by the wide-palette exception
/// with `reach` ([`ScreenRect::contains_palette_reach_at_scale`]). The rail and the minimum visible
/// width are sized with the palette window's own scale.
fn toolset_reachable_in_physical_work_area(
    position: (i32, i32),
    width: f64,
    window_scale: f64,
    area: &tauri::PhysicalRect<i32, u32>,
    reach: WidePaletteReach,
) -> bool {
    physical_work_area_rect(area).contains_palette_reach_at_scale(
        f64::from(position.0),
        f64::from(position.1),
        width,
        window_scale,
        reach,
    )
}

fn physical_work_area_rect(area: &tauri::PhysicalRect<i32, u32>) -> ScreenRect {
    ScreenRect::new(
        f64::from(area.position.x),
        f64::from(area.position.y),
        f64::from(area.size.width),
        f64::from(area.size.height),
    )
}

/// Pre-build the single shared floating tooltip window, hidden. Palettes can't paint a tooltip
/// outside their content-fit windows (same constraint that gives popovers their own window), so
/// all of them share this one: a palette broadcasts text + anchor, the tooltip webview sizes and
/// positions itself, shows, and hides again on the hide broadcast (see PaletteTooltipWindow).
/// Prewarmed by a palette shortly after it paints (prewarm_toolset_tooltip), so the first hover
/// doesn't pay the cold-webview load. The `toolset-` label prefix gives it the palette capability
/// set; it is NOT in the ToolsetWindowDirectory, so the pointer feed never treats it as a hoverable
/// palette.
fn build_toolset_tooltip_window(app: &tauri::AppHandle) -> Result<(), String> {
    if app
        .get_webview_window(TOOLSET_TOOLTIP_WINDOW_LABEL)
        .is_some()
    {
        return Ok(());
    }

    let native_wayland = utility_window::uses_native_wayland(app)?;
    // Linux keeps the tooltip GtkWindow resizable, like the palettes: GTK sizes a non-resizable
    // X11 window from its remembered frame, which left a smaller tooltip in the previous one's
    // frame. Every show pins it with min = max hints instead (show_toolset_tooltip_window).
    #[cfg(target_os = "linux")]
    let native_resizable = true;
    // Only Linux builds use native Wayland, so this stays false on macOS and Windows.
    #[cfg(not(target_os = "linux"))]
    let native_resizable = native_wayland;
    let builder = utility_window_builder(
        WebviewWindowBuilder::new(
            app,
            TOOLSET_TOOLTIP_WINDOW_LABEL,
            WebviewUrl::App("/?window=toolsetTooltip".into()),
        ),
        app,
    )?
    .title("ChemDraft tooltip")
    // The JS side sizes this to the rendered text before every show.
    .inner_size(120.0, 26.0)
    .min_inner_size(16.0, 14.0)
    .accept_first_mouse(false)
    .focusable(false)
    .resizable(native_resizable)
    .decorations(false)
    .skip_taskbar(true)
    .visible(false);
    // Windows: the tooltip background as its first frame. Still shown only by its own reveal.
    let window =
        palette_first_paint::builder_step(builder, palette_first_paint::PaletteWindowKind::Tooltip)
            .build()
            .map_err(|error| error.to_string())?;

    disable_default_context_menus(&window);
    utility_window::prepare(&window, utility_window::Kind::Tooltip, native_wayland)?;
    configure_toolset_utility_window(&window, false)?;
    // Pure chrome: click-through and invisible to hit-testing. Without this, the tooltip appearing
    // under the cursor would win windowNumberAtPoint in the pointer feed, read as "cursor left the
    // palette", hide itself, and flicker.
    //
    // Marshalled: this runs from the async prewarm command on a worker thread, and AppKit is
    // main-thread-only. The pointer is fetched inside the closure because it isn't Send.
    #[cfg(target_os = "macos")]
    {
        let target = window.clone();
        run_on_main_thread_blocking(&window, move || {
            if let Ok(ns_window_ptr) = target.ns_window() {
                if let Some(ns_window) = unsafe { (ns_window_ptr as *mut NSWindow).as_ref() } {
                    ns_window.setIgnoresMouseEvents(true);
                }
            }
        })?;
    }
    #[cfg(windows)]
    window
        .set_ignore_cursor_events(true)
        .map_err(|error| error.to_string())?;
    // tao's set_ignore_cursor_events unwraps the GdkWindow, which a never-shown window does not
    // have yet: the panic aborted the app (it fires inside a GLib callback, which cannot unwind).
    // GTK keeps an input shape set on an unrealized widget and applies it when the window is
    // realized, so set the same 1×1 shape tao would, directly on the GtkWindow.
    #[cfg(target_os = "linux")]
    {
        let target = window.clone();
        run_on_main_thread_blocking(&window, move || {
            use gtk::prelude::WidgetExt;
            let gtk_window = target.gtk_window().map_err(|error| error.to_string())?;
            let region =
                gtk::cairo::Region::create_rectangle(&gtk::cairo::RectangleInt::new(0, 0, 1, 1));
            gtk_window.input_shape_combine_region(Some(&region));
            Ok::<(), String>(())
        })??;
    }
    Ok(())
}

pub(crate) const PALETTE_LABEL_PREFIXES: [&str; 4] = [
    "toolset-core-",
    "toolset-plugin-",
    "toolset-user-",
    "toolset-popover-",
];

#[tauri::command]
fn set_palette_command_hit_boxes(
    window: tauri::WebviewWindow,
    boxes: Vec<panel_window::PaletteCommandHitBox>,
) -> Result<(), String> {
    if !PALETTE_LABEL_PREFIXES
        .iter()
        .any(|prefix| window.label().starts_with(prefix))
    {
        return Err("Expected a tool palette.".into());
    }
    #[cfg(windows)]
    {
        let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
        let (chooser_rects, boxes): (Vec<_>, Vec<_>) =
            boxes.into_iter().partition(|rect| rect.native_chooser);
        log::debug!(target: "chemdraft::windows_activation",
            "set_palette_command_hit_boxes label={} count={} chooser_rects={}",
            window.label(), boxes.len(), chooser_rects.len());
        panel_window::set_palette_command_hit_boxes(hwnd as isize, boxes, chooser_rects);
    }
    #[cfg(not(windows))]
    let _ = boxes;
    Ok(())
}

#[tauri::command]
fn route_toolset_command(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    command_id: String,
    preserve_input_focus: Option<bool>,
    commit: Option<bool>,
    flyout_opening: Option<ToolsetFlyoutOpening>,
    tool_choice: Option<ToolbarToolChoiceClaim>,
) -> Result<(), String> {
    if utility_windows_suspended() && !commit.unwrap_or(false) {
        return Ok(());
    }
    let command_id = command_id.trim();
    if command_id.is_empty() {
        return Err("Toolset command id cannot be empty.".to_string());
    }

    if window.label().starts_with("toolset-popover-") {
        if commit.unwrap_or(false) {
            return Ok(());
        }
        let allowed = match toolset_popover_command_sources().get(window.label()) {
            Some(ToolsetPopoverCommandSource::TextColor) => flyout_opening.is_none(),
            Some(ToolsetPopoverCommandSource::Flyout(current)) => can_dispatch_flyout_command(
                window.is_visible().unwrap_or(false),
                current,
                flyout_opening.as_ref(),
            ),
            None => false,
        };
        if !allowed {
            return Ok(());
        }
    } else if flyout_opening.is_some() {
        return Ok(());
    }

    if let Some(session_id) = flyout_opening
        .as_ref()
        .and_then(|opening| opening.bond_stereo_session_id.clone())
    {
        if matches!(command_id, "geometry" | "flipped" | "keep") {
            app.emit_to(
                MAIN_WINDOW_LABEL,
                "chemdraft://bond-stereo-popover-action",
                serde_json::json!({ "sessionId": session_id, "action": command_id }),
            )
            .map_err(|error| error.to_string())?;
        }
        return Ok(());
    }

    if commit.unwrap_or(false) {
        let main = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .ok_or_else(|| "Main document window is not available.".to_string())?;
        // Shortcut-settle commits retain the event-bus commit's no-focus behavior and
        // delivery while utility windows are suspended (for example by a native prompt).
        return dispatch_dom_toolset_event(
            &main,
            &ToolsetCommandPayload {
                command_id: command_id.to_string(),
            },
            "chemdraft://palette-command-commit",
        );
    }
    // Which control the tool was chosen through reaches the toolbars before the command lands, so
    // the new active tool is credited to it. The toolbar is the sender's own, never the payload's:
    // a popover reaching here dispatches under its verified opening; a palette is looked up by the
    // label Rust recorded when it built the window; any other sender's claim is dropped.
    if let Some(claim) = tool_choice {
        let choice = if window.label().starts_with("toolset-popover-") {
            flyout_opening.as_ref().map(|opening| {
                verified_toolbar_tool_choice(
                    ToolbarToolChoiceSender::Flyout(opening),
                    command_id,
                    claim,
                )
            })
        } else {
            toolset_id_for_window_label(&app, window.label()).map(|toolset_id| {
                verified_toolbar_tool_choice(
                    ToolbarToolChoiceSender::Palette(&toolset_id),
                    command_id,
                    claim,
                )
            })
        };
        if let Some(choice) = choice {
            deliver_toolbar_tool_choice(&app, window.label(), &choice);
        }
    }
    emit_command_to_main(&app, command_id)?;
    // Select changes and clean-number undo update the document while the control
    // keeps the keyboard. Button/background clicks release the lease themselves.
    if panel_window::keeps_palette_focus(
        window.label(),
        panel_window::holds_input_focus(&window) || preserve_input_focus.unwrap_or(false),
    ) {
        return Ok(());
    }
    if let Err(error) = focus_main_document_window_impl(&app, MainWindowFocusMode::Force) {
        eprintln!(
            "Could not refocus ChemDraft document after toolbar command {command_id}: {error}"
        );
    }
    Ok(())
}

// On Windows the clipboard commands are `async` (a worker thread), so a clipboard held by another
// process (OpenClipboard retries for up to 100 ms), a slow source app rendering a format, or a
// large PNG→DIB conversion no longer freezes every window. The Win32 clipboard is per-thread: each
// call opens, uses and closes it on that one worker. macOS keeps these on the main thread, where
// NSPasteboard has always been used.
#[cfg(windows)]
#[tauri::command]
async fn read_clipboard_payload() -> Result<ClipboardReadPayload, String> {
    read_clipboard_payload_impl()
}

#[cfg(not(windows))]
#[tauri::command]
fn read_clipboard_payload() -> Result<ClipboardReadPayload, String> {
    read_clipboard_payload_impl()
}

#[cfg(windows)]
#[tauri::command]
async fn write_clipboard_items(
    app: tauri::AppHandle,
    items: Vec<ClipboardWriteItem>,
) -> Result<ClipboardWriteResult, String> {
    write_clipboard_items_checked(&app, items)
}

#[cfg(not(windows))]
#[tauri::command]
fn write_clipboard_items(
    app: tauri::AppHandle,
    items: Vec<ClipboardWriteItem>,
) -> Result<ClipboardWriteResult, String> {
    write_clipboard_items_checked(&app, items)
}

fn write_clipboard_items_checked(
    app: &tauri::AppHandle,
    items: Vec<ClipboardWriteItem>,
) -> Result<ClipboardWriteResult, String> {
    let (items, warnings) = clipboard_formats::validate_clipboard_items_with_warnings(items)?;
    let mut result = write_clipboard_items_impl(app, &items)?;
    result.warnings.extend(warnings);
    Ok(result)
}

// Retain the legacy IPC signatures pinned by the command-separation test and used by the ignored
// native pasteboard test. All writes, including these compatibility shims, use the one writer.
#[cfg(windows)]
#[tauri::command]
async fn write_clipboard_text_items(
    app: tauri::AppHandle,
    items: Vec<ClipboardWriteTextItem>,
) -> Result<(), String> {
    let items = normalize_clipboard_write_text_items(items)?;
    clipboard_write_succeeded(write_clipboard_items_impl(&app, &items)?)
}

#[cfg(not(windows))]
#[tauri::command]
fn write_clipboard_text_items(
    app: tauri::AppHandle,
    items: Vec<ClipboardWriteTextItem>,
) -> Result<(), String> {
    let items = normalize_clipboard_write_text_items(items)?;
    clipboard_write_succeeded(write_clipboard_items_impl(&app, &items)?)
}

#[cfg(windows)]
#[tauri::command]
async fn write_clipboard_image(app: tauri::AppHandle, png_bytes: Vec<u8>) -> Result<(), String> {
    write_clipboard_image_checked(&app, &png_bytes)
}

#[cfg(not(windows))]
#[tauri::command]
fn write_clipboard_image(app: tauri::AppHandle, png_bytes: Vec<u8>) -> Result<(), String> {
    write_clipboard_image_checked(&app, &png_bytes)
}

fn write_clipboard_image_checked(app: &tauri::AppHandle, png_bytes: &[u8]) -> Result<(), String> {
    use base64::{engine::general_purpose::STANDARD, Engine};

    clipboard_write_succeeded(write_clipboard_items_checked(
        app,
        vec![ClipboardWriteItem {
            r#type: "image/png".to_string(),
            text: None,
            bytes_base64: Some(STANDARD.encode(png_bytes)),
            required: true,
        }],
    )?)
}

fn clipboard_write_succeeded(result: ClipboardWriteResult) -> Result<(), String> {
    if result.ok {
        Ok(())
    } else {
        Err(result
            .failed
            .into_iter()
            .map(|failure| format!("{}: {}", failure.r#type, failure.reason))
            .collect::<Vec<_>>()
            .join("; "))
    }
}

/// The window that owns clipboard writes on Windows. EmptyClipboard with no owner leaves the
/// clipboard ownerless, and every SetClipboardData after it fails.
#[cfg(windows)]
fn clipboard_owner_window(app: &tauri::AppHandle) -> windows_sys::Win32::Foundation::HWND {
    app.get_webview_window(MAIN_WINDOW_LABEL)
        .and_then(|window| window.hwnd().ok())
        .map(|hwnd| hwnd.0 as windows_sys::Win32::Foundation::HWND)
        .unwrap_or(std::ptr::null_mut())
}

fn normalize_clipboard_write_text_items(
    items: Vec<ClipboardWriteTextItem>,
) -> Result<Vec<ValidatedClipboardItem>, String> {
    validate_clipboard_items(
        items
            .into_iter()
            .map(|item| ClipboardWriteItem {
                r#type: item.r#type,
                text: Some(item.text),
                bytes_base64: None,
                required: true,
            })
            .collect(),
    )
}

#[cfg(target_os = "macos")]
fn read_clipboard_payload_impl() -> Result<ClipboardReadPayload, String> {
    let pasteboard = NSPasteboard::generalPasteboard();
    let types = pasteboard
        .types()
        .map(|types| {
            types
                .to_vec()
                .into_iter()
                .map(|pasteboard_type| pasteboard_type.to_string())
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let read_plan = types
        .iter()
        .map(|source| {
            let priority = clipboard_limits::text_read_priority(source);
            let priority = if priority == Some(2) {
                pasteboard
                    .dataForType(&NSString::from_str(source))
                    .as_ref()
                    .map_or(priority, |data| {
                        // SAFETY: immutable retained NSData, inspected only during this call.
                        clipboard_limits::text_priority_with_preview(source, unsafe {
                            data.as_bytes_unchecked()
                        })
                    })
            } else {
                priority
            };
            (source, priority)
        })
        .collect::<Vec<_>>();
    let mut budget = clipboard_limits::ClipboardReadBudget::default();
    let mut text_items = Vec::new();
    let mut image_items = Vec::new();
    let mut skipped_image_items = Vec::new();
    let priorities = read_plan
        .iter()
        .map(|(_, priority)| *priority)
        .collect::<Vec<_>>();
    // Chemistry precedes artwork; plain text, then HTML and RTF follow it, beside a picture too.
    for step in clipboard_limits::clipboard_read_steps(&priorities) {
        let source = match step {
            clipboard_limits::ClipboardReadStep::Pictures => {
                (image_items, skipped_image_items) =
                    clipboard_picture_items(&pasteboard, &types, &mut budget);
                continue;
            }
            clipboard_limits::ClipboardReadStep::Text(index) => read_plan[index].0,
        };
        if let Some(text) = clipboard_text_for_type(
            &pasteboard,
            &NSString::from_str(source),
            &mut budget,
            &text_items,
        ) {
            text_items.push(ClipboardTextItem {
                r#type: source.to_string(),
                text,
            });
        }
    }
    text_items.sort_by_key(|item| types.iter().position(|kind| kind == &item.r#type));

    Ok(ClipboardReadPayload {
        types,
        text_items,
        image_items,
        skipped_image_items,
        skipped_items: budget.skipped_items,
    })
}

#[cfg(target_os = "macos")]
fn clipboard_picture_items(
    pasteboard: &NSPasteboard,
    types: &[String],
    budget: &mut clipboard_limits::ClipboardReadBudget,
) -> (Vec<ClipboardImageItem>, Vec<SkippedClipboardImageItem>) {
    let mut image_items = Vec::new();
    let mut skipped_image_items = Vec::new();
    // Picture flavors bypass the text reader. SVG text is decoded only from these bounded bytes.
    for (sources, output_type) in [
        (&["public.png", "public.tiff"][..], "image/png"),
        (
            &["public.svg-image", "image/svg+xml", "public.svg"][..],
            "image/svg+xml",
        ),
    ] {
        if !image_items.is_empty() {
            break;
        }
        for &source in sources {
            if !types.iter().any(|kind| kind == source) {
                continue;
            }
            let Some(data) = pasteboard.dataForType(&NSString::from_str(source)) else {
                skipped_image_items.push(SkippedClipboardImageItem::new(
                    output_type,
                    0,
                    format!("Could not read {source} clipboard data"),
                ));
                continue;
            };
            let byte_length = data.length();
            let svg = output_type == "image/svg+xml";
            let admission = if svg {
                budget.reserve_svg_allocation(source, byte_length)
            } else {
                budget.reserve(source, byte_length)
            };
            let result = admission.and_then(|()| {
                // SAFETY: NSData is retained and immutable; decode directly without a byte copy.
                let bytes = unsafe { data.as_bytes_unchecked() };
                let item = match source {
                    "public.png" => clipboard_images::png_image_item(bytes),
                    "public.tiff" => clipboard_images::tiff_image_item(bytes),
                    _ => clipboard_images::svg_image_item(bytes, source),
                };
                if svg {
                    budget.release(byte_length);
                }
                let item = item?;
                if svg {
                    budget.reserve(source, item.retained_byte_length())?;
                }
                Ok(item)
            });
            match result {
                Ok(item) => {
                    if !image_items
                        .iter()
                        .any(|item: &ClipboardImageItem| item.r#type == output_type)
                    {
                        image_items.push(item);
                    }
                    break;
                }
                Err(reason) => {
                    // A failed conversion was not kept and must not penalize its fallback.
                    // A refused reservation consumed no bytes in the first place.
                    if !svg
                        && !budget
                            .skipped_items
                            .iter()
                            .any(|item| item.r#type == source)
                    {
                        budget.release(byte_length);
                    }
                    skipped_image_items.push(SkippedClipboardImageItem::new(
                        output_type,
                        byte_length,
                        reason,
                    ));
                }
            }
        }
    }
    (image_items, skipped_image_items)
}

#[cfg(target_os = "macos")]
fn write_clipboard_items_impl(
    _app: &tauri::AppHandle,
    items: &[ValidatedClipboardItem],
) -> Result<ClipboardWriteResult, String> {
    Ok(write_native_clipboard_items(items))
}

#[cfg(target_os = "macos")]
fn write_native_clipboard_items(items: &[ValidatedClipboardItem]) -> ClipboardWriteResult {
    use clipboard_formats::{macos_type_for_payload_type, ClipboardWriteData};
    use objc2_foundation::NSData;

    let pasteboard = NSPasteboard::generalPasteboard();
    pasteboard.clearContents();
    let mut result = ClipboardWriteResult::new();
    for item in items {
        let pasteboard_type = NSString::from_str(macos_type_for_payload_type(&item.r#type));
        let written = match &item.data {
            ClipboardWriteData::Text(text) => {
                let text = NSString::from_str(text);
                if item.r#type == "text/plain" {
                    pasteboard.setString_forType(&text, unsafe { NSPasteboardTypeString })
                } else {
                    pasteboard.setString_forType(&text, &pasteboard_type)
                }
            }
            ClipboardWriteData::Binary(bytes) => {
                pasteboard.setData_forType(Some(&NSData::with_bytes(bytes)), &pasteboard_type)
            }
        };
        result.record(
            item,
            if written {
                Ok(())
            } else {
                Err(format!(
                    "Could not write clipboard data for type {}.",
                    item.r#type
                ))
            },
        );
    }
    result
}

#[cfg(all(test, target_os = "macos"))]
fn write_native_clipboard_text_items(items: Vec<ClipboardWriteTextItem>) -> Result<(), String> {
    let items = normalize_clipboard_write_text_items(items)?;
    clipboard_write_succeeded(write_native_clipboard_items(&items))
}

/// Pasteboard flavors whose bytes are private containers, never directly pasteable text.
/// WebKit's custom-pasteboard-data is a binary blob (length-prefixed origin + type + payload)
/// that any WebKit view — Safari included — leaves behind on copy; "decoding" it produced the
/// CJK-mojibake text objects users saw when pasting between two ChemDraft instances.
// Platform-neutral decoding, shared by the macOS pasteboard reader and the Windows clipboard reader.
#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
const OPAQUE_CLIPBOARD_TYPES: [&str; 4] = [
    "com.apple.WebKit.custom-pasteboard-data",
    "org.webkit.custom-pasteboard-data",
    // Chromium's (WebView2's) equivalents on Windows: a pickled map of custom MIME data, and a
    // frame token.
    "Chromium Web Custom MIME Data Format",
    "Chromium internal source RFH token",
];

#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn is_opaque_clipboard_type(pasteboard_type: &str) -> bool {
    OPAQUE_CLIPBOARD_TYPES.contains(&pasteboard_type)
}

#[cfg(target_os = "macos")]
fn clipboard_text_for_type(
    pasteboard: &NSPasteboard,
    pasteboard_type: &objc2_app_kit::NSPasteboardType,
    budget: &mut clipboard_limits::ClipboardReadBudget,
    admitted: &[ClipboardTextItem],
) -> Option<String> {
    let kind = pasteboard_type.to_string();
    if is_opaque_clipboard_type(&kind) {
        return None;
    }
    clipboard_limits::text_read_priority(&kind)?;

    // AppKit must materialize NSData to expose its length; we cannot prevent that OS-owned
    // allocation, nor any internal NSString conversion it performs. The UTF8String native
    // buffer used by to_string / alias comparison is another unavoidable OS-owned copy.
    // Reserve the native size before copying. Never copy NSData into a Rust Vec or build a second
    // owned Rust text buffer: only the final String crosses into ChemDraft-owned memory.
    let data = pasteboard.dataForType(pasteboard_type);
    let data_length = data.as_ref().map_or(0, |data| data.length());
    if let Some(data) = &data {
        // SAFETY: immutable retained NSData; comparison never copies or retains its pointer.
        if clipboard_limits::is_admitted_text_alias(unsafe { data.as_bytes_unchecked() }, admitted)
        {
            return None;
        }
    }
    let native_text = pasteboard.stringForType(pasteboard_type);
    let utf8_length = native_text
        .as_ref()
        .map(|text| text.lengthOfBytesUsingEncoding(objc2_foundation::NSUTF8StringEncoding));
    if let (Some(text), Some(byte_length)) = (native_text.as_ref(), utf8_length) {
        // Providers may publish an NSString alias without NSData. Check lengths first,
        // then compare whole UTF-8 buffers with one Objective-C conversion per NSString.
        // Never issue characterAtIndex calls per character on a large paste.
        let alias = if admitted.iter().any(|item| item.text.len() == byte_length) {
            let pointer = text.UTF8String();
            !pointer.is_null() && {
                // SAFETY: NSString retains the native UTF-8 buffer for this comparison;
                // lengthOfBytesUsingEncoding excludes the trailing NUL, including interior NULs.
                let bytes =
                    unsafe { std::slice::from_raw_parts(pointer.cast::<u8>(), byte_length) };
                admitted.iter().any(|item| item.text.as_bytes() == bytes)
            }
        } else {
            false
        };
        if alias {
            return None;
        }
    }
    let utf16 = kind.contains("utf16")
        || data.as_ref().is_some_and(|data| {
            // SAFETY: immutable retained NSData; inspect only a bounded encoding prefix.
            let bytes = unsafe { data.as_bytes_unchecked() };
            looks_like_utf16_bytes(&bytes[..bytes.len().min(8192)])
        });
    let reservation = if utf16 {
        let decoded_length = utf8_length.unwrap_or_else(|| {
            data.as_ref().map_or(0, |data| {
                // SAFETY: immutable retained NSData, measured without an owned text allocation.
                clipboard_limits::utf16_utf8_byte_length(unsafe { data.as_bytes_unchecked() })
            })
        });
        budget.reserve_utf16_allocation(&kind, data_length, decoded_length)
    } else {
        budget.reserve(&kind, data_length).map(|()| data_length)
    };
    let reserved = match reservation {
        Ok(reserved) => reserved,
        Err(_) => {
            if let Some(data) = &data {
                // SAFETY: immutable retained NSData used only for a bounded preview.
                budget.mark_chemistry(&kind, unsafe { data.as_bytes_unchecked() });
            }
            return None;
        }
    };
    if let Some(text) = native_text {
        let byte_length = text.lengthOfBytesUsingEncoding(objc2_foundation::NSUTF8StringEncoding);
        if byte_length > 0 {
            // Replace the native-size reservation before allocating the final UTF-8 String.
            budget.release(reserved);
            if budget.reserve(&kind, byte_length).is_err() {
                if let Some(data) = &data {
                    // SAFETY: immutable retained NSData used only for a bounded preview.
                    budget.mark_chemistry(&kind, unsafe { data.as_bytes_unchecked() });
                }
                return None;
            }
            return Some(text.to_string());
        }
    }

    // SAFETY: immutable NSData remains retained for the entire borrowed decode.
    let text = data
        .as_ref()
        .and_then(|data| decode_clipboard_text_bytes(unsafe { data.as_bytes_unchecked() }));
    budget.release(reserved);
    let text = text?;
    if budget.reserve(&kind, text.len()).is_err() {
        budget.mark_chemistry(&kind, text.as_bytes());
        return None;
    }
    Some(text)
}

#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn decode_clipboard_text_bytes(bytes: &[u8]) -> Option<String> {
    if bytes.is_empty() {
        return None;
    }

    if looks_like_utf16_bytes(bytes) {
        if let Some(text) = decode_utf16_bytes(bytes) {
            return Some(text);
        }
    }

    if let Ok(text) = std::str::from_utf8(bytes) {
        // ChemDraw-style flavors end in a C-string terminator; strip it. An INTERIOR null is
        // different — text never contains one, so its presence means these bytes are binary.
        let text = text.trim_end_matches('\0');
        if !text.is_empty() && !text.contains('\0') {
            return Some(text.to_string());
        }
    }

    decode_utf16_bytes(bytes)
}

#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn looks_like_utf16_bytes(bytes: &[u8]) -> bool {
    if bytes.starts_with(&[0xfe, 0xff]) || bytes.starts_with(&[0xff, 0xfe]) {
        return true;
    }

    if bytes.len() < 4 {
        return false;
    }

    let null_count = bytes.iter().filter(|byte| **byte == 0).count();
    null_count * 4 >= bytes.len()
}

#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn decode_utf16_bytes(bytes: &[u8]) -> Option<String> {
    if let Some(content) = bytes.strip_prefix(&[0xfe, 0xff]) {
        return decode_utf16_units(content, true);
    }
    if let Some(content) = bytes.strip_prefix(&[0xff, 0xfe]) {
        return decode_utf16_units(content, false);
    }

    // Without a BOM, only accept byte patterns real UTF-16 text actually has. Two shapes are
    // legitimate: mostly-Latin/mixed text puts a null in nearly every unit, concentrated on one
    // parity (that parity is the high-byte position, which tells us the endianness); mostly-CJK
    // or other wide-script text puts a null in almost NONE of its units on either parity, since
    // those code points' high bytes are non-zero — so a low null density on BOTH parities is just
    // as real a signal as a lopsided one, it just can't tell us the endianness by itself. Binary
    // blobs (plists, CDX, image headers) fall in neither bucket: they scatter a meaningful number
    // of nulls across both parities in comparable amounts.
    let pair_count = bytes.len() / 2;
    if pair_count == 0 {
        return None;
    }
    let even_nulls = bytes.iter().step_by(2).filter(|byte| **byte == 0).count();
    let odd_nulls = bytes
        .iter()
        .skip(1)
        .step_by(2)
        .filter(|byte| **byte == 0)
        .count();
    let (dominant, other, dominant_is_big_endian) = if even_nulls >= odd_nulls {
        (even_nulls, odd_nulls, true)
    } else {
        (odd_nulls, even_nulls, false)
    };

    if dominant * 2 >= pair_count && other * 8 <= pair_count {
        return decode_utf16_units(bytes, dominant_is_big_endian);
    }
    if (even_nulls + odd_nulls) * 8 <= pair_count {
        // Nulls are too sparse on both sides to reveal which parity is the high byte from
        // content alone. Byte-swapped CJK often decodes to SOME other real (non-control) script
        // rather than failing outright, so "try both, take whichever passes" would silently
        // prefer whichever order happens first even when it's wrong — try this platform's native
        // order (macOS pasteboard UTF-16 without a BOM is little-endian) first, and only fall
        // back to big-endian, which a non-native source could still have written. This is the
        // decoder's lowest-confidence path (short binary payloads can decode into valid-looking
        // units), so its results get extra scrutiny beyond the ordinary plausibility filter.
        return decode_utf16_units(bytes, false)
            .filter(|text| utf16_sparse_text_is_convincing(text))
            .or_else(|| {
                decode_utf16_units(bytes, true).filter(|text| utf16_sparse_text_is_convincing(text))
            });
    }
    None
}

/// Extra scrutiny for the no-BOM sparse-null path only: real prose and chemistry text never
/// contains private-use or noncharacter code points, while binary bytes and byte-swapped UTF-16
/// frequently decode into exactly those ranges. (BOM'd and null-parity-detected payloads skip
/// this — their encoding evidence is strong enough that PUA glyphs, e.g. icon fonts, pass.)
#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn utf16_sparse_text_is_convincing(text: &str) -> bool {
    text.chars().all(|character| {
        let code_point = character as u32;
        let private_use = (0xe000..=0xf8ff).contains(&code_point)
            || (0xf0000..=0xffffd).contains(&code_point)
            || (0x100000..=0x10fffd).contains(&code_point);
        let noncharacter =
            (0xfdd0..=0xfdef).contains(&code_point) || (code_point & 0xfffe) == 0xfffe;
        !private_use && !noncharacter
    })
}

#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn decode_utf16_units(content: &[u8], big_endian: bool) -> Option<String> {
    if content.len() < 2 || !content.len().is_multiple_of(2) {
        return None;
    }

    let units = content.chunks_exact(2).map(|chunk| {
        if big_endian {
            u16::from_be_bytes([chunk[0], chunk[1]])
        } else {
            u16::from_le_bytes([chunk[0], chunk[1]])
        }
    });
    char::decode_utf16(units)
        .collect::<Result<String, _>>()
        .ok()
        .filter(|text| !text.is_empty() && text_is_plausible_clipboard_text(text))
}

/// Rejects strings that only a mis-decode produces: control characters (beyond whitespace)
/// and replacement characters never occur in text a user meant to paste, while every
/// legitimate UTF-16 clipboard payload (molfiles, CDXML, SMILES, prose) is clean of them.
#[cfg_attr(
    not(any(target_os = "macos", windows, target_os = "linux")),
    allow(dead_code)
)]
fn text_is_plausible_clipboard_text(text: &str) -> bool {
    text.chars().all(|character| {
        character == '\t'
            || character == '\n'
            || character == '\r'
            || character == '\u{0c}'
            || (character != '\u{fffd}' && !character.is_control())
    })
}

#[cfg(windows)]
fn read_clipboard_payload_impl() -> Result<ClipboardReadPayload, String> {
    windows_clipboard::native::read_payload()
}

#[cfg(windows)]
fn write_clipboard_items_impl(
    app: &tauri::AppHandle,
    items: &[ValidatedClipboardItem],
) -> Result<ClipboardWriteResult, String> {
    windows_clipboard::native::write_items(clipboard_owner_window(app), items)
}

#[cfg(target_os = "linux")]
fn read_clipboard_payload_impl() -> Result<ClipboardReadPayload, String> {
    linux_clipboard::read_payload()
}

#[cfg(target_os = "linux")]
fn write_clipboard_items_impl(
    _app: &tauri::AppHandle,
    items: &[ValidatedClipboardItem],
) -> Result<ClipboardWriteResult, String> {
    Ok(linux_clipboard::write_items(items))
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
fn read_clipboard_payload_impl() -> Result<ClipboardReadPayload, String> {
    Ok(ClipboardReadPayload {
        types: Vec::new(),
        text_items: Vec::new(),
        image_items: Vec::new(),
        skipped_image_items: Vec::new(),
        skipped_items: Vec::new(),
    })
}

#[cfg(not(any(target_os = "macos", windows, target_os = "linux")))]
fn write_clipboard_items_impl(
    _app: &tauri::AppHandle,
    _items: &[ValidatedClipboardItem],
) -> Result<ClipboardWriteResult, String> {
    Err("Native clipboard writes are only implemented for macOS, Windows and Linux.".to_string())
}

#[tauri::command]
async fn toggle_spin3d_debugger_window(app: tauri::AppHandle) -> Result<(), String> {
    let _creation = lock_window_creation()?;
    if let Some(window) = app.get_webview_window(SPIN3D_DEBUGGER_WINDOW_LABEL) {
        if toggle_should_hide(&window) {
            return window.hide().map_err(|error| error.to_string());
        }
    }

    ensure_spin3d_debugger_window(&app).map(|_| ())
}

/// Whether the 3D Debugger toggle should hide its window (otherwise it is shown and
/// brought forward).
///
/// macOS and Linux keep the original rule: a visible window is hidden. On Windows a visible window
/// can be out of sight — behind the document, which is where it lands as soon as the document is
/// clicked — and hiding it then made Ctrl+, look like it did nothing. Focus can't tell the cases
/// apart (the toggle always arrives from the document's menu or keyboard, so the document is always
/// the focused window), so Windows asks whether the document window covers it instead.
fn toggle_should_hide<R: Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    #[cfg(windows)]
    {
        toggle_hides_window(
            window.is_visible().unwrap_or(false),
            window.is_minimized().unwrap_or(false),
            window_is_covered_by_document(window),
        )
    }
    #[cfg(not(windows))]
    {
        window.is_visible().unwrap_or(false)
    }
}

/// The platform-neutral core of [`toggle_should_hide`] on Windows: only a window the user can
/// actually see is hidden.
#[cfg_attr(not(windows), allow(dead_code))]
fn toggle_hides_window(visible: bool, minimized: bool, covered_by_document: bool) -> bool {
    visible && !minimized && !covered_by_document
}

/// Whether two `(left, top, right, bottom)` rectangles overlap (touching edges don't).
#[cfg_attr(not(windows), allow(dead_code))]
fn rects_overlap(a: (i32, i32, i32, i32), b: (i32, i32, i32, i32)) -> bool {
    a.0 < b.2 && b.0 < a.2 && a.1 < b.3 && b.1 < a.3
}

/// True when the document window is above `window` in z-order and overlaps it.
#[cfg(windows)]
fn window_is_covered_by_document<R: Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindow, GetWindowRect, GW_HWNDPREV};

    let Some(main) = window.app_handle().get_webview_window(MAIN_WINDOW_LABEL) else {
        return false;
    };
    let (Ok(main_hwnd), Ok(target_hwnd)) = (main.hwnd(), window.hwnd()) else {
        return false;
    };
    let main_hwnd = main_hwnd.0 as windows_sys::Win32::Foundation::HWND;
    let target_hwnd = target_hwnd.0 as windows_sys::Win32::Foundation::HWND;

    // Walk up from the document; meeting the target means the target is above it.
    let mut above = main_hwnd;
    loop {
        // SAFETY: GetWindow only reads the window manager's z-order list.
        above = unsafe { GetWindow(above, GW_HWNDPREV) };
        if above.is_null() {
            break;
        }
        if above == target_hwnd {
            return false;
        }
    }

    let mut main_rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    let mut target_rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    // SAFETY: both handles are live Tauri windows; the RECTs are valid out-pointers.
    let read = unsafe {
        GetWindowRect(main_hwnd, &mut main_rect) != 0
            && GetWindowRect(target_hwnd, &mut target_rect) != 0
    };
    read && rects_overlap(
        (
            main_rect.left,
            main_rect.top,
            main_rect.right,
            main_rect.bottom,
        ),
        (
            target_rect.left,
            target_rect.top,
            target_rect.right,
            target_rect.bottom,
        ),
    )
}

fn ensure_spin3d_debugger_window<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<tauri::WebviewWindow<R>, String> {
    if let Some(window) = app.get_webview_window(SPIN3D_DEBUGGER_WINDOW_LABEL) {
        window.show().map_err(|error| error.to_string())?;
        window.unminimize().map_err(|error| error.to_string())?;
        window.set_focus().map_err(|error| error.to_string())?;
        return Ok(window);
    }

    let window = WebviewWindowBuilder::new(
        app,
        spin3d_debugger_window_label(),
        WebviewUrl::App(spin3d_debugger_window_route().into()),
    )
    .title("ChemDraft 3D Debugger")
    .inner_size(720.0, 460.0)
    .min_inner_size(520.0, 320.0)
    .resizable(true)
    .accept_first_mouse(true)
    .visible(true)
    .center()
    .build()
    .map_err(|error| error.to_string())?;
    disable_default_context_menus(&window);
    Ok(window)
}

fn spin3d_debugger_window_label() -> &'static str {
    SPIN3D_DEBUGGER_WINDOW_LABEL
}

fn spin3d_debugger_window_route() -> &'static str {
    SPIN3D_DEBUGGER_WINDOW_ROUTE
}

#[tauri::command]
async fn toggle_preferences_window(
    app: tauri::AppHandle,
    keyboard: Option<bool>,
) -> Result<(), String> {
    let _creation = lock_window_creation()?;
    ensure_preferences_window(&app, keyboard.unwrap_or(false)).map(|_| ())
}

fn ensure_preferences_window<R: Runtime>(
    app: &tauri::AppHandle<R>,
    keyboard: bool,
) -> Result<tauri::WebviewWindow<R>, String> {
    let target = app.clone();
    with_preferences_owner_restored(
        || {
            run_on_main_thread_blocking(app, move || {
                restore_preferences_owner_if_needed(
                    quit_in_progress(),
                    utility_windows_suspended(),
                    || {
                        let owner = target
                            .get_webview_window(MAIN_WINDOW_LABEL)
                            .ok_or("Main document window is not available.")?;
                        Ok((
                            owner.is_minimized().map_err(|error| error.to_string())?,
                            owner.is_visible().map_err(|error| error.to_string())?,
                        ))
                    },
                    || {
                        focus_main_document_window_impl(
                            &target,
                            MainWindowFocusMode::RestoreForPreferences,
                        )
                        .map(|_| ())
                    },
                )
            })
            .map_err(|error| format!("Could not restore document for Preferences: {error}"))
            .and_then(|result| result)
        },
        || create_or_raise_preferences_window(app, keyboard),
    )
}

/// Placement needs the restored document's monitor/frame, and Windows hides owned windows while
/// their owner is minimized. Complete restoration before either the create or retained reveal path.
fn with_preferences_owner_restored<T>(
    restore_owner: impl FnOnce() -> Result<(), String>,
    create_or_raise: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    restore_owner()?;
    create_or_raise()
}

fn preferences_owner_needs_restoration(minimized: bool, visible: bool) -> bool {
    minimized || !visible
}

/// Main-thread-only in production. Leave visible documents in their current stacking order;
/// suspended reveals continue through the shared dialog path, which defers them until release.
fn restore_preferences_owner_if_needed(
    quitting: bool,
    utilities_suspended: bool,
    owner_state: impl FnOnce() -> Result<(bool, bool), String>,
    restore_owner: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if quitting {
        return Err(QUITTING_WINDOW_REFUSAL.to_string());
    }
    if utilities_suspended {
        return Ok(());
    }
    let restore_error = |error| format!("Could not restore document for Preferences: {error}");
    let (minimized, visible) = owner_state().map_err(restore_error)?;
    if preferences_owner_needs_restoration(minimized, visible) {
        restore_owner().map_err(restore_error)?;
    }
    Ok(())
}

fn create_or_raise_preferences_window<R: Runtime>(
    app: &tauri::AppHandle<R>,
    keyboard: bool,
) -> Result<tauri::WebviewWindow<R>, String> {
    if let Some(window) = app.get_webview_window(PREFERENCES_WINDOW_LABEL) {
        let target = window.clone();
        run_on_main_thread_blocking(&window, move || dialog_windows::show_preferences(&target))
            .and_then(|result| result)?;
        if keyboard {
            window
                .eval("location.hash = 'keyboard'")
                .map_err(|error| error.to_string())?;
        }
        return Ok(window);
    }
    let owner = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or("Unknown dialog owner")?;

    dialog_windows::prepare_preferences();
    let builder = WebviewWindowBuilder::new(
        app,
        PREFERENCES_WINDOW_LABEL,
        WebviewUrl::App(if keyboard {
            format!("{PREFERENCES_WINDOW_ROUTE}#keyboard").into()
        } else {
            PREFERENCES_WINDOW_ROUTE.into()
        }),
    )
    .title("ChemDraft Preferences")
    .inner_size(640.0, 600.0)
    .min_inner_size(360.0, 180.0)
    .resizable(true)
    .maximizable(false)
    .minimizable(false)
    .focused(false)
    .skip_taskbar(true)
    .accept_first_mouse(true)
    .visible(false);
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(dialog_windows::macos_dialog_title_bar_style());
    #[cfg(not(target_os = "macos"))]
    let builder = builder;
    #[cfg(windows)]
    let builder = builder.parent(&owner).map_err(|error| error.to_string())?;
    #[cfg(not(windows))]
    let builder = {
        let _ = owner;
        builder
    };
    let window = builder.build().map_err(|error| error.to_string())?;
    disable_default_context_menus(&window);
    Ok(window)
}

#[tauri::command]
fn agent_bridge_status() -> AgentBridgeStatus {
    let env_value = std::env::var(AGENT_BRIDGE_ENV_VAR).ok();
    // `args_os`, not `args`: `std::env::args()` panics on an argument that is not valid Unicode,
    // and this runs first in `run()`, so opening a Linux file whose name is not UTF-8 killed the
    // launch ("called `Result::unwrap()` on an `Err` value") before the startup code could refuse
    // that path with its message.
    agent_bridge_status_from(env_value.as_deref(), std::env::args_os())
}

#[tauri::command]
fn palette_focus_diagnostic(window: tauri::WebviewWindow, line: String) -> Result<(), String> {
    if !agent_bridge_status().enabled {
        return Ok(());
    }
    let label = window.label();
    if label != "main" && !(label.starts_with("toolset-") && is_input_focus_window_label(label)) {
        return Err("Palette diagnostics require a document or tool palette window.".into());
    }
    let line: String = line
        .chars()
        .take(500)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    palette_focus_log(format_args!("{line}"));
    Ok(())
}

// Diagnostics share the existing bridge gate; no separate flag.
fn palette_focus_log(message: std::fmt::Arguments<'_>) {
    if agent_bridge_status().enabled {
        eprintln!("[palette-focus] {message}");
    }
}

// Opt-in switch for the one `linux-acquire` line per field click, and for the palette placement
// lines (`palette_frame_log`). CI's Linux smoke and tester reports need them without the agent
// bridge, which would change what the smoke tests. Read at run time, so release builds honor it.
const PALETTE_FOCUS_LOG_ENV_VAR: &str = "CHEMDRAFT_PALETTE_FOCUS_LOG";

fn palette_focus_env_log_enabled() -> bool {
    palette_focus_log_value_enabled(std::env::var(PALETTE_FOCUS_LOG_ENV_VAR).ok().as_deref())
}

fn palette_focus_log_value_enabled(value: Option<&str>) -> bool {
    value == Some("1")
}

#[cfg(target_os = "linux")]
fn palette_focus_acquire_log(message: std::fmt::Arguments<'_>) {
    if agent_bridge_status().enabled || palette_focus_env_log_enabled() {
        eprintln!("[palette-focus] {message}");
    }
}

/// Whether `palette_frame_log` writes: only with CHEMDRAFT_PALETTE_FOCUS_LOG=1. Callers that must
/// measure something extra for a line check this first, so the measurement costs nothing when off.
fn palette_frame_log_enabled() -> bool {
    palette_focus_env_log_enabled()
}

/// When the first palette-frame line was written. Every line ends with the milliseconds since then,
/// so the time between a show, the window manager's placement and a save can be read off the log.
static PALETTE_FRAME_LOG_START: std::sync::LazyLock<std::time::Instant> =
    std::sync::LazyLock::new(std::time::Instant::now);

/// One line per palette move on a restore or re-show (a dialog ending, View ▸ Toolbars, a window
/// manager placement): which path, the frame it read, the fit memory, whether the title strip was
/// reachable, and the old and new position, then `t=<ms>`. Off by default.
fn palette_frame_log(message: std::fmt::Arguments<'_>) {
    if palette_frame_log_enabled() {
        eprintln!(
            "[palette-frame] {message} t={}ms",
            PALETTE_FRAME_LOG_START.elapsed().as_millis()
        );
    }
}

/// Linux: one `scale` line per call with every scale a palette's frame depends on (only with
/// CHEMDRAFT_PALETTE_FOCUS_LOG=1). On KDE XWayland at 150% palettes opened at 1x frames around
/// 1.5x content, and positions saved there came back multiplied by 1.5 (Linux VM, 1.2.3). Tao's
/// window and monitor scales on Linux are GDK's integer scale (tao window.rs, monitor.rs), and
/// ChemDraft sizes and saves frames by them; nothing here reads a fractional scale. This line shows
/// what GDK, GTK's font DPI and WebKitGTK each report, next to the frame, so the next run shows
/// which of them the 1.5 comes from. Read on the main thread, after `detail` (the caller's own
/// figures) was taken.
#[cfg(target_os = "linux")]
fn palette_scale_log<R: Runtime>(webview: &tauri::Webview<R>, path: &'static str, detail: String) {
    let window = webview.window();
    let _ = webview.with_webview(move |platform| {
        use gtk::prelude::{GtkSettingsExt, WidgetExt};
        use webkit2gtk::WebViewExt;

        let view = platform.inner();
        let label = window.label();
        let tao_window_scale = window.scale_factor().ok();
        let monitor = monitor_query::current_monitor(&window).ok().flatten();
        let tao_monitor_scale = monitor.as_ref().map(tauri::Monitor::scale_factor);
        let bounds = monitor.as_ref().map(|monitor| {
            let (position, size) = (monitor.position(), monitor.size());
            (position.x, position.y, size.width, size.height)
        });
        let work_area = monitor.as_ref().map(|monitor| {
            let area = monitor_query::work_area(monitor);
            (
                area.position.x,
                area.position.y,
                area.size.width,
                area.size.height,
            )
        });
        let gdk_window_scale = window.gtk_window().ok().map(|native| native.scale_factor());
        let webview_widget_scale = view.scale_factor();
        let webview_zoom = view.zoom_level();
        // GTK keeps the Xft DPI in 1024ths of a dot per inch: 96 is 1x, 144 is 1.5x.
        let xft_dpi =
            gtk::Settings::default().map(|settings| f64::from(settings.gtk_xft_dpi()) / 1024.0);
        let gdk_scale = std::env::var("GDK_SCALE").ok();
        let gdk_dpi_scale = std::env::var("GDK_DPI_SCALE").ok();
        let outer_position = window
            .outer_position()
            .ok()
            .map(|position| (position.x, position.y));
        let outer_size = window
            .outer_size()
            .ok()
            .map(|size| (size.width, size.height));
        let inner_size = window
            .inner_size()
            .ok()
            .map(|size| (size.width, size.height));
        palette_frame_log(format_args!(
            "scale label={label} path={path} {detail} tao_window_scale={tao_window_scale:?} \
             tao_monitor_scale={tao_monitor_scale:?} gdk_window_scale={gdk_window_scale:?} \
             webview_widget_scale={webview_widget_scale} webview_zoom={webview_zoom} \
             xft_dpi={xft_dpi:?} GDK_SCALE={gdk_scale:?} GDK_DPI_SCALE={gdk_dpi_scale:?} \
             monitor={bounds:?} work_area={work_area:?} outer_position={outer_position:?} \
             outer_size={outer_size:?} inner_size={inner_size:?}"
        ));
    });
}

fn agent_bridge_status_from<I, S>(env_value: Option<&str>, args: I) -> AgentBridgeStatus
where
    I: IntoIterator<Item = S>,
    S: AsRef<std::ffi::OsStr>,
{
    let source = if agent_bridge_flag_enabled(env_value) {
        "environment"
    } else if args
        .into_iter()
        .any(|arg| arg.as_ref() == std::ffi::OsStr::new(AGENT_BRIDGE_CLI_ARG))
    {
        "argument"
    } else {
        "disabled"
    };

    AgentBridgeStatus {
        enabled: source != "disabled",
        source: source.to_string(),
        env_var: AGENT_BRIDGE_ENV_VAR.to_string(),
        cli_arg: AGENT_BRIDGE_CLI_ARG.to_string(),
    }
}

fn agent_bridge_flag_enabled(value: Option<&str>) -> bool {
    matches!(
        value.map(|value| value.trim().to_ascii_lowercase()),
        Some(value) if matches!(value.as_str(), "1" | "true" | "yes" | "on" | "enabled")
    )
}

/// `diagnostic` carries the webview's half of the Interactive 3D log (session phases and how each
/// press on the 3D view was routed). It rides on this command because the app's command set is fixed
/// by its ACL; the webview sends it only when the status said the log is on.
#[tauri::command]
fn engine3d_status(diagnostic: Option<String>) -> Engine3dStatus {
    if let Some(line) = diagnostic {
        engine3d_log(format_args!("webview: {}", engine3d_log_text(&line)));
    }
    let target_triple = engine3d_target_triple();
    Engine3dStatus {
        available: engine3d_rules::interactive3d_available_for_target(target_triple),
        protocol_version: ENGINE3D_PROTOCOL_VERSION,
        target_triple: target_triple.to_string(),
        log_enabled: engine3d_log_enabled(),
        switches: engine3d_rules::engine3d_switches_from(|name| std::env::var(name).ok()),
    }
}

/// Interactive 3D runs on the built-in WebAssembly module, offered on every build target but the
/// ones `interactive3d_available_for_target` leaves out. Such a build cannot gain it while it runs,
/// so the Structure menu leaves the item out instead of showing it disabled (AGENTS.md §10). The
/// webview applies the same answer to toolbars and the gallery (`sessionUnavailableCommandIds`).
fn interactive3d_menu_item_shown() -> bool {
    engine3d_rules::interactive3d_available_for_target(engine3d_target_triple())
}

fn engine3d_log_enabled() -> bool {
    static ENABLED: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
    *ENABLED.get_or_init(|| {
        engine3d_log_flag_enabled(std::env::var(ENGINE3D_LOG_ENV_VAR).ok().as_deref())
    })
}

fn engine3d_log_flag_enabled(value: Option<&str>) -> bool {
    value.is_some_and(|value| value.trim() == "1")
}

/// One line of the opt-in Interactive 3D diagnostic: the webview's session phases and press
/// routing, sent on `engine3d_status`. The tester reads it to tell "no input reached the 3D view"
/// from "the engine never answered" from "the answer never reached the view".
///
/// Best effort: `eprintln!` panics when stderr rejects the write, which would fail the command.
fn engine3d_log(message: std::fmt::Arguments<'_>) {
    if engine3d_log_enabled() {
        let _ = writeln!(std::io::stderr(), "[engine3d] {message}");
    }
}

/// Untrusted text for one log line: control characters become spaces and it stops at 300 chars.
fn engine3d_log_text(text: &str) -> String {
    engine3d_log_bounded(text, 300)
}

fn engine3d_log_bounded(text: &str, limit: usize) -> String {
    text.chars()
        .take(limit)
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect()
}

fn engine3d_target_triple() -> &'static str {
    if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
        "aarch64-apple-darwin"
    } else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
        "x86_64-apple-darwin"
    } else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
        "x86_64-pc-windows-msvc"
    } else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
        "x86_64-unknown-linux-gnu"
    } else if cfg!(all(target_os = "linux", target_arch = "aarch64")) {
        "aarch64-unknown-linux-gnu"
    } else {
        "unknown"
    }
}

// Receipts travel on the same document-window IPC as the destructive drain. A receipt call
// never drains the next batch, which may still be waiting for its queue-change notification.
#[cfg(target_os = "macos")]
#[tauri::command]
fn take_pending_open_document(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, PendingOpenDocument>,
    confirmation: Option<macos_single_instance::OpenConfirmation>,
) -> Result<Vec<NativeOpenDocumentPayload>, String> {
    if !is_document_window(window.label()) {
        return Err("Only the document window can take or confirm file opens.".into());
    }
    if let Some(confirmation) = confirmation {
        macos_single_instance::renderer_consumed(
            window.app_handle(),
            confirmation.receipt,
            confirmation.opened,
        );
        return Ok(Vec::new());
    }
    state.drain()
}

#[cfg(not(target_os = "macos"))]
#[tauri::command]
fn take_pending_open_document(
    state: tauri::State<'_, PendingOpenDocument>,
) -> Result<Vec<NativeOpenDocumentPayload>, String> {
    state.drain()
}

/// Tauri restart cannot be prevented (ExitRequestApi::prevent_exit ignores RESTART_EXIT_CODE).
/// Keep updater/relaunch behavior and the existing Windows exit handling unchanged.
fn should_flush_exit_request(is_macos: bool, code: Option<i32>, quitting: bool) -> bool {
    is_macos && !quitting && code != Some(tauri::RESTART_EXIT_CODE)
}

struct QuitMenuItem {
    command_id: &'static str,
    label: &'static str,
    accelerator: Option<&'static str>,
}

fn quit_menu_item_spec(is_macos: bool) -> QuitMenuItem {
    QuitMenuItem {
        command_id: APP_QUIT_COMMAND_ID,
        label: if is_macos { "Quit ChemDraft" } else { "Exit" },
        accelerator: if is_macos { Some("CmdOrCtrl+Q") } else { None },
    }
}

/// Custom on both platforms: predefined Quit ends the loop before the webview can flush.
fn quit_menu_item<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<MenuItem<R>> {
    let item = quit_menu_item_spec(cfg!(target_os = "macos"));
    MenuItem::with_id(app, item.command_id, item.label, true, item.accelerator)
}

/// A routed Edit-menu history item: command id, label, and accelerator.
struct EditHistoryMenuItem {
    command_id: &'static str,
    label: &'static str,
    accelerator: &'static str,
}

/// Edit ▸ Undo / Redo, in menu order. Routed rather than AppKit-predefined: the predefined items send
/// undo: to the webview's text undo manager, which never reaches the drawing's history.
const EDIT_HISTORY_MENU_ITEMS: [EditHistoryMenuItem; 2] = [
    EditHistoryMenuItem {
        command_id: "edit.undo",
        label: "Undo",
        accelerator: "CmdOrCtrl+Z",
    },
    EditHistoryMenuItem {
        command_id: "edit.redo",
        label: "Redo",
        accelerator: "CmdOrCtrl+Shift+Z",
    },
];

/// Defaults use the platform editing selectors. A customized row routes its new
/// shortcut or menu click to the same editing operation through the focused webview.
fn clipboard_edit_menu_item<R: Runtime>(
    app: &tauri::AppHandle<R>,
    command_id: &str,
) -> tauri::Result<Box<dyn tauri::menu::IsMenuItem<R>>> {
    let label = match command_id {
        "clipboard.cut" => "Cut",
        "clipboard.copy" => "Copy",
        _ => "Paste",
    };
    let custom = custom_menu_shortcut(app, command_id);
    if custom.is_some() || cfg!(target_os = "linux") {
        return Ok(Box::new(MenuItem::with_id(
            app,
            command_id,
            label,
            true,
            custom.flatten(),
        )?));
    }
    Ok(match command_id {
        "clipboard.cut" => Box::new(PredefinedMenuItem::cut(app, None)?),
        "clipboard.copy" => Box::new(PredefinedMenuItem::copy(app, None)?),
        _ => Box::new(PredefinedMenuItem::paste(app, None)?),
    })
}

fn edit_history_menu_item<R: Runtime>(
    app: &tauri::AppHandle<R>,
    item: &EditHistoryMenuItem,
) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(
        app,
        item.command_id,
        item.label,
        true,
        native_menu_shortcut(app, item.command_id, item.accelerator),
    )
}

fn is_edit_history_command(command_id: &str) -> bool {
    EDIT_HISTORY_MENU_ITEMS
        .iter()
        .any(|item| item.command_id == command_id)
}

#[cfg(target_os = "linux")]
fn native_clipboard_edit_command(command_id: &str) -> Option<&'static std::ffi::CStr> {
    match command_id {
        "clipboard.cut" => Some(c"Cut"),
        "clipboard.copy" => Some(c"Copy"),
        "clipboard.paste" => Some(c"Paste"),
        _ => None,
    }
}

#[cfg(not(target_os = "linux"))]
fn native_clipboard_edit_command(_command_id: &str) -> Option<&'static std::ffi::CStr> {
    None
}

fn is_clipboard_edit_menu_command(id: &str) -> bool {
    matches!(id, "clipboard.cut" | "clipboard.copy" | "clipboard.paste")
}

/// Which window a routed menu command is delivered to. Everything goes to the main document window,
/// except text editing actions, which follow the key window. The secondary window forwards
/// history commands to the main window itself
/// when it has no text field focused (`installSecondaryWindowEditHistory` in the webview).
fn menu_command_target_label<'a>(command_id: &str, focused_label: Option<&'a str>) -> &'a str {
    match focused_label {
        Some(label)
            if is_edit_history_command(command_id)
                || command_id == "edit.selectAll"
                || native_clipboard_edit_command(command_id).is_some() =>
        {
            label
        }
        _ => MAIN_WINDOW_LABEL,
    }
}

/// Menu commands that create or open a document. File ▸ Open Recent does not exist in the native
/// menu; add its id here if it ever does.
const DOCUMENT_REVEALING_MENU_COMMAND_IDS: &[&str] = &["document.new", "document.open"];

/// Whether a routed menu command creates or opens a document while the document window may be
/// shown for it. On macOS the window's close button only hides it (the app lives on in the Dock),
/// yet the menu bar and its accelerators keep working: Cmd+N then made a tab in the hidden webview
/// and nothing appeared until a Dock reopen. So a command that creates or opens a document brings
/// the window back, the way `RunEvent::Reopen` does. Nothing else does (Quit, About, Settings,
/// toolbar toggles, Save), nor anything before setup finishes or during any phase of a quit,
/// including the save prompt while it awaits the document window or shows (the test a second
/// launch uses, `QuitFlow::prompt_or_quit_under_way`). Elsewhere closing the document window
/// quits, so this is always false there.
fn menu_command_may_reveal_document_window(
    macos: bool,
    command_id: &str,
    setup_completed: bool,
    quit: &QuitFlow,
) -> bool {
    macos
        && DOCUMENT_REVEALING_MENU_COMMAND_IDS.contains(&command_id)
        && setup_completed
        && !quit.prompt_or_quit_under_way()
}

/// Whether the command must show the document window now: it may reveal and the window is off
/// screen. `document_on_screen` is read last, and only for a revealing command.
fn menu_command_reveals_document_window(
    macos: bool,
    command_id: &str,
    setup_completed: bool,
    quit: &QuitFlow,
    document_on_screen: impl FnOnce() -> bool,
) -> bool {
    menu_command_may_reveal_document_window(macos, command_id, setup_completed, quit)
        && !document_on_screen()
}

/// How long after a New or Open reaches the document window a close of that window is taken as
/// part of the same burst and does not hide it. Tao drains a batch of queued menu events before the
/// `CloseRequested` that Close Window (Cmd+W), the title bar's close button, or File ▸ Close queued
/// in the same batch, so the two arrive within one event-loop turn: microseconds apart, a few
/// milliseconds when the main thread is busy. 500 ms leaves room for a stalled turn (a slow webview
/// or a menu rebuild) while staying shorter than it takes to see the window and close it on
/// purpose; a close any later hides as before.
#[cfg(any(target_os = "macos", test))]
const MAIN_CLOSE_AFTER_REVEALING_COMMAND_GRACE: Duration = Duration::from_millis(500);

/// macOS: when a New or Open that may reveal the document window was last delivered. Only read,
/// never consumed, so every close in a burst is covered whatever its source, and nothing can be
/// left pending for a later close to trip over.
#[cfg(target_os = "macos")]
static LAST_REVEALING_COMMAND_DELIVERY: Mutex<Option<Instant>> = Mutex::new(None);

/// Whether the macOS `CloseRequested` handler hides the document window. Cmd+W (or the red button)
/// then Cmd+N or Cmd+O in one batch delivered New to a window still on screen (no reveal) and then
/// hid it, leaving the new tab hidden: a close within
/// `MAIN_CLOSE_AFTER_REVEALING_COMMAND_GRACE` of a delivered New or Open keeps the window shown. Nor
/// does the window hide while the quit's save prompt awaits it or shows.
#[cfg(any(target_os = "macos", test))]
fn main_close_hides_document_window(
    last_revealing_command: Option<Instant>,
    now: Instant,
    quit: &QuitFlow,
) -> bool {
    let follows_revealing_command = last_revealing_command.is_some_and(|delivered| {
        now.saturating_duration_since(delivered) <= MAIN_CLOSE_AFTER_REVEALING_COMMAND_GRACE
    });
    !follows_revealing_command && !prompt_waits_for_user(quit)
}

fn reveal_document_window_for_menu_command<R: Runtime>(
    app: &tauri::AppHandle<R>,
    command_id: &str,
) {
    let setup_completed = app
        .try_state::<PendingOpenDocument>()
        .is_some_and(|state| state.setup_completed.load(Ordering::SeqCst));
    if !menu_command_may_reveal_document_window(
        cfg!(target_os = "macos"),
        command_id,
        setup_completed,
        &QUIT,
    ) {
        return;
    }
    // A close queued behind this command must not hide the window it is about to use.
    #[cfg(target_os = "macos")]
    {
        *LAST_REVEALING_COMMAND_DELIVERY.lock().unwrap() = Some(Instant::now());
    }
    let reveal = menu_command_reveals_document_window(
        cfg!(target_os = "macos"),
        command_id,
        setup_completed,
        &QUIT,
        || {
            app.get_webview_window(MAIN_WINDOW_LABEL)
                .is_some_and(|window| window.is_visible().unwrap_or(false))
        },
    );
    // Shows, restores the saved frame and focuses (ensure_main_window_visible), before the
    // command is delivered, so the new or opened tab lands in a window on screen.
    if reveal {
        if let Err(error) = ensure_main_window_visible(app) {
            eprintln!("Could not show ChemDraft main window for {command_id}: {error}");
        }
    }
}

fn emit_menu_command<R: Runtime>(
    app: &tauri::AppHandle<R>,
    command_id: &str,
    handoff: Option<app_handoff::MenuInvocation>,
) -> Result<(), String> {
    let focused_label = app
        .webview_windows()
        .into_iter()
        .find(|(_, window)| window.is_focused().unwrap_or(false))
        .map(|(label, _)| label);
    let target_label = menu_command_target_label(command_id, focused_label.as_deref());
    if target_label == MAIN_WINDOW_LABEL && panel_window::palette_blocks_menu(true, command_id) {
        return Ok(());
    }
    reveal_document_window_for_menu_command(app, command_id);
    #[cfg(target_os = "linux")]
    if let Some(command) = native_clipboard_edit_command(command_id) {
        let target = app
            .get_webview_window(target_label)
            .ok_or_else(|| format!("Window {target_label} is not available."))?;
        return linux_clipboard::execute_editing_command(&target, command);
    }
    #[cfg(target_os = "macos")]
    if is_clipboard_edit_menu_command(command_id) {
        let main =
            objc2::MainThreadMarker::new().ok_or("The clipboard menu needs the main thread.")?;
        let application = objc2_app_kit::NSApplication::sharedApplication(main);
        let action = match command_id {
            "clipboard.cut" => objc2::sel!(cut:),
            "clipboard.copy" => objc2::sel!(copy:),
            _ => objc2::sel!(paste:),
        };
        // Match the normal AppKit edit menus and dispatch to the key window's first responder.
        unsafe { application.sendAction_to_from(action, None, None) };
        return Ok(());
    }
    if let Some(invocation) = handoff {
        let target = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .ok_or("Main document window is not available.")?;
        let payload = serde_json::to_string(&invocation).map_err(|error| error.to_string())?;
        // Only the first-party document bootstrap installs this non-replaceable receiver.
        // Check inside the evaluated script so navigation between the menu event and delivery
        // cannot pass the nonce to a different page (including same-origin installed assets).
        let origin = if tauri::is_dev() {
            app.config()
                .build
                .dev_url
                .as_ref()
                .map(|url| url.origin().ascii_serialization())
        } else {
            None
        }
        .unwrap_or_else(|| installed_plugins::APP_ORIGIN.into());
        let origin = serde_json::to_string(&origin).map_err(|e| e.to_string())?;
        return target.eval(format!(
            "if (location.protocol + '//' + location.host === {origin} && (location.pathname === '/' || location.pathname === '/index.html')) void window.__CHEMDRAFT_NATIVE_HANDOFF__?.({payload})"
        ))
            .map_err(|error| error.to_string());
    }
    if target_label == MAIN_WINDOW_LABEL {
        return emit_command_to_main(app, command_id);
    }
    let target = app
        .get_webview_window(target_label)
        .ok_or_else(|| format!("Window {target_label} is not available."))?;
    dispatch_dom_command_event(
        &target,
        &ToolsetCommandPayload {
            command_id: command_id.to_string(),
        },
    )
}

fn emit_command_to_main<R: Runtime>(
    app: &tauri::AppHandle<R>,
    command_id: &str,
) -> Result<(), String> {
    let main = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "Main document window is not available.".to_string())?;
    let payload = ToolsetCommandPayload {
        command_id: command_id.to_string(),
    };

    // Single delivery: dispatch the `native-command` DOM event straight into the main webview, which
    // the JS `listenForToolsetCommands` DOM listener consumes exactly once. (We used to also emit over
    // the tauri event bus, which fanned out to several listeners and required a JS-side deduper.)
    dispatch_dom_command_event(&main, &payload)
}

fn dispatch_dom_command_event<R: Runtime>(
    main: &tauri::WebviewWindow<R>,
    payload: &ToolsetCommandPayload,
) -> Result<(), String> {
    dispatch_dom_toolset_event(main, payload, DOM_COMMAND_EVENT)
}

fn dispatch_dom_toolset_event<R: Runtime, T: serde::Serialize>(
    main: &tauri::WebviewWindow<R>,
    payload: &T,
    event_name: &str,
) -> Result<(), String> {
    let payload_json = serde_json::to_string(payload).map_err(|error| error.to_string())?;
    let event_json = serde_json::to_string(event_name).map_err(|error| error.to_string())?;
    main.eval(format!(
        "window.dispatchEvent(new CustomEvent({event_json}, {{ detail: {payload_json} }}));"
    ))
    .map_err(|error| error.to_string())
}

#[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
fn handle_opened_document_urls<R: Runtime>(
    app: &tauri::AppHandle<R>,
    urls: Vec<tauri::Url>,
) -> Result<(), String> {
    deliver_opened_documents(opened_document_payloads_from_urls(urls), |payload| {
        deliver_opened_document(app, payload)
    })
}

/// Document paths passed on the command line (Windows/Linux shell opens, and argv forwarded from a
/// second launch). Skip flags and open every supported file in argument order.
#[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
fn handle_opened_document_args<R: Runtime>(
    app: &tauri::AppHandle<R>,
    args: impl IntoIterator<Item = String>,
    cwd: &Path,
) -> Result<(), String> {
    handle_opened_document_paths(app, openable_document_paths_from_args(args, cwd))
}

#[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "android")))]
fn handle_opened_document_paths<R: Runtime>(
    app: &tauri::AppHandle<R>,
    paths: impl IntoIterator<Item = PathBuf>,
) -> Result<(), String> {
    let payloads = paths
        .into_iter()
        .map(|path| open_document_payload_from_path(&path));
    deliver_opened_documents(payloads, |payload| deliver_opened_document(app, payload))
}

#[cfg(any(
    test,
    not(any(target_os = "macos", target_os = "ios", target_os = "android"))
))]
fn openable_document_paths_from_args(
    args: impl IntoIterator<Item = String>,
    cwd: &Path,
) -> Vec<PathBuf> {
    args.into_iter()
        .filter(|arg| !arg.starts_with('-'))
        .map(|arg| cwd.join(arg))
        .filter(|path| is_openable_document_path(path))
        .collect()
}

#[cfg(any(test, not(any(target_os = "ios", target_os = "android"))))]
fn is_openable_document_path(path: &Path) -> bool {
    if !path.is_file() {
        return false;
    }
    if has_document_extension(path) {
        return true;
    }
    // A renamed binary CDX still opens; inspect only its header here.
    use std::io::Read;
    let mut header = [0; 8];
    fs::File::open(path)
        .and_then(|mut file| file.read_exact(&mut header))
        .is_ok()
        && header == *b"VjCD0100"
}

#[cfg(any(test, not(any(target_os = "ios", target_os = "android"))))]
fn has_document_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| {
            extension.eq_ignore_ascii_case("chemdraft")
                || extension.eq_ignore_ascii_case("cdxml")
                || extension.eq_ignore_ascii_case("cdx")
        })
}

/// Queue an opened document for the window to drain on mount (cold start). Only after setup,
/// bring the window up and deliver it to an already-listening window.
fn deliver_opened_document<R: Runtime>(
    app: &tauri::AppHandle<R>,
    payloads: Vec<NativeOpenDocumentPayload>,
) -> Result<(), String> {
    // The file was read here in Rust, which no fs scope governs — but Save writes it back through
    // the fs plugin's writeTextFile, which only allows $HOME/$DOCUMENT/$DESKTOP/$DOWNLOAD/$TEMP. A
    // document double-clicked on another drive or a share (D:\…, \\server\…) opened fine and then
    // could not be saved in place. Grant this one file, exactly as the dialog plugin does for a
    // file the user picks.
    for payload in &payloads {
        allow_opened_document_in_scope(app, Path::new(&payload.path));
    }

    let state = app.state::<PendingOpenDocument>();
    let delivery = state.record(
        payloads,
        app.get_webview_window(MAIN_WINDOW_LABEL).is_some(),
    )?;
    if delivery == OpenDocumentDelivery::PendingOnly {
        // macOS can send Opened before Tauri creates its config windows. Building `main` here
        // would collide with Tauri's window creation and abort inside the AppKit callback.
        // Setup will show the config window; its mount drains every pending document.
        return Ok(());
    }

    if let Err(error) = ensure_main_window_visible(app) {
        eprintln!("Could not show ChemDraft main window for opened document: {error}");
    }
    emit_open_document_to_main(app)
}

/// Read every file before delivering the OS request as one atomic queue append. A concurrent drain
/// must not split the batch and let a later success hide an earlier file's parse failure.
fn deliver_opened_documents(
    payloads: impl IntoIterator<Item = Result<NativeOpenDocumentPayload, String>>,
    mut deliver: impl FnMut(Vec<NativeOpenDocumentPayload>) -> Result<(), String>,
) -> Result<(), String> {
    let (opened, mut errors) = read_opened_documents(payloads);
    if !opened.is_empty() {
        if let Err(error) = deliver(opened) {
            errors.push(error);
        }
    }
    if errors.is_empty() {
        Ok(())
    } else {
        Err(errors.join("\n"))
    }
}

fn read_opened_documents(
    payloads: impl IntoIterator<Item = Result<NativeOpenDocumentPayload, String>>,
) -> (Vec<NativeOpenDocumentPayload>, Vec<String>) {
    let mut opened = Vec::new();
    let mut errors = Vec::new();
    for payload in payloads {
        match payload {
            Ok(payload) => opened.push(payload),
            Err(error) => errors.push(error),
        }
    }
    (opened, errors)
}

#[cfg(any(test, target_os = "macos", target_os = "ios", target_os = "android"))]
fn opened_document_payloads_from_urls(
    urls: Vec<tauri::Url>,
) -> impl Iterator<Item = Result<NativeOpenDocumentPayload, String>> {
    urls.into_iter()
        .filter_map(|url| open_document_payload_from_url(&url).transpose())
}

#[cfg(any(test, target_os = "macos", target_os = "ios", target_os = "android"))]
fn open_document_payload_from_url(
    url: &tauri::Url,
) -> Result<Option<NativeOpenDocumentPayload>, String> {
    if url.scheme() != "file" {
        return Ok(None);
    }
    let path = url
        .to_file_path()
        .map_err(|_| format!("Opened URL is not a local file path: {url}"))?;
    open_document_payload_from_path(&path).map(Some)
}

/// Text documents use the same byte-order-mark rule as documentText.ts. Binary CDX is dispatched
/// before this decoder and travels as bytes through the existing shell-open event and pending queue.
fn decode_document_text(bytes: &[u8]) -> String {
    let utf16 = |body: &[u8], little_endian: bool| {
        let units = body
            .chunks_exact(2)
            .map(|pair| {
                if little_endian {
                    u16::from_le_bytes([pair[0], pair[1]])
                } else {
                    u16::from_be_bytes([pair[0], pair[1]])
                }
            })
            .collect::<Vec<_>>();
        String::from_utf16_lossy(&units)
    };
    match bytes {
        [0xFF, 0xFE, body @ ..] => utf16(body, true),
        [0xFE, 0xFF, body @ ..] => utf16(body, false),
        [0xEF, 0xBB, 0xBF, body @ ..] => String::from_utf8_lossy(body).into_owned(),
        _ => String::from_utf8_lossy(bytes).into_owned(),
    }
}

const MAX_OPEN_DOCUMENT_BYTES: u64 = 64 * 1024 * 1024;

/// The renderer keeps an opened document's path as a JavaScript string and saves back through it.
/// A path with no UTF-8 form cannot survive that trip, so on Linux (where file names are raw bytes)
/// it is refused by name rather than replaced with a lossy look-alike that a save would miss.
/// Other hosts keep their earlier conversion: macOS paths are always UTF-8, and `exact` stays off
/// on Windows so its behavior does not change.
fn open_document_path_text(path: &Path, exact: bool) -> Result<String, String> {
    match path.to_str() {
        Some(text) => Ok(text.to_owned()),
        None if exact => Err(unsavable_document_path_message(path)),
        None => Ok(path.to_string_lossy().into_owned()),
    }
}

fn unsavable_document_path_message(path: &Path) -> String {
    format!(
        "Could not open \"{}\": its file name is not valid UTF-8, so ChemDraft could not save \
         changes back to it. Rename the file and open it again.",
        path.display()
    )
}

/// Off macOS a failed shell open is otherwise reported only on stderr.
#[cfg(target_os = "linux")]
fn show_open_document_error<R: Runtime>(app: &tauri::AppHandle<R>, error: &str) {
    // The message quotes the file name, which may hold a '%': it goes through the GTK-safe path.
    appimage_dialogs::prompt(
        app,
        None,
        Some("ChemDraft Could Not Open a Document"),
        error,
    )
    .kind(tauri_plugin_dialog::MessageDialogKind::Error)
    .show(|_| {});
}

fn open_document_payload_from_path(path: &Path) -> Result<NativeOpenDocumentPayload, String> {
    use std::io::Read;
    let path_text = open_document_path_text(path, cfg!(target_os = "linux"))?;
    let display_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("Untitled.chemdraft")
        .to_string();
    let read_error = |error| format!("Could not open {display_name}: {error}");
    let file = fs::File::open(path).map_err(read_error)?;
    let too_big =
        || format!("Could not open {display_name}: Document exceeds the 64 MB size limit");
    if file.metadata().map_err(read_error)?.len() > MAX_OPEN_DOCUMENT_BYTES {
        return Err(too_big());
    }
    // Keep the read bounded even if another process grows the file after the metadata check.
    let mut data = Vec::new();
    file.take(MAX_OPEN_DOCUMENT_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(read_error)?;
    if data.len() as u64 > MAX_OPEN_DOCUMENT_BYTES {
        return Err(too_big());
    }
    let (contents, bytes) = if data.starts_with(b"VjCD0100") {
        (String::new(), Some(data))
    } else {
        (decode_document_text(&data), None)
    };
    Ok(NativeOpenDocumentPayload {
        #[cfg(target_os = "macos")]
        receipt: None,
        path: path_text,
        display_name,
        contents,
        bytes,
    })
}

fn allow_opened_document_in_scope<R: Runtime>(app: &tauri::AppHandle<R>, path: &Path) {
    use tauri_plugin_fs::FsExt;
    if let Some(scope) = app.try_fs_scope() {
        if let Err(error) = scope.allow_file(path) {
            eprintln!(
                "Could not allow {} in the fs scope: {error}",
                path.display()
            );
        }
    }
    if let Some(scopes) = app.try_state::<tauri::scope::Scopes>() {
        if let Err(error) = scopes.allow_file(path) {
            eprintln!(
                "Could not allow {} in the asset scope: {error}",
                path.display()
            );
        }
    }
}

fn emit_open_document_to_main<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<(), String> {
    // Events only signal that the queue changed. The window subscribes before its first drain,
    // then serializes drains, so an event overlapping a drain cannot deliver a file twice.
    app.emit_to(MAIN_WINDOW_LABEL, OPEN_DOCUMENT_EVENT, ())
        .map_err(|error| error.to_string())
}

fn emit_toolset_window_state_to_main<R: Runtime>(
    app: &tauri::AppHandle<R>,
    state: &ToolsetWindowState,
) -> Result<(), String> {
    if app.get_webview_window(MAIN_WINDOW_LABEL).is_none() {
        return Ok(());
    }

    app.emit_to(MAIN_WINDOW_LABEL, TOOLSET_WINDOW_STATE_EVENT, state.clone())
        .map_err(|error| error.to_string())
}

/// Webview-owned View checkmarks and Close Tab / Close Window label.
#[derive(Clone, Copy, Debug, PartialEq)]
struct ViewMenuState {
    rulers_visible: bool,
    crosshairs_visible: bool,
    has_multiple_document_tabs: bool,
}

impl Default for ViewMenuState {
    fn default() -> Self {
        Self {
            rulers_visible: true,
            crosshairs_visible: true,
            has_multiple_document_tabs: false,
        }
    }
}

/// Compare and store the requested model on the UI thread, alongside the native menu mutations.
#[tauri::command]
fn sync_plugin_menu_items(
    app: tauri::AppHandle,
    items: Vec<PluginMenuItemInput>,
) -> Result<(), String> {
    run_on_main_thread_blocking(&app.clone(), move || {
        app.state::<PluginNativeMenuItems>().apply_update(
            &app.state::<app_handoff::State>(),
            &app.state::<NativeMenuNeedsRebuild>().0,
            items,
            |previous, next| update_installed_plugin_menu(&app, previous, next),
            |next| {
                let (entries, view) = current_toolbars_menu_model(&app);
                reinstall_app_menu(&app, &entries, view, next, KeybindingScheme::ChemDraw)
            },
        )
    })?
}

impl PluginNativeMenuItems {
    fn apply_update(
        &self,
        handoff: &app_handoff::State,
        needs_rebuild: &AtomicBool,
        items: Vec<PluginMenuItemInput>,
        update_properties: impl FnOnce(
            &[PluginMenuItemInput],
            &[PluginMenuItemInput],
        ) -> Result<(), String>,
        rebuild: impl FnOnce(&[PluginMenuItemInput]) -> Result<(), String>,
    ) -> Result<(), String> {
        // Native menu clicks and updates are dispatched on the UI thread. Retire
        // affected clicks at their launch gates before publishing or mutating the model.
        let mut commands = HashMap::new();
        for item in &items {
            *commands.entry(item.id.clone()).or_insert(false) |= item.enabled;
        }
        handoff.retain_menu_commands(commands);
        let previous = self.0.lock().unwrap().clone();
        let result = apply_menu_update(
            needs_rebuild,
            classify_plugin_menu_update(&previous, &items),
            || update_properties(&previous, &items),
            || rebuild(&items),
        );
        // A rebuild from another menu update still needs the latest request after a setter fails.
        *self.0.lock().unwrap() = items;
        result
    }
}

#[derive(Debug, PartialEq)]
enum MenuUpdate {
    Unchanged,
    Properties,
    Rebuild,
}

fn apply_menu_update(
    needs_rebuild: &AtomicBool,
    update: MenuUpdate,
    update_properties: impl FnOnce() -> Result<(), String>,
    rebuild: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    let result = match (needs_rebuild.load(Ordering::Relaxed), update) {
        (true, _) | (_, MenuUpdate::Rebuild) => rebuild(),
        (false, MenuUpdate::Properties) => update_properties(),
        (false, MenuUpdate::Unchanged) => return Ok(()),
    };
    needs_rebuild.store(result.is_err(), Ordering::Relaxed);
    result
}

const DYNAMIC_MENU_SECTIONS: [&str; 4] = ["structure", "tools", "analyze", "plugins"];

fn classify_plugin_menu_update(
    old: &[PluginMenuItemInput],
    new: &[PluginMenuItemInput],
) -> MenuUpdate {
    if old == new {
        return MenuUpdate::Unchanged;
    }
    for section in DYNAMIC_MENU_SECTIONS {
        let old = plugin_menu_items_in(old, section);
        let new = plugin_menu_items_in(new, section);
        if old.len() != new.len()
            || old.into_iter().zip(new).any(|(a, b)| {
                a.id != b.id || (section == "structure" && a.separator_before != b.separator_before)
            })
        {
            return MenuUpdate::Rebuild;
        }
    }
    MenuUpdate::Properties
}

fn update_installed_plugin_menu<R: Runtime>(
    app: &tauri::AppHandle<R>,
    previous: &[PluginMenuItemInput],
    next: &[PluginMenuItemInput],
) -> Result<(), String> {
    let menu = installed_app_menu(app)?;
    let sections = menu.items().map_err(|e| e.to_string())?;
    update_plugin_menu_properties(
        previous,
        next,
        |section| {
            let (section_position, submenu) = sections
                .iter()
                .enumerate()
                .find(|(_, item)| item.id().as_ref() == section)
                .and_then(|(position, item)| item.as_submenu().map(|submenu| (position, submenu)))
                .ok_or_else(|| format!("Missing native menu section {section}"))?;
            let items = submenu.items().map_err(|e| e.to_string())?;
            let row_count = items.len();
            Ok(items
                .into_iter()
                .enumerate()
                .filter_map(|(position, kind)| {
                    let MenuItemKind::MenuItem(item) = kind else {
                        return None;
                    };
                    let id = item.id().as_ref().to_string();
                    Some((id, (item, (submenu, section_position, position, row_count))))
                })
                .collect())
        },
        |(item, position), enabled| {
            item.set_enabled(enabled).map_err(|e| e.to_string())?;
            #[cfg(windows)]
            if !enabled {
                gray_disabled_menu_item(app, *position)?;
            }
            #[cfg(not(windows))]
            let _ = position;
            Ok(())
        },
        |(item, _), label| item.set_text(label).map_err(|e| e.to_string()),
    )
}

#[cfg(windows)]
fn gray_disabled_menu_item<R: Runtime>(
    app: &tauri::AppHandle<R>,
    position: (&Submenu<R>, usize, usize, usize),
) -> Result<(), String> {
    use tauri::menu::ContextMenu;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnableMenuItem, GetMenu, GetMenuItemCount, GetSubMenu, HMENU, MF_BYPOSITION, MF_GRAYED,
    };

    let (submenu, section_position, row_position, row_count) = position;
    let window = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or("The native document window is unavailable.")?;
    let hwnd = window.hwnd().map_err(|e| e.to_string())?;
    let popup = submenu.hpopupmenu().map_err(|e| e.to_string())? as HMENU;
    // Stock muda uses MF_DISABLED when mutating rows and MF_GRAYED when building them.
    // The installed bar and Tauri's popup copy both preserve the submenu's item order.
    // Positions distinguish duplicate command aliases and include separator rows.
    // SAFETY: This runs on the UI thread with the document window and menu handles live.
    unsafe {
        let installed = GetSubMenu(GetMenu(hwnd.0 as _), section_position as i32);
        for handle in [installed, popup] {
            if GetMenuItemCount(handle) != row_count as i32
                || EnableMenuItem(handle, row_position as u32, MF_BYPOSITION | MF_GRAYED) == -1
            {
                return Err(format!(
                    "Could not gray native menu item in {}",
                    submenu.id().as_ref()
                ));
            }
        }
    }
    Ok(())
}

fn update_plugin_menu_properties<Row>(
    previous: &[PluginMenuItemInput],
    next: &[PluginMenuItemInput],
    mut section_rows: impl FnMut(&str) -> Result<Vec<(String, Row)>, String>,
    mut set_enabled: impl FnMut(&Row, bool) -> Result<(), String>,
    mut set_text: impl FnMut(&Row, &str) -> Result<(), String>,
) -> Result<(), String> {
    for section in DYNAMIC_MENU_SECTIONS {
        let old = plugin_menu_items_in(previous, section);
        let new = plugin_menu_items_in(next, section);
        if old == new {
            continue;
        }
        // Dynamic rows are appended in payload order. Match from the end so multiple
        // aliases of one command can each keep their own title and enabled state.
        let mut commands = section_rows(section)?.into_iter().rev();
        for (old, new) in old.into_iter().zip(new).rev() {
            let (_, item) = commands
                .next()
                .filter(|(id, _)| id == &new.id)
                .ok_or_else(|| format!("Missing native menu item {} in {section}", new.id))?;
            if old.enabled != new.enabled {
                set_enabled(&item, new.enabled)?;
            }
            if old.label != new.label {
                set_text(&item, &new.label)?;
            }
        }
    }
    Ok(())
}

fn classify_toolbars_menu_update(
    previous: &(Vec<ToolbarMenuEntry>, ViewMenuState),
    next_entries: &[ToolbarMenuEntry],
    next_view: ViewMenuState,
) -> MenuUpdate {
    let (previous_entries, previous_view) = previous;
    if previous_entries.as_slice() == next_entries && *previous_view == next_view {
        MenuUpdate::Unchanged
    } else if previous_entries
        .iter()
        .map(|row| &row.toolset_id)
        .eq(next_entries.iter().map(|row| &row.toolset_id))
    {
        MenuUpdate::Properties
    } else {
        MenuUpdate::Rebuild
    }
}

impl KeybindingScheme {
    fn export(self) -> &'static str {
        match self {
            Self::ChemDraw if cfg!(target_os = "macos") => "Ctrl+Command+E",
            Self::ChemDraw => "CmdOrCtrl+E",
        }
    }

    fn rulers(self) -> &'static str {
        match self {
            Self::ChemDraw => "CmdOrCtrl+;",
        }
    }

    fn crosshairs(self) -> &'static str {
        match self {
            Self::ChemDraw => "Alt+CmdOrCtrl+X",
        }
    }

    /// Zoom In's classic key, Shift+Cmd/Ctrl+> (keybindingScheme.ts). muda has no ">" key, so the
    /// item carries the same physical key on a US layout: Shift+period.
    fn zoom_in(self) -> &'static str {
        match self {
            Self::ChemDraw => "Shift+CmdOrCtrl+.",
        }
    }

    /// Zoom Out's classic key, Shift+Cmd/Ctrl+<, as Shift+comma (see `zoom_in`).
    fn zoom_out(self) -> &'static str {
        match self {
            Self::ChemDraw => "Shift+CmdOrCtrl+,",
        }
    }
}

/// A shortcut-set id exactly as preferences.json stores it. The native side has one set
/// (`KeybindingScheme`) and never reads this: the menu always runs on that set. The id is kept
/// verbatim, whatever an older version wrote, because the webview's one-time move to the single set
/// (`shortcutDefaultMigration.ts`) reads it, and the custom keys an older version stored under it, to
/// map the install onto the single set. So an old value still loads and never fails startup.
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord, serde::Deserialize, serde::Serialize)]
#[serde(transparent)]
struct StoredShortcutSetId(String);

#[derive(Default, serde::Deserialize, serde::Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct DesktopPreferences {
    #[serde(skip_serializing_if = "Option::is_none")]
    shortcut_scheme: Option<StoredShortcutSetId>,
    #[serde(skip_serializing_if = "Option::is_none")]
    shortcut_overrides:
        Option<std::collections::BTreeMap<StoredShortcutSetId, ShortcutScopeOverrides>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    guided_tour_seen: Option<bool>,
}

#[derive(serde::Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct ShortcutScopeOverrides {
    #[serde(skip_serializing_if = "Option::is_none")]
    commands: Option<std::collections::BTreeMap<String, Vec<String>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    atom: Option<std::collections::BTreeMap<String, Vec<String>>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bond: Option<std::collections::BTreeMap<String, Vec<String>>>,
}

impl DesktopPreferences {
    fn apply_patch(&mut self, patch: Self) {
        if patch.shortcut_scheme.is_some() {
            self.shortcut_scheme = patch.shortcut_scheme;
        }
        if let Some(overrides) = patch.shortcut_overrides {
            self.shortcut_overrides
                .get_or_insert_with(Default::default)
                .extend(overrides);
        }
        if patch.guided_tour_seen == Some(true) {
            self.guided_tour_seen = Some(true);
        }
    }
}

fn update_desktop_preferences<R: Runtime>(
    app: &tauri::AppHandle<R>,
    patch: Option<DesktopPreferences>,
) -> Result<DesktopPreferences, String> {
    static SETTINGS_WRITE: Mutex<()> = Mutex::new(());
    let path = app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join("preferences.json");
    let _guard = SETTINGS_WRITE.lock().map_err(|error| error.to_string())?;
    let mut settings = match fs::read_to_string(&path) {
        Ok(contents) => serde_json::from_str::<DesktopPreferences>(&contents)
            .map_err(|error| error.to_string())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => DesktopPreferences::default(),
        Err(error) => return Err(error.to_string()),
    };
    if let Some(patch) = patch {
        settings.apply_patch(patch);
        write_file_atomic(
            &path,
            &serde_json::to_string(&settings).map_err(|error| error.to_string())?,
        )?;
    }
    Ok(settings)
}

#[tauri::command]
async fn desktop_preferences(
    window: tauri::WebviewWindow,
    patch: Option<DesktopPreferences>,
) -> Result<DesktopPreferences, String> {
    if !matches!(window.label(), MAIN_WINDOW_LABEL | PREFERENCES_WINDOW_LABEL)
        || (window.label() != MAIN_WINDOW_LABEL
            && patch
                .as_ref()
                .is_some_and(|patch| patch.guided_tour_seen.is_some()))
    {
        return Err("This window cannot access the requested preferences".into());
    }
    update_desktop_preferences(window.app_handle(), patch)
}

#[tauri::command]
fn set_keybinding_scheme(
    window: tauri::WebviewWindow,
    scheme: Option<String>,
    accelerators: Option<MenuAccelerators>,
    recording: Option<bool>,
) -> Result<(), String> {
    let app = window.app_handle().clone();
    if let Some(recording) = recording {
        if window.label() != PREFERENCES_WINDOW_LABEL {
            return Err("Only Preferences can record shortcuts.".into());
        }
        return run_on_main_thread_blocking(&app, move || {
            shortcut_recording_menu::set_recording(
                recording && window.is_focused().unwrap_or(false),
            );
        });
    }
    if window.label() != MAIN_WINDOW_LABEL {
        return Err("Only the document window can update menu shortcuts.".into());
    }
    // There is one set; the webview names it, and nothing else is accepted.
    let parsed = match scheme.as_deref() {
        Some("chemdraw") => KeybindingScheme::ChemDraw,
        _ => return Err("Unknown keybinding scheme.".into()),
    };
    run_on_main_thread_blocking(&app.clone(), move || {
        let overrides = app.state::<MenuAcceleratorOverrides>();
        let old_accelerators = {
            let mut live = overrides.0.lock().unwrap();
            accelerators
                .filter(|next| *live != *next)
                .map(|next| std::mem::replace(&mut *live, next))
        };
        // The set never changes, so only new custom keys change the menu.
        let update = if old_accelerators.is_some() {
            MenuUpdate::Rebuild
        } else {
            MenuUpdate::Unchanged
        };
        let result = apply_menu_update(
            &app.state::<NativeMenuNeedsRebuild>().0,
            update,
            || Ok(()),
            || {
                let (entries, view) = current_toolbars_menu_model(&app);
                reinstall_app_menu(
                    &app,
                    &entries,
                    view,
                    &current_plugin_menu_items(&app),
                    parsed,
                )
            },
        );
        if let Err(error) = result {
            if let Some(previous) = old_accelerators {
                *overrides.0.lock().unwrap() = previous;
            }
            return Err(error);
        }
        Ok(())
    })?
}

/// Install the document menu during setup or a structural update on the UI thread.
///
/// macOS has one app-wide menu bar. Elsewhere the menu belongs to the document window alone and is
/// set on that window, never app-wide. An app-wide Tauri menu is attached to EVERY window, and
/// attaching a muda menu to a Win32 window subclasses it with `menu_subclass_proc`, whose
/// `dwrefdata` points at the `Menu`. `remove_menu` clears the bar but never removes that subclass,
/// and muda's `Drop` only unsubclasses windows still attached — so every palette, popover and the
/// tooltip, stripped of the app-wide bar, kept a pointer to a menu that the next rebuild freed. The
/// next WM_NCACTIVATE/WM_NCPAINT read it: an access violation in `menu_subclass_proc` at startup
/// (rebuilds racing palette creation) and in GDI32 at exit.
///
/// With the menu on the document window only, no other window is ever subclassed. The document
/// window itself is safe across a rebuild: on the main thread Tauri runs the queued detach/attach
/// inline, and `Window::set_menu` holds the previous menu while the new one re-points the subclass,
/// so the old menu is only freed once nothing refers to it. Keep this on the main thread.
fn install_app_menu<R: Runtime>(app: &tauri::AppHandle<R>, menu: Menu<R>) -> tauri::Result<()> {
    #[cfg(target_os = "macos")]
    app.set_menu(menu)?;
    #[cfg(target_os = "macos")]
    shortcut_recording_menu::refresh();
    #[cfg(not(target_os = "macos"))]
    {
        let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
            return Ok(());
        };
        window.set_menu(menu)?;
    }
    windows_activation_log::menu(None);
    Ok(())
}

fn reinstall_app_menu<R: Runtime>(
    app: &tauri::AppHandle<R>,
    entries: &[ToolbarMenuEntry],
    view: ViewMenuState,
    plugin_items: &[PluginMenuItemInput],
    scheme: KeybindingScheme,
) -> Result<(), String> {
    create_app_menu_for_toolsets(app, entries, view, plugin_items, scheme)
        .and_then(|menu| install_app_menu(app, menu))
        .map_err(|e| e.to_string())
}

/// Shared Insert menu for the macOS application menu and Windows document-window menu.
fn build_insert_submenu<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<Submenu<R>> {
    Submenu::with_items(
        app,
        "Insert",
        true,
        &[
            &MenuItem::with_id(app, "table.insertDialog", "Table…", true, None::<&str>)?,
            &MenuItem::with_id(
                app,
                "template.insertDialog",
                "Templates…",
                true,
                None::<&str>,
            )?,
        ],
    )
}

/// Build the Analyze submenu: core entries followed by plugin command IDs.
fn build_analyze_submenu<R: Runtime>(
    app: &tauri::AppHandle<R>,
    plugin_items: &[PluginMenuItemInput],
) -> tauri::Result<Submenu<R>> {
    // "Molecular Inspector", matching `commands.ts`'s canonical title and the toolset it opens. The
    // native menu said "Molecular Properties" while the command registry, the palette and the window
    // title all said "Molecular Inspector" — one command id wearing two names depending on which
    // surface a user reached it from. `true` for enabled is correct and deliberate: the command is
    // NOT gated on a selection, because the window has its own empty state.
    let properties = MenuItem::with_id(
        app,
        "analyze.molecularProperties",
        "Molecular Inspector\u{2026}",
        true,
        None::<&str>,
    )?;
    let validate = MenuItem::with_id(
        app,
        "chemistry.validateSelection",
        "Validate Selected Structure",
        true,
        None::<&str>,
    )?;
    // Separates the core Analyze commands from the plugin-contributed items below them.
    let core_separator = PredefinedMenuItem::separator(app)?;
    let separator = PredefinedMenuItem::separator(app)?;
    let plugin_menu_items = plugin_menu_items_in(plugin_items, "analyze")
        .into_iter()
        .map(|item| {
            MenuItem::with_id(
                app,
                item.id.as_str(),
                item.label.as_str(),
                item.enabled,
                None::<&str>,
            )
        })
        .collect::<tauri::Result<Vec<_>>>()?;

    let mut items: Vec<&dyn tauri::menu::IsMenuItem<R>> =
        vec![&properties, &core_separator, &validate];
    if !plugin_menu_items.is_empty() {
        items.push(&separator);
        for item in &plugin_menu_items {
            items.push(item);
        }
    }
    Submenu::with_id_and_items(app, "analyze", "Analyze", true, &items)
}

fn create_app_menu<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<Menu<R>> {
    // Empty Toolbars submenu; JS pushes the real rows via set_toolbars_menu once it loads. Plugin
    // items are read from state so menu rebuilds after a plugin sync keep them (ADR-0016).
    let plugin_items = current_plugin_menu_items(app);
    create_app_menu_for_toolsets(
        app,
        &[],
        ViewMenuState::default(),
        &plugin_items,
        KeybindingScheme::ChemDraw,
    )
}

/// The plugin menu items last synced from the webview (empty until the first sync). Read on every menu
/// build so toolset-driven rebuilds keep the plugin items too (ADR-0016).
fn current_plugin_menu_items<R: Runtime>(app: &tauri::AppHandle<R>) -> Vec<PluginMenuItemInput> {
    app.try_state::<PluginNativeMenuItems>()
        .and_then(|state| state.0.lock().ok().map(|items| items.clone()))
        .unwrap_or_default()
}

/// The toolbar rows + View state last pushed by `set_toolbars_menu` (defaults until the first push).
fn current_toolbars_menu_model<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> (Vec<ToolbarMenuEntry>, ViewMenuState) {
    app.try_state::<ToolbarsMenuModel>()
        .and_then(|state| state.0.lock().ok().map(|model| model.clone()))
        .unwrap_or_default()
}

fn create_app_menu_for_toolsets<R: Runtime>(
    app: &tauri::AppHandle<R>,
    entries: &[ToolbarMenuEntry],
    view_state: ViewMenuState,
    plugin_items: &[PluginMenuItemInput],
    scheme: KeybindingScheme,
) -> tauri::Result<Menu<R>> {
    #[cfg(target_os = "macos")]
    let native_app_menu = create_native_app_menu(app)?;
    let page_setup_menu = create_page_setup_menu(app)?;
    let insert_menu = build_insert_submenu(app)?;
    let view_menu = create_view_menu(app, entries, view_state, scheme)?;
    #[cfg(target_os = "macos")]
    let fullscreen = {
        // The initial app menu is built before the document window exists.
        let is_fullscreen = main_ns_window(app)
            .is_some_and(|window| window.styleMask().contains(NSWindowStyleMask::FullScreen));
        let item = PredefinedMenuItem::fullscreen(app, Some(fullscreen_menu_title(is_fullscreen)))?;
        view_menu.append_items(&[&PredefinedMenuItem::separator(app)?, &item])?;
        item
    };
    let structure_menu = Submenu::with_id_and_items(
        app,
        "structure",
        "Structure",
        true,
        &[
            &MenuItem::with_id(
                app,
                "structure.cleanup2d",
                "Clean up Structure 2D",
                true,
                native_menu_shortcut(app, "structure.cleanup2d", "CmdOrCtrl+Shift+K"),
            )?,
            &MenuItem::with_id(
                app,
                "text.convertToAtomLabel",
                "Convert Text to Atom Label",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "atom.clearIsotope",
                "Clear Isotope",
                true,
                None::<&str>,
            )?,
        ],
    )?;
    if interactive3d_menu_item_shown() {
        structure_menu.append_items(&[
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                STRUCTURE_INTERACTIVE3D_COMMAND_ID,
                "Interactive 3D Workspace...",
                true,
                None::<&str>,
            )?,
        ])?;
    }
    let structure_plugin_items = plugin_menu_items_in(plugin_items, "structure");
    if !structure_plugin_items.is_empty() {
        structure_menu.append(&PredefinedMenuItem::separator(app)?)?;
        for item in structure_plugin_items {
            if item.separator_before {
                structure_menu.append(&PredefinedMenuItem::separator(app)?)?;
            }
            structure_menu.append(&MenuItem::with_id(
                app,
                item.id.as_str(),
                item.label.as_str(),
                item.enabled,
                None::<&str>,
            )?)?;
        }
    }
    let tools_menu = Submenu::with_id_and_items(app, "tools", "Tools", true, &[])?;
    for item in plugin_menu_items_in(plugin_items, "tools") {
        tools_menu.append(&MenuItem::with_id(
            app,
            item.id.as_str(),
            item.label.as_str(),
            item.enabled,
            None::<&str>,
        )?)?;
    }
    let analyze_menu = build_analyze_submenu(app, plugin_items)?;
    let plugins_menu = Submenu::with_id_and_items(
        app,
        "plugins",
        "Plugins",
        true,
        &[
            &MenuItem::with_id(
                app,
                "plugins.manage",
                "Add or Remove Plugins…",
                true,
                None::<&str>,
            )?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "plugins.vibeCodeStarter",
                "Vibe Code Your Own Plugin…",
                true,
                None::<&str>,
            )?,
        ],
    )?;
    let plugins_plugin_items = plugin_menu_items_in(plugin_items, "plugins");
    if !plugins_plugin_items.is_empty() {
        plugins_menu.append(&PredefinedMenuItem::separator(app)?)?;
        for item in plugins_plugin_items {
            plugins_menu.append(&MenuItem::with_id(
                app,
                item.id.as_str(),
                item.label.as_str(),
                item.enabled,
                None::<&str>,
            )?)?;
        }
    }

    // On Windows, the document webview handles the shortcuts. Attaching accelerated rows after
    // their submenu joins the root would allocate a table stock muda leaves behind on drop.
    let menu = Menu::with_items(
        app,
        &[
            #[cfg(target_os = "macos")]
            &native_app_menu,
            &Submenu::with_items(
                app,
                "File",
                true,
                &[
                    &MenuItem::with_id(
                        app,
                        "document.new",
                        "New",
                        true,
                        native_menu_shortcut(app, "document.new", "CmdOrCtrl+N"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "document.open",
                        "Open...",
                        true,
                        native_menu_shortcut(app, "document.open", "CmdOrCtrl+O"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "document.save",
                        "Save",
                        true,
                        native_menu_shortcut(app, "document.save", "CmdOrCtrl+S"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "document.saveAs",
                        "Save As...",
                        true,
                        native_menu_shortcut(app, "document.saveAs", "CmdOrCtrl+Shift+S"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &page_setup_menu,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "export.open",
                        "Export...",
                        true,
                        native_menu_shortcut(app, "export.open", scheme.export()),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    #[cfg(not(target_os = "macos"))]
                    &preferences_menu_item(app)?,
                    #[cfg(not(target_os = "macos"))]
                    &PredefinedMenuItem::separator(app)?,
                    // macOS: Sparkle's check. Windows and Linux: the Tauri updater flow in the
                    // webview (appUpdates.ts), which on Linux also tells a run that cannot update
                    // itself (no .deb or AppImage) to use the releases page.
                    &MenuItem::with_id(
                        app,
                        CHECK_FOR_UPDATES_COMMAND_ID,
                        "Check for Updates…",
                        true,
                        None::<&str>,
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    #[cfg(target_os = "macos")]
                    &close_window_menu_item(
                        app,
                        CLOSE_WINDOW_FILE_MENU_ID,
                        view_state.has_multiple_document_tabs,
                    )?,
                    #[cfg(windows)]
                    &PredefinedMenuItem::close_window(app, None)?,
                    #[cfg(target_os = "linux")]
                    &linux_window_menu_item(app, LINUX_CLOSE_WINDOW_FILE_MENU_ID)?,
                    // A routed item, not PredefinedMenuItem::quit: on Windows muda's predefined Quit
                    // is a bare PostQuitMessage, which ends the event loop before the document
                    // window can flush its pending session autosave (see request_quit).
                    #[cfg(not(target_os = "macos"))]
                    &quit_menu_item(app)?,
                ],
            )?,
            &Submenu::with_items(
                app,
                "Edit",
                true,
                &[
                    // Routed, not predefined: AppKit's undo:/redo: selectors reach only the
                    // webview's text undo manager, never the drawing's history. The webview sends
                    // a focused text field's undo back to the field (editHistoryRouting.ts).
                    &edit_history_menu_item(app, &EDIT_HISTORY_MENU_ITEMS[0])?,
                    &edit_history_menu_item(app, &EDIT_HISTORY_MENU_ITEMS[1])?,
                    &PredefinedMenuItem::separator(app)?,
                    &*clipboard_edit_menu_item(app, "clipboard.cut")?,
                    &*clipboard_edit_menu_item(app, "clipboard.copy")?,
                    &Submenu::with_items(
                        app,
                        "Copy As",
                        true,
                        &[
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.smiles",
                                "SMILES",
                                true,
                                native_menu_shortcut(
                                    app,
                                    "clipboard.copyAs.smiles",
                                    "CmdOrCtrl+Alt+C",
                                ),
                            )?,
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.inchi",
                                "InChI",
                                true,
                                None::<&str>,
                            )?,
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.inchiKey",
                                "InChI Key",
                                true,
                                None::<&str>,
                            )?,
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.cdxml",
                                "CDXML Text",
                                true,
                                native_menu_shortcut(app, "clipboard.copyAs.cdxml", "CmdOrCtrl+D"),
                            )?,
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.mol",
                                "MOL Text",
                                true,
                                native_menu_shortcut(
                                    app,
                                    "clipboard.copyAs.mol",
                                    "CmdOrCtrl+Alt+O",
                                ),
                            )?,
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.molV2000",
                                "MOL V2000 Text",
                                true,
                                native_menu_shortcut(
                                    app,
                                    "clipboard.copyAs.molV2000",
                                    "CmdOrCtrl+Alt+Shift+O",
                                ),
                            )?,
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.svg",
                                "SVG",
                                true,
                                None::<&str>,
                            )?,
                            &MenuItem::with_id(
                                app,
                                "clipboard.copyAs.png",
                                "PNG",
                                true,
                                None::<&str>,
                            )?,
                        ],
                    )?,
                    &*clipboard_edit_menu_item(app, "clipboard.paste")?,
                    &MenuItem::with_id(
                        app,
                        "edit.selectAll",
                        "Select All",
                        true,
                        native_menu_shortcut(app, "edit.selectAll", "CmdOrCtrl+A"),
                    )?,
                    &PredefinedMenuItem::separator(app)?,
                    &MenuItem::with_id(
                        app,
                        "layout.group",
                        "Group",
                        true,
                        native_menu_shortcut(app, "layout.group", "CmdOrCtrl+G"),
                    )?,
                    &MenuItem::with_id(
                        app,
                        "layout.ungroup",
                        "Ungroup",
                        true,
                        native_menu_shortcut(app, "layout.ungroup", "CmdOrCtrl+Shift+G"),
                    )?,
                ],
            )?,
            &insert_menu,
            &view_menu,
            &structure_menu,
            &tools_menu,
            &analyze_menu,
            &plugins_menu,
            // Tauri registers this reserved ID with NSApp whenever it installs the app menu.
            &Submenu::with_id_and_items(
                app,
                tauri::menu::WINDOW_SUBMENU_ID,
                "Window",
                true,
                &[
                    // muda leaves these predefined items out of GTK menus, which left Linux with
                    // an empty Window menu. Linux uses ordinary items (linux_window_menu_item).
                    #[cfg(not(target_os = "linux"))]
                    &PredefinedMenuItem::minimize(app, None)?,
                    #[cfg(not(target_os = "linux"))]
                    &PredefinedMenuItem::maximize(app, None)?,
                    #[cfg(target_os = "linux")]
                    &linux_window_menu_item(app, WINDOW_MINIMIZE_COMMAND_ID)?,
                    #[cfg(target_os = "linux")]
                    &linux_window_menu_item(app, WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID)?,
                    &PredefinedMenuItem::separator(app)?,
                    #[cfg(target_os = "macos")]
                    &close_window_menu_item(
                        app,
                        CLOSE_WINDOW_WINDOW_MENU_ID,
                        view_state.has_multiple_document_tabs,
                    )?,
                    #[cfg(windows)]
                    &PredefinedMenuItem::close_window(app, None)?,
                    #[cfg(target_os = "linux")]
                    &linux_window_menu_item(app, WINDOW_CLOSE_COMMAND_ID)?,
                ],
            )?,
            // macOS keeps About in the application menu; elsewhere Help is its home.
            &Submenu::with_items(
                app,
                "Help",
                true,
                &[
                    &MenuItem::with_id(app, "help.showTour", "Take the Tour", true, None::<&str>)?,
                    &MenuItem::with_id(app, "help.reportBug", "Report a Bug…", true, None::<&str>)?,
                    #[cfg(not(target_os = "macos"))]
                    &PredefinedMenuItem::separator(app)?,
                    #[cfg(not(target_os = "macos"))]
                    &about_menu_item(app)?,
                ],
            )?,
        ],
    )?;

    #[cfg(target_os = "macos")]
    {
        // Keep only the new item's handle so transitions never retitle retired menus.
        let state = app.state::<FullscreenMenuItem<R>>();
        let previous = state.0.lock().unwrap().replace(fullscreen);
        drop(previous);
    }
    Ok(menu)
}

/// Close Window (Cmd+W) on macOS. The predefined item sends `performClose:`, which AppKit refuses
/// (a beep, no `windowShouldClose:`) for a window without a close button — and every report window
/// is undecorated, so Cmd+W could never close one and its plugin was never told (AGENTS.md §8a).
/// This item keeps the predefined title and shortcut but routes by the key window instead.
#[cfg(target_os = "macos")]
fn close_window_menu_item<R: Runtime>(
    app: &tauri::AppHandle<R>,
    id: &str,
    has_multiple_document_tabs: bool,
) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(
        app,
        id,
        close_menu_title(has_multiple_document_tabs),
        true,
        Some("CmdOrCtrl+W"),
    )
}

#[cfg(any(target_os = "linux", test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum LinuxWindowMenuAction {
    Minimize,
    ToggleMaximize,
    Close,
}

/// The registry command a Linux menu item routes as. File ▸ Close Window's own menu id becomes
/// `window.close`; every other menu id already is its command id.
#[cfg(any(target_os = "linux", test))]
fn linux_menu_command_id(menu_id: &str) -> &str {
    if menu_id == LINUX_CLOSE_WINDOW_FILE_MENU_ID {
        WINDOW_CLOSE_COMMAND_ID
    } else {
        menu_id
    }
}

#[cfg(any(target_os = "linux", test))]
fn linux_window_command_action(command_id: &str) -> Option<LinuxWindowMenuAction> {
    match command_id {
        WINDOW_MINIMIZE_COMMAND_ID => Some(LinuxWindowMenuAction::Minimize),
        WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID => Some(LinuxWindowMenuAction::ToggleMaximize),
        WINDOW_CLOSE_COMMAND_ID => Some(LinuxWindowMenuAction::Close),
        _ => None,
    }
}

/// The action a `WINDOW_ACTION_EVENT` payload (`{ "commandId": "window.minimize" }`) asks for.
#[cfg(any(target_os = "linux", test))]
fn linux_window_action_request(payload: &str) -> Option<LinuxWindowMenuAction> {
    #[derive(serde::Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Request {
        command_id: String,
    }
    let request = serde_json::from_str::<Request>(payload).ok()?;
    linux_window_command_action(&request.command_id)
}

#[cfg(any(target_os = "linux", test))]
fn linux_window_menu_title(menu_id: &str) -> &'static str {
    match linux_window_command_action(linux_menu_command_id(menu_id)) {
        Some(LinuxWindowMenuAction::Minimize) => "Minimize",
        Some(LinuxWindowMenuAction::ToggleMaximize) => "Maximize / Restore",
        Some(LinuxWindowMenuAction::Close) | None => "Close Window",
    }
}

/// No accelerator: a GTK menu accelerator would take Ctrl+W (document.closeTab) and others from the
/// webview, which owns those shortcuts on Linux.
#[cfg(target_os = "linux")]
fn linux_window_menu_item<R: Runtime>(
    app: &tauri::AppHandle<R>,
    id: &str,
) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, id, linux_window_menu_title(id), true, None::<&str>)
}

/// The window commands' native half. It acts only on the document window. Only the trusted app
/// windows in the default capability may emit events; plugin panels may only listen, and their
/// shortcut bridge refuses these commands (`panel_shortcut_reaches_document_window`). The webview
/// half sends only from the document window (`requestWindowAction` in windowCommands.ts).
#[cfg(target_os = "linux")]
fn listen_for_linux_window_actions(app: &tauri::AppHandle) {
    let target = app.clone();
    app.listen(
        WINDOW_ACTION_EVENT,
        move |event| match linux_window_action_request(event.payload()) {
            Some(action) => run_linux_window_menu_action(&target, action),
            None => eprintln!(
                "Ignored an unknown ChemDraft window action: {}",
                event.payload()
            ),
        },
    );
}

/// The GTK menu bar belongs to the document window, so these act on it. Close goes through
/// CloseRequested, the same path as the title bar's close button (it flushes autosave and quits).
#[cfg(target_os = "linux")]
fn run_linux_window_menu_action<R: Runtime>(
    app: &tauri::AppHandle<R>,
    action: LinuxWindowMenuAction,
) {
    let Some(main) = app.get_webview_window(MAIN_WINDOW_LABEL) else {
        return;
    };
    let result = match action {
        LinuxWindowMenuAction::Minimize => main.minimize(),
        LinuxWindowMenuAction::ToggleMaximize => {
            if main.is_maximized().unwrap_or(false) {
                main.unmaximize()
            } else {
                main.maximize()
            }
        }
        LinuxWindowMenuAction::Close => main.close(),
    };
    if let Err(error) = result {
        eprintln!("Could not apply the ChemDraft Window menu action {action:?}: {error}");
    }
}

#[cfg(target_os = "macos")]
fn close_menu_title(has_multiple_document_tabs: bool) -> &'static str {
    if has_multiple_document_tabs {
        "Close Tab"
    } else {
        "Close Window"
    }
}

#[cfg(target_os = "macos")]
fn main_menu_closes_tab<R: Runtime>(app: &tauri::AppHandle<R>, label: &str) -> bool {
    menu_closes_document_tab(
        label,
        current_toolbars_menu_model(app)
            .1
            .has_multiple_document_tabs,
    )
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn menu_closes_document_tab(label: &str, has_multiple_document_tabs: bool) -> bool {
    label == MAIN_WINDOW_LABEL && has_multiple_document_tabs
}

#[cfg(test)]
mod document_tab_menu_tests {
    use super::{menu_closes_document_tab, MAIN_WINDOW_LABEL};

    #[test]
    fn close_menu_routes_only_a_main_window_with_multiple_tabs() {
        assert!(menu_closes_document_tab(MAIN_WINDOW_LABEL, true));
        assert!(!menu_closes_document_tab(MAIN_WINDOW_LABEL, false));
        for label in ["preferences", "toolset-core-main", "plugin-panel-example"] {
            assert!(!menu_closes_document_tab(label, true));
        }
    }
}

/// How Close Window closes the key window.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CloseWindowRoute {
    /// Tauri's `close()`, which raises `CloseRequested` through the event loop whatever the style
    /// mask, so the panel takes its own hide-and-notify path in `on_window_event`.
    TauriClose,
    /// `performClose:` on the key window: exactly what the predefined item did. Main (which hides
    /// itself on `CloseRequested`), the 3D debugger, and non-Tauri windows such as
    /// the About panel all keep their behaviour.
    PerformClose,
}

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn close_window_route(tauri_label: Option<&str>) -> CloseWindowRoute {
    match tauri_label {
        Some(label)
            if is_plugin_panel_window_label(label) || dialog_windows::is_dialog_label(label) =>
        {
            CloseWindowRoute::TauriClose
        }
        _ => CloseWindowRoute::PerformClose,
    }
}

#[cfg(target_os = "macos")]
fn close_key_window<R: Runtime>(app: &tauri::AppHandle<R>) {
    let Some(mtm) = MainThreadMarker::new() else {
        return;
    };
    let Some(key_window) = objc2_app_kit::NSApplication::sharedApplication(mtm).keyWindow() else {
        return;
    };
    let key_ptr = objc2::rc::Retained::as_ptr(&key_window).cast::<std::ffi::c_void>();
    let tauri_window = app.webview_windows().into_values().find(|window| {
        window
            .ns_window()
            .is_ok_and(|pointer| pointer.cast_const() == key_ptr)
    });
    if tauri_window
        .as_ref()
        .is_some_and(|window| main_menu_closes_tab(app, window.label()))
    {
        if let Err(error) = emit_command_to_main(app, "document.closeTab") {
            eprintln!("Could not close the active document tab: {error}");
        }
        return;
    }
    match (
        close_window_route(tauri_window.as_ref().map(|window| window.label())),
        tauri_window,
    ) {
        (CloseWindowRoute::TauriClose, Some(window)) => {
            if let Err(error) = window.close() {
                eprintln!(
                    "Could not close ChemDraft window {}: {error}",
                    window.label()
                );
            }
        }
        _ => key_window.performClose(None),
    }
}

fn about_menu_item<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(app, ABOUT_COMMAND_ID, "About ChemDraft", true, None::<&str>)
}

#[cfg(target_os = "macos")]
fn create_native_app_menu<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<Submenu<R>> {
    let package_info = app.package_info();

    Submenu::with_items(
        app,
        package_info.name.clone(),
        true,
        &[
            &about_menu_item(app)?,
            &PredefinedMenuItem::separator(app)?,
            &preferences_menu_item(app)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            // Same position and Cmd+Q, but route through the session flush before exit.
            &quit_menu_item(app)?,
        ],
    )
}

fn create_page_setup_menu<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<Submenu<R>> {
    let paper_size_menu = Submenu::with_items(
        app,
        "Paper Size",
        true,
        &[
            &MenuItem::with_id(app, "page.setSize.letter", "US Letter", true, None::<&str>)?,
            &MenuItem::with_id(app, "page.setSize.legal", "US Legal", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "page.setSize.a4", "A4", true, None::<&str>)?,
            &MenuItem::with_id(app, "page.setSize.a3", "A3", true, None::<&str>)?,
            &MenuItem::with_id(app, "page.setSize.a2", "A2", true, None::<&str>)?,
            &MenuItem::with_id(app, "page.setSize.a1", "A1", true, None::<&str>)?,
            &MenuItem::with_id(app, "page.setSize.a0", "A0", true, None::<&str>)?,
            &MenuItem::with_id(app, "page.setSize.a5", "A5", true, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(
                app,
                "page.setSizeCustom",
                "Custom Size…",
                true,
                None::<&str>,
            )?,
        ],
    )?;
    let orientation_menu = Submenu::with_items(
        app,
        "Orientation",
        true,
        &[
            &MenuItem::with_id(
                app,
                "page.setOrientation.portrait",
                "Portrait",
                true,
                None::<&str>,
            )?,
            &MenuItem::with_id(
                app,
                "page.setOrientation.landscape",
                "Landscape",
                true,
                None::<&str>,
            )?,
        ],
    )?;

    Submenu::with_items(
        app,
        "Page Setup",
        true,
        &[&paper_size_menu, &orientation_menu],
    )
}

fn preferences_menu_item<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<MenuItem<R>> {
    MenuItem::with_id(
        app,
        PREFERENCES_TOGGLE_COMMAND_ID,
        "Preferences…",
        true,
        native_menu_shortcut(app, PREFERENCES_TOGGLE_COMMAND_ID, "CmdOrCtrl+,"),
    )
}

fn create_view_menu<R: Runtime>(
    app: &tauri::AppHandle<R>,
    entries: &[ToolbarMenuEntry],
    view_state: ViewMenuState,
    scheme: KeybindingScheme,
) -> tauri::Result<Submenu<R>> {
    // The same items on every platform: app-wide on macOS, the document window's menu elsewhere
    // (`install_app_menu`). Zoom In/Out show their existing keys; Actual Size has no default key.
    let zoom_in = MenuItem::with_id(
        app,
        ZOOM_IN_COMMAND_ID,
        "Zoom In",
        true,
        native_menu_shortcut(app, ZOOM_IN_COMMAND_ID, scheme.zoom_in()),
    )?;
    let zoom_out = MenuItem::with_id(
        app,
        ZOOM_OUT_COMMAND_ID,
        "Zoom Out",
        true,
        native_menu_shortcut(app, ZOOM_OUT_COMMAND_ID, scheme.zoom_out()),
    )?;
    let actual_size = MenuItem::with_id(
        app,
        ACTUAL_SIZE_COMMAND_ID,
        "Actual Size",
        true,
        None::<&str>,
    )?;
    let zoom_separator = PredefinedMenuItem::separator(app)?;
    // Real checked state (from JS), not a hardcoded true — otherwise a full-menu rebuild would
    // re-check these while the feature is off, desyncing the menu from the document.
    let show_rulers = CheckMenuItem::with_id(
        app,
        "view.toggleRulers",
        "Show Rulers",
        true,
        view_state.rulers_visible,
        native_menu_shortcut(app, "view.toggleRulers", scheme.rulers()),
    )?;
    let show_crosshairs = CheckMenuItem::with_id(
        app,
        "view.toggleCrosshairs",
        "Show Crosshairs",
        true,
        view_state.crosshairs_visible,
        native_menu_shortcut(app, "view.toggleCrosshairs", scheme.crosshairs()),
    )?;
    let separator = PredefinedMenuItem::separator(app)?;
    let debugger_separator = PredefinedMenuItem::separator(app)?;
    let debugger = MenuItem::with_id(
        app,
        SPIN3D_DEBUGGER_TOGGLE_COMMAND_ID,
        "3D Debugger",
        true,
        None::<&str>,
    )?;
    let toolbars_menu = create_toolbars_menu(app, entries)?;
    let customize_toolbars = MenuItem::with_id(
        app,
        "view.customizeToolbars",
        "Customize Toolbars...",
        true,
        None::<&str>,
    )?;
    let customize_main_toolbar = MenuItem::with_id(
        app,
        "view.customizeMainToolbar",
        "Customize Main Toolbar...",
        true,
        None::<&str>,
    )?;

    Submenu::with_items(
        app,
        "View",
        true,
        &[
            &zoom_in,
            &zoom_out,
            &actual_size,
            &zoom_separator,
            &show_rulers,
            &show_crosshairs,
            &separator,
            &debugger,
            &debugger_separator,
            &toolbars_menu,
            &customize_toolbars,
            &customize_main_toolbar,
        ],
    )
}

#[cfg(target_os = "macos")]
struct FullscreenMenuItem<R: Runtime>(Mutex<Option<PredefinedMenuItem<R>>>);

#[cfg(any(target_os = "macos", test))]
fn fullscreen_menu_title(fullscreen: bool) -> &'static str {
    if fullscreen {
        "Exit Full Screen"
    } else {
        "Enter Full Screen"
    }
}

#[cfg(target_os = "macos")]
fn observe_document_fullscreen<R: Runtime>(app: &tauri::AppHandle<R>, window: &NSWindow) {
    use objc2_app_kit::{
        NSWindowDidEnterFullScreenNotification, NSWindowDidExitFullScreenNotification,
    };
    use objc2_foundation::{NSNotification, NSNotificationCenter};
    use std::ptr::NonNull;

    let center = NSNotificationCenter::defaultCenter();
    // Muda disables AppKit menu validation. The window's completion notifications tell us when
    // to retitle the native toggleFullScreen: item, including transitions from the green button.
    for (notification, entered) in unsafe {
        [
            (NSWindowDidEnterFullScreenNotification, true),
            (NSWindowDidExitFullScreenNotification, false),
        ]
    } {
        let app = app.clone();
        let callback = block2::RcBlock::new(move |_: NonNull<NSNotification>| {
            let state = app.state::<FullscreenMenuItem<R>>();
            let item = state.0.lock().unwrap().clone();
            let Some(item) = item else { return };
            let title = fullscreen_menu_title(entered);
            let result = item.text().and_then(|current| {
                if current != title {
                    item.set_text(title)?;
                }
                Ok(())
            });
            if let Err(error) = result {
                eprintln!("Could not update the ChemDraft full-screen menu title: {error}");
            }
        });
        // The document window lives for the process, like the other document observers.
        std::mem::forget(unsafe {
            center.addObserverForName_object_queue_usingBlock(
                Some(notification),
                Some(window),
                None,
                &callback,
            )
        });
    }
}

#[cfg(test)]
#[test]
fn fullscreen_menu_titles_match_window_state() {
    assert_eq!(fullscreen_menu_title(false), "Enter Full Screen");
    assert_eq!(fullscreen_menu_title(true), "Exit Full Screen");
}

/// One Toolbars-menu row. JS is the source of truth for the toolset set + titles now and pushes
/// these via `set_toolbars_menu`; the startup menu derives the same shape from the manifest until
/// the manifest is removed from Rust.
#[derive(Debug, Clone, PartialEq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct ToolbarMenuEntry {
    toolset_id: String,
    title: String,
    visible: bool,
}

fn create_toolbars_menu<R: Runtime>(
    app: &tauri::AppHandle<R>,
    entries: &[ToolbarMenuEntry],
) -> tauri::Result<Submenu<R>> {
    let menu = Submenu::new(app, "Toolbars", true)?;

    for entry in entries {
        let item = CheckMenuItem::with_id(
            app,
            toolset_toggle_command_id(&entry.toolset_id),
            &entry.title,
            true,
            entry.visible,
            None::<&str>,
        )?;
        menu.append(&item)?;
    }

    Ok(menu)
}

fn toolset_is_resizable(toolset_id: &str) -> bool {
    matches!(
        toolset_id,
        "core.molecularInspector" | "core.drawnStructureSettings"
    )
}

/// A saved frame squeezed onto a smaller work area at creation is a fit, not a new user frame: its
/// creation events must not overwrite the saved one (B9). `to` and `to_size` are the physical frame
/// it is built with. Windows: record_windows_creation_fit.
#[cfg(any(not(windows), test))]
fn record_creation_fit(
    memory: &mut toolset_fit::ToolsetFitMemory,
    label: &str,
    to: (i32, i32),
    to_size: (u32, u32),
    scale: f64,
) {
    memory.record(
        label,
        toolset_fit::FittedFrame {
            from: to,
            to,
            from_size: to_size,
            to_size,
            tolerance: toolset_fit::tolerance(scale),
        },
    );
}

/// What placing a palette's creation frame does to its fit memory (B9).
#[cfg(any(not(windows), test))]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum CreationFitChange {
    Keep,
    /// A saved frame was squeezed onto a smaller work area: a fit ([`record_creation_fit`]).
    Record,
    /// A frame placed again after the build (`refit`) needs no squeezing: a fit the first placement
    /// recorded for its smaller frame no longer describes it.
    Forget,
}

/// [`CreationFitChange`] for a palette with a `saved` position whose creation frame the clamp
/// `adjusted`; `refit` when the frame is placed again after the build, at a size a page zoom
/// learned meanwhile changed ([`clamp_creation_toolset_frame`]).
#[cfg(any(not(windows), test))]
fn creation_fit_change(saved: bool, adjusted: bool, refit: bool) -> CreationFitChange {
    match (saved, adjusted, refit) {
        (false, _, _) => CreationFitChange::Keep,
        (true, true, _) => CreationFitChange::Record,
        (true, false, true) => CreationFitChange::Forget,
        (true, false, false) => CreationFitChange::Keep,
    }
}

/// Clamp a palette's creation frame, `requested` at `size`, onto a work area
/// ([`clamp_toolset_frame`]), and record a saved frame it squeezes as a creation fit, never the
/// user's new frame (B9). `refit`: the frame is placed again once the window exists because a page
/// zoom learned while it was built changed its size (resizable_toolset_zoom::finish_build), so the
/// result is the frame the palette would have been built with had that zoom been known.
#[cfg(not(windows))]
fn clamp_creation_toolset_frame<R: Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
    requested: ToolsetWindowPosition,
    size: (f64, f64),
    resizable: bool,
    saved: bool,
    refit: bool,
) -> (ToolsetWindowPosition, f64, f64) {
    let (position, width, height, adjusted) =
        clamp_toolset_frame(app, label, requested, size, resizable);
    match creation_fit_change(saved, adjusted, refit) {
        CreationFitChange::Keep => {}
        CreationFitChange::Forget => toolset_fit::with_memory(|memory| memory.forget(label)),
        CreationFitChange::Record => {
            let scale = scale_at_logical_point(app, position.x, position.y);
            let to = tauri::LogicalPosition::new(position.x, position.y).to_physical::<i32>(scale);
            let to_size = tauri::LogicalSize::new(width, height).to_physical::<u32>(scale);
            toolset_fit::with_memory(|memory| {
                record_creation_fit(
                    memory,
                    label,
                    (to.x, to.y),
                    (to_size.width, to_size.height),
                    scale,
                )
            });
        }
    }
    (position, width, height)
}

fn ensure_toolset_window<R: Runtime>(
    app: &tauri::AppHandle<R>,
    toolset_id: &str,
    geometry: Option<&ToolsetWindowGeometry>,
) -> Result<(), String> {
    let label = toolset_window_label(toolset_id);
    let resizable = toolset_is_resizable(toolset_id);

    if let Some(window) = app.get_webview_window(&label) {
        // Already built — but it may have been created (or dragged) offscreen earlier, or the
        // display it lived on may have been unplugged while it was hidden. Re-clamp on the way in,
        // so re-opening from View ▸ Toolbars is always enough to recover a lost palette. The clamp
        // moves a toolbar only when its grip rail is unreachable.
        let hidden = !window.is_visible().unwrap_or(false);
        // A palette closed while pinned (palette_map_pin) may still sit at the window manager's
        // clamp; it reopens from the position saved at the close, as long as nothing moved it
        // since. Read before the recovery, which judges that same frame.
        let closed_pin = if hidden {
            closed_pin_for_map(&window)
        } else {
            None
        };
        let moved_to =
            recover_offscreen_toolset_window(app, &window, resizable, TOOLSET_REOPEN_PATH);
        // Its page has painted, so show it now — unless it is still waiting for its first paint
        // (Windows, palette_first_paint.rs), whose reveal will show it.
        if !palette_first_paint::reopened(&label) {
            // X11: showing a hidden palette maps it again, and the window manager may place it.
            if hidden {
                pin_palette_for_map(app, &window, resizable, moved_to, closed_pin, "reopen");
            }
            window.show().map_err(|error| error.to_string())?;
            if hidden {
                correct_pinned_palette_after_map(&window, "reopen");
            }
            // A reopened palette keeps its old z-order slot on Windows; raise it above the other
            // floating windows without activating it, as macOS's orderFront below does. It is
            // shown already, so a failed raise is logged and the reopen still succeeds.
            #[cfg(not(target_os = "macos"))]
            {
                let target = window.clone();
                if let Err(error) = run_on_main_thread_blocking(&window, move || {
                    raise_shown_window(&target, RaiseMode::AboveSiblings)
                }) {
                    eprintln!("chemdraft: could not raise reopened palette {label}: {error}");
                }
            }
        }
        configure_toolset_utility_window(&window, true)?;
        return Ok(());
    }

    // Title / size / default position all come from JS (which owns the toolbar registry). A None
    // geometry means a caller that isn't a normal open (focus of a not-yet-created window, or a
    // legacy alias); give it a generic placeholder instead of reading the manifest.
    let (title, width, height, default_position) = match geometry {
        Some(geometry) => (
            format!("ChemDraft {}", geometry.title),
            geometry.width,
            geometry.height,
            ToolsetWindowPosition {
                x: geometry.x,
                y: geometry.y,
            },
        ),
        None => (
            "ChemDraft Toolbar".to_string(),
            200.0,
            400.0,
            ToolsetWindowPosition { x: 88.0, y: 154.0 },
        ),
    };
    let layout = load_toolset_layout_state(app);
    let saved = layout.toolsets.get(toolset_id);
    // A resizable palette is sized at the page zoom known now, read and recorded in one step
    // (resizable_toolset_zoom; 1 off Linux). A fixed palette is sized by its content fit.
    let build_size = resizable.then(|| {
        resizable_toolset_zoom::begin_build(
            app,
            &label,
            saved.and_then(|state| state.saved_size(resizable)),
            (width, height),
            layout.palette_page_zoom,
        )
    });
    let (width, height) = build_size.map_or((width, height), |size| size.logical);
    // A persisted position wins (the user moved it before); otherwise the JS-supplied default.
    // Either way it's clamped onto an attached monitor — a position saved on a display that's since
    // been unplugged would otherwise open the palette offscreen with no way to get it back.
    let saved_position = saved.and_then(PersistedToolsetState::position);
    // Linux and Windows carry the menu bar inside the document window: a first-ever placement
    // stays clear of it, so the Main toolbar never covers the menus. Saved positions are the user's.
    let position = saved_position.unwrap_or_else(|| {
        toolset_fit::position_clear_of_document_chrome(
            default_position,
            (width, height),
            document_chrome_frame(app),
            TOOLSET_DOCUMENT_CHROME_GAP,
        )
    });
    // The frame asked for, before the clamp: placed again if a page zoom learned while the window
    // is built changes its size (resizable_toolset_zoom::finish_build).
    let requested_position = position;
    #[cfg(not(windows))]
    let (position, width, height) = clamp_creation_toolset_frame(
        app,
        &label,
        position,
        (width, height),
        resizable,
        saved_position.is_some(),
        false,
    );
    // Windows: a toolbar opens fully on screen (owner rule, 1.2.5). One whose frame at this size
    // runs past the work area moves up/left just enough, and the move is a fit: never saved, so
    // the toolbar opens at the user's spot again once it fits there (B9). Its size here is the
    // registry's; the first content fit, which gives it its real size, applies the same rule.
    #[cfg(windows)]
    let placement = clamp_windows_toolset_frame(
        app,
        &label,
        ToolsetFrameOrigin::Logical(position, saved.and_then(|state| state.position_scale)),
        (width, height),
        resizable,
        Some(panel_window_frame::InsideRule::Opening),
    )
    .map(|(placement, adjusted, kept_inside_from)| {
        record_windows_creation_fit(
            &label,
            placement,
            adjusted,
            saved_position.is_some(),
            kept_inside_from,
        );
        placement
    });

    // Keep every palette GtkWindow resizable on Linux. On native Wayland, a non-resizable
    // GtkWindow's fixed size hints can conflict with the compositor's configure (Weston's kiosk
    // fullscreen). On X11/XWayland, GTK 3 never shrinks a non-resizable window below 200x200, so
    // every smaller palette gained an empty grey band (Main: 1311x200 for 85 px of content). X11
    // content-fit palettes are pinned with min = max size hints instead
    // (utility_window::pin_content_fit_frame), so the user still cannot resize them.
    #[cfg(target_os = "linux")]
    let native_resizable = true;
    #[cfg(not(target_os = "linux"))]
    let native_resizable = resizable;
    // A creation that fails from here on leaves no window, so no Destroyed event clears a fit
    // recorded above; a stale one would swallow the next window's first matching Moved or Resized.
    let forget_creation_fit = || {
        toolset_fit::with_memory(|memory| memory.forget(&label));
        resizable_toolset_zoom::with_state(|zoom| zoom.forget(&label));
    };
    let native_wayland =
        utility_window::uses_native_wayland(app).inspect_err(|_| forget_creation_fit())?;

    windows_activation_log::frame_set(&label, "toolbar creation", "logical", || {
        ((position.x, position.y), (width, height))
    });
    let builder = utility_window_builder(
        WebviewWindowBuilder::new(
            app,
            label.clone(),
            WebviewUrl::App(
                format!("/?window=toolset&toolsetId={toolset_id}&resizable={resizable}").into(),
            ),
        ),
        app,
    )
    .inspect_err(|_| forget_creation_fit())?
    .title(title)
    .inner_size(width, height)
    .accept_first_mouse(true)
    .focusable(toolset_window_focusable())
    .resizable(native_resizable)
    .maximizable(resizable)
    .decorations(false)
    // Overlapping palettes need a visible edge, matching the popover's native shadow.
    .shadow(true)
    .skip_taskbar(true);
    #[cfg(not(windows))]
    let builder = if native_wayland {
        builder
    } else {
        builder.position(position.x, position.y)
    };
    // Windows: hidden with the palette's background as its first frame, until its page paints.
    let builder =
        palette_first_paint::builder_step(builder, palette_first_paint::PaletteWindowKind::Toolbar);
    #[cfg(windows)]
    let builder = if placement.is_some() {
        // Tao's builder accepts logical positions only. Set the physical frame before showing
        // the window so it does not flash at an ambiguous logical position on another display.
        builder
    } else {
        builder.position(position.x, position.y)
    };
    // Only scrolling inspectors need a floor for manual resize. A toolbar's frame is fixed
    // at the DOM's measured size until the next fit. A floor here would leave narrow grids padded.
    let min_size = build_size.map_or((0.0, 0.0), |size| size.min);
    let builder = if resizable {
        builder.min_inner_size(min_size.0, min_size.1)
    } else {
        builder
    };
    // Record label -> id so the Moved/Destroyed handlers and enumeration can resolve the toolset
    // without the manifest (the label itself is lossy).
    if let Ok(mut labels) = app.state::<ToolsetWindowDirectory>().labels.lock() {
        labels.insert(label.clone(), toolset_id.to_string());
    }
    let window = match builder.build() {
        Ok(window) => window,
        Err(error) => {
            // Roll back the directory entry we optimistically inserted above, so a failed build
            // doesn't leave a phantom label -> id mapping that enumeration and label resolution
            // would treat as a real (but nonexistent) window.
            if let Ok(mut labels) = app.state::<ToolsetWindowDirectory>().labels.lock() {
                labels.remove(&label);
            }
            forget_creation_fit();
            return Err(error.to_string());
        }
    };

    disable_default_context_menus(&window);
    // A zoom learned while it was built (resizable_toolset_zoom::finish_build): the grown frame is
    // clamped into the work area like the one built.
    if let Some(size) = build_size {
        resizable_toolset_zoom::finish_build(
            app,
            &window,
            &label,
            size,
            requested_position,
            saved_position.is_some(),
            native_wayland,
        );
    }
    // Before the first map: the size hints replace GTK's 200x200 floor, and the position hint
    // keeps the window manager from re-placing the palette whenever it is shown again.
    #[cfg(target_os = "linux")]
    if !resizable && !native_wayland {
        let webview: &tauri::Webview<R> = window.as_ref();
        let pinned = utility_window::pin_content_fit_frame(
            &webview.window(),
            tauri::LogicalSize::new(width, height).into(),
        );
        panel_window::finish_installation(pinned, || {
            window.destroy().map_err(|error| error.to_string())
        })?;
    }
    utility_window::prepare(&window, utility_window::Kind::Toolbar, native_wayland)?;
    configure_toolset_utility_window(&window, true)?;
    install_toolset_input_focus(&window)?;
    install_toolset_pointer_leave(&window, toolset_id)?;
    // X11: the first map is a placement too. Keep the position chosen above (a saved one whose
    // title strip is reachable stays as the user left it).
    #[cfg(target_os = "linux")]
    if !resizable && !native_wayland {
        let window_scale = window.scale_factor().unwrap_or(1.0);
        let built =
            tauri::LogicalPosition::new(position.x, position.y).to_physical::<i32>(window_scale);
        // The frame the window manager maps and may clamp: the size the window is built with
        // (pinned with min = max hints above; a borderless palette's outer frame is its content).
        // Tao's `outer_size()` is no reading of it yet: until the first configure event it
        // returns the window's root origin, a position (tao 0.35 linux/window.rs). The content
        // fit records its own size later (resized_by_chemdraft), so both frames stay known.
        let size = Some(creation_pin_frame((width, height), window_scale));
        palette_frame_log(format_args!(
            "pin label={label} path=creation pin={:?} size={size:?}",
            (built.x, built.y)
        ));
        palette_map_pin::with_pins(|pins| {
            pins.pin(&label, (built.x, built.y), size, std::time::Instant::now())
        });
    }
    #[cfg(target_os = "linux")]
    {
        utility_window::set_visible(&window, true)?;
        // X11: the first map is judged like a re-show, and starts the creation pin's clock.
        correct_pinned_palette_after_map(&window, "creation");
        if palette_frame_log_enabled() {
            let webview: &tauri::Webview<R> = window.as_ref();
            palette_scale_log(
                webview,
                "creation",
                format!(
                    "requested_logical_size=({width}, {height}) \
                     requested_logical_position=({}, {})",
                    position.x, position.y
                ),
            );
        }
    }
    #[cfg(windows)]
    {
        let target = window.clone();
        let placed = run_on_main_thread_blocking(&window, move || {
            if let Some(placement) = placement {
                let webview: &tauri::Webview<R> = target.as_ref();
                panel_full_size::apply(&webview.window(), placement, "initial toolbar placement")?;
            }
            // Stays hidden until its page reports its first paint, or the fallback fires; a
            // palette closed or minimized meanwhile is not shown by either (palette_first_paint.rs).
            palette_first_paint::arm_toolbar(&target);
            Ok::<(), String>(())
        })
        .and_then(|result| result);
        panel_window::finish_installation(placed, || {
            window.destroy().map_err(|error| error.to_string())
        })?;
    }
    Ok(())
}

/// Install once at construction, including native focus-loss delivery for every input lease.
fn install_toolset_input_focus<R: Runtime>(window: &tauri::WebviewWindow<R>) -> Result<(), String> {
    let target = window.clone();
    let installed =
        run_on_main_thread_blocking(window, move || panel_window::install_input_focus(&target))
            .and_then(|result| result);
    panel_window::finish_installation(installed, || {
        window.destroy().map_err(|error| error.to_string())
    })
}

/// Linux (B5): when the pointer leaves a palette, or another window covers it, hide the shared
/// tooltip at once and tell the palette, which clears its tooltip state (PaletteWindow). WebKitGTK
/// did not always deliver the DOM pointerleave, and the tooltip stayed up until the next hover.
/// A no-op on macOS and Windows (utility_window::on_pointer_leave).
fn install_toolset_pointer_leave<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    toolset_id: &str,
) -> Result<(), String> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    let toolset_id = toolset_id.to_owned();
    let installed = utility_window::on_pointer_leave(window, move || {
        // Best-effort: the palette's own hide below still runs if the native hide fails.
        let _ = hide_toolset_tooltip(&app);
        let _ = app.emit_to(
            label.as_str(),
            PALETTE_POINTER_LEAVE_EVENT,
            PalettePointerLeavePayload {
                toolset_id: toolset_id.clone(),
            },
        );
    });
    panel_window::finish_installation(installed, || {
        window.destroy().map_err(|error| error.to_string())
    })
}

/// Run `task` on the main thread and wait for its result. AppKit is main-thread-only, and the
/// window-creating commands are `async` (a tokio worker — required for WebView2 on Windows), so every
/// raw NSWindow call they reach must be marshalled. Tauri runs the closure inline when already on the
/// main thread, so this is also safe to call from there (the result is sent before `recv` blocks).
fn run_on_main_thread_blocking<R: Runtime, M: Manager<R>, T: Send + 'static>(
    window: &M,
    task: impl FnOnce() -> T + Send + 'static,
) -> Result<T, String> {
    let (sender, receiver) = std::sync::mpsc::sync_channel(1);
    window
        .app_handle()
        .run_on_main_thread(move || {
            let _ = sender.send(task());
        })
        .map_err(|error| error.to_string())?;
    receiver
        .recv()
        .map_err(|_| "The main thread dropped a window-configuration task.".to_string())
}

#[cfg(target_os = "macos")]
fn configure_toolset_utility_window<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    order_front: bool,
) -> Result<(), String> {
    let target = window.clone();
    run_on_main_thread_blocking(window, move || {
        configure_toolset_utility_window_on_main_thread(&target, order_front)
    })?
}

#[cfg(target_os = "macos")]
fn configure_toolset_utility_window_on_main_thread<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    order_front: bool,
) -> Result<(), String> {
    let ns_window_ptr = window.ns_window().map_err(|error| error.to_string())? as *mut NSWindow;
    let Some(ns_window) = (unsafe { ns_window_ptr.as_ref() }) else {
        return Err("Could not access native ChemDraft toolbar window.".to_string());
    };

    let style = ns_window.styleMask()
        | NSWindowStyleMask::UtilityWindow
        | NSWindowStyleMask::NonactivatingPanel;
    ns_window.setStyleMask(style);
    ns_window.setLevel(toolset_utility_window_level(window.label()));
    ns_window.setHidesOnDeactivate(toolset_window_hides_on_deactivate());
    ns_window.setCanHide(true);
    ns_window.setIgnoresMouseEvents(false);
    ns_window.setAcceptsMouseMovedEvents(true);
    ns_window.setAnimationBehavior(NSWindowAnimationBehavior::UtilityWindow);

    let mut collection_behavior = ns_window.collectionBehavior();
    collection_behavior.insert(
        NSWindowCollectionBehavior::Transient
            | NSWindowCollectionBehavior::Auxiliary
            | NSWindowCollectionBehavior::IgnoresCycle
            | NSWindowCollectionBehavior::MoveToActiveSpace,
    );
    collection_behavior.remove(NSWindowCollectionBehavior::CanJoinAllApplications);
    ns_window.setCollectionBehavior(collection_behavior);
    window
        .set_focusable(toolset_window_focusable())
        .map_err(|error| error.to_string())?;
    // A hidden pre-warm build (the popover's first creation) sets its utility traits here but must
    // NOT be ordered front yet — it reveals itself once its webview has painted real content, so the
    // user never sees a blank window loading. Every other caller shows immediately.
    if order_front {
        ns_window.orderFront(None);
    }

    Ok(())
}

/// Local (top-left origin, logical px) pointer position inside a palette window. Tagged with the
/// toolset id because a plain JS `listen()` receives events regardless of the emit target — each
/// palette filters to its own id (the same pattern the popover-content events use).
#[cfg(target_os = "macos")]
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PalettePointerPayload {
    toolset_id: String,
    x: f64,
    y: f64,
}

/// The PALETTE_POINTER_LEAVE_EVENT payload, on every platform that emits it (see that constant).
#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct PalettePointerLeavePayload {
    toolset_id: String,
}

/// Feed hover into the palette webviews. The palettes are non-activating panels that never become
/// the key window (deliberately — clicking them must not steal the document's focus), and macOS
/// only routes mouseMoved/hover to the key window; WKWebView's own tracking is key-window-scoped
/// too, so CSS :hover, pointerenter, and therefore tooltips simply never fire in them (adding our
/// own NSTrackingArea was tried and WebKit still swallowed it). Instead: poll the real cursor on
/// the main thread, hit-test which palette window is frontmost under it (windowNumberAtPoint sees
/// every on-screen window, so anything overlapping a palette correctly suppresses hover), and push
/// window-local coordinates into that palette; PaletteWindow synthesizes pointerover/out from them.
#[cfg(target_os = "macos")]
fn start_palette_pointer_feed(app: tauri::AppHandle) {
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    struct FeedState {
        /// (window label, toolset id) currently under the cursor.
        last: Option<(String, String)>,
        last_x: f64,
        last_y: f64,
    }

    fn emit_leave(app: &tauri::AppHandle, label: &str, toolset_id: String) {
        // Hide the shared tooltip natively first, as Linux does on its native leave
        // (install_toolset_pointer_leave). The palette's own hide depends on a synthetic
        // pointerout reaching a node React still renders; when that node was re-rendered away,
        // the tooltip stayed on screen. Best-effort: the palette still hears the leave below.
        let _ = hide_toolset_tooltip(app);
        let _ = app.emit_to(
            label,
            PALETTE_POINTER_LEAVE_EVENT,
            PalettePointerLeavePayload { toolset_id },
        );
    }

    let state: Arc<Mutex<FeedState>> = Arc::new(Mutex::new(FeedState::default()));
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(60));
        let app_handle = app.clone();
        let state = Arc::clone(&state);
        let _ = app.run_on_main_thread(move || {
            let Some(mtm) = MainThreadMarker::new() else {
                return;
            };
            // Bottom-left-origin global screen points; NSWindow frames share the same space.
            let mouse = NSEvent::mouseLocation();
            let front_window_number =
                NSWindow::windowNumberAtPoint_belowWindowWithWindowNumber(mouse, 0, mtm);

            let mut entries: Vec<(String, String)> = app_handle
                .state::<ToolsetWindowDirectory>()
                .labels
                .lock()
                .map(|labels| {
                    labels
                        .iter()
                        .map(|(label, toolset_id)| (label.clone(), toolset_id.clone()))
                        .collect()
                })
                .unwrap_or_default();
            // Report windows now share the palettes' non-key hover limitation. Reuse the feed;
            // their native label is the identity, so no plugin id or extra authority is needed.
            entries.extend(
                app_handle
                    .webview_windows()
                    .into_keys()
                    .filter(|label| is_plugin_panel_window_label(label))
                    .map(|label| (label.clone(), label)),
            );

            let mut hovered: Option<(String, PalettePointerPayload)> = None;
            for (label, toolset_id) in entries {
                let Some(window) = app_handle.get_webview_window(&label) else {
                    continue;
                };
                if !window.is_visible().unwrap_or(false) {
                    continue;
                }
                let Ok(ns_window_ptr) = window.ns_window() else {
                    continue;
                };
                let Some(ns_window) = (unsafe { (ns_window_ptr as *mut NSWindow).as_ref() }) else {
                    continue;
                };
                if ns_window.windowNumber() != front_window_number {
                    continue;
                }
                // Borderless panel: content rect == frame, so frame-local is webview-local. Flip
                // the y axis to the web's top-left origin; points == CSS px.
                let frame = ns_window.frame();
                hovered = Some((
                    label,
                    PalettePointerPayload {
                        toolset_id,
                        x: mouse.x - frame.origin.x,
                        y: frame.size.height - (mouse.y - frame.origin.y),
                    },
                ));
                break;
            }

            // Decide under the feed's lock, then release it before any native tooltip hide or
            // window event, so no window call ever runs while the feed state is held.
            let mut leave: Option<(String, String)> = None;
            let mut enter: Option<(String, PalettePointerPayload)> = None;
            {
                let Ok(mut state) = state.lock() else {
                    return;
                };
                match hovered {
                    Some((label, payload)) => {
                        let changed = state
                            .last
                            .as_ref()
                            .map(|(last_label, _)| last_label != &label)
                            .unwrap_or(true);
                        let moved = (payload.x - state.last_x).abs() >= 1.0
                            || (payload.y - state.last_y).abs() >= 1.0;
                        if changed {
                            leave = state.last.take();
                        }
                        if changed || moved {
                            state.last_x = payload.x;
                            state.last_y = payload.y;
                            state.last = Some((label.clone(), payload.toolset_id.clone()));
                            enter = Some((label, payload));
                        }
                    }
                    None => {
                        leave = state.last.take();
                    }
                }
            }
            if let Some((previous_label, previous_toolset)) = leave {
                emit_leave(&app_handle, &previous_label, previous_toolset);
            }
            if let Some((label, payload)) = enter {
                let _ = app_handle.emit_to(label.as_str(), PALETTE_POINTER_EVENT, payload);
            }
        });
    });
}

#[cfg(not(target_os = "macos"))]
fn start_palette_pointer_feed(_app: tauri::AppHandle) {}

fn toolset_window_focusable() -> bool {
    false
}

#[cfg(target_os = "macos")]
fn toolset_utility_window_level(label: &str) -> NSWindowLevel {
    // AppKit can bring the clicked palette forward when the opening mouse press ends.
    // orderFront only wins within a level: popovers need their own higher level on every
    // creation/reuse/reveal, so palette clicks and focus leases cannot cover them.
    // Windows keeps its document ownership and nonactivating HWND_TOP raise (RaiseMode::Top).
    if label.starts_with("toolset-popover-") {
        NSFloatingWindowLevel + 1
    } else {
        NSFloatingWindowLevel
    }
}

#[cfg(target_os = "macos")]
fn toolset_window_hides_on_deactivate() -> bool {
    true
}

/// AppKit applies its panel level during reconfiguration. Linux applies its GTK hints only
/// before the first show in [`utility_window::prepare`].
#[cfg(not(target_os = "macos"))]
fn configure_toolset_utility_window<R: Runtime>(
    _window: &tauri::WebviewWindow<R>,
    _order_front: bool,
) -> Result<(), String> {
    Ok(())
}

/// Set ownership and initial activation for toolbars and the tooltip.
/// On Linux, Tauri sets GTK's transient parent at construction. Keep the window hidden until
/// [`utility_window::prepare`] applies the GTK hints. On Windows:
/// - **owned by the document window**, given to tao at build time: an owned window stays above its
///   owner, hides while it is minimized and is destroyed with it — and tao creates it as a popup
///   without `WS_EX_APPWINDOW`. (Setting `GWLP_HWNDPARENT` afterwards left tao believing the window
///   was unowned, so it kept `WS_EX_APPWINDOW` — an Alt+Tab entry per palette — and re-applied it
///   on every style change.)
/// - **not focused when shown**: tao then shows it with `SW_SHOWNOACTIVATE`. With the default
///   `focused(true)` every show was `SW_SHOW`, which activated the palette (despite
///   `focusable(false)`), greyed the document's title bar and took its keystrokes.
fn utility_window_builder<'a, R: Runtime, M: Manager<R>>(
    builder: WebviewWindowBuilder<'a, R, M>,
    app: &tauri::AppHandle<R>,
) -> Result<WebviewWindowBuilder<'a, R, M>, String> {
    #[cfg(windows)]
    {
        let builder = builder.focused(false);
        let owner = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .and_then(|main| main.hwnd().ok());
        Ok(match owner {
            Some(owner) => builder.owner_raw(owner),
            None => builder,
        })
    }
    #[cfg(target_os = "linux")]
    {
        let main = app
            .get_webview_window(MAIN_WINDOW_LABEL)
            .ok_or("The document window is unavailable for this utility window.")?;
        builder
            .focused(false)
            .visible(false)
            .parent(&main)
            .map_err(|error| error.to_string())
    }
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = app;
        Ok(builder)
    }
}

fn toolset_state<R: Runtime>(
    app: &tauri::AppHandle<R>,
    toolset_id: &str,
) -> Result<ToolsetWindowState, String> {
    match app.get_webview_window(&toolset_window_label(toolset_id)) {
        Some(window) => {
            // A palette still hidden until its first paint (Windows) is open, not closed.
            let actual_visible = window.is_visible().unwrap_or(false)
                || palette_first_paint::opening(window.label());
            let visible = UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .visible(window.label(), actual_visible);
            Ok(ToolsetWindowState {
                toolset_id: toolset_id.to_string(),
                open: visible,
                focused: visible && window.is_focused().unwrap_or(false),
                position: current_toolset_window_position(&window)
                    .or_else(|| persisted_toolset_position(app, toolset_id)),
            })
        }
        None => Ok(ToolsetWindowState {
            toolset_id: toolset_id.to_string(),
            open: false,
            focused: false,
            position: persisted_toolset_position(app, toolset_id),
        }),
    }
}

fn toolset_window_label(toolset_id: &str) -> String {
    let suffix: String = toolset_id
        .chars()
        .map(|character| {
            if character.is_ascii_alphanumeric() {
                character
            } else {
                '-'
            }
        })
        .collect();
    format!("toolset-{suffix}")
}

fn toolset_id_for_window_label<R: Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
) -> Option<String> {
    app.state::<ToolsetWindowDirectory>()
        .labels
        .lock()
        .ok()?
        .get(label)
        .cloned()
}

fn toolset_toggle_command_id(toolset_id: &str) -> String {
    format!("{TOOLSET_TOGGLE_PREFIX}{toolset_id}")
}

fn is_routed_menu_command(command_id: &str) -> bool {
    MENU_COMMAND_IDS.contains(&command_id)
        || (cfg!(target_os = "linux") && LINUX_WINDOW_COMMAND_IDS.contains(&command_id))
        || native_clipboard_edit_command(command_id).is_some()
        || command_id.starts_with(TOOLSET_TOGGLE_PREFIX)
        || command_id.starts_with(PLUGIN_COMMAND_PREFIX)
}

const TOOLSET_TITLE_HEIGHT: f64 = 22.0;
/// macOS resizable palettes (Drawn Structure Settings, Molecular Inspector) move their close dot
/// out of AppKit's resize corner, to 20-30 px from the top (App.css,
/// `.palette-close-button[data-resize-corner-inset="macos"]`: top 20 px, 10 px high), below the
/// 22 px every other palette's title strip needs kept clear of Main.
const MACOS_RESIZABLE_TOOLSET_TITLE_HEIGHT: f64 = 30.0;

/// How much of a palette, from its top, the Main toolbar must leave uncovered when ChemDraft places
/// it: its grip rail and close control. Taller only where the dot moved (macOS resizable palettes).
/// Each placement routine passes the platform it places for, so the Windows routine keeps 22 pt
/// when it runs in a test on a Mac.
fn toolset_title_clearance_height(platform: ContentFitPlatform, resizable: bool) -> f64 {
    if platform == ContentFitPlatform::MacOs && resizable {
        MACOS_RESIZABLE_TOOLSET_TITLE_HEIGHT
    } else {
        TOOLSET_TITLE_HEIGHT
    }
}
/// Width of a palette's grip rail, the drag surface on its left edge with the close control at its
/// top (`.palette-window-shell > .palette-title` in App.css). Palettes have no title row.
const TOOLSET_GRIP_RAIL_WIDTH: f64 = 14.0;
/// How much of the grip rail, from its top, must lie on a work area for the palette to count as
/// reachable: the 14 px close control and the first grip dots below it. The same height the old
/// title row needed, so the top and bottom edges are judged as before.
const TOOLSET_GRIP_RAIL_REACH_HEIGHT: f64 = 22.0;
/// The Main toolbar, which stacks above the other palettes (`DEFAULT_TOOLSET_ID` in TypeScript).
const MAIN_TOOLSET_ID: &str = "core.main";
/// Space between the document window's menu bar and a palette placed below it.
const TOOLSET_DOCUMENT_CHROME_GAP: f64 = 8.0;
/// Height of the menu bar GTK draws inside the document window's client area (Breeze and Adwaita
/// draw about 26-30 px at scale 1; this errs on the side of clearing it).
#[cfg(target_os = "linux")]
const DOCUMENT_IN_CLIENT_MENU_BAR_HEIGHT: f64 = 32.0;
/// Windows draws the menu bar in the non-client area, above the client origin.
#[cfg(not(any(target_os = "linux", target_os = "macos")))]
const DOCUMENT_IN_CLIENT_MENU_BAR_HEIGHT: f64 = 0.0;

/// The document window's title and menu bars in global logical points, where a palette's first
/// placement must not go. `None` while it is hidden or minimized.
#[cfg(not(target_os = "macos"))]
fn document_chrome_frame<R: Runtime>(app: &tauri::AppHandle<R>) -> Option<ScreenRect> {
    let document = app.get_webview_window(MAIN_WINDOW_LABEL)?;
    if !document.is_visible().unwrap_or(false) || document.is_minimized().unwrap_or(true) {
        return None;
    }
    let scale = document
        .scale_factor()
        .ok()
        .filter(|scale| scale.is_finite() && *scale > 0.0)?;
    let outer = document.outer_position().ok()?;
    let inner = document.inner_position().ok()?;
    let width = document.outer_size().ok()?.width;
    Some(toolset_fit::document_chrome(
        (f64::from(outer.x) / scale, f64::from(outer.y) / scale),
        f64::from(inner.y) / scale,
        f64::from(width) / scale,
        DOCUMENT_IN_CLIENT_MENU_BAR_HEIGHT,
    ))
}

/// macOS uses the global menu bar, so a palette cannot cover the document's menus (unchanged).
#[cfg(target_os = "macos")]
fn document_chrome_frame<R: Runtime>(_app: &tauri::AppHandle<R>) -> Option<ScreenRect> {
    None
}

/// A monitor's full bounds in global logical points.
#[cfg(not(windows))]
fn monitor_logical_bounds(monitor: &tauri::Monitor) -> (f64, f64, f64, f64) {
    let scale = monitor.scale_factor();
    let origin = monitor.position().to_logical::<f64>(scale);
    let size = monitor.size().to_logical::<f64>(scale);
    (
        origin.x,
        origin.y,
        origin.x + size.width,
        origin.y + size.height,
    )
}

/// The scale of the monitor holding a global logical point (1.0 when none does).
#[cfg(not(windows))]
fn scale_at_logical_point<R: Runtime>(app: &tauri::AppHandle<R>, x: f64, y: f64) -> f64 {
    monitor_query::available_monitors(app)
        .ok()
        .and_then(|monitors| {
            monitors
                .iter()
                .find(|monitor| {
                    let (left, top, right, bottom) = monitor_logical_bounds(monitor);
                    (left..right).contains(&x) && (top..bottom).contains(&y)
                })
                .map(tauri::Monitor::scale_factor)
        })
        .filter(|scale| scale.is_finite() && *scale > 0.0)
        .unwrap_or(1.0)
}

/// A monitor's work area (minus menu bar and Dock) in the same logical points.
fn monitor_logical_work_area(monitor: &tauri::Monitor) -> ScreenRect {
    let scale = monitor.scale_factor();
    let area = monitor_query::work_area(monitor);
    let origin = area.position.to_logical::<f64>(scale);
    let size = area.size.to_logical::<f64>(scale);
    ScreenRect::new(origin.x, origin.y, size.width, size.height)
}

fn inspector_frame_in_work_area(
    position: ToolsetWindowPosition,
    size: (f64, f64),
    area: ScreenRect,
) -> (ToolsetWindowPosition, f64, f64) {
    let frame = ScreenRect::new(position.x, position.y, size.0, size.1);
    match panel_window_frame::fit_frame_in_work_area(frame, area, (0.0, 0.0)) {
        Some(fitted) => (
            ToolsetWindowPosition {
                x: fitted.x,
                y: fitted.y,
            },
            fitted.width,
            fitted.height,
        ),
        None => (position, size.0, size.1),
    }
}

/// Pull a palette back onto an attached monitor. Scrolling inspectors need the full viewport
/// inside the work area, while a toolbar only needs a reachable grip rail before it fits its
/// content.
///
/// Positions are persisted in logical points, so a toolbar last parked on an external display comes
/// back at coordinates that no longer exist once that display is unplugged. The window is then
/// created successfully and painted into nowhere — which reads to the user as "the toolbar won't
/// open" even though View ▸ Toolbars shows it checked, with no UI path to recover it. Clamp onto the
/// primary monitor (the one that's certainly present) whenever the saved spot is unreachable.
///
/// Returns the frame and whether it differs from the one given. A frame this moves also keeps its
/// title strip out from under the Main toolbar (`label` is the palette being placed).
#[cfg(not(windows))]
fn clamp_toolset_frame<R: Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
    position: ToolsetWindowPosition,
    size: (f64, f64),
    resizable: bool,
) -> (ToolsetWindowPosition, f64, f64, bool) {
    let (width, height) = size;
    let monitors = match monitor_query::available_monitors(app) {
        Ok(monitors) if !monitors.is_empty() => monitors,
        // No monitor info (headless, or the platform refused): trust the saved position rather than
        // moving a window the user may have deliberately placed.
        _ => return (position, width, height, false),
    };

    let areas = monitors
        .iter()
        .map(|monitor| {
            let (left, top, right, bottom) = monitor_logical_bounds(monitor);
            (
                ScreenRect::new(left, top, right - left, bottom - top),
                monitor_logical_work_area(monitor),
            )
        })
        .collect::<Vec<_>>();
    // The platform's setting of the wide-palette exception to the grip-rail rule, judged at `size`:
    // the frame the palette has (a recovery) or is built with (a creation, before its content fit
    // gives it its real width; a fit then returns it to its saved spot, B9).
    let reach = WidePaletteReach::current();
    let area = toolset_work_area_for_origin(
        position,
        width,
        toolset_monitor_choice_reach(resizable, reach),
        &areas,
    )
    .unwrap_or_else(|| {
        let primary = monitor_query::primary_monitor(app).ok().flatten();
        monitor_logical_work_area(primary.as_ref().unwrap_or(&monitors[0]))
    });
    // macOS and Linux draw palettes with no frame outside their client area.
    let (clamped, width, height) = toolset_frame_in_work_area(
        position,
        size,
        resizable,
        area,
        panel_window_frame::LogicalFrameEdges::NONE,
        reach,
    );
    if !toolset_frame_differs(position, size, clamped, (width, height)) {
        return (clamped, width, height, false);
    }
    let Some((toolbar, scale)) = main_toolbar_frame(app, label) else {
        return (clamped, width, height, true);
    };
    let toolbar = ScreenRect::new(
        toolbar.x / scale,
        toolbar.y / scale,
        toolbar.width / scale,
        toolbar.height / scale,
    );
    let (clamped, width, height, _) = toolset_fit::frame_clear_of_toolbar(
        clamped,
        (width, height),
        resizable,
        area,
        toolbar,
        // macOS or Linux, the platforms this routine places for.
        toolset_title_clearance_height(ContentFitPlatform::current(), resizable),
        resizable_toolset_zoom::with_state(|zoom| zoom.min_size_of(label)).1,
    );
    (clamped, width, height, true)
}

/// Whether two logical palette frames differ by half a point or more on any edge.
fn toolset_frame_differs(
    position: ToolsetWindowPosition,
    size: (f64, f64),
    other_position: ToolsetWindowPosition,
    other_size: (f64, f64),
) -> bool {
    [
        position.x - other_position.x,
        position.y - other_position.y,
        size.0 - other_size.0,
        size.1 - other_size.1,
    ]
    .into_iter()
    .any(|difference| difference.abs() >= 0.5)
}

/// Whether the palette with this window label is the Main toolbar, for the keep-inside rule
/// ([`panel_window_frame::fixed_position_after_refit`]), with `edges`, its window's visible-frame
/// edges ([`refit_palette_of`]), which the rule and the work-area clamp judge every palette by.
fn refit_palette(
    label: &str,
    edges: panel_window_frame::VisibleFrameEdges,
) -> panel_window_frame::RefitPalette {
    if label == toolset_window_label(MAIN_TOOLSET_ID) {
        panel_window_frame::RefitPalette::Main(edges)
    } else {
        panel_window_frame::RefitPalette::Other(edges)
    }
}

/// [`refit_palette`] for a live palette window, reading its visible-frame edges natively
/// ([`palette_visible_frame_edges`]).
fn refit_palette_of<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> panel_window_frame::RefitPalette {
    refit_palette(window.label(), palette_visible_frame_edges(window))
}

/// A palette window's visible frame against its outer origin and client size, in physical pixels
/// ([`panel_window_frame::VisibleFrameEdges`]).
///
/// Windows: `outer_position` is `GetWindowRect`'s, which includes the invisible resize border
/// (11 px at 200% on the 12-13 hands-on: Main at outer x 39 showed its frame from 50, and its
/// visible frame was 4 px wider and 4 px taller than its client area); DWM's
/// extended frame bounds are what is visible ([`monitor_query::window_visible_frame`], also used for
/// the popovers and the document window). Its insets come back in the window's logical units, so
/// they are scaled back by the same window scale. A window whose frame cannot be read keeps its
/// whole outer rectangle as visible (the reader's fallback), which can only keep it further inside.
/// macOS and Linux draw these borderless windows with no separate frame, and send no rescale.
#[cfg(not(target_os = "linux"))]
fn palette_visible_frame_edges<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> panel_window_frame::VisibleFrameEdges {
    if !cfg!(windows) {
        return panel_window_frame::VisibleFrameEdges::NONE;
    }
    let Ok(scale) = window.scale_factor() else {
        return panel_window_frame::VisibleFrameEdges::NONE;
    };
    monitor_query::window_visible_frame(window)
        .map(monitor_query::VisibleFrameInsets::sides)
        .and_then(|(left, top, right, bottom)| {
            let physical = |inset: f64| {
                let inset = (inset * scale).round();
                (inset.is_finite() && inset.abs() <= f64::from(u16::MAX)).then_some(inset as i32)
            };
            Some(panel_window_frame::VisibleFrameEdges {
                left: physical(left)?,
                top: physical(top)?,
                right: physical(right)?,
                bottom: physical(bottom)?,
            })
        })
        .unwrap_or(panel_window_frame::VisibleFrameEdges::NONE)
}

#[cfg(target_os = "linux")]
fn palette_visible_frame_edges<R: Runtime>(
    _window: &tauri::WebviewWindow<R>,
) -> panel_window_frame::VisibleFrameEdges {
    panel_window_frame::VisibleFrameEdges::NONE
}

/// The rounding allowance (physical pixels) a fit's own native events get
/// ([`toolset_fit::FittedFrame::tolerance`]): none for a rescale move of the Main toolbar
/// (`kept_inside`, the rule that moved it), so a small drag the user makes right after it (Main
/// moved from 50 to 35, then dragged to 37) is theirs and later recoveries keep it, not skipped as
/// the fit's own report. Windows sets and reports these frames in whole physical pixels, and only
/// Windows sends a rescale. Every other fit keeps [`toolset_fit::tolerance`].
fn refit_tolerance(
    label: &str,
    kept_inside: Option<panel_window_frame::InsideRule>,
    scale: f64,
) -> i32 {
    match kept_inside {
        Some(panel_window_frame::InsideRule::Rescaled(_))
            if refit_palette(label, panel_window_frame::VisibleFrameEdges::NONE).is_main() =>
        {
            0
        }
        _ => toolset_fit::tolerance(scale),
    }
}

/// The Main toolbar's live outer frame in physical pixels, and its scale, unless it is the palette
/// being placed or is hidden or minimized.
fn main_toolbar_frame<R: Runtime>(
    app: &tauri::AppHandle<R>,
    placing_label: &str,
) -> Option<(ScreenRect, f64)> {
    let label = toolset_window_label(MAIN_TOOLSET_ID);
    if label == placing_label {
        return None;
    }
    let window = app.get_webview_window(&label)?;
    if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(true) {
        return None;
    }
    let scale = window.scale_factor().ok()?;
    if !scale.is_finite() || scale <= 0.0 {
        return None;
    }
    let position = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    Some((
        ScreenRect::new(
            f64::from(position.x),
            f64::from(position.y),
            f64::from(size.width),
            f64::from(size.height),
        ),
        scale,
    ))
}

/// A palette's saved layout entry, read through its window label.
fn saved_toolset_state<R: Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
) -> Option<PersistedToolsetState> {
    let toolset_id = toolset_id_for_window_label(app, label)?;
    load_toolset_layout_state(app)
        .toolsets
        .get(&toolset_id)
        .cloned()
}

/// The saved layout entry a content fit returns a fitted palette to. On Windows a position still
/// queued on the layout writer (a drag it has not saved yet) replaces the file's, so the fit returns
/// it to where the user last put it rather than to the position before
/// (toolset_fit::QueuedPositions). Recovery and every other platform read the file as it is.
fn content_fit_saved_toolset_state<R: Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
) -> Option<PersistedToolsetState> {
    let queued = toolset_id_for_window_label(app, label).and_then(|toolset_id| {
        toolset_fit::with_queued_positions(|queued| queued.get(&toolset_id))
    });
    saved_state_with_queued_position(
        saved_toolset_state(app, label),
        content_fit_queued_position(queued, cfg!(windows)),
    )
}

/// The queued position a content fit overlays: Windows only (`windows`), where queued positions are
/// recorded at all.
fn content_fit_queued_position(
    queued: Option<toolset_fit::QueuedPosition>,
    windows: bool,
) -> Option<toolset_fit::QueuedPosition> {
    queued.filter(|_| windows)
}

/// [`content_fit_saved_toolset_state`]'s overlay: the queued position and its scale replace the
/// file's.
fn saved_state_with_queued_position(
    saved: Option<PersistedToolsetState>,
    queued: Option<toolset_fit::QueuedPosition>,
) -> Option<PersistedToolsetState> {
    let Some(queued) = queued else {
        return saved;
    };
    let mut state = saved.unwrap_or_default();
    state.x = Some(queued.x);
    state.y = Some(queued.y);
    state.position_scale = queued.scale;
    Some(state)
}

/// The wide-palette setting a clamp chooses a palette's monitor with
/// ([`toolset_work_area_for_origin`]): `reach` for a fixed palette, the grip-rail rule alone for a
/// resizable inspector, which is never judged by the exception (its whole frame is kept inside the
/// work area), so its monitor is chosen as before the exception existed.
#[cfg(any(not(windows), test))]
fn toolset_monitor_choice_reach(resizable: bool, reach: WidePaletteReach) -> WidePaletteReach {
    if resizable {
        WidePaletteReach::RailOnly
    } else {
        reach
    }
}

/// The logical work area of the monitor a palette at `position`, `width` points wide, belongs to:
/// the one whose bounds hold its origin, else one it can be grabbed on (its grip rail, or with
/// `reach` the part of a palette wider than the area, [`WidePaletteReach`]).
#[cfg(any(not(windows), test))]
fn toolset_work_area_for_origin(
    position: ToolsetWindowPosition,
    width: f64,
    reach: WidePaletteReach,
    monitors: &[(ScreenRect, ScreenRect)],
) -> Option<ScreenRect> {
    monitors
        .iter()
        // The saved origin can still identify the monitor when it falls in the Dock or menu bar.
        .find(|(bounds, _)| {
            (bounds.x..bounds.x + bounds.width).contains(&position.x)
                && (bounds.y..bounds.y + bounds.height).contains(&position.y)
        })
        .or_else(|| {
            monitors.iter().find(|(_, area)| {
                area.contains_grip_rail(position.x, position.y)
                    || area
                        .contains_wide_palette_at_scale(position.x, position.y, width, 1.0, reach)
            })
        })
        .map(|(_, area)| *area)
}

/// `edges`: a fixed palette's visible-frame edges in `area`'s logical points, which its work-area
/// clamp judges by ([`toolset_position_in_work_area`]); resizable inspectors ignore them. `reach`:
/// the platform's setting of the wide-palette exception ([`WidePaletteReach`]): a fixed palette
/// whose visible frame at `size` is wider than `area` keeps its place while enough of it is on
/// `area`, where the grip-rail clamp would move it.
fn toolset_frame_in_work_area(
    position: ToolsetWindowPosition,
    size: (f64, f64),
    resizable: bool,
    area: ScreenRect,
    edges: panel_window_frame::LogicalFrameEdges,
    reach: WidePaletteReach,
) -> (ToolsetWindowPosition, f64, f64) {
    if resizable {
        return inspector_frame_in_work_area(position, size, area);
    }
    let (width, height) = size;
    if fixed_palette_kept_wide(position, size, area, edges, reach) {
        return (position, width, height);
    }
    (
        toolset_position_in_work_area(position, width, height, area, edges),
        width,
        height,
    )
}

/// Whether a fixed palette at logical outer `position` with client `size` (its visible frame by
/// `edges`, all in `area`'s logical points) is kept where it is by the wide-palette exception
/// ([`ScreenRect::contains_wide_palette_at_scale`]), where the grip-rail clamp would move it.
fn fixed_palette_kept_wide(
    position: ToolsetWindowPosition,
    size: (f64, f64),
    area: ScreenRect,
    edges: panel_window_frame::LogicalFrameEdges,
    reach: WidePaletteReach,
) -> bool {
    let visible = edges.visible_position(position);
    let (visible_width, _) = edges.visible_size(size);
    area.contains_wide_palette_at_scale(visible.x, visible.y, visible_width, 1.0, reach)
}

#[cfg(any(windows, test))]
type ToolsetMonitor = panel_window_frame::Monitor;

#[cfg(any(windows, test))]
enum ToolsetFrameOrigin {
    Physical((i32, i32), f64),
    Logical(ToolsetWindowPosition, Option<f64>),
}

#[cfg(any(windows, test))]
fn toolset_monitor_contains(monitor: &ToolsetMonitor, point: (f64, f64)) -> bool {
    let (x, y) = monitor.identity.position;
    let (width, height) = monitor.identity.size;
    let (x, y) = (f64::from(x), f64::from(y));
    (x..x + f64::from(width)).contains(&point.0) && (y..y + f64::from(height)).contains(&point.1)
}

#[cfg(any(windows, test))]
fn monitor_containing_physical_point(
    monitors: &[ToolsetMonitor],
    point: (f64, f64),
) -> Option<&ToolsetMonitor> {
    monitors
        .iter()
        .find(|monitor| toolset_monitor_contains(monitor, point))
}

#[cfg(test)]
fn clamp_toolset_frame_in_physical_space(
    origin: ToolsetFrameOrigin,
    size: (f64, f64),
    resizable: bool,
    monitors: &[ToolsetMonitor],
    primary: &ToolsetMonitor,
) -> panel_window_frame::Placement {
    clamp_toolset_frame_in_physical_space_clear_of(
        origin,
        size,
        resizable,
        monitors,
        primary,
        None,
        None,
        panel_window_frame::RefitPalette::Other(panel_window_frame::VisibleFrameEdges::NONE),
    )
    .0
}

/// Select a Windows monitor in virtual-desktop pixels. Only after selecting it do we use its
/// scale to clamp the frame in monitor-local points and convert it back to pixels. A frame this
/// moves keeps its title strip out from under `toolbar` (the Main toolbar's frame in virtual-desktop
/// pixels). Also returns whether the frame differs from the one given, and, when `rule` moved it,
/// the position (virtual-desktop pixels) it was moved from, for [`toolset_fit::RescaledFrom`].
///
/// `palette` carries the palette window's visible-frame edges (physical), which the monitor pick,
/// the grip-rail test, the work-area clamp, the rule and the clearance of Main judge it by, as the
/// content fit does.
///
/// `rule` keeps a fixed palette fully inside the work area
/// ([`panel_window_frame::fixed_position_after_refit`], which also keeps the Main toolbar, `palette`,
/// inside horizontally), as in the content fit:
/// - [`panel_window_frame::InsideRule::Rescaled`]: ChemDraft moved it for a UI scale change; the
///   size is its client size (physical) from before it grew. A recovery keeps that move while the
///   grown frame cannot fit at `origin`.
/// - [`panel_window_frame::InsideRule::Opening`]: it is being created or reopened, so it opens
///   fully on screen, moved up/left just enough from where the work-area clamp puts it.
#[cfg(any(windows, test))]
#[allow(clippy::too_many_arguments)]
fn clamp_toolset_frame_in_physical_space_clear_of(
    origin: ToolsetFrameOrigin,
    size: (f64, f64),
    resizable: bool,
    monitors: &[ToolsetMonitor],
    primary: &ToolsetMonitor,
    toolbar: Option<ScreenRect>,
    rule: Option<panel_window_frame::InsideRule>,
    palette: panel_window_frame::RefitPalette,
) -> (panel_window_frame::Placement, bool, Option<(i32, i32)>) {
    let (physical, source_scale) = match origin {
        ToolsetFrameOrigin::Physical((x, y), scale) => ((f64::from(x), f64::from(y)), scale),
        ToolsetFrameOrigin::Logical(position, saved_scale) => {
            let scale = saved_scale
                .filter(|scale| scale.is_finite() && *scale > 0.0)
                .unwrap_or_else(|| {
                    // Legacy saves have no scale. Use a monitor that can explain the saved
                    // position, preferring the primary if the old coordinates are ambiguous.
                    std::iter::once(primary)
                        .chain(monitors)
                        .find(|monitor| {
                            toolset_monitor_contains(
                                monitor,
                                (position.x * monitor.scale, position.y * monitor.scale),
                            )
                        })
                        .unwrap_or(primary)
                        .scale
                });
            ((position.x * scale, position.y * scale), scale)
        }
    };
    let center = (
        physical.0 + size.0 * source_scale / 2.0,
        physical.1 + size.1 * source_scale / 2.0,
    );
    // The palette's visible frame (Windows), which the grip-rail test and the work-area clamp judge.
    let edges = palette.visible_edges();
    // Windows' setting of the wide-palette exception to the grip-rail rule (on, as on every
    // platform), judged at the visible frame's physical width.
    let reach = WidePaletteReach::for_platform(ContentFitPlatform::Windows);
    let visible_width = size.0 * source_scale + f64::from(edges.right);
    let rail = (
        physical.0 + f64::from(edges.left),
        physical.1 + f64::from(edges.top),
    );
    // The monitor under the visible frame's top-left (its grip rail) comes first: on Windows the
    // outer origin lies in the invisible resize border, so a Main toolbar pinned at outer x -11
    // (visible 0) on a display with another to its left has its outer origin on that other display
    // while all of it shows on its own. The outer origin and the centre stay as fallbacks.
    let monitor = monitor_containing_physical_point(monitors, rail)
        .or_else(|| monitor_containing_physical_point(monitors, physical))
        .or_else(|| monitor_containing_physical_point(monitors, center))
        .or_else(|| {
            if resizable {
                return None;
            }
            // A partially offscreen toolbar can still have a reachable grip rail.
            monitors.iter().find(|monitor| {
                let (x, y) = monitor.identity.position;
                let area = monitor.work_area;
                let scale = monitor.scale;
                ScreenRect::new(
                    f64::from(x) + area.x * scale,
                    f64::from(y) + area.y * scale,
                    area.width * scale,
                    area.height * scale,
                )
                .contains_palette_reach_at_scale(
                    rail.0,
                    rail.1,
                    visible_width,
                    source_scale,
                    reach,
                )
            })
        })
        .unwrap_or(primary);
    let (x, y) = monitor.identity.position;
    let scale = monitor.scale;
    let position = ToolsetWindowPosition {
        x: (physical.0 - f64::from(x)) / scale,
        y: (physical.1 - f64::from(y)) / scale,
    };
    // The Main toolbar in monitor-local points.
    let toolbar = toolbar.map(|toolbar| {
        ScreenRect::new(
            (toolbar.x - f64::from(x)) / scale,
            (toolbar.y - f64::from(y)) / scale,
            toolbar.width / scale,
            toolbar.height / scale,
        )
    });
    let (clamped, width, height) = toolset_frame_in_work_area(
        position,
        size,
        resizable,
        monitor.work_area,
        edges.logical(scale),
        reach,
    );
    // A toolbar wider than the work area that the exception keeps also keeps its horizontal place
    // under the keep-inside rule ([`wide_palette_rule_position`]).
    let wide_kept = !resizable
        && fixed_palette_kept_wide(
            position,
            size,
            monitor.work_area,
            edges.logical(scale),
            reach,
        );
    // The keep-inside rule, in monitor-local pixels; it keeps the title strip clear of the toolbar
    // too. A rescale is judged from the origin; an opening from where the clamp puts the palette.
    let rescaled = rule.filter(|_| !resizable).and_then(|rule| {
        let local = match rule {
            panel_window_frame::InsideRule::Rescaled(_) => (
                (physical.0 - f64::from(x)).round() as i32,
                (physical.1 - f64::from(y)).round() as i32,
            ),
            panel_window_frame::InsideRule::Opening => (
                (clamped.x * scale).round() as i32,
                (clamped.y * scale).round() as i32,
            ),
        };
        let grown = tauri::LogicalSize::new(width, height).to_physical::<u32>(scale);
        // Where the work-area clamp puts it: kept when the rule leaves it, and where the Main
        // toolbar's sideways step starts, so the clamp's vertical correction stays.
        let placement = panel_window_frame::Placement {
            position: (
                (clamped.x * scale).round() as i32,
                (clamped.y * scale).round() as i32,
            ),
            size: (grown.width, grown.height),
            scale,
        };
        panel_window_frame::fixed_position_after_refit(
            local,
            rule,
            &placement,
            monitor.work_area,
            toolbar,
            palette,
        )
        .and_then(|moved| wide_palette_rule_position(wide_kept, placement.position, moved))
        .map(|(moved_x, moved_y)| ToolsetWindowPosition {
            x: f64::from(moved_x) / scale,
            y: f64::from(moved_y) / scale,
        })
    });
    let clamped = rescaled.unwrap_or(clamped);
    let adjusted = toolset_frame_differs(position, size, clamped, (width, height));
    let opening = !resizable && rule == Some(panel_window_frame::InsideRule::Opening);
    // Main's clearance below is judged on the palette's visible frame, as the work-area clamp and
    // the rule above are (a resizable inspector on its outer frame, as its clamp): judged on the
    // outer origin with the client size, a toolbar with a 268 px client area went below Main to
    // outer y 2050, client bottom 2318 but visible bottom 2322 (200%, work area to 2318), when a
    // spot above Main held it whole. A palette whose visible frame is wider than the work area keeps
    // its outer placement horizontally, as in the clamp.
    let visible_edges = if resizable {
        panel_window_frame::LogicalFrameEdges::NONE
    } else {
        edges
            .logical(scale)
            .within_width(width, monitor.work_area.width)
    };
    let visible = visible_edges.visible_position(clamped);
    let visible_size = visible_edges.visible_size((width, height));
    let (position, width, height) = match toolbar.filter(|_| adjusted && rescaled.is_none()) {
        // The work-area clamp alone brought an opening palette inside, so the rule kept it there:
        // its title strip still clears Main the rule's way, preferring a whole frame with the strip
        // above Main to a clipped one below it.
        Some(toolbar) if opening => {
            let cleared = panel_window_frame::fixed_position_clear_of_toolbar(
                visible,
                visible_size,
                monitor.work_area,
                toolbar,
                scale,
            );
            let position = if cleared.x == visible.x && cleared.y == visible.y {
                clamped
            } else {
                visible_edges.outer_position(cleared)
            };
            (position, width, height)
        }
        Some(toolbar) => {
            let (cleared, cleared_width, cleared_height, moved) =
                toolset_fit::frame_clear_of_toolbar(
                    visible,
                    visible_size,
                    resizable,
                    monitor.work_area,
                    toolbar,
                    // This routine places for Windows, whose dot stays at the corner, even when it
                    // runs in a test on a Mac.
                    toolset_title_clearance_height(ContentFitPlatform::Windows, resizable),
                    // Windows: the page zoom is always 1.
                    resizable_toolset_zoom::TOOLSET_INSPECTOR_MIN_SIZE.1,
                );
            match (moved, resizable) {
                (false, _) => (clamped, width, height),
                // An inspector, judged on its outer frame, may also be shortened.
                (true, true) => (cleared, cleared_width, cleared_height),
                // A fixed palette keeps its size.
                (true, false) => (visible_edges.outer_position(cleared), width, height),
            }
        }
        None => (clamped, width, height),
    };
    let size = tauri::LogicalSize::new(width, height).to_physical::<u32>(scale);
    (
        panel_window_frame::Placement {
            position: (
                (f64::from(x) + position.x * scale).round() as i32,
                (f64::from(y) + position.y * scale).round() as i32,
            ),
            size: (size.width, size.height),
            scale,
        },
        adjusted,
        rescaled.map(|_| (physical.0.round() as i32, physical.1.round() as i32)),
    )
}

#[cfg(windows)]
type WindowsClampResult = (panel_window_frame::Placement, bool, Option<(i32, i32)>);

/// Also returns whether the frame differs from the one given and where `rule` moved it from (see
/// [`clamp_toolset_frame_in_physical_space_clear_of`]); `label` is the palette being placed.
#[cfg(windows)]
fn clamp_windows_toolset_frame<R: Runtime>(
    app: &tauri::AppHandle<R>,
    label: &str,
    origin: ToolsetFrameOrigin,
    size: (f64, f64),
    resizable: bool,
    rule: Option<panel_window_frame::InsideRule>,
) -> Option<WindowsClampResult> {
    let (monitors, primary) = windows_toolset_monitors(app)?;
    Some(clamp_toolset_frame_in_physical_space_clear_of(
        origin,
        size,
        resizable,
        &monitors,
        &primary,
        main_toolbar_frame(app, label).map(|(toolbar, _)| toolbar),
        rule,
        // Only toolbar creation clamps here, before the window is built, so it has no visible frame
        // to read yet and is judged on its outer frame. Creation marks it opening, so its first
        // content fit applies the opening rule again on its visible frame, at its real size
        // ([`remember_windows_creation_fit`]).
        refit_palette(label, panel_window_frame::VisibleFrameEdges::NONE),
    ))
}

/// The attached monitors and the primary one (the first attached when none is reported), in
/// virtual-desktop pixels.
#[cfg(windows)]
fn windows_toolset_monitors<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> Option<(Vec<ToolsetMonitor>, ToolsetMonitor)> {
    let monitors: Vec<_> = monitor_query::available_monitors(app)
        .ok()?
        .iter()
        .map(ToolsetMonitor::from_native)
        .collect();
    let primary = monitor_query::primary_monitor(app)
        .ok()
        .flatten()
        .as_ref()
        .map(ToolsetMonitor::from_native)
        .or_else(|| monitors.first().cloned())?;
    Some((monitors, primary))
}

/// The fit memory for a Windows toolbar being created at `placement` (open_toolset_window), kept
/// apart from the window so it can be tested. `adjusted`: the clamp changed its frame;
/// `kept_inside_from`: the opening rule moved it, from there. A saved frame squeezed onto a smaller
/// work area, or a toolbar moved to open fully on screen, is a fit: its creation events must not
/// overwrite the saved position (B9). The toolbar is marked opening, so its first content fit
/// applies the opening rule at its real size.
#[cfg(windows)]
fn record_windows_creation_fit(
    label: &str,
    placement: panel_window_frame::Placement,
    adjusted: bool,
    has_saved_position: bool,
    kept_inside_from: Option<(i32, i32)>,
) {
    toolset_fit::with_memory(|memory| {
        remember_windows_creation_fit(
            memory,
            label,
            placement,
            adjusted,
            has_saved_position,
            kept_inside_from,
        )
    });
}

/// [`record_windows_creation_fit`] on a given memory.
#[cfg(any(windows, test))]
fn remember_windows_creation_fit(
    memory: &mut toolset_fit::ToolsetFitMemory,
    label: &str,
    placement: panel_window_frame::Placement,
    adjusted: bool,
    has_saved_position: bool,
    kept_inside_from: Option<(i32, i32)>,
) {
    if adjusted && (has_saved_position || kept_inside_from.is_some()) {
        memory.record(
            label,
            toolset_fit::FittedFrame {
                from: placement.position,
                to: placement.position,
                from_size: placement.size,
                to_size: placement.size,
                tolerance: toolset_fit::tolerance(placement.scale),
            },
        );
    }
    if let Some(position) = kept_inside_from {
        memory.set_rescaled_from(
            label,
            toolset_fit::RescaledFrom {
                rule: panel_window_frame::InsideRule::Opening,
                position,
            },
        );
    }
    memory.mark_opening(label);
}

/// The Windows recovery of one palette, kept apart from the window so it can be tested: the frame
/// to give it and the plan, with the fit memory already updated for that plan.
///
/// `live` is the palette's outer position, client size and scale; `saved` its saved layout entry
/// (read only for a fitted palette); `toolbar` the Main toolbar's frame, all in virtual-desktop
/// pixels. A palette ChemDraft fitted to a smaller work area is re-placed from the user's saved
/// frame, so it returns there once the work area can hold it again (B9). One ChemDraft moved for a
/// UI scale change (or as it opened) starts from the position that move started from when none is
/// saved, and keeps that move, and its fit memory, while the grown frame still cannot fit there.
/// `opening`: the toolbar is being reopened, so it opens fully on screen
/// ([`panel_window_frame::InsideRule::Opening`]): one the user left partly off-screen moves up/left
/// just enough, as a fit that is never saved (B9). `edges`: the palette window's visible-frame
/// edges ([`palette_visible_frame_edges`]), which the work-area clamp, the keep-inside rule and the
/// Main toolbar's sideways step judge by, as the content fit does, so a recovery keeps the content
/// fit's move rather than undoing it.
#[cfg(any(windows, test))]
#[allow(clippy::too_many_arguments)]
fn plan_windows_toolset_recovery(
    memory: &mut toolset_fit::ToolsetFitMemory,
    label: &str,
    live: panel_window_frame::Placement,
    saved: Option<&PersistedToolsetState>,
    resizable: bool,
    monitors: &[ToolsetMonitor],
    primary: &ToolsetMonitor,
    toolbar: Option<ScreenRect>,
    opening: bool,
    edges: panel_window_frame::VisibleFrameEdges,
) -> (panel_window_frame::Placement, toolset_fit::FitPlan) {
    let (physical, scale) = (live.position, live.scale);
    let logical_size = tauri::PhysicalSize::new(live.size.0, live.size.1).to_logical::<f64>(scale);
    let live_logical = (logical_size.width, logical_size.height);
    let fitted = memory.is_fitted(label);
    let rescaled = memory.rescaled_from(label);
    let (origin, source_size) = saved
        .filter(|_| fitted)
        .and_then(|state| {
            let position = state.position()?;
            let saved_size = state.saved_size(resizable).map(|saved| {
                resizable_toolset_zoom::with_state(|zoom| zoom.saved_logical_size(label, saved))
            });
            Some((
                ToolsetFrameOrigin::Logical(position, state.position_scale),
                saved_size.unwrap_or(live_logical),
            ))
        })
        .or_else(|| {
            rescaled.map(|rescaled| {
                (
                    ToolsetFrameOrigin::Physical(rescaled.position, scale),
                    live_logical,
                )
            })
        })
        .unwrap_or((ToolsetFrameOrigin::Physical(physical, scale), live_logical));
    let rule = opening
        .then_some(panel_window_frame::InsideRule::Opening)
        .or(rescaled.map(|rescaled| rescaled.rule));
    let (placement, adjusted, kept_inside_from) = clamp_toolset_frame_in_physical_space_clear_of(
        origin,
        source_size,
        resizable,
        monitors,
        primary,
        toolbar,
        rule,
        refit_palette(label, edges),
    );
    let plan = toolset_fit::plan_fit(
        placement.position == physical && placement.size == live.size,
        adjusted,
        fitted,
    );
    match plan.memory {
        toolset_fit::FitMemoryChange::Keep => {}
        toolset_fit::FitMemoryChange::Forget => memory.forget(label),
        toolset_fit::FitMemoryChange::Record => memory.record(
            label,
            toolset_fit::FittedFrame {
                from: physical,
                to: placement.position,
                from_size: live.size,
                to_size: placement.size,
                tolerance: refit_tolerance(
                    label,
                    rule.filter(|_| kept_inside_from.is_some()),
                    scale,
                ),
            },
        ),
    }
    // A keep-inside move starts later fits and recoveries from where it started (ignored unless
    // the palette is fitted). For a remembered rescale this is the position already remembered.
    if let (Some(rule), Some(position)) = (rule, kept_inside_from) {
        memory.set_rescaled_from(label, toolset_fit::RescaledFrom { rule, position });
    }
    (placement, plan)
}

/// Move an already-built palette back onscreen if its current spot is unreachable. Best-effort: a
/// window we can't measure or move is left exactly as it is rather than teleported on a guess.
/// `path` names the caller for the diagnostic (`palette_frame_log`). Returns the physical outer
/// position it moved the palette to, if it moved it.
#[cfg(not(windows))]
fn recover_offscreen_toolset_window<R: Runtime>(
    app: &tauri::AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
    resizable: bool,
    path: &'static str,
) -> Option<(i32, i32)> {
    let label = window.label();
    if utility_window::uses_native_wayland(app).unwrap_or(true) {
        palette_frame_log(format_args!(
            "recover label={label} path={path} skipped=native-wayland-or-unknown"
        ));
        return None;
    }
    let Some(position) = current_toolset_window_position(window) else {
        palette_frame_log(format_args!(
            "recover label={label} path={path} skipped=no-position"
        ));
        return None;
    };
    let Ok(scale) = window.scale_factor() else {
        return None;
    };
    let (Ok(outer), Ok(inner)) = (window.outer_size(), window.inner_size()) else {
        return None;
    };
    let size = outer.to_logical::<f64>(scale);
    let live_size = (size.width, size.height);
    // A palette ChemDraft fitted to a smaller work area is re-placed from the user's saved frame,
    // so it returns there once the work area can hold it again (B9).
    let fitted = toolset_fit::with_memory(|memory| memory.is_fitted(label));
    let (source, source_size) = fitted
        .then(|| saved_toolset_state(app, label))
        .flatten()
        .and_then(|state| {
            let position = state.position()?;
            let saved_size = state.saved_size(resizable).map(|saved| {
                resizable_toolset_zoom::with_state(|zoom| zoom.saved_logical_size(label, saved))
            });
            Some((position, saved_size.unwrap_or(live_size)))
        })
        .unwrap_or((position, live_size));
    let (clamped, width, height, adjusted) =
        clamp_toolset_frame(app, label, source, source_size, resizable);
    let resize = (width - size.width).abs() >= 0.5 || (height - size.height).abs() >= 0.5;
    let reposition = (clamped.x - position.x).abs() >= 0.5 || (clamped.y - position.y).abs() >= 0.5;
    let plan = toolset_fit::plan_fit(!resize && !reposition, adjusted, fitted);
    toolset_fit::with_memory(|memory| match plan.memory {
        toolset_fit::FitMemoryChange::Keep => {}
        toolset_fit::FitMemoryChange::Forget => memory.forget(label),
        toolset_fit::FitMemoryChange::Record => {
            let from =
                tauri::LogicalPosition::new(position.x, position.y).to_physical::<i32>(scale);
            let to = tauri::LogicalPosition::new(clamped.x, clamped.y).to_physical::<i32>(scale);
            let to_size = if resize {
                tauri::LogicalSize::new(width, height).to_physical::<u32>(scale)
            } else {
                inner
            };
            memory.record(
                label,
                toolset_fit::FittedFrame {
                    from: (from.x, from.y),
                    to: (to.x, to.y),
                    from_size: (inner.width, inner.height),
                    to_size: (to_size.width, to_size.height),
                    tolerance: toolset_fit::tolerance(scale),
                },
            );
        }
    });
    if palette_frame_log_enabled() {
        palette_frame_log(format_args!(
            "recover label={label} path={path} read=({:.1},{:.1}) size=({:.1},{:.1}) \
             fitted={fitted} title_reachable={} source=({:.1},{:.1}) -> ({:.1},{:.1}) \
             size->({width:.1},{height:.1}) apply={} move={reposition} resize={resize}",
            position.x,
            position.y,
            size.width,
            size.height,
            toolset_grip_rail_reachable(app, window, None),
            source.x,
            source.y,
            clamped.x,
            clamped.y,
            plan.apply,
        ));
    }
    if !plan.apply {
        return None;
    }
    if resize {
        let _ = window.set_size(tauri::LogicalSize::new(width, height));
    }
    if !reposition {
        return None;
    }

    windows_activation_log::frame_set(
        window.label(),
        "recover offscreen toolbar",
        "logical",
        || ((clamped.x, clamped.y), (width, height)),
    );
    let _ = window.set_position(tauri::LogicalPosition::new(clamped.x, clamped.y));
    let to = tauri::LogicalPosition::new(clamped.x, clamped.y).to_physical::<i32>(scale);
    // The outer frame the palette has at its new position, for its pin (palette_map_pin).
    let new_inner = if resize {
        tauri::LogicalSize::new(width, height).to_physical::<u32>(scale)
    } else {
        inner
    };
    let moved_outer = palette_map_pin::outer_size_for_inner(
        (outer.width, outer.height),
        (inner.width, inner.height),
        (new_inner.width, new_inner.height),
    );
    palette_map_pin::with_pins(|pins| {
        pins.moved_by_chemdraft(
            label,
            (to.x, to.y),
            Some(moved_outer),
            std::time::Instant::now(),
        )
    });
    Some((to.x, to.y))
}

/// The `path` of the recovery that reopens a closed (hidden) palette: on Windows a toolbar then
/// opens fully on screen ([`plan_windows_toolset_recovery`], `opening`).
const TOOLSET_REOPEN_PATH: &str = "reopen";

/// Recover a Windows palette in virtual-desktop pixels. `path` and the result are as on the other
/// platforms: the caller, for the diagnostic, and the physical position it moved the palette to.
/// A reopen ([`TOOLSET_REOPEN_PATH`]) applies the opening rule.
#[cfg(windows)]
fn recover_offscreen_toolset_window<R: Runtime>(
    app: &tauri::AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
    resizable: bool,
    path: &'static str,
) -> Option<(i32, i32)> {
    let target = window.clone();
    let app = app.clone();
    run_on_main_thread_blocking(window, move || {
        let webview: &tauri::Webview<R> = target.as_ref();
        let window = webview.window();
        if toolset_frame_is_transient(&app, &window) {
            palette_frame_log(format_args!(
                "recover label={} path={path} skipped=minimized",
                window.label()
            ));
            return None;
        }
        let (Ok(position), Ok(size), Ok(scale)) = (
            window.outer_position(),
            window.inner_size(),
            window.scale_factor(),
        ) else {
            return None;
        };
        let physical = (position.x, position.y);
        let live_size = (size.width, size.height);
        let label = window.label();
        // The saved frame and the monitors are read before the fit memory is locked for the plan.
        let fitted = toolset_fit::with_memory(|memory| memory.is_fitted(label));
        let saved = fitted.then(|| saved_toolset_state(&app, label)).flatten();
        let (monitors, primary) = windows_toolset_monitors(&app)?;
        let toolbar = main_toolbar_frame(&app, label).map(|(toolbar, _)| toolbar);
        // The palette's visible frame, which the clamp and the rules judge by, as the content fit.
        let edges = refit_palette_of(&target).visible_edges();
        let (placement, plan) = toolset_fit::with_memory(|memory| {
            plan_windows_toolset_recovery(
                memory,
                label,
                panel_window_frame::Placement {
                    position: physical,
                    size: live_size,
                    scale,
                },
                saved.as_ref(),
                resizable,
                &monitors,
                &primary,
                toolbar,
                path == TOOLSET_REOPEN_PATH,
                edges,
            )
        });
        if palette_frame_log_enabled() {
            palette_frame_log(format_args!(
                "recover label={label} path={path} read={physical:?} size={live_size:?} \
                 fitted={fitted} title_reachable={} -> {:?} size->{:?} apply={} \
                 judged={} visible_edges={edges:?} visible={:?} -> {:?}",
                toolset_grip_rail_reachable(&app, &target, Some(physical)),
                placement.position,
                placement.size,
                plan.apply,
                edges.judged(),
                edges.rect(physical, live_size),
                edges.rect(placement.position, placement.size),
            ));
        }
        if !plan.apply {
            return None;
        }
        if placement.position == physical {
            if placement.size != (size.width, size.height) {
                let _ =
                    window.set_size(tauri::PhysicalSize::new(placement.size.0, placement.size.1));
            }
            return None;
        }
        if utility_windows_suspended() {
            // Register before SetWindowPos: Windows may buffer Moved until after finish_restore.
            UTILITY_SUSPENSION
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner())
                .recovery_move(window.label(), placement.position);
        }
        let moved_to = placement.position;
        let _ = panel_full_size::apply(&window, placement, "recover offscreen toolbar");
        // Windows has no pins (palette_map_pin); this keeps the call the same on every platform.
        palette_map_pin::with_pins(|pins| {
            pins.moved_by_chemdraft(label, moved_to, None, std::time::Instant::now())
        });
        Some(moved_to)
    })
    .ok()
    .flatten()
}

fn persisted_toolset_position<R: Runtime>(
    app: &tauri::AppHandle<R>,
    toolset_id: &str,
) -> Option<ToolsetWindowPosition> {
    load_toolset_layout_state(app)
        .toolsets
        .get(toolset_id)
        .and_then(PersistedToolsetState::position)
}

/// Whether a palette's current frame is a transient OS state (it or the document window it belongs
/// to is minimized) that must not be persisted as the palette's position.
fn toolset_frame_is_transient<R: Runtime>(
    app: &tauri::AppHandle<R>,
    window: &tauri::Window<R>,
) -> bool {
    let palette_minimized = window.is_minimized().unwrap_or(true);
    let document_minimized = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .is_some_and(|main| main.is_minimized().unwrap_or(true));
    toolset_frame_state_is_transient(palette_minimized, document_minimized)
}

/// The decision behind [`toolset_frame_is_transient`]. Only Windows ties palettes to the document's
/// minimized state (owned windows are minimized and parked at (-16000, -16000) with their owner). A
/// macOS palette stays visible and draggable while the document is in the Dock, and those moves are
/// real user moves.
fn toolset_frame_state_is_transient(palette_minimized: bool, document_minimized: bool) -> bool {
    palette_minimized || (cfg!(windows) && document_minimized)
}

fn visible_toolset_physical_position<R: Runtime>(
    window: &tauri::Window<R>,
) -> Option<tauri::PhysicalPosition<i32>> {
    if !window.is_visible().unwrap_or(false)
        || toolset_frame_is_transient(window.app_handle(), window)
    {
        return None;
    }
    window.outer_position().ok()
}

/// Whether a toolset's frame is visible and not transient ([`toolset_frame_is_transient`]): the
/// frame [`visible_toolset_physical_position`] reads, whether or not the read then succeeds.
fn toolset_frame_is_shown<R: Runtime>(window: &tauri::Window<R>) -> bool {
    window.is_visible().unwrap_or(false) && !toolset_frame_is_transient(window.app_handle(), window)
}

/// Whether restoring utilities after a dialog runs the full-frame fit on a toolset window.
/// Resizable inspectors always do, as they did before palettes got the grip-rail-only test; a
/// palette does only when ChemDraft fitted its frame earlier or its grip rail can no longer be
/// grabbed.
fn restore_refits_toolset(
    resizable: bool,
    fitted: bool,
    grip_rail_reachable: impl FnOnce() -> bool,
) -> bool {
    resizable || fitted || !grip_rail_reachable()
}

/// Whether restoring a palette after a dialog keeps the frame it had when the dialog hid it, rather
/// than re-placing a palette ChemDraft fitted earlier from the user's saved frame (B9).
///
/// Linux only, and only for a fixed-content palette whose pre-hide position is known: there the
/// re-place could put the Main toolbar somewhere other than where the user last saw it (GitHub
/// #304). The work area did not change for the dialog, and the next content fit still runs the B9
/// return when it does. macOS and Windows keep the re-place they always had. A palette whose title
/// is unreachable still recovers (restore_refits_toolset).
fn restore_keeps_hidden_frame(linux: bool, resizable: bool, hidden_at: Option<(i32, i32)>) -> bool {
    linux && !resizable && hidden_at.is_some()
}

/// The physical outer frame a palette built at logical `size` is mapped with, at the window's
/// `scale`: the size its creation pin predicts the window manager's map clamp with.
#[cfg(any(target_os = "linux", test))]
fn creation_pin_frame(size: (f64, f64), scale: f64) -> (i32, i32) {
    let frame = tauri::LogicalSize::new(size.0, size.1).to_physical::<u32>(scale);
    (
        i32::try_from(frame.width).unwrap_or(i32::MAX),
        i32::try_from(frame.height).unwrap_or(i32::MAX),
    )
}

/// What a pinned palette's positions are judged against (palette_map_pin::Layout): its outer frame,
/// the monitors' work areas as they are now, and what the grip-rail test needs.
struct PalettePinFrame {
    size: (i32, i32),
    scale: f64,
    monitor_areas: Vec<tauri::PhysicalRect<i32, u32>>,
    work_areas: Vec<palette_map_pin::WorkArea>,
}

impl PalettePinFrame {
    fn read<R: Runtime>(window: &tauri::Window<R>) -> Option<Self> {
        let (Ok(size), Ok(scale)) = (window.outer_size(), window.scale_factor()) else {
            return None;
        };
        let monitor_areas = monitor_query::available_monitors(window.app_handle())
            .unwrap_or_default()
            .iter()
            .map(monitor_query::work_area)
            .collect::<Vec<_>>();
        let work_areas = monitor_areas
            .iter()
            .map(|area| palette_map_pin::WorkArea {
                x: area.position.x,
                y: area.position.y,
                width: i32::try_from(area.size.width).unwrap_or(i32::MAX),
                height: i32::try_from(area.size.height).unwrap_or(i32::MAX),
            })
            .collect::<Vec<_>>();
        Some(Self {
            size: (
                i32::try_from(size.width).unwrap_or(i32::MAX),
                i32::try_from(size.height).unwrap_or(i32::MAX),
            ),
            scale,
            monitor_areas,
            work_areas,
        })
    }

    /// The restore's grip-rail test (toolset_grip_rail_reachable) on the monitors as they are now,
    /// with the wide-palette exception's setting `reach` ([`WidePaletteReach`]) judged at the frame
    /// the palette has now. Pins exist only on Linux X11, which reports physical pixels and draws
    /// palettes with no frame outside their client area.
    fn reachable_with(&self, target: (i32, i32), reach: WidePaletteReach) -> bool {
        self.monitor_areas.iter().any(|area| {
            toolset_reachable_in_physical_work_area(
                target,
                f64::from(self.size.0),
                self.scale,
                area,
                reach,
            )
        })
    }

    /// Judge with this platform's setting of the wide-palette exception.
    fn judge<T>(&self, task: impl FnOnce(&palette_map_pin::Layout<'_>) -> T) -> T {
        self.judge_with(WidePaletteReach::current(), task)
    }

    /// [`Self::judge`] with the wide-palette setting `reach` (tests judge Linux's on any host).
    fn judge_with<T>(
        &self,
        reach: WidePaletteReach,
        task: impl FnOnce(&palette_map_pin::Layout<'_>) -> T,
    ) -> T {
        let title_reachable = |target: (i32, i32)| self.reachable_with(target, reach);
        task(&palette_map_pin::Layout {
            size: self.size,
            work_areas: &self.work_areas,
            title_reachable: &title_reachable,
        })
    }
}

/// Where a hidden palette that was closed while pinned should be pinned as it reopens
/// (palette_map_pin::MapPins::take_closed_pin), or `None` to use its live frame as before. Only a
/// palette with such a record reads the monitors, so this is `None` off Linux X11.
fn closed_pin_for_map<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Option<palette_map_pin::ClosedPin> {
    let label = window.label();
    if !palette_map_pin::with_pins(|pins| pins.was_closed_while_pinned(label)) {
        return None;
    }
    let webview: &tauri::Webview<R> = window.as_ref();
    let live = window
        .outer_position()
        .ok()
        .map(|position| (position.x, position.y));
    match PalettePinFrame::read(&webview.window()) {
        Some(frame) => frame.judge(|layout| {
            palette_map_pin::with_pins(|pins| pins.take_closed_pin(label, live, layout))
        }),
        None => {
            palette_map_pin::with_pins(|pins| pins.forget(label));
            None
        }
    }
}

/// The position to save or remember for a palette whose live frame is `live` (palette_map_pin):
/// its pin while one is live, since the live frame may be the window manager's clamp, unless the
/// live frame is a real move whose Moved event has yet to run. Only a pinned palette reads the
/// monitors, so every palette off Linux X11 simply keeps `live`.
fn palette_position_to_keep<R: Runtime>(
    window: &tauri::Window<R>,
    live: Option<(i32, i32)>,
) -> Option<(i32, i32)> {
    let now = std::time::Instant::now();
    let pinned = palette_map_pin::with_pins(|pins| pins.keeps_position(window.label(), now));
    palette_position_to_keep_at(window, live, pinned, now)
}

/// [`palette_position_to_keep`] for a caller that has already looked at the pin: `pinned` is
/// whether it was live at `now`.
fn palette_position_to_keep_at<R: Runtime>(
    window: &tauri::Window<R>,
    live: Option<(i32, i32)>,
    pinned: bool,
    now: std::time::Instant,
) -> Option<(i32, i32)> {
    let label = window.label();
    if !pinned {
        return live;
    }
    match PalettePinFrame::read(window) {
        Some(frame) => frame.judge(|layout| {
            palette_map_pin::with_pins(|pins| pins.position_to_keep(label, live, Some(layout), now))
        }),
        None => palette_map_pin::with_pins(|pins| pins.position_to_keep(label, live, None, now)),
    }
}

/// A pinned palette was just shown again. If its frame already sits where the window manager's
/// clamp puts its pin, the map may report no move (the frame was clamped by an earlier map and the
/// move back was lost when it was hidden): move it back instead of waiting for a Moved event. The
/// show is queued on the GTK main loop, so on Linux the frame is judged from that loop once the
/// palette is mapped (palette_map_pin::after_map_step), not before the map has happened. The first
/// look that sees it mapped starts the pin's clock, and the looks go on while the pin lives: KWin's
/// placement can come long after GTK reports the requested position. A dialog-restore pin
/// (palette_map_pin::MapPins::mark_dialog_restore) is moved back from any position the window
/// manager settles it at, not only the clamp. A no-op for an unpinned palette, and so on macOS,
/// Windows and native Wayland.
fn correct_pinned_palette_after_map<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    path: &'static str,
) {
    #[cfg(target_os = "linux")]
    {
        let target = window.clone();
        let _ = window.run_on_main_thread(move || {
            let started = std::time::Instant::now();
            let mut looks = palette_map_pin::AfterMapLooks::default();
            let _ = gtk::glib::timeout_add_local(palette_map_pin::AFTER_MAP_INTERVAL, move || {
                use gtk::prelude::WidgetExt;

                let mapped = target
                    .gtk_window()
                    .is_ok_and(|native| native.is_mapped() && native.is_visible());
                if look_at_pinned_palette_after_map(
                    &target,
                    mapped,
                    &mut looks,
                    started.elapsed(),
                    path,
                ) {
                    gtk::glib::ControlFlow::Continue
                } else {
                    gtk::glib::ControlFlow::Break
                }
            });
        });
    }
    #[cfg(not(target_os = "linux"))]
    {
        let mapped = window.is_visible().unwrap_or(false);
        let _ = look_at_pinned_palette_after_map(
            window,
            mapped,
            &mut palette_map_pin::AfterMapLooks::default(),
            std::time::Duration::ZERO,
            path,
        );
    }
}

/// One look at a pinned palette just shown again ([`correct_pinned_palette_after_map`]): moves it
/// back when it is mapped at its pin's clamp (or, for a dialog-restore pin, anywhere else). `looks` is what this run's earlier looks saw. Returns
/// whether to look again later: while the pin lives and the palette stays shown.
fn look_at_pinned_palette_after_map<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    mapped: bool,
    looks: &mut palette_map_pin::AfterMapLooks,
    elapsed: std::time::Duration,
    path: &str,
) -> bool {
    let label = window.label();
    let now = std::time::Instant::now();
    let pinned = palette_map_pin::with_pins(|pins| pins.target(label, now)).is_some();
    match palette_map_pin::after_map_step(pinned, mapped, looks.seen_mapped(), elapsed) {
        palette_map_pin::AfterMapStep::Wait => return true,
        palette_map_pin::AfterMapStep::Stop => return false,
        palette_map_pin::AfterMapStep::Check => {}
    }
    let Ok(live) = window.outer_position() else {
        return false;
    };
    let live = (live.x, live.y);
    // Also starts the pin's clock at the first look. Monitors are read only for a frame to judge.
    if !palette_map_pin::with_pins(|pins| pins.mapped_look(label, live, looks, now)) {
        return true;
    }
    let webview: &tauri::Webview<R> = window.as_ref();
    let native = webview.window();
    let Some(frame) = PalettePinFrame::read(&native) else {
        return false;
    };
    let due = frame.judge(|layout| {
        palette_map_pin::with_pins(|pins| pins.correction_due(label, live, layout, now))
    });
    if let Some(pin) = due {
        let sent = utility_window::move_mapped(&native, pin);
        palette_frame_log(format_args!(
            "map label={label} path={path} live={live:?} -> {pin:?} at-clamp move-back={sent:?} \
             after={elapsed:?}"
        ));
    }
    true
}

/// X11/XWayland: hold a palette that is about to be mapped again at the position it must keep
/// (palette_map_pin), so the window manager's placement on the map is undone and never saved. That
/// is where a recovery just moved it, or else where it was before it was hidden, as long as its
/// title strip is reachable there: a palette whose title is unreachable is left to the window
/// manager, which pulls it onto the screen. Resizable inspectors are always fitted whole, which the
/// window manager leaves alone. A no-op on macOS, Windows and native Wayland.
fn pin_palette_for_map<R: Runtime>(
    app: &tauri::AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
    resizable: bool,
    moved_to: Option<(i32, i32)>,
    hidden: Option<palette_map_pin::ClosedPin>,
    path: &str,
) {
    if resizable || !utility_window::map_replaces_position(app) {
        return;
    }
    let label = window.label();
    let hidden_at = hidden.as_ref().map(|record| record.position);
    let target = if let Some(position) = moved_to {
        Some(
            hidden
                .filter(|record| record.position == position)
                .unwrap_or_else(|| position.into()),
        )
    } else {
        hidden
            .or_else(|| {
                window
                    .outer_position()
                    .ok()
                    .map(|position| (position.x, position.y).into())
            })
            .filter(|target| toolset_grip_rail_reachable(app, window, Some(target.position)))
    };
    palette_frame_log(format_args!(
        "pin label={label} path={path} moved_to={moved_to:?} hidden_at={hidden_at:?} \
         pin={:?}",
        target.as_ref().map(|target| target.position)
    ));
    let size = window.outer_size().ok().map(|size| {
        (
            i32::try_from(size.width).unwrap_or(i32::MAX),
            i32::try_from(size.height).unwrap_or(i32::MAX),
        )
    });
    palette_map_pin::with_pins(|pins| match target {
        Some(target) => pins.pin(label, target, size, std::time::Instant::now()),
        None => pins.forget(label),
    });
}

/// Whether this Moved event of a palette is the window manager placing it as it was mapped again
/// (palette_map_pin). If so the palette is moved back to its pin, and the caller must not save the
/// position. Only a position where the window manager's clamp would put the pinned frame counts;
/// anywhere else is a real move (a drag, or a window-manager move the user asked for), which ends
/// the pin and is saved as usual. A dialog-restore pin counts any position but its target as the
/// map's (palette_map_pin::MapPins::mark_dialog_restore); a grip-rail drag ends it first. A pin whose title strip can no longer be grabbed on the current
/// monitors is dropped rather than restored, so the usual handling keeps the palette reachable.
/// Unpinned palettes, and every palette off Linux X11, report false.
///
/// After the hold, a Moved event at the predicted clamp of a pin that expired by itself is a late
/// clamp (palette_map_pin::MovedDecision::LateClamp): it reports true, so the position is not
/// saved, but the palette is not moved back; later reports of that same clamp are not saved
/// either. Any other Moved event after the expiry is handled as usual, and logged.
fn palette_moved_by_map<R: Runtime>(window: &tauri::Window<R>) -> bool {
    let label = window.label();
    let now = std::time::Instant::now();
    let pinned = palette_map_pin::with_pins(|pins| pins.target(label, now)).is_some();
    // With no live pin, a pin that expired by itself (or a late clamp it holds) is the only reason
    // to judge the event. Only Linux X11 pins palettes, so elsewhere this is `None`.
    let expired = if pinned {
        None
    } else {
        palette_map_pin::with_pins(|pins| pins.expired_pin(label, now))
    };
    if !pinned && expired.is_none() {
        return false;
    }
    let Some(position) = visible_toolset_physical_position(window) else {
        return false;
    };
    let position = (position.x, position.y);
    let decision = match PalettePinFrame::read(window) {
        Some(frame) => frame.judge(|layout| {
            palette_map_pin::with_pins(|pins| pins.moved(label, position, layout, now))
        }),
        None if pinned => return false,
        // Only a late clamp already held is judged without a frame, by its coordinates alone.
        None => palette_map_pin::with_pins(|pins| pins.moved_without_frame(label, position, now)),
    };
    match decision {
        palette_map_pin::MovedDecision::Unpinned => {
            // A Moved event just after a pin expired by itself that is not its late clamp is
            // handled as usual and may be saved: log it, so a window manager placement that was
            // not recognized shows in the log.
            if let Some((pin, ago)) = expired {
                palette_frame_log(format_args!(
                    "map label={label} path=after-pin-expired moved={position:?} pin={pin:?} \
                     expired-ago={ago:?} handled-as-usual"
                ));
            }
        }
        palette_map_pin::MovedDecision::LateClamp(pin) => {
            if let Some((_, ago)) = expired {
                palette_frame_log(format_args!(
                    "map label={label} path=after-pin-expired moved={position:?} pin={pin:?} \
                     expired-ago={ago:?} not-saved late-clamp"
                ));
            }
        }
        palette_map_pin::MovedDecision::AtPin => {
            palette_frame_log(format_args!(
                "map label={label} path=window-manager at={position:?} at-pin"
            ));
        }
        palette_map_pin::MovedDecision::Reassert(pin) => {
            let sent = utility_window::move_mapped(window, pin);
            palette_frame_log(format_args!(
                "map label={label} path=window-manager moved={position:?} -> {pin:?} \
                 not-saved move-back={sent:?}"
            ));
        }
        palette_map_pin::MovedDecision::Hold(pin) => {
            palette_frame_log(format_args!(
                "map label={label} path=window-manager moved={position:?} pin={pin:?} \
                 not-saved move-back-exhausted"
            ));
        }
        palette_map_pin::MovedDecision::Superseded => {
            palette_frame_log(format_args!(
                "map label={label} path=superseded moved={position:?} not-saved"
            ));
        }
        palette_map_pin::MovedDecision::Moved => {
            palette_frame_log(format_args!(
                "map label={label} path=user-move moved={position:?} pin-ended"
            ));
        }
        palette_map_pin::MovedDecision::Unreachable(pin) => {
            palette_frame_log(format_args!(
                "map label={label} path=window-manager moved={position:?} pin={pin:?} \
                 pin-dropped=title-unreachable"
            ));
        }
    }
    // Not saved: the window manager's placement, or a move on its way to a superseded target.
    decision.withholds_save()
}

/// Whether enough of a palette's grip rail (the close control at its top and the grip below it)
/// lies on a monitor's work area for the user to grab it. Uses the same per-platform test as the
/// content fit: points on macOS, virtual-desktop pixels elsewhere (Windows mixes monitor scales;
/// Linux X11 reports pixels). `position` is the physical outer position to test, such as the one
/// recorded before a hide; `None` reads the window's own. The rail is judged where it is visible
/// ([`palette_visible_frame_edges`]): on Windows the outer origin includes the invisible resize
/// border, so a toolbar whose visible frame starts at the work area's left edge (outer x -11 at
/// 200%) has its rail on screen. With the platform's wide-palette exception
/// ([`WidePaletteReach`]), a palette wider than a work area also counts when enough of it is on
/// that area, judged at the client width the window has now (a hide or a dialog keeps it).
fn toolset_grip_rail_reachable<R: Runtime>(
    app: &tauri::AppHandle<R>,
    window: &tauri::WebviewWindow<R>,
    position: Option<(i32, i32)>,
) -> bool {
    let position = match position {
        Some(position) => position,
        None => match window.outer_position() {
            Ok(position) => (position.x, position.y),
            Err(_) => return false,
        },
    };
    let edges = palette_visible_frame_edges(window);
    let Ok(scale) = window.scale_factor() else {
        return false;
    };
    // The visible frame's physical width; 0 (the rail rule alone) if the size cannot be read.
    let (left, right) = edges.span(position.0, window.inner_size().map_or(0, |size| size.width));
    let width = (right - left) as f64;
    let position = edges.visible_position(position);
    let reach = WidePaletteReach::current();
    monitor_query::available_monitors(app)
        .unwrap_or_default()
        .iter()
        .any(|monitor| {
            #[cfg(target_os = "macos")]
            {
                monitor_logical_work_area(monitor).contains_palette_reach_at_scale(
                    f64::from(position.0) / scale,
                    f64::from(position.1) / scale,
                    width / scale,
                    1.0,
                    reach,
                )
            }
            #[cfg(not(target_os = "macos"))]
            {
                toolset_reachable_in_physical_work_area(
                    position,
                    width,
                    scale,
                    &monitor_query::work_area(monitor),
                    reach,
                )
            }
        })
}

fn current_toolset_window_position<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
) -> Option<ToolsetWindowPosition> {
    let webview: &tauri::Webview<R> = window.as_ref();
    if toolset_frame_is_transient(window.app_handle(), &webview.window()) {
        return None;
    }
    let position = window.outer_position().ok()?;
    Some(logical_toolset_position(
        window,
        position.x as f64,
        position.y as f64,
    ))
}

fn logical_toolset_position<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    physical_x: f64,
    physical_y: f64,
) -> ToolsetWindowPosition {
    logical_toolset_position_from_physical(
        physical_x,
        physical_y,
        window.scale_factor().unwrap_or(1.0),
    )
}

fn logical_toolset_position_from_physical(
    physical_x: f64,
    physical_y: f64,
    scale_factor: f64,
) -> ToolsetWindowPosition {
    let scale_factor = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };

    ToolsetWindowPosition {
        x: physical_x / scale_factor,
        y: physical_y / scale_factor,
    }
}

fn persist_toolset_position<R: Runtime>(
    app: &tauri::AppHandle<R>,
    toolset_id: &str,
    physical: tauri::PhysicalPosition<i32>,
    scale: f64,
) -> Result<(), String> {
    let toolset_id = toolset_id.to_string();
    let position =
        logical_toolset_position_from_physical(f64::from(physical.x), f64::from(physical.y), scale);
    // Linux: the window manager can move a palette with no user action (KDE rescaling XWayland
    // positions on a display scale change); this shows what was saved, from what, with which scale.
    if cfg!(target_os = "linux") && palette_frame_log_enabled() {
        palette_frame_log(format_args!(
            "save-position toolset={toolset_id} physical=({}, {}) scale={scale} saved=({}, {})",
            physical.x, physical.y, position.x, position.y
        ));
    }
    let position_scale = (cfg!(windows) && scale.is_finite() && scale > 0.0).then_some(scale);
    if toolset_layout_writes_suspended() {
        return Ok(());
    }
    // Until the writer has saved it, a Windows content fit reads this position from memory
    // (content_fit_saved_toolset_state). The writer is serial, so the mark clears after the save.
    // Other platforms queue the write alone, as before.
    let token = cfg!(windows).then(|| {
        let queued = toolset_fit::QueuedPosition {
            x: position.x,
            y: position.y,
            scale: position_scale,
        };
        toolset_fit::with_queued_positions(|queued_positions| {
            queued_positions.queue(&toolset_id, queued)
        })
    });
    let written_id = toolset_id.clone();
    let result = queue_toolset_layout_update(app, move |layout_state| {
        let state = layout_state.toolsets.entry(toolset_id).or_default();
        state.x = Some(position.x);
        state.y = Some(position.y);
        state.position_scale = position_scale;
    });
    if let Some(token) = token {
        let mark_written = move || {
            toolset_fit::with_queued_positions(|queued_positions| {
                queued_positions.written(&written_id, token)
            })
        };
        // A write that could not be queued, or a mark that could not follow it, clears at once.
        let tracked = result.is_ok()
            && LAYOUT_POSITION_WRITER
                .dispatch(mark_written.clone())
                .is_ok();
        if !tracked {
            mark_written();
        }
    }
    result
}

fn persist_toolset_size<R: Runtime>(
    window: &tauri::Window<R>,
    toolset_id: &str,
) -> Result<(), String> {
    if visible_toolset_physical_position(window).is_none()
        || window.is_maximized().unwrap_or(true)
        || window.is_fullscreen().unwrap_or(true)
    {
        return Ok(());
    }
    let scale = window.scale_factor().map_err(|error| error.to_string())?;
    let physical = window.inner_size().map_err(|error| error.to_string())?;
    let size = physical.to_logical::<f64>(scale);
    if size.width <= 0.0 || size.height <= 0.0 {
        return Ok(());
    }
    // CSS px at the page zoom the frame was sized with, marked so (resizable_toolset_zoom).
    let save = resizable_toolset_zoom::with_state(|zoom| {
        zoom.size_to_save(
            window.label(),
            (size.width, size.height),
            ContentFitPlatform::current(),
        )
    });
    let (width, height) = save.size();
    if cfg!(target_os = "linux") && palette_frame_log_enabled() {
        palette_frame_log(format_args!(
            "save-size toolset={toolset_id} physical=({}, {}) scale={scale} saved={save:?}",
            physical.width, physical.height
        ));
    }
    let toolset_id = toolset_id.to_string();
    update_toolset_layout_state(window.app_handle(), move |layout_state| {
        let state = layout_state.toolsets.entry(toolset_id).or_default();
        state.width = Some(width);
        state.height = Some(height);
        state.size_unit = save.unit();
    })
}

/// What a main-window resize or move should persist.
#[derive(Clone, Copy, Debug, PartialEq)]
enum MainWindowGeometryUpdate {
    /// Fullscreen or minimized: a transient OS state, not a user-chosen frame.
    Skip,
    /// Maximized: save only a native normal frame if available, otherwise retain the saved one.
    /// Never use the live maximized rect (on Windows it starts at the off-screen invisible border).
    MarkMaximized,
    /// A normal frame: save it, clearing the maximized flag.
    SaveFrame,
}

#[derive(Clone, Copy, Default)]
struct LatestMainWindowGeometry {
    frame: Option<MainWindowGeometry>,
    maximized_without_frame: bool,
}

impl LatestMainWindowGeometry {
    fn record(
        &mut self,
        update: MainWindowGeometryUpdate,
        normal_frame: Option<MainWindowGeometry>,
    ) {
        update_main_window_geometry(&mut self.frame, update, normal_frame);
        if update != MainWindowGeometryUpdate::Skip {
            self.maximized_without_frame =
                self.frame.is_none() && update == MainWindowGeometryUpdate::MarkMaximized;
        }
    }

    fn for_restore(
        self,
        read_disk: impl FnOnce() -> Option<MainWindowGeometry>,
    ) -> Option<MainWindowGeometry> {
        self.frame.or_else(|| {
            read_disk().map(|mut frame| {
                frame.maximized |= self.maximized_without_frame;
                frame
            })
        })
    }
}

static LATEST_MAIN_WINDOW_GEOMETRY: Mutex<LatestMainWindowGeometry> =
    Mutex::new(LatestMainWindowGeometry {
        frame: None,
        maximized_without_frame: false,
    });

fn main_window_geometry_update(
    fullscreen: bool,
    minimized: bool,
    maximized: bool,
    native_maximized: Option<bool>,
) -> MainWindowGeometryUpdate {
    if fullscreen || minimized {
        MainWindowGeometryUpdate::Skip
    } else if native_maximized.unwrap_or(maximized) {
        MainWindowGeometryUpdate::MarkMaximized
    } else {
        MainWindowGeometryUpdate::SaveFrame
    }
}

fn persist_main_window_geometry<R: Runtime>(window: &tauri::Window<R>) -> Result<(), String> {
    // Native placement is authoritative: tao can still report the old state on the first
    // Moved/Resized event of a maximize (or restore). A failed native read must not save a live rect.
    let native = main_window_placement::snapshot(window)?;
    let update = main_window_geometry_update(
        native.fullscreen || window.is_fullscreen().unwrap_or(false),
        native.minimized || window.is_minimized().unwrap_or(false),
        window.is_maximized().unwrap_or(false),
        native.maximized,
    );
    if update == MainWindowGeometryUpdate::Skip {
        return Ok(());
    }
    let maximized = update == MainWindowGeometryUpdate::MarkMaximized;
    // Windows supplies rcNormalPosition even while maximized. macOS supplies no normal rect:
    // while zoomed, retain the last normal frame and update only the flag.
    let normal_frame = if let Some(frame) = native.normal_frame {
        Some(frame)
    } else if !maximized {
        let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) else {
            return Ok(());
        };
        let scale = window.scale_factor().unwrap_or(1.0);
        let scale = if scale.is_finite() && scale > 0.0 {
            scale
        } else {
            1.0
        };
        Some(MainWindowGeometry {
            x: position.x as f64 / scale,
            y: position.y as f64 / scale,
            width: size.width as f64 / scale,
            height: size.height as f64 / scale,
            maximized: false,
        })
    } else {
        None
    };
    // The final quit capture is valid even while a save prompt has suspended utility windows.
    // Native minimized/fullscreen checks above still reject transient frames.
    if !quit_in_progress() && utility_windows_suspended() {
        return Ok(());
    }
    // Reopen can run before the writer commits this frame. Publish it on the event thread
    // before dispatch, and release the lock before any layout I/O.
    LATEST_MAIN_WINDOW_GEOMETRY
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .record(update, normal_frame);
    queue_toolset_layout_update(window.app_handle(), move |layout_state| {
        update_main_window_geometry(&mut layout_state.main_window, update, normal_frame);
    })
}

fn persist_plugin_panel_geometry<R: Runtime>(window: &tauri::Window<R>) -> Result<(), String> {
    save_plugin_panel_frame(window, || panel_full_size::frame_for_save(window))
}

fn save_plugin_panel_frame<R: Runtime>(
    window: &tauri::Window<R>,
    frame: impl FnOnce() -> Option<panel_window_frame::Frame>,
) -> Result<(), String> {
    if !window.is_visible().unwrap_or(false) || utility_windows_suspended() {
        return Ok(());
    }
    // Native state is authoritative before Tao's cached minimized flag catches up. Windows may
    // move an owned panel to its minimized parking position before reporting the owner's resize.
    let native = main_window_placement::snapshot(window)?;
    let owner_minimized = window
        .app_handle()
        .get_webview_window(MAIN_WINDOW_LABEL)
        .is_some_and(|owner| owner.is_minimized().unwrap_or(true));
    let Some(frame) = panel_window_frame::Frame::for_save(
        native.minimized || window.is_minimized().unwrap_or(true),
        owner_minimized,
        native.fullscreen || window.is_fullscreen().unwrap_or(true),
        frame,
    ) else {
        return Ok(());
    };
    // Reject off-screen/parked positions rather than replacing the last usable frame.
    if plugin_panel_saved_placement(window.app_handle(), &frame).is_none() {
        return Ok(());
    }
    let Some(id) = window
        .label()
        .strip_prefix(PLUGIN_PANEL_WINDOW_LABEL_PREFIX)
    else {
        return Ok(());
    };
    let id = id.replace(':', ".");
    update_toolset_layout_state(window.app_handle(), move |layout| {
        layout.plugin_panels.insert(id, frame);
    })
}

fn update_main_window_geometry(
    saved: &mut Option<MainWindowGeometry>,
    update: MainWindowGeometryUpdate,
    normal_frame: Option<MainWindowGeometry>,
) {
    if update == MainWindowGeometryUpdate::Skip {
        return;
    }
    if let Some(frame) = normal_frame {
        *saved = Some(frame);
    }
    if let Some(geometry) = saved.as_mut() {
        geometry.maximized = update == MainWindowGeometryUpdate::MarkMaximized;
    }
}

#[derive(Debug, PartialEq, Eq)]
enum MainWindowRestoreStep {
    Frame,
    Center,
    Maximize,
}

fn main_window_restore_steps(reachable: bool, maximized: bool) -> Vec<MainWindowRestoreStep> {
    let mut steps = vec![if reachable {
        MainWindowRestoreStep::Frame
    } else {
        MainWindowRestoreStep::Center
    }];
    if maximized {
        steps.push(MainWindowRestoreStep::Maximize);
    }
    steps
}

/// Place the normal frame (or center), THEN request maximization at the caller's single reveal.
/// On Windows, tao's maximize() would briefly show and re-hide a hidden window itself.
fn restore_main_window_geometry<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    geometry: &MainWindowGeometry,
    errors: &mut main_window_placement::SetupErrors,
) -> bool {
    let reachable = geometry.width.is_finite()
        && geometry.height.is_finite()
        && geometry.width > 0.0
        && geometry.height > 0.0
        && geometry.x.is_finite()
        && geometry.y.is_finite()
        && main_window_geometry_reachable(window, geometry);
    for step in main_window_restore_steps(reachable, geometry.maximized) {
        match step {
            MainWindowRestoreStep::Frame => {
                // The saved frame fitted to its monitor's work area (macOS and Windows); as saved
                // when it cannot be fitted.
                let frame =
                    fitted_main_window_frame(window, Some(geometry), Some(geometry)).unwrap_or(
                        ScreenRect::new(geometry.x, geometry.y, geometry.width, geometry.height),
                    );
                let positioned = errors.record(
                    "restore position",
                    window.set_position(tauri::LogicalPosition::new(frame.x, frame.y)),
                );
                let sized = errors.record(
                    "restore size",
                    window.set_size(tauri::LogicalSize::new(frame.width, frame.height)),
                );
                if positioned.is_none() || sized.is_none() {
                    center_main_window(
                        window,
                        Some(geometry),
                        errors,
                        "center after restore failure",
                    );
                }
            }
            MainWindowRestoreStep::Center => {
                center_main_window(window, Some(geometry), errors, "center saved frame");
            }
            MainWindowRestoreStep::Maximize => return true,
        }
    }
    false
}

/// True when the saved frame's title-bar strip lands on some attached monitor (compared in each
/// monitor's own logical space), so a frame saved on a since-detached display is rejected rather
/// than restored somewhere the user can't grab it.
fn main_window_geometry_reachable<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    geometry: &MainWindowGeometry,
) -> bool {
    let Ok(monitors) = monitor_query::available_monitors(window.app_handle()) else {
        // Can't enumerate displays — trust the frame rather than discard the user's layout.
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    monitors
        .iter()
        .any(|monitor| main_window_title_on_monitor(monitor, geometry))
}

/// Whether the saved frame's title-bar strip lies on `monitor`'s whole bounds, in that monitor's
/// own logical space.
fn main_window_title_on_monitor(monitor: &tauri::Monitor, geometry: &MainWindowGeometry) -> bool {
    let scale_factor = monitor.scale_factor();
    let scale_factor = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };
    let position = monitor.position();
    let size = monitor.size();
    let min_x = position.x as f64 / scale_factor;
    let min_y = position.y as f64 / scale_factor;
    title_bar_reachable_in_monitor(
        geometry,
        min_x,
        min_y,
        min_x + size.width as f64 / scale_factor,
        min_y + size.height as f64 / scale_factor,
    )
}

/// The monitor the document window is placed on: the one whose whole bounds hold the saved title
/// bar (the sibling of [`main_window_geometry_reachable`]), else the window's current monitor, else
/// the primary. Never chosen by the window's own current scale.
#[cfg(not(target_os = "linux"))]
fn main_window_target_monitor<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    geometry: Option<&MainWindowGeometry>,
) -> Option<tauri::Monitor> {
    let saved = geometry.and_then(|geometry| {
        monitor_query::available_monitors(window.app_handle())
            .ok()?
            .into_iter()
            .find(|monitor| main_window_title_on_monitor(monitor, geometry))
    });
    saved
        .or_else(|| monitor_query::current_monitor(window).ok().flatten())
        .or_else(|| {
            monitor_query::primary_monitor(window.app_handle())
                .ok()
                .flatten()
        })
}

/// The document window's normal frame (outer top-left and content size, logical points) fitted to
/// its monitor's work area by `panel_window_frame::document_window_frame`: `frame`, or the default
/// size centered when `None`. `monitor_hint` is the saved frame that picks the monitor. `None` when
/// no monitor can be read or the frame cannot be fitted; the caller then places it as before.
#[cfg(not(target_os = "linux"))]
fn fitted_main_window_frame<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    frame: Option<&MainWindowGeometry>,
    monitor_hint: Option<&MainWindowGeometry>,
) -> Option<ScreenRect> {
    let monitor = main_window_target_monitor(window, monitor_hint)?;
    let insets = monitor_query::window_visible_frame(window)
        .map(monitor_query::VisibleFrameInsets::sides)
        .unwrap_or((0.0, 0.0, 0.0, 0.0));
    panel_window_frame::document_window_frame(
        frame.map(|frame| ScreenRect::new(frame.x, frame.y, frame.width, frame.height)),
        DOCUMENT_WINDOW_DEFAULT_CONTENT,
        DOCUMENT_WINDOW_MIN_CONTENT,
        insets,
        monitor_logical_work_area(&monitor),
    )
}

/// Linux keeps the frame as saved and the window manager's centering.
#[cfg(target_os = "linux")]
fn fitted_main_window_frame<R: Runtime>(
    _window: &tauri::WebviewWindow<R>,
    _frame: Option<&MainWindowGeometry>,
    _monitor_hint: Option<&MainWindowGeometry>,
) -> Option<ScreenRect> {
    None
}

/// Center the document window: on macOS and Windows the default size fitted to the work area of
/// the monitor `monitor_hint` (a saved frame) picks; `window.center()` on Linux, without a readable
/// monitor, or when placing the fitted frame fails. `step` names it in the setup errors.
fn center_main_window<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    monitor_hint: Option<&MainWindowGeometry>,
    errors: &mut main_window_placement::SetupErrors,
    step: &str,
) {
    if let Some(frame) = fitted_main_window_frame(window, None, monitor_hint) {
        let positioned = errors.record(
            step,
            window.set_position(tauri::LogicalPosition::new(frame.x, frame.y)),
        );
        let sized = errors.record(
            step,
            window.set_size(tauri::LogicalSize::new(frame.width, frame.height)),
        );
        if positioned.is_some() && sized.is_some() {
            return;
        }
    }
    errors.record(step, window.center());
}

fn title_bar_reachable_in_monitor(
    geometry: &MainWindowGeometry,
    monitor_min_x: f64,
    monitor_min_y: f64,
    monitor_max_x: f64,
    monitor_max_y: f64,
) -> bool {
    let title_center_x = geometry.x + geometry.width / 2.0;
    title_center_x >= monitor_min_x
        && title_center_x <= monitor_max_x
        && geometry.y >= monitor_min_y - 1.0
        && geometry.y + MAIN_WINDOW_TITLE_GRAB_PT <= monitor_max_y
}

fn mark_toolset_window_closed<R: Runtime>(
    app: &tauri::AppHandle<R>,
    toolset_id: &str,
) -> Result<ToolsetWindowState, String> {
    set_toolset_menu_checked(app, toolset_id, false)?;

    let state = ToolsetWindowState {
        toolset_id: toolset_id.to_string(),
        open: false,
        focused: false,
        position: persisted_toolset_position(app, toolset_id),
    };
    let _ = emit_toolset_window_state_to_main(app, &state);

    Ok(state)
}

static LAYOUT_POSITION_WRITER: std::sync::LazyLock<dialog_windows::PositionWriteWorker> =
    std::sync::LazyLock::new(Default::default);

fn update_toolset_layout_state<R: Runtime>(
    app: &tauri::AppHandle<R>,
    update: impl FnOnce(&mut ToolsetLayoutState) + Send + 'static,
) -> Result<(), String> {
    if toolset_layout_writes_suspended() {
        return Ok(());
    }
    queue_toolset_layout_update(app, update)
}

/// A prompt suspends the utility windows: their frame events are not saved meanwhile.
fn toolset_layout_writes_suspended() -> bool {
    UTILITY_SUSPENSION
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .active()
}

fn queue_toolset_layout_update<R: Runtime>(
    app: &tauri::AppHandle<R>,
    update: impl FnOnce(&mut ToolsetLayoutState) + Send + 'static,
) -> Result<(), String> {
    let read_app = app.clone();
    let save_app = app.clone();
    queue_toolset_layout_update_with(
        &LAYOUT_POSITION_WRITER,
        move || read_toolset_layout_state(&read_app),
        update,
        move |layout| save_toolset_layout_state(&save_app, layout),
    )
}

fn queue_toolset_layout_update_with(
    writer: &dialog_windows::PositionWriteWorker,
    read: impl FnOnce() -> Result<ToolsetLayoutState, String> + Send + 'static,
    update: impl FnOnce(&mut ToolsetLayoutState) + Send + 'static,
    save: impl FnOnce(&ToolsetLayoutState) -> Result<(), String> + Send + 'static,
) -> Result<(), String> {
    writer.dispatch(move || {
        // One serial worker owns all layout read-modify-write transactions. No suspension lock
        // crosses I/O, and native close/hide callbacks never wait behind a stalled geometry write.
        // A read failure must NOT become defaults and overwrite an otherwise valid saved layout.
        let persist = || {
            let mut layout_state = read()?;
            update(&mut layout_state);
            save(&layout_state)
        };
        if let Err(error) = persist() {
            eprintln!("Could not persist ChemDraft window geometry: {error}");
        }
    })
}

/// What a layout-state read means, separated from where it came from so it can be tested directly.
///
/// Absent is not a failure: there is no file until the first save, and defaults are correct. Present
/// but unparseable falls back to defaults too -- writes are atomic, so this is not a half-written
/// file but genuinely unusable content, and returning defaults lets the next save repair it. An IO
/// error is the case that must NOT turn into a value: the file may be perfectly good and merely
/// unreadable right now, so it is returned as an error for a caller about to write to refuse on.
fn toolset_layout_state_from_read(
    read: Result<Option<String>, String>,
) -> Result<ToolsetLayoutState, String> {
    let Some(contents) = read? else {
        return Ok(ToolsetLayoutState::default());
    };
    Ok(serde_json::from_str(&contents).unwrap_or_default())
}

fn read_toolset_layout_state<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<ToolsetLayoutState, String> {
    let path = toolset_layout_state_path(app)?;
    toolset_layout_state_from_read(read_optional_file(&path))
}

/// Best-effort read for callers that only inspect the state and never write it back.
fn load_toolset_layout_state<R: Runtime>(app: &tauri::AppHandle<R>) -> ToolsetLayoutState {
    read_toolset_layout_state(app).unwrap_or_default()
}

fn save_toolset_layout_state<R: Runtime>(
    app: &tauri::AppHandle<R>,
    layout_state: &ToolsetLayoutState,
) -> Result<(), String> {
    let path = toolset_layout_state_path(app)?;
    let contents = serde_json::to_string_pretty(layout_state).map_err(|error| error.to_string())?;
    write_file_atomic(&path, &contents)
}

fn toolset_layout_state_path<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(TOOLSET_LAYOUT_STATE_FILENAME))
}

fn toolset_customization_state_path<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(TOOLSET_CUSTOMIZATION_STATE_FILENAME))
}

fn document_session_path<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|error| error.to_string())?
        .join(DOCUMENT_SESSION_FILENAME))
}

fn set_toolset_menu_checked<R: Runtime>(
    app: &tauri::AppHandle<R>,
    toolset_id: &str,
    checked: bool,
) -> Result<(), String> {
    let command_id = toolset_toggle_command_id(toolset_id);
    set_check_menu_item_checked(app, &command_id, checked)
}

fn set_check_menu_item_checked<R: Runtime>(
    app: &tauri::AppHandle<R>,
    command_id: &str,
    checked: bool,
) -> Result<(), String> {
    let _ = set_check_menu_item_checked_now(app, command_id, checked);

    let app = app.clone();
    let command_id = command_id.to_string();

    app.clone()
        .run_on_main_thread(move || {
            if let Err(error) = set_check_menu_item_checked_now(&app, &command_id, checked) {
                eprintln!("Could not update ChemDraft menu check state {command_id}: {error}");
            }
        })
        .map_err(|error| error.to_string())
}

fn set_check_menu_item_checked_now<R: Runtime>(
    app: &tauri::AppHandle<R>,
    command_id: &str,
    checked: bool,
) -> Result<(), String> {
    let menu = installed_app_menu(app)?;
    let Some(item) = find_menu_item_by_id(menu.items().unwrap_or_default(), command_id) else {
        return Ok(());
    };
    let Some(check_item) = item.as_check_menuitem() else {
        return Ok(());
    };

    check_item
        .set_checked(checked)
        .map_err(|error| error.to_string())
}

fn installed_app_menu<R: Runtime>(app: &tauri::AppHandle<R>) -> Result<Menu<R>, String> {
    // Off macOS the menu lives on the document window, not the app (see `install_app_menu`).
    #[cfg(target_os = "macos")]
    let menu = app.menu();
    #[cfg(not(target_os = "macos"))]
    let menu = app
        .get_webview_window(MAIN_WINDOW_LABEL)
        .and_then(|window| window.menu());
    menu.ok_or_else(|| "The native document menu is unavailable.".to_string())
}

fn required_menu_item<R: Runtime>(menu: &Menu<R>, id: &str) -> Result<MenuItemKind<R>, String> {
    find_menu_item_by_id(menu.items().map_err(|e| e.to_string())?, id)
        .ok_or_else(|| format!("Missing native menu item {id}"))
}

fn find_menu_item_by_id<R: Runtime>(
    items: Vec<MenuItemKind<R>>,
    command_id: &str,
) -> Option<MenuItemKind<R>> {
    for item in items {
        if item.id().as_ref() == command_id {
            return Some(item);
        }

        if let Some(submenu) = item.as_submenu() {
            if let Some(found) =
                find_menu_item_by_id(submenu.items().unwrap_or_default(), command_id)
            {
                return Some(found);
            }
        }
    }

    None
}

#[cfg(test)]
mod tests {

    use super::*;
    use std::sync::{mpsc, Arc};

    #[test]
    fn the_native_menu_has_one_shortcut_set() {
        assert_eq!(KeybindingScheme::default(), KeybindingScheme::ChemDraw);
        assert_eq!(KeybindingScheme::ChemDraw.rulers(), "CmdOrCtrl+;");
        assert_eq!(KeybindingScheme::ChemDraw.crosshairs(), "Alt+CmdOrCtrl+X");
        // The View menu's zoom items keep the classic keys; no Cmd/Ctrl+=, - or 0 default.
        assert_eq!(KeybindingScheme::ChemDraw.zoom_in(), "Shift+CmdOrCtrl+.");
        assert_eq!(KeybindingScheme::ChemDraw.zoom_out(), "Shift+CmdOrCtrl+,");
        for id in [
            ZOOM_IN_COMMAND_ID,
            ZOOM_OUT_COMMAND_ID,
            ACTUAL_SIZE_COMMAND_ID,
        ] {
            assert!(is_routed_menu_command(id), "{id}");
        }
        #[cfg(target_os = "macos")]
        assert_eq!(KeybindingScheme::ChemDraw.export(), "Ctrl+Command+E");
        #[cfg(not(target_os = "macos"))]
        assert_eq!(KeybindingScheme::ChemDraw.export(), "CmdOrCtrl+E");
        // The set's id is the only one the webview's menu push and the tour protocol accept.
        assert_eq!(
            serde_json::to_value(KeybindingScheme::ChemDraw).unwrap(),
            serde_json::json!("chemdraw")
        );
        assert!(
            serde_json::from_value::<KeybindingScheme>(serde_json::json!("chemdraft")).is_err()
        );
    }

    #[test]
    fn desktop_preferences_load_any_stored_shortcut_set_id_unchanged() {
        // A retired preset's id, an unknown id and the set's own id all load, so an old
        // preferences.json never fails startup, and the webview's one-time move still sees the old
        // id and the custom keys stored under it.
        for id in ["chemdraft", "chemdraw", "vim"] {
            let stored: DesktopPreferences = serde_json::from_value(serde_json::json!({
                "shortcutScheme": id,
                "shortcutOverrides": { id: { "commands": { "document.save": ["Mod+F9"] } } }
            }))
            .unwrap();
            assert_eq!(
                stored.shortcut_scheme,
                Some(StoredShortcutSetId(id.to_owned()))
            );
            assert_eq!(
                serde_json::to_value(&stored).unwrap(),
                serde_json::json!({
                    "shortcutScheme": id,
                    "shortcutOverrides": { id: { "commands": { "document.save": ["Mod+F9"] } } }
                })
            );
        }
        let empty: DesktopPreferences = serde_json::from_value(serde_json::json!({})).unwrap();
        assert_eq!(empty.shortcut_scheme, None);
    }

    #[test]
    fn desktop_preferences_persist_shortcut_schemes_independently() {
        let mut settings: DesktopPreferences = serde_json::from_value(serde_json::json!({
            "shortcutScheme": "chemdraft",
            "guidedTourSeen": true
        }))
        .unwrap();
        for patch in [
            serde_json::json!({ "shortcutOverrides": {
                "chemdraft": { "commands": { "document.save": ["Mod+F9"] } }
            }}),
            serde_json::json!({ "shortcutScheme": "chemdraw" }),
            serde_json::json!({ "shortcutOverrides": {
                "chemdraw": { "atom": { "atom.setHoveredElement.Br": ["D"], "atom.setHoveredElement.B": [] } }
            }}),
            serde_json::json!({ "shortcutOverrides": { "chemdraft": {} } }),
        ] {
            settings.apply_patch(serde_json::from_value(patch).unwrap());
            settings = serde_json::from_slice(&serde_json::to_vec(&settings).unwrap()).unwrap();
        }
        assert_eq!(
            serde_json::to_value(settings).unwrap(),
            serde_json::json!({
                "shortcutScheme": "chemdraw",
                "guidedTourSeen": true,
                "shortcutOverrides": {
                    "chemdraft": {},
                    "chemdraw": { "atom": { "atom.setHoveredElement.Br": ["D"], "atom.setHoveredElement.B": [] } }
                }
            })
        );
    }

    #[test]
    fn preferences_restores_hidden_and_iconic_owners_before_create_or_raise() {
        use std::cell::RefCell;

        #[derive(Clone, Copy)]
        struct Owner {
            visible: bool,
            minimized: bool,
            monitor: Option<&'static str>,
            frame: (i32, i32, u32, u32),
        }

        for (platform, initial) in [
            (
                "macos",
                Owner {
                    visible: false,
                    minimized: true,
                    monitor: None,
                    frame: (0, 0, 0, 0),
                },
            ),
            (
                "windows",
                Owner {
                    visible: true,
                    minimized: true,
                    monitor: Some("nearest"),
                    frame: (-32_000, -32_000, 0, 0),
                },
            ),
            (
                "macos",
                Owner {
                    visible: false,
                    minimized: false,
                    monitor: None,
                    frame: (0, 0, 0, 0),
                },
            ),
            (
                "windows",
                Owner {
                    visible: false,
                    minimized: false,
                    monitor: None,
                    frame: (0, 0, 0, 0),
                },
            ),
        ] {
            for retained in [false, true] {
                let owner = RefCell::new(initial);
                let events = RefCell::new(Vec::new());
                with_preferences_owner_restored(
                    || {
                        restore_preferences_owner_if_needed(
                            false,
                            false,
                            || {
                                let owner = owner.borrow();
                                Ok((owner.minimized, owner.visible))
                            },
                            || {
                                events.borrow_mut().push("unminimize");
                                let mut owner = owner.borrow_mut();
                                owner.minimized = false;
                                owner.monitor = Some("document");
                                owner.frame = (100, 100, 1200, 800);
                                events.borrow_mut().push("show");
                                owner.visible = true;
                                Ok(())
                            },
                        )
                    },
                    || {
                        let owner = owner.borrow();
                        assert!(owner.visible && !owner.minimized, "{platform}");
                        if !retained {
                            if platform == "windows" {
                                events.borrow_mut().push("parent");
                            }
                            events.borrow_mut().push("create");
                        }
                        events.borrow_mut().push("monitor");
                        assert_eq!(owner.monitor, Some("document"), "{platform}");
                        events.borrow_mut().push("frame");
                        assert_eq!(owner.frame, (100, 100, 1200, 800), "{platform}");
                        events.borrow_mut().push("raise");
                        Ok(())
                    },
                )
                .unwrap();
                let mut expected = vec!["unminimize", "show"];
                if !retained {
                    if platform == "windows" {
                        expected.push("parent");
                    }
                    expected.push("create");
                }
                expected.extend(["monitor", "frame", "raise"]);
                assert_eq!(
                    *events.borrow(),
                    expected,
                    "{platform}, retained={retained}"
                );
            }
        }
    }

    #[test]
    fn preferences_leaves_visible_non_minimized_owner_order_unchanged() {
        let continued = std::cell::Cell::new(false);
        with_preferences_owner_restored(
            || {
                restore_preferences_owner_if_needed(
                    false,
                    false,
                    || Ok((false, true)),
                    || panic!("Opening Preferences must not raise an already visible document"),
                )
            },
            || {
                continued.set(true);
                Ok(())
            },
        )
        .unwrap();
        assert!(continued.get());
    }

    #[test]
    fn preferences_does_not_restore_or_open_during_quit() {
        for suspended in [false, true] {
            let result = with_preferences_owner_restored(
                || {
                    restore_preferences_owner_if_needed(
                        true,
                        suspended,
                        || panic!("Quitting must be checked before querying the owner"),
                        || panic!("Quitting must not restore the document"),
                    )
                },
                || -> Result<(), String> {
                    panic!("Quitting must not create or raise Preferences")
                },
            );
            assert_eq!(result, Err(QUITTING_WINDOW_REFUSAL.to_string()));
        }
    }

    #[test]
    fn preferences_skips_owner_restore_during_utility_suspension() {
        let continued = std::cell::Cell::new(false);
        with_preferences_owner_restored(
            || {
                restore_preferences_owner_if_needed(
                    false,
                    true,
                    || panic!("Suspension must be checked before querying the owner"),
                    || panic!("Suspension must not restore the document"),
                )
            },
            || {
                // The existing show path enrolls the reveal in utility restoration.
                continued.set(true);
                Ok(())
            },
        )
        .unwrap();
        assert!(continued.get());
    }

    #[test]
    fn preferences_owner_restore_failure_prevents_create_and_retained_reveal() {
        for error in [
            "unminimize failed",
            "show failed",
            "main thread unavailable",
        ] {
            let continued = std::cell::Cell::new(false);
            let result = with_preferences_owner_restored(
                || {
                    restore_preferences_owner_if_needed(
                        false,
                        false,
                        || Ok((true, false)),
                        || Err(error.to_string()),
                    )
                },
                || {
                    continued.set(true);
                    Ok(())
                },
            );
            assert_eq!(
                result,
                Err(format!(
                    "Could not restore document for Preferences: {error}"
                ))
            );
            assert!(!continued.get());
        }
    }

    fn plist_feed_url(text: &str) -> Option<String> {
        let mut uncommented = String::new();
        let mut remaining = text;
        while let Some((before, comment)) = remaining.split_once("<!--") {
            uncommented.push_str(before);
            remaining = comment.split_once("-->")?.1;
        }
        uncommented.push_str(remaining);
        uncommented
            .split_once("<key>SUFeedURL</key>")
            .and_then(|(_, value)| value.trim_start().strip_prefix("<string>"))
            .and_then(|value| value.split_once("</string>"))
            .map(|(feed, _)| feed.to_string())
    }

    #[test]
    fn released_update_configurations_route_to_updater_and_dev_to_notice() {
        assert_eq!(
            plist_feed_url("<!-- <key>SUFeedURL</key><string>commented</string> -->"),
            None
        );
        assert_eq!(
            plist_feed_url(
                "<!-- first -->\n<!--\n<key>SUFeedURL</key>\n<string>commented</string>\n-->"
            ),
            None
        );
        assert_eq!(
            plist_feed_url("<!-- ignored -->\n<key>SUFeedURL</key>\n  <string>https://chemdraft.ai/appcast.xml</string>"),
            Some("https://chemdraft.ai/appcast.xml".to_string())
        );
        let config_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let config: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(config_dir.join("tauri.conf.json"))
                .expect("read tauri.conf.json"),
        )
        .expect("parse tauri.conf.json");
        let identifier = config["identifier"]
            .as_str()
            .expect("tauri.conf.json identifier must be a string");
        assert_eq!(identifier, "org.chemdraft.desktop");

        let assert_routes = |file: &str, feed: &str| {
            assert_eq!(
                update_check_route(identifier, Some(feed)),
                UpdateCheckRoute::RunUpdater,
                "released app must reach the updater with {file}"
            );
            assert_eq!(
                update_check_route("org.chemdraft.desktop.dev", Some(feed)),
                UpdateCheckRoute::DevelopmentNotice,
                "development app must show the notice with {file}"
            );
        };

        for file in ["Info.plist", "Info.intel.plist"] {
            let plist = std::fs::read_to_string(config_dir.join(file))
                .unwrap_or_else(|error| panic!("read {file}: {error}"));
            let feed = plist_feed_url(&plist)
                .unwrap_or_else(|| panic!("{file} must contain an SUFeedURL string"));
            assert_routes(file, &feed);
        }

        let windows_config: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(config_dir.join("tauri.windows.conf.json"))
                .expect("read tauri.windows.conf.json"),
        )
        .expect("parse tauri.windows.conf.json");
        let feed = windows_config["plugins"]["updater"]["endpoints"]
            .as_array()
            .expect("tauri.windows.conf.json plugins.updater.endpoints must be an array")
            .iter()
            .filter_map(serde_json::Value::as_str)
            .find(|url| !url.trim().is_empty())
            .expect("tauri.windows.conf.json must contain a non-empty updater endpoint");
        assert_routes("tauri.windows.conf.json", feed);

        // Linux reads its own feed, only from main (test feeds come only through a test-workflow
        // input, never from shipped config), verified with the same key as Windows.
        let linux_config: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(config_dir.join("tauri.linux.conf.json"))
                .expect("read tauri.linux.conf.json"),
        )
        .expect("parse tauri.linux.conf.json");
        let linux_updater = &linux_config["plugins"]["updater"];
        assert_eq!(
            linux_updater["endpoints"],
            serde_json::json!([
                "https://raw.githubusercontent.com/jgassens/ChemDraft/main/latest-linux.json"
            ]),
            "tauri.linux.conf.json must read exactly main's latest-linux.json"
        );
        let windows_pubkey = windows_config["plugins"]["updater"]["pubkey"]
            .as_str()
            .expect("tauri.windows.conf.json must carry the updater pubkey");
        assert!(!windows_pubkey.trim().is_empty());
        assert_eq!(
            linux_updater["pubkey"].as_str(),
            Some(windows_pubkey),
            "Linux and Windows updates are signed with one key"
        );
        assert_routes(
            "tauri.linux.conf.json",
            linux_updater["endpoints"][0].as_str().unwrap(),
        );

        // Every updater signature must carry its release version, and Windows and Linux accept an
        // update only when it equals the feed's: requireSignedVersion, read here through the plugin's
        // own config type. The all-users build merges tauri.allusers.conf.json over the Windows file
        // (a JSON merge patch), so the merged block is the one checked for it.
        fn merge_patch(target: &mut serde_json::Value, patch: &serde_json::Value) {
            match (target, patch) {
                (serde_json::Value::Object(target), serde_json::Value::Object(patch)) => {
                    for (key, value) in patch {
                        if value.is_null() {
                            target.remove(key);
                        } else {
                            merge_patch(
                                target.entry(key.clone()).or_insert(serde_json::Value::Null),
                                value,
                            );
                        }
                    }
                }
                (target, patch) => *target = patch.clone(),
            }
        }
        let allusers_config: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(config_dir.join("tauri.allusers.conf.json"))
                .expect("read tauri.allusers.conf.json"),
        )
        .expect("parse tauri.allusers.conf.json");
        let mut allusers_merged = windows_config.clone();
        merge_patch(&mut allusers_merged, &allusers_config);
        for (file, config) in [
            ("tauri.windows.conf.json", &windows_config),
            ("tauri.linux.conf.json", &linux_config),
            (
                "tauri.allusers.conf.json over tauri.windows.conf.json",
                &allusers_merged,
            ),
        ] {
            assert_eq!(
                config["plugins"]["updater"]["requireSignedVersion"],
                serde_json::json!(true),
                "{file} must turn on plugins.updater.requireSignedVersion"
            );
            let updater: tauri_plugin_updater::Config =
                serde_json::from_value(config["plugins"]["updater"].clone())
                    .unwrap_or_else(|error| panic!("{file}: plugins.updater: {error}"));
            assert!(
                updater.require_signed_version,
                "{file}: the updater plugin must read requireSignedVersion as on"
            );
            assert_eq!(updater.pubkey, windows_pubkey, "{file}: one updater key");
        }
        assert_eq!(
            allusers_merged["plugins"]["updater"]["endpoints"],
            serde_json::json!([
                "https://raw.githubusercontent.com/jgassens/ChemDraft/main/latest-allusers.json"
            ])
        );
    }

    #[test]
    fn update_channel_requires_release_identifier_and_feed_on_both_platforms() {
        for feed in [
            "https://chemdraft.ai/appcast.xml",
            "https://chemdraft.ai/latest.json",
        ] {
            assert!(update_channel_available(
                "org.chemdraft.desktop",
                Some(feed)
            ));
            assert!(!update_channel_available(
                "org.chemdraft.desktop.dev",
                Some(feed)
            ));
            assert!(!update_channel_available("org.chemdraft.desktop.dev", None));
        }
        for feed in [None, Some(""), Some("  ")] {
            assert!(!update_channel_available("org.chemdraft.desktop", feed));
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn macos_utf16_and_utf8_text_share_the_decoded_cap() {
        clipboard_limits::assert_text_encoding_size_admission(
            "public.utf16-plain-text",
            "public.utf8-plain-text",
        );
    }

    #[test]
    fn insert_menu_is_shared_by_both_platforms_and_follows_edit() {
        assert!(is_routed_menu_command("template.insertDialog"));
        assert!(!is_routed_menu_command("template.insert.beta-cyclodextrin"));
        let source = include_str!("lib.rs");
        let builder = source
            .split("fn create_app_menu_for_toolsets<R: Runtime>")
            .nth(1)
            .unwrap()
            .split("/// Close Window")
            .next()
            .unwrap();
        assert!(builder.contains("let insert_menu = build_insert_submenu(app)?;"));
        assert!(builder.find("\"Edit\"").unwrap() < builder.find("&insert_menu,").unwrap());
        assert!(builder.find("&insert_menu,").unwrap() < builder.find("&view_menu,").unwrap());
        let helper = source
            .split("fn build_insert_submenu<R: Runtime>")
            .nth(1)
            .unwrap()
            .split("fn build_analyze_submenu")
            .next()
            .unwrap();
        assert!(helper.contains("\"Insert\""));
        // Table… (tables) and Templates… (structure templates) share the Insert menu.
        assert!(helper.contains("\"Table…\""));
        assert!(helper.contains("\"Templates…\""));
        assert!(helper.find("\"Table…\"").unwrap() < helper.find("\"Templates…\"").unwrap());
        assert!(!helper.contains("#[cfg"));
    }

    #[test]
    fn toolset_recovery_reads_saved_state_without_queued_overlay() {
        // win-toolbar-fit-edge-cases: only the Windows content fit (resize_toolset_window) overlays
        // a queued drag position; recovery and restore read the saved file as it is.
        let source = include_str!("lib.rs");
        let overlay_call = concat!("content_fit_saved_", "toolset_state(app");
        let fn_start = |name: &str| {
            source
                .find(&format!("\nfn {name}"))
                .unwrap_or_else(|| panic!("{name} not found"))
        };
        let body = |name: &str| {
            let rest = &source[fn_start(name) + 1..];
            let end = rest[1..].find("\nfn ").map_or(rest.len(), |at| at + 1);
            &rest[..end]
        };
        let callers: Vec<usize> = source
            .match_indices(overlay_call)
            .map(|(at, _)| at)
            .collect();
        assert_eq!(
            callers.len(),
            1,
            "one content-fit caller of the queued overlay"
        );
        let resize = fn_start("resize_toolset_window(");
        let next = resize + 1 + source[resize + 1..].find("\nfn ").unwrap();
        assert!(resize < callers[0] && callers[0] < next);
        let recover = body("recover_offscreen_toolset_window<");
        assert!(recover.contains(".then(|| saved_toolset_state(app, label))"));
        assert!(!recover.contains(overlay_call));
        for name in [
            "restore_utility_window<",
            "restore_utility_labels<",
            "buffer_utility_recovery_position<",
        ] {
            assert!(!body(name).contains(overlay_call), "{name}");
        }
    }

    #[test]
    fn main_window_starts_hidden_so_setup_can_place_it_before_showing() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).expect("Tauri config");
        let main = config["app"]["windows"]
            .as_array()
            .expect("config windows")
            .iter()
            .find(|window| window["label"] == MAIN_WINDOW_LABEL)
            .expect("main window");
        assert_eq!(main["visible"], false);
    }

    #[test]
    fn hidden_launch_restores_or_centers_but_visible_opens_keep_the_live_frame() {
        use MainWindowFrameAction::*;
        assert_eq!(main_window_frame_action(false, true), Restore);
        assert_eq!(main_window_frame_action(false, false), Center);
        // Second launch / Explorer / Finder must not reset a live maximized frame.
        assert_eq!(main_window_frame_action(true, true), Keep);
        assert_eq!(main_window_frame_action(true, false), Keep);
    }

    #[test]
    fn main_window_focus_mode_preserves_force_and_guards_inline_editors() {
        for foreground_is_ours in [false, true] {
            assert!(should_raise_main_window(
                MainWindowFocusMode::Force,
                foreground_is_ours
            ));
            assert!(should_focus_main_window(MainWindowFocusMode::Force));
            assert!(should_focus_main_window(
                MainWindowFocusMode::OnlyIfAppActive
            ));
            assert_eq!(
                should_raise_main_window(MainWindowFocusMode::OnlyIfAppActive, foreground_is_ours),
                foreground_is_ours
            );
        }
    }

    #[test]
    fn preferences_restores_minimized_or_hidden_owner_without_requesting_key() {
        for (minimized, visible, needs_restoration) in [
            (true, true, true),
            (true, false, true),
            (false, false, true),
            (false, true, false),
        ] {
            assert_eq!(
                preferences_owner_needs_restoration(minimized, visible),
                needs_restoration
            );
            for foreground_is_ours in [false, true] {
                let mode = MainWindowFocusMode::RestoreForPreferences;
                assert!(should_raise_main_window(mode, foreground_is_ours));
                assert!(!should_focus_main_window(mode));
            }
        }
    }

    #[test]
    fn opened_document_paths_are_exact_or_refused_by_name() {
        let utf8 = std::env::temp_dir().join("caf\u{e9} drawing.chemdraft");
        for exact in [true, false] {
            assert_eq!(
                open_document_path_text(&utf8, exact).as_deref(),
                Ok(utf8.to_str().unwrap())
            );
        }

        #[cfg(unix)]
        let invalid = {
            use std::os::unix::ffi::OsStrExt;
            PathBuf::from(std::ffi::OsStr::from_bytes(b"/home/caf\xe9.chemdraft"))
        };
        #[cfg(windows)]
        let invalid = {
            use std::os::windows::ffi::OsStringExt;
            let mut wide: Vec<u16> = "C:\\caf".encode_utf16().collect();
            wide.push(0xD800);
            wide.extend(".chemdraft".encode_utf16());
            PathBuf::from(std::ffi::OsString::from_wide(&wide))
        };
        // Linux: never hand the renderer a look-alike path that a save would write elsewhere.
        let error = open_document_path_text(&invalid, true).unwrap_err();
        assert!(error.contains("not valid UTF-8"), "{error}");
        assert!(error.contains("Rename the file"), "{error}");
        // Other hosts keep their earlier conversion.
        assert_eq!(
            open_document_path_text(&invalid, false),
            Ok(invalid.to_string_lossy().into_owned())
        );
        #[cfg(target_os = "linux")]
        assert!(open_document_payload_from_path(&invalid)
            .err()
            .is_some_and(|error| error.contains("not valid UTF-8")));
    }

    fn opened_document_test_payload() -> NativeOpenDocumentPayload {
        NativeOpenDocumentPayload {
            #[cfg(target_os = "macos")]
            receipt: None,
            path: "cold-open.chemdraft".into(),
            display_name: "cold-open.chemdraft".into(),
            contents: "<CDXML/>".into(),
            bytes: None,
        }
    }

    #[test]
    fn open_before_setup_only_stores_the_document_for_mount() {
        // Even if a config window already exists, delivery waits until setup is complete.
        for main_window_exists in [false, true] {
            let state = PendingOpenDocument::default();
            assert_eq!(
                state
                    .record(vec![opened_document_test_payload()], main_window_exists)
                    .expect("record document"),
                OpenDocumentDelivery::PendingOnly
            );
            state.setup_completed.store(true, Ordering::SeqCst);
            let payloads = state
                .drain()
                .expect("documents survive setup for the mount drain");
            assert_eq!(payloads.len(), 1);
            let payload = &payloads[0];
            assert_eq!(payload.path, "cold-open.chemdraft");
            assert_eq!(payload.contents, "<CDXML/>");
            assert!(state.drain().expect("empty drain").is_empty());
        }
    }

    #[test]
    fn open_after_setup_without_a_window_requests_creation_and_delivery() {
        let state = PendingOpenDocument::default();
        state.setup_completed.store(true, Ordering::SeqCst);
        // Closing every window on macOS must not reset setup readiness.
        assert_eq!(
            state
                .record(vec![opened_document_test_payload()], false)
                .expect("record document"),
            OpenDocumentDelivery::CreateWindowAndEmit
        );
        assert_eq!(
            state
                .drain()
                .expect("drain")
                .first()
                .expect("pending document for the new window")
                .contents,
            "<CDXML/>"
        );
    }

    #[test]
    fn open_after_setup_with_a_window_requests_delivery_without_creation() {
        let state = PendingOpenDocument::default();
        state.setup_completed.store(true, Ordering::SeqCst);
        assert_eq!(
            state
                .record(vec![opened_document_test_payload()], true)
                .expect("record document"),
            OpenDocumentDelivery::ShowWindowAndEmit
        );
        assert_eq!(state.drain().expect("drain").len(), 1);
    }

    #[test]
    fn pending_open_documents_append_before_setup_and_drain_in_order() {
        let state = PendingOpenDocument::default();
        for name in ["first.chemdraft", "second.chemdraft", "third.chemdraft"] {
            let mut payload = opened_document_test_payload();
            payload.path = name.into();
            assert_eq!(
                state.record(vec![payload], false).expect("record"),
                OpenDocumentDelivery::PendingOnly
            );
        }
        state.setup_completed.store(true, Ordering::SeqCst);
        let paths: Vec<_> = state
            .drain()
            .expect("drain")
            .into_iter()
            .map(|payload| payload.path)
            .collect();
        assert_eq!(
            paths,
            ["first.chemdraft", "second.chemdraft", "third.chemdraft"]
        );
        assert!(state.drain().expect("empty drain").is_empty());
        state
            .record(vec![opened_document_test_payload()], true)
            .expect("later record");
        let later = state.drain().expect("later drain");
        assert_eq!(later.len(), 1);
        assert_eq!(later[0].path, "cold-open.chemdraft");
    }

    #[test]
    fn opened_document_urls_deliver_every_file_and_report_a_bad_middle_file() {
        let dir = std::env::temp_dir().join(format!("chemdraft-open-urls-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("temp dir");
        for name in ["first.chemdraft", "third.cdxml"] {
            fs::write(dir.join(name), name).expect("fixture");
        }
        let urls = vec![
            tauri::Url::from_file_path(dir.join("first.chemdraft")).expect("first URL"),
            tauri::Url::parse("https://example.com/ignored.chemdraft").expect("non-file URL"),
            tauri::Url::from_file_path(dir.join("missing.chemdraft")).expect("bad URL"),
            tauri::Url::from_file_path(dir.join("third.cdxml")).expect("third URL"),
        ];
        let mut delivered = Vec::new();
        let error =
            deliver_opened_documents(opened_document_payloads_from_urls(urls), |payloads| {
                assert_eq!(
                    payloads.len(),
                    2,
                    "one delivery contains the entire OS batch"
                );
                delivered.extend(payloads);
                Ok(())
            })
            .expect_err("report unreadable middle file");
        assert!(error.contains("Could not open missing.chemdraft:"));
        assert!(!error.contains(dir.to_string_lossy().as_ref()));
        assert!(error.contains("missing.chemdraft"));
        assert_eq!(delivered.len(), 2);
        assert_eq!(delivered[0].display_name, "first.chemdraft");
        assert_eq!(delivered[0].contents, "first.chemdraft");
        assert_eq!(delivered[1].display_name, "third.cdxml");
        assert_eq!(delivered[1].contents, "third.cdxml");
        fs::remove_dir_all(dir).expect("cleanup");
    }

    #[test]
    fn single_instance_opened_document_args_keep_all_openable_paths_in_argument_order() {
        let dir =
            std::env::temp_dir().join(format!("chemdraft-open-many-args-{}", std::process::id()));
        fs::create_dir_all(dir.join("nested")).expect("temp dir");
        let second = Path::new("nested").join("second.CDXML");
        for path in [
            Path::new("first.chemdraft"),
            &second,
            Path::new("third.cdx"),
            Path::new("notes.txt"),
            Path::new("-flag.chemdraft"),
        ] {
            fs::write(dir.join(path), "<CDXML/>").expect("fixture");
        }
        let third = dir.join("third.cdx");
        let paths = openable_document_paths_from_args(
            vec![
                "--chemdraft-agent-bridge".into(),
                "first.chemdraft".into(),
                "notes.txt".into(),
                "-flag.chemdraft".into(),
                "missing.chemdraft".into(),
                "nested".into(),
                second.to_string_lossy().into_owned(),
                third.to_string_lossy().into_owned(),
            ],
            &dir,
        );
        assert_eq!(
            paths,
            [dir.join("first.chemdraft"), dir.join(second), third]
        );
        fs::remove_dir_all(dir).expect("cleanup");
    }

    #[test]
    fn a_minimized_palette_or_document_frame_is_never_persisted_where_windows_parks_it() {
        assert!(!toolset_frame_state_is_transient(false, false));
        assert!(toolset_frame_state_is_transient(true, false));
        assert!(toolset_frame_state_is_transient(true, true));
        // Windows minimizes owned palettes with the document and parks them off-screen; macOS
        // leaves them visible and draggable, so a move then is a real user move.
        assert_eq!(toolset_frame_state_is_transient(false, true), cfg!(windows));
    }

    #[test]
    fn palette_content_fit_uses_webview_physical_size() {
        let origin = (160, 104);
        let area = ScreenRect::new(0.0, 24.0, 3000.0, 1440.0);
        let css = (1306.0, 60.0);
        for (scale, page_ratio, width, height) in [
            (1.0, 1.0, 1306, 60),
            (1.0, 1.25, 1633, 75),
            (1.0, 1.5, 1959, 90),
            (1.25, 1.5625, 2041, 94),
            (1.25, 1.875, 2449, 113),
            (2.0, 2.0, 2612, 120),
        ] {
            let measured = tauri::PhysicalSize::new(width, height);
            let fit = toolset_content_placement(
                origin,
                css,
                scale,
                area,
                Some(measured),
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(fit.size, (width, height), "page ratio {page_ratio}");
            assert_eq!(fit.position, origin);
            assert_eq!(fit.scale, scale);
        }

        let scale = 1.25;
        let work_area = ScreenRect::new(0.0, 24.0, 3000.0, 1000.0 / scale);
        let fit = toolset_content_placement(
            origin,
            (1306.0, 921.0),
            scale,
            work_area,
            Some(tauri::PhysicalSize::new(2041, 1440)),
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(fit.size, (2041, 1000));
        assert_eq!(fit.position, origin);
        assert_eq!(fit.scale, scale);

        let legacy = toolset_content_placement(
            origin,
            css,
            2.0,
            area,
            None,
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(legacy.size, (2612, 120));
        assert_eq!(legacy.position, origin);
        assert_eq!(legacy.scale, 2.0);
    }

    #[test]
    fn linux_content_fit_takes_the_page_size_only_where_gtk_scale_disagrees_with_the_page() {
        // KDE XWayland, 1680 x 1050 physical: GTK's scale is 1 at 100%, 125% and 150%, 2 at 200%.
        // Main measures 1306 x 60 CSS px; the work area is 1680 x 981 physical.
        let css = (1306.0, 60.0);
        let page = |width, height| Some(tauri::PhysicalSize::new(width, height));
        for (gtk_scale, page_ratio, width, height, taken) in [
            (1.0, 1.0, 1306, 60, false),
            (1.0, 1.25, 1633, 75, true),
            (1.0, 1.5, 1959, 90, true),
            (2.0, 2.0, 2612, 120, false),
        ] {
            let area = ScreenRect::new(0.0, 0.0, 1680.0 / gtk_scale, 981.0 / gtk_scale);
            let used = content_fit_physical_size(
                ContentFitPlatform::Linux,
                page(width, height),
                css,
                gtk_scale,
                area,
            );
            assert_eq!(
                used,
                page(width, height).filter(|_| taken),
                "page ratio {page_ratio}"
            );
            // The fit then gives the window the size the content is really drawn at, which before
            // this rule was CSS x GTK scale: 1306 x 60 at every scale GTK reports as 1.
            let fit = toolset_content_placement(
                (100, 100),
                css,
                gtk_scale,
                area,
                used,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(fit.size, (width, height), "page ratio {page_ratio}");
            // A second fit from the window it produced asks for the same frame: no resize loop.
            let again = content_fit_physical_size(
                ContentFitPlatform::Linux,
                page(fit.size.0, fit.size.1),
                css,
                gtk_scale,
                area,
            );
            let refit = toolset_content_placement(
                fit.position,
                css,
                gtk_scale,
                area,
                again,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(refit.size, fit.size, "page ratio {page_ratio}");
            assert_eq!(refit.position, fit.position, "page ratio {page_ratio}");
        }
        // One pixel of rounding either way is not a disagreement.
        let area = ScreenRect::new(0.0, 0.0, 1680.0, 981.0);
        for (width, height) in [(1307, 60), (1306, 61), (1305, 59)] {
            assert_eq!(
                content_fit_physical_size(
                    ContentFitPlatform::Linux,
                    page(width, height),
                    css,
                    1.0,
                    area
                ),
                None
            );
        }
        // No page size: the CSS path, as before.
        assert_eq!(
            content_fit_physical_size(ContentFitPlatform::Linux, None, css, 1.0, area),
            None
        );
    }

    #[test]
    fn content_fit_physical_size_is_unchanged_on_macos_and_windows() {
        let css = (1306.0, 60.0);
        let area = ScreenRect::new(0.0, 0.0, 1680.0, 981.0);
        for requested in [None, Some(tauri::PhysicalSize::new(1959, 90))] {
            assert_eq!(
                content_fit_physical_size(ContentFitPlatform::Windows, requested, css, 1.0, area),
                requested
            );
            assert_eq!(
                content_fit_physical_size(ContentFitPlatform::MacOs, requested, css, 1.0, area),
                None
            );
        }
    }

    #[test]
    fn palette_content_fit_recovers_the_grip_rail_and_keeps_a_reachable_dragged_origin() {
        let area = ScreenRect::new(0.0, 24.0, 950.0, 636.0);
        for scale in [1.0, 1.5, 2.0] {
            let physical = |(x, y): (f64, f64)| ((x * scale) as i32, (y * scale) as i32);
            // In each case the body may be visible but the grip rail (close control on top) is
            // not on the work area.
            for origin in [
                (286.0, -100.0),
                (286.0, 0.0),
                (-100.0, 110.0),
                (940.0, 110.0),
                (310.0, 640.0),
            ] {
                let fit = toolset_content_placement(
                    physical(origin),
                    (940.0, 200.0),
                    scale,
                    area,
                    None,
                    panel_window_frame::VisibleFrameEdges::NONE,
                );
                assert_ne!(fit.position, physical(origin));
                assert!(area.contains_grip_rail(
                    f64::from(fit.position.0) / scale,
                    f64::from(fit.position.1) / scale,
                ));
            }
            // A palette whose right part runs off the screen keeps its place while the rail is on
            // it (904: only 46 of 940 points are on screen, all of them the rail and beyond).
            for origin in [
                (310.0, 110.0),
                (902.0, 638.0),
                (904.0, 110.0),
                (936.0, 110.0),
            ] {
                let dragged = physical(origin);
                let fit = toolset_content_placement(
                    dragged,
                    (940.0, 660.0),
                    scale,
                    area,
                    None,
                    panel_window_frame::VisibleFrameEdges::NONE,
                );
                assert_eq!(fit.position, dragged);
                assert_eq!(fit.size, ((940.0 * scale) as u32, (636.0 * scale) as u32));
            }
        }
    }

    #[test]
    fn restored_inspector_keeps_its_display_when_the_dock_overlaps_its_saved_title() {
        let primary = ScreenRect::new(0.0, 0.0, 1200.0, 900.0);
        let secondary = ScreenRect::new(1200.0, 0.0, 800.0, 660.0);
        let secondary_work_area = ScreenRect::new(1200.0, 24.0, 800.0, 600.0);
        let origin = ToolsetWindowPosition {
            x: 1400.0,
            y: 615.0,
        };
        let area = toolset_work_area_for_origin(
            origin,
            500.0,
            WidePaletteReach::RailOnly,
            &[(primary, primary), (secondary, secondary_work_area)],
        )
        .unwrap();
        assert_eq!(area, secondary_work_area);
        let (position, width, height) = inspector_frame_in_work_area(origin, (500.0, 900.0), area);
        assert_eq!(
            (position.x, position.y, width, height),
            (1400.0, 24.0, 500.0, 600.0)
        );
    }

    #[test]
    fn a_palette_grown_by_a_zoom_learned_while_built_is_clamped_into_the_work_area() {
        // A first launch at KDE 150% under XWayland (GTK scale 1): a 1680 x 1050 display with a
        // 40 px panel. Drawn Structure Settings is built before Main's first content fit.
        let label = "toolset-core-drawnStructureSettings";
        let area = ScreenRect::new(0.0, 0.0, 1680.0, 1010.0);
        let requested = ToolsetWindowPosition {
            x: 1100.0,
            y: 154.0,
        };
        let mut zoom = resizable_toolset_zoom::ResizableToolsetZoom::default();
        let build = zoom.begin_build(label, None, (520.0, 640.0));
        let clamp = |size: (f64, f64)| {
            toolset_frame_in_work_area(
                requested,
                size,
                true,
                area,
                panel_window_frame::LogicalFrameEdges::NONE,
                WidePaletteReach::RailOnly,
            )
        };
        // At zoom 1 it fits where it was asked for: the build clamp leaves it there.
        let (built_at, width, height) = clamp(build.logical);
        assert_eq!(
            (built_at.x, built_at.y, width, height),
            (1100.0, 154.0, 520.0, 640.0)
        );
        // Main's fit learns 1.5 while it is built; once it exists it grows to 780 x 960, which at
        // its built position would overhang the work area's right and bottom edges.
        assert_eq!(zoom.learn(1.5), Some(Vec::new()));
        let factor = zoom.finish_build(label).unwrap();
        let grown = (build.logical.0 * factor, build.logical.1 * factor);
        assert_eq!(grown, (780.0, 960.0));
        assert!(built_at.x + grown.0 > area.x + area.width);
        assert!(built_at.y + grown.1 > area.y + area.height);
        // finish_build clamps the grown frame from the same request (clamp_creation_toolset_frame):
        // it lies inside the work area, as the page-zoom learn path's recovery keeps a built one.
        let (position, width, height) = clamp(grown);
        assert!(position.x >= area.x && position.y >= area.y, "{position:?}");
        assert!(
            position.x + width <= area.x + area.width + 0.5,
            "{position:?} {width}"
        );
        assert!(
            position.y + height <= area.y + area.height + 0.5,
            "{position:?} {height}"
        );
        // A saved frame squeezed by that second placement is a creation fit (B9); one that needs no
        // squeezing any more drops the fit recorded for its smaller frame. A first-ever placement
        // (no saved position) is never a fit.
        assert_eq!(
            creation_fit_change(true, true, true),
            CreationFitChange::Record
        );
        assert_eq!(
            creation_fit_change(true, false, true),
            CreationFitChange::Forget
        );
        assert_eq!(
            creation_fit_change(true, false, false),
            CreationFitChange::Keep
        );
        assert_eq!(
            creation_fit_change(true, true, false),
            CreationFitChange::Record
        );
        for (adjusted, refit) in [(true, true), (false, true), (true, false), (false, false)] {
            assert_eq!(
                creation_fit_change(false, adjusted, refit),
                CreationFitChange::Keep
            );
        }
    }

    #[test]
    fn restored_inspector_frame_fits_a_smaller_monitor_work_area() {
        let area = ScreenRect::new(1200.0, 24.0, 800.0, 600.0);
        let (position, width, height) = inspector_frame_in_work_area(
            ToolsetWindowPosition {
                x: 1400.0,
                y: 140.0,
            },
            (900.0, 900.0),
            area,
        );
        assert_eq!(
            (position.x, position.y, width, height),
            (1200.0, 24.0, 800.0, 600.0)
        );

        let (position, width, height) = inspector_frame_in_work_area(
            ToolsetWindowPosition {
                x: 1400.0,
                y: 400.0,
            },
            (500.0, 300.0),
            area,
        );
        assert_eq!(
            (position.x, position.y, width, height),
            (1400.0, 324.0, 500.0, 300.0)
        );

        let monitors = [
            ToolsetMonitor {
                identity: panel_window_frame::MonitorIdentity {
                    name: None,
                    position: (0, 0),
                    size: (1920, 1080),
                },
                scale: 1.0,
                work_area: ScreenRect::new(0.0, 0.0, 1920.0, 1080.0),
            },
            ToolsetMonitor {
                identity: panel_window_frame::MonitorIdentity {
                    name: None,
                    position: (1920, 0),
                    size: (2560, 1500),
                },
                scale: 2.0,
                work_area: ScreenRect::new(0.0, 0.0, 1280.0, 720.0),
            },
        ];
        let expected = panel_window_frame::Placement {
            position: (2400, 0),
            size: (1000, 1440),
            scale: 2.0,
        };
        for origin in [
            ToolsetFrameOrigin::Physical((2400, 200), 2.0),
            // A window moving to the secondary can still report its previous backing scale.
            ToolsetFrameOrigin::Physical((2400, 200), 1.0),
            ToolsetFrameOrigin::Logical(
                ToolsetWindowPosition {
                    x: 1200.0,
                    y: 100.0,
                },
                Some(2.0),
            ),
        ] {
            assert_eq!(
                clamp_toolset_frame_in_physical_space(
                    origin,
                    (500.0, 900.0),
                    true,
                    &monitors,
                    &monitors[0]
                ),
                expected
            );
        }
        let centered = clamp_toolset_frame_in_physical_space(
            ToolsetFrameOrigin::Physical((1880, -20), 1.0),
            (500.0, 900.0),
            true,
            &monitors,
            &monitors[0],
        );
        assert_eq!(centered.position, (1920, 0));
        assert_eq!(centered.size, expected.size);
    }

    #[test]
    fn a_squeezed_inspector_title_lands_below_the_main_toolbar_and_a_user_frame_is_kept() {
        // B9: 1024x768 with a 44 px panel, Main 1024x85 at 0,135.
        let monitor = ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (1024, 768),
            },
            scale: 1.0,
            work_area: ScreenRect::new(0.0, 0.0, 1024.0, 724.0),
        };
        let monitors = [monitor];
        let main = Some(ScreenRect::new(0.0, 135.0, 1024.0, 85.0));
        let clamp = |origin: (i32, i32), size: (f64, f64), toolbar: Option<ScreenRect>| {
            let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
                ToolsetFrameOrigin::Physical(origin, 1.0),
                size,
                true,
                &monitors,
                &monitors[0],
                toolbar,
                None,
                panel_window_frame::RefitPalette::Other(
                    panel_window_frame::VisibleFrameEdges::NONE,
                ),
            );
            (placement, adjusted)
        };

        // The 1680 frame squeezed onto 1024: its clamped title (y 124) would sit inside Main, so
        // it goes below Main and gives up height to stay inside the work area.
        let (placement, adjusted) = clamp((900, 160), (520.0, 600.0), main);
        assert!(adjusted);
        assert_eq!(
            (placement.position, placement.size),
            ((504, 220), (520, 504))
        );
        // Without a Main toolbar the clamp is unchanged.
        let (placement, adjusted) = clamp((900, 160), (520.0, 600.0), None);
        assert!(adjusted);
        assert_eq!(
            (placement.position, placement.size),
            ((504, 124), (520, 600))
        );
        // A frame that fits is the user's and is never moved, wherever it sits.
        let (placement, adjusted) = clamp((100, 150), (300.0, 300.0), main);
        assert!(!adjusted);
        assert_eq!(
            (placement.position, placement.size),
            ((100, 150), (300, 300))
        );
    }

    #[test]
    fn palette_map_pin_rail_at_1300_counts_as_reachable_in_the_physical_150_percent_work_area() {
        // KWin/XWayland at 150%: _NET_WORKAREA 0,0,1120,654 in logical pixels on a 1680 x 1050
        // screen whose windows are placed in physical ones.
        let rect = |(x, y, width, height): (i64, i64, i64, i64)| tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(x as i32, y as i32),
            size: tauri::PhysicalSize::new(width as u32, height as u32),
        };
        let logical = rect((0, 0, 1120, 654));
        let physical = rect(monitor_query::primary_x11_work_area(
            (0, 0, 1680, 1050),
            (1680, 1050),
            (1120, 700),
            (0, 0, 1120, 654),
        ));
        // Tauri's area pulled every palette whose rail ended past 1120 back as unreachable.
        assert!(!toolset_grip_rail_in_physical_work_area(
            (1300, 300),
            1.0,
            &logical
        ));
        assert!(toolset_grip_rail_in_physical_work_area(
            (1300, 300),
            1.0,
            &physical
        ));
        // The rail must still lie wholly on the screen: 1666 + 14 = 1680.
        assert!(toolset_grip_rail_in_physical_work_area(
            (1666, 300),
            1.0,
            &physical
        ));
        assert!(!toolset_grip_rail_in_physical_work_area(
            (1667, 300),
            1.0,
            &physical
        ));
    }

    #[test]
    fn a_palette_creation_pin_records_the_frame_it_is_built_with() {
        // Art at 150% under KWin/XWayland (GDK scale 1): built 638 x 58 before its content fit.
        assert_eq!(creation_pin_frame((638.0, 58.0), 1.0), (638, 58));
        // GDK scale 2: tao reports physical pixels.
        assert_eq!(creation_pin_frame((638.0, 58.0), 2.0), (1276, 116));
    }

    #[test]
    fn palette_grip_rail_does_not_overlap_a_high_dpi_monitor_across_a_physical_gap() {
        // The 200% display starts at x = 1920. A 100% palette's 14 px rail must lie wholly on it.
        let high_dpi_work_area = tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(1920, 0),
            size: tauri::PhysicalSize::new(3840, 2080),
        };
        // 200 px before the edge: most of a wide palette may be on the display, never the rail.
        assert!(!toolset_grip_rail_in_physical_work_area(
            (1720, 100),
            1.0,
            &high_dpi_work_area,
        ));
        assert!(!toolset_grip_rail_in_physical_work_area(
            (1919, 100),
            1.0,
            &high_dpi_work_area,
        ));
        assert!(toolset_grip_rail_in_physical_work_area(
            (1920, 100),
            1.0,
            &high_dpi_work_area,
        ));
        // At 200% the rail's reach (close control and first grip dots, 22 points) needs 44
        // physical pixels above the bottom edge, and its 14 points need 28 before the right edge.
        assert!(!toolset_grip_rail_in_physical_work_area(
            (1920, 2040),
            2.0,
            &high_dpi_work_area,
        ));
        assert!(toolset_grip_rail_in_physical_work_area(
            (1920, 2036),
            2.0,
            &high_dpi_work_area,
        ));
        assert!(toolset_grip_rail_in_physical_work_area(
            (5732, 100),
            2.0,
            &high_dpi_work_area,
        ));
        assert!(!toolset_grip_rail_in_physical_work_area(
            (5733, 100),
            2.0,
            &high_dpi_work_area,
        ));
    }

    #[test]
    fn a_palette_saved_with_its_grip_rail_off_the_left_edge_moves_on_screen() {
        let bounds = ScreenRect::new(0.0, 0.0, 1440.0, 900.0);
        let area = ScreenRect::new(0.0, 24.0, 1440.0, 876.0);
        let saved = ToolsetWindowPosition {
            x: -100.0,
            y: 200.0,
        };
        // 200 of the 300 points are on screen, which a title row would have accepted (analysis
        // panels still use that rule), but the rail and its close control (x -100..-86) are not.
        assert!(area.contains_title_strip(saved.x, saved.y, 300.0, TOOLSET_TITLE_HEIGHT));
        assert!(!area.contains_grip_rail(saved.x, saved.y));
        // No work area can explain the origin, so the caller falls back to the primary.
        for reach in [WidePaletteReach::RailOnly, WidePaletteReach::VisibleWidth] {
            assert_eq!(
                toolset_work_area_for_origin(saved, 300.0, reach, &[(bounds, area)]),
                None
            );
        }
        let (position, width, height) = toolset_frame_in_work_area(
            saved,
            (300.0, 60.0),
            false,
            area,
            panel_window_frame::LogicalFrameEdges::NONE,
            WidePaletteReach::RailOnly,
        );
        assert_eq!(
            (position.x, position.y, width, height),
            (0.0, 200.0, 300.0, 60.0)
        );
        assert!(area.contains_grip_rail(position.x, position.y));
        // The content fit moves it too, at every scale.
        for scale in [1.0, 1.5, 2.0] {
            let origin = ((saved.x * scale) as i32, (saved.y * scale) as i32);
            let fit = toolset_content_placement(
                origin,
                (300.0, 60.0),
                scale,
                area,
                None,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(fit.position, (0, (200.0 * scale) as i32));
        }
        // And so does the Windows clamp in virtual-desktop pixels.
        let monitor = ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (1440, 900),
            },
            scale: 1.0,
            work_area: area,
        };
        let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
            ToolsetFrameOrigin::Physical((-100, 200), 1.0),
            (300.0, 60.0),
            false,
            std::slice::from_ref(&monitor),
            &monitor,
            None,
            None,
            panel_window_frame::RefitPalette::Other(panel_window_frame::VisibleFrameEdges::NONE),
        );
        assert!(adjusted);
        assert_eq!(placement.position, (0, 200));
    }

    #[test]
    fn only_a_windows_content_fit_reads_a_queued_drag() {
        let queued = toolset_fit::QueuedPosition {
            x: 640.0,
            y: 480.0,
            scale: Some(2.0),
        };
        assert_eq!(
            content_fit_queued_position(Some(queued), true),
            Some(queued)
        );
        // macOS and Linux content fits read the file as before.
        assert_eq!(content_fit_queued_position(Some(queued), false), None);
        assert_eq!(content_fit_queued_position(None, true), None);
        let saved = PersistedToolsetState {
            x: Some(100.0),
            y: Some(200.0),
            position_scale: None,
            width: None,
            height: None,
            size_unit: None,
        };
        let state = saved_state_with_queued_position(
            Some(saved),
            content_fit_queued_position(Some(queued), false),
        )
        .unwrap();
        assert_eq!((state.x, state.y), (Some(100.0), Some(200.0)));
    }

    #[test]
    fn a_queued_drag_replaces_the_saved_position_a_fit_returns_to() {
        let saved = PersistedToolsetState {
            x: Some(100.0),
            y: Some(200.0),
            position_scale: Some(1.5),
            width: Some(400.0),
            height: Some(300.0),
            size_unit: None,
        };
        let queued = toolset_fit::QueuedPosition {
            x: 640.0,
            y: 480.0,
            scale: Some(2.0),
        };
        // A drag the writer has not saved yet wins over the file; the saved size stays.
        let state = saved_state_with_queued_position(Some(saved.clone()), Some(queued)).unwrap();
        assert_eq!(
            (
                state.x,
                state.y,
                state.position_scale,
                state.width,
                state.height
            ),
            (
                Some(640.0),
                Some(480.0),
                Some(2.0),
                Some(400.0),
                Some(300.0)
            )
        );
        // Nothing queued: the file as it is.
        let state = saved_state_with_queued_position(Some(saved), None).unwrap();
        assert_eq!(
            (state.x, state.y, state.position_scale),
            (Some(100.0), Some(200.0), Some(1.5))
        );
        // A first drag with no entry in the file yet.
        let state = saved_state_with_queued_position(None, Some(queued)).unwrap();
        assert_eq!(
            (state.x, state.y, state.position_scale, state.width),
            (Some(640.0), Some(480.0), Some(2.0), None)
        );
        assert!(saved_state_with_queued_position(None, None).is_none());
    }

    /// A content fit as resize_toolset_window runs it on a monitor at the origin, through its own
    /// memory read, placement and memory update (the command adds only the other monitors'
    /// grip-rail check): the placement, with the fit memory updated for it. `rescaled`: the fit
    /// follows a UI scale change.
    #[allow(clippy::too_many_arguments)]
    fn content_fit(
        memory: &mut toolset_fit::ToolsetFitMemory,
        label: &str,
        live: panel_window_frame::Placement,
        saved: Option<(i32, i32)>,
        grown: (u32, u32),
        rescaled: bool,
        area: ScreenRect,
        toolbar: Option<ScreenRect>,
    ) -> panel_window_frame::Placement {
        content_fit_with_edges(
            memory,
            label,
            panel_window_frame::VisibleFrameEdges::NONE,
            live,
            saved,
            grown,
            rescaled,
            area,
            toolbar,
        )
    }

    /// [`content_fit`] for a palette window whose visible frame has these `edges` against its
    /// outer origin and client width (Windows).
    #[allow(clippy::too_many_arguments)]
    fn content_fit_with_edges(
        memory: &mut toolset_fit::ToolsetFitMemory,
        label: &str,
        edges: panel_window_frame::VisibleFrameEdges,
        live: panel_window_frame::Placement,
        saved: Option<(i32, i32)>,
        grown: (u32, u32),
        rescaled: bool,
        area: ScreenRect,
        toolbar: Option<ScreenRect>,
    ) -> panel_window_frame::Placement {
        let read = ContentFitMemory::take(memory, label);
        let fit = plan_toolset_content_fit(
            live.position,
            saved.filter(|_| read.fitted),
            read,
            rescaled,
            live.size,
            (1.0, 1.0),
            live.scale,
            area,
            Some(tauri::PhysicalSize::new(grown.0, grown.1)),
            refit_palette(label, edges),
            // These model Windows fits: Windows' own setting (on since Nov 25).
            WidePaletteReach::for_platform(ContentFitPlatform::Windows),
            || toolbar,
        );
        remember_toolset_content_fit(memory, label, &fit, live.position, live.size);
        fit.placement
    }

    #[test]
    fn a_refit_main_toolbar_moves_left_inside_the_screen_without_saving_the_move() {
        // windows-main-refit-not-clamped-horizontally: a 3304 x 2414 screen at 200%, work area to
        // y 2318. Text 100% -> 125% grew Main from 2616 x 124 to 3269 x 154 at x 50, 15 px past
        // the right edge. Its bottom already ran 5 points past the work area before it grew, so the
        // keep-inside rule alone (judging the whole frame from before it grew) left it there.
        let area = ScreenRect::new(0.0, 0.0, 1652.0, 1159.0);
        let monitor = ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (3304, 2414),
            },
            scale: 2.0,
            work_area: area,
        };
        let monitors = std::slice::from_ref(&monitor);
        let at = |position: (i32, i32), size: (u32, u32)| panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        };
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((50, 2204), (2616, 124)),
            None,
            (3269, 154),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (35, 2204));
        assert_eq!(fit.size, (3269, 154));
        // ChemDraft's move (B9): its Moved event is not saved as the user's position.
        assert!(memory.is_fitted(&main));
        assert_eq!(
            memory.moved(&main, (35, 2204)),
            toolset_fit::FitEventDecision::Skip
        );
        // A later Windows recovery (dialog close, restore) keeps it there.
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            &main,
            at((35, 2204), (3269, 154)),
            None,
            false,
            monitors,
            &monitor,
            None,
            false,
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(placement.position, (35, 2204));
        assert!(!plan.apply);
        assert!(memory.is_fitted(&main));
        // Text back to 100%: it returns to where it was.
        let fit = content_fit(
            &mut memory,
            &main,
            at((35, 2204), (3269, 154)),
            None,
            (2616, 124),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (50, 2204));
        assert!(!memory.is_fitted(&main));

        // Any other toolbar keeps the keep-inside rule as it was.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            "toolset-core-text",
            at((50, 2204), (2616, 124)),
            None,
            (3269, 154),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (50, 2204));
        assert!(!memory.is_fitted("toolset-core-text"));

        // A fit that reads the grown size as the size before cannot tell that the growth pushed
        // Main out, so it stays where it is (owner ruling: only our growth moves it sideways).
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((50, 40), (3269, 154)),
            None,
            (3269, 154),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (50, 40));
        assert!(!memory.is_fitted(&main));

        // No overshoot: at x 36 it would end one pixel past the work area; it ends exactly inside.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((36, 2204), (2616, 124)),
            None,
            (3269, 154),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (35, 2204));

        // One pixel wider than the work area: never moved sideways.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((50, 2204), (2720, 124)),
            None,
            (3305, 154),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (50, 2204));
        assert!(!memory.is_fitted(&main));
    }

    /// windows-main-refit-not-clamped-horizontally: the 3304 x 2414 screen at 200% of the reported
    /// case (work area to y 2318), optionally with a second one to its right.
    fn main_refit_monitors(second: bool) -> Vec<ToolsetMonitor> {
        let monitor = |x: i32| ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (x, 0),
                size: (3304, 2414),
            },
            scale: 2.0,
            work_area: ScreenRect::new(0.0, 0.0, 1652.0, 1159.0),
        };
        let mut monitors = vec![monitor(0)];
        if second {
            monitors.push(monitor(3304));
        }
        monitors
    }

    /// The Windows palette frame of the hands-on at 8e5746cb (3304 x 2414 at 200%): an 11 px
    /// invisible resize border left of the visible frame, which is 4 px wider and 4 px taller than
    /// the client area (content-fit-rule ... visible_edges=VisibleFrameEdges { left: 11, right: 4 }).
    const WINDOWS_PALETTE_EDGES: panel_window_frame::VisibleFrameEdges =
        panel_window_frame::VisibleFrameEdges {
            left: 11,
            top: 0,
            right: 4,
            bottom: 4,
        };

    #[test]
    fn windows_toolbar_refits_end_inside_the_work_area_by_their_visible_frame() {
        // windows-toolbar-clamp-outer-vs-visible-frame: work area (0, 0)-(3304, 2318).
        let monitors = main_refit_monitors(false);
        let area = monitors[0].work_area;
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let edges = WINDOWS_PALETTE_EDGES;
        let at = |position: (i32, i32), size: (u32, u32)| panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        };
        // Main at visible (50, 2187)-(2666, 2311), Text 100% -> 125%: round 3 gave outer
        // (24, 2168), visible bottom 2322; it now ends at outer (24, 2164), visible bottom 2318.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit_with_edges(
            &mut memory,
            &main,
            edges,
            at((39, 2187), (2612, 120)),
            None,
            (3265, 150),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (24, 2164));
        assert_eq!(edges.rect(fit.position, fit.size), (35, 2164, 3304, 2318));
        // ChemDraft's move, never saved as the user's position (B9), and kept by a recovery.
        assert!(memory.is_fitted(&main));
        assert_eq!(
            memory.moved(&main, (24, 2164)),
            toolset_fit::FitEventDecision::Skip
        );
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            &main,
            at((24, 2164), (3265, 150)),
            None,
            false,
            &monitors,
            &monitors[0],
            None,
            false,
            edges,
        );
        assert_eq!(placement.position, (24, 2164));
        assert!(!plan.apply);
        // Text back to 100%: it returns to where it was.
        let fit = content_fit_with_edges(
            &mut memory,
            &main,
            edges,
            at((24, 2164), (3265, 150)),
            None,
            (2612, 120),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (39, 2187));
        assert!(!memory.is_fitted(&main));

        // The Text toolbar at outer (2100, 2060): judged by its outer origin it ended at outer
        // (2022, 2050), visible to (3319, 2322); by its visible frame at (2007, 2046), visible to
        // (3304, 2318), a move that is never saved.
        let text = "toolset-core-text";
        for (edges, expected) in [
            (panel_window_frame::VisibleFrameEdges::NONE, (2022, 2050)),
            (edges, (2007, 2046)),
        ] {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            let fit = content_fit_with_edges(
                &mut memory,
                text,
                edges,
                at((2100, 2060), (1069, 224)),
                None,
                (1282, 268),
                true,
                area,
                None,
            );
            assert_eq!(fit.position, expected, "{edges:?}");
            assert!(memory.is_fitted(text));
            assert_eq!(
                memory.moved(text, expected),
                toolset_fit::FitEventDecision::Skip
            );
        }
        assert_eq!(
            edges.rect((2007, 2046), (1282, 268)),
            (2018, 2046, 3304, 2318)
        );
        // Ruling kept: parked with its visible frame already past the right edge (outer 2230,
        // visible to 3314) before it grew, it stays where the user put it.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit_with_edges(
            &mut memory,
            text,
            edges,
            at((2230, 1828), (1069, 224)),
            None,
            (1282, 268),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (2230, 1828));
        assert!(!memory.is_fitted(text));
    }

    #[test]
    fn a_windows_recovery_keeps_a_work_area_wide_main_toolbar_pinned_at_its_visible_left_edge() {
        // Main with a visible frame exactly the work area's width (client 3300 + 4) at outer -11,
        // visible 0..3304. The outer-space grip-rail test read it as off screen and moved it to
        // outer 0, visible 11..3315, 11 px past the right edge.
        let monitors = main_refit_monitors(false);
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let live = panel_window_frame::Placement {
            position: (-11, 1828),
            size: (3300, 150),
            scale: 2.0,
        };
        let recover = |edges| {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            plan_windows_toolset_recovery(
                &mut memory,
                &main,
                live,
                None,
                false,
                &monitors,
                &monitors[0],
                None,
                false,
                edges,
            )
        };
        let (placement, plan) = recover(panel_window_frame::VisibleFrameEdges::NONE);
        assert_eq!(placement.position, (0, 1828));
        assert!(plan.apply);
        let (placement, plan) = recover(WINDOWS_PALETTE_EDGES);
        assert_eq!(placement.position, (-11, 1828));
        assert!(!plan.apply);
        // A palette the user parked with its grip rail on screen and its far end past the edge
        // still keeps its place.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            "toolset-core-text",
            panel_window_frame::Placement {
                position: (3000, 1828),
                size: (1282, 268),
                scale: 2.0,
            },
            None,
            false,
            &monitors,
            &monitors[0],
            None,
            false,
            WINDOWS_PALETTE_EDGES,
        );
        assert_eq!(placement.position, (3000, 1828));
        assert!(!plan.apply);
    }

    #[test]
    fn a_windows_recovery_picks_the_monitor_under_the_visible_frame() {
        // Two 3304 x 2414 displays at 200%, the second immediately LEFT of the first. Main with a
        // visible frame the work area's width at outer -11, visible 0..3304: all of it shows on the
        // right display, but its outer origin lies on the left one. Picked by the outer origin,
        // the left display took it and moved it onto itself.
        let monitor = |x: i32| ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (x, 0),
                size: (3304, 2414),
            },
            scale: 2.0,
            work_area: ScreenRect::new(0.0, 0.0, 1652.0, 1159.0),
        };
        let monitors = vec![monitor(-3304), monitor(0)];
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let live = panel_window_frame::Placement {
            position: (-11, 1828),
            size: (3300, 150),
            scale: 2.0,
        };
        for opening in [false, true] {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            let (placement, plan) = plan_windows_toolset_recovery(
                &mut memory,
                &main,
                live,
                None,
                false,
                &monitors,
                &monitors[1],
                None,
                opening,
                WINDOWS_PALETTE_EDGES,
            );
            assert_eq!(placement.position, (-11, 1828), "opening {opening}");
            assert!(!plan.apply, "opening {opening}");
            assert!(!memory.is_fitted(&main), "opening {opening}");
        }
        // A toolbar showing on the left display near its right edge stays there.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            "toolset-core-text",
            panel_window_frame::Placement {
                position: (-1300, 1828),
                size: (1282, 268),
                scale: 2.0,
            },
            None,
            false,
            &monitors,
            &monitors[1],
            None,
            false,
            WINDOWS_PALETTE_EDGES,
        );
        assert_eq!(placement.position, (-1300, 1828));
        assert!(!plan.apply);
    }

    #[test]
    fn a_windows_recovery_clears_main_by_the_palettes_visible_frame() {
        // Work area (0, 0)-(3304, 2318) at 200%, Main's frame at y 1900-2050. A toolbar with a
        // 600 x 268 client area (visible 604 x 272) recovered from off the right edge lands with
        // its grip rail under Main. Judged by the outer origin with the client size it went below
        // Main to outer y 2050 (client bottom 2318, visible bottom 2322); by its visible frame the
        // spot below runs past the work area, and the spot above Main holds it whole.
        let monitors = main_refit_monitors(false);
        let toolbar = ScreenRect::new(24.0, 1900.0, 3280.0, 150.0);
        let text = "toolset-core-text";
        let live = panel_window_frame::Placement {
            position: (3400, 1960),
            size: (600, 268),
            scale: 2.0,
        };
        let recover = |edges, opening| {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            plan_windows_toolset_recovery(
                &mut memory,
                text,
                live,
                None,
                false,
                &monitors,
                &monitors[0],
                Some(toolbar),
                opening,
                edges,
            )
        };
        for opening in [false, true] {
            let (placement, plan) = recover(panel_window_frame::VisibleFrameEdges::NONE, opening);
            assert_eq!(placement.position, (2704, 2050), "opening {opening}");
            assert!(plan.apply);
            let (placement, plan) = recover(WINDOWS_PALETTE_EDGES, opening);
            assert_eq!(placement.position, (2689, 1628), "opening {opening}");
            assert!(plan.apply);
            // Its visible frame ends at Main's top and at the work area's right edge.
            assert_eq!(
                WINDOWS_PALETTE_EDGES.rect(placement.position, placement.size),
                (2700, 1628, 3304, 1900)
            );
        }
        // A palette whose visible frame fits below Main still goes there.
        let short = panel_window_frame::Placement {
            size: (600, 264),
            ..live
        };
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let (placement, _) = plan_windows_toolset_recovery(
            &mut memory,
            text,
            short,
            None,
            false,
            &monitors,
            &monitors[0],
            Some(toolbar),
            false,
            WINDOWS_PALETTE_EDGES,
        );
        assert_eq!(placement.position, (2689, 2050));
        assert_eq!(
            WINDOWS_PALETTE_EDGES.rect(placement.position, placement.size),
            (2700, 2050, 3304, 2318)
        );
    }

    #[test]
    fn a_windows_main_refit_is_judged_by_its_visible_frame_and_recovery_keeps_the_move() {
        // Windows hands-on of 12-13 (PR #696 at c622dc29, the same screen): Main at visible x 50 is
        // outer x 39 (an 11 px invisible resize border), and its visible frame is 4 px wider than
        // its client area. Text 100% -> 125%: client 2612 x 120 -> 3265 x 150, visible 2616 x 124
        // -> 3269 x 154, which ran from 50 to 3319 on the 3304 px work area.
        let monitors = main_refit_monitors(false);
        let area = monitors[0].work_area;
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let edges = panel_window_frame::VisibleFrameEdges {
            left: 11,
            top: 0,
            right: 4,
            bottom: 4,
        };
        let none = panel_window_frame::VisibleFrameEdges::NONE;
        let at = |position: (i32, i32), size: (u32, u32)| panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        };
        let (before, grown) = ((2612, 120), (3265, 150));
        // Round 2 judged the outer origin with the client width: 39 + 3265 = 3304 fit, so nothing
        // moved and nothing was logged.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit_with_edges(
            &mut memory,
            &main,
            none,
            at((39, 1828), before),
            None,
            grown,
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (39, 1828));
        // By its visible frame it moves to end exactly inside: outer 24, visible 35..3304.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit_with_edges(
            &mut memory,
            &main,
            edges,
            at((39, 1828), before),
            None,
            grown,
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (24, 1828));
        assert_eq!(fit.size, grown);
        assert_eq!(edges.span(fit.position.0, fit.size.0), (35, 3304));
        // ChemDraft's move (B9), never saved as the user's position.
        assert!(memory.is_fitted(&main));
        assert_eq!(
            memory.moved(&main, (24, 1828)),
            toolset_fit::FitEventDecision::Skip
        );
        // A later recovery (dialog close, restore) judges by the same visible frame and keeps it.
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            &main,
            at((24, 1828), grown),
            None,
            false,
            &monitors,
            &monitors[0],
            None,
            false,
            edges,
        );
        assert_eq!(placement.position, (24, 1828));
        assert!(!plan.apply);
        assert!(memory.is_fitted(&main));
        // Text back to 100%: it returns to where the user had it.
        let fit = content_fit_with_edges(
            &mut memory,
            &main,
            edges,
            at((24, 1828), grown),
            None,
            before,
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (39, 1828));
        assert!(!memory.is_fitted(&main));

        // From its default spot (visible 187, outer 176): round 2 stopped at outer 39, visible
        // 50..3319, as seen; by its visible frame it ends at outer 24.
        for (edges, expected) in [(none, (39, 1828)), (edges, (24, 1828))] {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            let fit = content_fit_with_edges(
                &mut memory,
                &main,
                edges,
                at((176, 1828), before),
                None,
                grown,
                true,
                area,
                None,
            );
            assert_eq!(fit.position, expected, "{edges:?}");
        }

        // The Windows clamp under a remembered rescale judges the same way.
        let (placement, adjusted, kept_inside_from) =
            clamp_toolset_frame_in_physical_space_clear_of(
                ToolsetFrameOrigin::Physical((39, 1828), 2.0),
                (1632.5, 75.0),
                false,
                &monitors,
                &monitors[0],
                None,
                Some(panel_window_frame::InsideRule::Rescaled(before)),
                panel_window_frame::RefitPalette::Main(edges),
            );
        assert!(adjusted);
        assert_eq!(placement.position, (24, 1828));
        assert_eq!(kept_inside_from, Some((39, 1828)));

        // Ruling kept: a Main whose visible frame already ran past the edge before it grew stays
        // (outer 690: visible 701..3317 at 2612), though its outer origin plus client width
        // (3302) fit.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit_with_edges(
            &mut memory,
            &main,
            edges,
            at((690, 1828), before),
            None,
            grown,
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (690, 1828));
        assert!(!memory.is_fitted(&main));
    }

    #[test]
    fn a_refit_main_toolbar_keeps_the_work_area_clamps_vertical_correction() {
        // Round 1 started the sideways step from the frame before the clamp and kept its y: Main at
        // (50, 2300) ended at (35, 2300), mostly below the work area.
        let monitors = main_refit_monitors(false);
        let area = monitors[0].work_area;
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let at = |position: (i32, i32), size: (u32, u32)| panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        };
        // The content fit.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((50, 2300), (2616, 124)),
            None,
            (3269, 154),
            true,
            area,
            None,
        );
        assert_eq!(fit.position, (35, 2164));
        // The Windows clamp and recovery under a remembered rescale.
        let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
            ToolsetFrameOrigin::Physical((50, 2300), 2.0),
            (1634.5, 77.0),
            false,
            &monitors,
            &monitors[0],
            None,
            Some(panel_window_frame::InsideRule::Rescaled((2616, 124))),
            panel_window_frame::RefitPalette::Main(panel_window_frame::VisibleFrameEdges::NONE),
        );
        assert!(adjusted);
        assert_eq!(placement.position, (35, 2164));
        // Where the clamp leaves it in place, the sideways step still moves it.
        let (placement, adjusted, kept_inside_from) =
            clamp_toolset_frame_in_physical_space_clear_of(
                ToolsetFrameOrigin::Physical((50, 2204), 2.0),
                (1634.5, 77.0),
                false,
                &monitors,
                &monitors[0],
                None,
                Some(panel_window_frame::InsideRule::Rescaled((2616, 124))),
                panel_window_frame::RefitPalette::Main(panel_window_frame::VisibleFrameEdges::NONE),
            );
        assert!(adjusted);
        assert_eq!(placement.position, (35, 2204));
        assert_eq!(kept_inside_from, Some((50, 2204)));
    }

    #[test]
    fn a_refit_main_toolbar_the_user_parked_past_an_edge_stays_put() {
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let at = |position: (i32, i32), size: (u32, u32)| panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        };
        let rule = Some(panel_window_frame::InsideRule::Rescaled((2616, 124)));
        // Parked at x 900: its right part already ran past the edge before Text grew it.
        let monitors = main_refit_monitors(false);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((900, 40), (2616, 124)),
            None,
            (3269, 154),
            true,
            monitors[0].work_area,
            None,
        );
        assert_eq!(fit.position, (900, 40));
        assert!(!memory.is_fitted(&main));
        let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
            ToolsetFrameOrigin::Physical((900, 40), 2.0),
            (1634.5, 77.0),
            false,
            &monitors,
            &monitors[0],
            None,
            rule,
            panel_window_frame::RefitPalette::Main(panel_window_frame::VisibleFrameEdges::NONE),
        );
        assert!(!adjusted);
        assert_eq!(placement.position, (900, 40));
        // Straddling two monitors side by side: it stays across them.
        let monitors = main_refit_monitors(true);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((2000, 40), (2616, 124)),
            None,
            (3269, 154),
            true,
            monitors[0].work_area,
            None,
        );
        assert_eq!(fit.position, (2000, 40));
        assert!(!memory.is_fitted(&main));
        let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
            ToolsetFrameOrigin::Physical((2000, 40), 2.0),
            (1634.5, 77.0),
            false,
            &monitors,
            &monitors[0],
            None,
            rule,
            panel_window_frame::RefitPalette::Main(panel_window_frame::VisibleFrameEdges::NONE),
        );
        assert!(!adjusted);
        assert_eq!(placement.position, (2000, 40));
    }

    #[test]
    fn a_small_drag_after_a_main_refit_is_the_users_and_recovery_keeps_it() {
        // Sol (round 1): after the fit moved Main from 50 to 35, a drag to 37 fell inside the fit
        // event's two-pixel tolerance, so it was skipped, the remembered origin stayed 50, and a
        // dialog-close recovery put Main back at 35.
        let monitors = main_refit_monitors(false);
        let main = toolset_window_label(MAIN_TOOLSET_ID);
        let at = |position: (i32, i32), size: (u32, u32)| panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        };
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = content_fit(
            &mut memory,
            &main,
            at((50, 2204), (2616, 124)),
            None,
            (3269, 154),
            true,
            monitors[0].work_area,
            None,
        );
        assert_eq!(fit.position, (35, 2204));
        // The fit's own report, and a late one of the frame it replaced, are still not the user's.
        assert_eq!(
            memory.moved(&main, (35, 2204)),
            toolset_fit::FitEventDecision::Skip
        );
        assert_eq!(
            memory.moved(&main, (50, 2204)),
            toolset_fit::FitEventDecision::Skip
        );
        // The user's two-pixel drag is.
        assert_eq!(
            memory.moved(&main, (37, 2204)),
            toolset_fit::FitEventDecision::PersistFrame
        );
        assert!(!memory.is_fitted(&main));
        assert_eq!(memory.rescaled_from(&main), None);
        // A later recovery (dialog close) leaves Main where the user put it.
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            &main,
            at((37, 2204), (3269, 154)),
            None,
            false,
            &monitors,
            &monitors[0],
            None,
            false,
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(placement.position, (37, 2204));
        assert!(!plan.apply);
        assert!(!memory.is_fitted(&main));
        // Other palettes' fits keep their rounding allowance.
        assert_eq!(
            refit_tolerance(
                "toolset-core-text",
                Some(panel_window_frame::InsideRule::Rescaled((2616, 124))),
                2.0
            ),
            2
        );
        assert_eq!(refit_tolerance(&main, None, 2.0), 2);
        assert_eq!(
            refit_tolerance(&main, Some(panel_window_frame::InsideRule::Opening), 2.0),
            2
        );
    }

    #[test]
    fn a_rescale_move_survives_a_windows_dialog_close_or_reopen_and_returns_when_text_goes_back() {
        // A 4K display at 200% with a 48 px taskbar; the Text toolbar near the bottom grows from
        // 1069 x 224 to 1282 x 268 when Text goes from 125% to 150%.
        let area = ScreenRect::new(0.0, 0.0, 1920.0, 1032.0);
        let monitor = ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (3840, 2160),
            },
            scale: 2.0,
            work_area: area,
        };
        let monitors = std::slice::from_ref(&monitor);
        let at = |position: (i32, i32), size: (u32, u32)| panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        };
        let label = "toolset-core-text";
        let saved_state = PersistedToolsetState {
            x: Some(200.0),
            y: Some(900.0),
            position_scale: Some(2.0),
            ..Default::default()
        };
        // The Main toolbar just above the toolbar's title strip (logical y 880-899), so the move
        // up would put the strip under it, and nowhere near it.
        let main_over = ScreenRect::new(600.0, 1760.0, 2000.0, 38.0);
        let main_clear = ScreenRect::new(600.0, 0.0, 2000.0, 80.0);
        for (saved, toolbar, moved_to) in [
            (Some((400, 1800)), main_clear, (400, 2064 - 268)),
            // Never dragged: no saved position.
            (None, main_clear, (400, 2064 - 268)),
            // Above the Main toolbar, not under it.
            (Some((400, 1800)), main_over, (400, (880 - 134) * 2)),
        ] {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            let saved_state = saved.map(|_| &saved_state);
            let local_toolbar = ScreenRect::new(
                toolbar.x / 2.0,
                toolbar.y / 2.0,
                toolbar.width / 2.0,
                toolbar.height / 2.0,
            );
            let fit = content_fit(
                &mut memory,
                label,
                at((400, 1800), (1069, 224)),
                saved,
                (1282, 268),
                true,
                area,
                Some(local_toolbar),
            );
            assert_eq!(fit.position, moved_to);
            assert!(memory.is_fitted(label));

            // The toolbar is closed and reopened: the opening rule keeps the same move and the fit
            // memory, so the close that follows saves nothing.
            let mut reopened = memory.clone();
            let (placement, plan) = plan_windows_toolset_recovery(
                &mut reopened,
                label,
                at(moved_to, (1282, 268)),
                saved_state,
                false,
                monitors,
                &monitor,
                Some(toolbar),
                true,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(placement.position, moved_to);
            assert!(!plan.apply);
            assert!(reopened.is_fitted(label));
            assert_eq!(
                reopened
                    .rescaled_from(label)
                    .map(|rescaled| rescaled.position),
                Some((400, 1800))
            );

            // A native dialog closes: the recovery keeps the move and the fit memory too.
            let (placement, plan) = plan_windows_toolset_recovery(
                &mut memory,
                label,
                at(moved_to, (1282, 268)),
                saved_state,
                false,
                monitors,
                &monitor,
                Some(toolbar),
                false,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(placement.position, moved_to);
            assert!(!plan.apply);
            assert!(memory.is_fitted(label));
            assert_eq!(
                memory.rescaled_from(label),
                Some(toolset_fit::RescaledFrom {
                    rule: panel_window_frame::InsideRule::Rescaled((1069, 224)),
                    position: (400, 1800),
                })
            );

            // Text goes back to 125%: the next content fit returns it to where it was, and it is
            // no longer ChemDraft's frame.
            let mut back = memory.clone();
            let fit = content_fit(
                &mut back,
                label,
                at(moved_to, (1069, 224)),
                saved,
                (1069, 224),
                true,
                area,
                Some(local_toolbar),
            );
            assert_eq!(fit.position, (400, 1800));
            assert!(!back.is_fitted(label));
            // So does a recovery that runs first.
            let (placement, plan) = plan_windows_toolset_recovery(
                &mut memory,
                label,
                at(moved_to, (1069, 224)),
                saved_state,
                false,
                monitors,
                &monitor,
                Some(toolbar),
                false,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(placement.position, (400, 1800));
            assert!(plan.apply);
            assert!(!memory.is_fitted(label));
        }
    }

    /// A 4K display at 200% with a 48 px taskbar (logical work area 1920 x 1032), its placement
    /// helper, and the Text toolbar's label.
    fn opening_monitor() -> ToolsetMonitor {
        ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (3840, 2160),
            },
            scale: 2.0,
            work_area: ScreenRect::new(0.0, 0.0, 1920.0, 1032.0),
        }
    }

    fn at_200(position: (i32, i32), size: (u32, u32)) -> panel_window_frame::Placement {
        panel_window_frame::Placement {
            position,
            size,
            scale: 2.0,
        }
    }

    /// The Windows creation step of open_toolset_window: the clamp with the opening rule, then the
    /// fit memory for it (record_windows_creation_fit).
    fn windows_creation(
        memory: &mut toolset_fit::ToolsetFitMemory,
        label: &str,
        position: ToolsetWindowPosition,
        saved: bool,
        size: (f64, f64),
        toolbar: Option<ScreenRect>,
    ) -> panel_window_frame::Placement {
        let monitor = opening_monitor();
        let (placement, adjusted, kept_inside_from) =
            clamp_toolset_frame_in_physical_space_clear_of(
                ToolsetFrameOrigin::Logical(position, Some(2.0)),
                size,
                false,
                std::slice::from_ref(&monitor),
                &monitor,
                toolbar,
                Some(panel_window_frame::InsideRule::Opening),
                panel_window_frame::RefitPalette::Other(
                    panel_window_frame::VisibleFrameEdges::NONE,
                ),
            );
        remember_windows_creation_fit(memory, label, placement, adjusted, saved, kept_inside_from);
        placement
    }

    #[test]
    fn an_opening_toolbar_the_work_area_clamp_brings_inside_takes_the_whole_fit_with_its_grip_above_main(
    ) {
        // win-toolbar-fit-edge-cases (Sol, round 2): a 641 x 900 toolbar opening at (-30, 132) on a
        // 1920 x 1032 work area (scale 1), Main at y 125-200. The work-area clamp alone moves it to
        // (0, 132), fully inside, so the opening rule keeps that spot; its title strip is still
        // under Main. Below Main (y 200) it would run 68 points past the work area; y 103 holds it
        // whole with its 22-point grip rail ending at Main's top.
        let monitor = ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (1920, 1080),
            },
            scale: 1.0,
            work_area: ScreenRect::new(0.0, 0.0, 1920.0, 1032.0),
        };
        let main = ScreenRect::new(0.0, 125.0, 1920.0, 75.0);
        let clamp = |rule| {
            clamp_toolset_frame_in_physical_space_clear_of(
                ToolsetFrameOrigin::Physical((-30, 132), 1.0),
                (641.0, 900.0),
                false,
                std::slice::from_ref(&monitor),
                &monitor,
                Some(main),
                rule,
                panel_window_frame::RefitPalette::Other(
                    panel_window_frame::VisibleFrameEdges::NONE,
                ),
            )
        };
        let (placement, adjusted, kept_inside_from) =
            clamp(Some(panel_window_frame::InsideRule::Opening));
        assert_eq!(placement.position, (0, 103));
        assert_eq!(placement.size, (641, 900));
        assert!(adjusted);
        assert_eq!(kept_inside_from, None);
        // Without the opening rule (the recovery), the reachable-grip move below Main is unchanged.
        let (placement, adjusted, _) = clamp(None);
        assert_eq!(placement.position, (0, 200));
        assert!(adjusted);
    }

    #[test]
    fn a_windows_toolbar_restarted_at_a_larger_text_size_opens_fully_on_screen_without_saving_the_move(
    ) {
        // The user left the Text toolbar at 200,900 (logical) at Text 125%, where its 112-point
        // height ended at 1012, inside the 1032-point work area. After a restart at Text 150% it is
        // 134 points high and would end at 1034.
        let area = opening_monitor().work_area;
        let label = "toolset-core-text";
        let saved = ToolsetWindowPosition { x: 200.0, y: 900.0 };
        let moved_to = (400, 2064 - 268);

        // The registry's size fits at the saved spot, so the window is created there.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let created = windows_creation(&mut memory, label, saved, true, (427.0, 89.0), None);
        assert_eq!(created.position, (400, 1800));
        assert!(!memory.is_fitted(label));
        // Its first content fit gives it its real size and moves it up just enough.
        let fit = content_fit(
            &mut memory,
            label,
            at_200((400, 1800), (854, 178)),
            Some((400, 1800)),
            (1282, 268),
            false,
            area,
            None,
        );
        assert_eq!(fit.position, moved_to);
        // That move is ChemDraft's fit: its Moved events are not saved (B9), nor is a late report
        // of the user's spot, and a close saves nothing while the toolbar is fitted.
        assert!(memory.is_fitted(label));
        assert_eq!(
            memory.clone().moved(label, moved_to),
            toolset_fit::FitEventDecision::Skip
        );
        assert_eq!(
            memory.clone().moved(label, (400, 1800)),
            toolset_fit::FitEventDecision::Skip
        );
        // Only the first content fit is an opening: a later fit keeps the move because the memory
        // remembers it, not because of the mark.
        assert!(!memory.clone().take_opening(label));
        let again = content_fit(
            &mut memory,
            label,
            at_200(moved_to, (1282, 268)),
            Some((400, 1800)),
            (1282, 268),
            false,
            area,
            None,
        );
        assert_eq!(again.position, moved_to);
        assert!(memory.is_fitted(label));
        // A dialog-end recovery keeps it too.
        let monitor = opening_monitor();
        let saved_state = PersistedToolsetState {
            x: Some(200.0),
            y: Some(900.0),
            position_scale: Some(2.0),
            ..Default::default()
        };
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory.clone(),
            label,
            at_200(moved_to, (1282, 268)),
            Some(&saved_state),
            false,
            std::slice::from_ref(&monitor),
            &monitor,
            None,
            false,
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(placement.position, moved_to);
        assert!(!plan.apply);
        // Text goes back to 125%: it fits at the user's spot again and returns there, no longer
        // ChemDraft's frame.
        let back = content_fit(
            &mut memory,
            label,
            at_200(moved_to, (1282, 268)),
            Some((400, 1800)),
            (1069, 224),
            true,
            area,
            None,
        );
        assert_eq!(back.position, (400, 1800));
        assert!(!memory.is_fitted(label));

        // When the registry's size already runs past, the creation itself moves it, as a fit, and
        // the first content fit at the same size leaves it there.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let created = windows_creation(&mut memory, label, saved, true, (641.0, 134.0), None);
        assert_eq!(created.position, moved_to);
        assert!(memory.is_fitted(label));
        assert_eq!(
            memory.rescaled_from(label),
            Some(toolset_fit::RescaledFrom {
                rule: panel_window_frame::InsideRule::Opening,
                position: (400, 1800),
            })
        );
        assert_eq!(
            memory.clone().moved(label, moved_to),
            toolset_fit::FitEventDecision::Skip
        );
        let fit = content_fit(
            &mut memory,
            label,
            at_200(moved_to, (1282, 268)),
            Some((400, 1800)),
            (1282, 268),
            false,
            area,
            None,
        );
        assert_eq!(fit.position, moved_to);
        assert!(memory.is_fitted(label));

        // Never dragged: its default spot is not saved either, and it returns there.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let created = windows_creation(&mut memory, label, saved, false, (641.0, 134.0), None);
        assert_eq!(created.position, moved_to);
        assert!(memory.is_fitted(label));
        let back = content_fit(
            &mut memory,
            label,
            at_200(moved_to, (1282, 268)),
            None,
            (1069, 224),
            true,
            area,
            None,
        );
        assert_eq!(back.position, (400, 1800));
        assert!(!memory.is_fitted(label));

        // The move keeps the title strip out from under the Main toolbar (logical y 880-899):
        // above it, in the creation and in the content fit alike.
        let main = ScreenRect::new(600.0, 1760.0, 2000.0, 38.0);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let created = windows_creation(&mut memory, label, saved, true, (641.0, 134.0), Some(main));
        assert_eq!(created.position, (400, (880 - 134) * 2));
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        windows_creation(&mut memory, label, saved, true, (427.0, 89.0), Some(main));
        let fit = content_fit(
            &mut memory,
            label,
            at_200((400, 1800), (854, 178)),
            Some((400, 1800)),
            (1282, 268),
            false,
            area,
            Some(ScreenRect::new(300.0, 880.0, 1000.0, 19.0)),
        );
        assert_eq!(fit.position, (400, (880 - 134) * 2));

        // A toolbar that fits stays at the user's spot and is not ChemDraft's frame.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let high = ToolsetWindowPosition { x: 200.0, y: 400.0 };
        let created = windows_creation(&mut memory, label, high, true, (641.0, 134.0), None);
        assert_eq!(created.position, (400, 800));
        let fit = content_fit(
            &mut memory,
            label,
            at_200((400, 800), (1282, 268)),
            Some((400, 800)),
            (1282, 268),
            false,
            area,
            None,
        );
        assert_eq!(fit.position, (400, 800));
        assert!(!memory.is_fitted(label));
    }

    #[test]
    fn a_windows_toolbar_left_partly_off_screen_keeps_its_place_until_it_is_reopened() {
        // The user drags the Text toolbar so it runs 104 pixels past the bottom of the work area.
        let monitor = opening_monitor();
        let monitors = std::slice::from_ref(&monitor);
        let area = monitor.work_area;
        let label = "toolset-core-text";
        let partly_off = (400, 1900);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        // Content fits and dialog-end recoveries in this session leave it there.
        let fit = content_fit(
            &mut memory,
            label,
            at_200(partly_off, (1282, 268)),
            None,
            (1282, 268),
            false,
            area,
            None,
        );
        assert_eq!(fit.position, partly_off);
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            label,
            at_200(partly_off, (1282, 268)),
            None,
            false,
            monitors,
            &monitor,
            None,
            false,
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(placement.position, partly_off);
        assert!(!plan.apply);
        assert!(!memory.is_fitted(label));

        // Closed (its close saved 200,950) and reopened: it opens fully on screen, moved up just
        // enough, and the move is a fit, so it is not saved and the next close saves nothing.
        let (placement, plan) = plan_windows_toolset_recovery(
            &mut memory,
            label,
            at_200(partly_off, (1282, 268)),
            None,
            false,
            monitors,
            &monitor,
            None,
            true,
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(placement.position, (400, 2064 - 268));
        assert!(plan.apply);
        assert!(memory.is_fitted(label));
        assert_eq!(
            memory.clone().moved(label, placement.position),
            toolset_fit::FitEventDecision::Skip
        );
        assert_eq!(
            memory.rescaled_from(label),
            Some(toolset_fit::RescaledFrom {
                rule: panel_window_frame::InsideRule::Opening,
                position: partly_off,
            })
        );
        // A later content fit keeps it inside.
        let fit = content_fit(
            &mut memory,
            label,
            at_200(placement.position, (1282, 268)),
            Some(partly_off),
            (1282, 268),
            false,
            area,
            None,
        );
        assert_eq!(fit.position, (400, 2064 - 268));
        // The user's own drag makes the frame theirs again.
        assert_eq!(
            memory.moved(label, (400, 1950)),
            toolset_fit::FitEventDecision::PersistFrame
        );
        assert!(!memory.is_fitted(label));

        // An inspector is never moved by the opening rule: it is clamped by its own rule.
        let (_, _, kept_inside_from) = clamp_toolset_frame_in_physical_space_clear_of(
            ToolsetFrameOrigin::Physical(partly_off, 2.0),
            (641.0, 134.0),
            true,
            monitors,
            &monitor,
            None,
            Some(panel_window_frame::InsideRule::Opening),
            panel_window_frame::RefitPalette::Other(panel_window_frame::VisibleFrameEdges::NONE),
        );
        assert_eq!(kept_inside_from, None);
    }

    #[test]
    fn a_palette_whose_right_part_is_off_screen_keeps_its_place_while_its_rail_is_visible() {
        let bounds = ScreenRect::new(0.0, 0.0, 1440.0, 900.0);
        let area = ScreenRect::new(0.0, 24.0, 1440.0, 876.0);
        // Only the rail and 26 points of tools are on screen; the rest runs past the right edge.
        for x in [1400.0, 1426.0, 0.0] {
            let saved = ToolsetWindowPosition { x, y: 200.0 };
            assert!(area.contains_grip_rail(saved.x, saved.y));
            assert_eq!(
                toolset_work_area_for_origin(
                    saved,
                    300.0,
                    WidePaletteReach::RailOnly,
                    &[(bounds, area)]
                ),
                Some(area)
            );
            let (position, _, _) = toolset_frame_in_work_area(
                saved,
                (300.0, 60.0),
                false,
                area,
                panel_window_frame::LogicalFrameEdges::NONE,
                WidePaletteReach::RailOnly,
            );
            assert_eq!((position.x, position.y), (x, 200.0));
        }
        // One point further and the rail's right edge leaves the screen.
        assert!(!area.contains_grip_rail(1427.0, 200.0));
        let (position, _, _) = toolset_frame_in_work_area(
            ToolsetWindowPosition {
                x: 1427.0,
                y: 200.0,
            },
            (300.0, 60.0),
            false,
            area,
            panel_window_frame::LogicalFrameEdges::NONE,
            WidePaletteReach::RailOnly,
        );
        assert_eq!((position.x, position.y), (1140.0, 200.0));
        let monitor = ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (1440, 900),
            },
            scale: 1.0,
            work_area: area,
        };
        let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
            ToolsetFrameOrigin::Physical((1400, 200), 1.0),
            (300.0, 60.0),
            false,
            std::slice::from_ref(&monitor),
            &monitor,
            None,
            None,
            panel_window_frame::RefitPalette::Other(panel_window_frame::VisibleFrameEdges::NONE),
        );
        assert!(!adjusted);
        assert_eq!(placement.position, (1400, 200));
    }

    #[test]
    fn a_palette_grip_rail_is_judged_at_its_monitor_scale_across_mixed_displays() {
        // A 100% primary and a 200% secondary to its right (2560x1500 pixels, 1280x750 points
        // with a 720-point work area).
        let monitors = [
            ToolsetMonitor {
                identity: panel_window_frame::MonitorIdentity {
                    name: None,
                    position: (0, 0),
                    size: (1920, 1080),
                },
                scale: 1.0,
                work_area: ScreenRect::new(0.0, 0.0, 1920.0, 1080.0),
            },
            ToolsetMonitor {
                identity: panel_window_frame::MonitorIdentity {
                    name: None,
                    position: (1920, 0),
                    size: (2560, 1500),
                },
                scale: 2.0,
                work_area: ScreenRect::new(0.0, 0.0, 1280.0, 720.0),
            },
        ];
        let clamp = |origin: (i32, i32), scale: f64| {
            let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
                ToolsetFrameOrigin::Physical(origin, scale),
                (300.0, 60.0),
                false,
                &monitors,
                &monitors[0],
                None,
                None,
                panel_window_frame::RefitPalette::Other(
                    panel_window_frame::VisibleFrameEdges::NONE,
                ),
            );
            (placement, adjusted)
        };
        // On the 200% display the rail is 28 pixels: at 1240 points its rail (to 1254) is on
        // the 1280-point work area while most of the 300-point palette is past the edge.
        let (placement, adjusted) = clamp((1920 + 2480, 200), 2.0);
        assert!(!adjusted);
        assert_eq!(placement.position, (4400, 200));
        // At 1275 points the rail would end at 1289: moved back so the whole palette fits.
        let (placement, adjusted) = clamp((1920 + 2550, 200), 2.0);
        assert!(adjusted);
        assert_eq!(placement.position, (1920 + 2 * 980, 200));
        // A 100% palette straddling the seam has its rail on neither display.
        let physical_area = |monitor: &ToolsetMonitor| tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(
                monitor.identity.position.0 + (monitor.work_area.x * monitor.scale) as i32,
                monitor.identity.position.1 + (monitor.work_area.y * monitor.scale) as i32,
            ),
            size: tauri::PhysicalSize::new(
                (monitor.work_area.width * monitor.scale) as u32,
                (monitor.work_area.height * monitor.scale) as u32,
            ),
        };
        let areas = monitors.iter().map(physical_area).collect::<Vec<_>>();
        let reachable = |position: (i32, i32), scale: f64| {
            areas
                .iter()
                .any(|area| toolset_grip_rail_in_physical_work_area(position, scale, area))
        };
        assert!(!reachable((1910, 200), 1.0));
        assert!(reachable((1906, 200), 1.0));
        assert!(reachable((1920, 200), 1.0));
        // A 200% palette's rail needs 28 pixels on the 100% display, a 100% palette's only 14.
        assert!(!reachable((1900, 200), 2.0));
        assert!(reachable((1900, 200), 1.0));
    }

    /// The Linux VM at KDE 150% (GTK scale 1): a 1680 x 981 work area, in physical pixels and
    /// logical points alike, and the Main toolbar's real frame there.
    const WIDE_VM_AREA: ScreenRect = ScreenRect {
        x: 0.0,
        y: 0.0,
        width: 1680.0,
        height: 981.0,
    };
    const WIDE_MAIN: (u32, u32) = (1959, 90);
    const BOTH_REACHES: [WidePaletteReach; 2] =
        [WidePaletteReach::RailOnly, WidePaletteReach::VisibleWidth];

    /// Where the logical clamp ([`toolset_frame_in_work_area`]) puts a fixed palette, and what it
    /// gave before the wide-palette exception (the grip-rail clamp alone).
    fn wide_clamp(
        x: f64,
        y: f64,
        size: (f64, f64),
        area: ScreenRect,
        reach: WidePaletteReach,
    ) -> ((f64, f64), (f64, f64)) {
        let position = ToolsetWindowPosition { x, y };
        let (now, _, _) = toolset_frame_in_work_area(
            position,
            size,
            false,
            area,
            panel_window_frame::LogicalFrameEdges::NONE,
            reach,
        );
        let today = toolset_position_in_work_area(
            position,
            size.0,
            size.1,
            area,
            panel_window_frame::LogicalFrameEdges::NONE,
        );
        ((now.x, now.y), (today.x, today.y))
    }

    #[test]
    fn the_wide_palette_minimum_holds_a_drag_spot_at_every_scale_it_is_drawn_at() {
        // The derivation: a 108 px Document Zoom control between two 4 px column gaps needs
        // 3 + 108 + 3 = 114 CSS px; M is 128, doubled for content drawn above the window's scale.
        assert_eq!(WIDE_PALETTE_MIN_VISIBLE_CSS_WIDTH, 128.0);
        // A control `cells` grid cells wide (24 px cells, 4 px gaps) between 3 px of gap each side.
        let need = |cells: f64| 3.0 + cells * 24.0 + (cells - 1.0) * 4.0 + 3.0;
        assert_eq!(need(4.0), 114.0);
        assert!(wide_palette_min_visible_width(1.0) / WIDE_PALETTE_DRAW_HEADROOM >= need(4.0));
        assert_eq!(wide_palette_min_visible_width(1.0), 256.0);
        assert_eq!(wide_palette_min_visible_width(2.0), 512.0);
        // GTK scale 1 with the content drawn at 1.5x (KDE 150%) or 1.75x: 114 CSS px take at
        // most 200 physical px of the 256.
        for (window_scale, drawn) in [
            (1.0, 1.0),
            (1.0, 1.25),
            (1.0, 1.5),
            (1.0, 1.75),
            (2.0, 2.0),
            (2.0, 2.5),
        ] {
            assert!(wide_palette_min_visible_width(window_scale) >= 114.0 * drawn);
        }
        // The frame's own size: Main is 60 CSS px tall, so 90 px at 1.5x; 256 px is 170 of its
        // CSS px there, still more than 114.
        assert!(256.0 / (f64::from(WIDE_MAIN.1) / 60.0) >= 114.0);
    }

    #[test]
    fn a_palette_wider_than_the_work_area_stays_where_it_was_dropped_while_enough_of_it_shows() {
        let (width, height) = (f64::from(WIDE_MAIN.0), f64::from(WIDE_MAIN.1));
        let m = wide_palette_min_visible_width(1.0);
        // (x, kept with the exception on). Off, every case is today's grip-rail result.
        let cases = [
            (-279.0, true), // right end flush with the screen's right edge
            (-200.0, true),
            (-14.0, true),
            (-13.0, true),
            (0.0, true),
            (300.0, true),
            (1660.0, true),
            (m - width, true),        // exactly M on screen, on the left
            (m - 1.0 - width, false), // M - 1 on screen: truly lost
            (-width + 10.0, false),
        ];
        for (x, kept) in cases {
            for reach in BOTH_REACHES {
                let (now, today) = wide_clamp(x, 300.0, (width, height), WIDE_VM_AREA, reach);
                let expected = if reach == WidePaletteReach::VisibleWidth && kept {
                    (x, 300.0)
                } else {
                    today
                };
                assert_eq!(now, expected, "x {x} {reach:?}");
            }
        }
        // Today's rule pulls every one whose rail is off screen back to the left edge.
        assert_eq!(
            wide_clamp(
                -279.0,
                300.0,
                (width, height),
                WIDE_VM_AREA,
                WidePaletteReach::RailOnly
            )
            .0,
            (0.0, 300.0)
        );
        assert_eq!(
            wide_clamp(
                -13.0,
                300.0,
                (width, height),
                WIDE_VM_AREA,
                WidePaletteReach::RailOnly
            )
            .0,
            (0.0, 300.0)
        );
        // Exactly M and M - 1 showing, in the rule itself.
        for reach in BOTH_REACHES {
            let on = reach == WidePaletteReach::VisibleWidth;
            assert_eq!(
                WIDE_VM_AREA.contains_wide_palette_at_scale(m - width, 300.0, width, 1.0, reach),
                on
            );
            assert!(!WIDE_VM_AREA.contains_wide_palette_at_scale(
                m - 1.0 - width,
                300.0,
                width,
                1.0,
                reach
            ));
        }
    }

    #[test]
    fn a_wide_palette_above_or_below_the_work_area_is_recovered_as_before() {
        let size = (f64::from(WIDE_MAIN.0), f64::from(WIDE_MAIN.1));
        // Its rows must be on the area as the rail rule asks: the top 22 px.
        for (y, kept) in [(0.0, true), (-1.0, false), (959.0, true), (960.0, false)] {
            for reach in BOTH_REACHES {
                let (now, today) = wide_clamp(-279.0, y, size, WIDE_VM_AREA, reach);
                let expected = if reach == WidePaletteReach::VisibleWidth && kept {
                    (-279.0, y)
                } else {
                    today
                };
                assert_eq!(now, expected, "y {y} {reach:?}");
            }
        }
        // Lost above or below: pulled onto the area at its left edge, as today.
        assert_eq!(
            wide_clamp(
                -279.0,
                -1.0,
                size,
                WIDE_VM_AREA,
                WidePaletteReach::VisibleWidth
            )
            .0,
            (0.0, 0.0)
        );
        assert_eq!(
            wide_clamp(
                -279.0,
                960.0,
                size,
                WIDE_VM_AREA,
                WidePaletteReach::VisibleWidth
            )
            .0,
            (0.0, 891.0)
        );
    }

    #[test]
    fn a_palette_that_fits_its_work_area_keeps_the_grip_rail_rule() {
        // 1306 wide on 1680 fits: the rail decides, with the exception on or off.
        for reach in BOTH_REACHES {
            for x in [-200.0, -14.0, -13.0] {
                let (now, today) = wide_clamp(x, 300.0, (1306.0, 60.0), WIDE_VM_AREA, reach);
                assert_eq!(now, today);
                assert_eq!(now, (0.0, 300.0));
            }
            assert_eq!(
                wide_clamp(1660.0, 300.0, (1306.0, 60.0), WIDE_VM_AREA, reach).0,
                (1660.0, 300.0)
            );
        }
        // The same 1306-wide palette on a 1024-wide area is wider than it: the exception applies.
        let narrow = ScreenRect::new(0.0, 0.0, 1024.0, 728.0);
        let m = wide_palette_min_visible_width(1.0);
        for (x, kept) in [
            (-279.0, true),
            (-13.0, true),
            (m - 1306.0, true),
            (m - 1.0 - 1306.0, false),
        ] {
            for reach in BOTH_REACHES {
                let (now, today) = wide_clamp(x, 300.0, (1306.0, 60.0), narrow, reach);
                let expected = if reach == WidePaletteReach::VisibleWidth && kept {
                    (x, 300.0)
                } else {
                    today
                };
                assert_eq!(now, expected, "x {x} {reach:?}");
            }
        }
        // Wider than one screen, then the screen grew (or the scale went down) so it fits: the
        // rail rule again. Main's 1959 px on a 2560 px area at x = -279 moves to the edge.
        let wide = ScreenRect::new(0.0, 0.0, 2560.0, 1400.0);
        assert_eq!(
            wide_clamp(
                -279.0,
                300.0,
                (1959.0, 90.0),
                wide,
                WidePaletteReach::VisibleWidth
            )
            .0,
            (0.0, 300.0)
        );
        // Exactly the area's width is not wider than it.
        assert!(!WIDE_VM_AREA.contains_wide_palette_at_scale(
            -13.0,
            300.0,
            1680.0,
            1.0,
            WidePaletteReach::VisibleWidth
        ));
    }

    #[test]
    fn a_wide_palette_is_judged_on_each_of_two_monitors() {
        // A 1680-px monitor with a 1024-px one to its left.
        let right_bounds = ScreenRect::new(0.0, 0.0, 1680.0, 1050.0);
        let right = ScreenRect::new(0.0, 0.0, 1680.0, 981.0);
        let left_bounds = ScreenRect::new(-1024.0, 0.0, 1024.0, 768.0);
        let left = ScreenRect::new(-1024.0, 0.0, 1024.0, 728.0);
        let monitors = [(right_bounds, right), (left_bounds, left)];
        let width = f64::from(WIDE_MAIN.0);
        let m = wide_palette_min_visible_width(1.0);
        // Its origin off both monitors, M of it on the left one: that one explains it.
        let far_left = ToolsetWindowPosition {
            x: -1024.0 + m - width,
            y: 300.0,
        };
        assert_eq!(
            toolset_work_area_for_origin(
                far_left,
                width,
                WidePaletteReach::VisibleWidth,
                &monitors
            ),
            Some(left)
        );
        assert_eq!(
            toolset_work_area_for_origin(far_left, width, WidePaletteReach::RailOnly, &monitors),
            None
        );
        assert_eq!(
            wide_clamp(
                far_left.x,
                300.0,
                (width, 90.0),
                left,
                WidePaletteReach::VisibleWidth
            )
            .0,
            (far_left.x, 300.0)
        );
        // One pixel less: lost, recovered on the primary as today.
        let lost = ToolsetWindowPosition {
            x: far_left.x - 1.0,
            y: 300.0,
        };
        for reach in BOTH_REACHES {
            assert_eq!(
                toolset_work_area_for_origin(lost, width, reach, &monitors),
                None
            );
        }
        // In physical pixels (the content fit's other-monitor test and the restore's test).
        let physical = |area: ScreenRect| tauri::PhysicalRect {
            position: tauri::PhysicalPosition::new(area.x as i32, area.y as i32),
            size: tauri::PhysicalSize::new(area.width as u32, area.height as u32),
        };
        let areas = [physical(right), physical(left)];
        let reachable = |x: i32, reach| {
            areas.iter().any(|area| {
                toolset_reachable_in_physical_work_area((x, 300), width, 1.0, area, reach)
            })
        };
        // Its rail is on the left monitor here, so the rail rule alone already holds.
        assert!(reachable(-279, WidePaletteReach::RailOnly));
        assert!(reachable(far_left.x as i32, WidePaletteReach::VisibleWidth));
        assert!(!reachable(far_left.x as i32, WidePaletteReach::RailOnly));
        assert!(!reachable(
            far_left.x as i32 - 1,
            WidePaletteReach::VisibleWidth
        ));
        // Off the right monitor's right edge with its rail off: the rail rule decides there.
        assert!(!reachable(1667, WidePaletteReach::VisibleWidth));
        assert!(reachable(1666, WidePaletteReach::RailOnly));
    }

    /// A Main toolbar content fit on the VM ([`plan_toolset_content_fit`]): the page's CSS size
    /// 1306 x 60 and its physical size 1959 x 90 at GTK scale 1.
    fn wide_main_fit(
        memory: &mut toolset_fit::ToolsetFitMemory,
        origin: (i32, i32),
        live: (u32, u32),
        saved: Option<(i32, i32)>,
        reach: WidePaletteReach,
    ) -> ToolsetContentFit {
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let read = ContentFitMemory::take(memory, &label);
        let fit = plan_toolset_content_fit(
            origin,
            saved.filter(|_| read.fitted),
            read,
            false,
            live,
            (1306.0, 60.0),
            1.0,
            WIDE_VM_AREA,
            Some(tauri::PhysicalSize::new(WIDE_MAIN.0, WIDE_MAIN.1)),
            refit_palette(&label, panel_window_frame::VisibleFrameEdges::NONE),
            reach,
            || None,
        );
        remember_toolset_content_fit(memory, &label, &fit, origin, live);
        fit
    }

    #[test]
    fn a_content_fit_keeps_a_toolbar_wider_than_the_work_area_where_it_was_dropped() {
        let m = wide_palette_min_visible_width(1.0) as i32;
        let width = WIDE_MAIN.0 as i32;
        for (x, kept) in [
            (-279, true),
            (-200, true),
            (-14, true),
            (-13, true),
            (0, true),
            (300, true),
            (1660, true),
            (m - width, true),
            (m - 1 - width, false),
        ] {
            for reach in BOTH_REACHES {
                let mut memory = toolset_fit::ToolsetFitMemory::default();
                let fit = wide_main_fit(&mut memory, (x, 300), WIDE_MAIN, None, reach);
                let today = toolset_content_placement(
                    (x, 300),
                    (1306.0, 60.0),
                    1.0,
                    WIDE_VM_AREA,
                    Some(tauri::PhysicalSize::new(WIDE_MAIN.0, WIDE_MAIN.1)),
                    panel_window_frame::VisibleFrameEdges::NONE,
                );
                let expected = if reach == WidePaletteReach::VisibleWidth && kept {
                    (x, 300)
                } else {
                    today.position
                };
                assert_eq!(fit.placement.position, expected, "x {x} {reach:?}");
                assert_eq!(fit.placement.size, WIDE_MAIN);
                assert_eq!(fit.kept_inside, None);
            }
        }
        // Judged at the width the fit gives it, not the width it had: a 1306-px frame at -279
        // (rail off, fits) that the fit widens to 1959 px keeps its place.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let fit = wide_main_fit(
            &mut memory,
            (-279, 300),
            (1306, 60),
            None,
            WidePaletteReach::VisibleWidth,
        );
        assert_eq!(fit.placement.position, (-279, 300));
        // Above the work area: lost, moved onto it as today.
        let fit = wide_main_fit(
            &mut memory,
            (-279, -1),
            WIDE_MAIN,
            None,
            WidePaletteReach::VisibleWidth,
        );
        assert_eq!(fit.placement.position, (0, 0));
    }

    /// The Main toolbar's first frame, in CSS px: what the toolbar registry gives it
    /// (toolsets.ts `initialToolsetWindowSize`), read from palette-sizing.dom.test.ts, which checks
    /// that function against the real registry. ensure_toolset_window builds the palette at it.
    fn registry_main_frame() -> (f64, f64) {
        let test = include_str!("../../src/window-manager/palette-sizing.dom.test.ts");
        let call = test
            .find("initialToolsetWindowSize(main, getToolsetItemGroups(main.id))")
            .expect("the vitest computes Main's registry frame");
        let rest = &test[call..];
        let checked = &rest[rest
            .find("expect(initial).toEqual({")
            .expect("the vitest checks Main's registry frame")..];
        let number = |key: &str| -> f64 {
            let from = checked.find(key).expect("a registry dimension") + key.len();
            checked[from..]
                .trim_start()
                .split(|c: char| !c.is_ascii_digit())
                .next()
                .and_then(|digits| digits.parse().ok())
                .expect("a whole number of CSS px")
        };
        (number("width:"), number("height:"))
    }

    /// The pin frame ([`PalettePinFrame`]) on the VM at 150% (GTK scale 1) while the palette's
    /// outer frame measures `size`.
    fn wide_vm_pin_frame(size: (i32, i32)) -> PalettePinFrame {
        PalettePinFrame {
            size,
            scale: 1.0,
            monitor_areas: vec![tauri::PhysicalRect {
                position: tauri::PhysicalPosition::new(0, 0),
                size: tauri::PhysicalSize::new(1680, 981),
            }],
            work_areas: vec![palette_map_pin::WorkArea {
                x: 0,
                y: 0,
                width: 1680,
                height: 981,
            }],
        }
    }

    /// The relaunch on the VM up to the first content fit, as ensure_toolset_window and
    /// resize_toolset_window run it, with the wide-palette setting `reach`: returns the pins, the
    /// fit memory, the fit, the frame the palette was built with and the one the fit asked for.
    fn relaunch_wide_main(
        saved: (i32, i32),
        reach: WidePaletteReach,
        now: std::time::Instant,
    ) -> (
        palette_map_pin::MapPins,
        toolset_fit::ToolsetFitMemory,
        ToolsetContentFit,
        (i32, i32),
        (i32, i32),
    ) {
        relaunch_wide_main_fitted_at(saved, reach, now, now)
    }

    /// [`relaunch_wide_main`] with the first content fit at `fit_at`, which may come after the
    /// creation pin has expired on a slow machine.
    fn relaunch_wide_main_fitted_at(
        saved: (i32, i32),
        reach: WidePaletteReach,
        now: std::time::Instant,
        fit_at: std::time::Instant,
    ) -> (
        palette_map_pin::MapPins,
        toolset_fit::ToolsetFitMemory,
        ToolsetContentFit,
        (i32, i32),
        (i32, i32),
    ) {
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let registry = registry_main_frame();
        // Creation: built at the registry's frame, which fits the 1680-px area, so the grip-rail
        // clamp moves the saved x = -279 to 0 and records the move as a creation fit.
        let (created, _) = wide_clamp(
            f64::from(saved.0),
            f64::from(saved.1),
            registry,
            WIDE_VM_AREA,
            reach,
        );
        assert_eq!(created, (0.0, f64::from(saved.1)));
        let built = tauri::LogicalPosition::new(created.0, created.1).to_physical::<i32>(1.0);
        let built = (built.x, built.y);
        let built_size = tauri::LogicalSize::new(registry.0, registry.1).to_physical::<u32>(1.0);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        record_creation_fit(
            &mut memory,
            &label,
            built,
            (built_size.width, built_size.height),
            1.0,
        );
        let creation_frame = creation_pin_frame(registry, 1.0);
        let mut pins = palette_map_pin::MapPins::default();
        pins.pin(&label, built, Some(creation_frame), now);
        // The first look after the map sees it at its creation spot: nothing to move back.
        let mut looks = palette_map_pin::AfterMapLooks::default();
        assert!(!pins.mapped_look(&label, built, &mut looks, now));
        // The page's first content fit, from the frame the palette was built with.
        let live = (built_size.width, built_size.height);
        let fit = wide_main_fit(&mut memory, built, live, Some(saved), reach);
        let fitted_outer = palette_map_pin::outer_size_for_inner(live, live, fit.placement.size);
        // Only X11 (the wide-palette setting's platform here) records a fit with no live pin.
        record_content_fit_in_pins(
            &mut pins,
            &label,
            built,
            &fit.placement,
            Some(live),
            live,
            reach == WidePaletteReach::VisibleWidth,
            fit_at,
        );
        (pins, memory, fit, creation_frame, fitted_outer)
    }

    /// One Moved event of the relaunched Main toolbar, at `position` while its frame measures
    /// `size`, as the toolset event handler takes it on Linux: the map pin first
    /// (palette_moved_by_map), then the fit memory. Returns the pin's decision and the position
    /// saved, if any.
    fn relaunch_moved(
        pins: &mut palette_map_pin::MapPins,
        memory: &mut toolset_fit::ToolsetFitMemory,
        position: (i32, i32),
        size: (i32, i32),
        now: std::time::Instant,
    ) -> (palette_map_pin::MovedDecision, Option<(i32, i32)>) {
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let decision = wide_vm_pin_frame(size)
            .judge_with(WidePaletteReach::VisibleWidth, |layout| {
                pins.moved(&label, position, layout, now)
            });
        let saved = (!decision.withholds_save()
            && memory.moved(&label, position) != toolset_fit::FitEventDecision::Skip)
            .then_some(position);
        (decision, saved)
    }

    #[test]
    fn a_relaunch_keeps_a_wide_toolbars_saved_spot_until_its_content_fit_gives_its_real_width() {
        use palette_map_pin::MovedDecision::*;
        use std::time::Duration;
        let saved = (-279, 300);
        let start = std::time::Instant::now();
        let ms = |n: u64| start + Duration::from_millis(n);
        let label = toolset_window_label(MAIN_TOOLSET_ID);

        // The rail-only setting (macOS and Windows before Nov 25): the fit leaves it at the left
        // edge, still a fit.
        let (_, memory, fit, _, _) = relaunch_wide_main(saved, WidePaletteReach::RailOnly, start);
        assert_eq!(fit.source, saved);
        assert_eq!(fit.placement.position, (0, 300));
        assert!(memory.is_fitted(&label));

        // Every platform's setting now (Linux here): the first content fit returns it to the saved
        // spot at its real width (B9) and the fit memory is done; GTK has not acknowledged the new
        // frame yet.
        let relaunch = || relaunch_wide_main(saved, WidePaletteReach::VisibleWidth, start);
        let (_, memory, fit, created, real) = relaunch();
        assert_eq!(fit.source, saved);
        assert_eq!(fit.placement.position, saved);
        assert!(!memory.is_fitted(&label));
        assert_eq!(real, (WIDE_MAIN.0 as i32, WIDE_MAIN.1 as i32));
        // Built at the registry's frame: it fits the area, which is why creation moved it.
        assert!(created.0 < 1680);
        let edge = (0, 300);

        // Move before resize: the creation spot, still reported at the creation width (where it is
        // also the clamp of -279 at that width, whose rail is off screen), then the saved spot,
        // then KWin pushing the real frame to 0 once the width has arrived.
        let (mut pins, mut memory, ..) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(10)),
            (Superseded, None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, saved, created, ms(20)),
            (AtPin, Some(saved))
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(30)),
            (Superseded, None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(40)),
            (Reassert(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, saved, real, ms(50)),
            (AtPin, Some(saved))
        );

        // Resize before move: the creation spot reported at the real width is KWin's push of the
        // saved spot, moved back; then the move lands.
        let (mut pins, mut memory, ..) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(10)),
            (Reassert(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, saved, real, ms(20)),
            (AtPin, Some(saved))
        );

        // Both in one configure, then KWin pushing it to 0: moved back, and a stale report at the
        // creation width after the width was seen is judged as usual (moved back, not saved).
        let (mut pins, mut memory, ..) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, saved, real, ms(10)),
            (AtPin, Some(saved))
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(20)),
            (Reassert(saved), None)
        );

        // No event at all: a look at the frame still at the creation spot sends no move back, and
        // a hide or close keeps the saved spot.
        let (mut pins, mut memory, ..) = relaunch();
        let frame = wide_vm_pin_frame(created);
        let (due, kept) = frame.judge_with(WidePaletteReach::VisibleWidth, |layout| {
            (
                pins.correction_due(&label, edge, layout, ms(100)),
                pins.position_to_keep(&label, Some(edge), Some(layout), ms(100)),
            )
        });
        assert_eq!(due, None);
        assert_eq!(kept, Some(saved));
        // A stale report long after, but before the width wait is over, is still held back.
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(2_900)),
            (Superseded, None)
        );

        // A move the user really makes meanwhile, at the creation width, is saved.
        let (mut pins, mut memory, ..) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, (500, 300), created, ms(10)),
            (Moved, Some((500, 300)))
        );
        let (mut pins, mut memory, ..) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, (0, 420), created, ms(10)),
            (Moved, Some((0, 420)))
        );

        // A window manager that never grants the width holds back the creation spot only for the
        // wait: a later report there is judged as usual, so a move there is the user's again.
        let (mut pins, mut memory, ..) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(3_001)),
            (Unreachable(saved), Some(edge))
        );

        // Then the next content fit, from the saved spot, keeps it there.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let next = wide_main_fit(
            &mut memory,
            saved,
            WIDE_MAIN,
            Some(saved),
            WidePaletteReach::VisibleWidth,
        );
        assert_eq!(next.placement.position, saved);
    }

    #[test]
    fn a_content_fit_after_the_creation_pin_expired_keeps_the_saved_spot_of_a_wide_toolbar() {
        use palette_map_pin::MovedDecision::*;
        use std::time::Duration;
        let saved = (-279, 300);
        let edge = (0, 300);
        let start = std::time::Instant::now();
        let ms = |n: u64| start + Duration::from_millis(n);
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        // A slow machine: the first content fit comes 5.5 s after creation, when the 5-s creation
        // pin has expired, and moves Main back to its saved spot at its real width.
        let relaunch = |fit_at: u64| {
            relaunch_wide_main_fitted_at(saved, WidePaletteReach::VisibleWidth, start, ms(fit_at))
        };
        let (mut pins, mut memory, fit, created, real) = relaunch(5_500);
        assert_eq!(fit.placement.position, saved);
        assert!(!memory.is_fitted(&label));
        assert_eq!(pins.target(&label, ms(5_500)), None);

        // A late report of the creation frame at its spot, then KWin pushing the real frame to 0,
        // then the push reported again, at once and much later: none is saved.
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(5_600)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_600)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_700)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(6_000)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(60_000)),
            (LateClamp(saved), None)
        );
        // Nothing was started that would move it back: it stays at 0 for the session.
        assert_eq!(pins.target(&label, ms(60_000)), None);
        let frame = wide_vm_pin_frame(real);
        let due = frame.judge_with(WidePaletteReach::VisibleWidth, |layout| {
            pins.correction_due(&label, edge, layout, ms(60_000))
        });
        assert_eq!(due, None);
        // A hide (a dialog, or the close) keeps the saved spot, and a reopen starts from it.
        assert!(pins.keeps_position(&label, ms(60_000)));
        let kept = frame.judge_with(WidePaletteReach::VisibleWidth, |layout| {
            pins.position_to_keep(&label, Some(edge), Some(layout), ms(60_000))
        });
        assert_eq!(kept, Some(saved));
        pins.close(&label, kept);
        let reopened = frame.judge_with(WidePaletteReach::VisibleWidth, |layout| {
            pins.take_closed_pin(&label, Some(edge), layout)
        });
        assert_eq!(reopened.map(|closed| closed.position), Some(saved));

        // The push first, then the late report of the creation frame.
        let (mut pins, mut memory, ..) = relaunch(5_500);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_600)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(5_600)),
            (LateClamp(saved), None)
        );
        // The move landing where the fit put it is saved as usual.
        let (mut pins, mut memory, ..) = relaunch(5_500);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, saved, real, ms(5_600)),
            (Unpinned, Some(saved))
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_700)),
            (LateClamp(saved), None)
        );

        // With the expired pin's record already gone, the fit makes one.
        let (mut pins, mut memory, ..) = relaunch(20_000);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(20_100)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(20_100)),
            (LateClamp(saved), None)
        );

        // The user's moves are saved: anywhere else, by the window manager (a keyboard move) ...
        for to in [(500, 300), (0, 420), (-100, 300)] {
            let (mut pins, mut memory, ..) = relaunch(5_500);
            assert_eq!(
                relaunch_moved(&mut pins, &mut memory, to, real, ms(5_600)),
                (Unpinned, Some(to))
            );
            assert_eq!(
                relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_700)),
                (Unpinned, Some(edge))
            );
        }
        // ... or a grip or gap drag (window_drag::start), even one that ends at 0, before or after
        // the push was held.
        let (mut pins, mut memory, ..) = relaunch(5_500);
        pins.forget(&label);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_600)),
            (Unpinned, Some(edge))
        );
        let (mut pins, mut memory, ..) = relaunch(5_500);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_600)),
            (LateClamp(saved), None)
        );
        pins.forget(&label);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(9_000)),
            (Unpinned, Some(edge))
        );

        // A window manager that never grants the width: the late report of the creation frame is
        // held back only for the memory after the fit, then judged as before.
        let (mut pins, mut memory, ..) = relaunch(5_500);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(15_500)),
            (Unpinned, Some(edge))
        );
    }

    #[test]
    fn a_late_content_fit_keeps_the_saved_spot_through_the_push_after_its_move_lands() {
        use palette_map_pin::MovedDecision::*;
        use std::time::Duration;
        let saved = (-279, 300);
        let edge = (0, 300);
        let start = std::time::Instant::now();
        let ms = |n: u64| start + Duration::from_millis(n);
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let relaunch = || {
            relaunch_wide_main_fitted_at(saved, WidePaletteReach::VisibleWidth, start, ms(5_500))
        };
        // The frame at its real width is reported at 0 first (the resize lands before the move),
        // then the move lands at the saved spot, then KWin pushes the frame back to 0.
        let pushed_after_the_move = || {
            let (mut pins, mut memory, _, _, real) = relaunch();
            assert_eq!(
                relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_600)),
                (LateClamp(saved), None)
            );
            assert_eq!(
                relaunch_moved(&mut pins, &mut memory, saved, real, ms(5_700)),
                (Unpinned, Some(saved))
            );
            assert_eq!(
                relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_800)),
                (LateClamp(saved), None)
            );
            (pins, memory, real)
        };
        let (mut pins, mut memory, real) = pushed_after_the_move();
        // Held with no time limit, as any late clamp; nothing moves it back.
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(60_000)),
            (LateClamp(saved), None)
        );
        assert_eq!(pins.target(&label, ms(60_000)), None);
        // The user's move afterwards is saved, and so is a drag that ends at 0.
        let (mut pins, mut memory, real) = pushed_after_the_move();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, (400, 300), real, ms(6_000)),
            (Unpinned, Some((400, 300)))
        );
        let (mut pins, mut memory, real) = pushed_after_the_move();
        pins.forget(&label);
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(6_000)),
            (Unpinned, Some(edge))
        );

        // Past the fit's memory (15.5 s) the record is not extended: the landing move ends it and
        // the next push is saved. A push already held stays held.
        let (mut pins, mut memory, _, _, real) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(5_600)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(16_000)),
            (LateClamp(saved), None)
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, saved, real, ms(16_100)),
            (Unpinned, Some(saved))
        );
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, real, ms(16_200)),
            (Unpinned, Some(edge))
        );
        // With nothing held, nothing is withheld past the memory.
        let (mut pins, mut memory, _, created, real) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, saved, real, ms(5_600)),
            (Unpinned, Some(saved))
        );
        assert!(!pins.keeps_position(&label, ms(15_500)));
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(15_500)),
            (Unpinned, Some(edge))
        );
    }

    #[test]
    fn a_hide_after_a_late_content_fit_keeps_the_saved_spot_before_the_real_width_is_reported() {
        use palette_map_pin::MovedDecision::*;
        use std::time::Duration;
        let saved = (-279, 300);
        let edge = (0, 300);
        let start = std::time::Instant::now();
        let ms = |n: u64| start + Duration::from_millis(n);
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let reach = WidePaletteReach::VisibleWidth;
        let relaunch = || relaunch_wide_main_fitted_at(saved, reach, start, ms(5_500));
        // The fit, a stale report of the creation frame at 0, then a hide (a dialog, or the close)
        // before any report at the real width: the saved spot is kept, whichever frame is read.
        let (mut pins, mut memory, _, created, real) = relaunch();
        assert_eq!(
            relaunch_moved(&mut pins, &mut memory, edge, created, ms(5_600)),
            (LateClamp(saved), None)
        );
        let now = ms(5_700);
        assert!(pins.keeps_position(&label, now));
        for size in [created, real] {
            let kept = wide_vm_pin_frame(size).judge_with(reach, |layout| {
                pins.position_to_keep(&label, Some(edge), Some(layout), now)
            });
            assert_eq!(kept, Some(saved));
        }
        assert_eq!(
            pins.position_to_keep(&label, Some(edge), None, now),
            Some(saved)
        );
        assert_eq!(pins.position_to_keep(&label, None, None, now), Some(saved));
        // A frame anywhere else is a move whose Moved event has yet to run: it wins.
        let kept = wide_vm_pin_frame(real).judge_with(reach, |layout| {
            pins.position_to_keep(&label, Some((400, 300)), Some(layout), now)
        });
        assert_eq!(kept, Some((400, 300)));
        // The close keeps the saved spot, and a reopen of the hidden window still at 0 starts
        // from it, whichever frame it has.
        for size in [created, real] {
            let (mut pins, mut memory, ..) = relaunch();
            assert_eq!(
                relaunch_moved(&mut pins, &mut memory, edge, created, ms(5_600)),
                (LateClamp(saved), None)
            );
            assert!(pins.keeps_position(&label, now));
            pins.close(&label, Some(saved));
            let reopened = wide_vm_pin_frame(size).judge_with(reach, |layout| {
                pins.take_closed_pin(&label, Some(edge), layout)
            });
            assert_eq!(reopened.map(|closed| closed.position), Some(saved));
        }
        // Nothing was started that would move it.
        assert_eq!(pins.target(&label, now), None);
        // Once the fit's memory has ended, the live frame is kept as before.
        let later = ms(15_500);
        assert!(!pins.keeps_position(&label, later));
        let kept = wide_vm_pin_frame(created).judge_with(reach, |layout| {
            pins.position_to_keep(&label, Some(edge), Some(layout), later)
        });
        assert_eq!(kept, Some(edge));
    }

    #[test]
    fn the_map_pin_judges_a_wide_palette_by_the_same_rule() {
        let frame = |size: (i32, i32)| PalettePinFrame {
            size,
            scale: 1.0,
            monitor_areas: vec![tauri::PhysicalRect {
                position: tauri::PhysicalPosition::new(0, 0),
                size: tauri::PhysicalSize::new(1680, 981),
            }],
            work_areas: vec![palette_map_pin::WorkArea {
                x: 0,
                y: 0,
                width: 1680,
                height: 981,
            }],
        };
        let main = frame((1959, 90));
        let m = wide_palette_min_visible_width(1.0) as i32;
        for reach in BOTH_REACHES {
            let on = reach == WidePaletteReach::VisibleWidth;
            assert_eq!(main.reachable_with((-279, 300), reach), on);
            assert_eq!(main.reachable_with((m - 1959, 300), reach), on);
            assert!(!main.reachable_with((m - 1 - 1959, 300), reach));
            assert!(main.reachable_with((0, 300), reach));
            assert!(!main.reachable_with((-279, -1), reach));
            // A palette that fits: the rail alone.
            assert!(!frame((1306, 60)).reachable_with((-13, 300), reach));
        }
        // The live judge uses this platform's setting.
        assert_eq!(
            main.judge(|layout| (layout.title_reachable)((-279, 300))),
            WidePaletteReach::current() == WidePaletteReach::VisibleWidth
        );
    }

    #[test]
    fn a_resizable_inspector_chooses_its_monitor_by_its_grip_rail_alone() {
        // A 1100-pt inspector at (960, 850): below the 1280 x 800 primary and left of the 900 x
        // 1440 secondary at x = 1280, on neither monitor's bounds and with its rail on neither.
        let primary = ScreenRect::new(0.0, 0.0, 1280.0, 800.0);
        let secondary = ScreenRect::new(1280.0, 0.0, 900.0, 1440.0);
        let monitors = [(primary, primary), (secondary, secondary)];
        let position = ToolsetWindowPosition { x: 960.0, y: 850.0 };
        for reach in BOTH_REACHES {
            // No monitor found, so clamp_toolset_frame falls back to the primary, as before the
            // wide-palette exception.
            assert_eq!(
                toolset_work_area_for_origin(
                    position,
                    1100.0,
                    toolset_monitor_choice_reach(true, reach),
                    &monitors
                ),
                None,
                "{reach:?}"
            );
        }
        // A fixed palette as wide is judged by the exception on Linux: 780 pt of it lie on the
        // narrower secondary.
        assert_eq!(
            toolset_work_area_for_origin(
                position,
                1100.0,
                toolset_monitor_choice_reach(false, WidePaletteReach::VisibleWidth),
                &monitors
            ),
            Some(secondary)
        );
        assert_eq!(
            toolset_monitor_choice_reach(false, WidePaletteReach::RailOnly),
            WidePaletteReach::RailOnly
        );
    }

    #[test]
    fn the_wide_palette_setting_is_on_for_every_platform() {
        for platform in [
            ContentFitPlatform::Linux,
            ContentFitPlatform::MacOs,
            ContentFitPlatform::Windows,
        ] {
            assert_eq!(
                WidePaletteReach::for_platform(platform),
                WidePaletteReach::VisibleWidth,
                "{platform:?}"
            );
        }
        assert_eq!(
            WidePaletteReach::current(),
            WidePaletteReach::for_platform(ContentFitPlatform::current())
        );
        // A resizable inspector still chooses its monitor by its grip rail alone.
        assert_eq!(
            toolset_monitor_choice_reach(true, WidePaletteReach::current()),
            WidePaletteReach::RailOnly
        );
    }

    /// The minimum visible width at the window scales macOS and Windows use, in their own units:
    /// macOS judges in points (scale 1), Windows in physical pixels at the window's scale. Either is
    /// 256 CSS px of a toolbar drawn at the window's scale, at least twice the 114 CSS px that
    /// always hold a drag spot, so Text size up to 200% keeps the derivation.
    #[test]
    fn the_wide_palette_minimum_holds_a_drag_spot_at_macos_and_windows_scales() {
        assert_eq!(wide_palette_min_visible_width(1.0), 256.0);
        for scale in [1.0, 1.25, 1.5, 1.75, 2.0, 2.5, 3.0] {
            let css = wide_palette_min_visible_width(scale) / scale;
            assert_eq!(css, 256.0, "scale {scale}");
            assert!(css >= 114.0 * 2.0, "scale {scale}");
        }
    }

    /// The Windows Main toolbar wider than its work area (3840 x 2064 physical at 200%): 4200 x
    /// 124 physical, dropped at x -300 to reach its right-hand tools, so its grip rail is off the
    /// left edge and 3540 px of it (far more than the 512-px minimum) are on the area.
    const WINDOWS_WIDE_MAIN: (u32, u32) = (4200, 124);

    #[test]
    fn a_windows_toolbar_wider_than_the_screen_stays_where_it_was_dropped_after_a_dialog_a_reopen_and_a_relaunch(
    ) {
        let monitor = opening_monitor();
        let monitors = std::slice::from_ref(&monitor);
        let area = monitor.work_area;
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let edges = panel_window_frame::VisibleFrameEdges::NONE;
        let dropped = (-300, 400);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        // A dialog ends (no rule) and the toolbar is reopened (the opening rule): it stays.
        for opening in [false, true] {
            let (placement, plan) = plan_windows_toolset_recovery(
                &mut memory,
                &label,
                at_200(dropped, WINDOWS_WIDE_MAIN),
                None,
                false,
                monitors,
                &monitor,
                None,
                opening,
                edges,
            );
            assert_eq!(placement.position, dropped, "opening {opening}");
            assert!(!plan.apply, "opening {opening}");
            assert!(!memory.is_fitted(&label), "opening {opening}");
        }
        // Relaunch: built at its saved spot (logical -150, 200 at 200%) with its real size, under
        // the opening rule; then the first content fit, also under the opening rule, keeps it.
        let saved = ToolsetWindowPosition {
            x: -150.0,
            y: 200.0,
        };
        let created = windows_creation(&mut memory, &label, saved, true, (2100.0, 62.0), None);
        assert_eq!(created.position, dropped);
        let fit = content_fit(
            &mut memory,
            &label,
            at_200(created.position, WINDOWS_WIDE_MAIN),
            None,
            WINDOWS_WIDE_MAIN,
            false,
            area,
            None,
        );
        assert_eq!(fit.position, dropped);
        assert!(!memory.is_fitted(&label));
        // Its user's own drag is saved as before.
        assert_eq!(
            memory.moved(&label, (-320, 400)),
            toolset_fit::FitEventDecision::Persist
        );
    }

    #[test]
    fn a_wide_windows_toolbar_running_past_the_bottom_opens_moved_up_but_not_sideways() {
        let monitor = opening_monitor();
        let monitors = std::slice::from_ref(&monitor);
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        // Its top rows are on the area (2000 + 44 <= 2064), its bottom 60 px below it.
        let (placement, _) = plan_windows_toolset_recovery(
            &mut memory,
            &label,
            at_200((-300, 2000), WINDOWS_WIDE_MAIN),
            None,
            false,
            monitors,
            &monitor,
            None,
            true,
            panel_window_frame::VisibleFrameEdges::NONE,
        );
        assert_eq!(placement.position, (-300, 2064 - 124));
    }

    #[test]
    fn a_wide_windows_toolbar_with_too_little_of_it_on_screen_is_still_brought_back() {
        let monitor = opening_monitor();
        let monitors = std::slice::from_ref(&monitor);
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        // 511 px on the area: one short of the 512-px minimum at 200%.
        let lost = (511 - WINDOWS_WIDE_MAIN.0 as i32, 400);
        for opening in [false, true] {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            let (placement, plan) = plan_windows_toolset_recovery(
                &mut memory,
                &label,
                at_200(lost, WINDOWS_WIDE_MAIN),
                None,
                false,
                monitors,
                &monitor,
                None,
                opening,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(placement.position, (0, 400), "opening {opening}");
            assert!(plan.apply, "opening {opening}");
        }
    }

    #[test]
    fn a_macos_toolbar_wider_than_the_screen_stays_where_it_was_dropped_on_recovery_and_content_fit(
    ) {
        // macOS judges in points: a 1440 x 876 work area under a 24-pt menu bar, Main 2100 x 62 pt
        // (4200 x 124 at 2x Retina) dropped at x -300 pt.
        let bounds = ScreenRect::new(0.0, 0.0, 1440.0, 900.0);
        let area = ScreenRect::new(0.0, 24.0, 1440.0, 876.0);
        let reach = WidePaletteReach::for_platform(ContentFitPlatform::MacOs);
        let dropped = ToolsetWindowPosition {
            x: -300.0,
            y: 200.0,
        };
        // Recovery after a dialog, a reopen or a relaunch (clamp_toolset_frame): its monitor, then
        // its clamp.
        assert_eq!(
            toolset_work_area_for_origin(
                dropped,
                2100.0,
                toolset_monitor_choice_reach(false, reach),
                &[(bounds, area)]
            ),
            Some(area)
        );
        let (position, width, height) = toolset_frame_in_work_area(
            dropped,
            (2100.0, 62.0),
            false,
            area,
            panel_window_frame::LogicalFrameEdges::NONE,
            reach,
        );
        assert_eq!(
            (position.x, position.y, width, height),
            (-300.0, 200.0, 2100.0, 62.0)
        );
        // The content fit at its real size (physical at 2x) keeps it as well.
        let fit = plan_toolset_content_fit(
            (-600, 400),
            None,
            // macOS marks no opening fit (only Windows creation does).
            ContentFitMemory {
                fitted: false,
                rescaled: None,
                opening: false,
            },
            false,
            WINDOWS_WIDE_MAIN,
            (2100.0, 62.0),
            2.0,
            area,
            None,
            refit_palette(
                &toolset_window_label(MAIN_TOOLSET_ID),
                panel_window_frame::VisibleFrameEdges::NONE,
            ),
            reach,
            || None,
        );
        assert_eq!(fit.placement.position, (-600, 400));
        // The rail-only setting macOS had before pulled it back to the left edge.
        let (position, _, _) = toolset_frame_in_work_area(
            dropped,
            (2100.0, 62.0),
            false,
            area,
            panel_window_frame::LogicalFrameEdges::NONE,
            WidePaletteReach::RailOnly,
        );
        assert_eq!((position.x, position.y), (0.0, 200.0));
    }

    #[test]
    fn a_windows_toolbar_completely_off_every_work_area_is_brought_back_and_its_move_is_not_saved()
    {
        // toolbar-offscreen-first-launch: Main came up at physical (-856, 398), off every work
        // area. A dialog-end recovery and a reopen both bring it onto the work area; the move is
        // a fit, so its Moved event is not saved over the stored position.
        let monitor = opening_monitor();
        let monitors = std::slice::from_ref(&monitor);
        let label = toolset_window_label(MAIN_TOOLSET_ID);
        let lost = (-856, 398);
        let size = (800, 124);
        let area_physical = ScreenRect::new(0.0, 0.0, 3840.0, 2064.0);
        assert!(panel_window_frame::frame_lies_off_every_work_area(
            ScreenRect::new(-856.0, 398.0, 800.0, 124.0),
            &[area_physical]
        ));
        for opening in [false, true] {
            let mut memory = toolset_fit::ToolsetFitMemory::default();
            let (placement, plan) = plan_windows_toolset_recovery(
                &mut memory,
                &label,
                at_200(lost, size),
                None,
                false,
                monitors,
                &monitor,
                None,
                opening,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(placement.position, (0, 398), "opening {opening}");
            assert!(plan.apply, "opening {opening}");
            assert!(!panel_window_frame::frame_lies_off_every_work_area(
                ScreenRect::new(
                    f64::from(placement.position.0),
                    f64::from(placement.position.1),
                    f64::from(placement.size.0),
                    f64::from(placement.size.1),
                ),
                &[area_physical]
            ));
            assert_eq!(
                memory.moved(&label, placement.position),
                toolset_fit::FitEventDecision::Skip,
                "opening {opening}"
            );
        }
        // Relaunch from a fully off-screen stored position (one saved by an older build): the
        // creation clamp brings it onto the work area too.
        let mut memory = toolset_fit::ToolsetFitMemory::default();
        let created = windows_creation(
            &mut memory,
            &label,
            ToolsetWindowPosition {
                x: -428.0,
                y: 199.0,
            },
            true,
            (400.0, 62.0),
            None,
        );
        assert_eq!(created.position, (0, 398));
    }

    #[test]
    fn a_toolbar_completely_off_every_logical_work_area_is_brought_back_onto_the_primary() {
        // macOS and Linux (clamp_toolset_frame, logical points): no monitor holds its origin or its
        // grip rail, so the primary's work area is used, and the grip-rail clamp moves it there.
        let bounds = ScreenRect::new(0.0, 0.0, 1440.0, 900.0);
        let area = ScreenRect::new(0.0, 24.0, 1440.0, 876.0);
        let reach = WidePaletteReach::for_platform(ContentFitPlatform::MacOs);
        let lost = ToolsetWindowPosition {
            x: -900.0,
            y: 300.0,
        };
        assert!(panel_window_frame::frame_lies_off_every_work_area(
            ScreenRect::new(lost.x, lost.y, 800.0, 62.0),
            &[area]
        ));
        assert_eq!(
            toolset_work_area_for_origin(
                lost,
                800.0,
                toolset_monitor_choice_reach(false, reach),
                &[(bounds, area)]
            ),
            None
        );
        let (position, _, _) = toolset_frame_in_work_area(
            lost,
            (800.0, 62.0),
            false,
            area,
            panel_window_frame::LogicalFrameEdges::NONE,
            reach,
        );
        assert_eq!((position.x, position.y), (0.0, 300.0));
    }

    #[test]
    fn the_keep_inside_rule_keeps_a_wide_kept_palettes_horizontal_place_only() {
        assert_eq!(
            wide_palette_rule_position(true, (-300, 400), (0, 400)),
            None
        );
        assert_eq!(
            wide_palette_rule_position(true, (-300, 2000), (0, 1940)),
            Some((-300, 1940))
        );
        assert_eq!(
            wide_palette_rule_position(false, (-300, 400), (0, 400)),
            Some((0, 400))
        );
        assert_eq!(wide_palette_rule_position(false, (5, 5), (5, 5)), None);
    }

    #[test]
    fn a_maximized_main_window_records_the_flag_and_keeps_its_normal_frame() {
        use MainWindowGeometryUpdate::*;
        assert_eq!(
            main_window_geometry_update(false, false, false, None),
            SaveFrame
        );
        assert_eq!(
            main_window_geometry_update(false, false, true, None),
            MarkMaximized
        );
        // Transient states win over maximized: a minimized maximized window saves nothing.
        assert_eq!(main_window_geometry_update(false, true, true, None), Skip);
        assert_eq!(main_window_geometry_update(true, false, true, None), Skip);
        assert_eq!(main_window_geometry_update(true, false, false, None), Skip);

        // Layout files written before the flag existed still parse, as not maximized.
        let legacy: MainWindowGeometry =
            serde_json::from_str(r#"{"x":10,"y":20,"width":800,"height":600}"#)
                .expect("legacy geometry should parse");
        assert!(!legacy.maximized);
        let current: MainWindowGeometry =
            serde_json::from_str(r#"{"x":10,"y":20,"width":800,"height":600,"maximized":true}"#)
                .expect("current geometry should parse");
        assert!(current.maximized);
    }

    #[test]
    fn native_maximize_state_wins_before_tao_processes_the_event() {
        use MainWindowGeometryUpdate::*;
        // Windows GetWindowPlacement/IsZoomed (and AppKit isZoomed) see maximize before tao.
        assert_eq!(
            main_window_geometry_update(false, false, false, Some(true)),
            MarkMaximized
        );
        // The same race in reverse must clear the flag after un-maximizing.
        assert_eq!(
            main_window_geometry_update(false, false, true, Some(false)),
            SaveFrame
        );
        assert_eq!(
            main_window_geometry_update(true, false, false, Some(true)),
            Skip
        );
        assert_eq!(
            main_window_geometry_update(false, true, false, Some(true)),
            Skip
        );
    }

    #[test]
    fn maximizing_saves_only_the_native_normal_frame_or_retains_the_previous_one() {
        let normal = MainWindowGeometry {
            x: 100.0,
            y: 80.0,
            width: 1000.0,
            height: 700.0,
            maximized: false,
        };
        let maximized = MainWindowGeometry {
            maximized: true,
            ..normal
        };
        let update = main_window_geometry_update(false, false, false, Some(true));
        // Windows: the native normal frame is usable even when no previous frame was saved.
        let mut saved = None;
        update_main_window_geometry(&mut saved, update, Some(normal));
        assert_eq!(saved, Some(maximized));
        // macOS: no native normal frame while zoomed, so keep the previous normal coordinates.
        saved = Some(normal);
        update_main_window_geometry(&mut saved, MainWindowGeometryUpdate::MarkMaximized, None);
        assert_eq!(saved, Some(maximized));
        update_main_window_geometry(&mut saved, MainWindowGeometryUpdate::Skip, Some(normal));
        assert_eq!(saved, Some(maximized));
        update_main_window_geometry(
            &mut saved,
            MainWindowGeometryUpdate::SaveFrame,
            Some(normal),
        );
        assert_eq!(saved, Some(normal));
    }

    #[test]
    fn restoring_maximized_places_a_normal_frame_or_centers_before_maximizing() {
        use MainWindowRestoreStep::*;
        assert_eq!(
            main_window_restore_steps(false, true),
            vec![Center, Maximize]
        );
        assert_eq!(main_window_restore_steps(true, true), vec![Frame, Maximize]);
        assert_eq!(main_window_restore_steps(false, false), vec![Center]);
        assert_eq!(main_window_restore_steps(true, false), vec![Frame]);
    }

    #[test]
    fn toggles_hide_only_a_window_the_user_can_see() {
        assert!(toggle_hides_window(true, false, false));
        assert!(!toggle_hides_window(false, false, false));
        assert!(!toggle_hides_window(true, true, false));
        assert!(!toggle_hides_window(true, false, true));
        assert!(rects_overlap((0, 0, 100, 100), (50, 50, 150, 150)));
        assert!(!rects_overlap((0, 0, 100, 100), (100, 0, 200, 100)));
        assert!(!rects_overlap((0, 0, 100, 100), (200, 200, 300, 300)));
    }

    #[test]
    fn selecting_a_structure_updates_existing_native_search_items() {
        let row = PluginMenuItemInput {
            id: "search.pubchem".into(),
            location: "tools".into(),
            label: "Search PubChem".into(),
            core_routed: true,
            enabled: false,
            separator_before: false,
        };
        let mut selected = row.clone();
        selected.enabled = true;
        let old = [row];
        let mut new = [selected];
        assert_eq!(
            classify_plugin_menu_update(&old, &new),
            MenuUpdate::Properties
        );
        new[0].label.push('…');
        assert_eq!(
            classify_plugin_menu_update(&old, &new),
            MenuUpdate::Properties
        );
        new[0].location = "structure".into();
        assert_eq!(classify_plugin_menu_update(&old, &new), MenuUpdate::Rebuild);
        assert_eq!(classify_plugin_menu_update(&old, &[]), MenuUpdate::Rebuild);
    }

    #[test]
    fn native_menu_updates_call_the_enabled_setter_for_each_changed_row() {
        let row = |enabled| PluginMenuItemInput {
            id: "search.pubchem".into(),
            location: "tools".into(),
            label: "Search PubChem".into(),
            core_routed: true,
            enabled,
            separator_before: false,
        };
        let old = [row(false), row(true), row(true)];
        let new = [row(true), row(false), row(true)];
        let mut calls = Vec::new();
        update_plugin_menu_properties(
            &old,
            &new,
            |section| {
                assert_eq!(section, "tools");
                Ok(old
                    .iter()
                    .enumerate()
                    .map(|(i, row)| (row.id.clone(), i))
                    .collect())
            },
            |position, enabled| {
                calls.push((*position, enabled));
                Ok(())
            },
            |_, _| panic!("Enabled changes do not rename items"),
        )
        .unwrap();
        assert_eq!(calls, [(1, false), (0, true)]);
    }

    #[test]
    fn partial_plugin_menu_failure_rebuilds_with_the_requested_items_on_a_toolbar_update() {
        let row = |id: &str, enabled| PluginMenuItemInput {
            id: id.into(),
            location: "tools".into(),
            label: id.into(),
            core_routed: true,
            enabled,
            separator_before: false,
        };
        let plugin_model = PluginNativeMenuItems(Mutex::new(vec![
            row("search.pubchem", true),
            row("search.reaxys", true),
        ]));
        let new = vec![row("search.pubchem", false), row("search.reaxys", false)];
        let needs_rebuild = AtomicBool::new(false);
        let mut native_enabled = [true, true];

        let result = plugin_model.apply_update(
            &app_handoff::State::default(),
            &needs_rebuild,
            new,
            |previous, next| {
                update_plugin_menu_properties(
                    previous,
                    next,
                    |_| {
                        Ok(previous
                            .iter()
                            .enumerate()
                            .map(|(i, row)| (row.id.clone(), i))
                            .collect())
                    },
                    |&position, enabled| {
                        if position == 0 {
                            return Err("setter failed".into());
                        }
                        native_enabled[position] = enabled;
                        Ok(())
                    },
                    |_, _| panic!("Enabled changes do not rename items"),
                )
            },
            |_| panic!("First update should use the in-place setters"),
        );
        assert_eq!(result, Err("setter failed".into()));
        assert_eq!(native_enabled, [true, false]);

        let toolbars = (Vec::new(), ViewMenuState::default());
        let view = ViewMenuState {
            rulers_visible: false,
            ..toolbars.1
        };
        apply_menu_update(
            &needs_rebuild,
            classify_toolbars_menu_update(&toolbars, &toolbars.0, view),
            || panic!("An in-place update cannot repair the stale native state"),
            || {
                let items = plugin_model.0.lock().unwrap();
                native_enabled = [items[0].enabled, items[1].enabled];
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(native_enabled, [false, false]);
        assert!(!needs_rebuild.load(Ordering::Relaxed));
    }

    #[test]
    fn toolbars_menu_pushes_rebuild_only_on_structural_change() {
        let entry = |id: &str, visible: bool| ToolbarMenuEntry {
            toolset_id: id.to_string(),
            title: id.to_string(),
            visible,
        };
        let view = ViewMenuState::default();
        let previous = (
            vec![entry("core.main", true), entry("core.art", false)],
            view,
        );
        assert_eq!(
            classify_toolbars_menu_update(&previous, &previous.0, view),
            MenuUpdate::Unchanged
        );
        assert_eq!(
            classify_toolbars_menu_update(
                &previous,
                &[entry("core.main", true), entry("core.art", true)],
                view
            ),
            MenuUpdate::Properties
        );
        assert_eq!(
            classify_toolbars_menu_update(
                &previous,
                &previous.0,
                ViewMenuState {
                    rulers_visible: false,
                    ..view
                }
            ),
            MenuUpdate::Properties
        );
        assert_eq!(
            classify_toolbars_menu_update(&previous, &[entry("core.main", true)], view),
            MenuUpdate::Rebuild
        );
        assert_eq!(
            classify_toolbars_menu_update(
                &previous,
                &previous.0,
                ViewMenuState {
                    has_multiple_document_tabs: true,
                    ..view
                }
            ),
            MenuUpdate::Properties
        );
        let mut renamed = previous.0.clone();
        renamed[1].title = "Art (renamed)".to_string();
        assert_eq!(
            classify_toolbars_menu_update(&previous, &renamed, view),
            MenuUpdate::Properties
        );
    }

    /// How often a quit ended the app handoff clicks, and the quit calls made before it first did.
    type EndedClicks = (usize, Vec<&'static str>);

    /// The quit flow's host, where the event loop never manages to end the app (a stuck main
    /// thread): `exit` is recorded and nothing else happens, so the watchdog is what ends it.
    #[derive(Clone)]
    struct StuckAppHost {
        has_document: bool,
        calls: std::sync::Arc<Mutex<Vec<&'static str>>>,
        /// When set, `exit` needs this "main thread" (it waits for the lock), as the real exit
        /// request is served by the event loop on the main thread.
        main_thread: Option<std::sync::Arc<Mutex<()>>>,
        /// The reason the watchdog was given, once it has fired.
        forced_reason: std::sync::Arc<Mutex<Option<QuitReason>>>,
        /// How often the app handoff menu clicks were ended, and the calls made before the first.
        ended_clicks: std::sync::Arc<Mutex<Option<EndedClicks>>>,
    }

    impl StuckAppHost {
        fn new(has_document: bool) -> Self {
            Self {
                has_document,
                calls: std::sync::Arc::new(Mutex::new(Vec::new())),
                main_thread: None,
                forced_reason: std::sync::Arc::new(Mutex::new(None)),
                ended_clicks: std::sync::Arc::new(Mutex::new(None)),
            }
        }

        /// How often the handoff clicks were ended, and the calls made before they first were.
        fn ended_clicks(&self) -> Option<EndedClicks> {
            self.ended_clicks.lock().unwrap().clone()
        }

        fn needing_main_thread(main_thread: std::sync::Arc<Mutex<()>>) -> Self {
            Self {
                main_thread: Some(main_thread),
                ..Self::new(true)
            }
        }

        fn forced_reason(&self) -> Option<QuitReason> {
            *self.forced_reason.lock().unwrap()
        }

        fn calls(&self) -> Vec<&'static str> {
            self.calls.lock().unwrap().clone()
        }

        /// Polls (generously, so a loaded machine does not fail it) until `calls` has `count` entries.
        fn wait_for_calls(&self, count: usize) -> Vec<&'static str> {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while self.calls().len() < count && std::time::Instant::now() < deadline {
                thread::sleep(Duration::from_millis(5));
            }
            self.calls()
        }
    }

    impl QuitHost for StuckAppHost {
        fn ask_document_to_flush(&self) -> bool {
            self.calls.lock().unwrap().push("ask to flush");
            self.has_document
        }

        fn end_handoff_clicks(&self) {
            // Kept apart from `calls`, so the quit-order tests below keep their exact lists.
            let calls = self.calls();
            let mut ended = self.ended_clicks.lock().unwrap();
            let (count, _) = ended.get_or_insert((0, calls));
            *count += 1;
        }

        fn exit(&self) {
            self.calls.lock().unwrap().push("exit");
            if let Some(main_thread) = &self.main_thread {
                drop(main_thread.lock().unwrap());
            }
        }

        fn reply_to_appkit_termination(&self, flow: &'static QuitFlow) {
            self.calls.lock().unwrap().push("reply YES");
            *flow.appkit_reply.lock().unwrap() = AppkitReplyState::Delivered;
        }

        fn force_exit(&self, _waited: Duration, reason: QuitReason) {
            *self.forced_reason.lock().unwrap() = Some(reason);
            self.calls.lock().unwrap().push("force exit");
        }
    }

    /// A quit flow of its own, so the app's `QUIT` and `APP_QUITTING` are untouched.
    fn test_quit_flow(flush_grace: Duration, exit_watchdog: Duration) -> &'static QuitFlow {
        let quitting: &'static AtomicBool = Box::leak(Box::new(AtomicBool::new(false)));
        Box::leak(Box::new(QuitFlow::new(
            quitting,
            flush_grace,
            exit_watchdog,
        )))
    }

    const NEVER: Duration = Duration::from_secs(3600);

    type QuitTestTask = Box<dyn FnOnce() + Send>;
    type QuitTestQueue = Arc<Mutex<Vec<QuitTestTask>>>;

    /// Injected clock and dispatch queues: no wall-clock wait is needed to expire a quit.
    #[derive(Clone)]
    struct ControlledQuitHost {
        app: StuckAppHost,
        timers: Arc<Mutex<Vec<(Duration, QuitTestTask)>>>,
        workers: QuitTestQueue,
        main: QuitTestQueue,
        capture_frames: Arc<dyn Fn() + Send + Sync>,
        drain: Arc<dyn Fn() + Send + Sync>,
    }

    impl ControlledQuitHost {
        fn new() -> Self {
            Self {
                app: StuckAppHost::new(true),
                timers: Default::default(),
                workers: Default::default(),
                main: Default::default(),
                capture_frames: Arc::new(|| {}),
                drain: Arc::new(|| {}),
            }
        }

        fn fire_timer(&self) {
            let (_, task) = self.timers.lock().unwrap().remove(0);
            task();
        }

        fn take_worker(&self) -> QuitTestTask {
            self.workers.lock().unwrap().remove(0)
        }

        fn emit_flush_request(&self) {
            self.take_worker()();
            let task = self.main.lock().unwrap().remove(0);
            task();
        }
    }

    impl QuitHost for ControlledQuitHost {
        fn ask_document_to_flush(&self) -> bool {
            let host = self.clone();
            self.dispatch_worker(move || {
                let capture = host.clone();
                host.main.lock().unwrap().push(Box::new(move || {
                    capture.app.ask_document_to_flush();
                }));
            });
            true
        }

        fn ask_document_to_prompt(&self, _request_id: u64) -> bool {
            self.app.calls.lock().unwrap().push("prompt");
            true
        }

        fn schedule_after(&self, wait: Duration, task: impl FnOnce() + Send + 'static) {
            self.app.calls.lock().unwrap().push("timer armed");
            self.timers.lock().unwrap().push((wait, Box::new(task)));
        }

        fn dispatch_worker(&self, task: impl FnOnce() + Send + 'static) {
            self.workers.lock().unwrap().push(Box::new(task));
        }

        fn drain_pending_position_writes(&self) {
            (self.capture_frames)();
            self.app.calls.lock().unwrap().push("dialogs settled");
            self.app.calls.lock().unwrap().push("drain positions");
            (self.drain)();
        }

        fn end_handoff_clicks(&self) {
            self.app.end_handoff_clicks();
        }

        fn exit(&self) {
            self.app.exit();
        }

        fn reply_to_appkit_termination(&self, flow: &'static QuitFlow) {
            self.app.reply_to_appkit_termination(flow);
        }

        fn force_exit(&self, waited: Duration, reason: QuitReason) {
            self.app.force_exit(waited, reason);
        }
    }

    /// File > Exit, Cmd+Q, the Dock and system termination all commit a quit without closing the
    /// document window, and the document flush runs before the exit's `shutdown`. Each committed
    /// quit ends the handoff menu clicks first, as the window close does; a save prompt still
    /// waiting for its answer does not, since it can be cancelled.
    #[test]
    fn a_committed_quit_ends_handoff_clicks_before_the_document_flush() {
        let grace = Duration::from_secs(3);
        let watchdog = Duration::from_secs(10);

        // Menu quit with the save prompt off, the Windows and Linux window close among them.
        let flow = test_quit_flow(grace, watchdog);
        let host = ControlledQuitHost::new();
        request_quit_with(flow, &host, false);
        assert_eq!(host.app.ended_clicks(), Some((1, vec![])));
        host.emit_flush_request();
        assert_eq!(host.app.calls(), ["timer armed", "ask to flush"]);

        // macOS Dock, AppleScript or logout termination.
        let flow = test_quit_flow(grace, watchdog);
        let host = ControlledQuitHost::new();
        assert!(request_appkit_quit_with(flow, &host));
        assert_eq!(host.app.ended_clicks(), Some((1, vec![])));

        // Save prompt: shown, nothing ends; answered with quit, the clicks end before the flush.
        let flow = test_quit_flow(grace, watchdog);
        let host = ControlledQuitHost::new();
        let id = request_prompted_quit_with(flow, &host).unwrap();
        assert_eq!(host.app.ended_clicks(), None);
        assert!(resume_prompted_quit_with(flow, &host, id));
        assert_eq!(
            host.app.ended_clicks(),
            Some((1, vec!["prompt", "timer armed"]))
        );

        // A prompt the window never answers: its grace decides the quit.
        let flow = test_quit_flow(grace, watchdog);
        let host = ControlledQuitHost::new();
        request_prompted_quit_with(flow, &host).unwrap();
        host.fire_timer();
        assert_eq!(
            host.app.ended_clicks(),
            Some((1, vec!["prompt", "timer armed"]))
        );
        assert!(host.app.calls().contains(&"exit"));
    }

    /// The operating system's session end asks the document to flush directly, on Windows and
    /// Linux alike, so the flush request itself ends the handoff clicks for the quit. That no click
    /// arms during a quit is a real race test
    /// (`app_handoff::tests::launch_race::a_click_arming_while_a_quit_commits_does_not_survive_it`).
    #[test]
    fn the_session_end_flush_ends_handoff_clicks() {
        let lib = include_str!("lib.rs");
        let flush = lib
            .split("fn request_document_quit_flush<R: Runtime>(")
            .nth(1)
            .and_then(|rest| rest.split("\n}\n").next())
            .unwrap();
        let discard = flush
            .find("app_handoff::State>()")
            .expect("the session-end flush ends the handoff clicks");
        assert!(
            discard < flush.find("get_webview_window").unwrap(),
            "{flush}"
        );
        for file in ["windows_session_end.rs", "linux_session_end.rs"] {
            let source = match file {
                "windows_session_end.rs" => include_str!("windows_session_end.rs"),
                _ => include_str!("linux_session_end.rs"),
            };
            assert!(source.contains("request_document_quit_flush("), "{file}");
        }
        assert!(flush.contains("handoff.end_for_quit();"), "{flush}");
    }

    fn queue_test_layout_frame(
        writer: &dialog_windows::PositionWriteWorker,
        path: PathBuf,
        frame: MainWindowGeometry,
        before_write: impl FnOnce() + Send + 'static,
    ) {
        let read_path = path.clone();
        queue_toolset_layout_update_with(
            writer,
            move || toolset_layout_state_from_read(read_optional_file(&read_path)),
            move |layout| {
                update_main_window_geometry(
                    &mut layout.main_window,
                    MainWindowGeometryUpdate::SaveFrame,
                    Some(frame),
                );
            },
            move |layout| {
                before_write();
                let contents = serde_json::to_string_pretty(layout).unwrap();
                write_file_atomic(&path, &contents)
            },
        )
        .unwrap();
    }

    #[test]
    fn main_window_reopen_uses_latest_frame_while_disk_write_is_pending() {
        let writer = dialog_windows::PositionWriteWorker::default();
        let path = std::env::temp_dir().join(format!(
            "chemdraft-reopen-frame-{}.json",
            std::process::id()
        ));
        let old = MainWindowGeometry {
            x: 100.0,
            y: 100.0,
            width: 900.0,
            height: 640.0,
            maximized: false,
        };
        let moved = MainWindowGeometry {
            x: 200.0,
            height: 700.0,
            ..old
        };
        queue_test_layout_frame(&writer, path.clone(), old, || {});
        writer.drain();

        let read_disk = || {
            toolset_layout_state_from_read(read_optional_file(&path))
                .unwrap()
                .main_window
        };
        let mut latest = LatestMainWindowGeometry::default();
        assert_eq!(latest.for_restore(read_disk), Some(old));
        latest.record(MainWindowGeometryUpdate::MarkMaximized, None);
        assert_eq!(
            latest.for_restore(read_disk),
            Some(MainWindowGeometry {
                maximized: true,
                ..old
            })
        );

        let (started, starting) = mpsc::channel();
        let (release, blocked) = mpsc::channel();
        latest.record(MainWindowGeometryUpdate::SaveFrame, Some(moved));
        queue_test_layout_frame(&writer, path.clone(), moved, move || {
            started.send(()).unwrap();
            blocked.recv().unwrap();
        });
        starting.recv_timeout(Duration::from_secs(2)).unwrap();
        assert_eq!(read_disk(), Some(old));
        assert_eq!(
            latest.for_restore(|| panic!("cached restore must skip disk")),
            Some(moved)
        );
        release.send(()).unwrap();
        writer.drain();
        assert_eq!(read_disk(), Some(moved));
        fs::remove_file(path).unwrap();
    }

    #[test]
    fn moved_and_resized_events_during_quit_drain_cannot_block_the_deadline() {
        // Exercise the handler used by Builder::on_window_event with real Tauri events and the
        // real serial/tracked layout writer, rather than making QuitHost::drain itself stall.
        for appkit in [true, false] {
            for expire in [true, false] {
                let flow = test_quit_flow(QUIT_FLUSH_GRACE, EXIT_WATCHDOG);
                let mut host = ControlledQuitHost::new();
                let writer = dialog_windows::PositionWriteWorker::default();
                let path = std::env::temp_dir().join(format!(
                    "chemdraft-quit-event-{}-{appkit}-{expire}.json",
                    std::process::id()
                ));
                let _ = fs::remove_file(&path);
                let capture_thread = thread::current().id();
                let old_frame = MainWindowGeometry {
                    x: 50.0,
                    y: 60.0,
                    width: 900.0,
                    height: 700.0,
                    maximized: false,
                };
                let final_frame = MainWindowGeometry {
                    x: 150.0,
                    ..old_frame
                };
                let moved = WindowEvent::Moved(tauri::PhysicalPosition::new(150, 60));
                let resized = WindowEvent::Resized(tauri::PhysicalSize::new(900, 700));
                let (started, starting) = mpsc::channel();
                let (release, blocked) = mpsc::channel();
                assert!(on_main_window_geometry_event_with(flow, &moved, || {
                    queue_test_layout_frame(&writer, path.clone(), old_frame, move || {
                        started.send(thread::current().id()).unwrap();
                        blocked.recv().unwrap(); // A filesystem write that cannot finish yet.
                    });
                }));
                assert_ne!(
                    starting.recv_timeout(Duration::from_secs(2)).unwrap(),
                    capture_thread
                );

                let final_writer = writer.clone();
                let final_path = path.clone();
                host.capture_frames = Arc::new(move || {
                    queue_test_layout_frame(&final_writer, final_path.clone(), final_frame, || {});
                });
                let drain_writer = writer.clone();
                let (draining, drain_started) = mpsc::channel();
                host.drain = Arc::new(move || {
                    draining.send(()).unwrap();
                    drain_writer.drain();
                });
                if appkit {
                    assert!(request_appkit_quit_with(flow, &host));
                } else {
                    request_quit_with(flow, &host, false);
                }
                host.emit_flush_request();
                complete_quit_flush_with(flow, &host, QuitReason::FlushConfirmed);
                // Final frame capture queues behind the stalled write before the drain joins it.
                let drain = thread::spawn(host.take_worker());
                drain_started.recv_timeout(Duration::from_secs(2)).unwrap();
                assert!(flow.requested.load(Ordering::SeqCst));
                assert!(!flow.quitting.load(Ordering::SeqCst));
                assert!(!drain.is_finished());

                for event in [&moved, &resized] {
                    assert!(on_main_window_geometry_event_with(flow, event, || {
                        panic!("A queued quit-time event must not enter geometry persistence");
                    }));
                }
                // This thread can still deliver the OS reply while the real writer is stalled.
                if expire {
                    host.fire_timer();
                    assert!(flow.quitting.load(Ordering::SeqCst));
                    assert_eq!(
                        host.app.calls().last(),
                        Some(&if appkit { "reply YES" } else { "exit" })
                    );
                    if !appkit {
                        host.fire_timer();
                        assert_eq!(host.app.calls().last(), Some(&"force exit"));
                    }
                    assert!(!drain.is_finished());
                }
                release.send(()).unwrap();
                drain.join().unwrap();
                let saved = toolset_layout_state_from_read(read_optional_file(&path)).unwrap();
                assert_eq!(saved.main_window, Some(final_frame));
                if !expire {
                    assert_eq!(
                        host.app.calls().last(),
                        Some(&if appkit { "reply YES" } else { "exit" })
                    );
                    host.fire_timer(); // Late deadline cannot reply YES a second time.
                }
                if appkit {
                    assert_eq!(
                        host.app
                            .calls()
                            .iter()
                            .filter(|&&call| call == "reply YES")
                            .count(),
                        1
                    );
                }
                fs::remove_file(path).unwrap();
            }
        }
    }

    #[test]
    fn queued_layout_read_failure_never_mutates_or_overwrites_the_file() {
        let writer = dialog_windows::PositionWriteWorker::default();
        let mutated = Arc::new(AtomicBool::new(false));
        let overwritten = Arc::new(AtomicBool::new(false));
        let mutation = mutated.clone();
        let overwrite = overwritten.clone();
        queue_toolset_layout_update_with(
            &writer,
            || Err("The saved layout is unreadable".into()),
            move |_| mutation.store(true, Ordering::SeqCst),
            move |_| {
                overwrite.store(true, Ordering::SeqCst);
                Ok(())
            },
        )
        .unwrap();
        writer.drain();
        assert!(!mutated.load(Ordering::SeqCst));
        assert!(!overwritten.load(Ordering::SeqCst));
    }

    #[test]
    fn quit_deadline_precedes_the_flush_and_dialogs_settle_after_confirmation() {
        let flow = test_quit_flow(QUIT_FLUSH_GRACE, EXIT_WATCHDOG);
        let host = ControlledQuitHost::new();
        assert!(request_appkit_quit_with(flow, &host)); // TerminateLater
        assert_eq!(host.app.calls(), ["timer armed"]);
        assert_eq!(host.timers.lock().unwrap()[0].0, QUIT_FLUSH_GRACE);
        host.emit_flush_request();
        assert_eq!(host.app.calls(), ["timer armed", "ask to flush"]);
        complete_quit_flush_with(flow, &host, QuitReason::FlushConfirmed);
        assert!(!flow.quitting.load(Ordering::SeqCst));
        host.take_worker()();
        assert_eq!(
            host.app.calls(),
            [
                "timer armed",
                "ask to flush",
                "dialogs settled",
                "drain positions",
                "reply YES"
            ]
        );
        host.fire_timer();
        assert_eq!(
            host.app
                .calls()
                .iter()
                .filter(|&&call| call == "reply YES")
                .count(),
            1
        );
    }

    #[test]
    fn stalled_position_writer_cannot_hold_appkit_reply_or_windows_watchdog() {
        for appkit in [true, false] {
            let flow = test_quit_flow(QUIT_FLUSH_GRACE, EXIT_WATCHDOG);
            let mut host = ControlledQuitHost::new();
            let (entered, entering) = mpsc::channel();
            let (release, blocked) = mpsc::channel();
            let blocked = Mutex::new(blocked);
            host.drain = Arc::new(move || {
                entered.send(()).unwrap();
                // This writer cannot finish until after the deadline and watchdog assertions.
                blocked.lock().unwrap().recv().unwrap();
            });
            if appkit {
                assert!(request_appkit_quit_with(flow, &host));
            } else {
                request_quit_with(flow, &host, false); // Windows document close
            }
            assert_eq!(host.app.calls(), ["timer armed"]);
            host.emit_flush_request();
            complete_quit_flush_with(flow, &host, QuitReason::FlushConfirmed);
            let drain = thread::spawn(host.take_worker());
            entering.recv_timeout(Duration::from_secs(2)).unwrap();
            assert!(!drain.is_finished());
            host.fire_timer();
            assert!(flow.quitting.load(Ordering::SeqCst));
            if appkit {
                assert_eq!(host.app.calls().last(), Some(&"reply YES"));
                assert!(!flow.watchdog_armed.load(Ordering::SeqCst));
            } else {
                assert_eq!(host.app.calls().last(), Some(&"exit"));
                assert_eq!(host.timers.lock().unwrap()[0].0, EXIT_WATCHDOG);
                host.fire_timer();
                assert_eq!(host.app.calls().last(), Some(&"force exit"));
                assert_eq!(host.app.forced_reason(), Some(QuitReason::GraceExpired));
            }
            assert!(!drain.is_finished());
            release.send(()).unwrap();
            drain.join().unwrap();
            if appkit {
                assert_eq!(
                    host.app
                        .calls()
                        .iter()
                        .filter(|&&call| call == "reply YES")
                        .count(),
                    1
                );
            }
        }
    }

    #[test]
    fn opt_in_system_quits_flush_then_reply_without_a_prompt() {
        for reason in [*b"logo", *b"rlgo", *b"rest", *b"shut", *b"rrst", *b"rsdn"] {
            assert_eq!(
                appkit_quit_decision(true, true, false, false, u32::from_be_bytes(reason)),
                AppkitQuitDecision::DeferReply
            );
            let flow = test_quit_flow(QUIT_FLUSH_GRACE, EXIT_WATCHDOG);
            let host = ControlledQuitHost::new();
            assert!(request_appkit_quit_with(flow, &host));
            host.emit_flush_request();
            complete_quit_flush_with(flow, &host, QuitReason::FlushConfirmed);
            host.take_worker()();
            assert_eq!(
                host.app.calls(),
                [
                    "timer armed",
                    "ask to flush",
                    "dialogs settled",
                    "drain positions",
                    "reply YES"
                ]
            );
            host.fire_timer();
            assert_eq!(host.app.calls().last(), Some(&"reply YES"));
        }
    }

    #[test]
    fn ordinary_opt_in_quit_keeps_its_prompt_and_system_quit_retires_it() {
        assert_eq!(
            appkit_quit_decision(true, true, false, false, 0),
            AppkitQuitDecision::Prompt
        );
        let flow = test_quit_flow(QUIT_FLUSH_GRACE, EXIT_WATCHDOG);
        let host = ControlledQuitHost::new();
        let id = request_prompted_quit_with(flow, &host).unwrap();
        assert!(acknowledge_quit_prompt(flow, id, true));
        host.fire_timer();
        assert_eq!(host.app.calls(), ["prompt", "timer armed"]);
        assert!(!flow.quitting.load(Ordering::SeqCst));
        assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Cancelled);
        let id = request_prompted_quit_with(flow, &host).unwrap();
        assert!(acknowledge_quit_prompt(flow, id, true));
        assert!(request_appkit_quit_with(flow, &host));
        assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Committed);
        assert!(!resume_prompted_quit_with(flow, &host, id));
        host.fire_timer(); // The superseded prompt's timer cannot decide the quit.
        assert!(!flow.quitting.load(Ordering::SeqCst));
        host.emit_flush_request();
        complete_quit_flush_with(flow, &host, QuitReason::FlushConfirmed);
        host.take_worker()();
        assert_eq!(host.app.calls().last(), Some(&"reply YES"));
    }

    #[test]
    fn visible_prompt_pauses_grace_without_blocking_save_as_or_utility_suspension() {
        let flow = test_quit_flow(Duration::from_millis(400), Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        assert!(!acknowledge_quit_prompt(flow, 1, true));
        let id = request_prompted_quit_with(flow, &host).unwrap();
        assert!(!acknowledge_quit_prompt(flow, id, false));
        assert!(lock_window_creation_with(flow).is_ok());
        assert!(acknowledge_quit_prompt(flow, id, true));
        assert!(acknowledge_quit_prompt(flow, id, true));
        assert!(prompt_waits_for_user(flow));
        assert!(request_prompted_quit_with(flow, &host).is_none());
        assert!(lock_window_creation_with(flow).is_ok());
        thread::sleep(Duration::from_millis(600));
        assert_eq!(host.calls(), ["ask to flush"]);
        assert!(!flow.quitting.load(Ordering::SeqCst));
        assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Cancelled);
        assert!(!prompt_waits_for_user(flow));
        assert!(lock_window_creation_with(flow).is_ok());
    }

    #[test]
    fn cancel_then_new_quit_ignores_old_cancel_ack_and_timer() {
        let flow = test_quit_flow(Duration::from_millis(400), Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        let first = request_prompted_quit_with(flow, &host).unwrap();
        assert!(acknowledge_quit_prompt(flow, first, true));
        assert_eq!(cancel_quit_with(flow, first), QuitCancelOutcome::Cancelled);
        // A lost cancellation reply may be retried, but must never affect a newer request.
        assert_eq!(cancel_quit_with(flow, first), QuitCancelOutcome::Cancelled);
        let next = request_prompted_quit_with(flow, &host).unwrap();
        assert_eq!(cancel_quit_with(flow, first), QuitCancelOutcome::Superseded);
        assert!(!acknowledge_quit_prompt(flow, first, true));
        assert!(acknowledge_quit_prompt(flow, next, true));
        thread::sleep(Duration::from_millis(600));
        assert!(!flow.quitting.load(Ordering::SeqCst));
    }

    #[test]
    fn stalled_flush_after_save_or_discard_is_bounded_and_arms_one_watchdog() {
        for _choice in ["Save", "Discard"] {
            let flow = test_quit_flow(Duration::from_millis(400), Duration::from_millis(20));
            let host = StuckAppHost::new(true);
            let id = request_prompted_quit_with(flow, &host).unwrap();
            assert!(acknowledge_quit_prompt(flow, id, true));
            assert!(resume_prompted_quit_with(flow, &host, id));
            assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Committed);
            assert!(!resume_prompted_quit_with(flow, &host, id));
            assert!(lock_window_creation_with(flow).is_err());
            assert_eq!(
                host.wait_for_calls(3),
                ["ask to flush", "exit", "force exit"]
            );
            assert!(flow.watchdog_armed.load(Ordering::SeqCst));
        }
    }

    #[test]
    fn unanswered_opt_in_window_still_quits() {
        let flow = test_quit_flow(Duration::from_millis(400), Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        request_prompted_quit_with(flow, &host);
        assert_eq!(
            host.wait_for_calls(3),
            ["ask to flush", "exit", "force exit"]
        );
    }

    #[test]
    fn quit_prompt_commands_and_capabilities_are_document_only() {
        assert!(authorize_quit_window("main").is_ok());
        for label in [
            "preferences",
            "toolset-bonds",
            "spin3d-debugger",
            "plugin-panel-x",
        ] {
            assert!(authorize_quit_window(label).is_err());
        }
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/quit-prompt.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        let default = include_str!("../capabilities/default.json");
        for permission in [
            "allow-cancel-quit",
            "allow-quit-prompt-showing",
            "allow-prepare-quit-prompt",
            "allow-resume-quit-after-prompt",
            "allow-confirm-prompted-quit",
            "allow-set-quit-prompt-enabled",
        ] {
            assert!(!default.contains(permission));
        }
    }

    #[test]
    fn session_end_joins_an_existing_flush_and_ignores_unmatched_acknowledgements() {
        for prompted in [false, true] {
            let flow = test_quit_flow(NEVER, NEVER);
            let host = ControlledQuitHost::new();
            let request_id = if prompted {
                let id = request_prompted_quit_with(flow, &host).unwrap();
                assert!(resume_prompted_quit_with(flow, &host, id));
                id
            } else {
                let (id, started) = flow.begin_flush(None);
                assert!(started);
                id
            };
            assert_eq!(flow.begin_flush(None), (request_id, false));
            assert!(!flow.confirm_flush(request_id + 1));
            assert!(!flow.flush_confirmed(request_id));
            assert!(flow.confirm_flush(request_id));
            assert!(!flow.confirm_flush(request_id));
            assert!(flow.flush_confirmed(request_id));
            assert_eq!(flow.begin_flush(None), (request_id, false));
        }
    }

    #[test]
    fn session_end_requests_a_fresh_flush_after_an_emit_failure() {
        let flow = test_quit_flow(NEVER, NEVER);
        let mut failed_id = 0;
        assert_eq!(
            flow.request_flush(|id| {
                failed_id = id;
                Err("emit failed")
            }),
            Err("emit failed")
        );
        let mut emitted_id = 0;
        let id = flow
            .request_flush(|id| {
                emitted_id = id;
                Ok::<(), &str>(())
            })
            .unwrap();
        assert_eq!(emitted_id, id);
        assert_ne!(id, failed_id);
        assert!(!flow.confirm_flush(failed_id));
        assert!(flow.confirm_flush(id));
    }

    #[test]
    fn session_end_watchdog_forces_exit_only_if_the_flush_stalls() {
        let host = StuckAppHost::new(true);
        let (disarm, watchdog) = mpsc::channel();
        windows_session_end::watch_flush(watchdog, Duration::ZERO, &host);
        assert_eq!(host.calls(), ["force exit"]);
        assert_eq!(host.forced_reason(), Some(QuitReason::GraceExpired));
        drop(disarm);

        let host = StuckAppHost::new(true);
        let (disarm, watchdog) = mpsc::channel();
        drop(disarm);
        windows_session_end::watch_flush(watchdog, Duration::ZERO, &host);
        assert!(host.calls().is_empty());
    }

    #[test]
    fn appkit_quit_checks_platform_preference_and_pending_reply() {
        for reason in [0, u32::from_be_bytes(*b"quit")] {
            assert_eq!(
                appkit_quit_decision(true, false, false, false, reason),
                AppkitQuitDecision::DeferReply
            );
            assert_eq!(
                appkit_quit_decision(true, true, false, false, reason),
                AppkitQuitDecision::Prompt
            );
            assert_eq!(
                appkit_quit_decision(true, true, false, true, reason),
                AppkitQuitDecision::WaitForReply
            );
            assert_eq!(
                appkit_quit_decision(true, false, false, true, reason),
                AppkitQuitDecision::WaitForReply
            );
            for enabled in [false, true] {
                for pending in [false, true] {
                    assert_eq!(
                        appkit_quit_decision(true, enabled, true, pending, reason),
                        if pending {
                            AppkitQuitDecision::WaitForReply
                        } else {
                            AppkitQuitDecision::TerminateNow
                        }
                    );
                    assert_eq!(
                        appkit_quit_decision(false, enabled, false, pending, reason),
                        AppkitQuitDecision::TerminateNow
                    );
                }
            }
        }
        for reason in [*b"logo", *b"rlgo", *b"rest", *b"shut", *b"rrst", *b"rsdn"] {
            assert_eq!(
                appkit_quit_decision(true, false, false, false, u32::from_be_bytes(reason)),
                AppkitQuitDecision::DeferReply
            );
            assert_eq!(
                appkit_quit_decision(true, false, false, true, u32::from_be_bytes(reason)),
                AppkitQuitDecision::WaitForReply
            );
            assert_eq!(
                appkit_quit_decision(true, true, false, false, u32::from_be_bytes(reason)),
                AppkitQuitDecision::DeferReply
            );
        }
    }

    #[test]
    fn appkit_quit_replies_once_on_confirmation() {
        let flow = test_quit_flow(NEVER, NEVER);
        let host = StuckAppHost::new(true);
        request_appkit_quit_with(flow, &host);
        // A duplicate delegate callback reuses the pending handshake and flush.
        for _ in 0..2 {
            assert_eq!(
                appkit_quit_decision(
                    true,
                    false,
                    flow.quitting.load(Ordering::SeqCst),
                    flow.appkit_reply.lock().unwrap().awaiting_delivery(),
                    0
                ),
                AppkitQuitDecision::WaitForReply
            );
            request_appkit_quit_with(flow, &host);
            assert_eq!(host.calls(), ["ask to flush"]);
        }
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        expire_quit_flush_with(flow, &host);
        assert_eq!(host.calls(), ["ask to flush", "reply YES"]);
        assert!(!flow.watchdog_armed.load(Ordering::SeqCst));
        assert!(!should_flush_exit_request(
            true,
            None,
            flow.quitting.load(Ordering::SeqCst)
        ));
        assert_eq!(
            appkit_quit_decision(
                true,
                false,
                flow.quitting.load(Ordering::SeqCst),
                flow.appkit_reply.lock().unwrap().awaiting_delivery(),
                0
            ),
            AppkitQuitDecision::TerminateNow
        );
    }

    #[test]
    fn appkit_quit_replies_once_on_timeout_and_ignores_late_confirmation() {
        let flow = test_quit_flow(NEVER, NEVER);
        let host = StuckAppHost::new(true);
        request_appkit_quit_with(flow, &host);
        assert_eq!(host.calls(), ["ask to flush"]);
        // Fire the production timeout callback without waiting on a clock.
        expire_quit_flush_with(flow, &host);
        expire_quit_flush_with(flow, &host);
        // A renderer finishing after the deadline must not reply again or post an exit.
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        assert_eq!(host.calls(), ["ask to flush", "reply YES"]);
        assert!(!flow.watchdog_armed.load(Ordering::SeqCst));
        assert_eq!(
            appkit_quit_decision(
                true,
                false,
                flow.quitting.load(Ordering::SeqCst),
                flow.appkit_reply.lock().unwrap().awaiting_delivery(),
                0
            ),
            AppkitQuitDecision::TerminateNow
        );
    }

    #[test]
    fn appkit_confirmation_and_timeout_race_for_one_reply() {
        let flow = test_quit_flow(NEVER, NEVER);
        let host = StuckAppHost::new(true);
        assert!(request_appkit_quit_with(flow, &host));
        let start = Arc::new(std::sync::Barrier::new(3));
        let workers: Vec<_> = [QuitReason::FlushConfirmed, QuitReason::GraceExpired]
            .into_iter()
            .map(|reason| {
                let host = host.clone();
                let start = start.clone();
                thread::spawn(move || {
                    start.wait();
                    quit_now_with(flow, &host, reason);
                })
            })
            .collect();
        start.wait();
        for worker in workers {
            worker.join().unwrap();
        }
        assert_eq!(host.calls(), ["ask to flush", "reply YES"]);
        assert!(flow.quitting.load(Ordering::SeqCst));
    }

    #[test]
    fn appkit_quit_reuses_an_existing_menu_flush() {
        let flow = test_quit_flow(NEVER, NEVER);
        let host = StuckAppHost::new(true);
        request_quit_with(flow, &host, true);
        assert!(request_appkit_quit_with(flow, &host));
        request_quit_with(flow, &host, true);
        assert_eq!(host.calls(), ["ask to flush"]);
        assert!(!flow.quitting.load(Ordering::SeqCst));
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        assert_eq!(host.calls(), ["ask to flush", "reply YES"]);
    }

    #[test]
    fn appkit_quit_without_a_document_replies_once() {
        let flow = test_quit_flow(NEVER, NEVER);
        let host = StuckAppHost::new(false);
        assert!(request_appkit_quit_with(flow, &host));
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        assert_eq!(host.wait_for_calls(2), ["ask to flush", "reply YES"]);
    }

    #[test]
    fn appkit_failed_dispatch_uses_native_fallback_and_delivers_exactly_once() {
        let flow = test_quit_flow(NEVER, NEVER);
        *flow.appkit_reply.lock().unwrap() = AppkitReplyState::Claimed;
        let primary_task = Mutex::new(None);
        let fallback_task = Mutex::new(None);
        let replies = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let delivered = replies.clone();
        let result = dispatch_appkit_reply_with(
            flow,
            false,
            |task| {
                // Even a dispatcher that retains a task before failing cannot double-reply.
                *primary_task.lock().unwrap() = Some(task);
                Err("event proxy closed")
            },
            |task| *fallback_task.lock().unwrap() = Some(task),
            move || {
                delivered.fetch_add(1, Ordering::SeqCst);
            },
        );
        assert_eq!(result, Err("event proxy closed"));
        assert_eq!(
            *flow.appkit_reply.lock().unwrap(),
            AppkitReplyState::Claimed
        );
        assert!(flow.appkit_reply.lock().unwrap().awaiting_delivery());
        assert_eq!(replies.load(Ordering::SeqCst), 0);

        let host = StuckAppHost::new(true);
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        expire_quit_flush_with(flow, &host);
        assert!(host.calls().is_empty());

        let fallback = fallback_task.into_inner().unwrap().unwrap();
        fallback();
        fallback();
        primary_task.into_inner().unwrap().unwrap()();
        assert_eq!(replies.load(Ordering::SeqCst), 1);
        assert_eq!(
            *flow.appkit_reply.lock().unwrap(),
            AppkitReplyState::Delivered
        );
        assert!(!flow.appkit_reply.lock().unwrap().awaiting_delivery());
    }

    #[test]
    fn appkit_reply_on_main_thread_delivers_without_dispatch() {
        let flow = test_quit_flow(NEVER, NEVER);
        *flow.appkit_reply.lock().unwrap() = AppkitReplyState::Claimed;
        let replies = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let delivered = replies.clone();
        assert_eq!(
            dispatch_appkit_reply_with(
                flow,
                true,
                |_| -> Result<(), ()> { panic!("already on the main thread") },
                |_| panic!("already on the main thread"),
                move || {
                    delivered.fetch_add(1, Ordering::SeqCst);
                },
            ),
            Ok(())
        );
        assert_eq!(replies.load(Ordering::SeqCst), 1);
        assert_eq!(
            *flow.appkit_reply.lock().unwrap(),
            AppkitReplyState::Delivered
        );
    }

    #[test]
    fn appkit_quit_does_not_defer_an_already_decided_menu_exit() {
        let flow = test_quit_flow(NEVER, NEVER);
        let host = StuckAppHost::new(true);
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        assert!(!request_appkit_quit_with(flow, &host));
        assert_eq!(host.calls(), ["exit"]);
    }

    #[test]
    fn a_requested_quit_only_asks_for_the_flush_until_it_is_confirmed() {
        let flow = test_quit_flow(NEVER, Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        request_quit_with(flow, &host, false);
        thread::sleep(Duration::from_millis(300));
        // Nothing is decided and no watchdog runs while the document has not answered.
        assert_eq!(host.calls(), ["ask to flush"]);
        assert!(!flow.quitting.load(Ordering::SeqCst));
        assert!(!flow.watchdog_armed.load(Ordering::SeqCst));
    }

    #[test]
    fn a_confirmed_flush_quits_and_the_watchdog_ends_an_app_that_does_not_exit() {
        let flow = test_quit_flow(NEVER, Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        request_quit_with(flow, &host, false);
        // quit_after_flush: the session is written
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        assert!(flow.quitting.load(Ordering::SeqCst));
        assert!(flow.watchdog_armed.load(Ordering::SeqCst));
        assert_eq!(
            host.wait_for_calls(3),
            ["ask to flush", "exit", "force exit"]
        );
        assert_eq!(host.forced_reason(), Some(QuitReason::FlushConfirmed));
    }

    #[test]
    fn an_unanswered_flush_quits_after_its_grace() {
        // A grace long enough that preemption between the request and the first check cannot let it
        // run out first.
        let flow = test_quit_flow(Duration::from_millis(400), Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        request_quit_with(flow, &host, false);
        assert_eq!(host.calls(), ["ask to flush"]);
        assert_eq!(
            host.wait_for_calls(3),
            ["ask to flush", "exit", "force exit"]
        );
        assert_eq!(host.forced_reason(), Some(QuitReason::GraceExpired));
    }

    #[test]
    fn with_no_document_window_to_ask_the_quit_is_decided_at_once() {
        let flow = test_quit_flow(NEVER, Duration::from_millis(20));
        let host = StuckAppHost::new(false);
        request_quit_with(flow, &host, false);
        assert_eq!(host.calls(), ["ask to flush", "exit"]);
        assert_eq!(
            host.wait_for_calls(3),
            ["ask to flush", "exit", "force exit"]
        );
        assert_eq!(host.forced_reason(), Some(QuitReason::NoDocument));
    }

    #[test]
    fn repeated_closes_and_confirmations_ask_once_and_arm_one_watchdog() {
        let flow = test_quit_flow(NEVER, Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        request_quit_with(flow, &host, false);
        request_quit_with(flow, &host, false);
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        quit_now_with(flow, &host, QuitReason::FlushConfirmed);
        // Asked once, two exits (each confirmation asks the event loop again), one forced exit.
        let calls = host.wait_for_calls(4);
        thread::sleep(Duration::from_millis(200));
        let calls_later = host.calls();
        assert_eq!(calls, calls_later);
        assert_eq!(
            calls.iter().filter(|call| **call == "ask to flush").count(),
            1
        );
        assert_eq!(
            calls.iter().filter(|call| **call == "force exit").count(),
            1
        );
        // A quit is never cancelled: the flow stays requested and quitting.
        assert!(flow.requested.load(Ordering::SeqCst));
        assert!(flow.quitting.load(Ordering::SeqCst));
    }

    #[test]
    fn a_second_mac_quit_bypasses_the_flush_wait_without_asking_again() {
        let flow = test_quit_flow(NEVER, Duration::from_millis(20));
        let host = StuckAppHost::new(true);
        request_quit_with(flow, &host, true);
        assert_eq!(host.calls(), ["ask to flush"]);
        assert!(!flow.quitting.load(Ordering::SeqCst));
        request_quit_with(flow, &host, true);
        assert!(flow.quitting.load(Ordering::SeqCst));
        assert_eq!(
            host.wait_for_calls(3),
            ["ask to flush", "exit", "force exit"]
        );
        assert_eq!(host.forced_reason(), Some(QuitReason::RepeatedRequest));
    }

    #[test]
    fn mac_exit_requests_flush_until_quitting_but_do_not_intercept_restart() {
        for code in [None, Some(0)] {
            assert!(should_flush_exit_request(true, code, false));
            // The exit posted by quit_now must pass without requesting another flush.
            assert!(!should_flush_exit_request(true, code, true));
            // Windows keeps its existing exit handling, regardless of quit state.
            assert!(!should_flush_exit_request(false, code, false));
            assert!(!should_flush_exit_request(false, code, true));
        }
        assert!(!should_flush_exit_request(
            true,
            Some(tauri::RESTART_EXIT_CODE),
            false
        ));
    }

    #[test]
    fn the_watchdog_is_armed_before_the_exit_request_so_a_busy_main_thread_cannot_stop_it() {
        // The "main thread" is busy for the whole test, and here `exit` needs it, as the real exit
        // request is served there. The quit is decided on a worker (quit_after_flush is async), and
        // the watchdog must be armed before the exit request: asked first, the worker would wait in
        // `exit` for the busy thread and nothing would ever end the app.
        let main_thread = std::sync::Arc::new(Mutex::new(()));
        let busy = main_thread.lock().unwrap();
        let flow = test_quit_flow(NEVER, Duration::from_millis(20));
        let host = StuckAppHost::needing_main_thread(main_thread.clone());
        let worker = {
            let host = host.clone();
            thread::spawn(move || quit_now_with(flow, &host, QuitReason::FlushConfirmed))
        };
        // The forced exit happens while the worker is still stuck in `exit` and the main thread busy.
        assert_eq!(host.wait_for_calls(2), ["exit", "force exit"]);
        assert!(!worker.is_finished());
        assert!(flow.quitting.load(Ordering::SeqCst));
        drop(busy);
        worker.join().unwrap();
    }

    #[test]
    fn the_forced_exit_line_names_how_the_quit_was_decided() {
        let waited = Duration::from_secs(2);
        assert_eq!(
            forced_exit_message(QuitReason::FlushConfirmed, waited),
            "ChemDraft: forced exit after the session flush was confirmed; event loop did not exit within 2 s"
        );
        assert_eq!(
            forced_exit_message(QuitReason::GraceExpired, waited),
            "ChemDraft: forced exit after the flush grace expired (session flush not confirmed); event loop did not exit within 2 s"
        );
        assert_eq!(
            forced_exit_message(QuitReason::NoDocument, waited),
            "ChemDraft: forced exit with no document window to flush; event loop did not exit within 2 s"
        );
    }

    #[test]
    fn quit_after_flush_is_async_so_it_runs_off_the_main_thread() {
        // A sync command runs on the main thread: while a window build held it, the document's
        // answer waited too, and the quit started only at the 3 s grace (flush + 5 s to exit, as
        // measured). Tauri runs an async command on a worker. Lines are compared trimmed, so a CRLF
        // checkout matches and this test's own quoted text never does.
        let lines: Vec<&str> = include_str!("lib.rs").lines().map(str::trim).collect();
        let declared_async = lines
            .windows(2)
            .any(|pair| pair[0] == "#[tauri::command]" && pair[1] == "async fn quit_after_flush(");
        assert!(declared_async);
        assert!(lines.windows(2).any(|pair| {
            pair[0] == "#[tauri::command]" && pair[1] == "async fn save_document_session("
        }));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn single_instance_refuses_a_prompt_from_request_until_cancel_or_quit() {
        let flow = test_quit_flow(QUIT_FLUSH_GRACE, EXIT_WATCHDOG);
        let host = ControlledQuitHost::new();
        for cancel in [true, false] {
            assert!(!flow.refuses_macos_launch());
            let id = request_prompted_quit_with(flow, &host).unwrap();
            assert!(flow.refuses_macos_launch());
            assert!(acknowledge_quit_prompt(flow, id, true));
            assert!(flow.refuses_macos_launch());
            assert_eq!(cancel_quit_with(flow, 0), QuitCancelOutcome::Superseded);
            assert!(flow.refuses_macos_launch());
            assert!(
                !flow.in_progress(),
                "Save As must still be usable during the prompt"
            );
            if cancel {
                assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Cancelled);
                assert!(!flow.refuses_macos_launch());
            } else {
                assert!(resume_prompted_quit_with(flow, &host, id));
                assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Committed);
                assert!(flow.refuses_macos_launch());
            }
        }
    }

    #[test]
    fn single_instance_a_second_launch_while_quitting_opens_and_shows_nothing() {
        assert_eq!(
            second_launch_action(true, true),
            SecondLaunchAction::IgnoreWhileQuitting
        );
        assert_eq!(
            second_launch_action(true, false),
            SecondLaunchAction::IgnoreWhileQuitting
        );
        assert_eq!(
            second_launch_action(false, true),
            SecondLaunchAction::OpenAndShow
        );
        assert_eq!(
            second_launch_action(false, false),
            SecondLaunchAction::OpenOnly
        );
    }

    #[test]
    fn everything_the_quit_decision_touches_is_thread_safe() {
        // Checked at compile time: the flow's state, the handle that posts the exit request and that
        // the watchdog's force_exit reads state through, and the OCSR state it kills.
        fn send_sync<T: Send + Sync + 'static>() {}
        send_sync::<QuitFlow>();
        send_sync::<tauri::AppHandle<tauri::Wry>>();
        send_sync::<ocsr_engine::OcsrEngineState>();
        send_sync::<external_tools::ExternalToolsState>();
        send_sync::<naming_engine::NamingEngineState>();
    }

    #[test]
    fn window_creation_is_refused_once_a_quit_is_requested() {
        // Raises only the app's QUIT.requested, and puts it back (test-only: nothing in the app
        // clears it): no other test reads either quit flag.
        assert!(lock_window_creation().is_ok());
        QUIT.requested.store(true, Ordering::SeqCst);
        let refused = lock_window_creation().map(|_| ());
        QUIT.requested.store(false, Ordering::SeqCst);
        assert_eq!(refused, Err(QUITTING_WINDOW_REFUSAL.to_string()));
        assert!(lock_window_creation().is_ok());
    }

    #[test]
    fn single_instance_openable_document_paths_are_existing_chemdraft_cdxml_or_cdx_files() {
        let dir = std::env::temp_dir().join(format!("chemdraft-open-args-{}", std::process::id()));
        fs::create_dir_all(&dir).expect("temp dir");
        for name in ["a.chemdraft", "b.CDXML", "c.txt", "d.Cdx"] {
            fs::write(dir.join(name), "<CDXML/>").expect("fixture");
        }

        assert!(is_openable_document_path(&dir.join("a.chemdraft")));
        assert!(is_openable_document_path(&dir.join("b.CDXML")));
        assert!(!is_openable_document_path(&dir.join("c.txt")));
        assert!(is_openable_document_path(&dir.join("d.Cdx")));
        assert!(!is_openable_document_path(&dir.join("missing.cdxml")));
        assert!(!is_openable_document_path(&dir));

        let payload = open_document_payload_from_path(&dir.join("a.chemdraft")).expect("payload");
        assert_eq!(payload.display_name, "a.chemdraft");
        assert_eq!(payload.contents, "<CDXML/>");
        assert!(payload.bytes.is_none());
        assert!(serde_json::to_value(&payload)
            .unwrap()
            .get("bytes")
            .is_none());

        let binary = [b"VjCD0100".as_slice(), &[0xFF, 0x00, 0x80]].concat();
        for name in ["renamed.data", "binary.cdxml", "binary.cdx"] {
            let path = dir.join(name);
            fs::write(&path, &binary).expect("binary fixture");
            assert!(is_openable_document_path(&path));
            let payload = open_document_payload_from_path(&path).expect("binary payload");
            assert!(payload.contents.is_empty());
            assert_eq!(payload.bytes.as_deref(), Some(binary.as_slice()));
            let json = serde_json::to_value(&payload).expect("binary event serialization");
            assert_eq!(json["bytes"], serde_json::json!(binary));
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn layout_state_read_error_never_becomes_defaults() {
        // An absent file is not a failure: defaults are correct until the first save.
        let absent = toolset_layout_state_from_read(Ok(None)).expect("absent is not an error");
        assert_eq!(absent.toolsets.len(), 0);
        assert!(absent.main_window.is_none());

        // Unparseable content falls back to defaults so the next save can repair the file. Writes
        // are atomic, so this is genuinely bad content rather than a half-written one.
        let corrupt = toolset_layout_state_from_read(Ok(Some("{not json".to_string())))
            .expect("corrupt content falls back to defaults");
        assert_eq!(corrupt.toolsets.len(), 0);

        // An IO error must stay an error. Turning it into defaults is what let a transient read
        // failure during a window Moved event overwrite every saved position and visibility.
        let failed = toolset_layout_state_from_read(Err("permission denied".to_string()));
        assert!(
            failed.is_err(),
            "an IO error must not be reported as a usable state"
        );

        // And a good file still round-trips.
        let saved = ToolsetLayoutState {
            version: 1,
            toolsets: HashMap::new(),
            plugin_panels: HashMap::new(),
            main_window: Some(MainWindowGeometry {
                x: 12.0,
                y: 34.0,
                width: 800.0,
                height: 600.0,
                maximized: false,
            }),
            palette_page_zoom: None,
        };
        let json = serde_json::to_string(&saved).expect("serialize");
        let loaded = toolset_layout_state_from_read(Ok(Some(json))).expect("valid state parses");
        assert_eq!(loaded.main_window.map(|frame| frame.x), Some(12.0));
    }

    #[test]
    fn read_optional_file_distinguishes_absent_from_present() {
        let dir =
            std::env::temp_dir().join(format!("chemdraft-read-optional-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("temp dir");
        let path = dir.join("state.json");

        // Absent file → Ok(None), NOT an error — so a caller never mistakes a transient miss for
        // "no saved state" and clobbers the real file with defaults.
        expect_true(matches!(read_optional_file(&path), Ok(None)));

        fs::write(&path, "{\"v\":1}").expect("seed file");
        match read_optional_file(&path) {
            Ok(Some(contents)) => expect_eq("{\"v\":1}", &contents),
            other => panic!("expected Ok(Some(..)), got {other:?}"),
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn atomic_replace_windows_retry_policy_is_bounded_and_selective() {
        for code in [5, 32] {
            let mut attempts = 0;
            let mut delays = Vec::new();
            let result = replace_with_windows_retry(
                || {
                    attempts += 1;
                    Err(std::io::Error::from_raw_os_error(code))
                },
                |delay| delays.push(delay),
            );
            assert_eq!(result.unwrap_err().raw_os_error(), Some(code));
            assert_eq!(attempts, 10);
            assert_eq!(delays, vec![std::time::Duration::from_millis(20); 9]);
        }

        for code in [2, 3, 17, 80, 112] {
            let mut attempts = 0;
            let result = replace_with_windows_retry(
                || {
                    attempts += 1;
                    Err(std::io::Error::from_raw_os_error(code))
                },
                |_| panic!("non-contention errors must not back off"),
            );
            assert_eq!(result.unwrap_err().raw_os_error(), Some(code));
            assert_eq!(attempts, 1);
        }

        let mut attempts = 0;
        let mut sleeps = 0;
        replace_with_windows_retry(
            || {
                attempts += 1;
                match attempts {
                    1 => Err(std::io::Error::from_raw_os_error(5)),
                    2 => Err(std::io::Error::from_raw_os_error(32)),
                    _ => Ok(()),
                }
            },
            |_| sleeps += 1,
        )
        .expect("replacement recovers after contention");
        assert_eq!(attempts, 3);
        assert_eq!(sleeps, 2);

        replace_with_windows_retry(|| Ok(()), |_| panic!("success must not back off"))
            .expect("immediate success");
        let error = replace_with_windows_retry(
            || Err(std::io::Error::from(std::io::ErrorKind::PermissionDenied)),
            |_| panic!("an error without a Windows OS code must not retry"),
        )
        .unwrap_err();
        assert_eq!(error.raw_os_error(), None);
    }

    #[test]
    fn write_file_atomic_replaces_completely_creates_parents_and_leaves_no_temp() {
        let dir =
            std::env::temp_dir().join(format!("chemdraft-write-atomic-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        // Parent dir does not exist yet — write_file_atomic must create it.
        let path = dir.join("nested").join("state.json");

        write_file_atomic(&path, "first").expect("first write");
        expect_eq("first", &fs::read_to_string(&path).expect("read first"));

        // Overwriting a longer payload fully replaces the file (never torn).
        write_file_atomic(&path, "second-longer-payload").expect("second write");
        expect_eq(
            "second-longer-payload",
            &fs::read_to_string(&path).expect("read second"),
        );

        // No sibling temp file lingers after a successful commit.
        let leftover_temps = fs::read_dir(path.parent().expect("parent"))
            .expect("read dir")
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp"))
            .count();
        expect_eq(&0usize.to_string(), &leftover_temps.to_string());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_atomic_writes_to_one_path_never_publish_a_torn_file() {
        // Tauri runs commands on a thread pool, so two writes to the same path can overlap inside
        // one process. With a pid-only temp name they shared a temp file and one rename could
        // publish the other's half-written bytes; the per-write counter keeps them separate.
        let dir =
            std::env::temp_dir().join(format!("chemdraft-write-concurrent-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let path = dir.join("state.json");
        let short = "s".repeat(64);
        let long = "L".repeat(64_000);

        let mut handles = Vec::new();
        for index in 0..8 {
            let path = path.clone();
            let payload = if index % 2 == 0 {
                short.clone()
            } else {
                long.clone()
            };
            handles.push(std::thread::spawn(move || {
                for _ in 0..12 {
                    write_file_atomic(&path, &payload).expect("concurrent write");
                }
            }));
        }
        for handle in handles {
            handle.join().expect("writer thread");
        }

        // Whatever landed last, it must be exactly one of the complete payloads — never a splice.
        let final_contents = fs::read_to_string(&path).expect("read final");
        if final_contents != short && final_contents != long {
            panic!(
                "torn write: {} bytes matching neither payload",
                final_contents.len()
            );
        }

        let leftover_temps = fs::read_dir(path.parent().expect("parent"))
            .expect("read dir")
            .filter_map(|entry| entry.ok())
            .filter(|entry| entry.file_name().to_string_lossy().contains(".tmp"))
            .count();
        expect_eq(&0usize.to_string(), &leftover_temps.to_string());

        let _ = fs::remove_dir_all(&dir);
    }

    /// Every custom command registered with `generate_handler!` needs BOTH a generated permission
    /// file and a capability grant, or Tauri's deny-by-default ACL rejects the invoke — and because
    /// the JS side swallows invoke rejections, the feature simply does nothing with no error
    /// anywhere. That is how the popover reveal and cold-start "Open With" each shipped broken. This
    /// cross-checks the registered list against both, so the next omission fails here instead of in
    /// a user's hands. (build.rs's list only *generates* the permission files, which are committed,
    /// so it is deliberately not the thing asserted.)
    #[test]
    fn registered_commands_have_permissions_and_capability_grants() {
        let lib_source = include_str!("lib.rs");
        let capability = concat!(
            include_str!("../capabilities/toolset-command-hit-boxes.json"),
            include_str!("../capabilities/palette-focus-diagnostic.json"),
            include_str!("../capabilities/window-drag.json"),
            include_str!("../capabilities/toolset-window-size.json"),
            include_str!("../capabilities/inspector-window-clamp.json"),
            include_str!("../capabilities/default.json"),
            include_str!("../capabilities/desktop-preferences.json"),
            include_str!("../capabilities/document-dialogs.json"),
            include_str!("../capabilities/plugin-panel.json"),
            include_str!("../capabilities/quit-prompt.json"),
            include_str!("../capabilities/download-diagnosis.json"),
            include_str!("../capabilities/external-tools.json"),
            include_str!("../capabilities/plugin-starter.json")
        );

        let handler_start = lib_source
            .find("generate_handler![")
            .expect("generate_handler! invocation");
        let handler_body = &lib_source[handler_start..];
        let handler_end = handler_body.find(']').expect("generate_handler! close");
        let registered: Vec<String> = handler_body[.."generate_handler![".len() + handler_end]
            .lines()
            .skip(1)
            .filter_map(|line| {
                let name = line.trim().trim_end_matches(',').trim();
                // Module-qualified commands (export::, fonts::) carry their own permissions.
                if name.is_empty()
                    || name.contains("::")
                    || name.contains('[')
                    || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_')
                {
                    None
                } else {
                    Some(name.to_string())
                }
            })
            .collect();
        assert!(
            registered.len() > 10,
            "expected to parse the handler list, got {registered:?}"
        );

        let permissions_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("permissions")
            .join("autogenerated");
        for command in registered {
            let permission_file = permissions_dir.join(format!("{command}.toml"));
            assert!(
                permission_file.exists(),
                "command `{command}` is registered but has no generated permission at {}; add it to \
                 build.rs's app-manifest list so the permission is generated",
                permission_file.display()
            );
            let permission = format!("allow-{}", command.replace('_', "-"));
            assert!(
                capability.contains(&format!("\"{permission}\"")),
                "command `{command}` is registered but `{permission}` is not granted in \
                 a window capability, so every invoke is denied and the JS silently swallows it"
            );
        }
    }

    #[test]
    fn toolbar_tool_choices_are_credited_to_the_sending_windows_own_toolbar() {
        // A plugin toolbar claiming a core toolbar's control: the toolset in the payload is ignored
        // and the choice is credited to the toolset Rust recorded for the plugin's window.
        let forged: ToolbarToolChoiceClaim = serde_json::from_value(serde_json::json!({
            "toolsetId": "core.structure",
            "itemId": "tool.bond",
            "flyoutId": "bond-tools"
        }))
        .expect("claim");
        let choice = verified_toolbar_tool_choice(
            ToolbarToolChoiceSender::Palette("plugin.fixture"),
            "tool.dashedBond",
            forged,
        );
        expect_eq("plugin.fixture", choice.toolset_id.as_str());
        expect_eq(Some("tool.bond"), choice.item_id.as_deref());

        // A popover speaks for the dropdown of its verified opening, whatever the claim says.
        let opening = ToolsetFlyoutOpening {
            toolset_id: "plugin.fixture".into(),
            flyout_id: "fixture-tools".into(),
            opened_at: 1.0,
            generation: Some(1),
            bond_stereo_session_id: None,
        };
        let choice = verified_toolbar_tool_choice(
            ToolbarToolChoiceSender::Flyout(&opening),
            "tool.wedgeBond",
            ToolbarToolChoiceClaim {
                item_id: Some("tool.bond".into()),
                flyout_id: Some("bond-tools".into()),
            },
        );
        expect_eq(
            &ToolbarToolChoice {
                toolset_id: "plugin.fixture".into(),
                command_id: "tool.wedgeBond".into(),
                item_id: None,
                flyout_id: Some("fixture-tools".into()),
            },
            &choice,
        );
        // The DOM payload the toolbars read: camelCase, no nulls for missing controls.
        expect_eq(
            serde_json::json!({
                "toolsetId": "plugin.fixture",
                "commandId": "tool.wedgeBond",
                "flyoutId": "fixture-tools"
            }),
            serde_json::to_value(&choice).expect("payload"),
        );
    }

    #[test]
    fn toolbar_tool_choices_reach_every_toolbar_window_but_the_sender() {
        let palettes = [
            "toolset-core-main".to_string(),
            "toolset-core-structure".to_string(),
            "toolset-plugin-fixture".to_string(),
        ];
        // An inline choice is never echoed back to the palette it was made in.
        expect_eq(
            vec![
                MAIN_WINDOW_LABEL.to_string(),
                "toolset-core-main".to_string(),
                "toolset-plugin-fixture".to_string(),
            ],
            toolbar_tool_choice_targets("toolset-core-structure", &palettes),
        );
        // A flyout's choice reaches every palette, its owner included.
        expect_eq(
            vec![
                MAIN_WINDOW_LABEL.to_string(),
                "toolset-core-main".to_string(),
                "toolset-core-structure".to_string(),
                "toolset-plugin-fixture".to_string(),
            ],
            toolbar_tool_choice_targets("toolset-popover-core-main", &palettes),
        );
    }

    #[test]
    fn toolset_window_labels_are_stable_and_sanitized() {
        expect_eq("toolset-core-main", &toolset_window_label("core.main"));
        expect_eq(
            "toolset-plugin-fixture",
            &toolset_window_label("plugin.fixture"),
        );
    }

    #[test]
    fn toolset_popovers_stack_above_the_palette_that_opened_them() {
        let open = ["main", "toolset-core-main", "toolset-plugin-my-tools"];
        let exists = |label: &str| open.contains(&label);
        expect_eq(
            "toolset-core-main",
            &toolset_popover_owner_label("core.main", exists),
        );
        // The palette label's sanitizing, not the popover label's dot-only replacement.
        expect_eq(
            "toolset-plugin-my-tools",
            &toolset_popover_owner_label("plugin.my_tools", exists),
        );
        // The canvas's E/Z popover has no palette; a closed palette's popover falls back too.
        expect_eq(
            MAIN_WINDOW_LABEL,
            &toolset_popover_owner_label("core.bondStereo", exists),
        );
        expect_eq(
            MAIN_WINDOW_LABEL,
            &toolset_popover_owner_label("core.arrows", exists),
        );
    }

    #[test]
    fn only_scrolling_toolsets_allow_user_resize() {
        for id in ["core.molecularInspector", "core.drawnStructureSettings"] {
            assert!(toolset_is_resizable(id), "{id}");
        }
        for id in [
            "core.main",
            "core.structure",
            "core.arrows",
            "core.annotations",
            "core.art",
            "core.orbitals",
            "core.layout",
            "core.style",
            "core.text",
            "core.ringInspector",
            "plugin.fixture",
            "user.fixture",
        ] {
            assert!(!toolset_is_resizable(id), "{id}");
        }
    }

    #[test]
    fn legacy_toolset_sizes_only_restore_for_scrolling_inspectors() {
        let state: PersistedToolsetState =
            serde_json::from_str(r#"{"x":-125.0,"y":275.0,"width":413.0,"height":317.0}"#).unwrap();
        for (id, expected) in [
            ("core.main", None),
            ("core.layout", None),
            ("core.ringInspector", None),
            ("core.molecularInspector", Some((413.0, 317.0))),
            ("core.drawnStructureSettings", Some((413.0, 317.0))),
        ] {
            let position = state.position().unwrap();
            assert_eq!((position.x, position.y), (-125.0, 275.0));
            assert_eq!(state.window_size(toolset_is_resizable(id)), expected);
        }
        let position_only: PersistedToolsetState =
            serde_json::from_str(r#"{"x":-125.0,"y":275.0}"#).unwrap();
        assert_eq!(position_only.window_size(true), None);
    }

    #[test]
    fn two_column_palette_fit_accepts_the_measured_size_below_the_old_floor() {
        let area = ScreenRect::new(0.0, 24.0, 950.0, 636.0);
        for scale in [1.0, 1.5, 2.0] {
            let origin = ((160.0 * scale) as i32, (104.0 * scale) as i32);
            let fit = toolset_content_placement(
                origin,
                (60.0, 54.0),
                scale,
                area,
                None,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(fit.position, origin);
            assert_eq!(fit.size, ((60.0 * scale) as u32, (54.0 * scale) as u32));
        }
    }

    #[test]
    fn palette_wider_than_the_work_area_keeps_its_natural_width_on_every_platform() {
        // Owner decision for 1.2.3: a fixed toolbar is never shrunk, wrapped or given a scrollbar.
        // A 1311-px Main toolbar on a 1280-px work area keeps its width and position, runs off the
        // right edge, and the user drags it to reach the rest (Linux VM report B3).
        let area = ScreenRect::new(0.0, 32.0, 1280.0, 768.0);
        for scale in [1.0, 1.5, 2.0] {
            let physical = |(x, y): (f64, f64)| ((x * scale) as i32, (y * scale) as i32);
            let origin = physical((88.0, 154.0));
            let fit = toolset_content_placement(
                origin,
                (1311.0, 85.0),
                scale,
                area,
                None,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            let size = ((1311.0 * scale).ceil() as u32, (85.0 * scale).ceil() as u32);
            assert_eq!(fit.size, size);
            assert_eq!(fit.position, origin);
            // About 1400 px, the Main toolbar with the zoom widget: still its natural width.
            let fit = toolset_content_placement(
                origin,
                (1400.0, 85.0),
                scale,
                area,
                None,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(fit.size, ((1400.0 * scale) as u32, size.1));
            assert_eq!(fit.position, origin);
            // A palette that fits keeps its frame on every platform.
            let fit = toolset_content_placement(
                origin,
                (1180.0, 85.0),
                scale,
                area,
                None,
                panel_window_frame::VisibleFrameEdges::NONE,
            );
            assert_eq!(fit.size, ((1180.0 * scale) as u32, size.1));
            assert_eq!(fit.position, origin);
        }
    }

    #[test]
    fn linux_window_menu_items_route_as_registry_commands() {
        let menu_ids = [
            WINDOW_MINIMIZE_COMMAND_ID,
            WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID,
            LINUX_CLOSE_WINDOW_FILE_MENU_ID,
            WINDOW_CLOSE_COMMAND_ID,
        ];
        assert_eq!(
            menu_ids
                .iter()
                .collect::<std::collections::HashSet<_>>()
                .len(),
            menu_ids.len(),
            "muda menu ids must be unique"
        );
        assert_eq!(
            menu_ids.map(linux_menu_command_id),
            [
                WINDOW_MINIMIZE_COMMAND_ID,
                WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID,
                WINDOW_CLOSE_COMMAND_ID,
                WINDOW_CLOSE_COMMAND_ID,
            ]
        );
        assert_eq!(
            menu_ids.map(linux_window_menu_title),
            [
                "Minimize",
                "Maximize / Restore",
                "Close Window",
                "Close Window"
            ]
        );
        assert_eq!(
            linux_menu_command_id("document.closeTab"),
            "document.closeTab"
        );
        for command_id in LINUX_WINDOW_COMMAND_IDS {
            // Routed to the webview's command registry on Linux only; macOS and Windows show the
            // predefined OS items, which never reach the dispatcher.
            assert_eq!(
                is_routed_menu_command(command_id),
                cfg!(target_os = "linux"),
                "{command_id}"
            );
            assert!(!MENU_COMMAND_IDS.contains(command_id));
        }
        assert!(!is_routed_menu_command(LINUX_CLOSE_WINDOW_FILE_MENU_ID));

        // The command's native half: its event payload names the command it runs.
        assert_eq!(
            [
                r#"{"commandId":"window.minimize"}"#,
                r#"{"commandId":"window.toggleMaximize"}"#,
                r#"{"commandId":"window.close"}"#,
            ]
            .map(linux_window_action_request),
            [
                Some(LinuxWindowMenuAction::Minimize),
                Some(LinuxWindowMenuAction::ToggleMaximize),
                Some(LinuxWindowMenuAction::Close),
            ]
        );
        for payload in [
            r#"{"commandId":"window.close.fileMenu"}"#,
            r#"{"commandId":"document.closeTab"}"#,
            r#"{"action":"minimize"}"#,
            "not json",
        ] {
            assert_eq!(linux_window_action_request(payload), None, "{payload}");
        }
        assert_eq!(WINDOW_ACTION_EVENT, "chemdraft://window-action");

        // muda drops the predefined items from GTK menus, so Linux must build its own.
        let source = include_str!("lib.rs");
        let menu = source
            .split("tauri::menu::WINDOW_SUBMENU_ID,")
            .nth(1)
            .unwrap()
            .split("// macOS keeps About in the application menu")
            .next()
            .unwrap();
        for item in [
            "#[cfg(not(target_os = \"linux\"))]\n                    &PredefinedMenuItem::minimize",
            "#[cfg(not(target_os = \"linux\"))]\n                    &PredefinedMenuItem::maximize",
            "#[cfg(windows)]\n                    &PredefinedMenuItem::close_window",
            "&linux_window_menu_item(app, WINDOW_MINIMIZE_COMMAND_ID)?",
            "&linux_window_menu_item(app, WINDOW_TOGGLE_MAXIMIZE_COMMAND_ID)?",
            "&linux_window_menu_item(app, WINDOW_CLOSE_COMMAND_ID)?",
        ] {
            assert!(menu.contains(item), "Window menu lacks {item}");
        }
        assert!(source.contains("&linux_window_menu_item(app, LINUX_CLOSE_WINDOW_FILE_MENU_ID)?"));
        let dispatch = source
            .split(".on_menu_event(|app, event| {")
            .nth(1)
            .unwrap()
            .split(".on_window_event(")
            .next()
            .unwrap();
        // No native shortcut: the Linux items take the same routed path as every other menu item.
        assert!(dispatch.contains(
            "#[cfg(target_os = \"linux\")]\n            let command_id = linux_menu_command_id(command_id);"
        ));
        assert!(!dispatch.contains("run_linux_window_menu_action"));
        assert!(source
            .contains("#[cfg(target_os = \"linux\")]\n    listen_for_linux_window_actions(app);"));
    }

    #[test]
    fn toolset_window_size_capability_covers_custom_palette_labels() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/toolset-window-size.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!(["toolset-*"]));
        assert_eq!(toolset_window_label("lab.quick"), "toolset-lab-quick");
    }

    #[test]
    fn native_flyout_dispatch_requires_a_visible_matching_opening() {
        let opening = || ToolsetFlyoutOpening {
            toolset_id: "core.main".into(),
            flyout_id: "rings".into(),
            opened_at: 123.5,
            generation: Some(2),
            bond_stereo_session_id: None,
        };
        let current = opening();
        assert!(can_dispatch_flyout_command(
            true,
            &current,
            Some(&opening())
        ));
        assert!(!can_dispatch_flyout_command(
            false,
            &current,
            Some(&opening())
        ));
        assert!(!can_dispatch_flyout_command(true, &current, None));
        for stale in [
            ToolsetFlyoutOpening {
                toolset_id: "core.structure".into(),
                ..opening()
            },
            ToolsetFlyoutOpening {
                flyout_id: "bonds".into(),
                ..opening()
            },
            ToolsetFlyoutOpening {
                opened_at: 123.0,
                ..opening()
            },
            ToolsetFlyoutOpening {
                generation: Some(1),
                ..opening()
            },
            ToolsetFlyoutOpening {
                generation: None,
                ..opening()
            },
            ToolsetFlyoutOpening {
                bond_stereo_session_id: Some("session-1".into()),
                ..opening()
            },
        ] {
            assert!(!can_dispatch_flyout_command(true, &current, Some(&stale)));
        }
    }

    #[test]
    fn saved_main_window_frame_on_the_monitor_is_reachable() {
        let geometry = MainWindowGeometry {
            x: 100.0,
            y: 50.0,
            width: 1280.0,
            height: 820.0,
            maximized: false,
        };
        expect_true(title_bar_reachable_in_monitor(
            &geometry, 0.0, 0.0, 1728.0, 1117.0,
        ));
    }

    #[test]
    fn saved_main_window_frame_off_a_detached_display_is_rejected() {
        // Frame saved on a monitor to the left of the (now only) built-in display.
        let geometry = MainWindowGeometry {
            x: -2000.0,
            y: 50.0,
            width: 1280.0,
            height: 820.0,
            maximized: false,
        };
        expect_false(title_bar_reachable_in_monitor(
            &geometry, 0.0, 0.0, 1728.0, 1117.0,
        ));
    }

    #[test]
    fn saved_main_window_frame_below_the_dock_edge_is_rejected() {
        // Title bar would sit under the bottom of the display — nothing left to grab.
        let geometry = MainWindowGeometry {
            x: 100.0,
            y: 1110.0,
            width: 1280.0,
            height: 820.0,
            maximized: false,
        };
        expect_false(title_bar_reachable_in_monitor(
            &geometry, 0.0, 0.0, 1728.0, 1117.0,
        ));
    }

    #[test]
    fn a_previously_saved_maximized_rect_is_centered_then_maximized() {
        // An older Windows save captured the invisible maximized border above the display.
        let geometry = MainWindowGeometry {
            x: -6.5,
            y: -6.5,
            width: 2079.0,
            height: 1063.0,
            maximized: true,
        };
        let reachable = title_bar_reachable_in_monitor(&geometry, 0.0, 0.0, 2066.0, 1050.0);
        assert!(!reachable);
        assert_eq!(
            main_window_restore_steps(reachable, geometry.maximized),
            vec![
                MainWindowRestoreStep::Center,
                MainWindowRestoreStep::Maximize
            ],
        );
    }

    #[test]
    fn toolset_windows_do_not_take_focus_from_document_window() {
        expect_false(toolset_window_focusable());
    }

    #[test]
    fn tooltip_show_applies_only_a_complete_positive_size() {
        assert_eq!(
            tooltip_content_size(Some(105.0), Some(22.0)),
            Some((105.0, 22.0))
        );
        // macOS passes no size; the webview already sized the window.
        assert_eq!(tooltip_content_size(None, None), None);
        assert_eq!(tooltip_content_size(Some(105.0), None), None);
        assert_eq!(tooltip_content_size(None, Some(22.0)), None);
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            assert_eq!(tooltip_content_size(Some(bad), Some(22.0)), None);
            assert_eq!(tooltip_content_size(Some(105.0), Some(bad)), None);
        }
    }

    #[test]
    fn tooltip_content_size_covers_the_destination_scale() {
        assert_eq!(
            tooltip_physical_size(Some(131.25), Some(27.5), 1.25),
            Some(tauri::PhysicalSize::new(165, 35))
        );
        assert_eq!(
            tooltip_physical_size(Some(131.25), Some(27.5), 1.0),
            Some(tauri::PhysicalSize::new(132, 28))
        );
        for (measurement_scale, page_ratio, width, height) in [
            (1.0, 1.0, 105, 22),
            (1.0, 1.25, 132, 28),
            (1.0, 1.5, 158, 33),
            (1.25, 1.5625, 165, 35),
            (1.25, 1.875, 197, 42),
            (2.0, 2.0, 210, 44),
        ] {
            assert_eq!(
                tooltip_physical_size(
                    Some(105.0 * page_ratio / measurement_scale),
                    Some(22.0 * page_ratio / measurement_scale),
                    measurement_scale,
                ),
                Some(tauri::PhysicalSize::new(width, height))
            );
        }
    }

    #[test]
    fn toolset_tooltip_suppression_tracks_all_visible_popovers() {
        assert!(!toolset_tooltip_suppressed([]));
        let mut windows = [
            ("main", true),
            ("toolset-core-art", true),
            (TOOLSET_TOOLTIP_WINDOW_LABEL, true),
            ("toolset-popover-core-main", false),
            ("toolset-popover-core-art", false),
            ("toolset-popover-core-bondStereo", false),
        ];
        // Visible palettes and a tooltip, plus hidden prewarmed popovers, leave hovers unchanged.
        assert!(!toolset_tooltip_suppressed(windows));
        for index in 3..windows.len() {
            windows[index].1 = true;
            assert!(toolset_tooltip_suppressed(windows));
            windows[index].1 = false;
            assert!(!toolset_tooltip_suppressed(windows));
        }
        // Closing one popover is insufficient when another is still visible.
        windows[3].1 = true;
        windows[4].1 = true;
        windows[3].1 = false;
        assert!(toolset_tooltip_suppressed(windows));
        windows[4].1 = false;
        assert!(!toolset_tooltip_suppressed(windows));
        // Stop querying visibility as soon as a visible popover suppresses the tooltip.
        assert!(toolset_tooltip_suppressed(
            [("toolset-popover-core-main", true)]
                .into_iter()
                .chain(std::iter::once_with(|| panic!("scan must short-circuit"))),
        ));
    }

    fn assert_bond_stereo_mouse_creation() {
        let config = toolset_popover_window_config(
            "toolset-popover-core-bondStereo",
            "core.bondStereo",
            "flyout",
            false,
            ToolsetPopoverFocusMode::Preserve,
        );
        // These are passed directly to WebviewWindowBuilder::from_config.
        #[cfg(any(windows, target_os = "linux"))]
        assert_eq!(config.parent.as_deref(), Some(MAIN_WINDOW_LABEL));
        #[cfg(not(any(windows, target_os = "linux")))]
        assert_eq!(config.parent, None);
        assert!(!config.focusable);
        assert!(!config.focus); // Tao's Windows SW_SHOWNOACTIVATE path.
        assert!(!config.visible);
        assert!(config.skip_taskbar);
    }

    #[cfg(windows)]
    #[test]
    fn bond_stereo_mouse_popover_is_owned_and_nonactivating() {
        use windows_sys::Win32::UI::WindowsAndMessaging::{
            WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
        };
        assert_bond_stereo_mouse_creation();
        let style = toolset_popover_extended_style(WS_EX_APPWINDOW as isize);
        assert_ne!(style & WS_EX_NOACTIVATE as isize, 0);
        assert_ne!(style & WS_EX_TOOLWINDOW as isize, 0);
        assert_eq!(style & WS_EX_APPWINDOW as isize, 0);
        // Reuse keeps the no-activation style, including keyboard E/Z opens.
        assert_eq!(toolset_popover_extended_style(style), style);
    }

    #[cfg(not(any(windows, target_os = "linux")))]
    #[test]
    fn bond_stereo_mouse_popover_is_unparented_and_nonactivating() {
        assert_bond_stereo_mouse_creation();
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn bond_stereo_mouse_popover_is_transient_and_nonactivating() {
        assert_bond_stereo_mouse_creation();
    }

    #[test]
    fn keyboard_popovers_and_color_picker_inputs_remain_focusable() {
        for (toolset, kind, prewarm) in [
            ("core.bondStereo", "flyout", false),
            ("core.main", "flyout", false),
            ("core.main", "artColor", true),
            ("core.art", "artColor", false),
            ("core.art", "artColor", true),
        ] {
            let config = toolset_popover_window_config(
                "popover",
                toolset,
                kind,
                prewarm,
                ToolsetPopoverFocusMode::Focus,
            );
            assert!(config.focusable);
            assert_eq!(
                config.title,
                if toolset == "core.bondStereo" {
                    "E/Z not specified"
                } else if kind == "artColor" {
                    "ChemDraft color picker"
                } else {
                    "ChemDraft tools"
                }
            );
            assert!(!config.focus);
            assert!(!config.visible);
            #[cfg(any(windows, target_os = "linux"))]
            assert_eq!(config.parent.as_deref(), Some(MAIN_WINDOW_LABEL));
            #[cfg(not(any(windows, target_os = "linux")))]
            assert_eq!(config.parent, None);
        }
    }

    #[test]
    fn reused_popover_titles_follow_content() {
        let art = toolset_popover_window_label("core.art");
        assert_eq!(
            toolset_popover_title(&art, "artColor"),
            "ChemDraft color picker"
        );
        assert_eq!(toolset_popover_title(&art, "flyout"), "ChemDraft tools");
        assert_eq!(
            toolset_popover_title(&art, "artColor"),
            "ChemDraft color picker"
        );
        assert_eq!(
            toolset_popover_title(&toolset_popover_window_label("core.bondStereo"), "flyout"),
            "E/Z not specified"
        );
    }

    #[test]
    fn palette_popovers_open_without_focus_and_lease_their_fields() {
        let bond_stereo = toolset_popover_window_label("core.bondStereo");
        assert!(
            effective_toolset_popover_focus_mode(&bond_stereo, ToolsetPopoverFocusMode::Focus)
                == if cfg!(windows) {
                    ToolsetPopoverFocusMode::Preserve
                } else {
                    ToolsetPopoverFocusMode::Focus
                }
        );
        assert!(
            effective_toolset_popover_focus_mode(&bond_stereo, ToolsetPopoverFocusMode::Preserve)
                == ToolsetPopoverFocusMode::Preserve
        );
        for toolset in ["core.art", "core.drawnStructureSettings", "core.text"] {
            let label = toolset_popover_window_label(toolset);
            assert!(
                effective_toolset_popover_focus_mode(&label, ToolsetPopoverFocusMode::Focus)
                    == ToolsetPopoverFocusMode::Preserve
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn toolset_popover_level_stays_above_palettes_after_release() {
        let palette_level = toolset_utility_window_level(&toolset_window_label("core.main"));
        assert_eq!(palette_level, NSFloatingWindowLevel);
        assert!(palette_level > objc2_app_kit::NSNormalWindowLevel);
        for toolset in ["core.main", "core.art", "core.bondStereo"] {
            assert!(
                toolset_utility_window_level(&toolset_popover_window_label(toolset))
                    > palette_level,
                "{toolset}: click ordering within the palette level must never cover a popover"
            );
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn toolset_utility_windows_hide_when_app_deactivates() {
        expect_true(toolset_window_hides_on_deactivate());
    }

    #[test]
    fn retina_positions_are_persisted_as_logical_points() {
        let position = logical_toolset_position_from_physical(520.0, 380.0, 2.0);

        expect_eq(260.0, position.x);
        expect_eq(190.0, position.y);
    }

    #[test]
    fn page_setup_menu_commands_are_routed() {
        for command_id in [
            "page.setSize.letter",
            "page.setSize.legal",
            "page.setSize.a4",
            "page.setSize.a3",
            "page.setSize.a2",
            "page.setSize.a1",
            "page.setSize.a0",
            "page.setSize.a5",
            "page.setOrientation.portrait",
            "page.setOrientation.landscape",
        ] {
            expect_true(is_routed_menu_command(command_id));
        }
        expect_false(is_routed_menu_command("page.setSize.custom"));
    }

    #[test]
    fn export_menu_commands_are_routed() {
        expect_true(is_routed_menu_command("export.open"));
        expect_false(is_routed_menu_command("export.pdf"));
        expect_false(is_routed_menu_command("export.png"));

        // Plugin command ids (ADR-0016) route generically by their `plugin.` namespace, so a plugin's
        // native menu items reach the webview without any core edit.
        expect_true(is_routed_menu_command(
            "plugin.massFragment.analyzeSelectedStructure",
        ));
        expect_true(is_routed_menu_command(
            "plugin.molscribeOcsr.recognizeImage",
        ));
        expect_false(is_routed_menu_command("definitely.not.a.routed.command"));
    }

    #[test]
    fn plugin_menu_items_in_filters_by_location_and_keeps_order() {
        let items = vec![
            PluginMenuItemInput {
                id: "plugin.first".to_owned(),
                core_routed: false,
                separator_before: false,
                label: "First".to_owned(),
                location: "plugins".to_owned(),
                enabled: true,
            },
            PluginMenuItemInput {
                id: "plugin.analyze".to_owned(),
                core_routed: false,
                separator_before: false,
                label: "Analyze".to_owned(),
                location: "analyze".to_owned(),
                enabled: true,
            },
            PluginMenuItemInput {
                id: "plugin.second".to_owned(),
                core_routed: false,
                separator_before: false,
                label: "Second".to_owned(),
                location: "plugins".to_owned(),
                enabled: false,
            },
        ];

        let plugin_ids = plugin_menu_items_in(&items, "plugins")
            .into_iter()
            .map(|item| item.id.as_str())
            .collect::<Vec<_>>();
        assert_eq!(plugin_ids, vec!["plugin.first", "plugin.second"]);
        assert_eq!(plugin_menu_items_in(&items, "structure").len(), 0);
    }

    #[test]
    fn plugin_menu_block_uses_location_helper() {
        let source = include_str!("lib.rs");
        let plugins_menu_block = source
            .split("let plugins_menu =")
            .nth(1)
            .and_then(|section| section.split("Menu::with_items(").next())
            .expect("Plugins menu block");

        assert!(plugins_menu_block.contains("plugin_menu_items_in(plugin_items, \"plugins\")"));
        let manager = plugins_menu_block
            .find("\"Add or Remove Plugins…\"")
            .unwrap();
        let starter = plugins_menu_block
            .find("\"Vibe Code Your Own Plugin…\"")
            .unwrap();
        assert!(manager < starter);
        assert!(plugins_menu_block[manager..starter].contains("PredefinedMenuItem::separator(app)"));
        assert!(plugins_menu_block.contains("\"plugins.vibeCodeStarter\""));
    }

    #[test]
    fn plugin_menu_command_is_routed() {
        expect_true(is_routed_menu_command("plugin.assistant.open"));
    }

    #[test]
    fn plugin_manager_menu_command_is_routed() {
        expect_true(is_routed_menu_command("plugins.manage"));
        expect_true(is_routed_menu_command("plugins.vibeCodeStarter"));
    }

    #[test]
    fn dynamic_core_menu_commands_require_explicit_routing() {
        let mut item = PluginMenuItemInput {
            id: "plugins.showUpdates".to_owned(),
            core_routed: false,
            separator_before: false,
            label: "Plugin Updates Available (1)…".to_owned(),
            location: "plugins".to_owned(),
            enabled: true,
        };
        assert!(!is_routed_menu_command(&item.id));
        assert!(!is_core_routed_dynamic_menu_command(
            &item.id,
            std::slice::from_ref(&item)
        ));
        item.core_routed = true;
        assert!(is_core_routed_dynamic_menu_command(
            &item.id,
            std::slice::from_ref(&item)
        ));
        assert!(!is_core_routed_dynamic_menu_command(
            "plugins.other",
            &[item]
        ));
    }

    #[test]
    fn quit_menu_preserves_each_platforms_label_and_accelerator() {
        let mac = quit_menu_item_spec(true);
        assert_eq!(mac.command_id, APP_QUIT_COMMAND_ID);
        assert_eq!(mac.label, "Quit ChemDraft");
        assert_eq!(mac.accelerator, Some("CmdOrCtrl+Q"));
        let windows = quit_menu_item_spec(false);
        assert_eq!(windows.command_id, APP_QUIT_COMMAND_ID);
        assert_eq!(windows.label, "Exit");
        assert_eq!(windows.accelerator, None);
    }

    #[test]
    fn mac_quit_menu_is_custom_and_routes_to_the_native_flush_command() {
        // Native menus require AppKit's main thread; check the construction and dispatch here,
        // with the platform-independent spec above checking the item's public contract.
        let source = include_str!("lib.rs");
        let menu = source
            .split("fn create_native_app_menu<R: Runtime>")
            .nth(1)
            .unwrap()
            .split("fn create_page_setup_menu<R: Runtime>")
            .next()
            .unwrap();
        assert!(menu.contains("&quit_menu_item(app)?"));
        assert!(!menu.contains("PredefinedMenuItem::quit"));
        let dispatch = source
            .split(".on_menu_event(|app, event| {")
            .nth(1)
            .unwrap()
            .split(".on_window_event(")
            .next()
            .unwrap();
        assert!(dispatch.contains(
            "if command_id == APP_QUIT_COMMAND_ID {\n                request_quit(app);\n                return;"
        ));
    }

    /// Edit ▸ Undo/Redo must reach the drawing's history. AppKit's predefined items send undo: to
    /// the webview's text undo manager instead, which knows nothing about document changes.
    #[test]
    fn undo_redo_edit_menu_commands_are_routed_with_mac_shortcuts() {
        let items: Vec<(&str, &str, &str)> = EDIT_HISTORY_MENU_ITEMS
            .iter()
            .map(|item| (item.command_id, item.label, item.accelerator))
            .collect();
        assert_eq!(
            items,
            vec![
                ("edit.undo", "Undo", "CmdOrCtrl+Z"),
                ("edit.redo", "Redo", "CmdOrCtrl+Shift+Z"),
            ]
        );
        for item in &EDIT_HISTORY_MENU_ITEMS {
            expect_true(is_routed_menu_command(item.command_id));
            expect_true(is_edit_history_command(item.command_id));
        }
        expect_false(is_edit_history_command("edit.selectAll"));
    }

    /// macOS: with the document window closed (hidden), File ▸ New and Open (and their Cmd+N and
    /// Cmd+O accelerators) bring it back; nothing else does, and no other platform reveals at all.
    #[test]
    fn only_new_and_open_reveal_the_hidden_document_window_on_macos() {
        let idle = test_quit_flow(NEVER, NEVER);
        for command in ["document.new", "document.open"] {
            // Routed through the same menu dispatch as every other File item.
            expect_true(is_routed_menu_command(command));
            expect_true(menu_command_reveals_document_window(
                true,
                command,
                true,
                idle,
                || false,
            ));
            // Off macOS closing the document window quits, so a menu command never reveals.
            expect_false(menu_command_reveals_document_window(
                false,
                command,
                true,
                idle,
                || false,
            ));
            // Already on screen, or before setup finishes: leave the window alone.
            expect_false(menu_command_reveals_document_window(
                true,
                command,
                true,
                idle,
                || true,
            ));
            expect_false(menu_command_reveals_document_window(
                true,
                command,
                false,
                idle,
                || false,
            ));
        }
        let toolset_toggle = toolset_toggle_command_id("core.drawnStructureSettings");
        for command in [
            APP_QUIT_COMMAND_ID,
            ABOUT_COMMAND_ID,
            PREFERENCES_TOGGLE_COMMAND_ID,
            CHECK_FOR_UPDATES_COMMAND_ID,
            toolset_toggle.as_str(),
            "view.customizeToolbars",
            "view.toggleRulers",
            "document.save",
            "document.saveAs",
            "export.open",
            "edit.undo",
            "plugins.manage",
            "help.reportBug",
            "plugin.example.run",
        ] {
            expect_false(menu_command_reveals_document_window(
                true,
                command,
                true,
                idle,
                || false,
            ));
        }
        // The window's visibility is read only for a revealing command.
        expect_false(menu_command_reveals_document_window(
            true,
            APP_QUIT_COMMAND_ID,
            true,
            idle,
            || panic!("visibility read for a command that never reveals"),
        ));
    }

    /// No phase of a quit reveals the hidden document window, through the real quit flow: the Ask
    /// to Save prompt awaiting the window and showing (where `in_progress` is still false), its
    /// flush after Quit, a plain committed quit, and again once a cancelled prompt is over.
    #[test]
    fn no_quit_phase_reveals_the_hidden_document_window() {
        let reveals = |flow: &QuitFlow, command: &str| {
            menu_command_reveals_document_window(true, command, true, flow, || false)
        };
        for answer_quit in [false, true] {
            let flow = test_quit_flow(NEVER, NEVER);
            let host = ControlledQuitHost::new();
            expect_true(reveals(flow, "document.new"));
            let id = request_prompted_quit_with(flow, &host).unwrap();
            assert_eq!(
                flow.prompt.lock().unwrap().1,
                QuitPromptPhase::AwaitingWindow
            );
            expect_false(flow.in_progress());
            expect_false(reveals(flow, "document.new"));
            expect_false(reveals(flow, "document.open"));
            assert!(acknowledge_quit_prompt(flow, id, true));
            assert_eq!(flow.prompt.lock().unwrap().1, QuitPromptPhase::Showing);
            expect_false(flow.in_progress());
            expect_false(reveals(flow, "document.new"));
            expect_false(reveals(flow, "document.open"));
            if answer_quit {
                assert!(resume_prompted_quit_with(flow, &host, id));
                assert_eq!(flow.prompt.lock().unwrap().1, QuitPromptPhase::Flushing);
                expect_false(reveals(flow, "document.new"));
                expect_false(reveals(flow, "document.open"));
            } else {
                assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Cancelled);
                expect_true(reveals(flow, "document.new"));
                expect_true(reveals(flow, "document.open"));
            }
        }
        // A quit without the prompt (Ask to Save off) is in progress from its request.
        let flow = test_quit_flow(NEVER, NEVER);
        let host = ControlledQuitHost::new();
        request_quit_with(flow, &host, false);
        expect_true(flow.in_progress());
        expect_false(reveals(flow, "document.new"));
        expect_false(reveals(flow, "document.open"));
    }

    /// Cmd+W (or the red button, or File ▸ Close) then Cmd+N or Cmd+O in one batch: Tao delivers
    /// the menu commands before the queued CloseRequested, so New finds the window still on screen
    /// (no reveal) and every close that follows within the grace must not hide it. Later closes
    /// hide as before; the record is never consumed.
    #[test]
    fn a_close_just_after_a_new_or_open_keeps_the_document_window_shown() {
        let idle = test_quit_flow(NEVER, NEVER);
        let start = Instant::now();
        let later = |millis| start + Duration::from_millis(millis);
        assert_eq!(
            MAIN_CLOSE_AFTER_REVEALING_COMMAND_GRACE,
            Duration::from_millis(500)
        );

        // No New or Open delivered: an ordinary close hides.
        expect_true(main_close_hides_document_window(None, start, idle));

        // Within the grace: kept shown, however many closes arrive in the burst (two Cmd+W, a
        // Cmd+W and the red button), at the boundary included.
        let delivered = Some(start);
        for millis in [0, 1, 2, 3, 250, 500] {
            expect_false(main_close_hides_document_window(
                delivered,
                later(millis),
                idle,
            ));
        }
        // A close timestamped before the delivery it races with is still in the burst.
        expect_false(main_close_hides_document_window(
            Some(later(5)),
            start,
            idle,
        ));

        // After the grace: a deliberate close hides again.
        expect_true(main_close_hides_document_window(
            delivered,
            later(501),
            idle,
        ));
        expect_true(main_close_hides_document_window(
            delivered,
            later(5_000),
            idle,
        ));
    }

    /// While the quit's save prompt awaits the document window or shows, a close never hides it,
    /// with or without a recent New or Open; and a New or Open during any quit phase is not
    /// recorded, since only a command that may reveal reaches the record.
    #[test]
    fn a_close_during_the_quit_prompt_never_hides_the_document_window() {
        let start = Instant::now();
        let later = start + Duration::from_secs(10);
        let flow = test_quit_flow(NEVER, NEVER);
        let host = ControlledQuitHost::new();
        let id = request_prompted_quit_with(flow, &host).unwrap();
        for (phase, acknowledge) in [
            (QuitPromptPhase::AwaitingWindow, false),
            (QuitPromptPhase::Showing, true),
        ] {
            if acknowledge {
                assert!(acknowledge_quit_prompt(flow, id, true));
            }
            assert_eq!(flow.prompt.lock().unwrap().1, phase);
            expect_false(main_close_hides_document_window(None, later, flow));
            expect_false(main_close_hides_document_window(Some(start), later, flow));
            expect_false(main_close_hides_document_window(Some(later), later, flow));
            // New or Open now would not be recorded.
            expect_false(menu_command_may_reveal_document_window(
                true,
                "document.new",
                true,
                flow,
            ));
        }
        // Cancelled: closes hide again, unless a New or Open just came.
        assert_eq!(cancel_quit_with(flow, id), QuitCancelOutcome::Cancelled);
        expect_true(main_close_hides_document_window(None, later, flow));
        expect_false(main_close_hides_document_window(Some(later), later, flow));
    }

    /// The rule is wired where it needs to be: New and Open record their delivery once they may
    /// reveal (after the quit and setup gates), Close Window records nothing, and the macOS
    /// CloseRequested handler consults the decision before hiding anything.
    #[test]
    fn the_revealing_command_time_is_recorded_on_delivery_and_consulted_before_hiding() {
        let source = include_str!("lib.rs");
        let close_key = source
            .split("fn close_key_window<R: Runtime>(")
            .nth(1)
            .unwrap()
            .split("fn about_menu_item<R: Runtime>(")
            .next()
            .unwrap();
        assert!(!close_key.contains("LAST_REVEALING_COMMAND_DELIVERY"));
        assert!(close_key.contains("_ => key_window.performClose(None),"));
        let helper = source
            .split("fn reveal_document_window_for_menu_command<R: Runtime>(")
            .nth(1)
            .unwrap()
            .split("fn emit_menu_command<R: Runtime>(")
            .next()
            .unwrap();
        let may = helper
            .find("menu_command_may_reveal_document_window(")
            .unwrap();
        let record = helper
            .find("*LAST_REVEALING_COMMAND_DELIVERY.lock().unwrap() = Some(Instant::now());")
            .unwrap();
        assert!(may < record);
        assert!(helper.contains("&QUIT,"));
        assert!(helper[..record].ends_with("#[cfg(target_os = \"macos\")]\n    {\n        "));
        let handler = source
            .split("WindowEvent::CloseRequested { api, .. } => {")
            .nth(1)
            .unwrap();
        let hide = handler.find("window.hide()").unwrap();
        let prevent = handler.find("api.prevent_close();").unwrap();
        let decide = handler
            .find("if main_close_hides_document_window(")
            .unwrap();
        let read = handler
            .find("let last_revealing = *LAST_REVEALING_COMMAND_DELIVERY.lock().unwrap();")
            .unwrap();
        assert!(prevent < read && read < decide && decide < hide);
        // The menu-click discard and dialog dismissal run only when hiding.
        let hiding = &handler[decide..hide];
        assert!(hiding.contains("discard_menu_invocations(true)"));
        assert!(hiding.contains("dialog_windows::dismiss_owned("));
    }

    /// The moved macOS dot (20-30 px from the top) stays clear of Main: an inspector fitted at y 100
    /// with Main stacked from y 122 passed the 22 px check while Main covered 8 of the dot's 10 px.
    /// Fixed toolbars, and every palette on Windows and Linux, keep the 22 px strip.
    #[test]
    fn toolbar_clearance_covers_the_moved_close_dot_on_macos_resizable_palettes_only() {
        use ContentFitPlatform::{Linux, MacOs, Windows};
        assert_eq!(toolset_title_clearance_height(MacOs, true), 30.0);
        for (platform, resizable) in [
            (MacOs, false),
            (Windows, true),
            (Windows, false),
            (Linux, true),
            (Linux, false),
        ] {
            assert_eq!(
                toolset_title_clearance_height(platform, resizable),
                TOOLSET_TITLE_HEIGHT
            );
        }
        // The clearance reaches the dot's lower edge as App.css places it.
        let css = include_str!("../../src/App.css");
        let rule = css
            .split(".palette-window-shell > .palette-title .palette-close-button[data-resize-corner-inset=\"macos\"] {")
            .nth(1)
            .unwrap()
            .split('}')
            .next()
            .unwrap();
        let px = |block: &str, property: &str| -> f64 {
            block
                .lines()
                .map(str::trim)
                .find_map(|line| line.strip_prefix(&format!("{property}: ")))
                .and_then(|value| value.strip_suffix("px;"))
                .unwrap()
                .parse()
                .unwrap()
        };
        let dot = css.split("\n.palette-close-button {").nth(1).unwrap();
        let dot = dot.split('}').next().unwrap();
        assert_eq!(
            px(rule, "top") + px(dot, "height"),
            toolset_title_clearance_height(MacOs, true)
        );

        let area = ScreenRect::new(0.0, 0.0, 1440.0, 900.0);
        let main = ScreenRect::new(0.0, 122.0, 800.0, 40.0);
        let inspector = ToolsetWindowPosition { x: 40.0, y: 100.0 };
        let size = (280.0, 400.0);
        let place = |platform| {
            toolset_fit::frame_clear_of_toolbar(
                inspector,
                size,
                true,
                area,
                main,
                toolset_title_clearance_height(platform, true),
                resizable_toolset_zoom::TOOLSET_INSPECTOR_MIN_SIZE.1,
            )
        };
        // macOS: moved below Main, dot and all.
        let (moved, width, height, changed) = place(MacOs);
        assert!(changed);
        assert_eq!(
            (moved.x, moved.y, width, height),
            (40.0, 162.0, 280.0, 400.0)
        );
        // Windows and Linux keep their dot at the corner, so the inspector stays where it was.
        for platform in [Windows, Linux] {
            let (kept, _, _, changed) = place(platform);
            assert!(!changed);
            assert_eq!((kept.x, kept.y), (40.0, 100.0));
        }
        // A fixed toolbar at the same spot on macOS keeps the 22 px rule.
        let (_, _, _, changed) = toolset_fit::frame_clear_of_toolbar(
            inspector,
            size,
            false,
            area,
            main,
            toolset_title_clearance_height(MacOs, false),
            0.0,
        );
        assert!(!changed);
    }

    /// The Windows placement routine, compiled into every host's tests, keeps the 22 px strip for a
    /// resizable palette even when the tests run on a Mac: the inspector the macOS rule moves below
    /// Main (above) stays where the work-area clamp put it.
    #[test]
    fn the_windows_placement_keeps_the_22_px_clearance_on_every_test_host() {
        let area = ScreenRect::new(0.0, 0.0, 1440.0, 900.0);
        let monitor = ToolsetMonitor {
            identity: panel_window_frame::MonitorIdentity {
                name: None,
                position: (0, 0),
                size: (1440, 900),
            },
            scale: 1.0,
            work_area: area,
        };
        let main = ScreenRect::new(0.0, 122.0, 800.0, 40.0);
        // Partly off the left edge, so the clamp moves it and Main's clearance is judged.
        let (placement, adjusted, _) = clamp_toolset_frame_in_physical_space_clear_of(
            ToolsetFrameOrigin::Physical((-100, 100), 1.0),
            (280.0, 400.0),
            true,
            std::slice::from_ref(&monitor),
            &monitor,
            Some(main),
            None,
            panel_window_frame::RefitPalette::Other(panel_window_frame::VisibleFrameEdges::NONE),
        );
        assert!(adjusted);
        assert_eq!(placement.position, (0, 100));
        assert_eq!(placement.size, (280, 400));
        // The same palette through the macOS rule would go below Main.
        let (moved, _, _, changed) = toolset_fit::frame_clear_of_toolbar(
            ToolsetWindowPosition { x: 0.0, y: 100.0 },
            (280.0, 400.0),
            true,
            area,
            main,
            toolset_title_clearance_height(ContentFitPlatform::MacOs, true),
            resizable_toolset_zoom::TOOLSET_INSPECTOR_MIN_SIZE.1,
        );
        assert!(changed);
        assert_eq!(moved.y, 162.0);
    }

    /// Only macOS panel pages are marked for the corner-clear close dot (App.css), before they load.
    #[test]
    fn plugin_panel_pages_are_marked_for_the_resize_corner_on_macos_only() {
        assert_eq!(plugin_panel_page_initialization_script(false), None);
        let script = plugin_panel_page_initialization_script(true).unwrap();
        assert_eq!(
            script,
            "document.documentElement.setAttribute(\"data-resize-corner-inset\", \"macos\");"
        );
        let source = include_str!("lib.rs");
        let build = source
            .split("fn build_or_show_plugin_panel<R: Runtime>(")
            .nth(1)
            .unwrap()
            .split("fn current_plugin_panel_geometry<")
            .next()
            .unwrap();
        let mark = build
            .find("plugin_panel_page_initialization_script(cfg!(target_os = \"macos\"))")
            .unwrap();
        assert!(mark < build.find("builder.build()").unwrap());
        let css = include_str!("../../src/App.css");
        assert!(css.contains(
            ":root[data-resize-corner-inset=\"macos\"] .plugin-panel-window-title > .palette-close-button {"
        ));
    }

    /// The reveal runs inside the routed dispatch, after the palette key guard and before delivery,
    /// so a blocked command shows nothing and a delivered one lands in a window on screen.
    #[test]
    fn menu_dispatch_reveals_the_document_window_before_delivering_the_command() {
        let source = include_str!("lib.rs");
        let emit = source
            .split("fn emit_menu_command<R: Runtime>(")
            .nth(1)
            .unwrap()
            .split("fn emit_command_to_main<R: Runtime>(")
            .next()
            .unwrap();
        let guard = emit
            .find("panel_window::palette_blocks_menu(true, command_id)")
            .unwrap();
        let reveal = emit
            .find("reveal_document_window_for_menu_command(app, command_id);")
            .unwrap();
        let deliver = emit
            .find("return emit_command_to_main(app, command_id);")
            .unwrap();
        assert!(guard < reveal && reveal < deliver);
        let helper = source
            .split("fn reveal_document_window_for_menu_command<R: Runtime>(")
            .nth(1)
            .unwrap()
            .split("fn emit_menu_command<R: Runtime>(")
            .next()
            .unwrap();
        assert!(helper.contains("cfg!(target_os = \"macos\")"));
        assert!(helper.contains("ensure_main_window_visible(app)"));
    }

    /// Text editing actions follow the key window; other routed commands target the document.
    #[test]
    fn text_edit_commands_follow_the_key_window_and_other_commands_go_to_main() {
        assert_eq!(
            menu_command_target_label("edit.undo", Some("toolset-core-main")),
            "toolset-core-main"
        );
        assert_eq!(
            menu_command_target_label("edit.redo", Some("preferences")),
            "preferences"
        );
        assert_eq!(
            menu_command_target_label("edit.undo", Some(MAIN_WINDOW_LABEL)),
            MAIN_WINDOW_LABEL
        );
        assert_eq!(
            menu_command_target_label("edit.undo", None),
            MAIN_WINDOW_LABEL
        );
        assert_eq!(
            menu_command_target_label("edit.selectAll", Some("toolset-core-main")),
            "toolset-core-main"
        );
        assert_eq!(
            menu_command_target_label("clipboard.copyAs.smiles", Some("preferences")),
            MAIN_WINDOW_LABEL
        );
    }

    #[test]
    #[cfg(not(target_os = "linux"))]
    fn clipboard_edit_menu_commands_are_system_owned() {
        expect_false(is_routed_menu_command("clipboard.cut"));
        expect_false(is_routed_menu_command("clipboard.copy"));
        expect_false(is_routed_menu_command("clipboard.paste"));
    }

    #[test]
    #[cfg(target_os = "linux")]
    fn clipboard_edit_menu_commands_are_routed_on_linux() {
        for (command, expected) in [
            ("clipboard.cut", c"Cut"),
            ("clipboard.copy", c"Copy"),
            ("clipboard.paste", c"Paste"),
        ] {
            assert!(is_routed_menu_command(command), "{command}");
            assert_eq!(native_clipboard_edit_command(command), Some(expected));
            assert_eq!(menu_command_target_label(command, None), MAIN_WINDOW_LABEL);
            assert_eq!(
                menu_command_target_label(command, Some("dialog-main-pageSize-12")),
                "dialog-main-pageSize-12"
            );
        }
    }

    #[test]
    fn select_all_targets_the_focused_dialog_without_touching_document_selection() {
        let dialog = "dialog-main-pageSize-12";
        assert!(is_routed_menu_command("edit.selectAll"));
        assert_eq!(
            menu_command_target_label("edit.selectAll", Some(dialog)),
            dialog
        );
        assert_eq!(
            menu_command_target_label("edit.selectAll", Some(MAIN_WINDOW_LABEL)),
            MAIN_WINDOW_LABEL
        );
        assert_eq!(
            menu_command_target_label("edit.selectAll", None),
            MAIN_WINDOW_LABEL
        );
    }

    #[test]
    fn default_capability_allows_native_export_file_writes() {
        let capability = include_str!("../capabilities/default.json");
        let parsed: serde_json::Value =
            serde_json::from_str(capability).expect("default capability should parse");
        let permissions = parsed
            .pointer("/permissions")
            .and_then(serde_json::Value::as_array)
            .expect("default capability should declare permissions");

        // The save panel is the document window's alone (capabilities/document-dialogs.json).
        let dialogs: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/document-dialogs.json"))
                .expect("document dialogs capability should parse");
        assert_eq!(dialogs["windows"], serde_json::json!(["main"]));
        expect_true(
            dialogs["permissions"]
                .as_array()
                .expect("document dialogs permissions")
                .iter()
                .any(|permission| {
                    capability_permission_identifier(permission) == Some("dialog:allow-save")
                }),
        );
        expect_true(permissions.iter().any(|permission| {
            capability_permission_identifier(permission) == Some("fs:allow-write-text-file")
        }));
        expect_true(permissions.iter().any(|permission| {
            capability_permission_identifier(permission) == Some("fs:allow-write-file")
        }));
        expect_true(permissions.iter().any(|permission| {
            capability_permission_identifier(permission) == Some("allow-rasterize-svg")
        }));
    }

    #[test]
    fn screen_capture_capability_is_main_window_only() {
        let capture: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/screen-capture.json"))
                .expect("screen capture capability should parse");
        assert_eq!(capture["windows"], serde_json::json!(["main"]));
        let permissions = capture["permissions"]
            .as_array()
            .expect("screen capture permissions");
        for expected in [
            "allow-screen-capture-available",
            "allow-screen-capture-permission-status",
            "allow-request-screen-capture-permission",
            "allow-open-screen-capture-settings",
            "allow-capture-screen-region",
            "allow-relaunch-app",
        ] {
            assert!(permissions.iter().any(|value| value == expected));
        }
        let default = include_str!("../capabilities/default.json");
        for permission in [
            "allow-screen-capture-available",
            "allow-screen-capture-permission-status",
            "allow-request-screen-capture-permission",
            "allow-open-screen-capture-settings",
            "allow-capture-screen-region",
            "allow-relaunch-app",
        ] {
            assert!(!default.contains(permission));
        }
    }

    #[test]
    fn default_capability_allows_atomic_plugin_catalog_writes() {
        let capability = include_str!("../capabilities/default.json");
        let parsed: serde_json::Value =
            serde_json::from_str(capability).expect("default capability should parse");
        let permissions = parsed
            .pointer("/permissions")
            .and_then(serde_json::Value::as_array)
            .expect("default capability should declare permissions");

        for permission_id in ["fs:allow-write-text-file", "fs:allow-rename"] {
            let permission = permissions
                .iter()
                .find(|permission| {
                    capability_permission_identifier(permission) == Some(permission_id)
                })
                .unwrap_or_else(|| panic!("missing scoped permission {permission_id}"));
            let paths = permission
                .pointer("/allow")
                .and_then(serde_json::Value::as_array)
                .unwrap_or_else(|| panic!("{permission_id} should declare an allow scope"));

            let expected_paths: &[&str] = if permission_id == "fs:allow-rename" {
                &[
                    "$APPDATA/installed-plugins.json.tmp",
                    "$APPDATA/installed-plugins.json",
                ]
            } else {
                &["$APPDATA/installed-plugins.json.tmp"]
            };
            for &expected_path in expected_paths {
                expect_true(paths.iter().any(|entry| {
                    entry.pointer("/path").and_then(serde_json::Value::as_str)
                        == Some(expected_path)
                }));
            }
        }
    }

    #[test]
    fn default_capability_allows_toolset_startup_commands() {
        let capability = include_str!("../capabilities/default.json");
        let parsed: serde_json::Value =
            serde_json::from_str(capability).expect("default capability should parse");
        let permissions = parsed
            .pointer("/permissions")
            .and_then(serde_json::Value::as_array)
            .expect("default capability should declare permissions");

        for expected_permission in [
            "allow-load-toolset-customization-state",
            "allow-list-toolset-window-states",
            "allow-route-toolset-command",
            "allow-read-clipboard-payload",
            "allow-write-clipboard-text-items",
            "allow-open-toolset-window",
            "allow-close-toolset-window",
        ] {
            expect_true(permissions.iter().any(|permission| {
                permission
                    .as_str()
                    .is_some_and(|permission| permission == expected_permission)
            }));
        }
    }

    #[test]
    fn default_capability_allows_only_narrow_engine3d_commands() {
        let capability = include_str!("../capabilities/default.json");
        let parsed: serde_json::Value =
            serde_json::from_str(capability).expect("default capability should parse");
        let permissions = parsed
            .pointer("/permissions")
            .and_then(serde_json::Value::as_array)
            .expect("default capability should declare permissions");
        let granted = |expected: &str| {
            permissions.iter().any(|permission| {
                permission
                    .as_str()
                    .is_some_and(|permission| permission == expected)
            })
        };

        expect_true(granted("allow-engine3d-status"));
        for removed in [
            "allow-engine3d-sidecar-status",
            "allow-engine3d-sidecar-start-session",
            "allow-engine3d-sidecar-send-session",
            "allow-engine3d-sidecar-poll-session",
            "allow-engine3d-sidecar-stop-session",
        ] {
            expect_false(granted(removed));
        }
        expect_false(permissions.iter().any(|permission| {
            permission
                .as_str()
                .is_some_and(|permission| permission.contains("shell"))
        }));
    }

    #[test]
    fn bundle_config_declares_chemical_file_associations() {
        let config = include_str!("../tauri.conf.json");
        let parsed: serde_json::Value =
            serde_json::from_str(config).expect("tauri config should parse");
        let associations = parsed
            .pointer("/bundle/fileAssociations")
            .and_then(serde_json::Value::as_array)
            .expect("bundle.fileAssociations should exist");
        let extension_sets = associations
            .iter()
            .filter_map(|association| association.get("ext"))
            .filter_map(serde_json::Value::as_array)
            .map(|extensions| {
                extensions
                    .iter()
                    .filter_map(serde_json::Value::as_str)
                    .collect::<Vec<_>>()
            })
            .collect::<Vec<_>>();

        expect_true(
            extension_sets
                .iter()
                .any(|extensions| extensions.contains(&"chemdraft")),
        );
        expect_true(
            extension_sets
                .iter()
                .any(|extensions| extensions.contains(&"cdxml")),
        );
    }

    #[test]
    fn opened_documents_decode_by_byte_order_mark_and_never_fail() {
        let xml = "<CDXML><page id=\"1\"/></CDXML>";
        assert_eq!(decode_document_text(xml.as_bytes()), xml);
        let mut bom8 = vec![0xEF, 0xBB, 0xBF];
        bom8.extend_from_slice(xml.as_bytes());
        assert_eq!(decode_document_text(&bom8), xml);

        let units = xml.encode_utf16().collect::<Vec<_>>();
        let mut le = vec![0xFF, 0xFE];
        le.extend(units.iter().flat_map(|unit| unit.to_le_bytes()));
        assert_eq!(decode_document_text(&le), xml);
        let mut be = vec![0xFE, 0xFF];
        be.extend(units.iter().flat_map(|unit| unit.to_be_bytes()));
        assert_eq!(decode_document_text(&be), xml);

        let native = "{\"schemaVersion\":1}";
        assert_eq!(decode_document_text(native.as_bytes()), native);
    }

    /// NSIS ignores `rank`, so a Windows `.cdxml` association is never "Alternate": a per-user install
    /// writes HKCU's `.cdxml` default, which outranks ChemDraw's machine-wide registration. The
    /// Windows override (merged over tauri.conf.json, arrays replaced) must register `.chemdraft` only.
    #[test]
    fn windows_bundle_never_claims_cdxml() {
        let config = include_str!("../tauri.windows.conf.json");
        let parsed: serde_json::Value =
            serde_json::from_str(config).expect("windows tauri config should parse");
        let extensions = parsed
            .pointer("/bundle/fileAssociations")
            .and_then(serde_json::Value::as_array)
            .expect("the windows override must replace bundle.fileAssociations")
            .iter()
            .filter_map(|association| association.get("ext"))
            .filter_map(serde_json::Value::as_array)
            .flatten()
            .filter_map(serde_json::Value::as_str)
            .collect::<Vec<_>>();
        assert_eq!(extensions, ["chemdraft"]);
    }

    #[test]
    fn open_document_rejects_oversized_file() {
        let path =
            std::env::temp_dir().join(format!("chemdraft-open-oversized-{}", std::process::id()));
        let file = fs::File::create(&path).expect("create fixture");
        file.set_len(MAX_OPEN_DOCUMENT_BYTES + 1)
            .expect("size fixture");
        drop(file);
        let error = match open_document_payload_from_path(&path) {
            Ok(_) => panic!("oversized document must be refused"),
            Err(error) => error,
        };
        fs::remove_file(&path).expect("remove fixture");
        assert_eq!(
            error,
            format!(
                "Could not open {}: Document exceeds the 64 MB size limit",
                path.file_name().expect("file name").to_string_lossy()
            )
        );
    }

    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "android"))]
    #[test]
    fn opened_file_urls_read_document_payloads() {
        let path = std::env::temp_dir().join(format!(
            "chemdraft-open-test-{}.chemdraft",
            std::process::id()
        ));
        fs::write(&path, "<CDXML/>").expect("fixture should write");
        let url = tauri::Url::from_file_path(&path).expect("fixture path should become file URL");
        let payload = open_document_payload_from_url(&url)
            .expect("file URL should read")
            .expect("file URL should produce payload");

        expect_eq(path.to_string_lossy().to_string(), payload.path);
        expect_eq(
            path.file_name().unwrap().to_string_lossy().to_string(),
            payload.display_name,
        );
        expect_eq("<CDXML/>".to_string(), payload.contents);

        let _ = fs::remove_file(path);
    }

    #[test]
    fn structure_menu_commands_are_routed() {
        expect_true(is_routed_menu_command("structure.cleanup2d"));
        expect_true(is_routed_menu_command("structure.openInteractive3d"));
    }

    #[test]
    fn layout_menu_commands_are_routed() {
        expect_true(is_routed_menu_command("layout.group"));
        expect_true(is_routed_menu_command("layout.ungroup"));
    }

    #[test]
    fn spin3d_debugger_menu_command_is_routed() {
        expect_true(is_routed_menu_command(SPIN3D_DEBUGGER_TOGGLE_COMMAND_ID));
    }

    #[test]
    fn spin3d_debugger_window_route_is_not_a_toolset_window() {
        expect_eq(SPIN3D_DEBUGGER_WINDOW_LABEL, spin3d_debugger_window_label());
        expect_eq(SPIN3D_DEBUGGER_WINDOW_ROUTE, spin3d_debugger_window_route());
        // The debugger window must never be mistaken for a toolset palette window:
        // every toolset window label carries the `toolset-` prefix (see toolset_window_label).
        expect_false(spin3d_debugger_window_label().starts_with("toolset-"));
    }

    #[test]
    fn agent_bridge_is_disabled_without_explicit_launch_gate() {
        let status = agent_bridge_status_from(None, ["ChemDraft"]);

        expect_false(status.enabled);
        expect_eq("disabled", status.source.as_str());
    }

    #[test]
    fn agent_bridge_can_be_enabled_by_environment_flag() {
        let status = agent_bridge_status_from(Some("true"), ["ChemDraft"]);

        expect_true(status.enabled);
        expect_eq("environment", status.source.as_str());
    }

    #[test]
    fn agent_bridge_can_be_enabled_by_launch_argument() {
        let status = agent_bridge_status_from(None, ["ChemDraft", AGENT_BRIDGE_CLI_ARG]);

        expect_true(status.enabled);
        expect_eq("argument", status.source.as_str());
    }

    #[test]
    fn restoring_after_a_dialog_keeps_the_inspector_full_frame_fit() {
        // Resizable inspectors are fitted whole, whatever their title strip does; the title is
        // not even measured.
        for fitted in [false, true] {
            expect_true(restore_refits_toolset(true, fitted, || {
                panic!("an inspector's title strip is never measured")
            }));
        }
        // A palette the user left partly off-screen keeps its place while its grip rail is
        // reachable.
        expect_false(restore_refits_toolset(false, false, || true));
        expect_true(restore_refits_toolset(false, false, || false));
        // A frame ChemDraft fitted earlier still recovers.
        expect_true(restore_refits_toolset(false, true, || true));
        expect_true(toolset_is_resizable("core.molecularInspector"));
    }

    #[test]
    fn a_linux_palette_returns_to_its_pre_hide_frame_after_a_dialog() {
        // With the Linux decision folded in, a fitted palette whose title is reachable keeps its
        // frame; macOS and Windows still re-place it (restore_keeps_hidden_frame is false there).
        for linux in [false, true] {
            let keep = restore_keeps_hidden_frame(linux, false, Some((0, 150)));
            expect_eq(!linux, restore_refits_toolset(false, !keep, || true));
            expect_true(restore_refits_toolset(false, !keep, || false));
        }
    }

    #[test]
    fn only_linux_fixed_palettes_with_a_known_pre_hide_position_keep_it() {
        let hidden = Some((0, 150));
        expect_true(restore_keeps_hidden_frame(true, false, hidden));
        // Inspectors are fitted whole on restore, on every platform.
        expect_false(restore_keeps_hidden_frame(true, true, hidden));
        // No frame recorded before the hide: nothing to keep.
        expect_false(restore_keeps_hidden_frame(true, false, None));
        // macOS and Windows are unchanged.
        expect_false(restore_keeps_hidden_frame(false, false, hidden));
    }

    #[test]
    fn palette_diagnostics_need_the_switch_set_to_one() {
        expect_true(palette_focus_log_value_enabled(Some("1")));
        for value in [None, Some(""), Some("0"), Some("true"), Some(" 1")] {
            expect_false(palette_focus_log_value_enabled(value));
        }
        // Read at run time, on every platform, so a release build honors it.
        let source = include_str!("lib.rs");
        let start = source.find("const PALETTE_FOCUS_LOG_ENV_VAR").unwrap();
        let start = source[..start].rfind("\n\n").unwrap();
        let end = source.find("fn palette_focus_log_value_enabled(").unwrap();
        let gate = &source[start..end];
        expect_true(gate.contains("fn palette_focus_env_log_enabled()"));
        expect_false(gate.contains("#[cfg("));
        expect_false(gate.contains("debug_assertions"));
    }

    #[test]
    fn a_palette_is_pinned_before_every_show_that_maps_it_again() {
        let source = include_str!("lib.rs");
        let body = |signature: &str| {
            let start = source.find(signature).unwrap();
            let rest = &source[start..];
            &rest[..rest.find("\n}\n").unwrap()]
        };
        // After a dialog: decided from the frame recorded before the hide, pinned before the show.
        let restore = body("fn restore_utility_labels<");
        let hidden = restore.find(".hidden_position(&label)").unwrap();
        let pin = restore.find("pin_palette_for_map(").unwrap();
        let show = restore
            .find("restore_utility_in_document_group(&window)")
            .unwrap();
        expect_true(hidden < restore.find("toolset_grip_rail_reachable(").unwrap());
        expect_true(pin < show);
        // A palette shown again at its pin's clamp is moved back without waiting for a Moved event.
        expect_true(
            show < restore
                .find("correct_pinned_palette_after_map(&window")
                .unwrap(),
        );
        let suspend = body("async fn suspend_toolset_windows(");
        expect_true(suspend.find(".hiding_at(").unwrap() < suspend.find("window.hide()").unwrap());
        // A palette still pinned is remembered, and saved on close, at its pin, not at the clamp.
        expect_true(
            suspend.find("palette_position_to_keep(").unwrap()
                < suspend.find(".hiding_at(").unwrap(),
        );
        let close = body("fn close_toolset_window(");
        // (Saved through the off-screen guard, toolbar-offscreen-first-launch.)
        expect_true(
            close.find("palette_position_to_keep_at(").unwrap()
                < close.find("persist_toolset_position_on_screen(").unwrap(),
        );
        // The close hands the saved position to the pins for a reopen of the same window.
        expect_true(
            close.find("persist_toolset_position_on_screen(").unwrap()
                < close.find("pins.close(").unwrap(),
        );
        // Re-opened from View ▸ Toolbars: pinned from the position saved at a pinned close (read
        // before the recovery moves the frame), and moved back at once if shown at its clamp.
        let ensure = body("fn ensure_toolset_window<");
        let reopen = &ensure[..ensure.find("builder.build()").unwrap()];
        let reopen_at = reopen.find("closed_pin_for_map(&window)").unwrap();
        let reopen_pin = reopen.find("pin_palette_for_map(").unwrap();
        let reopen_show = reopen.find("window.show()").unwrap();
        expect_true(reopen_at < reopen.find("recover_offscreen_toolset_window(").unwrap());
        expect_true(reopen_at < reopen_pin);
        expect_true(reopen_pin < reopen_show);
        expect_true(
            reopen_show
                < reopen
                    .find("correct_pinned_palette_after_map(&window")
                    .unwrap(),
        );
        // The window manager's placement is caught before the suspension gate drops the event.
        let handler = &source[source
            .find("// Linux X11: a window manager placing")
            .unwrap()..];
        expect_true(
            handler.find("palette_moved_by_map(window)").unwrap()
                < handler.find("if utility_windows_suspended()").unwrap(),
        );
        // A destroyed palette's pin goes with it, even while a dialog suspends the palettes.
        expect_true(
            handler.find("pins.forget(window.label())").unwrap()
                < handler.find("if utility_windows_suspended()").unwrap(),
        );
    }

    #[test]
    fn closing_a_palette_hides_only_the_tooltip_shown_for_it() {
        expect_true(toolset_tooltip_owned_by(Some("core.art"), "core.art"));
        // Palette B's tooltip under the pointer survives palette A's close.
        expect_false(toolset_tooltip_owned_by(Some("core.rings"), "core.art"));
        // A hidden tooltip has no owner, so there is nothing to hide.
        expect_false(toolset_tooltip_owned_by(None, "core.art"));
    }

    #[test]
    fn a_pending_tooltip_reveal_cannot_show_for_a_closed_or_hidden_palette() {
        let mut asked = Vec::new();
        expect_true(toolset_tooltip_reveal_allowed(Some("core.art"), |id| {
            asked.push(id.to_owned());
            Some(true)
        }));
        assert_eq!(asked, ["core.art"]);
        // Closed (hidden) after the reveal was requested, or its window is already gone.
        expect_false(toolset_tooltip_reveal_allowed(Some("core.art"), |_| {
            Some(false)
        }));
        expect_false(toolset_tooltip_reveal_allowed(Some("core.art"), |_| None));
        // A reveal that names no palette keeps the old behavior and queries nothing.
        expect_true(toolset_tooltip_reveal_allowed(None, |_| unreachable!()));
        // Wiring: the show checks its source after the popover guard and before any placement,
        // on every platform, and records the owner only once the tooltip is shown.
        let source = include_str!("lib.rs");
        let start = source.find("fn show_toolset_tooltip_window(").unwrap();
        let show = &source[start..start + source[start..].find("\n}\n").unwrap()];
        let guard = show.find("toolset_tooltip_reveal_allowed(").unwrap();
        expect_true(show.find("toolset_tooltip_suppressed(").unwrap() < guard);
        expect_true(guard < show.find("set_window_global_logical_position").unwrap());
        expect_true(guard < show.find("#[cfg(").unwrap());
        let owner = show.find("*TOOLSET_TOOLTIP_OWNER").unwrap();
        expect_true(show.find("window.show()").unwrap() < owner);
        expect_true(show.find("orderFront(None)").unwrap() < owner);
    }

    #[test]
    fn linux_x11_tooltips_stack_above_their_palette_like_flyouts() {
        let open = ["main", "toolset-core-main", "toolset-plugin-my-tools"];
        let exists = |label: &str| open.contains(&label);
        expect_eq(
            "toolset-core-main",
            &toolset_tooltip_owner_label(Some("core.main"), exists),
        );
        expect_eq(
            "toolset-plugin-my-tools",
            &toolset_tooltip_owner_label(Some("plugin.my_tools"), exists),
        );
        // A gone palette, or a reveal that names none, falls back to the document window.
        expect_eq(
            MAIN_WINDOW_LABEL,
            &toolset_tooltip_owner_label(Some("core.arrows"), exists),
        );
        expect_eq(
            MAIN_WINDOW_LABEL,
            &toolset_tooltip_owner_label(None, exists),
        );

        // Wiring: X11/XWayland only, owner then show then raise, all best-effort, no activation.
        let source = include_str!("lib.rs");
        let start = source.find("fn show_toolset_tooltip_window(").unwrap();
        let show = &source[start..start + source[start..].find("\n}\n").unwrap()];
        let gate = show
            .find("let x11_stacking = utility_window::map_replaces_position(&app);")
            .unwrap();
        let parent = show
            .find("utility_window::set_transient_owner(&window, &owner)")
            .unwrap();
        let shown = show.find("window.show()").unwrap();
        let raise = show
            .find("utility_window::raise_after_queued_show(&window, current)")
            .unwrap();
        expect_true(gate < parent && parent < shown && shown < raise);
        for call in [parent, raise] {
            let before = &show[..call];
            let block = before.rfind("#[cfg(target_os = \"linux\")]\n    if x11_stacking {");
            expect_true(block.is_some_and(|block| !before[block..].contains("\n    }\n")));
        }
        expect_true(show[..parent].rfind("if let Err(error) =").unwrap() > gate);
        expect_true(show[..raise].rfind("if let Err(error) =").unwrap() > shown);
        // The raise is for this reveal only, and never while a dialog suspends the palettes.
        let current = &show[show.find("let current = move ||").unwrap()..raise];
        expect_true(current.contains("TOOLSET_TOOLTIP_REVEALS.load(Ordering::SeqCst) == reveal"));
        expect_true(current.contains("!utility_windows_suspended()"));
        expect_true(
            show.find("TOOLSET_TOOLTIP_REVEALS.fetch_add(1, Ordering::SeqCst)")
                .unwrap()
                < raise,
        );
        for activation in ["present", "set_focus", "request_user_attention"] {
            expect_false(show.contains(activation));
        }
        // Every hide invalidates a raise still queued for the last reveal.
        let start = source.find("fn hide_toolset_tooltip<R: Runtime>(").unwrap();
        let hide = &source[start..start + source[start..].find("\n}\n").unwrap()];
        expect_true(
            hide.find("TOOLSET_TOOLTIP_REVEALS.fetch_add(1, Ordering::SeqCst)")
                .unwrap()
                < hide.find("window.hide()").unwrap(),
        );
        // The raise waits for Tao's queued map and skips a hidden or replaced tooltip.
        let utility = include_str!("utility_window.rs");
        let start = utility
            .find("pub(super) fn raise_after_queued_show<R: Runtime>(")
            .unwrap();
        let queued = &utility[start..start + utility[start..].find("\n}\n").unwrap()];
        let idle = queued.find("gtk::glib::idle_add_local_once(").unwrap();
        let checks = queued
            .find("if !still_current() || !target.is_visible().unwrap_or(false) {")
            .unwrap();
        let raised = queued.find("raise(&target)").unwrap();
        expect_true(idle < checks && checks < raised);
        // A destroyed palette takes the tooltip it owns down with it (hidden, not destroyed).
        let handler = &source[source
            .find("// A destroyed palette's pin must not outlive it")
            .unwrap()..];
        let handler = &handler[..handler.find("if utility_windows_suspended()").unwrap()];
        let gate = handler
            .find("#[cfg(target_os = \"linux\")]\n                if utility_window::map_replaces_position(app) {")
            .unwrap();
        let owned = handler
            .find("let owns_tooltip = toolset_tooltip_owned_by(")
            .unwrap();
        expect_true(gate < owned);
        expect_true(owned < handler.find("hide_toolset_tooltip(app)").unwrap());
    }

    #[test]
    fn a_hidden_tooltip_is_not_restored_when_a_dialog_ends() {
        let mut state = utility_suspension::UtilitySuspension::default();
        state.begin(
            [
                ("toolset-core-art".into(), true, false, false),
                (TOOLSET_TOOLTIP_WINDOW_LABEL.into(), true, false, false),
            ],
            None,
        );
        expect_true(state.needs_restore(TOOLSET_TOOLTIP_WINDOW_LABEL));
        // What hide_toolset_tooltip does while the dialog is up (the pointer left, or the palette
        // hid its tooltip): the palette still comes back, the tooltip does not.
        state.closed(TOOLSET_TOOLTIP_WINDOW_LABEL);
        assert_eq!(
            state.release(false),
            Some(vec!["toolset-core-art".to_string()])
        );
        // Every hide drops the restore entry and the owner before hiding the window.
        let source = include_str!("lib.rs");
        let start = source.find("fn hide_toolset_tooltip<R: Runtime>(").unwrap();
        let hide = &source[start..start + source[start..].find("\n}\n").unwrap()];
        let window = hide.find("window.hide()").unwrap();
        expect_true(hide.find(".closed(TOOLSET_TOOLTIP_WINDOW_LABEL)").unwrap() < window);
        expect_true(hide.find(".take()").unwrap() < window);
        expect_false(hide.contains("#[cfg("));
    }

    #[test]
    fn the_shared_tooltip_hides_when_its_palette_closes_or_the_pointer_leaves() {
        let source = include_str!("lib.rs");
        let body = |signature: &str| {
            let start = source.find(signature).unwrap();
            let rest = &source[start..];
            &rest[..rest.find("\n}\n").unwrap()]
        };
        // Closing a palette hides the tooltip on every platform, but only once the close proceeds
        // (past the suspension gate and the closed mark) and only when the tooltip is this
        // palette's: another palette's tooltip under the pointer stays.
        let close = body("fn close_toolset_window(");
        let hide = close.find("hide_toolset_tooltip(&app)").unwrap();
        expect_true(close.find("if utility_windows_suspended()").unwrap() < hide);
        expect_true(
            close
                .find("mark_toolset_window_closed(&app, &toolset_id)?")
                .unwrap()
                < hide,
        );
        let owned = close
            .find("let owns_tooltip = toolset_tooltip_owned_by(")
            .unwrap();
        expect_true(owned < hide);
        expect_true(close[owned..hide].contains("TOOLSET_TOOLTIP_OWNER"));
        expect_true(close[owned..hide].contains("if owns_tooltip {"));
        expect_false(close[..hide].contains("#[cfg("));
        // macOS: the pointer feed's leave hides the native tooltip before telling the palette,
        // mirroring the Linux native leave (install_toolset_pointer_leave).
        let feed = body("fn start_palette_pointer_feed(app: tauri::AppHandle)");
        let leave = &feed[feed.find("fn emit_leave(").unwrap()..];
        let leave = &leave[..leave.find("\n    }\n").unwrap()];
        expect_true(
            leave.find("hide_toolset_tooltip(app)").unwrap()
                < leave.find("PALETTE_POINTER_LEAVE_EVENT").unwrap(),
        );
        let linux = body("fn install_toolset_pointer_leave<");
        expect_true(
            linux.find("hide_toolset_tooltip(&app)").unwrap()
                < linux.find("PALETTE_POINTER_LEAVE_EVENT").unwrap(),
        );
    }

    #[test]
    fn agent_bridge_check_survives_an_argument_that_is_not_unicode() {
        // A Linux file name is bytes; Windows command lines can hold an unpaired surrogate.
        // Neither may panic the launch, and the flag is still found beside them.
        #[cfg(unix)]
        let odd = {
            use std::os::unix::ffi::OsStrExt;
            std::ffi::OsStr::from_bytes(b"/tmp/caf\xe9.cdxml").to_os_string()
        };
        #[cfg(windows)]
        let odd = {
            use std::os::windows::ffi::OsStringExt;
            std::ffi::OsString::from_wide(&[0x63, 0xD800, 0x2E])
        };
        let flag = std::ffi::OsString::from(AGENT_BRIDGE_CLI_ARG);

        let status =
            agent_bridge_status_from(None, [std::ffi::OsString::from("ChemDraft"), odd.clone()]);
        expect_false(status.enabled);

        let status = agent_bridge_status_from(None, [odd, flag]);
        expect_true(status.enabled);
        expect_eq("argument", status.source.as_str());
    }

    #[test]
    fn engine3d_log_is_opt_in_with_exactly_one() {
        expect_true(engine3d_log_flag_enabled(Some("1")));
        expect_true(engine3d_log_flag_enabled(Some(" 1\n")));
        expect_true(!engine3d_log_flag_enabled(None));
        expect_true(!engine3d_log_flag_enabled(Some("")));
        expect_true(!engine3d_log_flag_enabled(Some("0")));
        expect_true(!engine3d_log_flag_enabled(Some("true")));
    }

    #[test]
    fn clipboard_byte_decoder_accepts_control_prefixed_utf8_payloads() {
        let text = decode_clipboard_text_bytes(b"\x04$RXN\x06M  END")
            .expect("control-prefixed UTF-8 should decode");

        expect_true(text.contains("$RXN"));
        expect_true(text.contains("M  END"));
    }

    #[test]
    fn clipboard_byte_decoder_accepts_utf16_payloads() {
        let text = "M  END";
        let bytes = text
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>();

        expect_eq(Some(text.to_string()), decode_clipboard_text_bytes(&bytes));
    }

    #[test]
    fn clipboard_byte_decoder_accepts_bomless_majority_cjk_payloads() {
        // CJK code points rarely null-pad either byte of a UTF-16 unit, so the null-parity ratio
        // that flags mostly-Latin text can't fire here — this is the exact "paste between two
        // ChemDraft instances mangles Chinese text" shape the decoder must still accept.
        let text = "苯甲酸";
        let bytes = text
            .encode_utf16()
            .flat_map(u16::to_le_bytes)
            .collect::<Vec<_>>();

        expect_eq(Some(text.to_string()), decode_clipboard_text_bytes(&bytes));
    }

    #[test]
    fn clipboard_byte_decoder_rejects_sparse_binary_that_decodes_into_private_use_glyphs() {
        // Null-free binary bytes reach the low-confidence sparse-null path; when they decode
        // into private-use code points (as byte-swapped or arbitrary data often does), the
        // extra-scrutiny filter must reject them instead of pasting them as "text".
        let bytes = vec![0xe1, 0xe1, 0xe1, 0xe1, 0xe1, 0xe1]; // decodes to U+E1E1 (PUA) x3 either order

        expect_eq(None, decode_clipboard_text_bytes(&bytes));
    }

    #[test]
    fn clipboard_byte_decoder_accepts_bom_prefixed_utf16_payloads() {
        let text = "苯甲酸";
        let mut bytes = vec![0xff, 0xfe];
        bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));

        expect_eq(Some(text.to_string()), decode_clipboard_text_bytes(&bytes));
    }

    #[test]
    fn clipboard_byte_decoder_rejects_null_heavy_binary_blobs() {
        // The shape of a WebKit custom-pasteboard-data / binary-plist blob: length-prefixed
        // fields whose null bytes land on BOTH parities. The old heuristic decoded blobs like
        // this as UTF-16 and produced CJK mojibake "text" that pasted as a text object.
        let mut bytes = vec![0x01, 0x00, 0x00, 0x00, 0x29, 0x00, 0x00, 0x00];
        bytes.extend(b"null:acff5040-3cd6-47ec-8888-000000000000".to_vec());
        bytes.extend(vec![
            0x00, 0x62, 0x70, 0x00, 0x00, 0x13, 0x37, 0x00, 0x81, 0x92,
        ]);

        expect_eq(None, decode_clipboard_text_bytes(&bytes));
    }

    #[test]
    fn clipboard_byte_decoder_rejects_bomless_utf16_with_scattered_nulls() {
        // 50% nulls overall (old trigger) but split across both parities — binary, not text.
        let bytes = vec![
            0x00, 0x41, 0x42, 0x00, 0x00, 0x43, 0x44, 0x00, 0x00, 0x45, 0x46, 0x00,
        ];

        expect_eq(None, decode_clipboard_text_bytes(&bytes));
    }

    #[test]
    fn webkit_custom_pasteboard_container_is_opaque() {
        expect_true(is_opaque_clipboard_type(
            "com.apple.WebKit.custom-pasteboard-data",
        ));
        expect_true(is_opaque_clipboard_type(
            "org.webkit.custom-pasteboard-data",
        ));
        expect_false(is_opaque_clipboard_type(
            "application/x-chemdraft-selection+json",
        ));
        expect_false(is_opaque_clipboard_type("com.mdli.molfile"));
        expect_false(is_opaque_clipboard_type("text/plain"));
    }

    // This stomps the user's clipboard. Run alone on macOS with:
    // cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml native_macos_multiformat_round_trip -- --ignored --test-threads=1
    #[test]
    #[ignore = "overwrites the user's native clipboard"]
    #[cfg(target_os = "macos")]
    fn native_macos_multiformat_round_trip() {
        use clipboard_formats::{macos_type_for_payload_type, native_test_data as fixture};

        let (items, png) = fixture::items();
        let items = validate_clipboard_items(items).expect("valid multi-format request");
        // The native transaction used by write_clipboard_items, without creating a Tauri runtime.
        let result = write_native_clipboard_items(&items);
        assert!(result.ok, "{:?}", result.failed);
        assert!(result.failed.is_empty());
        assert!(result.warnings.is_empty());
        assert_eq!(result.written.len(), 5);

        let payload = read_clipboard_payload_impl().expect("read native clipboard");
        for (kind, expected) in [
            (fixture::PRIVATE_TYPE, fixture::JSON),
            ("text/plain", fixture::TEXT),
            ("text/html", fixture::HTML),
            ("text/rtf", fixture::RTF),
        ] {
            let native_type = macos_type_for_payload_type(kind);
            assert!(payload.types.iter().any(|kind| kind == native_type));
            assert_eq!(
                payload
                    .text_items
                    .iter()
                    .find(|item| item.r#type == native_type)
                    .expect("text flavour reads back")
                    .text,
                expected
            );
        }
        assert!(payload.types.iter().any(|kind| kind == "public.png"));
        assert_eq!(payload.image_items.len(), 1);
        assert!(payload.skipped_image_items.is_empty());
        assert_eq!(payload.image_items[0].bytes_base64, {
            use base64::{engine::general_purpose::STANDARD, Engine};
            STANDARD.encode(&png)
        });
        let pasteboard = NSPasteboard::generalPasteboard();
        let data = pasteboard
            .dataForType(&NSString::from_str("public.png"))
            .expect("PNG reads back");
        clipboard_images::check_image_byte_length("public.png", data.length())
            .expect("PNG fits the clipboard image limit");
        assert_eq!(data.to_vec(), png);
    }

    /// Round-trips the real NSPasteboard, so it stomps the user's clipboard — run explicitly
    /// with `cargo test -- --ignored`. This is the cross-instance copy/paste contract: what
    /// one ChemDraft process writes natively, another must read back verbatim, and a WebKit
    /// custom-pasteboard container left by a webview copy must yield NO text item instead of
    /// UTF-16 mojibake.
    #[test]
    #[ignore]
    #[cfg(target_os = "macos")]
    fn native_pasteboard_round_trips_chemdraft_selection_and_skips_webkit_container() {
        use objc2_foundation::NSData;

        let selection_json = r#"{"kind":"chemdraft-selection","objects":[{"type":"molecule","atoms":[{"el":"C"},{"el":"O"}]}]}"#;
        write_native_clipboard_text_items(vec![ClipboardWriteTextItem {
            r#type: "application/x-chemdraft-selection+json".to_string(),
            text: selection_json.to_string(),
        }])
        .expect("native clipboard write should succeed");

        // What a webview copy leaves behind: binary, null-sprinkled container data.
        let mut container_bytes: Vec<u8> = vec![0x01, 0x00, 0x00, 0x00, 0x29, 0x00, 0x00, 0x00];
        container_bytes.extend(b"null:acff5040-3cd6-47ec".to_vec());
        container_bytes.extend(vec![
            0x00, 0x62, 0x70, 0x00, 0x00, 0x13, 0x37, 0x00, 0x81, 0x92,
        ]);
        let pasteboard = NSPasteboard::generalPasteboard();
        let container_type = NSString::from_str("com.apple.WebKit.custom-pasteboard-data");
        expect_true(
            pasteboard
                .setData_forType(Some(&NSData::with_bytes(&container_bytes)), &container_type),
        );

        let payload = read_clipboard_payload_impl().expect("native clipboard read should succeed");

        let selection_item = payload
            .text_items
            .iter()
            .find(|item| item.r#type == "application/x-chemdraft-selection+json")
            .expect("selection flavor should read back");
        expect_eq(selection_json.to_string(), selection_item.text.clone());
        expect_true(
            payload
                .types
                .iter()
                .any(|kind| kind == "com.apple.WebKit.custom-pasteboard-data"),
        );
        expect_true(
            !payload
                .text_items
                .iter()
                .any(|item| item.r#type == "com.apple.WebKit.custom-pasteboard-data"),
        );
    }

    #[test]
    fn clipboard_write_items_are_normalized_before_native_write() {
        let items = normalize_clipboard_write_text_items(vec![
            ClipboardWriteTextItem {
                r#type: " application/vnd.chemdraft.selection+json ".to_string(),
                text: "{}".to_string(),
            },
            ClipboardWriteTextItem {
                r#type: "text/plain".to_string(),
                text: "{}".to_string(),
            },
            ClipboardWriteTextItem {
                r#type: "text/plain".to_string(),
                text: "duplicate".to_string(),
            },
            ClipboardWriteTextItem {
                r#type: "".to_string(),
                text: "missing type".to_string(),
            },
        ])
        .expect("valid clipboard write items should normalize");

        expect_eq(
            vec![
                "application/vnd.chemdraft.selection+json".to_string(),
                "text/plain".to_string(),
            ],
            items
                .iter()
                .map(|item| item.r#type.clone())
                .collect::<Vec<_>>(),
        );
    }

    fn expect_true(value: bool) {
        assert!(value);
    }

    fn capability_permission_identifier(permission: &serde_json::Value) -> Option<&str> {
        permission.as_str().or_else(|| {
            permission
                .pointer("/identifier")
                .and_then(serde_json::Value::as_str)
        })
    }

    fn expect_false(value: bool) {
        assert!(!value);
    }

    fn expect_eq<T: PartialEq + std::fmt::Debug>(expected: T, actual: T) {
        assert_eq!(expected, actual);
    }
}
