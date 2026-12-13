//! Rust-only credentials and lifecycle. No credential type implements Serialize or Debug.
use super::protocol::{McpBridgeRequest, McpBridgeResponse, SessionCatalog};
use serde::Serialize;
use serde_json::Value;
use std::{
    any::Any,
    collections::{HashMap, VecDeque},
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Condvar, Mutex, MutexGuard, OnceLock, PoisonError,
    },
    time::Duration,
};
use tokio::sync::{oneshot, watch, Semaphore};

pub trait BridgeSink: Send + Sync {
    fn send(&self, request: McpBridgeRequest) -> Result<(), String>;
}

/// An opaque install revision, compared only by the code that resolved it.
pub(crate) type Revision = Box<dyn Any + Send + Sync>;

/// Resolves, for a `tools/call` in a session of `requester` (first argument), the install revision
/// of `owner` (second), the plugin the session's catalog names as sharing `tool` (third): `None`
/// unless `owner` is an installed plugin that shares `tool` with other plugins.
pub(crate) type SharedToolResolver = dyn Fn(&str, &str, &str) -> Option<Revision> + Send + Sync;

/// Ended assistant requests remembered for sessions opened after their end.
const ENDED_REQUEST_MEMORY: usize = 256;

pub(super) struct Pending {
    pub rpc_id: Value,
    pub answer: oneshot::Sender<Result<McpBridgeResponse, String>>,
    /// For a `tools/call` of a shared assistant tool, where the session dispatched it, recorded
    /// before the host is told about the call.
    dispatch: Option<Dispatch>,
    /// Whether an app handoff has been bound to this call (`claim_tool_call`); at most one is.
    handoff_claimed: bool,
    /// The call's lifetime. Every path that stops waiting for the call ends it before the call's
    /// answer or cancellation is delivered (`LifeEnd::end`); dropping the entry ends it as well.
    pub life: LifeEnd,
}

impl Pending {
    pub fn new(
        rpc_id: Value,
        answer: oneshot::Sender<Result<McpBridgeResponse, String>>,
        dispatch: Option<Dispatch>,
    ) -> Self {
        Self {
            rpc_id,
            answer,
            dispatch,
            handoff_claimed: false,
            life: LifeEnd(CallLife::new()),
        }
    }
}

/// The plugin whose shared assistant tool a recorded `tools/call` reaches, and what the call was
/// dispatched under.
pub(super) struct Dispatch {
    tool: String,
    owner: String,
    /// The owner's install revision when the call was forwarded.
    revision: Revision,
    /// The run bound to the session when the call was forwarded.
    run: Option<String>,
}

#[derive(Default)]
struct LifeState {
    ended: bool,
    holds: usize,
}

struct CallLife {
    /// A leaf lock: held only to read or change this state, never across other work.
    state: Mutex<LifeState>,
    released: Condvar,
    ended: watch::Sender<bool>,
}

impl CallLife {
    fn new() -> Arc<Self> {
        Arc::new(Self {
            state: Mutex::default(),
            released: Condvar::new(),
            ended: watch::channel(false).0,
        })
    }

    fn state(&self) -> MutexGuard<'_, LifeState> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Ends the lifetime. No hold is granted after this starts, and it returns only once every
    /// hold granted before has been released.
    fn end(&self) {
        let mut state = self.state();
        state.ended = true;
        if state.holds > 0 {
            #[cfg(test)]
            {
                drop(state);
                end_wait::waiting();
                state = self.state();
            }
            while state.holds > 0 {
                state = self
                    .released
                    .wait(state)
                    .unwrap_or_else(PoisonError::into_inner);
            }
        }
        drop(state);
        self.ended.send_replace(true);
    }
}

/// Ends a recorded call's lifetime: explicitly with `end`, and in any case when dropped.
pub(super) struct LifeEnd(Arc<CallLife>);

impl LifeEnd {
    /// Ends the call's lifetime, waiting for any hold on it (`ToolCallLife::hold`), such as a
    /// process start or a consent write bound to the call, to be released.
    pub fn end(&self) {
        self.0.end();
    }
}

impl Drop for LifeEnd {
    fn drop(&mut self) {
        self.0.end();
    }
}

/// The lifetime of one recorded `tools/call`: live until the session stops waiting for that call's
/// answer, whichever way it ends. The end comes before the answer or cancellation is delivered,
/// and waits for every hold.
#[derive(Clone)]
pub(crate) struct ToolCallLife(Arc<CallLife>);

impl ToolCallLife {
    pub(crate) fn is_live(&self) -> bool {
        !self.0.state().ended
    }

    /// Keeps the call from ending until the returned hold is dropped (`None`: it has ended).
    /// Taking a hold never waits; only the call's end waits for holds.
    pub(crate) fn hold(&self) -> Option<CallHold> {
        let mut state = self.0.state();
        if state.ended {
            return None;
        }
        state.holds += 1;
        Some(CallHold(self.0.clone()))
    }

    /// Resolves once the call has ended.
    pub(crate) async fn ended(self) {
        let life = self.0;
        let mut ended = life.ended.subscribe();
        let _ = ended.wait_for(|ended| *ended).await;
    }

    /// A lifetime that never ends, for tests that exercise a handoff past its binding.
    #[cfg(test)]
    pub(crate) fn unending() -> Self {
        static HELD: OnceLock<Arc<CallLife>> = OnceLock::new();
        Self(HELD.get_or_init(CallLife::new).clone())
    }
}

/// Keeps a recorded call from ending while it is held (`ToolCallLife::hold`).
pub(crate) struct CallHold(Arc<CallLife>);

impl Drop for CallHold {
    fn drop(&mut self) {
        let mut state = self.0.state();
        state.holds -= 1;
        if state.holds == 0 {
            self.0.released.notify_all();
        }
    }
}

/// Lets a test see that a call's end waits for a hold, without sleeping to find out.
#[cfg(test)]
pub(crate) mod end_wait {
    use std::cell::RefCell;

    thread_local! {
        static HOOK: RefCell<Option<Box<dyn Fn()>>> = const { RefCell::new(None) };
    }

    /// Calls `hook` each time a call's end on this thread has to wait for a hold.
    pub(crate) fn on_wait(hook: impl Fn() + 'static) {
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

/// The recorded call an assistant app handoff names: the MCP session and request that carry it,
/// the assistant request the session belongs to, and the plugin whose shared tool it reaches.
pub(crate) struct ToolCallClaim<'a> {
    pub session_id: &'a str,
    pub mcp_request_id: &'a str,
    pub assistant_request_id: &'a str,
    pub owner: &'a str,
    pub tool: &'a str,
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ClaimError {
    UnknownSession,
    /// The session belongs to another assistant request, or to none.
    OtherRequest,
    /// The session's assistant request has ended.
    RequestEnded,
    /// The session belongs to the plugin that would hand off; its own shared tools are never in
    /// its catalog.
    SamePlugin,
    /// No unanswered `tools/call` of this shared tool is recorded under this id in the session,
    /// or the run that made it is no longer bound to the session.
    NoRecordedCall,
    /// The recorded call reaches another plugin's tool.
    OtherOwner,
    /// The owner's installation changed since the call was dispatched.
    OtherRevision,
    /// The recorded call already backs an app handoff.
    AlreadyClaimed,
}

impl ClaimError {
    pub(crate) fn message(&self) -> &'static str {
        match self {
            Self::AlreadyClaimed => "This assistant tool call already started an app handoff.",
            Self::OtherRevision => {
                "The app handoff plugin installation changed after the assistant called its tool."
            }
            Self::RequestEnded => "The assistant request ended.",
            _ => "Assistant app handoff requires the assistant's own tool call.",
        }
    }
}

pub(super) struct Session {
    pub id: String,
    pub plugin_id: String,
    token: String,
    pub sink: Arc<dyn BridgeSink>,
    pub catalog: SessionCatalog,
    pub initialized: AtomicBool,
    pub closed: AtomicBool,
    pub pending: Mutex<HashMap<String, Pending>>,
    pub permits: Arc<Semaphore>,
    pub sequence: AtomicU64,
    bound_run: Mutex<Option<String>>,
    /// The assistant request the session was opened for, if any. Only such a session's calls can
    /// back an app handoff, and only one named for the same request.
    assistant_request: Option<String>,
    /// Set, under the pending lock, when the session's assistant request ends: no call of the
    /// session backs an app handoff after that.
    claims_ended: AtomicBool,
}

impl Session {
    #[allow(clippy::too_many_arguments)]
    fn new(
        id: String,
        plugin_id: String,
        token: String,
        sink: Arc<dyn BridgeSink>,
        catalog: SessionCatalog,
        initialized: bool,
        assistant_request: Option<String>,
        claims_ended: bool,
    ) -> Self {
        Self {
            id,
            plugin_id,
            token,
            sink,
            catalog,
            initialized: AtomicBool::new(initialized),
            closed: AtomicBool::new(false),
            pending: Mutex::new(HashMap::new()),
            permits: Arc::new(Semaphore::new(4)),
            sequence: AtomicU64::new(1),
            bound_run: Mutex::new(None),
            assistant_request,
            claims_ended: AtomicBool::new(claims_ended),
        }
    }

    pub fn authorized(&self, supplied: &[u8]) -> bool {
        // Always visit every secret byte, including for a wrong-length credential.
        let expected = self.token.as_bytes();
        let mut difference = expected.len() ^ supplied.len();
        for (i, byte) in expected.iter().enumerate() {
            difference |= usize::from(std::hint::black_box(
                byte ^ supplied.get(i).copied().unwrap_or(0),
            ));
        }
        difference == 0
    }

    /// Where a request is dispatched, for a `tools/call` of a tool the catalog names as shared by
    /// another plugin whose installation `resolver` confirms. Read before the host is told.
    pub(super) fn dispatch(
        &self,
        resolver: Option<&SharedToolResolver>,
        method: &str,
        params: &Value,
    ) -> Option<Dispatch> {
        if method != "tools/call" {
            return None;
        }
        let tool = params.get("name")?.as_str()?;
        let owner = self.catalog.shared_owner(tool)?;
        let revision = resolver?(&self.plugin_id, owner, tool)?;
        Some(Dispatch {
            tool: tool.into(),
            owner: owner.into(),
            revision,
            run: self.bound_run.lock().unwrap().clone(),
        })
    }

    fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let pending: Vec<_> = self.pending.lock().unwrap().drain().collect();
        // Every call's lifetime ends before any cancellation or answer is delivered.
        for (_, call) in &pending {
            call.life.end();
        }
        for (request_id, pending) in pending {
            let _ = self.sink.send(McpBridgeRequest {
                session_id: self.id.clone(),
                request_id,
                method: "cancel".into(),
                params: serde_json::json!({"reason":"MCP session closed"}),
            });
            let _ = pending.answer.send(Err("ChemDraft session closed".into()));
        }
    }

    pub fn next_id(&self) -> String {
        self.sequence.fetch_add(1, Ordering::Relaxed).to_string()
    }
}

struct Listener {
    port: u16,
    stop: watch::Sender<bool>,
    task: tokio::task::JoinHandle<()>,
}

#[derive(Default)]
struct Inner {
    sessions: HashMap<String, Arc<Session>>,
    listener: Option<Listener>,
    shutting_down: bool,
    ended_requests: VecDeque<String>,
}

#[derive(Default)]
pub(crate) struct SessionManager {
    inner: Mutex<Inner>,
    /// Tests can shorten waits without changing production deadlines.
    pub(super) timeout_override: Option<Duration>,
    shared_tools: OnceLock<Arc<SharedToolResolver>>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionOpened {
    pub session_id: String,
    pub server_name: &'static str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct McpStatus {
    pub listening: bool,
    pub session_count: usize,
}

fn random_hex<const N: usize>() -> Result<String, String> {
    let mut bytes = [0; N];
    getrandom::fill(&mut bytes).map_err(|e| format!("MCP random generation failed: {e}"))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn valid_assistant_request(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && !id.chars().any(char::is_control)
}

impl SessionManager {
    #[cfg(test)]
    pub(super) fn with_timeout(timeout_override: Option<Duration>) -> Self {
        Self {
            timeout_override,
            inner: Mutex::default(),
            shared_tools: OnceLock::new(),
        }
    }

    // Runner tests open a list-only session to exercise exclusive process binding.
    #[cfg(test)]
    pub fn open(
        self: &Arc<Self>,
        plugin_id: String,
        plugin_name: String,
        sink: Arc<dyn BridgeSink>,
    ) -> Result<SessionOpened, String> {
        self.open_catalog(plugin_id, plugin_name, SessionCatalog::default(), sink)
    }

    #[cfg(test)]
    pub fn open_catalog(
        self: &Arc<Self>,
        plugin_id: String,
        plugin_name: String,
        catalog: SessionCatalog,
        sink: Arc<dyn BridgeSink>,
    ) -> Result<SessionOpened, String> {
        self.open_session(plugin_id, plugin_name, catalog, sink, None)
    }

    /// Opens a session for `plugin_id`. `assistant_request` names the assistant request the
    /// session serves; only such a session's calls can back an app handoff.
    pub fn open_session(
        self: &Arc<Self>,
        plugin_id: String,
        plugin_name: String,
        catalog: SessionCatalog,
        sink: Arc<dyn BridgeSink>,
        assistant_request: Option<String>,
    ) -> Result<SessionOpened, String> {
        if !crate::external_tools::valid_plugin_id(&plugin_id)
            || plugin_name.trim().is_empty()
            || plugin_name.len() > 256
            || assistant_request
                .as_deref()
                .is_some_and(|id| !valid_assistant_request(id))
        {
            return Err("Invalid MCP plugin identity".into());
        }
        catalog.validate()?;
        // A plugin's own shared tools never reach its own sessions.
        if catalog.shared_by(&plugin_id) {
            return Err("Invalid MCP tool catalog".into());
        }
        let mut inner = self.inner.lock().unwrap();
        if inner.shutting_down {
            return Err("MCP server is shutting down".into());
        }
        if inner.sessions.len() >= 8
            || inner
                .sessions
                .values()
                .filter(|s| s.plugin_id == plugin_id)
                .count()
                >= 2
        {
            return Err("MCP session limit reached".into());
        }
        let id = random_hex::<16>()?;
        let token = random_hex::<32>()?;
        if inner.listener.is_none() {
            let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
                .map_err(|e| e.to_string())?;
            listener.set_nonblocking(true).map_err(|e| e.to_string())?;
            let port = listener.local_addr().map_err(|e| e.to_string())?.port();
            let listener =
                tokio::net::TcpListener::from_std(listener).map_err(|e| e.to_string())?;
            let (stop, receiver) = watch::channel(false);
            let manager = Arc::downgrade(self);
            let task = tokio::spawn(super::server::listen(listener, manager, receiver));
            inner.listener = Some(Listener { port, stop, task });
        }
        let claims_ended = assistant_request
            .as_ref()
            .is_some_and(|request| inner.ended_requests.contains(request));
        inner.sessions.insert(
            id.clone(),
            Arc::new(Session::new(
                id.clone(),
                plugin_id,
                token,
                sink,
                catalog,
                false,
                assistant_request,
                claims_ended,
            )),
        );
        Ok(SessionOpened {
            session_id: id,
            server_name: "chemdraft",
        })
    }

    /// Sets how sessions confirm a shared tool's owner before recording a call to it. Calls
    /// forwarded before this is set are never claimable.
    pub(crate) fn set_shared_tool_resolver(&self, resolver: Arc<SharedToolResolver>) {
        let _ = self.shared_tools.set(resolver);
    }

    pub(super) fn shared_tool_resolver(&self) -> Option<&SharedToolResolver> {
        self.shared_tools.get().map(|resolver| &**resolver)
    }

    pub(super) fn lookup(&self, id: &str) -> Option<Arc<Session>> {
        self.inner
            .lock()
            .unwrap()
            .sessions
            .get(id)
            .cloned()
            .filter(|s| !s.closed.load(Ordering::SeqCst))
    }

    pub fn close(&self, id: &str) {
        let session = {
            let mut inner = self.inner.lock().unwrap();
            let session = inner.sessions.remove(id);
            if inner.sessions.is_empty() {
                stop_listener(&mut inner);
            }
            session
        };
        if let Some(session) = session {
            session.close();
        }
    }

    pub fn shutdown(&self) {
        let sessions: Vec<_> = {
            let mut inner = self.inner.lock().unwrap();
            inner.shutting_down = true;
            let sessions = inner.sessions.drain().map(|(_, s)| s).collect();
            stop_listener(&mut inner);
            sessions
        };
        for session in sessions {
            session.close();
        }
    }

    pub fn status(&self) -> McpStatus {
        let inner = self.inner.lock().unwrap();
        McpStatus {
            listening: inner.listener.is_some(),
            session_count: inner.sessions.len(),
        }
    }

    pub fn credentials(&self, id: &str) -> Option<(String, String)> {
        let inner = self.inner.lock().unwrap();
        let session = inner.sessions.get(id)?;
        if session.closed.load(Ordering::SeqCst) {
            return None;
        }
        Some((
            format!(
                "http://127.0.0.1:{}/mcp/{id}",
                inner.listener.as_ref()?.port
            ),
            session.token.clone(),
        ))
    }

    pub fn respond(
        &self,
        session_id: &str,
        request_id: &str,
        response: McpBridgeResponse,
    ) -> Result<(), String> {
        if serde_json::to_vec(&match &response {
            McpBridgeResponse::Result { result } => result.clone(),
            McpBridgeResponse::Error { error } => {
                serde_json::to_value(error).map_err(|e| e.to_string())?
            }
        })
        .map_err(|e| e.to_string())?
        .len()
            > super::protocol::RESULT_LIMIT
        {
            return Err("MCP result exceeds 8 MiB".into());
        }
        let session = self.lookup(session_id).ok_or("Unknown MCP session")?;
        let pending = session
            .pending
            .lock()
            .unwrap()
            .remove(request_id)
            .ok_or("Unknown MCP request")?;
        // The call's lifetime ends, after any start or consent write holding it, before its
        // answer is delivered.
        pending.life.end();
        pending
            .answer
            .send(Ok(response))
            .map_err(|_| "MCP caller disconnected".into())
    }
}

fn stop_listener(inner: &mut Inner) {
    if let Some(listener) = inner.listener.take() {
        let _ = listener.stop.send(true);
        // Abort drops the listening socket immediately; pending calls resolve through Session::close.
        listener.task.abort();
    }
}

impl Drop for SessionManager {
    fn drop(&mut self) {
        self.shutdown();
    }
}

pub(crate) fn manager() -> &'static Arc<SessionManager> {
    static MANAGER: OnceLock<Arc<SessionManager>> = OnceLock::new();
    MANAGER.get_or_init(|| Arc::new(SessionManager::default()))
}

/// Only the Rust run renderer may obtain the bearer token. Never register as a Tauri command.
pub(crate) fn session_credentials(session_id: &str) -> Option<(String, String)> {
    manager().credentials(session_id)
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum BindError {
    UnknownSession,
    NotOwner,
    AlreadyBound,
}

/// Holds the reservation through preparation, spawn, and child supervision.
/// Dropping on any failure or terminal path permits the next turn to reuse it.
pub(crate) struct RunBinding {
    session: Arc<Session>,
    pub run_id: String,
}
impl Drop for RunBinding {
    fn drop(&mut self) {
        let mut binding = self.session.bound_run.lock().unwrap();
        if binding.as_deref() == Some(&self.run_id) {
            *binding = None;
        }
    }
}

impl SessionManager {
    pub(crate) fn bind(
        &self,
        session_id: &str,
        plugin_id: &str,
        run_id: &str,
    ) -> Result<RunBinding, BindError> {
        // Serialize with close, so close cannot race a successful reservation.
        let inner = self.inner.lock().unwrap();
        let session = inner
            .sessions
            .get(session_id)
            .ok_or(BindError::UnknownSession)?;
        if session.closed.load(Ordering::SeqCst) {
            return Err(BindError::UnknownSession);
        }
        if session.plugin_id != plugin_id {
            return Err(BindError::NotOwner);
        }
        let mut binding = session.bound_run.lock().unwrap();
        if binding.is_some() {
            return Err(BindError::AlreadyBound);
        }
        *binding = Some(run_id.into());
        // Each CLI process starts a fresh MCP handshake, even on a reused conversation.
        session.initialized.store(false, Ordering::SeqCst);
        Ok(RunBinding {
            session: session.clone(),
            run_id: run_id.into(),
        })
    }
}

pub(crate) fn bind_session(
    session_id: &str,
    plugin_id: &str,
    run_id: &str,
) -> Result<RunBinding, BindError> {
    manager().bind(session_id, plugin_id, run_id)
}

impl SessionManager {
    /// Binds one app handoff to a `tools/call` this session recorded and has not answered yet.
    /// The claim must name the session and MCP request that carry the call and the assistant
    /// request the session was opened for, and the call must have been dispatched to `owner`'s
    /// shared `tool`, from a session of another plugin, under the run still bound to the session,
    /// with `same_revision` accepting the owner's install revision recorded then. Each recorded
    /// call backs at most one handoff, and none once its assistant request has ended. The
    /// returned lifetime ends with the call.
    pub(crate) fn claim_tool_call(
        &self,
        claim: &ToolCallClaim,
        same_revision: impl FnOnce(&(dyn Any + Send + Sync)) -> bool,
    ) -> Result<ToolCallLife, ClaimError> {
        let session = self
            .lookup(claim.session_id)
            .ok_or(ClaimError::UnknownSession)?;
        if session.assistant_request.as_deref() != Some(claim.assistant_request_id) {
            return Err(ClaimError::OtherRequest);
        }
        if session.plugin_id == claim.owner {
            return Err(ClaimError::SamePlugin);
        }
        let mut pending = session.pending.lock().unwrap();
        // Close drains every pending call under this lock after marking the session closed, and
        // the end of the assistant request is marked under it too.
        if session.closed.load(Ordering::SeqCst) {
            return Err(ClaimError::UnknownSession);
        }
        if session.claims_ended.load(Ordering::SeqCst) {
            return Err(ClaimError::RequestEnded);
        }
        let call = pending
            .get_mut(claim.mcp_request_id)
            .ok_or(ClaimError::NoRecordedCall)?;
        let dispatch = call
            .dispatch
            .as_ref()
            .filter(|dispatch| dispatch.tool == claim.tool)
            .ok_or(ClaimError::NoRecordedCall)?;
        if dispatch.owner != claim.owner {
            return Err(ClaimError::OtherOwner);
        }
        if dispatch.run != *session.bound_run.lock().unwrap() {
            return Err(ClaimError::NoRecordedCall);
        }
        if !same_revision(&*dispatch.revision) {
            return Err(ClaimError::OtherRevision);
        }
        let life = ToolCallLife(call.life.0.clone());
        if !life.is_live() {
            return Err(ClaimError::NoRecordedCall);
        }
        if std::mem::replace(&mut call.handoff_claimed, true) {
            return Err(ClaimError::AlreadyClaimed);
        }
        Ok(life)
    }

    /// The assistant request has ended: no call of its sessions backs an app handoff from now on,
    /// including the calls already recorded and those of a session opened for it later.
    pub(crate) fn end_assistant_request(&self, request_id: &str) {
        let mut inner = self.inner.lock().unwrap();
        if !inner.ended_requests.iter().any(|ended| ended == request_id) {
            if inner.ended_requests.len() >= ENDED_REQUEST_MEMORY {
                inner.ended_requests.pop_front();
            }
            inner.ended_requests.push_back(request_id.into());
        }
        for session in inner
            .sessions
            .values()
            .filter(|session| session.assistant_request.as_deref() == Some(request_id))
        {
            // Under the pending lock, so a claim checks either before this or after it.
            let _pending = session.pending.lock().unwrap();
            session.claims_ended.store(true, Ordering::SeqCst);
        }
    }
}

/// See `SessionManager::claim_tool_call`. Only native code reaches this; the webview supplies the
/// ids, and the session's own records decide whether they name a live call.
pub(crate) fn claim_tool_call(
    claim: &ToolCallClaim,
    same_revision: impl FnOnce(&(dyn Any + Send + Sync)) -> bool,
) -> Result<ToolCallLife, ClaimError> {
    manager().claim_tool_call(claim, same_revision)
}

/// See `SessionManager::end_assistant_request`.
pub(crate) fn end_assistant_request(request_id: &str) {
    manager().end_assistant_request(request_id);
}

/// See `SessionManager::set_shared_tool_resolver`.
pub(crate) fn set_shared_tool_resolver(resolver: Arc<SharedToolResolver>) {
    manager().set_shared_tool_resolver(resolver);
}

/// Native HTTP and lifecycle tests can exercise a real catalog without a listening socket.
#[cfg(test)]
pub(super) fn memory_session(
    sink: Arc<dyn BridgeSink>,
    catalog: SessionCatalog,
) -> (Arc<SessionManager>, Arc<Session>) {
    let manager = Arc::new(SessionManager::default());
    let session = memory_session_in(
        &manager,
        "session",
        "plugin.a",
        Some("request-one"),
        sink,
        catalog,
    );
    (manager, session)
}

/// A live, initialized session in `manager`, with the bearer token `rust-only`.
#[cfg(test)]
pub(super) fn memory_session_in(
    manager: &Arc<SessionManager>,
    id: &str,
    plugin_id: &str,
    assistant_request: Option<&str>,
    sink: Arc<dyn BridgeSink>,
    catalog: SessionCatalog,
) -> Arc<Session> {
    let session = Arc::new(Session::new(
        id.into(),
        plugin_id.into(),
        "rust-only".into(),
        sink,
        catalog,
        true,
        assistant_request.map(Into::into),
        false,
    ));
    manager
        .inner
        .lock()
        .unwrap()
        .sessions
        .insert(session.id.clone(), session.clone());
    session
}

/// A session holding tool calls recorded as `forward` records them, for app handoff tests.
#[cfg(test)]
pub(crate) struct RecordedCalls {
    pub manager: Arc<SessionManager>,
    session: Arc<Session>,
    answers: Mutex<HashMap<String, oneshot::Receiver<Result<McpBridgeResponse, String>>>>,
}

#[cfg(test)]
impl RecordedCalls {
    /// A live session of `requester`, the plugin whose assistant makes the calls, opened for the
    /// assistant request `assistant_request`, in a manager of its own.
    pub(crate) fn new(requester: &str, assistant_request: &str) -> Self {
        Self::in_manager(
            Arc::new(SessionManager::default()),
            "recorded-session",
            requester,
            assistant_request,
        )
    }

    /// Another live session in the same manager.
    pub(crate) fn beside(&self, id: &str, requester: &str, assistant_request: &str) -> Self {
        Self::in_manager(self.manager.clone(), id, requester, assistant_request)
    }

    fn in_manager(
        manager: Arc<SessionManager>,
        id: &str,
        requester: &str,
        assistant_request: &str,
    ) -> Self {
        struct Quiet;
        impl BridgeSink for Quiet {
            fn send(&self, _: McpBridgeRequest) -> Result<(), String> {
                Ok(())
            }
        }
        let session = memory_session_in(
            &manager,
            id,
            requester,
            Some(assistant_request),
            Arc::new(Quiet),
            SessionCatalog::default(),
        );
        Self {
            manager,
            session,
            answers: Mutex::default(),
        }
    }

    pub(crate) fn id(&self) -> &str {
        &self.session.id
    }

    fn insert(&self, mcp_request_id: &str, dispatch: Option<Dispatch>) {
        let (answer, receiver) = oneshot::channel();
        self.answers
            .lock()
            .unwrap()
            .insert(mcp_request_id.into(), receiver);
        self.session.pending.lock().unwrap().insert(
            mcp_request_id.into(),
            Pending::new(serde_json::json!(mcp_request_id), answer, dispatch),
        );
    }

    /// Records an unanswered `tools/call` of `owner`'s shared `tool`, dispatched while `owner` was
    /// installed as `revision`, as the session does before telling the host.
    pub(crate) fn record(
        &self,
        mcp_request_id: &str,
        tool: &str,
        owner: &str,
        revision: impl Any + Send + Sync,
    ) {
        let run = self.session.bound_run.lock().unwrap().clone();
        self.insert(
            mcp_request_id,
            Some(Dispatch {
                tool: tool.into(),
                owner: owner.into(),
                revision: Box::new(revision),
                run,
            }),
        );
    }

    /// Records an unanswered `tools/call` of a tool that reaches no other plugin's shared tool.
    pub(crate) fn record_unshared(&self, mcp_request_id: &str) {
        self.insert(mcp_request_id, None);
    }

    /// Answers a recorded call through the session, as the host's reply does. Returns once the
    /// call has ended and its answer was delivered.
    pub(crate) fn answer(&self, mcp_request_id: &str) {
        self.manager
            .respond(
                &self.session.id,
                mcp_request_id,
                McpBridgeResponse::Result {
                    result: serde_json::json!({"content": []}),
                },
            )
            .unwrap();
    }

    /// Whether the answer to a recorded call has been delivered to its caller.
    pub(crate) fn answered(&self, mcp_request_id: &str) -> bool {
        self.answers
            .lock()
            .unwrap()
            .get_mut(mcp_request_id)
            .is_some_and(|answer| answer.try_recv().is_ok())
    }

    /// `claim_tool_call` in this session's manager, with the refusal the endpoint reports.
    pub(crate) fn claim(
        &self,
        claim: &ToolCallClaim,
        same_revision: impl FnOnce(&(dyn Any + Send + Sync)) -> bool,
    ) -> Result<ToolCallLife, String> {
        self.manager
            .claim_tool_call(claim, same_revision)
            .map_err(|error| error.message().to_owned())
    }
}

#[cfg(test)]
mod binding_tests {
    use super::*;

    struct Sink;
    impl BridgeSink for Sink {
        fn send(&self, _: McpBridgeRequest) -> Result<(), String> {
            Ok(())
        }
    }

    fn fixture() -> (Arc<SessionManager>, Arc<Session>) {
        memory_session(Arc::new(Sink), SessionCatalog::default())
    }

    #[test]
    fn binding_requires_a_live_session_and_matching_owner() {
        let (manager, session) = fixture();
        assert!(matches!(
            manager.bind("missing", "plugin.a", "run"),
            Err(BindError::UnknownSession)
        ));
        assert!(matches!(
            manager.bind("session", "plugin.b", "run"),
            Err(BindError::NotOwner)
        ));
        assert!(session.bound_run.lock().unwrap().is_none());
        assert!(session.initialized.load(Ordering::SeqCst));
        manager.close("session");
        assert!(matches!(
            manager.bind("session", "plugin.a", "run"),
            Err(BindError::UnknownSession)
        ));
    }

    #[test]
    fn exclusive_binding_releases_on_drop_and_resets_each_handshake() {
        let (manager, session) = fixture();
        let binding = manager.bind("session", "plugin.a", "run.1").unwrap();
        assert_eq!(session.bound_run.lock().unwrap().as_deref(), Some("run.1"));
        assert!(!session.initialized.load(Ordering::SeqCst));
        session.initialized.store(true, Ordering::SeqCst);
        assert!(matches!(
            manager.bind("session", "plugin.a", "run.2"),
            Err(BindError::AlreadyBound)
        ));
        // A refused reservation must not disrupt the active process's handshake.
        assert!(session.initialized.load(Ordering::SeqCst));
        drop(binding);
        assert!(session.bound_run.lock().unwrap().is_none());
        assert_eq!(manager.status().session_count, 1);
        let next = manager.bind("session", "plugin.a", "run.2").unwrap();
        assert!(!session.initialized.load(Ordering::SeqCst));
        manager.close("session");
        drop(next); // Closing a bound session and then dropping its guard is safe.
        assert!(session.bound_run.lock().unwrap().is_none());
    }

    #[tokio::test]
    async fn an_ended_assistant_request_closes_claims_for_its_sessions_old_and_new() {
        let manager = Arc::new(SessionManager::default());
        let ended = memory_session_in(
            &manager,
            "ended",
            "plugin.a",
            Some("request-one"),
            Arc::new(Sink),
            SessionCatalog::default(),
        );
        let other = memory_session_in(
            &manager,
            "other",
            "plugin.a",
            Some("request-two"),
            Arc::new(Sink),
            SessionCatalog::default(),
        );
        manager.end_assistant_request("request-one");
        assert!(ended.claims_ended.load(Ordering::SeqCst));
        assert!(!other.claims_ended.load(Ordering::SeqCst));
        let open = |plugin: &str, request: &str| {
            let opened = manager
                .open_session(
                    plugin.into(),
                    "Plugin".into(),
                    SessionCatalog::default(),
                    Arc::new(Sink),
                    Some(request.into()),
                )
                .unwrap();
            manager
                .lookup(&opened.session_id)
                .unwrap()
                .claims_ended
                .load(Ordering::SeqCst)
        };
        // A session opened for the ended request afterwards backs no handoff either.
        assert!(open("plugin.c", "request-one"));
        assert!(!open("plugin.d", "request-three"));
        manager.shutdown();
    }

    #[test]
    fn a_call_ends_only_after_its_holds_and_grants_none_once_ending() {
        let life = CallLife::new();
        let call = ToolCallLife(life.clone());
        let hold = call.hold().unwrap();
        let (waiting, waited) = std::sync::mpsc::channel();
        std::thread::scope(|scope| {
            let ending = scope.spawn(|| {
                end_wait::on_wait(move || waiting.send(()).unwrap());
                life.end();
            });
            waited.recv().unwrap();
            // Ending has begun: no new hold, and the call reads as ended.
            assert!(call.hold().is_none());
            assert!(!call.is_live());
            assert!(!ending.is_finished());
            drop(hold);
            ending.join().unwrap();
        });
        assert!(*life.ended.borrow());
    }
}
