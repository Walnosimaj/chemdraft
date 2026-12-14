//! Main-window-only loopback MCP boundary. Tokens are only accessible to the Rust run binding.
mod protocol;
mod server;
pub(crate) mod session;
#[cfg(test)]
mod tests;

pub use protocol::{McpBridgeRequest, McpBridgeResponse};
use session::{manager, BridgeSink, McpStatus, SessionOpened};
use std::sync::Arc;
use tauri::ipc::Channel;

impl BridgeSink for Channel<McpBridgeRequest> {
    fn send(&self, request: McpBridgeRequest) -> Result<(), String> {
        Channel::send(self, request).map_err(|e| e.to_string())
    }
}

/// `assistant_request_id` names the assistant request a session serves, which a claim of one of
/// its calls for an app handoff must name too (`session::claim_tool_call`).
#[tauri::command]
pub async fn assistant_mcp_session_open(
    plugin_id: String,
    plugin_name: String,
    catalog: protocol::SessionCatalog,
    on_request: Channel<McpBridgeRequest>,
    assistant_request_id: Option<String>,
) -> Result<SessionOpened, String> {
    manager().open_session(
        plugin_id,
        plugin_name,
        catalog,
        Arc::new(on_request),
        assistant_request_id,
    )
}

/// Runs off the main thread: closing ends each unanswered call, which waits for a process start
/// or consent store write holding it (`session::LifeEnd::end`).
#[tauri::command(async)]
pub fn assistant_mcp_session_close(session_id: String) {
    manager().close(&session_id);
}

/// Runs off the main thread, as `assistant_mcp_session_close` does: the answer waits for the call's
/// end.
#[tauri::command(async)]
pub fn assistant_mcp_respond(
    session_id: String,
    request_id: String,
    response: McpBridgeResponse,
) -> Result<(), String> {
    manager().respond(&session_id, &request_id, response)
}

#[tauri::command]
pub fn assistant_mcp_status() -> McpStatus {
    manager().status()
}

pub fn shutdown() {
    manager().shutdown();
}
