use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};
use tauri::{
    ipc::Invoke,
    plugin::{Plugin, TauriPlugin},
    AppHandle, Manager, Runtime, Window,
};
use tauri_plugin_dialog::{
    DialogExt, FileAccessMode, FileDialogBuilder, FilePath, MessageDialogBuilder,
    MessageDialogButtons, MessageDialogKind, MessageDialogResult, PickerMode,
};
use tauri_plugin_fs::FsExt;

use super::native_dialog_parent::{begin_file_chooser, opens_chooser};

/// The dialog plugin as every Linux build registers it. Every build serves the file pickers itself,
/// so that each Open or Save holds the app-wide chooser slot from its decoded arguments until it
/// returns and its chooser is made transient for the window that asked (`native_dialog_parent`).
/// AppImage builds keep their own default folder and scope handling; other builds do what the
/// dialog plugin's own commands do. Every build shows its message prompts through [`prompt`].
pub(super) struct AppImageDialogs<R: Runtime> {
    pub(super) inner: TauriPlugin<R>,
}

impl<R: Runtime> Plugin<R> for AppImageDialogs<R> {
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

    fn initialization_script(&self) -> Option<String> {
        self.inner.initialization_script()
    }

    fn extend_api(&mut self, invoke: Invoke<R>) -> bool {
        // Keep the existing dialog command names and Tauri ACL. Use its native builder, and
        // continue to grant access only to the picked paths in both filesystem scopes.
        match invoke.message.command() {
            command if opens_chooser(command) => {
                let handler: fn(Invoke<R>) -> bool =
                    tauri::generate_handler![#![plugin(dialog)] open, save];
                handler(invoke)
            }
            "message" => {
                let handler: fn(Invoke<R>) -> bool =
                    tauri::generate_handler![#![plugin(dialog)] message];
                handler(invoke)
            }
            _ => self.inner.extend_api(invoke),
        }
    }
}

/// The dialog plugin's `message` command, shown through [`prompt`]: same arguments, same result.
#[tauri::command]
async fn message<R: Runtime>(
    window: Window<R>,
    title: Option<String>,
    message: String,
    kind: Option<MessageDialogKind>,
    buttons: Option<MessageDialogButtons>,
) -> MessageDialogResult {
    let mut dialog = prompt(
        window.app_handle(),
        Some(&window),
        title.as_deref(),
        &message,
    );
    if let Some(buttons) = buttons {
        dialog = dialog.buttons(gtk_buttons(buttons));
    }
    if let Some(kind) = kind {
        dialog = dialog.kind(kind);
    }
    dialog.blocking_show_with_result()
}

/// A message prompt from [`prompt`]. Showing it through here tells the parenting poll when it was
/// answered, so a prompt answered before any poll saw it does not keep the poll running.
pub(super) struct Prompt<R: Runtime> {
    builder: MessageDialogBuilder<R>,
    answered: Arc<AtomicBool>,
}

impl<R: Runtime> Prompt<R> {
    pub(super) fn kind(mut self, kind: MessageDialogKind) -> Self {
        self.builder = self.builder.kind(kind);
        self
    }

    fn buttons(mut self, buttons: MessageDialogButtons) -> Self {
        self.builder = self.builder.buttons(buttons);
        self
    }

    /// Show the prompt without waiting for it; `on_answer` gets the plugin's result.
    pub(super) fn show(self, on_answer: impl FnOnce(bool) + Send + 'static) {
        let answered = self.answered;
        self.builder.show(move |result| {
            answered.store(true, Ordering::Release);
            on_answer(result);
        });
    }

    fn blocking_show_with_result(self) -> MessageDialogResult {
        let result = self.builder.blocking_show_with_result();
        self.answered.store(true, Ordering::Release);
        result
    }
}

/// A message prompt that is safe to hand to rfd's GTK backend, made transient for the document
/// window once it appears. Every Linux prompt goes through here: the webview's `message` command,
/// the update notice and the shell-open error alike.
///
/// rfd 0.16 passes the message to `gtk_message_dialog_format_secondary_text` as the printf FORMAT,
/// so a '%' in it (a document named "100%s.chemdraft" in "Save changes to …?") read a missing
/// vararg and could crash the app; it also builds a `CString` from the title, the message and
/// custom button labels with `unwrap`, so an embedded NUL panicked.
pub(super) fn prompt<R: Runtime>(
    app: &AppHandle<R>,
    caller: Option<&Window<R>>,
    title: Option<&str>,
    message: &str,
) -> Prompt<R> {
    let text = PromptText::new(title, message);
    // tauri-plugin-dialog titles an untitled prompt with the package name, and rfd sets it as the
    // GTK window title.
    let shown = ShownPrompt {
        title: text
            .title
            .clone()
            .unwrap_or_else(|| app.package_info().name.clone()),
        body: text.shown,
    };
    let mut builder = app.dialog().message(text.format);
    if let Some(title) = text.title {
        builder = builder.title(title);
    }
    match caller {
        Some(window) => builder = builder.parent(window),
        None => {
            if let Some(main) = app.get_webview_window(super::MAIN_WINDOW_LABEL) {
                builder = builder.parent(&main);
            }
        }
    }
    let answered = Arc::new(AtomicBool::new(false));
    parent_message_dialog(app, caller.cloned(), shown, Arc::clone(&answered));
    Prompt { builder, answered }
}

/// The text of one prompt as rfd's GTK backend needs it.
#[derive(Debug, PartialEq, Eq)]
struct PromptText {
    /// The title, without NULs. rfd shows it through a "%s" format, so '%' is left alone.
    title: Option<String>,
    /// The message as a printf format whose output is `shown`: NULs removed, '%' doubled.
    format: String,
    /// The message as GTK will display it; the dialog is recognised by it.
    shown: String,
}

impl PromptText {
    fn new(title: Option<&str>, message: &str) -> Self {
        let shown = without_nul(message);
        Self {
            title: title.map(without_nul),
            format: shown.replace('%', "%%"),
            shown,
        }
    }
}

/// `CString::new` rejects an interior NUL, and rfd unwraps it. Nothing a person reads is lost.
fn without_nul(text: &str) -> String {
    text.replace('\0', "")
}

/// What GTK will show for one prompt; its dialog is recognised by both.
#[derive(Debug, PartialEq, Eq)]
struct ShownPrompt {
    /// The window title rfd sets.
    title: String,
    /// The secondary text: the message after printf formatting.
    body: String,
}

/// Whether a GTK message dialog is this prompt's: it did not exist when the prompt started, has no
/// parent yet, and shows this prompt's title and message. A dialog that matches only by message
/// (another prompt with the same text opened meanwhile) is not ours.
fn is_this_prompt(
    existed_at_snapshot: bool,
    has_parent: bool,
    title: Option<&str>,
    body: Option<&str>,
    expected: &ShownPrompt,
) -> bool {
    !existed_at_snapshot
        && !has_parent
        && title.unwrap_or_default() == expected.title
        && body == Some(expected.body.as_str())
}

/// Custom button labels become `CString`s in rfd too (they are not formats).
fn gtk_buttons(buttons: MessageDialogButtons) -> MessageDialogButtons {
    match buttons {
        MessageDialogButtons::OkCustom(ok) => MessageDialogButtons::OkCustom(without_nul(&ok)),
        MessageDialogButtons::OkCancelCustom(ok, cancel) => {
            MessageDialogButtons::OkCancelCustom(without_nul(&ok), without_nul(&cancel))
        }
        MessageDialogButtons::YesNoCancelCustom(yes, no, cancel) => {
            MessageDialogButtons::YesNoCancelCustom(
                without_nul(&yes),
                without_nul(&no),
                without_nul(&cancel),
            )
        }
        other => other,
    }
}

/// The document window's GTK window while it is visible, else nothing: the parent for a prompt or
/// chooser whose caller is hidden or gone. Callers look it up on every poll, since the document
/// window may be shown, or hidden, after the poll started.
pub(super) fn visible_document_parent<R: Runtime>(
    app: &AppHandle<R>,
) -> Option<gtk::ApplicationWindow> {
    use gtk::prelude::WidgetExt;

    app.get_webview_window(super::MAIN_WINDOW_LABEL)
        .and_then(|main| main.gtk_window().ok())
        .filter(|main| main.is_visible())
}

/// Make this prompt's GTK message dialog transient for the document window.
///
/// tauri-plugin-dialog passes the calling window as the parent, but rfd's GTK backend builds its
/// message box with `gtk_message_dialog_new(NULL, …)` and drops it. Without WM_TRANSIENT_FOR, KWin
/// does not keep the modal box above the document: any click that raises the document window
/// (a menu, the canvas) buried "Save changes before closing?" behind it, while the palettes stayed
/// hidden for the prompt and the menus stayed blocked, so ChemDraft looked frozen with its
/// toolbars gone. The box is created after this is queued, so poll for it on GTK's main thread
/// (nested `gtk_dialog_run` loops still dispatch timeouts) and give up after five seconds, or a
/// minute while there is no owner yet. A prompt answered before it could be parented ends the poll
/// at once, whether or not a poll ever saw it (`answered`, set when its response arrives).
///
/// Only this prompt's dialog is parented: one that did not exist when the prompt started, still
/// has no parent, and shows this prompt's title and message ([`is_this_prompt`]). Another
/// parentless message box that was already open (or opened by someone else meanwhile) is left
/// alone, and the poll does not stop on it.
///
/// The owner is looked up on every poll. A prompt raised while the document window is still
/// hidden, such as "ChemDraft Could Not Open a Document" for a launch argument (setup runs before
/// the document window's first paint shows it), waits for that window instead of staying
/// parentless, where one click on the document buried it ([`parent_poll_step`]).
fn parent_message_dialog<R: Runtime>(
    app: &AppHandle<R>,
    caller: Option<Window<R>>,
    shown: ShownPrompt,
    answered: Arc<AtomicBool>,
) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        use gtk::prelude::{Cast, GtkWindowExt, MessageDialogExt, WidgetExt};

        // Prefer the document window: palettes are hidden while a prompt is up.
        let owner = move || {
            visible_document_parent(&handle)
                .or_else(|| caller.as_ref().and_then(|caller| caller.gtk_window().ok()))
        };
        let message_dialogs = || {
            gtk::Window::list_toplevels()
                .into_iter()
                .filter_map(|widget| widget.downcast::<gtk::MessageDialog>().ok())
        };
        let earlier = message_dialogs().collect::<Vec<_>>();
        let started = std::time::Instant::now();
        let mut seen = false;
        let _ = gtk::glib::timeout_add_local(PARENT_POLL_INTERVAL, move || {
            let ours = message_dialogs().find(|dialog| {
                is_this_prompt(
                    earlier.contains(dialog),
                    dialog.transient_for().is_some(),
                    dialog.title().as_deref(),
                    dialog.secondary_text().as_deref(),
                    &shown,
                )
            });
            let parent = owner();
            // Answered: destroyed (no longer found), or only hidden once it had been shown.
            let showing = ours.as_ref().is_some_and(|dialog| dialog.is_visible());
            let found = ours.is_some() && (showing || !seen);
            let step = parent_poll_step(
                found,
                parent.is_some(),
                seen,
                answered.load(Ordering::Acquire),
                started.elapsed(),
            );
            seen |= showing;
            match step {
                PollStep::Parent => {
                    if let (Some(dialog), Some(parent)) = (ours, parent) {
                        dialog.set_transient_for(Some(parent.upcast_ref::<gtk::Window>()));
                    }
                    gtk::glib::ControlFlow::Break
                }
                PollStep::Wait => gtk::glib::ControlFlow::Continue,
                PollStep::GiveUp => gtk::glib::ControlFlow::Break,
            }
        });
    });
}

/// How often [`parent_message_dialog`] looks for its dialog and owner.
const PARENT_POLL_INTERVAL: std::time::Duration = std::time::Duration::from_millis(25);
/// Five seconds for the dialog to appear while an owner is there to take it.
const DIALOG_WAIT: std::time::Duration = std::time::Duration::from_secs(5);
/// A minute for the document window to appear: a slow first launch still shows it in time.
const OWNER_WAIT: std::time::Duration = std::time::Duration::from_secs(60);

/// What one poll of [`parent_message_dialog`] does.
#[derive(Debug, PartialEq, Eq)]
enum PollStep {
    /// Make the dialog transient for the owner, and stop.
    Parent,
    Wait,
    /// Stop without parenting: the time is up, or the prompt was answered before it could be.
    GiveUp,
}

/// A prompt whose response has arrived (`answered`) is done: stop, even if no poll ever saw its
/// dialog (answered within the first interval). Otherwise parent as soon as both this prompt's
/// dialog and a visible owner exist. A dialog that was shown on an earlier poll (`seen`) and is
/// gone now was answered: stop. Otherwise waiting on the dialog
/// alone stops [`DIALOG_WAIT`] after the poll started; while there is no owner yet the poll waits up
/// to [`OWNER_WAIT`], so a prompt from setup still ends up above the document window. Bounded by
/// time, not by callbacks, which a busy main loop delivers late.
fn parent_poll_step(
    found: bool,
    owner: bool,
    seen: bool,
    answered: bool,
    elapsed: std::time::Duration,
) -> PollStep {
    if answered {
        return PollStep::GiveUp;
    }
    if found && owner {
        return PollStep::Parent;
    }
    if seen && !found {
        return PollStep::GiveUp;
    }
    let limit = if owner { DIALOG_WAIT } else { OWNER_WAIT };
    if elapsed < limit {
        PollStep::Wait
    } else {
        PollStep::GiveUp
    }
}

#[derive(Deserialize)]
struct Filter {
    name: String,
    extensions: Vec<String>,
}

/// The options `save` takes, and the part of `open`'s that both commands share (the dialog plugin's
/// `SaveDialogOptions`).
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SaveOptions {
    title: Option<String>,
    default_path: Option<PathBuf>,
    can_create_directories: Option<bool>,
    #[serde(default)]
    filters: Vec<Filter>,
}

/// The options `open` takes: [`SaveOptions`] plus the pick mode, under the same flat camelCase keys
/// as the dialog plugin's `OpenDialogOptions`.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Options {
    #[serde(flatten)]
    common: SaveOptions,
    #[serde(default)]
    directory: bool,
    #[serde(default)]
    multiple: bool,
    #[serde(default)]
    recursive: bool,
    /// Decoded as the dialog plugin's `PickerMode` on ordinary builds only ([`PickerOptions`]).
    /// AppImage builds have always ignored it, whatever its value, and still do.
    picker_mode: Option<serde_json::Value>,
    /// Decoded as the dialog plugin's `FileAccessMode` on ordinary builds only, as `picker_mode`.
    file_access_mode: Option<serde_json::Value>,
}

/// `open`'s picker and access modes, decoded with the dialog plugin's own types.
#[derive(Default)]
struct PickerOptions {
    picker_mode: Option<PickerMode>,
    file_access_mode: Option<FileAccessMode>,
}

impl PickerOptions {
    fn decode(options: &Options) -> tauri_plugin_dialog::Result<Self> {
        fn field<T: serde::de::DeserializeOwned>(
            value: &Option<serde_json::Value>,
        ) -> tauri_plugin_dialog::Result<Option<T>> {
            value
                .clone()
                .map(serde_json::from_value)
                .transpose()
                .map_err(|error| {
                    std::io::Error::new(std::io::ErrorKind::InvalidInput, error).into()
                })
        }
        Ok(Self {
            picker_mode: field(&options.picker_mode)?,
            file_access_mode: field(&options.file_access_mode)?,
        })
    }
}

/// The AppImage's launch-folder directory for file dialogs, or `None` on every other Linux build.
fn appimage_dialog_directory<R: Runtime>(window: &Window<R>) -> Option<PathBuf> {
    window
        .state::<super::linux_startup::Startup>()
        .appimage
        .as_ref()
        .map(|appimage| appimage.dialogs.clone())
}

/// Where a chooser opens: its folder, and the file name it suggests.
#[derive(Debug, Default, PartialEq, Eq)]
struct StartLocation {
    directory: Option<PathBuf>,
    file_name: Option<String>,
}

/// AppImage builds: a relative or missing default path is taken from the launch folder
/// (`linux_startup::file_dialog_default_path`); an existing folder opens as itself, and anything
/// else opens its parent with its name suggested.
fn appimage_start_location(default_path: Option<&Path>, dialogs: &Path) -> StartLocation {
    let path = super::linux_startup::file_dialog_default_path(default_path, dialogs);
    if path.is_dir() {
        return StartLocation {
            directory: Some(path),
            file_name: None,
        };
    }
    match (path.parent(), path.file_name()) {
        (Some(parent), Some(name)) => StartLocation {
            directory: Some(parent.to_owned()),
            file_name: Some(name.to_string_lossy().into_owned()),
        },
        _ => StartLocation::default(),
    }
}

/// Other Linux builds: the dialog plugin's own default path (2.7.1 `set_default_path`). No default
/// path sets nothing; the path is normalized; an existing folder opens as itself; a file or a path
/// that does not exist opens its parent, when it has a nonempty one, with its name suggested; a
/// path that cannot be split opens as a folder.
fn plugin_start_location(default_path: Option<&Path>) -> StartLocation {
    let Some(default_path) = default_path else {
        return StartLocation::default();
    };
    let default_path: PathBuf = default_path.components().collect();
    if !default_path.is_file() && default_path.exists() {
        return StartLocation {
            directory: Some(default_path),
            file_name: None,
        };
    }
    match (default_path.parent(), default_path.file_name()) {
        (Some(parent), Some(name)) => StartLocation {
            directory: (parent.components().count() > 0).then(|| parent.to_owned()),
            file_name: Some(name.to_string_lossy().into_owned()),
        },
        _ => StartLocation {
            directory: Some(default_path),
            file_name: None,
        },
    }
}

/// The chooser both commands open: start location by packaging (`appimage` is the AppImage's
/// dialog folder), then title, create-folder setting and filters.
fn file_dialog<R: Runtime>(
    window: &Window<R>,
    options: &SaveOptions,
    appimage: Option<&Path>,
) -> FileDialogBuilder<R> {
    let start = match appimage {
        Some(dialogs) => appimage_start_location(options.default_path.as_deref(), dialogs),
        None => plugin_start_location(options.default_path.as_deref()),
    };
    let mut dialog = window.dialog().file();
    if let Some(directory) = start.directory {
        dialog = dialog.set_directory(directory);
    }
    if let Some(file_name) = start.file_name {
        dialog = dialog.set_file_name(file_name);
    }
    if let Some(title) = &options.title {
        dialog = dialog.set_title(title);
    }
    if let Some(can_create) = options.can_create_directories {
        dialog = dialog.set_can_create_directories(can_create);
    }
    for filter in &options.filters {
        let extensions: Vec<_> = filter.extensions.iter().map(String::as_str).collect();
        dialog = dialog.add_filter(&filter.name, &extensions);
    }
    dialog
}

#[derive(Serialize)]
#[serde(untagged)]
enum Selection {
    One(Option<FilePath>),
    Many(Option<Vec<FilePath>>),
}

impl Selection {
    fn picked(&self) -> &[FilePath] {
        match self {
            Selection::One(path) => path.as_slice(),
            Selection::Many(paths) => paths.as_deref().unwrap_or_default(),
        }
    }

    /// What `open` returns once the picked paths are in scope: the AppImage returns them as picked;
    /// other builds return them simplified, as the dialog plugin does.
    fn returned(self, appimage: bool) -> Self {
        if appimage {
            return self;
        }
        match self {
            Selection::One(path) => Selection::One(path.map(FilePath::simplified)),
            Selection::Many(paths) => Selection::Many(
                paths.map(|paths| paths.into_iter().map(FilePath::simplified).collect()),
            ),
        }
    }
}

/// What `save` returns once the chosen path is in scope, as [`Selection::returned`].
fn saved_path(chosen: Option<FilePath>, appimage: bool) -> Option<FilePath> {
    if appimage {
        chosen
    } else {
        chosen.map(FilePath::simplified)
    }
}

#[tauri::command]
async fn open<R: Runtime>(
    window: Window<R>,
    options: Options,
) -> tauri_plugin_dialog::Result<Selection> {
    let appimage = appimage_dialog_directory(&window);
    let picker = match appimage {
        Some(_) => PickerOptions::default(),
        None => PickerOptions::decode(&options)?,
    };
    // Held until this command returns, whatever it returns.
    let _chooser_request = begin_file_chooser(window.clone()).await?;
    let mut dialog = file_dialog(&window, &options.common, appimage.as_deref());
    if let Some(picker_mode) = picker.picker_mode {
        dialog = dialog.set_picker_mode(picker_mode);
    }
    if let Some(file_access_mode) = picker.file_access_mode {
        dialog = dialog.set_file_access_mode(file_access_mode);
    }
    let selection = match (options.directory, options.multiple) {
        (false, false) => Selection::One(dialog.blocking_pick_file()),
        (false, true) => Selection::Many(dialog.blocking_pick_files()),
        (true, false) => Selection::One(dialog.blocking_pick_folder()),
        (true, true) => Selection::Many(dialog.blocking_pick_folders()),
    };
    for path in selection.picked() {
        grant_path(
            &window,
            path,
            options.directory,
            options.recursive,
            appimage.is_some(),
        )?;
    }
    Ok(selection.returned(appimage.is_some()))
}

#[tauri::command]
async fn save<R: Runtime>(
    window: Window<R>,
    options: SaveOptions,
) -> tauri_plugin_dialog::Result<Option<FilePath>> {
    let appimage = appimage_dialog_directory(&window);
    // Held until this command returns, whatever it returns.
    let _chooser_request = begin_file_chooser(window.clone()).await?;
    let chosen = file_dialog(&window, &options, appimage.as_deref())
        .set_parent(&window)
        .blocking_save_file();
    if let Some(path) = &chosen {
        grant_path(&window, path, false, false, appimage.is_some())?;
    }
    Ok(saved_path(chosen, appimage.is_some()))
}

/// Grant one picked path: a folder to the fs scope as `recursive` asks and to Tauri's own scope
/// recursively; a file to each scope by itself. A pick that is not a local path fails the command
/// on the AppImage (`strict`, as before) and is skipped elsewhere, as the dialog plugin skips it.
fn grant_path<R: Runtime>(
    window: &Window<R>,
    picked: &FilePath,
    directory: bool,
    recursive: bool,
    strict: bool,
) -> tauri_plugin_dialog::Result<()> {
    let path = match picked.clone().into_path() {
        Ok(path) => path,
        Err(error) if strict => return Err(error.into()),
        Err(_) => return Ok(()),
    };
    let scope = window.state::<tauri::scope::Scopes>();
    if directory {
        if let Some(fs_scope) = window.try_fs_scope() {
            fs_scope.allow_directory(&path, recursive)?;
        }
        scope.allow_directory(&path, true)?;
    } else {
        if let Some(fs_scope) = window.try_fs_scope() {
            fs_scope.allow_file(&path)?;
        }
        scope.allow_file(&path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// What a printf-family function prints for a format with no conversions but "%%".
    fn printf_output(format: &str) -> Option<String> {
        let mut out = String::new();
        let mut chars = format.chars();
        while let Some(character) = chars.next() {
            // Anything but "%%" would read a vararg rfd never passes.
            if character == '%' && chars.next() != Some('%') {
                return None;
            }
            out.push(character);
        }
        Some(out)
    }

    #[test]
    fn a_percent_in_the_message_is_a_literal_for_gtk() {
        for message in [
            "Save changes to \"100%s.chemdraft\" before closing?",
            "Yield 92% after %n %d %x %p %%",
            "%",
            "trailing %",
            "no conversions at all",
            "",
        ] {
            let text = PromptText::new(None, message);
            assert_eq!(text.shown, message);
            assert_eq!(
                printf_output(&text.format).as_deref(),
                Some(message),
                "{message}"
            );
        }
    }

    #[test]
    fn nul_characters_never_reach_cstring() {
        let text = PromptText::new(Some("Close\0 100%s"), "Save \"a\0b%s\"?\0");
        // The title goes through rfd's own "%s", so its '%' stays single.
        assert_eq!(text.title.as_deref(), Some("Close 100%s"));
        assert_eq!(text.shown, "Save \"ab%s\"?");
        assert_eq!(text.format, "Save \"ab%%s\"?");
        for text in [text.title.unwrap(), text.shown, text.format] {
            assert!(std::ffi::CString::new(text).is_ok());
        }
        assert_eq!(PromptText::new(None, "x").title, None);
    }

    #[test]
    fn only_a_new_parentless_dialog_with_this_title_and_message_is_ours() {
        let shown = ShownPrompt {
            title: "ChemDraft".into(),
            body: "Save changes to \"100%s.chemdraft\" before closing?".into(),
        };
        let ours = |existed: bool, parented: bool, title: Option<&str>, body: Option<&str>| {
            is_this_prompt(existed, parented, title, body, &shown)
        };
        let body = Some(shown.body.as_str());
        assert!(ours(false, false, Some("ChemDraft"), body));
        // Already open when the prompt started, or already parented.
        assert!(!ours(true, false, Some("ChemDraft"), body));
        assert!(!ours(false, true, Some("ChemDraft"), body));
        // Same message under another title: someone else's prompt.
        assert!(!ours(false, false, Some("Other App"), body));
        assert!(!ours(false, false, None, body));
        // Same title, other message, or no message.
        assert!(!ours(false, false, Some("ChemDraft"), Some("Save?")));
        assert!(!ours(false, false, Some("ChemDraft"), None));

        // An empty title matches a window GTK reports as untitled.
        let untitled = ShownPrompt {
            title: String::new(),
            body: "x".into(),
        };
        assert!(is_this_prompt(false, false, None, Some("x"), &untitled));
        assert!(is_this_prompt(false, false, Some(""), Some("x"), &untitled));
    }

    #[test]
    fn a_startup_prompt_waits_for_the_document_window_before_parenting() {
        let ms = std::time::Duration::from_millis;
        // The usual case: the document is up and the box appears within a few polls.
        assert_eq!(
            parent_poll_step(false, true, false, false, ms(25)),
            PollStep::Wait
        );
        assert_eq!(
            parent_poll_step(true, true, false, false, ms(75)),
            PollStep::Parent
        );
        // A launch-argument error: setup raises it before the document window is shown. The box
        // is found but must wait, well past the five seconds a missing box is given.
        assert_eq!(
            parent_poll_step(true, false, false, false, ms(25)),
            PollStep::Wait
        );
        assert_eq!(
            parent_poll_step(true, false, true, false, DIALOG_WAIT + ms(25)),
            PollStep::Wait
        );
        assert_eq!(
            parent_poll_step(true, true, true, false, DIALOG_WAIT + ms(25)),
            PollStep::Parent
        );
        assert_eq!(
            parent_poll_step(true, false, true, false, OWNER_WAIT),
            PollStep::GiveUp
        );
        // A box that never appears is given up after five seconds once the owner is there.
        assert_eq!(
            parent_poll_step(false, true, false, false, DIALOG_WAIT),
            PollStep::GiveUp
        );
        assert_eq!(
            parent_poll_step(false, false, false, false, DIALOG_WAIT),
            PollStep::Wait
        );
    }

    #[test]
    fn a_startup_prompt_answered_before_its_owner_appears_ends_the_poll() {
        let ms = std::time::Duration::from_millis;
        // Found, no owner yet: wait.
        assert_eq!(
            parent_poll_step(true, false, false, false, ms(25)),
            PollStep::Wait
        );
        // The user answered it: the dialog is gone, so stop at once, owner or not.
        assert_eq!(
            parent_poll_step(false, false, true, false, ms(50)),
            PollStep::GiveUp
        );
        assert_eq!(
            parent_poll_step(false, true, true, false, ms(50)),
            PollStep::GiveUp
        );
    }

    #[test]
    fn a_prompt_answered_before_any_poll_saw_it_ends_the_poll() {
        let ms = std::time::Duration::from_millis;
        // Answered within the first 25 ms: never seen, no owner yet. Without the answer the poll
        // would wait for the owner for a minute.
        assert_eq!(
            parent_poll_step(false, false, false, false, ms(25)),
            PollStep::Wait
        );
        assert_eq!(
            parent_poll_step(false, false, false, true, ms(25)),
            PollStep::GiveUp
        );
        // Still listed while GTK tears it down, owner or not: nothing left to parent.
        assert_eq!(
            parent_poll_step(true, true, false, true, ms(25)),
            PollStep::GiveUp
        );
        assert_eq!(
            parent_poll_step(true, false, true, true, ms(25)),
            PollStep::GiveUp
        );
    }

    /// A fresh, empty folder for one test.
    fn scratch_folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!(
            "chemdraft-dialog-start-{}-{name}",
            std::process::id()
        ));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn start(directory: Option<PathBuf>, file_name: Option<&str>) -> StartLocation {
        StartLocation {
            directory,
            file_name: file_name.map(str::to_owned),
        }
    }

    #[test]
    fn the_appimage_opens_its_choosers_from_the_launch_folder() {
        let launch = scratch_folder("appimage");
        std::fs::create_dir(launch.join("molecules")).unwrap();
        let at = |default: Option<&Path>| appimage_start_location(default, &launch);
        // No default path, or an empty one: the launch folder itself.
        assert_eq!(at(None), start(Some(launch.clone()), None));
        assert_eq!(at(Some(Path::new(""))), start(Some(launch.clone()), None));
        // A relative name: in the launch folder, suggested.
        assert_eq!(
            at(Some(Path::new("benzene.cdxml"))),
            start(Some(launch.clone()), Some("benzene.cdxml"))
        );
        // A relative folder that exists opens as itself.
        assert_eq!(
            at(Some(Path::new("molecules"))),
            start(Some(launch.join("molecules")), None)
        );
        // An absolute path is kept.
        let elsewhere = scratch_folder("appimage-elsewhere");
        assert_eq!(
            at(Some(&elsewhere.join("new.cdxml"))),
            start(Some(elsewhere.clone()), Some("new.cdxml"))
        );
        let _ = std::fs::remove_dir_all(launch);
        let _ = std::fs::remove_dir_all(elsewhere);
    }

    #[test]
    fn other_linux_builds_open_their_choosers_as_the_dialog_plugin_does() {
        let root = scratch_folder("plugin");
        std::fs::create_dir(root.join("molecules")).unwrap();
        std::fs::write(root.join("benzene.cdxml"), "").unwrap();
        // No default path: nothing is set, and the chooser picks its own folder.
        assert_eq!(plugin_start_location(None), StartLocation::default());
        // An existing folder opens as itself, normalized.
        assert_eq!(
            plugin_start_location(Some(&root.join("molecules/."))),
            start(Some(root.join("molecules")), None)
        );
        // An existing file, or a path that does not exist: its folder, its name suggested.
        assert_eq!(
            plugin_start_location(Some(&root.join("benzene.cdxml"))),
            start(Some(root.clone()), Some("benzene.cdxml"))
        );
        assert_eq!(
            plugin_start_location(Some(&root.join("new.cdxml"))),
            start(Some(root.clone()), Some("new.cdxml"))
        );
        // A bare name has no parent to open: only the name is suggested (no launch folder here).
        assert_eq!(
            plugin_start_location(Some(Path::new("draft-without-a-folder.cdxml"))),
            start(None, Some("draft-without-a-folder.cdxml"))
        );
        // A path that cannot be split is set as the folder.
        assert_eq!(
            plugin_start_location(Some(Path::new(""))),
            start(Some(PathBuf::new()), None)
        );
        let _ = std::fs::remove_dir_all(root);
    }

    #[test]
    fn open_and_save_take_the_dialog_plugin_s_flat_options() {
        let open: Options = serde_json::from_value(serde_json::json!({
            "title": "Open", "defaultPath": "/tmp/a.cdxml", "canCreateDirectories": true,
            "filters": [{ "name": "CDXML", "extensions": ["cdxml"] }],
            "directory": true, "multiple": true, "recursive": true,
            "pickerMode": "document", "fileAccessMode": "scoped"
        }))
        .unwrap();
        assert_eq!(open.common.title.as_deref(), Some("Open"));
        assert_eq!(
            open.common.default_path.as_deref(),
            Some(Path::new("/tmp/a.cdxml"))
        );
        assert_eq!(open.common.can_create_directories, Some(true));
        assert_eq!(open.common.filters[0].name, "CDXML");
        assert_eq!(open.common.filters[0].extensions, ["cdxml"]);
        assert!(open.directory && open.multiple && open.recursive);
        let picker = PickerOptions::decode(&open).unwrap();
        assert!(matches!(picker.picker_mode, Some(PickerMode::Document)));
        assert!(matches!(
            picker.file_access_mode,
            Some(FileAccessMode::Scoped)
        ));

        let bare: Options = serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(!bare.directory && !bare.multiple && !bare.recursive);
        assert!(bare.common.filters.is_empty());
        let picker = PickerOptions::decode(&bare).unwrap();
        assert!(picker.picker_mode.is_none() && picker.file_access_mode.is_none());

        // The AppImage has always accepted (and ignored) any picker value; the dialog plugin, which
        // ordinary builds follow, rejects one it does not know.
        let unknown: Options =
            serde_json::from_value(serde_json::json!({ "pickerMode": "everything" })).unwrap();
        assert!(PickerOptions::decode(&unknown).is_err());

        let save: SaveOptions = serde_json::from_value(serde_json::json!({
            "title": "Save As", "defaultPath": "benzene.cdxml", "directory": true
        }))
        .unwrap();
        assert_eq!(save.title.as_deref(), Some("Save As"));
        assert_eq!(
            save.default_path.as_deref(),
            Some(Path::new("benzene.cdxml"))
        );
    }

    #[test]
    fn open_and_save_return_the_shapes_the_frontend_reads() {
        let file = |path: &str| FilePath::Path(PathBuf::from(path));
        for appimage in [true, false] {
            let returned =
                |selection: Selection| serde_json::to_value(selection.returned(appimage)).unwrap();
            assert_eq!(
                returned(Selection::One(Some(file("/tmp/a.cdxml")))),
                serde_json::json!("/tmp/a.cdxml")
            );
            assert_eq!(
                returned(Selection::Many(Some(vec![
                    file("/tmp/a.cdxml"),
                    file("/tmp/molecules")
                ]))),
                serde_json::json!(["/tmp/a.cdxml", "/tmp/molecules"])
            );
            // Cancelled.
            assert_eq!(returned(Selection::One(None)), serde_json::Value::Null);
            assert_eq!(returned(Selection::Many(None)), serde_json::Value::Null);
            assert_eq!(
                serde_json::to_value(saved_path(Some(file("/tmp/a.cdxml")), appimage)).unwrap(),
                serde_json::json!("/tmp/a.cdxml")
            );
            assert_eq!(
                serde_json::to_value(saved_path(None, appimage)).unwrap(),
                serde_json::Value::Null
            );
        }
        // Only what was actually picked is granted a scope.
        assert_eq!(Selection::One(None).picked().len(), 0);
        assert_eq!(Selection::Many(None).picked().len(), 0);
        assert_eq!(Selection::One(Some(file("/tmp/a"))).picked().len(), 1);
        assert_eq!(
            Selection::Many(Some(vec![file("/tmp/a"), file("/tmp/b")]))
                .picked()
                .len(),
            2
        );
    }

    #[test]
    fn custom_button_labels_lose_their_nul_characters() {
        let labels = |buttons: MessageDialogButtons| match buttons {
            MessageDialogButtons::OkCustom(ok) => vec![ok],
            MessageDialogButtons::OkCancelCustom(ok, cancel) => vec![ok, cancel],
            MessageDialogButtons::YesNoCancelCustom(yes, no, cancel) => vec![yes, no, cancel],
            _ => Vec::new(),
        };
        assert_eq!(
            labels(gtk_buttons(MessageDialogButtons::OkCustom("O\0K".into()))),
            ["OK"]
        );
        assert_eq!(
            labels(gtk_buttons(MessageDialogButtons::OkCancelCustom(
                "Save 100%".into(),
                "Can\0cel".into()
            ))),
            ["Save 100%", "Cancel"]
        );
        assert_eq!(
            labels(gtk_buttons(MessageDialogButtons::YesNoCancelCustom(
                "\0Save".into(),
                "Don't Save".into(),
                "Cancel\0".into()
            ))),
            ["Save", "Don't Save", "Cancel"]
        );
        assert!(matches!(
            gtk_buttons(MessageDialogButtons::YesNo),
            MessageDialogButtons::YesNo
        ));
    }
}
