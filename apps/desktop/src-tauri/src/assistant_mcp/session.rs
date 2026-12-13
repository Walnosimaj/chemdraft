//! Rust-only credentials and lifecycle. No credential type implements Serialize or Debug.
use super::protocol::{McpBridgeRequest, McpBridgeResponse, SessionCatalog};
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicU64, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::Duration,
};
use tokio::sync::{oneshot, watch, Semaphore};

pub trait BridgeSink: Send + Sync {
    fn send(&self, request: McpBridgeRequest) -> Result<(), String>;
}

pub(super) struct Pending {
    pub rpc_id: Value,
    pub answer: oneshot::Sender<Result<McpBridgeResponse, String>>,
    /// The tool a `tools/call` named, recorded before the host is told about the call.
    tool: Option<String>,
    /// Whether an app handoff has been bound to this call (`claim_tool_call`); at most one is.
    handoff_claimed: bool,
    /// Dropped with this entry, however the call ends (an answer, a cancellation, a timeout, a
    /// disconnected caller, or the session closing), which ends every `ToolCallLife` from it.
    life: watch::Sender<()>,
}

impl Pending {
    pub fn new(
        rpc_id: Value,
        answer: oneshot::Sender<Result<McpBridgeResponse, String>>,
        method: &str,
        params: &Value,
    ) -> Self {
        Self {
            rpc_id,
            answer,
            tool: (method == "tools/call")
                .then(|| {
                    params
                        .get("name")
                        .and_then(Value::as_str)
                        .map(str::to_owned)
                })
                .flatten(),
            handoff_claimed: false,
            life: watch::channel(()).0,
        }
    }
}

/// The lifetime of one recorded `tools/call`: live until the session stops waiting for that call's
/// answer, whichever way it ends.
#[derive(Clone)]
pub(crate) struct ToolCallLife(watch::Receiver<()>);

impl ToolCallLife {
    pub(crate) fn is_live(&self) -> bool {
        self.0.has_changed().is_ok()
    }

    /// Resolves once the call has ended.
    pub(crate) async fn ended(self) {
        let mut life = self.0;
        // Nothing is ever sent; the channel only closes when the recorded call ends.
        while life.changed().await.is_ok() {}
    }

    /// A lifetime that never ends, for tests that exercise a handoff past its binding.
    #[cfg(test)]
    pub(crate) fn unending() -> Self {
        static HELD: OnceLock<watch::Sender<()>> = OnceLock::new();
        Self(HELD.get_or_init(|| watch::channel(()).0).subscribe())
    }
}

#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ClaimError {
    UnknownSession,
    /// The session belongs to the plugin that would hand off; its own shared tools are never in
    /// its catalog.
    SamePlugin,
    /// No unanswered `tools/call` with this id and tool name is recorded in the session.
    NoRecordedCall,
    /// The recorded call already backs an app handoff.
    AlreadyClaimed,
}

impl ClaimError {
    pub(crate) fn message(&self) -> &'static str {
        match self {
            Self::AlreadyClaimed => "This assistant tool call already started an app handoff.",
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
}

impl Session {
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

    fn close(&self) {
        self.closed.store(true, Ordering::SeqCst);
        let pending: Vec<_> = self.pending.lock().unwrap().drain().collect();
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
}

#[derive(Default)]
pub(crate) struct SessionManager {
    inner: Mutex<Inner>,
    /// Tests can shorten waits without changing production deadlines.
    pub(super) timeout_override: Option<Duration>,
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

impl SessionManager {
    #[cfg(test)]
    pub(super) fn with_timeout(timeout_override: Option<Duration>) -> Self {
        Self {
            timeout_override,
            inner: Mutex::new(Inner::default()),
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

    pub fn open_catalog(
        self: &Arc<Self>,
        plugin_id: String,
        plugin_name: String,
        catalog: SessionCatalog,
        sink: Arc<dyn BridgeSink>,
    ) -> Result<SessionOpened, String> {
        if !crate::external_tools::valid_plugin_id(&plugin_id)
            || plugin_name.trim().is_empty()
            || plugin_name.len() > 256
        {
            return Err("Invalid MCP plugin identity".into());
        }
        catalog.validate()?;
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
        inner.sessions.insert(
            id.clone(),
            Arc::new(Session {
                id: id.clone(),
                plugin_id,
                token,
                sink,
                catalog,
                initialized: AtomicBool::new(false),
                closed: AtomicBool::new(false),
                pending: Mutex::new(HashMap::new()),
                permits: Arc::new(Semaphore::new(4)),
                sequence: AtomicU64::new(1),
                bound_run: Mutex::new(None),
            }),
        );
        Ok(SessionOpened {
            session_id: id,
            server_name: "chemdraft",
        })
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
    /// Binds one app handoff to a `tools/call` this session recorded and has not answered yet: the
    /// same request id and tool name, in a session that belongs to a plugin other than `owner`,
    /// the plugin whose shared tool hands off. Each recorded call backs at most one handoff, and
    /// the returned lifetime ends with the call.
    pub(crate) fn claim_tool_call(
        &self,
        session_id: &str,
        request_id: &str,
        owner: &str,
        tool: &str,
    ) -> Result<ToolCallLife, ClaimError> {
        let session = self.lookup(session_id).ok_or(ClaimError::UnknownSession)?;
        if session.plugin_id == owner {
            return Err(ClaimError::SamePlugin);
        }
        let mut pending = session.pending.lock().unwrap();
        // Close drains every pending call under this lock after marking the session closed.
        if session.closed.load(Ordering::SeqCst) {
            return Err(ClaimError::UnknownSession);
        }
        let call = pending
            .get_mut(request_id)
            .filter(|call| call.tool.as_deref() == Some(tool))
            .ok_or(ClaimError::NoRecordedCall)?;
        if std::mem::replace(&mut call.handoff_claimed, true) {
            return Err(ClaimError::AlreadyClaimed);
        }
        Ok(ToolCallLife(call.life.subscribe()))
    }
}

/// See `SessionManager::claim_tool_call`. Only native code reaches this; the webview supplies the
/// ids, and the session's own records decide whether they name a live call.
pub(crate) fn claim_tool_call(
    session_id: &str,
    request_id: &str,
    owner: &str,
    tool: &str,
) -> Result<ToolCallLife, ClaimError> {
    manager().claim_tool_call(session_id, request_id, owner, tool)
}

/// Native HTTP and lifecycle tests can exercise a real catalog without a listening socket.
#[cfg(test)]
pub(super) fn memory_session(
    sink: Arc<dyn BridgeSink>,
    catalog: SessionCatalog,
) -> (Arc<SessionManager>, Arc<Session>) {
    let manager = Arc::new(SessionManager::default());
    let session = Arc::new(Session {
        id: "session".into(),
        plugin_id: "plugin.a".into(),
        token: "rust-only".into(),
        sink,
        catalog,
        initialized: AtomicBool::new(true),
        closed: AtomicBool::new(false),
        pending: Mutex::new(HashMap::new()),
        permits: Arc::new(Semaphore::new(4)),
        sequence: AtomicU64::new(1),
        bound_run: Mutex::new(None),
    });
    manager
        .inner
        .lock()
        .unwrap()
        .sessions
        .insert(session.id.clone(), session.clone());
    (manager, session)
}

/// A session holding tool calls recorded as `forward` records them, for app handoff tests.
#[cfg(test)]
pub(crate) struct RecordedCalls {
    pub manager: Arc<SessionManager>,
    session: Arc<Session>,
}

#[cfg(test)]
impl RecordedCalls {
    /// A live session that belongs to `requester`, the plugin whose assistant makes the calls.
    pub(crate) fn new(requester: &str) -> Self {
        struct Quiet;
        impl BridgeSink for Quiet {
            fn send(&self, _: McpBridgeRequest) -> Result<(), String> {
                Ok(())
            }
        }
        let manager = Arc::new(SessionManager::default());
        let session = Arc::new(Session {
            id: "recorded-session".into(),
            plugin_id: requester.into(),
            token: "rust-only".into(),
            sink: Arc::new(Quiet),
            catalog: SessionCatalog::default(),
            initialized: AtomicBool::new(true),
            closed: AtomicBool::new(false),
            pending: Mutex::new(HashMap::new()),
            permits: Arc::new(Semaphore::new(4)),
            sequence: AtomicU64::new(1),
            bound_run: Mutex::new(None),
        });
        manager
            .inner
            .lock()
            .unwrap()
            .sessions
            .insert(session.id.clone(), session.clone());
        Self { manager, session }
    }

    /// Records an unanswered `tools/call` of `tool`, as the session does before telling the host.
    pub(crate) fn record(&self, request_id: &str, tool: &str) {
        let (answer, _) = oneshot::channel();
        self.session.pending.lock().unwrap().insert(
            request_id.into(),
            Pending::new(
                serde_json::json!(request_id),
                answer,
                "tools/call",
                &serde_json::json!({"name": tool}),
            ),
        );
    }

    /// Ends a recorded call, as an answer, a cancellation or a timeout does.
    pub(crate) fn end(&self, request_id: &str) {
        let ended = self.session.pending.lock().unwrap().remove(request_id);
        assert!(ended.is_some(), "no recorded call {request_id}");
    }

    /// `claim_tool_call` on this session, with the refusal the endpoint reports.
    pub(crate) fn claim(
        &self,
        request_id: &str,
        owner: &str,
        tool: &str,
    ) -> Result<ToolCallLife, String> {
        self.manager
            .claim_tool_call(&self.session.id, request_id, owner, tool)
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
}
