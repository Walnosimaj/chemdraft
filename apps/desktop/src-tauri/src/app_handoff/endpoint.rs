use super::{
    super::assistant_mcp::session::{self, ToolCallClaim, ToolCallLife},
    arming::{
        self, ApprovedBuild, ApprovedRetry, AssistantArm, ConsentSave, MenuInvocation,
        ResultSession, SaveBoundary, Saving, Submission,
    },
    catalog::{self, InstallRevision, Plugin},
    command_line::{Pipeline, Platform, Values},
    consent::{self, Authorization, Decision, Entry, ListedConsent, Row, Store},
    dialogs::{self, Action, NativeAnswer},
    identity::{App, Error as IdentityError, ExecutableIdentity, Opening},
    picker, retry, runner, setup,
    temp_files::{self, TempFiles},
    wire::{
        self, Candidate, CandidateResult, ChooseResult, ChosenApp, OpenRequest, OpenResult,
        Request, RunCode, RunRequest, RunResult, SendCode, SendRequest, SendResult, Sequence,
        StatusResult,
    },
    workspace,
};
use serde::Serialize;
use serde_json::Value;
use std::{
    any::Any,
    cell::Cell,
    collections::HashMap,
    ffi::OsString,
    future::Future,
    io,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant, SystemTime},
};
use tauri::{
    ipc::{InvokeBody, Request as IpcRequest},
    AppHandle, Manager, WebviewWindow,
};
use tokio::sync::watch;

fn send_template_digest() -> String {
    use sha2::{Digest, Sha256};
    format!(
        "{:x}",
        Sha256::digest(br#"{"operation":"openSelectedAppWithTemporaryFile"}"#)
    )
}

const REMEMBERED_REFUSAL: &str = "You chose to refuse this app handoff. To ask again, revoke the decision under Plugins ▸ Add or Remove Plugins ▸ App handoff consents.";

#[allow(clippy::too_many_arguments)]
pub(super) async fn resolve_consent<F: Future<Output = Result<NativeAnswer, String>>>(
    store: &Store,
    proof: &Submission,
    entry: Entry,
    target: &App,
    digest: String,
    install_id: &str,
    review: impl FnOnce(bool) -> F,
    saves: &impl ConsentSave,
) -> Result<Option<Authorization>, String> {
    proof.bind_consent(entry.row.consent_id())?;
    let remembered =
        match entry
            .row
            .decision(target, entry.row.pipeline.as_deref(), &digest, install_id)
        {
            Some(Decision::Allow) => true,
            Some(Decision::Refuse) => return Err(REMEMBERED_REFUSAL.into()),
            None => false,
        };

    let answer = review(remembered).await?;
    proof.assert_pending()?;
    if answer.allowed {
        proof.record_consent(remembered)?;
    }
    if remembered {
        return Ok(answer.allowed.then(|| entry.row.into()));
    }
    // A concurrent revoke or uninstall takes precedence over an in-flight confirmation.
    if answer.remember {
        let decision = if answer.allowed {
            Decision::Allow
        } else {
            Decision::Refuse
        };
        // Saved only if, at the write, with the consent lock held, the click is live and still
        // pending, its tool call is live, and the plugin is the exact installation the decision
        // was taken under.
        let row = store
            .remember_guarded(&entry, target, digest, install_id, decision, || {
                saves.enter(&proof.0, Saving::Decision)
            })
            .map_err(io_error)??;
        Ok(answer.allowed.then(|| row.into()))
    } else if answer.allowed {
        Store::allow_once(entry, target, digest, install_id)
            .map(Some)
            .map_err(io_error)
    } else {
        Ok(None)
    }
}
pub(super) const REBUILD_EXPIRED: &str =
    "The handoff app, pipeline, or consent changed. Start the build again from the menu.";
/// A launch after the first, or the output's open, found the click no longer live.
const STOPPED: &str =
    "ChemDraft stopped the companion build because the menu command that started it ended or was replaced, or its document window closed or reloaded.";
const RETRY_TIMEOUT: &str = "The companion attempts reached their 1200-second total time limit.";

#[derive(Default)]
pub(crate) struct State {
    pub(super) arms: arming::State,
    setups: setup::Setups,
    pub(super) processes: runner::LiveProcesses,
    results: Mutex<HashMap<String, PendingResult>>,
    pub(super) stopped: AtomicBool,
}

struct PendingResult {
    consent_id: String,
    session: Option<ResultSession<Row>>,
    replaced: Arc<watch::Sender<bool>>,
}

impl State {
    /// The document window reloaded, or the user closed it (on macOS closing only hides it). No
    /// menu click from it stays live, so running companion work launches no further step or
    /// attempt and opens nothing, and no rebuild offer survives. Unlike `shutdown`, a companion
    /// menu step already running may finish within its time limit. Assistant steps observe
    /// their invocation cancellation immediately, and later clicks can arm again.
    pub(crate) fn discard_menu_invocations(&self, keep_menu_snapshot: bool) {
        self.arms.discard_all(keep_menu_snapshot);
        self.end_results();
        self.setups.discard_all();
    }

    /// A quit is committed (`QuitHost::end_handoff_clicks`, and the operating system's session
    /// end through `request_document_quit_flush`). As `discard_menu_invocations` does, every click
    /// and rebuild offer ends; and since a committed quit is never taken back, no click arms
    /// again, including one that checked for a quit just before the commit (`arm_click`). A save
    /// prompt that can still be cancelled does not come here.
    pub(crate) fn end_for_quit(&self) {
        self.stop_processes();
        self.arms.close();
        self.end_results();
        self.setups.close();
    }

    pub(crate) fn stop_processes(&self) {
        self.stopped.store(true, Ordering::Release);
        self.processes.close();
    }

    pub(crate) fn shutdown(&self) {
        self.end_for_quit();
    }

    pub(crate) fn retain_menu_commands(&self, menu: HashMap<String, bool>) {
        self.arms.retain_menu_commands(menu);
    }

    fn end_results(&self) {
        for (_, result) in self.results.lock().unwrap().drain() {
            result.replaced.send_replace(true);
        }
    }

    /// Arms a menu click for `plugin`, unless the app is shutting down or `quit_committed` says a
    /// quit is committed. Both are checked under the arms lock, with the insert, so a quit that
    /// commits meanwhile (`end_for_quit`) or a shutdown ends this click before it returns.
    /// `quit_committed` runs under that lock and must only read atomic flags (`QuitFlow` does).
    pub(super) fn arm_click(
        &self,
        plugin: &str,
        command: &str,
        now: Instant,
        quit_committed: impl FnOnce() -> bool,
    ) -> Result<Option<MenuInvocation>, String> {
        let arm = self.arms.arm_unless(plugin, command, now, || {
            self.stopped.load(Ordering::Acquire) || quit_committed()
        })?;
        Ok(arm.map(|arm| arm.invocation(plugin)))
    }

    fn clear_result(&self, plugin_id: &str, consent_id: Option<&str>) {
        let mut results = self.results.lock().unwrap();
        if results
            .get(plugin_id)
            .is_some_and(|result| consent_id.is_none_or(|id| result.consent_id == id))
        {
            results
                .remove(plugin_id)
                .unwrap()
                .replaced
                .send_replace(true);
        }
    }

    pub(super) fn begin_result(&self, row: &Row) -> Arc<watch::Sender<bool>> {
        let marker = Arc::new(watch::channel(false).0);
        let previous = self.results.lock().unwrap().insert(
            row.plugin_id.clone(),
            PendingResult {
                consent_id: row.consent_id(),
                session: None,
                replaced: marker.clone(),
            },
        );
        if let Some(previous) = previous {
            previous.replaced.send_replace(true);
        }
        marker
    }

    fn retain_result(
        &self,
        plugin_id: &str,
        marker: &Arc<watch::Sender<bool>>,
        session: ResultSession<Row>,
    ) -> bool {
        let mut results = self.results.lock().unwrap();
        let Some(pending) = results
            .get_mut(plugin_id)
            .filter(|pending| Arc::ptr_eq(&pending.replaced, marker))
        else {
            return false;
        };
        pending.session = Some(session);
        true
    }

    fn take_result(
        &self,
        plugin_id: &str,
        marker: &Arc<watch::Sender<bool>>,
    ) -> Option<ResultSession<Row>> {
        let mut results = self.results.lock().unwrap();
        if !results
            .get(plugin_id)
            .is_some_and(|result| Arc::ptr_eq(&result.replaced, marker))
        {
            return None;
        }
        results.remove(plugin_id).and_then(|result| result.session)
    }
}

pub(crate) fn cleanup(app: &AppHandle) {
    if let Ok(cache) = app.path().app_cache_dir() {
        drop(tauri::async_runtime::spawn_blocking(move || {
            temp_files::clean(&cache, SystemTime::now())
        }));
    }
}

fn current_command(app: &AppHandle, command: &str) -> bool {
    crate::current_plugin_menu_items(app)
        .iter()
        .any(|item| item.id == command && item.enabled)
}

pub(crate) fn arm_native_menu(
    app: &AppHandle,
    command: &str,
) -> Result<Option<MenuInvocation>, String> {
    if !command.starts_with("plugin.")
        || !current_command(app, command)
        || crate::panel_window::palette_blocks_menu(true, command)
        || app.get_webview_window(crate::MAIN_WINDOW_LABEL).is_none()
    {
        return Ok(None);
    }
    let state = app.state::<State>();
    for (id, _) in catalog::OFFICIAL_COMPANION_PLUGINS {
        if Plugin::read(app, id).is_ok_and(|plugin| plugin.owns_menu_command(command)) {
            return state.arm_click(id, command, Instant::now(), crate::quit_committed);
        }
    }
    Ok(None)
}

fn store(app: &AppHandle) -> Result<Store, String> {
    app.path()
        .app_local_data_dir()
        .map(|path| Store::new(&path))
        .map_err(|_| "ChemDraft's app handoff consent folder is unavailable.".into())
}

fn cache(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_cache_dir()
        .map_err(|_| "ChemDraft's app handoff cache folder is unavailable.".into())
}

fn handoff_files(cache: &Path, plugin_id: &str) -> Result<TempFiles, String> {
    TempFiles::new(cache, plugin_id)
        .map_err(|error| format!("ChemDraft could not create the handoff folder: {error}"))
}

fn io_error(error: std::io::Error) -> String {
    if consent::is_conflict(&error) {
        error.to_string()
    } else {
        "ChemDraft could not read or save the app handoff consent store.".into()
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum InvocationPhase {
    Begin,
    Finish,
}

#[tauri::command]
pub(crate) fn app_handoff_menu_invocation(
    window: WebviewWindow,
    invocation: MenuInvocation,
    phase: InvocationPhase,
) -> Result<(), String> {
    main_only(window.label())?;
    let state = window.state::<State>();
    match phase {
        InvocationPhase::Begin => state.arms.begin(&invocation, Instant::now()),
        InvocationPhase::Finish => {
            state.arms.finish(&invocation);
            Ok(())
        }
    }
}

#[derive(serde::Deserialize)]
#[serde(
    tag = "phase",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub(crate) enum AssistantInvocationAction {
    Arm {
        plugin_id: String,
        request_id: String,
        invocation_id: String,
        timeout_ms: u64,
        /// The native MCP session and request that carry the assistant's tool call.
        mcp_session_id: String,
        mcp_request_id: String,
    },
    Disarm {
        invocation: MenuInvocation,
    },
    EndRequest {
        request_id: String,
    },
}

/// The document host issues relay tokens. The worker capability protocol exposes only operations.
/// Runs off the main thread: arming and ending a request wait for the arms lock, and retiring a
/// click waits for a launch already starting inside its gate.
#[tauri::command(async)]
pub(crate) fn app_handoff_assistant_invocation(
    window: WebviewWindow,
    action: AssistantInvocationAction,
) -> Result<Option<MenuInvocation>, String> {
    main_only(window.label())?;
    let state = window.state::<State>();
    match action {
        AssistantInvocationAction::Arm {
            plugin_id,
            request_id,
            invocation_id,
            timeout_ms,
            mcp_session_id,
            mcp_request_id,
        } => {
            Platform::current()?;
            let now = Instant::now();
            let timeout = Duration::from_millis(timeout_ms);
            let (invocation, call) = arm_assistant_call(
                &state,
                &AssistantArm {
                    plugin_id: &plugin_id,
                    request_id: &request_id,
                    invocation_id: &invocation_id,
                    timeout,
                },
                now,
                crate::quit_committed,
                |id| Plugin::read(window.app_handle(), id),
                |tool, revision| {
                    session::claim_tool_call(
                        &ToolCallClaim {
                            session_id: &mcp_session_id,
                            mcp_request_id: &mcp_request_id,
                            assistant_request_id: &request_id,
                            owner: &plugin_id,
                            tool,
                        },
                        same_revision(revision),
                    )
                    .map_err(|error| error.message().to_owned())
                },
            )?;
            let app = window.app_handle().clone();
            let expired = invocation.clone();
            drop(tauri::async_runtime::spawn(retire_assistant_arm(
                call,
                now + timeout,
                move || app.state::<State>().arms.finish_assistant(&expired),
            )));
            Ok(Some(invocation))
        }
        AssistantInvocationAction::Disarm { invocation } => {
            state.arms.finish_assistant(&invocation);
            Ok(None)
        }
        AssistantInvocationAction::EndRequest { request_id } => {
            // One operation: the request's recorded tool calls stop backing handoffs, under the
            // arms lock arming claims them under, and then its armed clicks end.
            state.arms.end_assistant_request_with(&request_id, || {
                session::end_assistant_request(&request_id);
            });
            Ok(None)
        }
    }
}

/// Retires an assistant click at its deadline or once its tool call has ended, whichever comes
/// first: `retire` ends the click (`arming::State::finish_assistant`).
pub(super) async fn retire_assistant_arm(
    call: ToolCallLife,
    deadline: Instant,
    retire: impl FnOnce(),
) {
    tokio::select! {
        () = tokio::time::sleep_until(deadline.into()) => {}
        () = call.ended() => {}
    }
    retire();
}

/// Accepts a recorded call's owner revision only if it is exactly `revision`.
pub(super) fn same_revision(
    revision: &InstallRevision,
) -> impl FnOnce(&(dyn Any + Send + Sync)) -> bool + '_ {
    move |recorded| recorded.downcast_ref::<InstallRevision>() == Some(revision)
}

fn companion_ids() -> impl Iterator<Item = &'static str> {
    catalog::OFFICIAL_COMPANION_PLUGINS
        .iter()
        .map(|(id, _)| *id)
}

/// The install revision of `owner` as the plugin whose shared assistant tool `tool` is: `owner`
/// must declare it, and no other of `companions` may. `read` loads an installed companion plugin,
/// which also enforces provenance and both handoff permissions.
pub(super) fn shared_tool_revision<'a>(
    owner: &str,
    tool: &str,
    companions: impl IntoIterator<Item = &'a str>,
    read: impl Fn(&str) -> Result<Plugin, String>,
) -> Result<InstallRevision, String> {
    let plugin = read(owner)?;
    if !plugin.declares_shared_assistant_tool(tool) {
        return Err("Assistant app handoff requires a declared shared assistant tool.".into());
    }
    if companions.into_iter().any(|id| {
        id != owner && read(id).is_ok_and(|other| other.declares_shared_assistant_tool(tool))
    }) {
        return Err(
            "Assistant app handoff requires a shared assistant tool only one plugin declares."
                .into(),
        );
    }
    Ok(plugin.revision)
}

/// Lets the native MCP sessions confirm, as they record a `tools/call`, that the companion their
/// catalog names alone shares the tool, and record its install revision with the call.
pub(crate) fn register_shared_tool_dispatch(app: &AppHandle) {
    let app = app.clone();
    session::set_shared_tool_resolver(Arc::new(move |requester, owner, tool| {
        if requester == owner {
            return None;
        }
        shared_tool_revision(owner, tool, companion_ids(), |id| Plugin::read(&app, id))
            .ok()
            .map(|revision| Box::new(revision) as session::Revision)
    }));
}

/// Arms an assistant handoff only for a tool call the native MCP session recorded (`claim`, which
/// receives the tool's name and the plugin's install revision): an assistant handoff must match a
/// call the assistant made through a native-held session, dispatched to this plugin's shared tool
/// under this revision, so remembered decisions apply only to such calls. `read` loads an
/// installed companion plugin; the one handing off must declare the tool, and no other may.
pub(super) fn arm_assistant_call(
    state: &State,
    request: &AssistantArm,
    now: Instant,
    quit_committed: impl FnOnce() -> bool,
    read: impl Fn(&str) -> Result<Plugin, String>,
    claim: impl FnOnce(&str, &InstallRevision) -> Result<ToolCallLife, String>,
) -> Result<(MenuInvocation, ToolCallLife), String> {
    let tool = arming::assistant_tool_name(request.invocation_id)
        .ok_or("Invalid assistant handoff invocation.")?;
    state.arms.arm_assistant_call(
        request,
        now,
        || {
            if state.stopped.load(Ordering::Acquire) || quit_committed() {
                return Err("ChemDraft is quitting.".into());
            }
            shared_tool_revision(request.plugin_id, tool, companion_ids(), &read)
        },
        claim,
    )
}

pub(super) struct AuthorizedCall {
    plugin_id: String,
    arm: Arc<arming::Arm>,
    pub(super) request: Request,
    pub(super) submission: Option<Submission>,
}

// This is the IPC gate for menu and assistant methods, including the non-consuming picker and status calls.
pub(super) fn authorize_call(
    arms: &arming::State,
    payload: Value,
    now: Instant,
) -> Result<AuthorizedCall, String> {
    let (invocation, request) = wire::Call::parse(payload)?;
    let writing = matches!(request, Request::Send(_) | Request::Run(_));
    let (arm, submission) = arms.with_call(
        &invocation,
        || now,
        writing || matches!(request, Request::Open(_)),
        |arm| {
            let submission = writing.then(|| arm.submit(now)).transpose()?;
            Ok((arm.clone(), submission))
        },
    )?;
    Ok(AuthorizedCall {
        plugin_id: invocation.plugin_id,
        arm,
        request,
        submission,
    })
}

#[tauri::command]
pub(crate) async fn app_handoff_call(
    window: WebviewWindow,
    ipc: IpcRequest<'_>,
) -> Result<Value, String> {
    main_only(window.label())?;
    let InvokeBody::Json(payload) = ipc.body() else {
        return Err("App handoff requires a JSON request.".into());
    };
    let app = window.app_handle();
    let state = app.state::<State>();
    if payload.get("setup").is_some() {
        let call: setup::Call = serde_json::from_value(payload.clone())
            .map_err(|_| "Invalid plugin setup app chooser request fields.")?;
        let window = &window;
        return setup_call(
            &state,
            Platform::current(),
            call.setup,
            |id| Plugin::read(app, id),
            |platform, purpose, cancelled| async move {
                if !window.is_visible().unwrap_or(false) || window.is_minimized().unwrap_or(true) {
                    return Err(
                        "Open the ChemDraft document window, then run setup again in Plugins."
                            .into(),
                    );
                }
                picker::pick(
                    window,
                    platform,
                    purpose,
                    Some(picker::setup_lifetime(cancelled)),
                )
                .await?
                .map(|path| App::read(platform, &path, None).map_err(|error| error.message()))
                .transpose()
            },
            |platform, id, plugin, chosen| {
                let shown = chosen.name.clone();
                let id = store(app)?
                    .pick(id, chosen, companion_reader(platform, plugin))
                    .map_err(io_error)?;
                Ok(chosen_app(id, shown))
            },
        )
        .await;
    }
    let platform = Platform::current()?;
    let AuthorizedCall {
        plugin_id,
        arm: armed,
        request,
        submission,
    } = authorize_call(&state.arms, payload.clone(), Instant::now())?;
    let plugin = armed.verify_install(Plugin::read(app, &plugin_id))?;
    if !invocation_allowed(app, &plugin, &armed) {
        return Err("The armed app handoff invocation is no longer available.".into());
    }
    let context = Context {
        window: &window,
        platform,
        plugin_id: &plugin_id,
        command: &armed.command,
        arm: &armed,
        plugin,
        store: store(app)?,
    };
    match request {
        Request::Choose(request) => wire::encode(context.choose(request.purpose).await?),
        Request::Status(request) => wire::encode(context.status(&request.app_id)?),
        Request::Send(request) => wire::encode(
            context
                .send(submission.expect("side-effecting request"), request)
                .await?,
        ),
        Request::Open(request) => wire::encode(context.open_candidate(request).await?),
        Request::Run(request) => wire::encode(
            context
                .confirm_and_run(submission.expect("side-effecting request"), request)
                .await?,
        ),
    }
}

pub(super) async fn setup_call<T, F: Future<Output = Result<Option<T>, String>>>(
    state: &State,
    platform: Result<Platform, String>,
    action: setup::Action,
    read_plugin: impl Fn(&str) -> Result<Plugin, String>,
    pick: impl FnOnce(Platform, String, picker::SetupLifetime) -> F,
    remember: impl FnOnce(Platform, &str, &Plugin, T) -> Result<ChooseResult, String>,
) -> Result<Value, String> {
    match action {
        setup::Action::Begin { plugin_id, version } => {
            platform?;
            let plugin = read_plugin(&plugin_id)?;
            plugin.require_setup(&version)?;
            wire::encode(state.setups.begin(
                plugin_id,
                version,
                plugin.handoff_install_id,
                || state.stopped.load(Ordering::Acquire) || crate::quit_committed(),
            )?)
        }
        setup::Action::Issue { invocation } => {
            platform?;
            wire::encode(state.setups.issue(&invocation)?)
        }
        setup::Action::Choose {
            invocation,
            token,
            request,
        } => {
            let platform = platform?;
            request.validate()?;
            let (install_id, cancelled) = state.setups.consume(&invocation, &token)?;
            let read_current = || -> Result<Plugin, String> {
                let plugin = read_plugin(&invocation.plugin_id)?;
                plugin.require_setup(&invocation.version)?;
                if plugin.handoff_install_id != install_id {
                    return Err("The plugin installation changed during setup.".into());
                }
                Ok(plugin)
            };
            let chosen = async {
                read_current()?;
                match pick(platform, request.purpose, cancelled).await {
                    Err(error) if error == picker::TIMED_OUT => {
                        Err(format!("{error} In Plugins, run setup again."))
                    }
                    result => result,
                }
            }
            .await;
            wire::encode(state.setups.finish_choice(&invocation, &token, || {
                let Some(chosen) = chosen? else {
                    return Ok(ChooseResult::Cancelled);
                };
                remember(platform, &invocation.plugin_id, &read_current()?, chosen)
            })?)
        }
        setup::Action::Finish { invocation } => {
            // Cleanup only needs the invocation identity, even if the catalog or platform is unavailable.
            state.setups.finish(&invocation);
            Ok(Value::Null)
        }
    }
}

fn invocation_allowed(app: &AppHandle, plugin: &Plugin, arm: &arming::Arm) -> bool {
    let command = &arm.command;
    if arming::is_assistant_command(command) {
        arming::assistant_command_tool(command)
            .is_some_and(|tool| plugin.declares_shared_assistant_tool(tool))
    } else {
        plugin.owns_menu_command(command) && current_command(app, command)
    }
}

/// Reads the companion a stored app of `plugin` has now, for a pick that rechecks it
/// (`Store::pick_guarded`). Reading the app can check its signature (codesign), so this is slow.
fn companion_reader(
    platform: Platform,
    plugin: &Plugin,
) -> impl Fn(&Row) -> Option<ExecutableIdentity> + '_ {
    move |row| {
        let pipeline = plugin.pipeline(row.pipeline.as_deref()?).ok()?;
        if pipeline.digest() != row.template_digest {
            return None;
        }
        let current = App::read(platform, &row.app_path, Some(&pipeline)).ok()?;
        if current.path != row.app_path || !row.app_identity.main_matches(&current.identity) {
            return None;
        }
        current.identity.companion
    }
}

fn chosen_app(app_id: String, display_name: String) -> ChooseResult {
    ChooseResult::Chosen {
        app: ChosenApp {
            app_id,
            display_name,
        },
    }
}

/// Saves the app the picker of the click `arm` chose. `read_companion` (`companion_reader`) is slow
/// and runs before any lock or hold is taken; the write runs inside the click's save boundary,
/// where `saves` checks the installation (`arming::Arm::pick_saved`).
pub(super) fn save_choice(
    arms: &arming::State,
    plugin_id: &str,
    arm: &Arc<arming::Arm>,
    store: &Store,
    chosen: App,
    read_companion: impl FnMut(&Row) -> Option<ExecutableIdentity>,
    saves: &impl ConsentSave,
) -> Result<ChooseResult, String> {
    let shown = chosen.name.clone();
    let id = arms.save_picker_choice(plugin_id, arm, || {
        arm.pick_saved(store, plugin_id, chosen, read_companion, saves)
            .map_err(io_error)?
    })?;
    Ok(chosen_app(id, shown))
}

/// The production check of a click's consent store write (`ConsentSave`): the plugin, read again
/// by `read` inside the click's save boundary, must still be installed as `revision`, the exact
/// revision the call read it as (`Context::plugin`). A changed installation also ends an
/// assistant click (`arming::Arm::verify_install`).
pub(super) struct InstalledAs<'a, R> {
    pub revision: &'a InstallRevision,
    pub read: R,
}

impl<R: Fn() -> Result<Plugin, String>> ConsentSave for InstalledAs<'_, R> {
    fn enter<'a>(&self, arm: &'a arming::Arm, saving: Saving) -> Result<SaveBoundary<'a>, String> {
        arm.enter_save(saving, self.revision, || {
            arm.verify_install((self.read)())
                .map(|plugin| plugin.revision)
        })
    }
}

struct Context<'a> {
    window: &'a WebviewWindow,
    platform: Platform,
    plugin_id: &'a str,
    command: &'a str,
    arm: &'a Arc<arming::Arm>,
    plugin: Plugin,
    store: Store,
}

impl Context<'_> {
    fn app(&self) -> &AppHandle {
        self.window.app_handle()
    }

    async fn choose(&self, purpose: String) -> Result<ChooseResult, String> {
        let Some(path) = picker::while_armed(self.arm, |lifetime| {
            picker::pick(self.window, self.platform, purpose, Some(lifetime))
        })
        .await?
        else {
            return Ok(ChooseResult::Cancelled);
        };
        let chosen = App::read(self.platform, &path, None).map_err(|error| error.message())?;
        // Saved only if, at the write, the click and its tool call are live and the plugin is
        // still the exact installation this call read.
        save_choice(
            &self.app().state::<State>().arms,
            self.plugin_id,
            self.arm,
            &self.store,
            chosen,
            companion_reader(self.platform, &self.plugin),
            &self.saves(),
        )
    }

    /// The check of this call's consent store writes: the plugin as installed at the write must be
    /// the exact installation this call read.
    fn saves(&self) -> InstalledAs<'_, impl Fn() -> Result<Plugin, String> + '_> {
        InstalledAs {
            revision: &self.plugin.revision,
            read: move || Plugin::read(self.app(), self.plugin_id),
        }
    }

    fn status(&self, id: &str) -> Result<StatusResult, String> {
        let rows = self.store.for_app(self.plugin_id, id).map_err(io_error)?;
        Ok(target_status(self.platform, &rows, |id| {
            self.plugin.pipeline(id).ok()
        }))
    }

    async fn consent(
        &self,
        proof: &Submission,
        entry: Entry,
        target: &App,
        pipeline: Option<&Pipeline>,
        warnings: &[String],
        prepare_prompt: impl Future<Output = Result<Option<dialogs::NativePrompt>, String>>,
    ) -> Result<Option<Authorization>, String> {
        let digest = pipeline.map_or_else(send_template_digest, Pipeline::digest);
        let install_id = &self.plugin.handoff_install_id;
        if entry.row.pipeline.as_deref() != pipeline.map(|pipeline| pipeline.id.as_str()) {
            return Err("The app handoff consent operation changed.".into());
        }
        let show = |mut prompt: dialogs::NativePrompt| async move {
            if prompt.remember {
                let operation = match pipeline {
                    Some(pipeline) => format!(
                        "Pipeline \"{}\"\n\nCommands\n{}",
                        pipeline.id,
                        pipeline.describe(self.platform)?,
                    ),
                    None => concat!(
                        "File handoff. A 3D handoff omits page layout, drawing labels, colors, and annotations. ",
                        "It can make implicit hydrogens explicit and place an isolated model in a vacuum box.",
                    ).into(),
                };
                prompt.add_disclosure(
                    &target.path,
                    self.plugin_id,
                    &operation,
                    self.plugin.consent_note(),
                );
            }
            let state = self.app().state::<State>();
            let answer =
                dialogs::native_choice(self.window, &state.arms, self.plugin_id, proof, prompt)
                    .await?;
            if (answer.allowed || answer.remember)
                && self
                    .arm
                    .verify_install(Plugin::read(self.app(), self.plugin_id))?
                    .handoff_install_id
                    != *install_id
            {
                return Err(
                    "The app handoff plugin was reinstalled while consent was open.".into(),
                );
            }
            Ok(answer)
        };
        let review = |remembered| {
            dialogs::review(
                remembered,
                &self.plugin.manifest.name,
                warnings,
                prepare_prompt,
                show,
            )
        };
        resolve_consent(
            &self.store,
            proof,
            entry,
            target,
            digest,
            install_id,
            review,
            &self.saves(),
        )
        .await
    }

    async fn send(&self, proof: Submission, request: SendRequest) -> Result<SendResult, String> {
        let Some(entry) = self
            .store
            .get(self.plugin_id, &request.app_id, None)
            .map_err(io_error)?
        else {
            return Ok(send_identity(IdentityError::Missing));
        };
        let target = match load_target(self.platform, &entry.row, None) {
            Ok(app) => app,
            Err(error) => {
                dialogs::explain_location(
                    self.window,
                    "App handoff failed",
                    &error.message(),
                    &entry.row.app_path,
                );
                return Ok(send_identity(error));
            }
        };
        let app = self.app();
        let state = app.state::<State>();
        state.clear_result(self.plugin_id, None);
        let warnings = request.warnings.as_deref().unwrap_or_default();
        let confirmation = async {
            Ok(Some(dialogs::NativePrompt::send(
                &target.name,
                &self.plugin.manifest.name,
                warnings,
            )))
        };
        let Some(grant) = self
            .consent(&proof, entry, &target, None, warnings, confirmation)
            .await?
        else {
            return Ok(SendResult::Declined);
        };
        let mut files = match handoff_files(&cache(app)?, self.plugin_id) {
            Ok(files) => files,
            Err(message) => return Ok(send_failed(SendCode::WriteFailed, message)),
        };
        let Ok(file) = files.write(&request.file_name, request.extension, &request.text) else {
            return Ok(send_failed(
                SendCode::WriteFailed,
                "ChemDraft could not write the handoff file.",
            ));
        };
        if !self.still_authorized(&grant, None, &target)? {
            return Err(
                "App handoff consent or the native menu command changed before launch.".into(),
            );
        }
        let launched = self
            .store
            .with_authorization(&grant, |_| {
                target.with_verified_launch(self.platform, None, |current| {
                    proof.launch_file(
                        &self.plugin.revision,
                        || Plugin::read(app, self.plugin_id).map(|plugin| plugin.revision),
                        || current.open(self.platform, &file, || proof.still_live()),
                    )
                })
            })
            .map_err(io_error)?
            .ok_or("App handoff consent changed before launch.")?;
        let launched = match launched {
            Ok(launched) => launched?,
            Err(error) => return Ok(send_identity(error)),
        };
        // None: the click ended while the open rechecked the app, so nothing started.
        let launched = launched
            .transpose()
            .ok_or_else(|| proof.ended_before_start())?;
        // The open started inside the click's launch boundary; its receipt is read out here.
        match launched.and_then(Opening::accepted) {
            Ok(()) => {
                files.keep_for_open_app();
                Ok(SendResult::Sent)
            }
            Err(_) => Ok(send_failed(SendCode::LaunchFailed, "The chosen app could not open the handoff file. Check for an operating system security prompt.")),
        }
    }

    fn still_authorized(
        &self,
        grant: &Authorization,
        pipeline: Option<&Pipeline>,
        target: &App,
    ) -> Result<bool, String> {
        let plugin = self
            .arm
            .verify_install(Plugin::read(self.app(), self.plugin_id))?;
        let digest = pipeline.map_or_else(
            || Ok(send_template_digest()),
            |pipeline| plugin.pipeline(&pipeline.id).map(|p| p.digest()),
        )?;
        Ok(!self.app().state::<State>().stopped.load(Ordering::Acquire)
            && invocation_allowed(self.app(), &plugin, self.arm)
            && grant.row.grants(
                target,
                pipeline.map(|p| p.id.as_str()),
                &digest,
                &plugin.handoff_install_id,
            )
            && self
                .store
                .with_authorization(grant, |_| ())
                .map_err(io_error)?
                .is_some())
    }

    async fn confirm_and_run(
        &self,
        proof: Submission,
        request: RunRequest,
    ) -> Result<RunResult, String> {
        let pipeline = match self.plugin.pipeline(&request.pipeline) {
            Ok(pipeline) => pipeline,
            Err(message) => return Ok(run_failed(RunCode::BadParam, message)),
        };
        let mut combination = request.combination.unwrap_or_default();
        let inputs = request
            .candidates
            .as_deref()
            .unwrap_or(std::slice::from_ref(&request.input));
        let mut compositions = Vec::with_capacity(inputs.len());
        for input in inputs {
            let validation = pipeline
                .validate_candidate(&combination, input)
                .and_then(|()| dialogs::candidate_composition(input));
            match validation {
                Ok(composition) => compositions.push(composition),
                Err(message) => return Ok(run_failed(RunCode::BadParam, message)),
            }
        }
        let composition = &compositions[0];
        // API 0.1.29: every alternative input passes `retry::variants` before any box.
        let retry = match (&request.retry, &request.input.input) {
            (None, _) => None,
            (Some(retry), Some(input))
                if pipeline.steps.iter().any(|step| step.id == retry.when.step) =>
            {
                match retry::variants(input, retry) {
                    Ok(mut inputs) => {
                        inputs.remove(0);
                        Some(ApprovedRetry {
                            inputs,
                            when: retry.when.clone(),
                        })
                    }
                    Err(message) => return Ok(run_failed(RunCode::BadParam, message)),
                }
            }
            (Some(_), _) => {
                return Ok(run_failed(
                    RunCode::BadParam,
                    "A companion retry needs an input and a step declared by the pipeline.",
                ))
            }
        };
        let Some(entry) = self
            .store
            .get(self.plugin_id, &request.app_id, Some(&pipeline.id))
            .map_err(io_error)?
        else {
            return Ok(run_identity(IdentityError::Missing));
        };
        let target = match load_target(self.platform, &entry.row, Some(&pipeline)) {
            Ok(app) => app,
            Err(error) => {
                dialogs::explain_location(
                    self.window,
                    "Companion build failed",
                    &error.message(),
                    &entry.row.app_path,
                );
                return Ok(run_identity(error));
            }
        };
        let state = self.app().state::<State>();
        state.clear_result(self.plugin_id, None);
        let warnings = dialogs::display_warnings(request.warnings.as_deref().unwrap_or_default());
        let plugin_name = dialogs::plugin_display_name(&self.plugin.manifest.name);
        let retry_notice = retry
            .as_ref()
            .map(|retry| dialogs::RetryNotice::new(1 + retry.inputs.len(), &retry.when));
        let batch = request.candidates.is_some();
        let open_output = request.open_output.unwrap_or(false);
        let mut bad_choice = None;
        let confirmation = async {
            if !batch {
                let details = composition.details(&pipeline, &request.input);
                let snapshot = if !self.arm.is_assistant() && pipeline.combinations.len() > 1 {
                    dialogs::confirmation_snapshot(
                        &pipeline,
                        &target.name,
                        &plugin_name,
                        &combination,
                        &details,
                        &warnings,
                        retry_notice,
                    )
                    .map(Some)
                } else {
                    dialogs::check_rebuild_budget(
                        &pipeline,
                        &target.name,
                        &plugin_name,
                        &combination,
                        &details,
                        &warnings,
                    )
                    .map(|()| None)
                };
                match snapshot {
                    Ok(Some(snapshot)) => {
                        let Action::Confirm { combination_id } = self
                            .question(
                                snapshot,
                                proof.invalidated(),
                                None,
                                Duration::from_secs(600),
                                Some(&proof),
                            )
                            .await?
                        else {
                            return Ok(None);
                        };
                        if let Err(message) =
                            pipeline.validate_candidate(&combination_id, &request.input)
                        {
                            bad_choice = Some(message);
                            return Ok(None);
                        }
                        combination = combination_id;
                    }
                    Ok(None) => {}
                    Err(message) => {
                        bad_choice = Some(message);
                        return Ok(None);
                    }
                }
            }
            let details = dialogs::candidate_details(
                &pipeline,
                &combination,
                inputs,
                &compositions,
                &warnings,
                retry_notice.as_ref(),
                batch,
            );
            Ok(Some(dialogs::NativePrompt::build(
                &target.name,
                &target.path,
                &plugin_name,
                inputs.len(),
                dialogs::BuildOutput::for_request(&pipeline, batch, open_output),
                details,
            )))
        };
        let Some(grant) = self
            .consent(
                &proof,
                entry,
                &target,
                Some(&pipeline),
                &warnings,
                confirmation,
            )
            .await?
        else {
            if let Some(message) = bad_choice {
                return Ok(run_failed(RunCode::BadParam, message));
            }
            return Ok(RunResult::Declined);
        };
        proof.assert_pending()?;
        let mut options = request.input;
        let build = ApprovedBuild {
            app_id: request.app_id,
            pipeline: request.pipeline,
            combination,
            input: options.input.take(),
            options,
            candidates: request.candidates.unwrap_or_default().into(),
            open_output,
            warnings,
            retry,
        };
        proof.bind_build(&build)?;
        if batch {
            let job = BuildJob {
                install_revision: self.plugin.revision.clone(),
                pipeline,
                target,
                grant,
                build,
                platform: self.platform,
            };
            let window = self.window.clone();
            return tauri::async_runtime::spawn_blocking(move || {
                job.run_candidates(&window, &proof, Instant::now() + runner::PIPELINE_LIMIT)
                    .or_else(JobError::into_result)
            })
            .await
            .map_err(|_| "The native companion supervisor stopped unexpectedly.")?;
        }
        self.run_and_offer_rebuild(proof, pipeline, target, grant, build, composition)
            .await
    }

    async fn open_candidate(&self, request: OpenRequest) -> Result<OpenResult, String> {
        let window = self.window.clone();
        let arm = self.arm.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let outputs = arm.take_candidate_outputs(request.candidate)?;
            let proof = Submission(arm);
            outputs.open(&window, &proof, request)
        })
        .await
        .map_err(|_| "The native companion supervisor stopped unexpectedly.")?
    }

    async fn question(
        &self,
        snapshot: Value,
        cancelled: watch::Receiver<bool>,
        click_ended: Option<watch::Receiver<bool>>,
        limit: Duration,
        submission: Option<&Submission>,
    ) -> Result<Action, String> {
        if *cancelled.borrow() || click_ended.as_ref().is_some_and(|ended| *ended.borrow()) {
            return Ok(Action::Cancel {});
        }
        let open = async {
            crate::dialog_windows::open_app_handoff(self.window.clone(), snapshot)
                .await
                .map_err(|_| "ChemDraft could not open the native handoff dialog.".to_string())
        };
        let (host_id, mut choice) = match submission {
            Some(proof) => {
                proof
                    .open_box(open, |(host_id, _)| {
                        crate::dialog_windows::close_app_handoff(self.app(), &host_id);
                    })
                    .await?
            }
            None => open.await?,
        };
        let answer = tokio::select! {
            biased;
            () = either_changed(cancelled, click_ended) => Action::Cancel {},
            result = tokio::time::timeout(limit, &mut choice) => result.ok().and_then(Result::ok).unwrap_or(Action::Cancel {}),
        };
        crate::dialog_windows::close_app_handoff(self.app(), &host_id);
        Ok(answer)
    }

    async fn run_and_offer_rebuild(
        &self,
        proof: Submission,
        pipeline: Pipeline,
        target: App,
        grant: Authorization,
        build: ApprovedBuild,
        composition: &dialogs::CandidateComposition,
    ) -> Result<RunResult, String> {
        let state = self.app().state::<State>();
        let marker = state.begin_result(&grant.row);
        let app_name = target.name.clone();
        let mut job = BuildJob {
            install_revision: self.plugin.revision.clone(),
            pipeline,
            target,
            grant,
            build,
            platform: self.platform,
        };
        let window = self.window.clone();
        let (returned, proof, result) = tauri::async_runtime::spawn_blocking(move || {
            let result = job.run(&window, &proof);
            (job, proof, result)
        })
        .await
        .map_err(|_| "The native companion supervisor stopped unexpectedly.")?;
        job = returned;
        let result = match result {
            Ok(result) => result,
            Err(error) => {
                state.take_result(self.plugin_id, &marker);
                return error.into_result();
            }
        };
        let RunResult::Done {
            steps, sequence, ..
        } = &result
        else {
            state.take_result(self.plugin_id, &marker);
            return Ok(result);
        };
        // A rebuild repeats only the input that produced this result, once.
        if let Some(sequence) = sequence {
            job.build.settle(sequence.variant);
        }
        let twist = dialogs::twist(steps);
        let Some(rebuild) = job
            .pipeline
            .combinations
            .get(&job.build.combination)
            .and_then(|row| row.get("rebuildAs"))
            .filter(|_| twist != Some(0.0))
        else {
            state.take_result(self.plugin_id, &marker);
            return Ok(result);
        };
        let ttl = Duration::from_secs(600);
        let session = ResultSession {
            build: job.build.clone(),
            template_digest: job.pipeline.digest(),
            handoff_graph_digest: composition
                .single
                .as_ref()
                .map(|value| value.graph_digest.clone()),
            consent: job.grant.row.clone(),
            rebuild_as: rebuild.clone(),
            expires: Instant::now() + ttl,
        };
        if !state.retain_result(self.plugin_id, &marker, session) {
            return Ok(result);
        }
        let plugin_name = dialogs::plugin_display_name(&self.plugin.manifest.name);
        let snapshot = dialogs::result_snapshot(
            &job.pipeline,
            &app_name,
            &plugin_name,
            &job.build.combination,
            rebuild,
            twist,
            &job.build.warnings,
        );
        // The offer ends with the click that ran the build (reload, close, or a new click).
        let details = composition.details(&job.pipeline, &job.build.options);
        let action =
            match wire::encode(snapshot).and_then(|snapshot| details.add_to_snapshot(snapshot)) {
                Ok(snapshot) => {
                    self.question(
                        snapshot,
                        marker.subscribe(),
                        Some(proof.invalidated()),
                        ttl,
                        None,
                    )
                    .await
                }
                Err(error) => Err(error),
            };
        let session = state.take_result(self.plugin_id, &marker);
        if !dialogs::rebuild_requested(action) {
            return Ok(result);
        }
        let session = session.ok_or(REBUILD_EXPIRED)?;
        let rechecked = job
            .target
            .verify(self.platform, Some(&job.pipeline))
            .map_err(|_| REBUILD_EXPIRED)?;
        let held_graph = session
            .build
            .input
            .as_ref()
            .map(dialogs::composition)
            .transpose()?
            .map(|composition| composition.graph_digest);
        if session.template_digest != job.pipeline.digest()
            || session.handoff_graph_digest != held_graph
            || !session.consent.same_grant(&job.grant.row)
            || !self.still_authorized(&job.grant, Some(&job.pipeline), &rechecked)?
        {
            return Err(REBUILD_EXPIRED.into());
        }
        job.build = session.take_rebuild(Instant::now())?;
        job.target = rechecked;
        // The click that ran this build must still be live, checked atomically with arming the
        // rebuild; the rebuild's own click then ends on the same events.
        let new_proof = state
            .arms
            .arm_rebuild(self.plugin_id, self.command, Instant::now(), &proof)
            .map_err(|_| REBUILD_EXPIRED)?;
        drop(proof);
        if let Err(error) = new_proof.bind_build(&job.build) {
            state.arms.release(self.plugin_id, &new_proof);
            return Err(error);
        }
        // Continue entirely in Rust using the held input and the declared rebuild combination.
        self.run_rebuild(job, new_proof).await
    }

    async fn run_rebuild(&self, job: BuildJob, proof: Submission) -> Result<RunResult, String> {
        let window = self.window.clone();
        let (proof, result) = tauri::async_runtime::spawn_blocking(move || {
            let result = job.run(&window, &proof);
            (proof, result)
        })
        .await
        .map_err(|_| "The native companion supervisor stopped unexpectedly.")?;
        self.app()
            .state::<State>()
            .arms
            .release(self.plugin_id, &proof);
        result.or_else(JobError::into_result)
    }
}

/// What an approved build needs from ChemDraft: its data folders, the quit flag, the launch-time
/// checks, and the two kinds of process launch. The document window provides it in the app; the
/// tests provide a stand-in that runs the stub companion.
pub(super) trait BuildHost {
    fn current_revision(&self, job: &BuildJob) -> Result<catalog::InstallRevision, String>;
    fn cache(&self) -> Result<PathBuf, String>;
    fn app_data(&self) -> Result<PathBuf, String>;
    fn stopped(&self) -> &AtomicBool;
    /// Calls `launch` with the freshly verified app only while consent, the plugin install, the
    /// menu command and the app and companion identity all still allow `job`.
    fn authorized<T>(
        &self,
        job: &BuildJob,
        arm: &arming::Arm,
        launch: impl FnOnce(&App) -> T,
    ) -> Result<T, runner::Failure>;
    fn spawn(
        &self,
        current: &App,
        args: &[OsString],
        cwd: &Path,
        deadline: Instant,
    ) -> Result<runner::ChildProcess, runner::Failure>;
    /// Starts opening `file`; `BuildJob::run` reads the receipt after the launch boundary.
    fn open(
        &self,
        current: &App,
        platform: Platform,
        file: &Path,
        workspace_output: bool,
    ) -> io::Result<Opening>;
    /// Starts opening `file` only if `live` still holds right before the open starts, after any
    /// slow check of the app the open makes first (`None`: nothing started). A host whose open
    /// makes no such check only needs `open`.
    fn open_if_live(
        &self,
        current: &App,
        platform: Platform,
        file: &Path,
        workspace_output: bool,
        live: &dyn Fn() -> bool,
    ) -> io::Result<Option<Opening>> {
        if !live() {
            return Ok(None);
        }
        self.open(current, platform, file, workspace_output)
            .map(Some)
    }
}

impl BuildHost for WebviewWindow {
    fn current_revision(&self, job: &BuildJob) -> Result<catalog::InstallRevision, String> {
        Plugin::read(self.app_handle(), &job.grant.row.plugin_id).map(|plugin| plugin.revision)
    }

    fn cache(&self) -> Result<PathBuf, String> {
        cache(self.app_handle())
    }

    fn app_data(&self) -> Result<PathBuf, String> {
        self.app_handle()
            .path()
            .app_data_dir()
            .map_err(|_| "ChemDraft's companion workspace folder is unavailable.".into())
    }

    fn stopped(&self) -> &AtomicBool {
        &self.app_handle().state::<State>().inner().stopped
    }

    fn authorized<T>(
        &self,
        job: &BuildJob,
        arm: &arming::Arm,
        launch: impl FnOnce(&App) -> T,
    ) -> Result<T, runner::Failure> {
        let app = self.app_handle();
        let refused = || runner::Failure::new(RunCode::BadParam, REBUILD_EXPIRED);
        store(app)
            .map_err(|_| refused())?
            .with_authorization(&job.grant, |row| {
                let plugin = arm
                    .verify_install(Plugin::read(app, &job.grant.row.plugin_id))
                    .map_err(|_| refused())?;
                let pipeline = plugin
                    .pipeline(&job.build.pipeline)
                    .map_err(|_| refused())?;
                if !invocation_allowed(app, &plugin, arm)
                    || self.stopped().load(Ordering::Acquire)
                    || !row.grants(
                        &job.target,
                        Some(&pipeline.id),
                        &pipeline.digest(),
                        &plugin.handoff_install_id,
                    )
                {
                    return Err(refused());
                }
                job.target
                    .with_verified_launch(job.platform, Some(&job.pipeline), launch)
                    .map_err(|error| {
                        runner::Failure::new(run_identity_code(error), error.message())
                    })
            })
            .map_err(|error| {
                if consent::is_conflict(&error) {
                    runner::Failure::new(RunCode::BadParam, error.to_string())
                } else {
                    refused()
                }
            })?
            .ok_or_else(refused)?
    }

    fn spawn(
        &self,
        current: &App,
        args: &[OsString],
        cwd: &Path,
        deadline: Instant,
    ) -> Result<runner::ChildProcess, runner::Failure> {
        self.state::<State>().processes.start(|| {
            let tool = current
                .tool_for_spawn()
                .map_err(|error| runner::Failure::new(run_identity_code(error), error.message()))?;
            runner::ChildProcess::spawn_before(tool, args, cwd, deadline, self.stopped())
        })
    }

    fn open(
        &self,
        current: &App,
        platform: Platform,
        file: &Path,
        workspace_output: bool,
    ) -> io::Result<Opening> {
        // Launches use `open_if_live`, which checks the click again after the app's recheck.
        self.open_if_live(current, platform, file, workspace_output, &|| true)?
            .ok_or_else(|| io::Error::other("The companion output open did not start."))
    }

    fn open_if_live(
        &self,
        current: &App,
        platform: Platform,
        file: &Path,
        workspace_output: bool,
        live: &dyn Fn() -> bool,
    ) -> io::Result<Option<Opening>> {
        current.open_companion(platform, file, workspace_output, live)
    }
}

pub(super) struct BuildJob {
    pub(super) install_revision: catalog::InstallRevision,
    pub(super) pipeline: Pipeline,
    pub(super) target: App,
    pub(super) grant: Authorization,
    pub(super) build: ApprovedBuild,
    pub(super) platform: Platform,
}

pub(super) enum JobError {
    Refused(String),
    Failed(runner::Failure, Option<Sequence>),
}

impl JobError {
    fn failed(failure: runner::Failure) -> Self {
        Self::Failed(failure, None)
    }

    fn within(self, sequence: Option<Sequence>) -> Self {
        match self {
            Self::Failed(failure, _) => Self::Failed(failure, sequence),
            refused => refused,
        }
    }

    pub(super) fn into_result(self) -> Result<RunResult, String> {
        match self {
            Self::Refused(message) => Err(message),
            Self::Failed(failure, sequence) => Ok(failure_result(failure, sequence)),
        }
    }
}

/// One complete pipeline run whose output has not been opened. Dropping it removes its files.
struct Attempt {
    files: TempFiles,
    completed: runner::Completed,
}

struct BuildFolders {
    cache: PathBuf,
    workspace: Option<PathBuf>,
}

impl BuildFolders {
    fn attempt_workspace(&self) -> Result<Option<PathBuf>, runner::Failure> {
        self.workspace
            .as_deref()
            .map(workspace::attempt)
            .transpose()
            .map_err(|error| {
                runner::Failure::new(
                    RunCode::WriteFailed,
                    format!(
                        "ChemDraft could not create a private companion output folder: {error}"
                    ),
                )
            })
    }
}

pub(super) struct CandidateOutputs {
    job: BuildJob,
    workspace: Option<PathBuf>,
    outputs: Vec<Option<(TempFiles, runner::Output)>>,
}

impl CandidateOutputs {
    pub(super) fn has_output(&self, index: usize) -> bool {
        self.outputs.get(index).is_some_and(Option::is_some)
    }

    pub(super) fn open(
        mut self,
        host: &impl BuildHost,
        proof: &Submission,
        request: OpenRequest,
    ) -> Result<OpenResult, String> {
        let (mut files, output) = self
            .outputs
            .get_mut(request.candidate)
            .and_then(Option::take)
            .ok_or("The selected companion candidate has no output to open.")?;
        let opened = self
            .job
            .open_output(host, proof, &files, self.workspace.as_deref(), &output)
            .map_err(|error| error.message)?;
        if opened {
            let filed = match output {
                runner::Output::Temporary(_) => {
                    files.keep_for_open_app();
                    None
                }
                runner::Output::Workspace(output) if request.include_filed == Some(true) => self
                    .workspace
                    .as_deref()
                    .and_then(|directory| output.relative_path(directory)),
                runner::Output::Workspace(_) => None,
            };
            return Ok(OpenResult::Opened { filed });
        }
        Ok(OpenResult::Failed {
            code: SendCode::LaunchFailed,
            message: "The chosen app could not open the companion output.".into(),
        })
    }
}

impl BuildJob {
    // Called inside the arm's launch gate, after target verification.
    fn launch<T>(
        &self,
        host: &impl BuildHost,
        start: impl FnOnce() -> T,
    ) -> Result<T, runner::Failure> {
        self.install_revision
            .launch(|| host.current_revision(self), start)
            .map_err(|error| runner::Failure::new(RunCode::BadParam, error))
    }

    fn folders(&self, host: &impl BuildHost) -> Result<BuildFolders, JobError> {
        let cache = host.cache().map_err(JobError::Refused)?;
        let workspace = if self.pipeline.uses_workspace() {
            let app_data = host.app_data().map_err(JobError::Refused)?;
            Some(
                workspace::prepare(&app_data, &self.grant.row.plugin_id, &self.pipeline.id)
                    .map_err(|error| {
                        JobError::failed(runner::Failure::new(
                            RunCode::WriteFailed,
                            format!("ChemDraft could not prepare the companion workspace: {error}"),
                        ))
                    })?,
            )
        } else {
            None
        };
        Ok(BuildFolders { cache, workspace })
    }

    fn open_output(
        &self,
        host: &impl BuildHost,
        proof: &Submission,
        files: &TempFiles,
        workspace_dir: Option<&Path>,
        output: &runner::Output,
    ) -> Result<bool, runner::Failure> {
        let opening = host
            .authorized(self, &proof.0, |current| {
                proof.relaunch_build(&self.build, || {
                    let (path, workspace_output) = match output {
                        runner::Output::Workspace(output) => {
                            let verified = workspace_dir.zip(self.pipeline.open.as_ref())
                                .and_then(|(directory, open)| output.verify(directory, open.extension));
                            let path = verified.ok_or_else(|| runner::Failure::new(
                                RunCode::BadOutput,
                                "The verified companion workspace output changed before it could be opened.",
                            ))?;
                            (path, true)
                        }
                        runner::Output::Temporary(path) if runner::verified_output(&files.root, path) => (path.as_path(), false),
                        runner::Output::Temporary(_) => return Ok(None),
                    };
                    // An assistant click can expire while this waits for the install gate, and
                    // again while the open rechecks the app.
                    self.launch(host, || proof.start_if_live(|| host.open_if_live(current, self.platform, path, workspace_output, &|| proof.still_live())))?
                        .and_then(Result::transpose)
                        .map(Some)
                        .ok_or_else(stopped)
                })
            })?
            .map_err(|_| stopped())??;
        Ok(opening.is_some_and(|opening| opening.and_then(Opening::accepted).is_ok()))
    }

    pub(super) fn run_candidates(
        self,
        host: &impl BuildHost,
        proof: &Submission,
        deadline: Instant,
    ) -> Result<RunResult, JobError> {
        let limit = runner::InvocationLimit::new(host.stopped(), &proof.0, deadline);
        let deadline = limit.deadline;
        let folders = self.folders(host)?;
        let values = Values {
            combination: &self.build.combination,
            parameters: None,
        };
        let preflight_files = self
            .candidate_files(&folders.cache, None, &Candidate::default())
            .map_err(JobError::failed)?;
        runner::run_range(
            &self.pipeline,
            values,
            runner::RunFiles {
                temp: &preflight_files,
                // Validated preflight is always "capabilities --json".
                workspace: None,
            },
            |args, cwd, first, deadline| {
                self.candidate_step(host, proof, (args, cwd, first, deadline))
            },
            &limit,
            deadline,
            (0..1, &mut runner::ReportBudget::default()),
        )
        .map_err(|(_, error)| JobError::failed(error))?;
        drop(preflight_files);
        let mut budget = runner::ReportBudget::default();
        budget
            .charge(
                &RunResult::Candidates {
                    candidates: Vec::new(),
                },
                0,
            )
            .map_err(JobError::failed)?;
        let mut results = Vec::new();
        let mut outputs = Vec::new();
        for (index, candidate) in self.build.candidates.iter().enumerate() {
            let outcome = runner::check_launch_time(deadline, &limit)
                .and_then(|()| {
                    self.candidate_files(&folders.cache, candidate.input.as_ref(), candidate)
                })
                .map_err(|error| (Vec::new(), error))
                .and_then(|files| {
                    let values = Values {
                        parameters: candidate.parameters.as_ref(),
                        ..values
                    };
                    let directory = folders.attempt_workspace().map_err(|e| (Vec::new(), e))?;
                    let completed = runner::run_range(
                        &self.pipeline,
                        values,
                        runner::RunFiles {
                            temp: &files,
                            workspace: directory.as_deref(),
                        },
                        |args, cwd, first, deadline| {
                            self.candidate_step(host, proof, (args, cwd, first, deadline))
                        },
                        &limit,
                        deadline,
                        (1..self.pipeline.steps.len(), &mut budget),
                    )?;
                    Ok(Attempt { files, completed })
                });
            runner::check_launch_time(deadline, &limit).map_err(JobError::failed)?;
            budget.check().map_err(JobError::failed)?;
            let (mut result, reports) = match outcome {
                Ok(Attempt { files, completed }) => {
                    outputs.push(completed.output.map(|output| (files, output)));
                    (
                        CandidateResult::Done {
                            index,
                            steps: Vec::new(),
                        },
                        completed.steps,
                    )
                }
                Err((steps, failure)) => {
                    outputs.push(None);
                    (
                        CandidateResult::Failed {
                            index,
                            steps: Vec::new(),
                            code: failure.code,
                            message: failure.message,
                            diagnostic: failure.diagnostic,
                        },
                        steps,
                    )
                }
            };
            // Step fragments were charged as they arrived. Charge this candidate's envelope
            // and failure diagnostic before retaining it or starting another candidate.
            budget
                .charge(&result, usize::from(index != 0))
                .map_err(JobError::failed)?;
            match &mut result {
                CandidateResult::Done { steps, .. } | CandidateResult::Failed { steps, .. } => {
                    *steps = reports
                }
            }
            results.push(result);
        }
        proof
            .retain_candidate_outputs(CandidateOutputs {
                job: self,
                workspace: folders.workspace,
                outputs,
            })
            .map_err(JobError::Refused)?;
        Ok(RunResult::Candidates {
            candidates: results,
        })
    }

    fn candidate_step(
        &self,
        host: &impl BuildHost,
        proof: &Submission,
        (args, cwd, first, deadline): (&[OsString], &Path, bool, Instant),
    ) -> Result<runner::ChildProcess, runner::Failure> {
        host.authorized(self, &proof.0, |current| {
            proof
                .launch_step(&self.build, first, || {
                    // An assistant click can expire while this waits for the install gate.
                    self.launch(host, || {
                        proof.start_if_live(|| host.spawn(current, args, cwd, deadline))
                    })?
                    .unwrap_or_else(|| Err(stopped()))
                })
                .map_err(|_| stopped())?
        })?
    }

    fn candidate_files(
        &self,
        cache: &Path,
        input: Option<&wire::Input>,
        candidate: &Candidate,
    ) -> Result<TempFiles, runner::Failure> {
        let files = handoff_files(cache, &self.grant.row.plugin_id)
            .map_err(|message| runner::Failure::new(RunCode::WriteFailed, message))?;
        let written = if let Some(inputs) = &candidate.inputs {
            files.write_named_inputs(inputs)
        } else if let Some(input) = input {
            files
                .write(&files.stem, input.extension, &input.text)
                .map(|_| ())
        } else {
            Ok(())
        };
        written.map_err(|_| {
            runner::Failure::new(
                RunCode::WriteFailed,
                "ChemDraft could not write the companion input file.",
            )
        })?;
        Ok(files)
    }

    /// Run the approved build. With a declared retry, run the next input only after a completed
    /// attempt meets the plugin's condition, revalidating everything a single run checks before
    /// each attempt and at every launch. Only the final attempt can be opened or returned.
    pub(super) fn run(
        &self,
        host: &impl BuildHost,
        proof: &Submission,
    ) -> Result<RunResult, JobError> {
        let folders = self.folders(host)?;
        let retry = self.build.retry.as_ref();
        let deadline = Instant::now() + retry::SEQUENCE_LIMIT;
        let (attempts, outcome) = retry::run_sequence(
            self.build.variants(),
            |index| {
                let launched = Cell::new(false);
                let outcome = if index > 0 {
                    self.before_retry(host, proof, deadline)
                } else {
                    Ok(())
                }
                .and_then(|()| self.attempt(host, proof, &folders, index, deadline, &launched));
                (launched.get(), outcome)
            },
            |attempt: &Attempt| {
                retry.is_some_and(|retry| retry::wants_retry(&attempt.completed.steps, &retry.when))
            },
        );
        let sequence = retry.map(|_| Sequence::after(attempts));
        let Attempt {
            mut files,
            completed,
        } = outcome.map_err(|error| error.within(sequence))?;
        let mut opened = false;
        if self.build.open_output {
            if let Some(output) = completed.output {
                opened = self
                    .open_output(host, proof, &files, folders.workspace.as_deref(), &output)
                    .map_err(|failure| JobError::Failed(failure, sequence))?;
                if opened && self.pipeline.open.is_none() {
                    files.keep_for_open_app();
                }
            }
        }
        Ok(RunResult::Done {
            steps: completed.steps,
            opened,
            sequence,
        })
    }

    fn before_retry(
        &self,
        host: &impl BuildHost,
        proof: &Submission,
        deadline: Instant,
    ) -> Result<(), JobError> {
        if Instant::now() >= deadline {
            return Err(JobError::failed(runner::Failure::new(
                RunCode::Timeout,
                RETRY_TIMEOUT,
            )));
        }
        // Consent, plugin, command, shutdown and identity first, for their specific reasons.
        host.authorized(self, &proof.0, |_| ())
            .map_err(JobError::failed)?;
        proof.assert_used().map_err(|_| JobError::failed(stopped()))
    }

    fn attempt(
        &self,
        host: &impl BuildHost,
        proof: &Submission,
        folders: &BuildFolders,
        index: usize,
        deadline: Instant,
        launched: &Cell<bool>,
    ) -> Result<Attempt, JobError> {
        let files = self
            .candidate_files(
                &folders.cache,
                self.build.variant(index),
                &self.build.options,
            )
            .map_err(JobError::failed)?;
        let mut refused = None;
        let directory = folders.attempt_workspace().map_err(JobError::failed)?;
        let limit = runner::InvocationLimit::new(host.stopped(), &proof.0, deadline);
        let run = runner::run(
            &self.pipeline,
            &self.build,
            runner::RunFiles {
                temp: &files,
                workspace: directory.as_deref(),
            },
            |args, cwd, first, step_deadline| {
                host.authorized(self, &proof.0, |current| {
                    // An assistant click can expire while this waits for the install gate.
                    let start = || {
                        self.launch(host, || {
                            proof.start_if_live(|| host.spawn(current, args, cwd, step_deadline))
                        })?
                        .unwrap_or_else(|| Err(stopped()))
                    };
                    // Only the first step of the first attempt uses the click's allowance. Every
                    // later step and attempt needs the same click to be still live.
                    let first_launch = index == 0 && first;
                    match proof.launch_step(&self.build, first_launch, start) {
                        Ok(result) => {
                            // The attempt has started once a process of it has.
                            launched.set(launched.get() || result.is_ok());
                            result
                        }
                        Err(_) if !first_launch => Err(stopped()),
                        Err(error) => {
                            refused = Some(error);
                            Err(runner::Failure::new(
                                RunCode::BadParam,
                                "The native companion launch was refused.",
                            ))
                        }
                    }
                })?
            },
            &limit,
            limit.deadline,
        );
        if let Some(error) = refused {
            return Err(JobError::Refused(error));
        }
        Ok(Attempt {
            files,
            completed: run.map_err(JobError::failed)?,
        })
    }
}

fn stopped() -> runner::Failure {
    runner::Failure::new(RunCode::BadParam, STOPPED)
}

/// Resolves when either receiver changes or loses its sender.
async fn either_changed(mut first: watch::Receiver<bool>, second: Option<watch::Receiver<bool>>) {
    match second {
        None => {
            let _ = first.changed().await;
        }
        Some(mut second) => tokio::select! {
            _ = first.changed() => {},
            _ = second.changed() => {},
        },
    }
}

pub(super) fn target_status(
    platform: Platform,
    rows: &[Row],
    mut resolve_pipeline: impl FnMut(&str) -> Option<Pipeline>,
) -> StatusResult {
    let unavailable = |error: IdentityError| StatusResult {
        available: false,
        display_name: None,
        reason: Some(error.message()),
    };
    let Some(first) = rows.first() else {
        return unavailable(IdentityError::Missing);
    };
    let app = match load_target(platform, first, None) {
        Ok(app) => app,
        Err(error) => return unavailable(error),
    };
    let mut pipeline_changed = false;
    let mut error = None;
    for row in rows.iter().filter(|row| !row.template_digest.is_empty()) {
        let Some(id) = row.pipeline.as_deref() else {
            continue;
        };
        let pipeline = resolve_pipeline(id);
        pipeline_changed |= (row.granted || row.refused)
            && pipeline
                .as_ref()
                .is_none_or(|p| p.digest() != row.template_digest);
        if let Some(Err(problem)) = pipeline
            .as_ref()
            .map(|p| load_target(platform, row, Some(p)))
        {
            error = Some(problem);
        }
    }
    StatusResult {
        available: true,
        display_name: Some(app.name),
        reason: if pipeline_changed {
            Some("The companion pipeline changed and needs consent again.".into())
        } else {
            error.map(IdentityError::message)
        },
    }
}

pub(super) fn load_target(
    platform: Platform,
    row: &Row,
    pipeline: Option<&Pipeline>,
) -> Result<App, IdentityError> {
    let target = App::read(platform, &row.app_path, pipeline).map_err(|error| {
        if error == IdentityError::ToolMissing
            && row.pipeline.as_deref() == pipeline.map(|p| p.id.as_str())
            && row.app_identity.companion.is_some()
        {
            IdentityError::Changed
        } else {
            error
        }
    })?;
    if row.app_path != target.path
        || !row.app_identity.main_matches(&target.identity)
        || pipeline.is_some_and(|p| {
            row.pipeline.as_deref() == Some(&p.id) && !row.accepts_companion(&target, &p.digest())
        })
    {
        return Err(IdentityError::Changed);
    }
    Ok(target)
}

fn send_identity(error: IdentityError) -> SendResult {
    send_failed(
        if error == IdentityError::Missing {
            SendCode::AppMissing
        } else {
            SendCode::AppChanged
        },
        error.message(),
    )
}
fn send_failed(code: SendCode, message: impl Into<String>) -> SendResult {
    SendResult::Failed {
        code,
        message: message.into(),
    }
}
fn run_identity_code(error: IdentityError) -> RunCode {
    match error {
        IdentityError::Missing => RunCode::AppMissing,
        IdentityError::Changed => RunCode::AppChanged,
        #[cfg(any(windows, target_os = "macos"))]
        IdentityError::Signature(_) => RunCode::AppChanged,
        #[cfg(windows)]
        IdentityError::WinTrust(_) => RunCode::AppChanged,
        IdentityError::ToolMissing => RunCode::ToolMissing,
    }
}
fn run_identity(error: IdentityError) -> RunResult {
    run_failed(run_identity_code(error), error.message())
}
fn run_failed(code: RunCode, message: impl Into<String>) -> RunResult {
    RunResult::Failed {
        code,
        message: message.into(),
        diagnostic: None,
        sequence: None,
    }
}
fn failure_result(failure: runner::Failure, sequence: Option<Sequence>) -> RunResult {
    let response = RunResult::Failed {
        code: failure.code,
        message: failure.message,
        diagnostic: failure.diagnostic.map(|diagnostic| *diagnostic),
        sequence,
    };
    match runner::ReportBudget::default().charge(&response, 0) {
        Ok(()) => response,
        Err(limit) => run_failed(limit.code, limit.message),
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConsentSummary {
    plugin_id: String,
    consent_id: String,
    app_name: String,
    app_path: PathBuf,
    pipeline: Option<String>,
    status: ConsentStatus,
    at: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
enum ConsentStatus {
    Allowed,
    Refused,
    Inactive,
    Revoked,
    Conflict,
}

impl ConsentSummary {
    pub(super) fn new(row: Row, verified_install_id: Option<&str>) -> Self {
        let status = match (row.granted, row.refused) {
            (false, false) => ConsentStatus::Revoked,
            (true, false) if verified_install_id.is_some_and(|id| row.is_current(id)) => {
                ConsentStatus::Allowed
            }
            (false, true) if verified_install_id.is_some_and(|id| row.is_current(id)) => {
                ConsentStatus::Refused
            }
            _ => ConsentStatus::Inactive,
        };
        Self::from_row(row, status)
    }

    pub(super) fn current(
        row: Row,
        install_id: Option<&str>,
        platform: Option<Platform>,
        resolve: impl FnOnce(&str) -> Option<Pipeline>,
    ) -> Self {
        let current_install = install_id.filter(|id| {
            if !(row.granted || row.refused) || !row.is_current(id) {
                return false;
            }
            let pipeline = match row.pipeline.as_deref() {
                Some(name) => match resolve(name) {
                    Some(pipeline) => Some(pipeline),
                    None => return false,
                },
                None => None,
            };
            let digest = pipeline
                .as_ref()
                .map_or_else(send_template_digest, Pipeline::digest);
            row.template_digest == digest
                && platform
                    .and_then(|platform| App::read(platform, &row.app_path, pipeline.as_ref()).ok())
                    .is_some_and(|app| {
                        row.decision(&app, row.pipeline.as_deref(), &digest, id)
                            .is_some()
                    })
        });
        Self::new(row, current_install)
    }

    pub(super) fn conflict(row: Row) -> Self {
        Self::from_row(row, ConsentStatus::Conflict)
    }

    fn from_row(row: Row, status: ConsentStatus) -> Self {
        let (consent_id, pipeline) = if matches!(status, ConsentStatus::Conflict) {
            (row.conflict_id(), None)
        } else {
            (row.consent_id(), row.pipeline)
        };
        Self {
            consent_id,
            plugin_id: row.plugin_id,
            app_name: row
                .app_path
                .file_stem()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            app_path: row.app_path,
            pipeline,
            status,
            at: row.at,
        }
    }
}

pub(super) fn main_only(label: &str) -> Result<(), String> {
    if label == crate::MAIN_WINDOW_LABEL {
        Ok(())
    } else {
        Err("App handoff is available only from the document window.".into())
    }
}

#[tauri::command(async)]
pub(crate) fn app_handoff_consent_list(
    window: WebviewWindow,
) -> Result<Vec<ConsentSummary>, String> {
    main_only(window.label())?;
    let app = window.app_handle();
    let mut installs = HashMap::new();
    Ok(store(app)?
        .list()
        .map_err(io_error)?
        .into_iter()
        .map(|entry| match entry {
            ListedConsent::Operation(row) => {
                let plugin = installs
                    .entry(row.plugin_id.clone())
                    .or_insert_with(|| Plugin::read(app, &row.plugin_id).ok())
                    .as_ref();
                ConsentSummary::current(
                    row,
                    plugin.map(|p| p.handoff_install_id.as_str()),
                    Platform::current().ok(),
                    |id| plugin?.pipeline(id).ok(),
                )
            }
            ListedConsent::Conflict(row) => ConsentSummary::conflict(row),
        })
        .collect())
}

/// Runs off the main thread: the revocation waits for launches that hold the consent lock through
/// their app checks.
#[tauri::command(async)]
pub(crate) fn app_handoff_consent_revoke(
    window: WebviewWindow,
    plugin_id: String,
    consent_id: String,
) -> Result<Vec<String>, String> {
    main_only(window.label())?;
    let app = window.app_handle();
    let operation_ids = store(app)?
        .revoke(&plugin_id, &consent_id)
        .map_err(io_error)?;
    let state = app.state::<State>();
    for id in &operation_ids {
        state.arms.disarm_consent(&plugin_id, id);
        state.clear_result(&plugin_id, Some(id));
    }
    // The manager drops the listed rows these IDs name if its refresh fails.
    Ok(operation_ids)
}

/// Runs off the main thread, as `app_handoff_consent_revoke` does.
#[tauri::command(async)]
pub(crate) fn app_handoff_consent_clear_plugin(
    window: WebviewWindow,
    plugin_id: String,
) -> Result<(), String> {
    main_only(window.label())?;
    if !super::plugin_id_valid(&plugin_id) {
        return Err("Invalid app handoff plugin ID.".into());
    }
    let app = window.app_handle();
    let state = app.state::<State>();
    state.setups.discard_plugin(&plugin_id);
    // Uninstall ends live work even if persistent consent cleanup subsequently fails.
    state.arms.disarm(&plugin_id);
    state.clear_result(&plugin_id, None);
    store(app)?.clear(&plugin_id).map_err(io_error)
}
