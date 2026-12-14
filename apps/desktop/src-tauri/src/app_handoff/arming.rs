//! Native menu clicks ("arms") and the launches each one allows.
//!
//! # Launch ordering
//!
//! Every launch a click allows (a file send's open, a build's first step, each later step and
//! attempt, a rebuild's steps, and opening the output) checks that the click is live and starts
//! its process or open inside the click's launch gate (`Arm::while_live`). Every invalidation
//! (`Arm::invalidate`: window close or reload, a new arming, finish, release, disarm, consent
//! revoke, shutdown, and a duplicate menu submission) marks the click ended inside the same gate. So once
//! an invalidation has returned, no launch of that click starts, and a launch already inside the
//! gate has started its process or open before the invalidation returns. An arm can only be
//! dropped once no `Submission` holds it, so dropping one never races a launch.
//!
//! An assistant click is armed only for a tool call the native MCP session recorded
//! (`State::arm_assistant_call`): dispatched to this plugin's shared tool, under the install
//! revision the click is armed for, in a session of the named assistant request. Like its
//! deadline, that call being unanswered is part of the click's liveness (`ToolCallLife`). The
//! session ends a call's lifetime before the call's answer or cancellation is delivered, and that
//! end waits for every hold on the call. A final process start or open holds the call
//! (`Submission::start_if_live`), and so does a consent store write (`Arm::enter_save`), so neither
//! happens after the call was answered or cancelled. When the call ends the click is also retired.
//!
//! Consent store writes of a click are also ordered against catalog commits: both take the save
//! gate (`Arm::enter_save`, `commit_after_saves`), and the write checks the exact install revision
//! the click's decision was taken under, with the gate held. A write does its slow work first (a
//! pick reads the chosen app's companions, which can run codesign) and only then takes the consent
//! lock, the save gate and the call hold, for its last checks and the write itself. So answering or
//! cancelling a tool call, closing its session, ending its assistant request, and a catalog commit
//! never wait for that slow work.
//!
//! A launch holds the gate for its liveness and install checks and process or open start (`Command::spawn`, and
//! on Windows attaching the job and resuming the suspended child). No receipt, output or exit is
//! waited for inside it: a child whose job or resume fails is killed there without a wait and
//! reaped on a thread of its own (`runner::ChildProcess::start`). So an invalidating caller, the
//! main thread included, does not wait for a running process to finish.
//!
//! Locks, outermost first. Each is only taken while holding locks above it, never below:
//!
//! 1. `State::arms`, held by retirement and arming. A picker save checks its click under it and
//!    releases it before any other work (`State::save_picker_choice`). Launches and consent store
//!    writes never take it, and it is never held while taking the consent lock or the save gate.
//!    Closing sets `closed` and retires all arms under this lock, ordering it against arming;
//! 2. the consent store's `LOCK` (`consent.rs`), held through grant and app verification and
//!    launch, and by a click's consent store write from reading the store through the write (a
//!    pick reads its companions before taking it). Revoke and clear release it before retiring any
//!    arms;
//! 3. the save gate (`SAVES`), held by a click's consent store write from its revision and
//!    liveness checks through the write (`Arm::enter_save`), always with the consent lock already
//!    held, and by a catalog commit around the commit's own gate;
//! 4. an arm's `stage`, held by a first launch or a consent store write around the gate, by
//!    `disarm_consent` and a duplicate `submit` around their invalidation, and briefly elsewhere;
//! 5. an arm's `gate`, held across a consent store write or the live check and process or open
//!    start;
//! 6. the catalog's install gate, held through the final revision check and launch. A catalog
//!    commit takes this gate with only the save gate held. Waiting for it, or rereading the
//!    catalog, can outlast an assistant click's deadline, so liveness is checked again inside it,
//!    right before the process or open starts (`Submission::start_if_live`). A macOS open then
//!    rereads and hashes the app's executable, so it checks once more after that, right before
//!    `/usr/bin/open` starts (`Submission::still_live`).
//!
//! Only leaf locks such as the invalidation channel, the live process registry and a tool call's
//! lifetime are acquired within the final install check and launch. A hold on a tool call is not a
//! lock: taking one never waits, and only the call's end, which holds no other lock, waits for it.
//! No code inside the gates waits on the main thread.

use super::{
    super::assistant_mcp::session::{CallHold, ToolCallLife},
    catalog::{InstallRevision, Plugin},
    consent::{Row, Store},
    endpoint::CandidateOutputs,
    identity::{App, ExecutableIdentity},
    temp_files,
    wire::{Candidate, Input, RetryCondition},
};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LockResult, Mutex, MutexGuard, OnceLock, PoisonError, TryLockError,
    },
    time::{Duration, Instant},
};
use tokio::sync::watch;

pub(super) const RACE: &str = "App handoff refused because two requests claimed one menu click.";
const ASSISTANT_BUSY: &str =
    "Wait for the user's answer to the open app handoff confirmation. Do not retry this call.";
const ASSISTANT_PREFIX: &str = "assistant:";
pub(super) const ASSISTANT_LIMIT: Duration = Duration::from_secs(600);
pub(super) fn is_assistant_command(command: &str) -> bool {
    command.starts_with(ASSISTANT_PREFIX)
}

pub(super) fn assistant_tool_name(invocation_id: &str) -> Option<&str> {
    let (name, nonce) = invocation_id.split_once('-')?;
    (name.len() <= 48
        && name.starts_with(|ch: char| ch.is_ascii_lowercase())
        && name
            .bytes()
            .all(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit() || ch == b'_')
        && super::wire::id(nonce))
    .then_some(name)
}

pub(super) fn assistant_command_tool(command: &str) -> Option<&str> {
    assistant_tool_name(command.strip_prefix(ASSISTANT_PREFIX)?)
}

type ArmKey = (String, Option<String>);

const NO_ARMING: &str = "Start app handoff from the plugin's native menu.";

// For a packaged-app reproduction. Log only fixed events, elapsed time and the Rust call site.
fn trace_line(elapsed_ms: u128, event: &str, caller: impl std::fmt::Display) -> String {
    format!("[app handoff +{elapsed_ms}ms] {event} ({caller})\n")
}

#[track_caller]
fn trace_arm(event: &'static str) {
    static ENABLED: OnceLock<bool> = OnceLock::new();
    let enabled = *ENABLED.get_or_init(|| {
        std::env::var_os("CHEMDRAFT_TRACE_APP_HANDOFF").as_deref() == Some("1".as_ref())
    });
    if enabled {
        static START: OnceLock<Instant> = OnceLock::new();
        let elapsed = START.get_or_init(Instant::now).elapsed().as_millis();
        let line = trace_line(elapsed, event, std::panic::Location::caller());
        // A closed stderr must never panic here: the caller may hold an arming lock.
        let _ = std::io::Write::write_all(&mut std::io::stderr(), line.as_bytes());
    }
}

#[track_caller]
fn refused_arm(event: &'static str) -> String {
    trace_arm(event);
    NO_ARMING.into()
}

#[derive(Default)]
pub(crate) struct State {
    arms: Mutex<Registry>,
    /// Set by `close` (a committed quit, or the exit's shutdown) and never cleared: no click arms
    /// again. Only read and written while `arms` is held, which orders it; the atomic only lets
    /// `State` stay shareable.
    closed: AtomicBool,
}

#[derive(Default)]
struct Registry {
    active: HashMap<ArmKey, Arc<Arm>>,
    menu: HashMap<String, bool>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MenuInvocation {
    pub plugin_id: String,
    pub command_id: String,
    pub nonce: String,
}

impl MenuInvocation {
    fn key(&self) -> ArmKey {
        (
            self.plugin_id.clone(),
            self.command_id
                .strip_prefix(ASSISTANT_PREFIX)
                .map(str::to_owned),
        )
    }
}

#[derive(Clone)]
struct AssistantRequest {
    id: String,
    revision: InstallRevision,
    /// The assistant tool call the native MCP session recorded for this handoff. The arm is live
    /// only while that call is.
    call: ToolCallLife,
}

pub(super) struct Arm {
    pub command: String,
    nonce: String,
    claimed: OnceLock<()>,
    expires: Instant,
    assistant_request: Option<AssistantRequest>,
    consent_approved: OnceLock<()>,
    candidate_outputs: Mutex<Option<CandidateOutputs>>,
    stage: Mutex<Stage>,
    build: OnceLock<BuildChoice>,
    invalidated: watch::Sender<bool>,
    /// The launch gate (see the module comment). It guards no data, so a poisoned gate is used as
    /// it is.
    gate: Mutex<()>,
}

#[derive(Default)]
enum Stage {
    #[default]
    Ready,
    Pending {
        shown: bool,
        confirming: bool,
        consent_id: Option<String>,
    },
    Rejected,
    Used,
}

pub(super) struct Submission(pub(super) Arc<Arm>);

/// What the host asks for when it arms an assistant handoff: the plugin whose shared tool hands
/// off, the assistant request, the relay id naming the tool, and the tool's time budget.
pub(super) struct AssistantArm<'a> {
    pub plugin_id: &'a str,
    pub request_id: &'a str,
    pub invocation_id: &'a str,
    pub timeout: Duration,
}

impl State {
    /// Arms a menu click, unless arming is closed or `closing` (a committed quit, or the app
    /// shutting down) says it should be. Both are checked under the arms lock together with the
    /// insert, so `close`, which takes the same lock, either ends this click or makes it see the
    /// closure. `closing` runs under the arms lock: it must only read atomic flags.
    pub(super) fn arm_unless(
        &self,
        plugin: &str,
        command: &str,
        now: Instant,
        closing: impl FnOnce() -> bool,
    ) -> Result<Option<Arc<Arm>>, String> {
        let nonce =
            temp_files::nonce().map_err(|_| "Could not secure the app handoff menu click.")?;
        let arm = Arc::new(Arm::new(
            command,
            nonce,
            now + Duration::from_secs(60),
            None,
        ));
        let arms = &mut wait_lock(&self.arms).unwrap().active;
        if self.closed.load(Ordering::Relaxed) || closing() {
            return Ok(None);
        }
        if let Some(previous) = arms.insert((plugin.into(), None), arm.clone()) {
            previous.invalidate();
        }
        trace_arm("menu click armed");
        Ok(Some(arm))
    }

    /// Arms an assistant handoff, which must be bound to a tool call the native MCP session
    /// recorded: `claim` receives the tool named by `invocation_id` and the install revision
    /// `admit` read, and returns that call's lifetime, or refuses. It runs last, under the arms
    /// lock, so an arming refused for any other reason never spends the recorded call, and so
    /// ending the assistant request (`end_assistant_request_with`) orders against it. The arm ends when
    /// the call does.
    pub(super) fn arm_assistant_call(
        &self,
        request: &AssistantArm,
        now: Instant,
        admit: impl FnOnce() -> Result<InstallRevision, String>,
        claim: impl FnOnce(&str, &InstallRevision) -> Result<ToolCallLife, String>,
    ) -> Result<(MenuInvocation, ToolCallLife), String> {
        let &AssistantArm {
            plugin_id: plugin,
            request_id,
            invocation_id,
            timeout,
        } = request;
        let tool =
            assistant_tool_name(invocation_id).ok_or("Invalid assistant handoff invocation.")?;
        if request_id.is_empty()
            || request_id.len() > 256
            || request_id.chars().any(char::is_control)
            || invocation_id.len() > 256
            || timeout.is_zero()
            || timeout > ASSISTANT_LIMIT
        {
            return Err("Invalid assistant handoff invocation.".into());
        }
        let nonce = temp_files::nonce()
            .map_err(|_| "Could not secure the assistant handoff invocation.")?;
        let mut registry = wait_lock(&self.arms).unwrap();
        if self.closed.load(Ordering::Relaxed) {
            return Err(NO_ARMING.into());
        }
        let revision = admit()?;
        if revision.menus_withdrawn(&registry.menu) {
            return Err("The assistant handoff plugin is unavailable in the native menu.".into());
        }
        let arms = &mut registry.active;
        if Self::confirmation_pending(arms, plugin, request_id, tool, now) {
            return Err(ASSISTANT_BUSY.into());
        }
        let command = format!("{ASSISTANT_PREFIX}{invocation_id}");
        let key = (plugin.to_owned(), Some(invocation_id.to_owned()));
        if arms.contains_key(&key) {
            return Err("The assistant handoff invocation is already armed.".into());
        }
        let call = claim(tool, &revision)?;
        let arm = Arc::new(Arm::new(
            &command,
            nonce,
            now + timeout,
            Some(AssistantRequest {
                id: request_id.into(),
                revision,
                call: call.clone(),
            }),
        ));
        let invocation = arm.invocation(plugin);
        debug_assert!(invocation.key() == key);
        arm.claimed.set(()).unwrap();
        arms.insert(key, arm);
        Ok((invocation, call))
    }

    /// An assistant arm whose tool call never ends, for tests of what follows the binding.
    #[cfg(test)]
    pub(super) fn arm_assistant(
        &self,
        plugin: &str,
        request_id: &str,
        invocation_id: &str,
        now: Instant,
        timeout: Duration,
        admit: impl FnOnce() -> Result<InstallRevision, String>,
    ) -> Result<MenuInvocation, String> {
        self.arm_assistant_call(
            &AssistantArm {
                plugin_id: plugin,
                request_id,
                invocation_id,
                timeout,
            },
            now,
            admit,
            |_, _| Ok(ToolCallLife::unending()),
        )
        .map(|(invocation, _)| invocation)
    }

    fn confirmation_pending(
        arms: &HashMap<ArmKey, Arc<Arm>>,
        plugin: &str,
        request_id: &str,
        tool: &str,
        now: Instant,
    ) -> bool {
        arms.iter().any(|((owner, _), arm)| {
            owner == plugin
                && arm
                    .assistant_request
                    .as_ref()
                    .is_some_and(|request| request.id == request_id)
                && assistant_command_tool(&arm.command) == Some(tool)
                && now < arm.expires
                && arm.call_live()
                && matches!(
                    *arm.stage.lock().unwrap(),
                    Stage::Pending {
                        confirming: true,
                        ..
                    }
                )
        })
    }

    pub(super) fn begin_confirmation<'a>(
        &self,
        plugin: &str,
        proof: &'a Submission,
    ) -> Result<Confirmation<'a>, String> {
        if let Some(request) = &proof.0.assistant_request {
            let tool = assistant_command_tool(&proof.0.command).ok_or(NO_ARMING)?;
            // Reserve the box under the same lock used by arming. Another invocation of this
            // tool may already be armed by the time the first one gets here.
            let arms = &self.arms.lock().unwrap().active;
            if Self::confirmation_pending(arms, plugin, &request.id, tool, Instant::now()) {
                return Err(ASSISTANT_BUSY.into());
            }
            proof.mark_box_shown(true)?;
        } else {
            proof.mark_box_shown(true)?;
        }
        Ok(Confirmation(&proof.0))
    }

    /// Ends an assistant request's clicks. `end_calls` runs first, under the arms lock arming
    /// holds while it claims a tool call, so once this returns no click of the request is armed
    /// and none can be armed for a call `end_calls` ended.
    pub(super) fn end_assistant_request_with(&self, request_id: &str, end_calls: impl FnOnce()) {
        let mut registry = wait_lock(&self.arms).unwrap();
        end_calls();
        registry.active.retain(|_, arm| {
            let ends = arm
                .assistant_request
                .as_ref()
                .is_some_and(|request| request.id == request_id);
            if ends {
                arm.invalidate();
            }
            !ends
        });
    }

    /// Ends an assistant request's clicks, for tests with no recorded calls to end.
    #[cfg(test)]
    pub(super) fn end_assistant_request(&self, request_id: &str) {
        self.end_assistant_request_with(request_id, || {});
    }

    #[cfg(test)]
    pub(super) fn arm(
        &self,
        plugin: &str,
        command: &str,
        now: Instant,
    ) -> Result<Arc<Arm>, String> {
        self.arm_unless(plugin, command, now, || false)?
            .ok_or_else(|| NO_ARMING.into())
    }

    fn matches(arm: &Arm, invocation: &MenuInvocation) -> bool {
        arm.command == invocation.command_id && arm.nonce == invocation.nonce
    }

    pub(super) fn begin(&self, invocation: &MenuInvocation, now: Instant) -> Result<(), String> {
        let arms = &self.arms.lock().unwrap().active;
        let arm = arms
            .get(&invocation.key())
            .filter(|arm| {
                !arm.is_assistant() && Self::matches(arm, invocation) && now < arm.expires
            })
            .ok_or_else(|| refused_arm("menu begin refused"))?;
        arm.claimed
            .set(())
            .map_err(|_| refused_arm("duplicate begin"))?;
        trace_arm("menu dispatch began");
        Ok(())
    }

    pub(super) fn finish(&self, invocation: &MenuInvocation) {
        let arms = &mut self.arms.lock().unwrap().active;
        if arms
            .get(&invocation.key())
            .is_some_and(|arm| Self::matches(arm, invocation))
        {
            arms.remove(&invocation.key()).unwrap().invalidate();
        }
    }

    pub(super) fn finish_assistant(&self, invocation: &MenuInvocation) {
        if is_assistant_command(&invocation.command_id) {
            self.finish(invocation);
        }
    }

    /// The rebuild a completed build's result box offers. Only the Rust result handler can start
    /// it, and only while `original`, the click that ran the build, is still the plugin's live,
    /// used click: checked under the arms lock, so a reload, close or new click either ends the
    /// original first (and the rebuild is refused) or ends the rebuild's own click after it.
    /// The rebuild's click takes the original's place, so the same events end it. Its nonce is
    /// never sent anywhere, so no IPC call can claim or finish it; `release` removes it.
    pub(super) fn arm_rebuild(
        &self,
        plugin: &str,
        command: &str,
        now: Instant,
        original: &Submission,
    ) -> Result<Submission, String> {
        let nonce =
            temp_files::nonce().map_err(|_| "Could not secure the app handoff menu click.")?;
        let arms = &mut self.arms.lock().unwrap().active;
        let key = original.0.invocation(plugin).key();
        // `close` drains the original under this lock too; `closed` is checked as well so the
        // rule does not rest on that alone.
        if self.closed.load(Ordering::Relaxed)
            || !arms
                .get(&key)
                .is_some_and(|arm| Arc::ptr_eq(arm, &original.0))
        {
            return Err(NO_ARMING.into());
        }
        original.assert_used()?;
        let arm = if original.0.is_assistant() {
            let arm = Arm::new(
                command,
                original.0.nonce.clone(),
                original.0.expires,
                original.0.assistant_request.clone(),
            );
            arm.consent_approved.set(()).unwrap();
            Arc::new(arm)
        } else {
            Arc::new(Arm::new(
                command,
                nonce,
                now + Duration::from_secs(60),
                None,
            ))
        };
        let submission = arm.submit(now)?;
        if let Some(previous) = arms.insert(key, arm) {
            previous.invalidate();
        }
        Ok(submission)
    }

    /// Ends a host-started click once its work is over, unless something already replaced it.
    pub(super) fn release(&self, plugin: &str, submission: &Submission) {
        let arms = &mut self.arms.lock().unwrap().active;
        let key = submission.0.invocation(plugin).key();
        if arms
            .get(&key)
            .is_some_and(|arm| Arc::ptr_eq(arm, &submission.0))
        {
            arms.remove(&key).unwrap().invalidate();
        }
    }

    /// Finds a call's click and runs `action` on it under the arms lock, ordered with retirement,
    /// arming and a duplicate submission (which invalidates a menu click). `action` must be quick
    /// and must not call into the consent store: the main thread retires clicks under this lock.
    pub(super) fn with_call<T>(
        &self,
        invocation: &MenuInvocation,
        now: impl FnOnce() -> Instant,
        writing: bool,
        action: impl FnOnce(&Arc<Arm>) -> Result<T, String>,
    ) -> Result<T, String> {
        let arms = &self.arms.lock().unwrap().active;
        let now = now();
        let arm = arms
            .get(&invocation.key())
            .filter(|arm| {
                Self::matches(arm, invocation)
                    && arm.claimed.get().is_some()
                    && (!arm.is_assistant() || (now < arm.expires && arm.call_live()))
            })
            .ok_or_else(|| refused_arm("capability call has no matching active dispatch"))?;
        if !writing {
            let stage = arm.stage.lock().unwrap();
            if now >= arm.expires
                || *arm.invalidated.borrow()
                || !matches!(*stage, Stage::Ready | Stage::Pending { .. })
            {
                return Err(refused_arm("read or picker refused"));
            }
        }
        action(arm)
    }

    /// Saves a picker's choice for the click `expected` (`save`, which writes through
    /// `Arm::pick_saved`). Refused at once unless the click is still this plugin's live click for
    /// the call. `save` then runs with the arms lock released, so its slow work (reading the
    /// app, checking companions) holds up no retirement or arming; its write rechecks the click
    /// inside the click's save boundary (`Arm::enter_save`), which every retirement waits for.
    pub(super) fn save_picker_choice<T>(
        &self,
        plugin: &str,
        expected: &Arc<Arm>,
        save: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        self.with_call(&expected.invocation(plugin), Instant::now, false, |arm| {
            if !Arc::ptr_eq(arm, expected) || Instant::now() >= arm.expires {
                return Err(NO_ARMING.into());
            }
            Ok(())
        })?;
        save()
    }

    #[cfg(test)]
    pub(super) fn for_call(
        &self,
        invocation: &MenuInvocation,
        now: Instant,
        writing: bool,
    ) -> Result<Arc<Arm>, String> {
        self.with_call(invocation, || now, writing, |arm| Ok(arm.clone()))
    }

    #[cfg(test)]
    pub(super) fn live(&self, plugin: &str, now: Instant) -> Result<Arc<Arm>, String> {
        let arm = self
            .arms
            .lock()
            .unwrap()
            .active
            .get(&(plugin.into(), None))
            .cloned()
            .ok_or(NO_ARMING)?;
        self.for_call(&arm.invocation(plugin), now, false)
    }

    fn end_arms(&self, mut matches: impl FnMut(&ArmKey, &Arm) -> bool) {
        wait_lock(&self.arms).unwrap().active.retain(|key, arm| {
            if matches(key, arm) {
                arm.invalidate();
                return false;
            }
            true
        });
    }

    pub(crate) fn retain_menu_commands(&self, menu: HashMap<String, bool>) {
        let mut registry = wait_lock(&self.arms).unwrap();
        registry.active.retain(|_, arm| {
            let retire = match &arm.assistant_request {
                Some(request) => request.revision.menus_withdrawn(&menu),
                None => menu.get(&arm.command) != Some(&true),
            };
            if retire {
                arm.invalidate();
            }
            !retire
        });
        registry.menu = menu;
    }

    pub(super) fn disarm(&self, plugin: &str) {
        self.end_arms(|(id, _), _| id == plugin);
    }

    /// Assistant arms can choose their operation after issuance. Revoking any operation
    /// retires all of that plugin's assistant arms, including spent arms holding candidates.
    /// A menu's pending consent box also ends when its own operation is revoked.
    pub(super) fn disarm_consent(&self, plugin: &str, id: &str) {
        wait_lock(&self.arms).unwrap().active.retain(|(owner, _), arm| {
            if owner != plugin {
                return true;
            }
            if arm.is_assistant() {
                arm.invalidate();
                return false;
            }
            let stage = wait_lock(&arm.stage).unwrap();
            if matches!(&*stage, Stage::Pending { consent_id: Some(current), .. } if current == id)
            {
                arm.invalidate();
                return false;
            }
            true
        });
    }

    /// Ends every click (the document window closed or reloaded). Later clicks arm again.
    pub(super) fn discard_all(&self, keep_menu_snapshot: bool) {
        let mut registry = wait_lock(&self.arms).unwrap();
        if !keep_menu_snapshot {
            registry.menu.clear();
        }
        for (_, arm) in registry.active.drain() {
            arm.invalidate();
        }
    }

    /// Ends every click and closes arming for good (a committed quit, or the exit's shutdown).
    /// Waits for a click being armed (`arm_unless`) to be inserted, then ends it with the rest.
    pub(super) fn close(&self) {
        let arms = &mut wait_lock(&self.arms).unwrap().active;
        self.closed.store(true, Ordering::Relaxed);
        for (_, arm) in arms.drain() {
            arm.invalidate();
        }
    }
}

impl Arm {
    /// Saves the app this click's picker chose (`Store::pick_guarded`). The companion readings,
    /// which can check signatures, are taken first with no lock held; the write runs inside this
    /// click's save boundary, where `saves` checks the installation (`ConsentSave`). `Ok(Err)`:
    /// the boundary refused, and nothing was written.
    pub(super) fn pick_saved(
        &self,
        store: &Store,
        plugin: &str,
        chosen: App,
        read_companion: impl FnMut(&Row) -> Option<ExecutableIdentity>,
        saves: &impl ConsentSave,
    ) -> io::Result<Result<String, String>> {
        store.pick_guarded(plugin, chosen, read_companion, || {
            saves.enter(self, Saving::Choice)
        })
    }

    /// `pick_saved` with the plugin still installed as the revision the click was armed for (the
    /// default revision for a menu click). `None`: the boundary refused.
    #[cfg(test)]
    pub(super) fn pick(
        &self,
        store: &Store,
        plugin: &str,
        chosen: App,
        read_companion: impl FnMut(&Row) -> Option<ExecutableIdentity>,
    ) -> io::Result<Option<String>> {
        struct Unchanged(InstallRevision);
        impl ConsentSave for Unchanged {
            fn enter<'a>(&self, arm: &'a Arm, saving: Saving) -> Result<SaveBoundary<'a>, String> {
                arm.enter_save(saving, &self.0, || Ok(self.0.clone()))
            }
        }
        let revision = self
            .assistant_request
            .as_ref()
            .map_or_else(InstallRevision::default, |request| request.revision.clone());
        let saved = self.pick_saved(store, plugin, chosen, read_companion, &Unchanged(revision))?;
        Ok(saved.ok())
    }

    pub(super) fn invocation(&self, plugin: &str) -> MenuInvocation {
        MenuInvocation {
            plugin_id: plugin.into(),
            command_id: self.command.clone(),
            nonce: self.nonce.clone(),
        }
    }

    fn new(
        command: &str,
        nonce: String,
        expires: Instant,
        assistant_request: Option<AssistantRequest>,
    ) -> Self {
        Self {
            command: command.into(),
            nonce,
            claimed: OnceLock::new(),
            expires,
            assistant_request,
            consent_approved: OnceLock::new(),
            candidate_outputs: Mutex::new(None),
            stage: Mutex::default(),
            build: OnceLock::new(),
            invalidated: watch::channel(false).0,
            gate: Mutex::new(()),
        }
    }

    pub(super) fn deadline(&self) -> Instant {
        self.expires
    }

    pub(super) fn cancellation(&self) -> watch::Receiver<bool> {
        self.invalidated.subscribe()
    }

    pub(super) fn is_assistant(&self) -> bool {
        self.assistant_request.is_some()
    }

    /// End the arm at its launch gate on observing removal or replacement, including
    /// an update which deliberately kept its remembered-consent install ID.
    pub(super) fn verify_install(
        &self,
        installed: Result<Plugin, String>,
    ) -> Result<Plugin, String> {
        let Some(request) = &self.assistant_request else {
            return installed;
        };
        match installed {
            Ok(plugin) if request.revision == plugin.revision && self.live() => Ok(plugin),
            result => {
                self.invalidate();
                result.and(Err(
                    "The assistant handoff plugin installation changed or the invocation ended."
                        .into(),
                ))
            }
        }
    }

    fn live(&self) -> bool {
        !*self.invalidated.borrow()
            && (!self.is_assistant() || (now() < self.expires && self.call_live()))
    }

    /// `live`, for a caller holding the click's tool call (`hold_call`): the call has not ended,
    /// and an end of it that began after the hold was taken waits for the hold.
    fn live_held(&self) -> bool {
        !*self.invalidated.borrow() && (!self.is_assistant() || now() < self.expires)
    }

    /// For an assistant arm, whether the tool call it is bound to is still unanswered. Always true
    /// for a menu click.
    fn call_live(&self) -> bool {
        self.assistant_request
            .as_ref()
            .is_none_or(|request| request.call.is_live())
    }

    /// For an assistant arm, keeps its tool call from ending until the returned hold drops
    /// (`None`: the call has ended). A menu click has no call to hold (`Some(None)`).
    fn hold_call(&self) -> Option<Option<CallHold>> {
        match &self.assistant_request {
            None => Some(None),
            Some(request) => request.call.hold().map(Some),
        }
    }

    /// Enters the save boundary for a consent store write of this click (`saving`). Called with
    /// the consent store's lock held, after any slow work (`Store::pick_guarded`,
    /// `Store::remember_guarded`); the write happens while the returned boundary is held.
    ///
    /// Inside it the save gate is held, so no catalog commit lands meanwhile, and an assistant
    /// click's tool call is held, so the call cannot end meanwhile. `installed` must read the
    /// plugin installed as `expected`, the exact revision the decision was taken under (for an
    /// assistant click, also the revision it was armed for). Then, with the click's stage and
    /// launch gate held, as every spending of the click and every retirement takes them, the click
    /// must be live and not yet spent. So a click retired for any reason (window close or reload,
    /// a new arming, disarm, the end of its assistant request, its tool call's end, its deadline)
    /// saves nothing after the retirement returns.
    pub(super) fn enter_save(
        &self,
        saving: Saving,
        expected: &InstallRevision,
        installed: impl FnOnce() -> Result<InstallRevision, String>,
    ) -> Result<SaveBoundary<'_>, String> {
        let saves = wait_lock(&SAVES).unwrap_or_else(PoisonError::into_inner);
        let call = self
            .hold_call()
            .ok_or_else(|| refused_arm("tool call ended before the save"))?;
        if !self.live() {
            return Err(refused_arm("ended before the save"));
        }
        // Before the gate is taken: a changed installation ends an assistant click, at its gate.
        let installed = installed()?;
        if installed != *expected
            || self
                .assistant_request
                .as_ref()
                .is_some_and(|request| request.revision != installed)
        {
            if self.is_assistant() {
                self.invalidate();
            }
            return Err(
                "The app handoff plugin installation changed before the decision could be saved."
                    .into(),
            );
        }
        let stage = self.stage.lock().unwrap();
        let gate = wait_lock(&self.gate).unwrap_or_else(PoisonError::into_inner);
        let unspent = match &*stage {
            Stage::Ready => saving == Saving::Choice,
            Stage::Pending { .. } => true,
            Stage::Rejected | Stage::Used => false,
        };
        // A picker, like any read of a menu click, ends at the click's deadline. The call is held,
        // so an end of it that began meanwhile waits for this write.
        if !unspent || !self.live_held() || (saving == Saving::Choice && now() >= self.expires) {
            return Err(refused_arm("ended before the save"));
        }
        Ok(SaveBoundary {
            _gate: gate,
            _stage: stage,
            _call: call,
            _saves: saves,
        })
    }

    pub(super) fn take_candidate_outputs(&self, index: usize) -> Result<CandidateOutputs, String> {
        Submission::assert_used_locked(self, &self.stage.lock().unwrap())?;
        let mut outputs = self.candidate_outputs.lock().unwrap();
        let available = outputs
            .as_ref()
            .ok_or("No companion candidate output is available to open for this invocation.")?;
        if !available.has_output(index) {
            return Err("The selected companion candidate has no output to open.".into());
        }
        Ok(outputs.take().unwrap())
    }

    /// Ends the click. Waits for a launch already inside the gate to start its process or open;
    /// no launch of this click starts after this returns.
    #[track_caller]
    fn invalidate(&self) {
        {
            let _gate = wait_lock(&self.gate).unwrap_or_else(PoisonError::into_inner);
            self.invalidated.send_replace(true);
        }
        trace_arm("arm retired");
        let outputs = self.candidate_outputs.lock().unwrap().take();
        drop(outputs);
    }

    /// The launch boundary: runs `launch`, which only starts a process or an open, if and only if
    /// the click has not been invalidated, ordered against `invalidate` by the gate.
    fn while_live<T>(&self, launch: impl FnOnce() -> T) -> Option<T> {
        let _gate = wait_lock(&self.gate).unwrap_or_else(PoisonError::into_inner);
        self.live().then(launch)
    }

    pub(super) fn submit(self: &Arc<Self>, now: Instant) -> Result<Submission, String> {
        let mut state = self.stage.lock().unwrap();
        match *state {
            Stage::Ready
                if now < self.expires && !*self.invalidated.borrow() && self.call_live() =>
            {
                *state = Stage::Pending {
                    shown: false,
                    confirming: false,
                    consent_id: None,
                };
                trace_arm("submission claimed");
                Ok(Submission(self.clone()))
            }
            Stage::Ready => Err(refused_arm("expired or retired before submission")),
            Stage::Pending { confirming, .. } if self.is_assistant() => Err(if confirming {
                ASSISTANT_BUSY.into()
            } else {
                "This assistant handoff is already in progress. Do not retry this call.".into()
            }),
            Stage::Pending { .. } if !*self.invalidated.borrow() => {
                *state = Stage::Rejected;
                self.invalidate();
                Err(RACE.into())
            }
            Stage::Pending { .. } => Err(refused_arm("pending submission retired")),
            Stage::Used => Err("This menu click has already sent an app handoff.".into()),
            Stage::Rejected => Err(RACE.into()),
        }
    }
}

impl Submission {
    pub(super) fn launch_file<T>(
        &self,
        revision: &InstallRevision,
        read: impl FnOnce() -> Result<InstallRevision, String>,
        open: impl FnOnce() -> T,
    ) -> Result<T, String> {
        self.launch(|| revision.launch(read, || self.start_if_live(open)))??
            .ok_or_else(|| refused_arm("ended while waiting for the install gate"))
    }

    /// Call only inside this click's launch, after the install gate is taken and the catalog
    /// reread. An assistant click can expire while a launch waits for that gate or that read, so
    /// liveness is checked again here, with both gates held, right before `start` runs. An
    /// assistant click's tool call is held through `start`, so the call's end, and with it the
    /// call's answer or cancellation, waits for the process or open, and on Windows its resume,
    /// to have started; a call that ended first starts nothing.
    pub(super) fn start_if_live<T>(&self, start: impl FnOnce() -> T) -> Option<T> {
        let _call = self.0.hold_call()?;
        self.0.live().then(start)
    }

    /// For a start inside `start_if_live` that first does slow work of its own (a macOS open
    /// rereads and hashes the app's executable): its last check, right before the process or
    /// open starts, with both gates still held.
    pub(super) fn still_live(&self) -> bool {
        self.0.live()
    }

    /// The refusal for a start that `still_live` stopped.
    #[track_caller]
    pub(super) fn ended_before_start(&self) -> String {
        refused_arm("ended while the app was rechecked")
    }

    pub(super) fn bind_consent(&self, id: String) -> Result<(), String> {
        let mut stage = self.0.stage.lock().unwrap();
        match &mut *stage {
            Stage::Pending { consent_id, .. }
                if consent_id.is_none() && !*self.0.invalidated.borrow() =>
            {
                *consent_id = Some(id);
                Ok(())
            }
            Stage::Rejected => Err(RACE.into()),
            _ => Err(refused_arm("could not bind submission to consent")),
        }
    }

    pub(super) fn assert_pending(&self) -> Result<(), String> {
        let stage = self.0.stage.lock().unwrap();
        if matches!(*stage, Stage::Rejected) {
            return Err(RACE.into());
        }
        if !self.0.live() || !matches!(*stage, Stage::Pending { .. }) {
            return Err(refused_arm("submission no longer pending"));
        }
        Ok(())
    }

    pub(super) fn show_box(&self) -> Result<(), String> {
        self.mark_box_shown(false)
    }

    fn mark_box_shown(&self, confirming: bool) -> Result<(), String> {
        let mut stage = self.0.stage.lock().unwrap();
        match &mut *stage {
            Stage::Pending {
                shown,
                confirming: pending,
                ..
            } if self.0.live() && (*shown || now() < self.0.expires) => {
                *shown = true;
                *pending = confirming;
                trace_arm("presentation authorized");
                Ok(())
            }
            Stage::Rejected => Err(RACE.into()),
            _ => Err(refused_arm("presentation refused")),
        }
    }

    pub(super) async fn open_box<T>(
        &self,
        open: impl std::future::Future<Output = Result<T, String>>,
        close: impl FnOnce(T),
    ) -> Result<T, String> {
        self.assert_pending()?;
        let opened = open.await?;
        if let Err(error) = self.show_box() {
            close(opened);
            return Err(error);
        }
        Ok(opened)
    }

    pub(super) fn record_consent(&self, remembered: bool) -> Result<(), String> {
        let stage = self.0.stage.lock().unwrap();
        if !self.0.live() || !matches!(*stage, Stage::Pending { shown, .. } if shown || remembered)
        {
            return Err(NO_ARMING.into());
        }
        self.0
            .consent_approved
            .set(())
            .map_err(|_| NO_ARMING.to_owned())
    }

    pub(super) fn retain_candidate_outputs(&self, outputs: CandidateOutputs) -> Result<(), String> {
        self.assert_used()?;
        // Publish before releasing the launch gate so disarm always clears retained outputs.
        self.0
            .while_live(|| *self.0.candidate_outputs.lock().unwrap() = Some(outputs))
            .ok_or_else(|| NO_ARMING.into())
    }

    pub(super) fn bind_build(&self, build: &ApprovedBuild) -> Result<(), String> {
        self.assert_pending()?;
        self.0
            .build
            .set(BuildChoice::from(build))
            .map_err(|_| "The native app handoff build choice is already bound.".into())
    }

    pub(super) fn launch_build<T>(
        &self,
        build: &ApprovedBuild,
        launch: impl FnOnce() -> T,
    ) -> Result<T, String> {
        if !self
            .0
            .build
            .get()
            .is_some_and(|choice| choice.matches(build))
        {
            return Err("The companion launch differs from the native build choice.".into());
        }
        self.launch(launch)
    }

    /// Every process launch of an approved build goes through its click, checked in the click's
    /// launch gate together with the launch. The first launch uses the click's one allowance
    /// (`launch_build`); every later one (each later step, each later attempt, and opening the
    /// output) needs the same click to be still live (`relaunch_build`).
    pub(super) fn launch_step<T>(
        &self,
        build: &ApprovedBuild,
        first: bool,
        launch: impl FnOnce() -> T,
    ) -> Result<T, String> {
        if first {
            self.launch_build(build, launch)
        } else {
            self.relaunch_build(build, launch)
        }
    }

    /// A launch after the first: a later step, a later attempt, or opening the output. The first
    /// launch used this click, so the click must still be the live, used one for the same native
    /// build choice. A reload or close of the document window, the plugin's menu command armed
    /// again, or the plugin's consent cleared invalidates it.
    pub(super) fn relaunch_build<T>(
        &self,
        build: &ApprovedBuild,
        launch: impl FnOnce() -> T,
    ) -> Result<T, String> {
        if !self
            .0
            .build
            .get()
            .is_some_and(|choice| choice.matches(build))
        {
            return Err("The companion launch differs from the native build choice.".into());
        }
        // `Used` is final, so only liveness can change between this check and the launch, and
        // the gate orders that.
        self.assert_used()?;
        self.0.while_live(launch).ok_or_else(|| NO_ARMING.into())
    }

    /// Between attempts: the click has launched and nothing has invalidated it since.
    pub(super) fn assert_used(&self) -> Result<(), String> {
        Self::assert_used_locked(&self.0, &self.0.stage.lock().unwrap())
    }

    fn assert_used_locked(arm: &Arm, stage: &Stage) -> Result<(), String> {
        match stage {
            Stage::Used if arm.live() => Ok(()),
            Stage::Rejected => Err(RACE.into()),
            _ => Err(NO_ARMING.into()),
        }
    }

    // Recheck under the same lock as submit. A duplicate menu submission before this boundary
    // rejects both requests. An assistant submission keeps its own host-issued call token.
    // Liveness is checked in the gate, with the launch.
    pub(super) fn launch<T>(&self, launch: impl FnOnce() -> T) -> Result<T, String> {
        let mut stage = self.0.stage.lock().unwrap();
        match *stage {
            Stage::Pending { shown, .. }
                if (shown || now() < self.0.expires)
                    && (!self.0.is_assistant() || self.0.consent_approved.get().is_some()) =>
            {
                let output = self.0.while_live(launch).ok_or(NO_ARMING)?;
                *stage = Stage::Used;
                Ok(output)
            }
            Stage::Rejected => Err(RACE.into()),
            _ => Err(NO_ARMING.into()),
        }
    }

    pub(super) fn invalidated(&self) -> watch::Receiver<bool> {
        self.0.invalidated.subscribe()
    }
}

pub(super) struct Confirmation<'a>(&'a Arm);

impl Drop for Confirmation<'_> {
    fn drop(&mut self) {
        if let Stage::Pending { confirming, .. } = &mut *self.0.stage.lock().unwrap() {
            *confirming = false;
        }
    }
}

impl Drop for Submission {
    fn drop(&mut self) {
        let mut stage = self.0.stage.lock().unwrap();
        if let Stage::Pending { shown, .. } = *stage {
            // A remembered approval consumes the click even when no box was shown. A bound
            // build choice also belongs to this submission alone.
            let approved = self.0.consent_approved.get().is_some() || self.0.build.get().is_some();
            *stage = if self.0.is_assistant() || shown || approved {
                Stage::Used
            } else {
                Stage::Ready
            };
        }
    }
}

#[derive(Clone, Debug)]
pub(super) struct ApprovedBuild {
    pub app_id: String,
    pub pipeline: String,
    pub combination: String,
    pub input: Option<Input>,
    pub options: Candidate,
    pub candidates: Arc<[Candidate]>,
    pub open_output: bool,
    pub warnings: Vec<String>,
    /// API 0.1.29: the inputs after `input`, in attempt order, and the declared retry condition.
    pub retry: Option<ApprovedRetry>,
}

#[derive(Clone, Debug)]
pub(super) struct ApprovedRetry {
    pub inputs: Vec<Input>,
    pub when: RetryCondition,
}

impl ApprovedBuild {
    pub(super) fn variants(&self) -> usize {
        1 + self.retry.as_ref().map_or(0, |retry| retry.inputs.len())
    }

    pub(super) fn variant(&self, index: usize) -> Option<&Input> {
        match index {
            0 => self.input.as_ref(),
            _ => self.retry.as_ref()?.inputs.get(index - 1),
        }
    }

    /// The single build a later rebuild repeats: the input finally used, with no further retry.
    pub(super) fn settle(&mut self, variant: usize) {
        if let Some(mut retry) = self.retry.take() {
            if variant > 0 && variant <= retry.inputs.len() {
                self.input = Some(retry.inputs.swap_remove(variant - 1));
            }
        }
    }
}

#[derive(PartialEq, Eq)]
struct BuildChoice {
    app_id: String,
    pipeline: String,
    combination: String,
    options: Candidate,
    candidates: Arc<[Candidate]>,
}

impl BuildChoice {
    fn matches(&self, build: &ApprovedBuild) -> bool {
        self.app_id == build.app_id
            && self.pipeline == build.pipeline
            && self.combination == build.combination
            && self.options == build.options
            && Arc::ptr_eq(&self.candidates, &build.candidates)
    }
}

impl From<&ApprovedBuild> for BuildChoice {
    fn from(build: &ApprovedBuild) -> Self {
        Self {
            app_id: build.app_id.clone(),
            pipeline: build.pipeline.clone(),
            combination: build.combination.clone(),
            options: build.options.clone(),
            candidates: build.candidates.clone(),
        }
    }
}

pub(super) struct ResultSession<T> {
    pub build: ApprovedBuild,
    pub template_digest: String,
    pub handoff_graph_digest: Option<String>,
    pub consent: T,
    pub rebuild_as: String,
    pub expires: Instant,
}

impl<T> ResultSession<T> {
    pub(super) fn take_rebuild(self, now: Instant) -> Result<ApprovedBuild, String> {
        if now >= self.expires {
            return Err(
                "The app handoff result expired. Start the build again from the menu.".into(),
            );
        }
        Ok(ApprovedBuild {
            combination: self.rebuild_as,
            ..self.build
        })
    }
}

/// The time a click's deadline is compared with when it is presented, launched or checked for
/// liveness. A test freezes one thread's clock (`test_clock::freeze`) and moves it past a deadline
/// at an exact point (`test_clock::pass`) instead of waiting for the deadline.
#[cfg(not(test))]
fn now() -> Instant {
    Instant::now()
}

#[cfg(test)]
use test_clock::now;

/// Lets a deadline test expire a click at the exact point it is testing, on the launching thread.
/// While frozen, this thread's click clock stands still, so time spent before that point (a pause,
/// a slow bundle check) cannot expire the click early.
#[cfg(test)]
pub(super) mod test_clock {
    use std::{
        cell::Cell,
        marker::PhantomData,
        time::{Duration, Instant},
    };

    thread_local! {
        static FROZEN: Cell<Option<Instant>> = const { Cell::new(None) };
    }

    /// This thread's clock, as click liveness sees it: the frozen time, else real time.
    pub(in crate::app_handoff) fn now() -> Instant {
        FROZEN.get().unwrap_or_else(Instant::now)
    }

    /// Stops this thread's clock at `at` until the returned guard drops.
    #[must_use = "the clock runs again when the guard drops"]
    pub(in crate::app_handoff) fn freeze(at: Instant) -> Frozen {
        FROZEN.set(Some(at));
        Frozen(PhantomData)
    }

    /// Moves this thread's frozen clock just past `deadline`.
    pub(in crate::app_handoff) fn pass(deadline: Instant) {
        assert!(FROZEN.get().is_some(), "freeze the click clock first");
        FROZEN.set(Some(deadline + Duration::from_millis(1)));
    }

    /// Puts this thread's clock back to real time when dropped. Not `Send`: it belongs to the
    /// thread whose clock it froze.
    pub(in crate::app_handoff) struct Frozen(PhantomData<*const ()>);

    impl Drop for Frozen {
        fn drop(&mut self) {
            FROZEN.set(None);
        }
    }
}

/// The save gate (see the module comment): a click's consent store write and a catalog commit
/// never overlap.
static SAVES: Mutex<()> = Mutex::new(());

/// Which consent store write of a click a save boundary is for (`Arm::enter_save`).
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Saving {
    /// The app the click's picker chose: the click must not be spent, and must be within its
    /// deadline.
    Choice,
    /// A decision remembered from the click's confirmation: its submission must still be pending.
    Decision,
}

/// Held through a consent store write of a click (`Arm::enter_save`). Released in the reverse of
/// the order taken.
pub(super) struct SaveBoundary<'a> {
    _gate: MutexGuard<'a, ()>,
    _stage: MutexGuard<'a, Stage>,
    _call: Option<CallHold>,
    _saves: MutexGuard<'static, ()>,
}

/// How a click's consent store write checks the plugin's installation: `enter` enters the click's
/// save boundary (`Arm::enter_save`) with the revision the decision was taken under and a fresh
/// read of the plugin as installed. Called with the consent store's lock held.
pub(super) trait ConsentSave {
    fn enter<'a>(&self, arm: &'a Arm, saving: Saving) -> Result<SaveBoundary<'a>, String>;
}

/// Runs a catalog commit with the save gate held, so it lands before or after a click's consent
/// store write, never between that write's revision check and the write.
pub(super) fn commit_after_saves<T>(commit: impl FnOnce() -> T) -> T {
    let _saves = wait_lock(&SAVES).unwrap_or_else(PoisonError::into_inner);
    commit()
}

/// Takes `lock`; a test learns (`lock_wait::on_wait`) when the calling thread has to wait for it.
pub(super) fn wait_lock<T>(lock: &Mutex<T>) -> LockResult<MutexGuard<'_, T>> {
    match lock.try_lock() {
        Ok(guard) => Ok(guard),
        Err(TryLockError::Poisoned(poisoned)) => Err(poisoned),
        Err(TryLockError::WouldBlock) => {
            #[cfg(test)]
            lock_wait::waiting();
            lock.lock()
        }
    }
}

/// Lets a race test see that a thread waits at a lock without sleeping to find out.
#[cfg(test)]
pub(super) mod lock_wait {
    use std::cell::RefCell;

    thread_local! {
        static HOOK: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
    }

    /// Calls `hook` each time this thread has to wait in `wait_lock`.
    pub(in crate::app_handoff) fn on_wait(hook: impl Fn() + 'static) {
        HOOK.with(|slot| *slot.borrow_mut() = Some(Box::new(hook)));
    }

    pub(super) fn waiting() {
        HOOK.with(|slot| {
            if let Some(hook) = &*slot.borrow() {
                hook();
            }
        });
    }
}

#[cfg(test)]
mod trace_format_tests {
    #[test]
    fn trace_line_has_the_documented_format() {
        assert_eq!(
            super::trace_line(42, "refused", "src/a.rs:1:2"),
            "[app handoff +42ms] refused (src/a.rs:1:2)\n"
        );
    }
}
